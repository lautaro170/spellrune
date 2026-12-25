import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  BASE_STATS,
  DEFAULT_LOADOUT,
  MAX_PLAYERS,
  RECONNECT_WINDOW_SEC,
  ROOM_CODE_ALPHABET,
  SERVER_MESSAGES,
  STONE_IDS,
  TEST_ROOM_NAME,
  normalizeRoomCode,
  type LmbSpellId,
  type RmbSpellId,
} from '@spellrune/shared';
import { StateView } from '@colyseus/schema';
import type { Client } from 'colyseus';
import { ArenaRoom } from '../packages/server/src/room/ArenaRoom.js';
import type { ArenaState, PlayerSchema } from '../packages/server/src/room/ArenaState.js';
import type { World } from '../packages/server/src/sim/World.js';
import type { GroundDropSim } from '../packages/server/src/sim/entities.js';
import {
  INVALID_ROOM_CODE_ERROR,
  formatLobbySeats,
  lobbyStatusText,
  mapJoinError,
} from '../packages/client/src/ui/lobby.js';
import { parseClientRoute } from '../packages/client/src/ui/route.js';

interface FakeClient {
  sessionId: string;
  view: unknown;
  send: ReturnType<typeof vi.fn>;
  leave: ReturnType<typeof vi.fn>;
}

function fakeClient(sessionId: string): FakeClient {
  return { sessionId, view: undefined, send: vi.fn(), leave: vi.fn() };
}

function asClient(client: FakeClient): Client {
  return client as unknown as Client;
}

interface SeatInternals {
  playerId: number | null;
  dropped: boolean;
  view: StateView;
  lmbSpellId: LmbSpellId;
  rmbSpellId: RmbSpellId;
  username: string;
  seatKey: string;
  teamId: number | null;
}

interface RoomInternals {
  state: ArenaState;
  roomPhase: 'waiting' | 'countdown' | 'playing' | 'overtime' | 'ended';
  world: World | null;
  seats: Map<string, SeatInternals>;
  seatOrder: string[];
  clients: FakeClient[];
  playerSchemas: Map<number, PlayerSchema>;
  allowReconnection: ReturnType<typeof vi.fn>;
  handleLoadout(sessionId: string, raw: unknown): void;
  handleUsername(sessionId: string, raw: unknown): void;
  handleRevive(sessionId: string): void;
  startMatch(): void;
  resetToLobby(): void;
  expireSeat(sessionId: string): void;
  flushPendingWelcomes(): void;
  syncState(): void;
}

interface DisposableRoom {
  _simulationInterval?: ReturnType<typeof setInterval>;
  clock?: { stop?: () => void };
}

interface Deferred {
  promise: Promise<Client>;
  reject: (reason: unknown) => void;
}

function deferred(): Deferred {
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<Client>((_resolve, rej) => {
    reject = rej;
  });
  return { promise, reject };
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

const rooms: ArenaRoom[] = [];

function track(room: ArenaRoom): ArenaRoom {
  rooms.push(room);
  const raw = room as unknown as DisposableRoom;
  if (raw._simulationInterval !== undefined) {
    clearInterval(raw._simulationInterval);
    raw._simulationInterval = undefined;
  }
  return room;
}

async function createRoom(options: unknown = { mode: 'ffa' }): Promise<ArenaRoom> {
  const room = new ArenaRoom();
  await room.onCreate(options);
  return track(room);
}

function internalsOf(room: ArenaRoom): RoomInternals {
  return room as unknown as RoomInternals;
}

function joinSeated(room: ArenaRoom, client: FakeClient, username: string): void {
  const internals = internalsOf(room);
  internals.clients.push(client);
  room.onJoin(asClient(client), { username });
}

function seatOf(internals: RoomInternals, sessionId: string): SeatInternals {
  const seat = internals.seats.get(sessionId);
  if (seat === undefined) throw new Error(`expected seat ${sessionId}`);
  return seat;
}

function groundDropsFrom(
  drops: readonly GroundDropSim[],
  kind: 'rune' | 'stone',
): GroundDropSim[] {
  return drops.filter((drop) => drop.kind === kind);
}

function groundDrops(world: World, kind: 'rune' | 'stone'): GroundDropSim[] {
  return groundDropsFrom([...world.drops.values()], kind);
}

function inMatchPhase(internals: RoomInternals): boolean {
  return internals.roomPhase === 'playing' || internals.roomPhase === 'overtime';
}

function assertRosterMatchesSeats(internals: RoomInternals): void {
  expect(internals.state.connectedPlayers).toBe(internals.seats.size);
  if (inMatchPhase(internals)) {
    // ADR-005 §1 / RULES §8.4: the lobby roster is lobby-only.
    expect(internals.state.seats.size).toBe(0);
    return;
  }
  expect(internals.state.seats.size).toBe(internals.seats.size);
  for (const [sessionId, seat] of internals.seats) {
    expect(seat.seatKey).not.toBe(sessionId);
    const entry = internals.state.seats.get(seat.seatKey);
    expect(entry).toBeDefined();
    expect(entry?.username).toBe(seat.username);
    expect(entry?.teamId).toBe(255);
  }
  for (const key of internals.state.seats.keys()) {
    const owners = [...internals.seats.values()].filter((s) => s.seatKey === key);
    expect(owners).toHaveLength(1);
  }
}

afterEach(() => {
  for (const room of rooms.splice(0)) {
    const raw = room as unknown as DisposableRoom;
    if (raw._simulationInterval !== undefined) {
      clearInterval(raw._simulationInterval);
      raw._simulationInterval = undefined;
    }
    raw.clock?.stop?.();
    room.onDispose();
  }
});

describe('FEAT-016 verifier: room code and options', () => {
  it('generates a 6-char uppercase code from the alphabet and uses it as roomId', async () => {
    const seen = new Set<string>();
    for (let i = 0; i < 8; i += 1) {
      const room = await createRoom({ mode: 'ffa' });
      const internals = internalsOf(room);
      const code = room.roomId;
      expect(typeof code).toBe('string');
      expect(code).toHaveLength(6);
      for (const char of code) {
        expect(ROOM_CODE_ALPHABET).toContain(char);
      }
      expect(code).toMatch(/^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6}$/);
      expect(code).not.toMatch(/[0O1IL]/);
      expect(normalizeRoomCode(code.toLowerCase())).toBe(code);
      expect(normalizeRoomCode(`  ${code.toLowerCase()} `)).toBe(code);
      expect(seen.has(code)).toBe(false);
      seen.add(code);
      // Lobby defaults.
      expect(internals.state.mode).toBe('ffa');
      expect(internals.state.teamCount).toBe(0);
      expect(internals.state.winnerTeamId).toBe(-1);
      expect(internals.state.seats.size).toBe(0);
      expect(room.maxClients).toBe(MAX_PLAYERS);
    }
  });

  it('never keys lobby seats or welcome data with sessionIds', async () => {
    const room = await createRoom();
    const internals = internalsOf(room);
    const client = fakeClient('sess-verifier-secret-0x9f3a');
    internals.clients.push(client);
    room.onJoin(asClient(client), { username: 'Ada' });
    const seat = seatOf(internals, client.sessionId);
    expect(seat.seatKey).not.toContain(client.sessionId);
    expect(room.roomId).not.toContain(client.sessionId);
    internals.flushPendingWelcomes();
    expect(client.send).toHaveBeenCalledWith(
      SERVER_MESSAGES.WELCOME,
      expect.objectContaining({
        sessionId: client.sessionId,
        roomId: room.roomId,
        seated: true,
        mode: 'ffa',
        teamCount: 0,
        seatKey: seat.seatKey,
      }),
    );
    // ADR-006: the welcome's own seat key is the public roster key, not the session.
    expect(seat.seatKey).not.toBe(client.sessionId);
    const json = JSON.stringify(internals.state.toJSON());
    expect(json).not.toContain(client.sessionId);
    expect(json).toContain('Ada');
  });

  it('onAuth accepts valid options and returns truthy', () => {
    const room = new ArenaRoom();
    const client = {} as Client;
    for (const options of [
      undefined,
      null,
      {},
      { mode: 'ffa' },
      { mode: 'ffa', username: 'Ada' },
      { mode: 'ffa', teamCount: 2 },
      { username: '' },
    ]) {
      expect(room.onAuth(client, options)).toBe(true);
    }
    // Test room keeps its dedicated path.
    room.roomName = TEST_ROOM_NAME;
    expect(room.onAuth(client, { mode: 'bogus' })).toBe(true);
  });

  it('onAuth rejects invalid mode, teamCount, username, and non-object options', () => {
    const room = new ArenaRoom();
    const client = {} as Client;
    const invalidOptions: unknown[] = [
      'ffa',
      42,
      [],
      { mode: 'duel' },
      { mode: '' },
      { mode: 7 },
      { mode: true },
      { mode: 'ffa', teamCount: 1 },
      { mode: 'ffa', teamCount: 6 },
      { mode: 'ffa', teamCount: 2.5 },
      { mode: 'ffa', teamCount: 0 },
      { mode: 'ffa', teamCount: -2 },
      { mode: 'ffa', teamCount: NaN },
      { mode: 'ffa', teamCount: '2' },
      { mode: 'ffa', username: 42 },
      { mode: 'ffa', username: null },
      { mode: 'ffa', username: {} },
      { mode: 'ffa', username: [] },
    ];
    for (const options of invalidOptions) {
      expect(() => room.onAuth(client, options)).toThrow();
    }
    // FEAT-017: Squads requires a valid teamCount.
    for (const options of [
      { mode: 'squads' },
      { mode: 'squads', teamCount: 0 },
      { mode: 'squads', teamCount: 6 },
      { mode: 'squads', teamCount: 2.5 },
    ]) {
      expect(() => room.onAuth(client, options)).toThrow(/invalid_team_count/);
    }
    expect(room.onAuth(client, { mode: 'squads', teamCount: 2 })).toBe(true);
  });

  it('onCreate defaults missing mode to ffa and rejects invalid options', async () => {
    const defaultRoom = await createRoom({});
    expect(internalsOf(defaultRoom).state.mode).toBe('ffa');
    expect(defaultRoom.roomId).toMatch(/^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6}$/);

    const undefinedRoom = new ArenaRoom();
    await undefinedRoom.onCreate(undefined);
    track(undefinedRoom);
    expect(internalsOf(undefinedRoom).state.mode).toBe('ffa');

    const cases: Array<[unknown, RegExp]> = [
      [{ mode: 'bogus' }, /invalid_mode/],
      [{ mode: 'ffa', teamCount: 9 }, /invalid_team_count/],
      [{ mode: 'ffa', username: 99 }, /invalid_username/],
      ['bad', /invalid_room_options/],
      [{ mode: 'squads' }, /invalid_team_count/],
      [{ mode: 'squads', teamCount: 6 }, /invalid_team_count/],
    ];
    for (const [options, pattern] of cases) {
      const room = track(new ArenaRoom());
      await expect(room.onCreate(options)).rejects.toThrow(pattern);
    }

    const squadsRoom = await createRoom({ mode: 'squads', teamCount: 2 });
    expect(internalsOf(squadsRoom).state.mode).toBe('squads');
    expect(internalsOf(squadsRoom).state.teamCount).toBe(2);
  });
});

