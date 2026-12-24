import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_LOADOUT,
  MAX_PLAYERS,
  SERVER_MESSAGES,
  STARTER_MAP,
  TEST_ROOM_NAME,
  type LmbSpellId,
  type RmbSpellId,
} from '@spellrune/shared';
import type { Client } from 'colyseus';
import { ArenaRoom } from '../packages/server/src/room/ArenaRoom.js';
import type { ArenaState } from '../packages/server/src/room/ArenaState.js';
import { World } from '../packages/server/src/sim/World.js';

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
  flushPendingWelcomes(): void;
  handleLoadout(sessionId: string, raw: unknown): void;
  handleUsername(sessionId: string, raw: unknown): void;
  handleRevive(sessionId: string): void;
  startMatch(): void;
  syncState(): void;
}

interface DisposableRoom {
  _simulationInterval?: ReturnType<typeof setInterval>;
  clock?: { stop?: () => void };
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

/** Public lobby roster key for a seated session (never the sessionId itself). */
function lobbySeatKey(internals: RoomInternals, sessionId: string): string {
  const seat = internals.seats.get(sessionId);
  if (seat === undefined) throw new Error(`expected seat ${sessionId}`);
  return seat.seatKey;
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

describe('FEAT-016 room admission', () => {
  it('admits a waiting-room join with a lobby seat and username', async () => {
    const room = await createRoom();
    const internals = internalsOf(room);
    const client = fakeClient('wait-1');
    internals.clients.push(client);

    room.onJoin(asClient(client), { username: 'Ada' });

    const seat = internals.seats.get('wait-1');
    expect(seat).toBeDefined();
    expect(seat?.playerId).toBeNull();
    expect(seat?.username).toBe('Ada');
    expect(internals.seatOrder).toContain('wait-1');
    const seatKey = lobbySeatKey(internals, 'wait-1');
    expect(seatKey).not.toBe('wait-1');
    expect(internals.state.seats.has(seatKey)).toBe(true);
    expect(internals.state.seats.has('wait-1')).toBe(false);
    const entry = internals.state.seats.get(seatKey);
    expect(entry?.username).toBe('Ada');
    expect(entry?.teamId).toBe(255);
    expect(internals.state.connectedPlayers).toBe(1);
    // Welcome is deferred to the next fixed tick so the client can register
    // its message handlers after the join handshake completes.
    expect(client.send).not.toHaveBeenCalledWith(
      SERVER_MESSAGES.WELCOME,
      expect.anything(),
    );
    internals.flushPendingWelcomes();
    expect(client.send).toHaveBeenCalledWith(
      SERVER_MESSAGES.WELCOME,
      expect.objectContaining({ seated: true, mode: 'ffa', teamCount: 0 }),
    );
  });

  it('admits a join-in-progress as unspawned and supports loadout, username and revive', async () => {
    const room = await createRoom();
    const internals = internalsOf(room);
    internals.roomPhase = 'playing';
    const world = new World({
      seed: 1,
      mapData: { ...STARTER_MAP, camps: [], sanctums: [] },
    });
    internals.world = world;
    const client = fakeClient('late-1');
    internals.clients.push(client);

    room.onJoin(asClient(client), { username: 'Late' });

    const seat = internals.seats.get('late-1');
    expect(seat).toBeDefined();
    expect(internals.seatOrder).toContain('late-1');
    const playerId = seat?.playerId ?? null;
    expect(playerId).not.toBeNull();
    if (playerId === null) throw new Error('expected join-in-progress player');
    const player = world.players.get(playerId);
    expect(player).toBeDefined();
    if (player === undefined) throw new Error('expected world player');
    expect(player.sessionId).toBe('late-1');
    expect(player.alive).toBe(false);
    expect(player.spawned).toBe(false);
    expect(player.username).toBe('Late');
    expect(player.lmbSpellId).toBe(DEFAULT_LOADOUT.lmbSpellId);
    expect(player.rmbSpellId).toBe(DEFAULT_LOADOUT.rmbSpellId);
    expect(internals.state.players.has(String(playerId))).toBe(true);
    expect(internals.state.connectedPlayers).toBe(1);
    // RULES §8.4: the lobby roster is lobby-only; a live match exposes none.
    expect(internals.state.seats.size).toBe(0);
    internals.flushPendingWelcomes();
    expect(client.send).toHaveBeenCalledWith(
      SERVER_MESSAGES.WELCOME,
      expect.objectContaining({ seated: true }),
    );

    // Loadout and username are accepted while the joiner is still unspawned.
    internals.handleLoadout('late-1', {
      lmbSpellId: 'flame-wave',
      rmbSpellId: 'astral-hook',
    });
    expect(seat?.lmbSpellId).toBe('flame-wave');
    expect(seat?.rmbSpellId).toBe('astral-hook');
    expect(player.lmbSpellId).toBe('flame-wave');
    expect(player.rmbSpellId).toBe('astral-hook');

    internals.handleUsername('late-1', { username: 'Later' });
    expect(seat?.username).toBe('Later');
    expect(player.username).toBe('Later');
    // The live-match username update must not repopulate the lobby roster.
    expect(internals.state.seats.size).toBe(0);

    internals.handleRevive('late-1');
    expect(player.alive).toBe(true);
    expect(player.spawned).toBe(true);
    expect(player.protectedUntil).toBeGreaterThan(world.now);
  });

  it('admits an ended-room join as a seated non-participant', async () => {
    const room = await createRoom();
    const internals = internalsOf(room);
    internals.roomPhase = 'ended';
    const client = fakeClient('ended-1');

    room.onJoin(asClient(client), { username: 'Gone' });

    const seat = internals.seats.get('ended-1');
    expect(seat).toBeDefined();
    expect(seat?.playerId).toBeNull();
    expect(internals.world).toBeNull();
    expect(internals.seatOrder).toContain('ended-1');
    expect(
      internals.state.seats.get(lobbySeatKey(internals, 'ended-1'))?.username,
    ).toBe('Gone');
    expect(internals.state.connectedPlayers).toBe(1);
  });

  it('rejects the 11th join with Room is full', async () => {
    const room = await createRoom();
    const internals = internalsOf(room);

    for (let i = 0; i < MAX_PLAYERS; i += 1) {
      room.onJoin(asClient(fakeClient(`cap-${i}`)), { username: `P${i}` });
    }
    expect(internals.seats.size).toBe(MAX_PLAYERS);

    expect(() =>
      room.onJoin(asClient(fakeClient('cap-over')), { username: 'Extra' }),
    ).toThrow('Room is full');
    expect(internals.seats.size).toBe(MAX_PLAYERS);
    expect(internals.state.seats.size).toBe(MAX_PLAYERS);
    expect(internals.state.connectedPlayers).toBe(MAX_PLAYERS);
  });

  it('admits test-room joins up to capacity without spectators', async () => {
    const room = new ArenaRoom();
    room.roomName = TEST_ROOM_NAME;
    await room.onCreate({});
    track(room);
    const internals = internalsOf(room);
    const first = fakeClient('test-0');
    internals.clients.push(first);

    room.onJoin(asClient(first));
    expect(internals.seats.size).toBe(1);
    expect(internals.seatOrder).toContain('test-0');
    // The test room runs live (`playing`), where the lobby roster stays empty.
    expect(internals.state.seats.size).toBe(0);
    expect(lobbySeatKey(internals, 'test-0')).not.toBe('test-0');
    expect(internals.state.connectedPlayers).toBe(1);
    internals.flushPendingWelcomes();
    expect(first.send).toHaveBeenCalledWith(
      SERVER_MESSAGES.WELCOME,
      expect.objectContaining({ seated: true }),
    );

    for (let i = 1; i < MAX_PLAYERS; i += 1) {
      room.onJoin(asClient(fakeClient(`test-${i}`)));
    }
    expect(internals.seats.size).toBe(MAX_PLAYERS);
    expect(() => room.onJoin(asClient(fakeClient('test-over')))).toThrow(
      'Room is full',
    );
  });

  it('keeps lobby seats in sync through username, drop and removal', async () => {
    const room = await createRoom();
    const internals = internalsOf(room);
    room.onJoin(asClient(fakeClient('lobby-1')), { username: 'Ada' });

    const seatKey = lobbySeatKey(internals, 'lobby-1');
    internals.handleUsername('lobby-1', { username: 'Nova' });
    expect(internals.state.seats.get(seatKey)?.username).toBe('Nova');

    const seat = internals.seats.get('lobby-1');
    if (seat === undefined) throw new Error('expected seat');
    seat.dropped = true;
    internals.syncState();
    expect(internals.state.seats.has(seatKey)).toBe(true);
    expect(internals.state.connectedPlayers).toBe(internals.seats.size);

    internals.seats.delete('lobby-1');
    internals.syncState();
    expect(internals.state.seats.has(seatKey)).toBe(false);
    expect(internals.state.seats.size).toBe(0);
    expect(internals.state.connectedPlayers).toBe(0);
  });

  it('starts in FFA with no teams and no winner team', async () => {
    const room = await createRoom();
    const internals = internalsOf(room);

    expect(internals.state.mode).toBe('ffa');
    expect(internals.state.teamCount).toBe(0);
    expect(internals.state.winnerTeamId).toBe(-1);

    room.onJoin(asClient(fakeClient('ffa-1')), { username: 'Solo' });
    internals.startMatch();
    internals.syncState();

    expect(internals.state.mode).toBe('ffa');
    expect(internals.state.teamCount).toBe(0);
    expect(internals.state.winnerTeamId).toBe(-1);
  });
});