describe('FEAT-016 verifier: admission', () => {
  it('admits waiting and countdown joins as seats with trimmed usernames', async () => {
    const room = await createRoom();
    const internals = internalsOf(room);
    const c1 = fakeClient('w-1');
    room.onJoin(asClient(c1), { username: '  Ada  ' });
    expect(seatOf(internals, 'w-1').username).toBe('Ada');
    expect(seatOf(internals, 'w-1').playerId).toBeNull();
    expect(internals.world).toBeNull();

    internals.roomPhase = 'countdown';
    const c2 = fakeClient('w-2');
    room.onJoin(asClient(c2), { username: 'Bo' });
    expect(seatOf(internals, 'w-2').playerId).toBeNull();
    expect(internals.seatOrder).toEqual(['w-1', 'w-2']);
    assertRosterMatchesSeats(internals);
  });

  it('admits join-in-progress in overtime unspawned, hidden from AOI, and first-spawns with protection', async () => {
    const room = await createRoom();
    const internals = internalsOf(room);
    const host = fakeClient('host-1');
    joinSeated(room, host, 'Host');
    internals.startMatch();
    const world = internals.world;
    if (world === null) throw new Error('expected world');
    internals.handleRevive('host-1');

    internals.roomPhase = 'overtime';
    const late = fakeClient('late-1');
    joinSeated(room, late, 'Late');

    const lateSeat = seatOf(internals, 'late-1');
    expect(lateSeat.playerId).not.toBeNull();
    const lateId = lateSeat.playerId;
    if (lateId === null) throw new Error('expected player');
    const latePlayer = world.players.get(lateId);
    if (latePlayer === undefined) throw new Error('expected player sim');
    expect(latePlayer.sessionId).toBe('late-1');
    expect(latePlayer.alive).toBe(false);
    expect(latePlayer.spawned).toBe(false);
    expect(latePlayer.username).toBe('Late');
    expect(latePlayer.lmbSpellId).toBe(DEFAULT_LOADOUT.lmbSpellId);
    expect(latePlayer.rmbSpellId).toBe(DEFAULT_LOADOUT.rmbSpellId);
    expect(latePlayer.runes).toEqual([null, null, null, null]);
    expect(internals.seatOrder).toEqual(['host-1', 'late-1']);
    expect(internals.state.players.has(String(lateId))).toBe(true);

    // Hidden from an existing viewer's AOI while unspawned (RULES §3.5).
    const lateSchema = internals.playerSchemas.get(lateId);
    if (lateSchema === undefined) throw new Error('expected late schema');
    const hostSeat = seatOf(internals, 'host-1');
    expect(hostSeat.view.has(lateSchema)).toBe(false);

    // Unspawned edits: loadout and username are accepted and projected.
    internals.handleLoadout('late-1', {
      lmbSpellId: 'flame-wave',
      rmbSpellId: 'astral-hook',
    });
    expect(lateSeat.lmbSpellId).toBe('flame-wave');
    expect(lateSeat.rmbSpellId).toBe('astral-hook');
    expect(latePlayer.lmbSpellId).toBe('flame-wave');
    expect(latePlayer.rmbSpellId).toBe('astral-hook');
    internals.handleUsername('late-1', { username: 'Later' });
    expect(lateSeat.username).toBe('Later');
    expect(latePlayer.username).toBe('Later');
    // Lobby roster is lobby-only: cleared during the live match.
    expect(internals.state.seats.size).toBe(0);

    // First spawn: revive message -> alive/spawned + 2.0 s protection.
    internals.handleRevive('late-1');
    expect(latePlayer.alive).toBe(true);
    expect(latePlayer.spawned).toBe(true);
    expect(latePlayer.protectedUntil).toBeCloseTo(
      world.now + BASE_STATS.respawnProtectionSec,
      5,
    );
    expect(BASE_STATS.respawnProtectionSec).toBeCloseTo(2.0, 5);
    expect(latePlayer.lmbSpellId).toBe('flame-wave');
    expect(latePlayer.rmbSpellId).toBe('astral-hook');

    // Loadout is locked once alive.
    internals.handleLoadout('late-1', {
      lmbSpellId: 'arcane-bolt',
      rmbSpellId: 'runic-wall',
    });
    expect(latePlayer.lmbSpellId).toBe('flame-wave');
    expect(lateSeat.lmbSpellId).toBe('flame-wave');
  });

  it('seats an ended-room joiner for the next match with no world entity', async () => {
    const room = await createRoom();
    const internals = internalsOf(room);
    internals.roomPhase = 'ended';
    const client = fakeClient('ended-1');
    joinSeated(room, client, 'Gone');
    const seat = seatOf(internals, 'ended-1');
    expect(seat.playerId).toBeNull();
    expect(internals.world).toBeNull();
    expect(internals.state.players.size).toBe(0);
    expect(internals.state.seats.get(seat.seatKey)?.username).toBe('Gone');
    expect(internals.seatOrder).toEqual(['ended-1']);

    internals.resetToLobby();
    expect(internals.seats.has('ended-1')).toBe(true);
    expect(seat.dropped).toBe(false);

    internals.startMatch();
    const world = internals.world;
    if (world === null) throw new Error('expected world');
    expect(seat.playerId).not.toBeNull();
    const playerId = seat.playerId;
    if (playerId === null) throw new Error('expected player');
    expect(world.players.get(playerId)?.sessionId).toBe('ended-1');
    expect(world.players.get(playerId)?.spawned).toBe(false);
  });

  it('rejects the 11th join and counts reserved seats toward the cap', async () => {
    const room = await createRoom();
    const internals = internalsOf(room);
    joinSeated(room, fakeClient('cap-0'), 'P0');
    internals.startMatch();
    internals.handleRevive('cap-0');
    internals.allowReconnection = vi.fn(() => deferred().promise);
    const firstSeat = seatOf(internals, 'cap-0');
    const firstId = firstSeat.playerId;
    expect(firstId).not.toBeNull();
    // Drop the live player: seat reserved (still counts as a seat).
    room.onDrop(asClient(internals.clients[0] as FakeClient));
    expect(firstSeat.dropped).toBe(true);
    expect(internals.seats.size).toBe(1);

    for (let i = 1; i < MAX_PLAYERS; i += 1) {
      joinSeated(room, fakeClient(`cap-${i}`), `P${i}`);
    }
    expect(internals.seats.size).toBe(MAX_PLAYERS);
    expect(firstSeat.dropped).toBe(true);
    expect(internals.state.seats.size).toBe(0);
    const overflow = fakeClient('cap-over');
    expect(() => room.onJoin(asClient(overflow), { username: 'Extra' })).toThrow(
      /Room is full/,
    );
    expect(internals.seats.size).toBe(MAX_PLAYERS);
    expect(internals.state.seats.size).toBe(0);
    expect(internals.state.connectedPlayers).toBe(MAX_PLAYERS);
    expect(internals.seatOrder).toHaveLength(MAX_PLAYERS);
    assertRosterMatchesSeats(internals);
  });

  it('admits /test joins up to capacity and rejects excess clients', async () => {
    const room = new ArenaRoom();
    room.roomName = TEST_ROOM_NAME;
    await room.onCreate({});
    track(room);
    const internals = internalsOf(room);
    expect(room.maxClients).toBe(MAX_PLAYERS);
    expect('spectators' in room).toBe(false);
    expect('spectators' in internals).toBe(false);

    const clients: FakeClient[] = [];
    for (let i = 0; i < MAX_PLAYERS; i += 1) {
      const client = fakeClient(`test-${i}`);
      clients.push(client);
      internals.clients.push(client);
      room.onJoin(asClient(client));
      internals.flushPendingWelcomes();
      expect(client.send).toHaveBeenCalledWith(
        SERVER_MESSAGES.WELCOME,
        expect.objectContaining({ seated: true }),
      );
    }
    expect(internals.seats.size).toBe(MAX_PLAYERS);
    expect(internals.state.connectedPlayers).toBe(MAX_PLAYERS);
    // The test room runs in `playing`; the lobby roster is lobby-only.
    expect(internals.state.seats.size).toBe(0);
    for (const client of clients) {
      const seat = seatOf(internals, client.sessionId);
      expect(seat.seatKey).not.toBe(client.sessionId);
      expect(seat.seatKey).not.toContain(client.sessionId);
    }
    expect(() => room.onJoin(asClient(fakeClient('test-over')))).toThrow(
      /Room is full/,
    );
    expect(internals.seats.size).toBe(MAX_PLAYERS);

    // Leaving the test room frees a seat and allows a new client.
    room.onLeave(asClient(clients[0] as FakeClient));
    expect(internals.seats.size).toBe(MAX_PLAYERS - 1);
    room.onJoin(asClient(fakeClient('test-rejoin')));
    expect(internals.seats.size).toBe(MAX_PLAYERS);
  });

  it('has no spectator code path on the room and maxClients equals MAX_PLAYERS', async () => {
    const room = await createRoom();
    expect(room.maxClients).toBe(MAX_PLAYERS);
    expect('spectators' in room).toBe(false);
    expect('spectators' in internalsOf(room)).toBe(false);
  });
});

describe('FEAT-016 verifier: lobby roster', () => {
  it('syncs state.seats on username change, reservation, leave, and expiry', async () => {
    const room = await createRoom();
    const internals = internalsOf(room);
    const clientA = fakeClient('sess-A-secret');
    const clientB = fakeClient('sess-B-secret');
    joinSeated(room, clientA, 'Ada');
    joinSeated(room, clientB, 'Bo');
    assertRosterMatchesSeats(internals);
    const keyA = seatOf(internals, 'sess-A-secret').seatKey;
    const keyB = seatOf(internals, 'sess-B-secret').seatKey;
    expect(keyA).not.toBe(keyB);

    let json = JSON.stringify(internals.state.toJSON());
    expect(json).not.toContain('sess-A-secret');
    expect(json).not.toContain('sess-B-secret');

    internals.handleUsername('sess-A-secret', { username: 'Nova' });
    expect(internals.state.seats.get(keyA)?.username).toBe('Nova');
    expect(internals.state.seats.size).toBe(2);

    // Invalid username payload is ignored.
    internals.handleUsername('sess-A-secret', { username: 42 });
    expect(internals.state.seats.get(keyA)?.username).toBe('Nova');

    // Lobby roster is cleared as soon as the match starts.
    internals.startMatch();
    internals.syncState();
    expect(internals.roomPhase).toBe('playing');
    expect(internals.state.seats.size).toBe(0);
    expect(internals.state.connectedPlayers).toBe(2);
    assertRosterMatchesSeats(internals);

    // Reserved seat stays a live seat during the match (roster still lobby-only).
    internals.handleRevive('sess-A-secret');
    const reservation = deferred();
    internals.allowReconnection = vi.fn(() => reservation.promise);
    room.onDrop(asClient(clientA));
    expect(seatOf(internals, 'sess-A-secret').dropped).toBe(true);
    expect(internals.seats.has('sess-A-secret')).toBe(true);
    expect(internals.state.seats.size).toBe(0);
    expect(internals.state.connectedPlayers).toBe(2);
    assertRosterMatchesSeats(internals);

    // Expiry eliminates the reserved seat and ends the match (1 live seat left),
    // so the ended-phase roster rebuilds with the remaining connected seat only.
    reservation.reject(new Error('expired'));
    await flushMicrotasks();
    expect(internals.seats.has('sess-A-secret')).toBe(false);
    expect(internals.seats.has('sess-B-secret')).toBe(true);
    expect(internals.roomPhase).toBe('ended');
    expect(internals.state.seats.has(keyA)).toBe(false);
    expect(internals.state.seats.has(keyB)).toBe(true);
    expect(internals.state.seats.get(keyB)?.username).toBe('Bo');
    expect(internals.state.seats.size).toBe(1);
    expect(internals.state.connectedPlayers).toBe(1);

    // Username changes are rejected in the ended phase.
    internals.handleUsername('sess-B-secret', { username: 'Nope' });
    expect(seatOf(internals, 'sess-B-secret').username).toBe('Bo');
    expect(internals.state.seats.get(keyB)?.username).toBe('Bo');

    // Returning to the lobby keeps only the connected seat in the roster.
    internals.resetToLobby();
    expect(internals.state.seats.has(keyA)).toBe(false);
    expect(internals.state.seats.get(keyB)?.username).toBe('Bo');
    expect(internals.state.seats.size).toBe(1);
    assertRosterMatchesSeats(internals);

    // Lobby leave removes the entry too.
    const lobbyRoom = await createRoom();
    const lobby = internalsOf(lobbyRoom);
    const lobbyClient = fakeClient('sess-lobby-secret');
    joinSeated(lobbyRoom, lobbyClient, 'Lobby');
    const lobbyKey = seatOf(lobby, 'sess-lobby-secret').seatKey;
    lobbyRoom.onLeave(asClient(lobbyClient));
    expect(lobby.state.seats.has(lobbyKey)).toBe(false);
    expect(lobby.state.seats.size).toBe(0);
    json = JSON.stringify(lobby.state.toJSON());
    expect(json).not.toContain('sess-lobby-secret');
  });

  it('lobby drop frees the seat without reservation or death pipeline', async () => {
    const room = await createRoom();
    const internals = internalsOf(room);
    const client = fakeClient('lobby-drop-1');
    joinSeated(room, client, 'Drop');
    const seat = seatOf(internals, 'lobby-drop-1');
    const allowSpy = vi.fn();
    internals.allowReconnection = allowSpy;

    room.onDrop(asClient(client));

    expect(allowSpy).not.toHaveBeenCalled();
    expect(internals.seats.has('lobby-drop-1')).toBe(false);
    expect(internals.state.seats.has(seat.seatKey)).toBe(false);
    expect(internals.state.seats.size).toBe(0);
    expect(internals.seatOrder).toEqual([]);
    expect(internals.world).toBeNull();
    expect(internals.state.connectedPlayers).toBe(0);
  });

  it('state.toJSON has no player sessionIds before match entities appear', async () => {
    const room = await createRoom();
    const internals = internalsOf(room);
    const secrets = ['sid-7f2c1a', 'sid-9e4b8d', 'sid-c0ffee'];
    for (const secret of secrets) {
      joinSeated(room, fakeClient(secret), `N-${secret.slice(-2)}`);
    }
    const json = JSON.stringify(internals.state.toJSON());
    for (const secret of secrets) {
      expect(json).not.toContain(secret);
    }
    expect(internals.state.seats.size).toBe(3);
  });
});

describe('FEAT-016 verifier: rematch (BUG-002)', () => {
  it('keeps connected seats in order with their existing views and drops reserved seats', async () => {
    const room = await createRoom();
    const internals = internalsOf(room);
    const clientA = fakeClient('rm-A');
    const clientB = fakeClient('rm-B');
    const clientC = fakeClient('rm-C');
    joinSeated(room, clientA, 'Ada');
    joinSeated(room, clientB, 'Bo');
    joinSeated(room, clientC, 'Cy');
    internals.startMatch();
    for (const id of ['rm-A', 'rm-B', 'rm-C']) internals.handleRevive(id);

    const seatA = seatOf(internals, 'rm-A');
    const seatB = seatOf(internals, 'rm-B');
    const seatC = seatOf(internals, 'rm-C');
    const keyA = seatA.seatKey;
    const keyB = seatB.seatKey;
    const keyC = seatC.seatKey;
    const oldViewA = seatA.view;
    const oldViewB = seatB.view;
    const disposeSpyB = vi.spyOn(oldViewB, 'dispose');
    const reservation = deferred();
    internals.allowReconnection = vi.fn(() => reservation.promise);

    room.onDrop(asClient(clientB));
    expect(seatB.dropped).toBe(true);

    internals.roomPhase = 'ended';
    internals.state.winnerId = 1;
    internals.state.winnerTeamId = 0;
    internals.state.endReason = 'last-connected';
    internals.state.countdownSecondsLeft = 3;

    internals.resetToLobby();

    expect(internals.seats.has('rm-A')).toBe(true);
    expect(internals.seats.has('rm-C')).toBe(true);
    expect(internals.seats.has('rm-B')).toBe(false);
    expect(internals.seatOrder).toEqual(['rm-A', 'rm-C']);
    expect(Array.from(internals.state.seats.keys()).sort()).toEqual(
      [keyA, keyC].sort(),
    );
    expect(internals.state.seats.has(keyB)).toBe(false);
    expect(internals.state.seats.get(keyA)?.username).toBe('Ada');
    expect(internals.state.seats.get(keyC)?.username).toBe('Cy');
    expect(internals.state.connectedPlayers).toBe(2);
    assertRosterMatchesSeats(internals);

    expect(seatA.playerId).toBeNull();
    expect(seatC.playerId).toBeNull();
    expect(seatA.dropped).toBe(false);
    expect(seatC.dropped).toBe(false);
    expect(seatA.view).toBeInstanceOf(StateView);
    expect(seatA.view).toBe(oldViewA);
    expect(clientA.view).toBe(seatA.view);
    expect(clientC.view).toBe(seatC.view);
    expect(disposeSpyB).toHaveBeenCalledTimes(1);

    expect(internals.world).toBeNull();
    expect(internals.state.winnerId).toBe(-1);
    expect(internals.state.winnerTeamId).toBe(-1);
    expect(internals.state.endReason).toBe('');
    expect(internals.state.phase).toBe('waiting');
    expect(internals.state.countdownSecondsLeft).toBe(0);
    expect(internals.state.players.size).toBe(0);
    expect(internals.state.mode).toBe('ffa');
    expect(internals.state.teamCount).toBe(0);

    // Late expiry and late reconnect for the removed reserved seat are safe.
    expect(() => internals.expireSeat('rm-B')).not.toThrow();
    expect(internals.seats.has('rm-B')).toBe(false);
    expect(internals.state.seats.has(keyB)).toBe(false);
    room.onReconnect(asClient(clientB));
    expect(clientB.leave).toHaveBeenCalledTimes(1);
    expect(internals.seats.has('rm-B')).toBe(false);
    assertRosterMatchesSeats(internals);
  });

  it('creates a fresh world and rune pool on the next startMatch and applies countdown rules', async () => {
    const room = await createRoom();
    const internals = internalsOf(room);
    joinSeated(room, fakeClient('rm2-A'), 'Ada');
    joinSeated(room, fakeClient('rm2-B'), 'Bo');
    internals.startMatch();
    const firstWorld = internals.world;
    if (firstWorld === null) throw new Error('expected world');
    const seatA = seatOf(internals, 'rm2-A');
    const playerIdA = seatA.playerId;
    if (playerIdA === null) throw new Error('expected player');
    expect(firstWorld.grantRune(playerIdA, 'long-dash')).toBe(true);
    expect(firstWorld.grantRune(playerIdA, 'ricochet')).toBe(true);
    internals.handleRevive('rm2-A');

    internals.roomPhase = 'ended';
    internals.state.winnerId = playerIdA;
    internals.resetToLobby();
    expect(internals.world).toBeNull();
    expect(internals.state.winnerId).toBe(-1);

    // ADR-006: there is no automatic countdown based on seat count; after a
    // rematch the room stays in `waiting` with one connected seat until the
    // owner starts it (or here, startMatch is invoked directly).
    internals.syncState();
    expect(internals.state.phase).toBe('waiting');
    expect(internals.state.countdownSecondsLeft).toBe(0);
    expect(internals.world).toBeNull();

    joinSeated(room, fakeClient('rm2-C'), 'Cy');
    internals.startMatch();
    const secondWorld = internals.world;
    if (secondWorld === null) throw new Error('expected new world');
    expect(secondWorld).not.toBe(firstWorld);
    expect(secondWorld.runePool).not.toBe(firstWorld.runePool);
    for (const runeId of ['long-dash', 'ricochet'] as const) {
      expect(secondWorld.runePool.locationOf(runeId)).toEqual({
        kind: 'available',
      });
    }
    expect(Array.from(secondWorld.players.values()).map((p) => p.sessionId)).toEqual([
      'rm2-A',
      'rm2-B',
      'rm2-C',
    ]);
  });
});

describe('FEAT-016 verifier: leave vs drop (BUG-003)', () => {
  it('consented leave in a live match runs the death pipeline, drops Stone, cancels Ascension, and frees the seat', async () => {
    const room = await createRoom();
    const internals = internalsOf(room);
    const clientA = fakeClient('lv-A');
    const clientB = fakeClient('lv-B');
    joinSeated(room, clientA, 'Ada');
    joinSeated(room, clientB, 'Bo');
    internals.startMatch();
    internals.handleRevive('lv-A');

    const world = internals.world;
    if (world === null) throw new Error('expected world');
    const seatA = seatOf(internals, 'lv-A');
    const seatB = seatOf(internals, 'lv-B');
    const keyA = seatA.seatKey;
    const playerIdA = seatA.playerId;
    if (playerIdA === null) throw new Error('expected player');
    const playerA = world.players.get(playerIdA);
    if (playerA === undefined) throw new Error('expected player sim');
    expect(world.grantRune(playerIdA, 'long-dash')).toBe(true);
    expect(world.grantRune(playerIdA, 'ricochet')).toBe(true);
    const stoneId = STONE_IDS[0];
    if (stoneId === undefined) throw new Error('expected stone');
    playerA.stones.add(stoneId);
    world.ascension = { holderId: playerIdA, endsAt: world.now + 25 };
    const schemaA = internals.playerSchemas.get(playerIdA);
    if (schemaA === undefined) throw new Error('expected schema');

    const allowSpy = vi.fn(() => deferred().promise);
    internals.allowReconnection = allowSpy;
    // The leave ends this 2-player match synchronously, so the match-end
    // cleanup clears world.drops before we can inspect it; capture the
    // death-pipeline drops at the moment cleanup runs.
    const capturedDrops: GroundDropSim[] = [];
    const originalClear = world.clearTransientEntities.bind(world);
    vi.spyOn(world, 'clearTransientEntities').mockImplementation(() => {
      capturedDrops.push(...world.drops.values());
      originalClear();
    });

    room.onLeave(asClient(clientA));

    expect(allowSpy).not.toHaveBeenCalled();
    expect(internals.seats.has('lv-A')).toBe(false);
    expect(internals.seatOrder).toEqual(['lv-B']);
    expect(internals.state.seats.has(keyA)).toBe(false);
    expect(internals.state.seats.size).toBe(1);
    expect(internals.state.connectedPlayers).toBe(1);
    expect(internals.state.players.has(String(playerIdA))).toBe(false);
    expect(internals.playerSchemas.has(playerIdA)).toBe(false);
    expect(seatB.view.has(schemaA)).toBe(false);
    expect(world.players.has(playerIdA)).toBe(false);
    expect(world.ascension).toBeNull();
    assertRosterMatchesSeats(internals);
    // Match-end cleanup removes every ground drop from the world.
    expect(world.drops.size).toBe(0);

    const runeDrops = groundDropsFrom(capturedDrops, 'rune');
    expect(runeDrops).toHaveLength(1);
    const droppedRune = runeDrops[0]?.runeId;
    const remainingRune = droppedRune === 'long-dash' ? 'ricochet' : 'long-dash';
    expect(['long-dash', 'ricochet']).toContain(droppedRune);
    expect(world.runePool.locationOf(droppedRune as 'long-dash' | 'ricochet').kind).toBe(
      'ground',
    );
    expect(world.runePool.locationOf(remainingRune)).toEqual({ kind: 'available' });

    const stoneDrops = groundDropsFrom(capturedDrops, 'stone');
    expect(stoneDrops).toHaveLength(1);
    expect(stoneDrops[0]?.stoneId).toBe(stoneId);

    // One live seat remains -> connection-end evaluation ends the match.
    expect(world.matchEnded).toBe(true);
    expect(internals.roomPhase).toBe('ended');
  });

  it('consented leave of an unspawned live seat frees it with no death pipeline', async () => {
    const room = await createRoom();
    const internals = internalsOf(room);
    const clientA = fakeClient('unsp-A');
    const clientB = fakeClient('unsp-B');
    const clientC = fakeClient('unsp-C');
    joinSeated(room, clientA, 'Ada');
    joinSeated(room, clientB, 'Bo');
    joinSeated(room, clientC, 'Cy');
    internals.startMatch();
    const world = internals.world;
    if (world === null) throw new Error('expected world');
    const seatA = seatOf(internals, 'unsp-A');
    const keyA = seatA.seatKey;
    const allowSpy = vi.fn();
    internals.allowReconnection = allowSpy;

    room.onLeave(asClient(clientA));

    expect(allowSpy).not.toHaveBeenCalled();
    expect(internals.seats.has('unsp-A')).toBe(false);
    expect(keyA).not.toBe('unsp-A');
    expect(internals.state.seats.size).toBe(0);
    expect(internals.seatOrder).toEqual(['unsp-B', 'unsp-C']);
    expect(world.drops.size).toBe(0);
    expect(world.matchEnded).toBe(false);
    expect(world.players.size).toBe(2);
    assertRosterMatchesSeats(internals);
  });

  it('transport drop reserves the seat for 60 s and follow-up onLeave does not expire it', async () => {
    const room = await createRoom();
    const internals = internalsOf(room);
    const clientA = fakeClient('dr-A');
    const clientB = fakeClient('dr-B');
    joinSeated(room, clientA, 'Ada');
    joinSeated(room, clientB, 'Bo');
    internals.startMatch();
    internals.handleRevive('dr-A');

    const world = internals.world;
    if (world === null) throw new Error('expected world');
    const seatA = seatOf(internals, 'dr-A');
    const keyA = seatA.seatKey;
    const playerIdA = seatA.playerId;
    if (playerIdA === null) throw new Error('expected player');
    expect(world.grantRune(playerIdA, 'long-dash')).toBe(true);
    expect(world.grantRune(playerIdA, 'ricochet')).toBe(true);

    const reservation = deferred();
    const allowSpy = vi.fn(() => reservation.promise);
    internals.allowReconnection = allowSpy;

    room.onDrop(asClient(clientA));

    expect(RECONNECT_WINDOW_SEC).toBe(60);
    expect(allowSpy).toHaveBeenCalledTimes(1);
    expect(allowSpy.mock.calls[0]?.[1]).toBe(RECONNECT_WINDOW_SEC);
    expect(seatA.dropped).toBe(true);
    expect(internals.seats.has('dr-A')).toBe(true);
    expect(internals.seatOrder).toEqual(['dr-A', 'dr-B']);
    expect(keyA).not.toBe('dr-A');
    expect(internals.state.seats.size).toBe(0);
    expect(internals.state.connectedPlayers).toBe(2);
    assertRosterMatchesSeats(internals);

    const droppedPlayer = world.players.get(playerIdA);
    if (droppedPlayer === undefined) throw new Error('expected reserved player');
    expect(droppedPlayer.alive).toBe(false);
    expect(droppedPlayer.connected).toBe(false);
    const runeDrops = groundDrops(world, 'rune');
    expect(runeDrops).toHaveLength(1);
    const droppedRune = runeDrops[0]?.runeId;
    const remainingRune = droppedRune === 'long-dash' ? 'ricochet' : 'long-dash';
    expect(world.runePool.locationOf(remainingRune)).toEqual({
      kind: 'equipped',
      playerId: playerIdA,
    });
    expect(world.matchEnded).toBe(false);
    expect(internals.state.players.has(String(playerIdA))).toBe(true);

    // SDK transport drop delivers onDrop then onLeave; the follow-up is a no-op.
    room.onLeave(asClient(clientA));
    expect(allowSpy).toHaveBeenCalledTimes(1);
    expect(internals.seats.has('dr-A')).toBe(true);
    expect(seatA.dropped).toBe(true);
    expect(internals.seatOrder).toEqual(['dr-A', 'dr-B']);
    expect(internals.state.seats.size).toBe(0);
    expect(internals.state.connectedPlayers).toBe(2);
    expect(world.players.has(playerIdA)).toBe(true);
    expect(world.runePool.locationOf(remainingRune)).toEqual({
      kind: 'equipped',
      playerId: playerIdA,
    });

    // Reconnect window expiry eliminates the seat and returns the remaining rune.
    reservation.reject(new Error('reconnect window expired'));
    await flushMicrotasks();
    expect(internals.seats.has('dr-A')).toBe(false);
    expect(internals.seatOrder).toEqual(['dr-B']);
    expect(internals.state.seats.has(keyA)).toBe(false);
    expect(internals.state.seats.size).toBe(1);
    expect(internals.state.connectedPlayers).toBe(1);
    expect(internals.state.players.has(String(playerIdA))).toBe(false);
    expect(world.players.has(playerIdA)).toBe(false);
    expect(world.runePool.locationOf(remainingRune)).toEqual({ kind: 'available' });
    expect(world.runePool.locationOf(droppedRune as 'long-dash' | 'ricochet').kind).toBe(
      'ground',
    );
    assertRosterMatchesSeats(internals);
  });

  it('reconnect restores the reserved seat and control; unspawned first spawn works after reconnect', async () => {
    const room = await createRoom();
    const internals = internalsOf(room);
    const clientA = fakeClient('rc-A');
    const clientB = fakeClient('rc-B');
    joinSeated(room, clientA, 'Ada');
    joinSeated(room, clientB, 'Bo');
    internals.startMatch();
    internals.handleRevive('rc-A');

    const world = internals.world;
    if (world === null) throw new Error('expected world');
    const seatA = seatOf(internals, 'rc-A');
    const keyA = seatA.seatKey;
    const playerIdA = seatA.playerId;
    if (playerIdA === null) throw new Error('expected player');
    const reservation = deferred();
    internals.allowReconnection = vi.fn(() => reservation.promise);

    room.onDrop(asClient(clientA));
    expect(seatA.dropped).toBe(true);
    expect(world.players.get(playerIdA)?.connected).toBe(false);

    room.onReconnect(asClient(clientA));

    expect(seatA.dropped).toBe(false);
    expect(clientA.view).toBe(seatA.view);
    expect(clientA.view).toBeInstanceOf(StateView);
    expect(world.players.get(playerIdA)?.connected).toBe(true);
    expect(world.players.get(playerIdA)?.alive).toBe(false);
    expect(internals.seats.has('rc-A')).toBe(true);
    expect(seatOf(internals, 'rc-A').seatKey).toBe(keyA);
    expect(keyA).not.toBe('rc-A');
    expect(internals.state.seats.size).toBe(0);
    expect(internals.state.connectedPlayers).toBe(2);
    expect(clientA.send).toHaveBeenCalledWith(
      SERVER_MESSAGES.WELCOME,
      expect.objectContaining({ seated: true, mode: 'ffa', seatKey: keyA }),
    );
    assertRosterMatchesSeats(internals);

    // Unspawned player dropped and reconnected keeps spawn ability with no death drops.
    const late = fakeClient('rc-late');
    joinSeated(room, late, 'Late');
    const lateSeat = seatOf(internals, 'rc-late');
    const lateId = lateSeat.playerId;
    if (lateId === null) throw new Error('expected late player');
    const dropsBefore = world.drops.size;
    const lateReservation = deferred();
    internals.allowReconnection = vi.fn(() => lateReservation.promise);
    room.onDrop(asClient(late));
    expect(lateSeat.dropped).toBe(true);
    expect(world.drops.size).toBe(dropsBefore);
    expect(world.players.get(lateId)?.connected).toBe(false);

    room.onReconnect(asClient(late));
    expect(lateSeat.dropped).toBe(false);
    expect(world.players.get(lateId)?.connected).toBe(true);
    expect(world.players.get(lateId)?.spawned).toBe(false);

    internals.handleRevive('rc-late');
    expect(world.players.get(lateId)?.alive).toBe(true);
    expect(world.players.get(lateId)?.spawned).toBe(true);
    expect(world.players.get(lateId)?.protectedUntil).toBeCloseTo(
      world.now + BASE_STATS.respawnProtectionSec,
      5,
    );
  });

  it('leave in lobby or ended frees the seat with no death pipeline or reservation', async () => {
    const waitingRoom = await createRoom();
    const waiting = internalsOf(waitingRoom);
    const waitingClient = fakeClient('ll-1');
    joinSeated(waitingRoom, waitingClient, 'Lobby');
    const waitingKey = seatOf(waiting, 'll-1').seatKey;
    const allowSpy = vi.fn();
    waiting.allowReconnection = allowSpy;

    waitingRoom.onLeave(asClient(waitingClient));
    expect(allowSpy).not.toHaveBeenCalled();
    expect(waiting.seats.has('ll-1')).toBe(false);
    expect(waiting.seatOrder).toEqual([]);
    expect(waiting.state.seats.has(waitingKey)).toBe(false);
    expect(waiting.state.seats.size).toBe(0);
    expect(waiting.world).toBeNull();

    const endedRoom = await createRoom();
    const ended = internalsOf(endedRoom);
    ended.roomPhase = 'ended';
    const endedClient = fakeClient('ll-2');
    joinSeated(endedRoom, endedClient, 'Ended');
    const endedKey = seatOf(ended, 'll-2').seatKey;
    const endedAllowSpy = vi.fn();
    ended.allowReconnection = endedAllowSpy;

    endedRoom.onLeave(asClient(endedClient));
    expect(endedAllowSpy).not.toHaveBeenCalled();
    expect(ended.seats.has('ll-2')).toBe(false);
    expect(ended.seatOrder).toEqual([]);
    expect(ended.state.seats.has(endedKey)).toBe(false);
    expect(ended.state.seats.size).toBe(0);
    expect(ended.world).toBeNull();
  });
});

describe('FEAT-016 verifier: randomized roster consistency', () => {
  it('keeps seat map, seatOrder, roster, and lobby JSON leak-free across 60 mixed operations', async () => {
    const room = await createRoom();
    const internals = internalsOf(room);
    const reservation = deferred();
    internals.allowReconnection = vi.fn(() => reservation.promise);

    let seed = 0xc0ffee;
    const nextRandom = (): number => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 0x100000000;
    };
    const pick = <T,>(items: T[]): T | undefined => {
      if (items.length === 0) return undefined;
      const index = Math.floor(nextRandom() * items.length);
      return items[Math.min(index, items.length - 1)];
    };

    let counter = 0;
    let nextSeatKey = 0;
    interface ExpectedSeat {
      seatKey: string;
      username: string;
      dropped: boolean;
    }
    const expected: Array<{ sessionId: string; client: FakeClient; seat: ExpectedSeat }> = [];
    const retiredIds: string[] = [];

    const find = (sessionId: string) =>
      expected.find((entry) => entry.sessionId === sessionId);

    for (let step = 0; step < 60; step += 1) {
      const known = [...expected];
      const opRoll = nextRandom();
      const op =
        expected.length === 0 || opRoll < 0.3
          ? 'join'
          : opRoll < 0.45
            ? 'rename'
            : opRoll < 0.6
              ? 'leave'
              : opRoll < 0.72
                ? 'drop'
                : opRoll < 0.86
                  ? 'start'
                  : 'rematch';

      if (op === 'join' && expected.length < MAX_PLAYERS) {
        counter += 1;
        const sessionId = `sess-${counter}-${Math.floor(nextRandom() * 1e6)}`;
        const client = fakeClient(sessionId);
        const username = `N${Math.floor(nextRandom() * 900 + 100)}`;
        joinSeated(room, client, username);
        const seat = seatOf(internals, sessionId);
        expect(seat.seatKey).toBe(String(nextSeatKey));
        nextSeatKey += 1;
        expected.push({
          sessionId,
          client,
          seat: { seatKey: seat.seatKey, username, dropped: false },
        });
      } else if (op === 'rename') {
        const entry = pick(known);
        if (entry !== undefined) {
          const username = `R${Math.floor(nextRandom() * 900 + 100)}`;
          const serverSeat = seatOf(internals, entry.sessionId);
          const world = internals.world;
          let accepted = false;
          if (
            internals.roomPhase === 'waiting' ||
            internals.roomPhase === 'countdown'
          ) {
            accepted = !serverSeat.dropped;
          } else if (
            world !== null &&
            serverSeat.playerId !== null &&
            (internals.roomPhase === 'playing' ||
              internals.roomPhase === 'overtime')
          ) {
            const player = world.players.get(serverSeat.playerId);
            accepted =
              player !== undefined && player.connected && !player.alive;
          }
          internals.handleUsername(entry.sessionId, { username });
          const live = find(entry.sessionId);
          if (live !== undefined) {
            if (accepted) live.seat.username = username;
            expect(seatOf(internals, entry.sessionId).username).toBe(
              live.seat.username,
            );
          }
        }
      } else if (op === 'leave') {
        const entry = pick(known);
        if (entry !== undefined) {
          room.onLeave(asClient(entry.client));
          const live = find(entry.sessionId);
          if (live !== undefined && !live.seat.dropped) {
            expected.splice(expected.indexOf(live), 1);
            retiredIds.push(entry.sessionId);
          }
        }
      } else if (op === 'drop') {
        const entry = pick(known);
        if (entry !== undefined) {
          const world = internals.world;
          const matchEnded = world === null || world.matchEnded;
          const active =
            world !== null &&
            !matchEnded &&
            (internals.roomPhase === 'playing' ||
              internals.roomPhase === 'overtime') &&
            seatOf(internals, entry.sessionId).playerId !== null;
          room.onDrop(asClient(entry.client));
          const live = find(entry.sessionId);
          if (active) {
            if (live !== undefined) live.seat.dropped = true;
          } else if (live !== undefined) {
            expected.splice(expected.indexOf(live), 1);
            retiredIds.push(entry.sessionId);
          }
        }
      } else if (op === 'start') {
        if (internals.world === null) {
          internals.startMatch();
          internals.syncState();
        }
      } else if (op === 'rematch') {
        internals.resetToLobby();
        for (let i = expected.length - 1; i >= 0; i -= 1) {
          const entry = expected[i];
          if (entry !== undefined && entry.seat.dropped) {
            retiredIds.push(entry.sessionId);
            expected.splice(i, 1);
          } else if (entry !== undefined) {
            entry.seat.dropped = false;
          }
        }
      }

      // Normalize an ended match back to the lobby (as the room's hold timer
      // would) so the next op starts from a well-defined phase.
      if (
        internals.roomPhase === 'ended' ||
        (internals.world !== null && internals.world.matchEnded)
      ) {
        internals.resetToLobby();
        for (let i = expected.length - 1; i >= 0; i -= 1) {
          const entry = expected[i];
          if (entry !== undefined && entry.seat.dropped) {
            retiredIds.push(entry.sessionId);
            expected.splice(i, 1);
          } else if (entry !== undefined) {
            entry.seat.dropped = false;
          }
        }
      }

      // Invariants after every operation.
      expect(internals.seatOrder).toEqual(expected.map((e) => e.sessionId));
      expect(internals.seats.size).toBe(expected.length);
      expect(internals.state.connectedPlayers).toBe(expected.length);
      const inMatch = inMatchPhase(internals);
      for (const entry of expected) {
        const seat = seatOf(internals, entry.sessionId);
        expect(seat.seatKey).toBe(entry.seat.seatKey);
        expect(seat.seatKey).not.toBe(entry.sessionId);
        expect(seat.username).toBe(entry.seat.username);
        expect(seat.dropped).toBe(entry.seat.dropped);
        if (internals.world === null) {
          expect(seat.playerId).toBeNull();
        } else {
          expect(seat.playerId).not.toBeNull();
        }
      }
      if (inMatch) {
        // ADR-005 §1 / RULES §8.4: lobby roster is cleared during the match.
        expect(internals.state.seats.size).toBe(0);
      } else {
        expect(internals.state.seats.size).toBe(expected.length);
        for (const entry of expected) {
          const roster = internals.state.seats.get(entry.seat.seatKey);
          expect(roster).toBeDefined();
          expect(roster?.username).toBe(entry.seat.username);
          expect(roster?.teamId).toBe(255);
        }
        for (const key of internals.state.seats.keys()) {
          expect(expected.some((e) => e.seat.seatKey === key)).toBe(true);
        }
      }
      if (internals.world === null) {
        const json = JSON.stringify(internals.state.toJSON());
        for (const entry of expected) {
          expect(json).not.toContain(entry.sessionId);
        }
        for (const retired of retiredIds) {
          expect(json).not.toContain(retired);
        }
      }
      expect(internals.state.mode).toBe('ffa');
      expect(internals.state.teamCount).toBe(0);
      expect(internals.state.winnerTeamId).toBe(-1);
    }
  });
});

describe('FEAT-016 verifier: client helpers and markup', () => {
  it('parseClientRoute distinguishes /test, home, and /join/<code>', () => {
    expect(parseClientRoute('/test')).toEqual({ kind: 'test' });
    expect(parseClientRoute('/test/')).toEqual({ kind: 'test' });
    expect(parseClientRoute('/')).toEqual({ kind: 'home', joinCode: null });
    expect(parseClientRoute('/testing')).toEqual({
      kind: 'home',
      joinCode: null,
    });
    expect(parseClientRoute('/join/')).toEqual({ kind: 'home', joinCode: null });
    expect(parseClientRoute('/join/ab23cd')).toEqual({
      kind: 'home',
      joinCode: 'AB23CD',
    });
    expect(parseClientRoute('/join/%20ab23cd%20/extra')).toEqual({
      kind: 'home',
      joinCode: 'AB23CD',
    });
    for (const bad of ['ABCDE0', 'ABCDEO', 'ABCDE1', 'ABCDEI', 'ABCDEL', 'ABCDE', 'ABCDEFG']) {
      expect(parseClientRoute(`/join/${bad}`)).toEqual({
        kind: 'home',
        joinCode: null,
      });
    }
  });

  it('lobby helpers format seats, status, and errors per contract', () => {
    const entries = [
      { key: '2', username: 'Zed' },
      { key: '0', username: '  Ada ' },
      { key: '1', username: '   ' },
    ];
    expect(formatLobbySeats(entries)).toEqual(['Ada', 'Player', 'Zed']);
    expect(entries[0]?.username).toBe('Zed');
    expect(formatLobbySeats([])).toEqual([]);
    expect(
      formatLobbySeats([
        { key: '10', username: 'Ten' },
        { key: '2', username: 'Two' },
        { key: '1', username: 'One' },
      ]),
    ).toEqual(['One', 'Two', 'Ten']);

    expect(lobbyStatusText('waiting', 2, 0)).toBe(
      'Waiting for owner to start (2/10)',
    );
    expect(lobbyStatusText('countdown', 4, 0.2)).toBe('Starting in 1s (4/10)');
    expect(lobbyStatusText('countdown', 4, 0)).toBe('Starting in 0s (4/10)');
    expect(lobbyStatusText('ended', 4, 0)).toBe('Match ended');
    expect(lobbyStatusText('playing', 4, 0)).toBe('');

    expect(INVALID_ROOM_CODE_ERROR).toBe('Enter a valid 6-character room code');
    expect(mapJoinError(new Error('Room is full'))).toBe('Room is full');
    expect(mapJoinError(new Error('room "ABC234" is locked'))).toBe(
      'Room is full',
    );
    expect(mapJoinError(new Error('room "ZZZZZZ" not found'))).toBe(
      'Room not found',
    );
    expect(mapJoinError({ code: 404 })).toBe('Room not found');
    expect(mapJoinError({ code: 522 })).toBe('Room not found');
    expect(mapJoinError(new Error('room was disposed'))).toBe('Room not found');
    expect(mapJoinError(new Error('socket closed'))).toBe(
      'Connection failed — is the server running?',
    );
    expect(mapJoinError(undefined)).toBe(
      'Connection failed — is the server running?',
    );
  });

  it('index.html exposes home screen, lobby info, leave button, and keeps footer hint', () => {
    const html = readFileSync(
      new URL('../packages/client/index.html', import.meta.url),
      'utf8',
    );
    for (const id of [
      'home-screen',
      'home-username-input',
      'home-create-button',
      'home-join-code',
      'home-join-button',
      'home-error',
      'lobby-info',
      'lobby-room-code',
      'copy-room-code-button',
      'lobby-status',
      'lobby-players',
      'leave-room-button',
      'revive-button',
      'username-input',
    ]) {
      expect(html).toContain(`id="${id}"`);
    }
    expect(html).toContain('1–4 drop rune');
  });

  it('client main.ts only uses joinOrCreate for the test room and uses create/joinById/leave(true) for arena', () => {
    const source = readFileSync(
      new URL('../packages/client/src/main.ts', import.meta.url),
      'utf8',
    );
    const matches = source.match(/joinOrCreate\(/g) ?? [];
    expect(matches).toHaveLength(1);
    expect(source).toContain('client.joinOrCreate(TEST_ROOM_NAME');
    expect(source).toContain('client.create(ROOM_NAME');
    expect(source).toContain('client.joinById(joinCode');
    expect(source).toContain('room.leave(true)');
    expect(source).not.toContain('SPECTATOR');
    expect(source).toContain('#lobby-info');
    expect(source).toContain('#leave-room-button');
  });
});
