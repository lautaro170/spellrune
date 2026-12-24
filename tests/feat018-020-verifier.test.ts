/**
 * Independent verifier suite for ADR-006 / FEAT-018 (owner + in-lobby settings
 * + 5 s start), FEAT-019 (Squads team boxes + manual team select) and FEAT-020
 * (Stone drop button). Derived from docs/adr/ADR-006, docs/RULES.md and
 * docs/TUNING.md, not from the implementer's tests.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import type { Client } from 'colyseus';
import type { StateView } from '@colyseus/schema';
import {
  ASCENSION_DURATION_SEC,
  BASE_STATS,
  LOBBY_COUNTDOWN_SEC,
  MAX_PLAYERS,
  RUNE_TUNING,
  SERVER_MESSAGES,
  SIM_DT_SEC,
  STARTER_MAP,
  STONE_IDS,
  TEST_ROOM_NAME,
  isValidDropStoneMessage,
  isValidSelectTeamMessage,
  isValidStartGameMessage,
  sanitizeRoomOptionsMessage,
  type MapData,
} from '@spellrune/shared';
import { ArenaRoom } from '../packages/server/src/room/ArenaRoom.js';
import type { ArenaState } from '../packages/server/src/room/ArenaState.js';
import type { PlayerSim } from '../packages/server/src/sim/entities.js';
import { World } from '../packages/server/src/sim/World.js';
import {
  groupLobbyTeams,
  isRoomOwner,
} from '../packages/client/src/ui/lobby.js';
import { shouldShowDropStoneButton } from '../packages/client/src/ui/hud.js';

const OPEN_MAP: MapData = {
  ...STARTER_MAP,
  colliders: [],
  camps: [],
  sanctums: [],
};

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
  username: string;
  seatKey: string;
  teamId: number | null;
  view: StateView;
}

interface RoomInternals {
  state: ArenaState;
  roomPhase: 'waiting' | 'countdown' | 'playing' | 'overtime' | 'ended';
  world: World | null;
  seats: Map<string, SeatInternals>;
  seatOrder: string[];
  clients: FakeClient[];
  countdownSeconds: number;
  countdownRemaining: number;
  allowReconnection: ReturnType<typeof vi.fn>;
  handleRoomOptions(sessionId: string, raw: unknown): void;
  handleSelectTeam(sessionId: string, raw: unknown): void;
  handleStartGame(sessionId: string): void;
  handleDropStone(sessionId: string): void;
  handleRevive(sessionId: string): void;
  expireSeat(sessionId: string): void;
  startMatch(): void;
  resetToLobby(): void;
  tickRoom(dt: number): void;
  syncState(): void;
  flushPendingWelcomes(): void;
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

async function createRoom(
  options: unknown = { mode: 'ffa' },
): Promise<ArenaRoom> {
  const room = new ArenaRoom();
  await room.onCreate(options);
  return track(room);
}

async function createTestRoom(): Promise<ArenaRoom> {
  const room = new ArenaRoom();
  room.roomName = TEST_ROOM_NAME;
  await room.onCreate({});
  return track(room);
}

function internalsOf(room: ArenaRoom): RoomInternals {
  return room as unknown as RoomInternals;
}

function join(
  room: ArenaRoom,
  sessionId: string,
  username: string = sessionId,
): FakeClient {
  const client = fakeClient(sessionId);
  const internals = internalsOf(room);
  internals.clients.push(client);
  room.onJoin(asClient(client), { username });
  return client;
}

function seatOf(internals: RoomInternals, sessionId: string): SeatInternals {
  const seat = internals.seats.get(sessionId);
  if (seat === undefined) throw new Error(`expected seat ${sessionId}`);
  return seat;
}

function playerOf(internals: RoomInternals, sessionId: string): PlayerSim {
  const seat = seatOf(internals, sessionId);
  const player = internals.world?.players.get(seat.playerId ?? -1);
  if (player === undefined) throw new Error(`expected player ${sessionId}`);
  return player;
}

function teamsOf(
  internals: RoomInternals,
  sessionIds: readonly string[],
): Array<number | null> {
  return sessionIds.map((sessionId) => seatOf(internals, sessionId).teamId);
}

function welcomeRecord(client: FakeClient): Record<string, unknown> {
  const call = client.send.mock.calls.find(
    ([type]) => type === SERVER_MESSAGES.WELCOME,
  );
  if (call === undefined) throw new Error('expected welcome message');
  return call[1] as Record<string, unknown>;
}

function stepMany(world: World, ticks: number): void {
  for (let i = 0; i < ticks; i += 1) {
    world.step(SIM_DT_SEC);
  }
}

function stoneDropsOf(world: World) {
  return [...world.drops.values()].filter((drop) => drop.kind === 'stone');
}

function makeWorld(mapData: MapData = OPEN_MAP, seed = 41): World {
  return new World({ seed, mapData });
}

function stoneIdAt(index: number): (typeof STONE_IDS)[number] {
  const id = STONE_IDS[index];
  if (id === undefined) throw new Error(`expected stone ${index}`);
  return id;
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

// ---------------------------------------------------------------------------
// Protocol helpers
// ---------------------------------------------------------------------------

describe('ADR-006 verifier: protocol and constants', () => {
  it('exposes LOBBY_COUNTDOWN_SEC = 5 and validates room-options payloads', () => {
    expect(LOBBY_COUNTDOWN_SEC).toBe(5);
    expect(sanitizeRoomOptionsMessage({ mode: 'ffa' })).toEqual({
      mode: 'ffa',
      teamCount: 0,
    });
    expect(sanitizeRoomOptionsMessage({ mode: 'ffa', teamCount: 3 })).toEqual({
      mode: 'ffa',
      teamCount: 0,
    });
    for (const teamCount of [2, 3, 4, 5]) {
      expect(
        sanitizeRoomOptionsMessage({ mode: 'squads', teamCount }),
      ).toEqual({ mode: 'squads', teamCount });
    }
    for (const bad of [
      undefined,
      null,
      [],
      'ffa',
      7,
      {},
      { mode: 'duel' },
      { mode: '' },
      { mode: 'squads' },
      { mode: 'squads', teamCount: 0 },
      { mode: 'squads', teamCount: 1 },
      { mode: 'squads', teamCount: 6 },
      { mode: 'squads', teamCount: 2.5 },
      { mode: 'squads', teamCount: '2' },
      { mode: 'ffa', teamCount: 1 },
      { mode: 'ffa', teamCount: 6 },
      { mode: 'ffa', teamCount: 2.5 },
    ]) {
      expect(sanitizeRoomOptionsMessage(bad)).toBeNull();
    }
  });

  it('validates select-team and empty-payload start-game/drop-stone messages', () => {
    expect(isValidSelectTeamMessage({ teamId: 0 })).toBe(true);
    expect(isValidSelectTeamMessage({ teamId: 4 })).toBe(true);
    for (const bad of [
      undefined,
      null,
      [],
      '0',
      0,
      {},
      { teamId: -1 },
      { teamId: 1.5 },
      { teamId: '0' },
      { teamId: null },
      { teamId: Number.NaN },
    ]) {
      expect(isValidSelectTeamMessage(bad)).toBe(false);
    }
    for (const valid of [undefined, null, {}]) {
      expect(isValidStartGameMessage(valid)).toBe(true);
      expect(isValidDropStoneMessage(valid)).toBe(true);
    }
    for (const bad of [[], 'start', 1, true]) {
      expect(isValidStartGameMessage(bad)).toBe(false);
      expect(isValidDropStoneMessage(bad)).toBe(false);
    }
  });
});

// ---------------------------------------------------------------------------
// Owner lifecycle
// ---------------------------------------------------------------------------

describe('ADR-006 verifier: room owner', () => {
  it('first seated player owns; ownerSeatKey is the seat key, never a sessionId; welcome carries own seatKey', async () => {
    const room = await createRoom();
    const internals = internalsOf(room);
    const clientA = join(room, 'own-secret-a', 'Ada');
    const clientB = join(room, 'own-secret-b', 'Bo');
    const keyA = seatOf(internals, 'own-secret-a').seatKey;
    const keyB = seatOf(internals, 'own-secret-b').seatKey;
    expect(keyA).not.toBe('own-secret-a');
    expect(keyB).not.toBe('own-secret-b');
    expect(internals.state.ownerSeatKey).toBe(keyA);
    expect(internals.state.ownerSeatKey).not.toBe('own-secret-a');
    expect(internals.state.seats.get(keyA)?.username).toBe('Ada');

    internals.flushPendingWelcomes();
    const welcomeA = welcomeRecord(clientA);
    const welcomeB = welcomeRecord(clientB);
    expect(welcomeA.seatKey).toBe(keyA);
    expect(welcomeB.seatKey).toBe(keyB);
    expect(welcomeA.seatKey).not.toBe('own-secret-a');
    expect(welcomeB.seatKey).not.toBe('own-secret-b');

    const json = JSON.stringify(internals.state.toJSON());
    expect(json).toContain('ownerSeatKey');
    expect(json).not.toContain('own-secret-a');
    expect(json).not.toContain('own-secret-b');
  });

  it('transfers ownership on lobby leave in seatOrder; a rejoining previous owner does not reclaim', async () => {
    const room = await createRoom();
    const internals = internalsOf(room);
    join(room, 'own-l-a', 'Ada');
    const clientB = join(room, 'own-l-b', 'Bo');
    join(room, 'own-l-c', 'Cy');
    const keyB = seatOf(internals, 'own-l-b').seatKey;
    const keyC = seatOf(internals, 'own-l-c').seatKey;
    expect(internals.state.ownerSeatKey).toBe(
      seatOf(internals, 'own-l-a').seatKey,
    );

    room.onLeave(asClient(internals.clients[0] as FakeClient));
    expect(internals.seats.has('own-l-a')).toBe(false);
    expect(internals.state.ownerSeatKey).toBe(keyB);

    // Previous owner rejoins as a new seat; ownership stays with B.
    join(room, 'own-l-a2', 'Ada');
    expect(internals.state.ownerSeatKey).toBe(keyB);

    // Owner B leaves in the lobby; earliest connected remaining seat is C.
    room.onLeave(asClient(clientB));
    expect(internals.seats.has('own-l-b')).toBe(false);
    expect(internals.state.ownerSeatKey).toBe(keyC);
  });

  it('transfers on match transport drop and expiry, skips dropped seats, never reclaims on reconnect, clears when none connected', async () => {
    const room = await createRoom();
    const internals = internalsOf(room);
    const clientA = join(room, 'own-m-a', 'Ada');
    const clientB = join(room, 'own-m-b', 'Bo');
    const clientC = join(room, 'own-m-c', 'Cy');
    const keyA = seatOf(internals, 'own-m-a').seatKey;
    const keyB = seatOf(internals, 'own-m-b').seatKey;
    const keyC = seatOf(internals, 'own-m-c').seatKey;
    internals.startMatch();
    internals.syncState();
    expect(internals.state.ownerSeatKey).toBe(keyA);
    expect(internals.state.ownerSeatKey).not.toBe('own-m-a');

    internals.allowReconnection = vi.fn(() => new Promise<Client>(() => {}));
    room.onDrop(asClient(clientA));
    expect(seatOf(internals, 'own-m-a').dropped).toBe(true);
    expect(internals.state.ownerSeatKey).toBe(keyB);

    // Reconnect does not reclaim ownership for the previous owner.
    room.onReconnect(asClient(clientA));
    expect(seatOf(internals, 'own-m-a').dropped).toBe(false);
    expect(internals.state.ownerSeatKey).toBe(keyB);

    // Drop A and B: ownership skips dropped/reserved seats to C.
    room.onDrop(asClient(clientA));
    room.onDrop(asClient(clientB));
    expect(seatOf(internals, 'own-m-b').dropped).toBe(true);
    expect(internals.state.ownerSeatKey).toBe(keyC);

    // Drop C too: no connected seat remains, owner clears.
    room.onDrop(asClient(clientC));
    expect(internals.state.ownerSeatKey).toBe('');

    // Reserved-seat expiry transfers ownership to the earliest connected seat.
    const expiryRoom = await createRoom();
    const expiry = internalsOf(expiryRoom);
    const expireA = join(expiryRoom, 'own-e-a', 'Ada');
    join(expiryRoom, 'own-e-b', 'Bo');
    const expiryKeyB = seatOf(expiry, 'own-e-b').seatKey;
    expiry.startMatch();
    expiry.syncState();
    expiry.allowReconnection = vi.fn(() => new Promise<Client>(() => {}));
    expiryRoom.onDrop(asClient(expireA));
    expect(expiry.state.ownerSeatKey).toBe(
      seatOf(expiry, 'own-e-b').seatKey,
    );
    expiry.expireSeat('own-e-a');
    expect(expiry.seats.has('own-e-a')).toBe(false);
    expect(expiry.state.ownerSeatKey).toBe(expiryKeyB);
  });
});

// ---------------------------------------------------------------------------
// room-options
// ---------------------------------------------------------------------------

describe('ADR-006 verifier: room-options and team reconciliation', () => {
  it('accepts room-options only from the owner while waiting; invalid payloads are ignored', async () => {
    const room = await createRoom();
    const internals = internalsOf(room);
    join(room, 'opt-a', 'Ada');
    join(room, 'opt-b', 'Bo');
    join(room, 'opt-c', 'Cy');
    join(room, 'opt-d', 'Di');
    const ids = ['opt-a', 'opt-b', 'opt-c', 'opt-d'];

    // Non-owner requests are ignored.
    internals.handleRoomOptions('opt-b', { mode: 'squads', teamCount: 2 });
    expect(internals.state.mode).toBe('ffa');
    expect(internals.state.teamCount).toBe(0);
    expect(teamsOf(internals, ids)).toEqual([null, null, null, null]);

    for (const bad of [
      undefined,
      null,
      [],
      'ffa',
      7,
      {},
      { mode: 'duel' },
      { mode: 'squads' },
      { mode: 'squads', teamCount: 1 },
      { mode: 'squads', teamCount: 6 },
      { mode: 'squads', teamCount: 2.5 },
      { mode: 'squads', teamCount: '2' },
      { mode: 'ffa', teamCount: 1 },
      { mode: 'ffa', teamCount: 2.5 },
    ]) {
      internals.handleRoomOptions('opt-a', bad);
      expect(internals.state.mode).toBe('ffa');
      expect(internals.state.teamCount).toBe(0);
      expect(teamsOf(internals, ids)).toEqual([null, null, null, null]);
    }

    // Valid Squads switch updates state and auto-balances null teams.
    internals.handleRoomOptions('opt-a', { mode: 'squads', teamCount: 2 });
    expect(internals.state.mode).toBe('squads');
    expect(internals.state.teamCount).toBe(2);
    expect(teamsOf(internals, ids)).toEqual([0, 1, 0, 1]);
    for (const sessionId of ids) {
      const seat = seatOf(internals, sessionId);
      expect(internals.state.seats.get(seat.seatKey)?.teamId).toBe(seat.teamId);
    }

    // FFA clears all seat teams and roster team ids.
    internals.handleRoomOptions('opt-a', { mode: 'ffa' });
    expect(internals.state.mode).toBe('ffa');
    expect(internals.state.teamCount).toBe(0);
    expect(teamsOf(internals, ids)).toEqual([null, null, null, null]);
    for (const sessionId of ids) {
      const seat = seatOf(internals, sessionId);
      expect(internals.state.seats.get(seat.seatKey)?.teamId).toBe(255);
    }
  });

  it('reconciles deterministically: preserves valid teams and auto-balances invalid/null to fewest (ties lowest)', async () => {
    const room = await createRoom({ mode: 'squads', teamCount: 5 });
    const internals = internalsOf(room);
    const ids = ['rec-a', 'rec-b', 'rec-c', 'rec-d', 'rec-e'];
    for (const id of ids) join(room, id);
    expect(teamsOf(internals, ids)).toEqual([0, 1, 2, 3, 4]);

    // Reduce to 2 teams: 0/1 are valid and preserved; 2/3/4 auto-balance.
    internals.handleRoomOptions('rec-a', { mode: 'squads', teamCount: 2 });
    expect(teamsOf(internals, ids)).toEqual([0, 1, 0, 1, 0]);
    for (const id of ids) {
      const seat = seatOf(internals, id);
      expect(internals.state.seats.get(seat.seatKey)?.teamId).toBe(seat.teamId);
    }

    // Switch to FFA then back to 3 teams: null teams auto-balance deterministically.
    internals.handleRoomOptions('rec-a', { mode: 'ffa' });
    expect(teamsOf(internals, ids)).toEqual([null, null, null, null, null]);
    internals.handleRoomOptions('rec-a', { mode: 'squads', teamCount: 3 });
    expect(teamsOf(internals, ids)).toEqual([0, 1, 2, 0, 1]);
    for (const id of ids) {
      const seat = seatOf(internals, id);
      expect(internals.state.seats.get(seat.seatKey)?.teamId).toBe(seat.teamId);
    }
  });

  it('ignores mode/teamCount changes during countdown/playing and allows them again after rematch', async () => {
    const room = await createRoom({ mode: 'squads', teamCount: 2 });
    const internals = internalsOf(room);
    join(room, 'phase-a', 'Ada');
    join(room, 'phase-b', 'Bo');
    internals.handleStartGame('phase-a');
    expect(internals.roomPhase).toBe('countdown');

    internals.handleRoomOptions('phase-a', { mode: 'ffa' });
    expect(internals.state.mode).toBe('squads');
    expect(internals.state.teamCount).toBe(2);
    expect(teamsOf(internals, ['phase-a', 'phase-b'])).toEqual([0, 1]);

    internals.tickRoom(LOBBY_COUNTDOWN_SEC + 0.1);
    expect(internals.roomPhase).toBe('playing');
    internals.handleRoomOptions('phase-a', {
      mode: 'squads',
      teamCount: 3,
    });
    expect(internals.state.teamCount).toBe(2);

    internals.resetToLobby();
    expect(internals.roomPhase).toBe('waiting');
    internals.handleRoomOptions('phase-a', { mode: 'squads', teamCount: 3 });
    expect(internals.state.mode).toBe('squads');
    expect(internals.state.teamCount).toBe(3);
  });
});

// ---------------------------------------------------------------------------
// start-game / countdown
// ---------------------------------------------------------------------------

describe('ADR-006 verifier: owner-started 5 s countdown', () => {
  it('start-game is owner-only and waiting-only; enters a 5 s countdown and does not restart it', async () => {
    const room = await createRoom();
    const internals = internalsOf(room);
    join(room, 'sg-a', 'Ada');
    join(room, 'sg-b', 'Bo');
    expect(internals.countdownSeconds).toBe(LOBBY_COUNTDOWN_SEC);

    internals.handleStartGame('sg-b');
    expect(internals.roomPhase).toBe('waiting');
    expect(internals.countdownRemaining).toBe(0);

    internals.handleStartGame('sg-a');
    expect(internals.roomPhase).toBe('countdown');
    expect(internals.countdownRemaining).toBe(5);
    internals.syncState();
    expect(internals.state.phase).toBe('countdown');
    expect(internals.state.countdownSecondsLeft).toBe(5);

    internals.tickRoom(1);
    expect(internals.countdownRemaining).toBeCloseTo(4, 5);
    internals.handleStartGame('sg-a');
    expect(internals.countdownRemaining).toBeCloseTo(4, 5);

    internals.tickRoom(4.1);
    expect(internals.roomPhase).toBe('playing');
    const world = internals.world;
    expect(world).not.toBeNull();
    internals.handleStartGame('sg-a');
    expect(internals.roomPhase).toBe('playing');
    expect(internals.world).toBe(world);
  });

  it('never auto-starts from seat count or team coverage, including 10 seats', async () => {
    const ffaRoom = await createRoom();
    const ffa = internalsOf(ffaRoom);
    for (let i = 0; i < MAX_PLAYERS; i += 1) join(ffaRoom, `auto-f-${i}`);
    for (let i = 0; i < 20; i += 1) ffa.tickRoom(1 / 30);
    expect(ffa.roomPhase).toBe('waiting');
    expect(ffa.world).toBeNull();

    const squadsRoom = await createRoom({ mode: 'squads', teamCount: 5 });
    const squads = internalsOf(squadsRoom);
    for (let i = 0; i < MAX_PLAYERS; i += 1) join(squadsRoom, `auto-s-${i}`);
    for (let i = 0; i < 20; i += 1) squads.tickRoom(1 / 30);
    expect(squads.roomPhase).toBe('waiting');
    expect(squads.world).toBeNull();
  });

  it('countdown continues through owner transfer, leaves, and team changes and starts on expiry', async () => {
    const room = await createRoom({ mode: 'squads', teamCount: 3 });
    const internals = internalsOf(room);
    const clientA = join(room, 'cd-a', 'Ada');
    join(room, 'cd-b', 'Bo');
    join(room, 'cd-c', 'Cy');
    expect(teamsOf(internals, ['cd-a', 'cd-b', 'cd-c'])).toEqual([0, 1, 2]);

    internals.handleStartGame('cd-a');
    expect(internals.roomPhase).toBe('countdown');

    // Team selection remains allowed during countdown.
    internals.handleSelectTeam('cd-c', { teamId: 0 });
    expect(seatOf(internals, 'cd-c').teamId).toBe(0);
    expect(internals.roomPhase).toBe('countdown');

    // Owner leaves during countdown: seat freed, ownership transfers, countdown runs on.
    room.onDrop(asClient(clientA));
    expect(internals.seats.has('cd-a')).toBe(false);
    expect(internals.state.ownerSeatKey).toBe(seatOf(internals, 'cd-b').seatKey);
    expect(internals.roomPhase).toBe('countdown');

    internals.tickRoom(LOBBY_COUNTDOWN_SEC - 0.1);
    expect(internals.roomPhase).toBe('countdown');
    internals.tickRoom(0.2);
    expect(internals.roomPhase).toBe('playing');
    expect(internals.world).not.toBeNull();
    expect(internals.seats.size).toBe(2);
  });

  it('solo owner with empty teams can start and expire into a match; countdownSeconds 0 starts immediately', async () => {
    const soloRoom = await createRoom({ mode: 'squads', teamCount: 3 });
    const solo = internalsOf(soloRoom);
    join(soloRoom, 'solo-a', 'Ada');
    solo.handleStartGame('solo-a');
    expect(solo.roomPhase).toBe('countdown');
    solo.tickRoom(LOBBY_COUNTDOWN_SEC + 0.1);
    expect(solo.roomPhase).toBe('playing');
    expect(solo.world?.players.size).toBe(1);
    expect(playerOf(solo, 'solo-a').teamId).toBe(0);

    const instantRoom = await createRoom();
    const instant = internalsOf(instantRoom);
    join(instantRoom, 'instant-a', 'Ada');
    instant.countdownSeconds = 0;
    instant.handleStartGame('instant-a');
    expect(instant.roomPhase).toBe('playing');
    expect(instant.world).not.toBeNull();
  });
});

// ---------------------------------------------------------------------------
// select-team
// ---------------------------------------------------------------------------

describe('ADR-006 verifier: manual team selection', () => {
  it('allows waiting/countdown Squads selection with no cap or empty-team requirement; ignores invalid/FFA requests', async () => {
    const room = await createRoom({ mode: 'squads', teamCount: 3 });
    const internals = internalsOf(room);
    join(room, 'st-a', 'Ada');
    join(room, 'st-b', 'Bo');
    join(room, 'st-c', 'Cy');
    const ids = ['st-a', 'st-b', 'st-c'];
    expect(teamsOf(internals, ids)).toEqual([0, 1, 2]);

    internals.handleSelectTeam('ghost', { teamId: 0 });
    expect(teamsOf(internals, ids)).toEqual([0, 1, 2]);

    // Move A into team 2, leaving team 0 empty.
    internals.handleSelectTeam('st-a', { teamId: 2 });
    expect(teamsOf(internals, ids)).toEqual([2, 1, 2]);
    expect(internals.state.seats.get(seatOf(internals, 'st-a').seatKey)?.teamId).toBe(2);
    internals.handleSelectTeam('st-a', { teamId: 2 });
    expect(teamsOf(internals, ids)).toEqual([2, 1, 2]);

    for (const bad of [
      { teamId: 3 },
      { teamId: -1 },
      { teamId: 1.5 },
      { teamId: '0' },
      null,
      [],
      {},
    ]) {
      internals.handleSelectTeam('st-b', bad);
      expect(seatOf(internals, 'st-b').teamId).toBe(1);
    }

    // No team size cap: all players can join one team.
    internals.handleSelectTeam('st-b', { teamId: 2 });
    internals.handleSelectTeam('st-c', { teamId: 2 });
    expect(teamsOf(internals, ids)).toEqual([2, 2, 2]);
    for (const id of ids) {
      const seat = seatOf(internals, id);
      expect(internals.state.seats.get(seat.seatKey)?.teamId).toBe(2);
    }

    // FFA ignores select-team.
    const ffaRoom = await createRoom({ mode: 'ffa' });
    const ffa = internalsOf(ffaRoom);
    join(ffaRoom, 'st-ffa', 'Ada');
    ffa.handleSelectTeam('st-ffa', { teamId: 0 });
    expect(seatOf(ffa, 'st-ffa').teamId).toBeNull();
    expect(ffa.state.seats.get(seatOf(ffa, 'st-ffa').seatKey)?.teamId).toBe(255);
  });

  it('allows team selection during countdown and ignores it during playing', async () => {
    const room = await createRoom({ mode: 'squads', teamCount: 2 });
    const internals = internalsOf(room);
    join(room, 'stp-a', 'Ada');
    join(room, 'stp-b', 'Bo');
    internals.handleStartGame('stp-a');
    expect(internals.roomPhase).toBe('countdown');

    internals.handleSelectTeam('stp-b', { teamId: 0 });
    expect(seatOf(internals, 'stp-b').teamId).toBe(0);

    internals.tickRoom(LOBBY_COUNTDOWN_SEC + 0.1);
    expect(internals.roomPhase).toBe('playing');
    internals.handleSelectTeam('stp-b', { teamId: 1 });
    expect(seatOf(internals, 'stp-b').teamId).toBe(0);
  });

  it('join auto-balance (lobby + join-in-progress) is unchanged; reconnect and rematch retain teams', async () => {
    const room = await createRoom({ mode: 'squads', teamCount: 3 });
    const internals = internalsOf(room);
    const clientA = join(room, 'jt-a', 'Ada');
    join(room, 'jt-b', 'Bo');
    const clientC = join(room, 'jt-c', 'Cy');
    const clientD = join(room, 'jt-d', 'Di');
    const ids = ['jt-a', 'jt-b', 'jt-c', 'jt-d'];
    expect(teamsOf(internals, ids)).toEqual([0, 1, 2, 0]);

    // Manual selection persists into the match and across rematch.
    internals.handleSelectTeam('jt-c', { teamId: 1 });
    expect(teamsOf(internals, ids)).toEqual([0, 1, 1, 0]);
    const keyA = seatOf(internals, 'jt-a').seatKey;
    const keyC = seatOf(internals, 'jt-c').seatKey;

    internals.startMatch();
    internals.syncState();
    internals.allowReconnection = vi.fn(() => new Promise<Client>(() => {}));
    room.onDrop(asClient(clientD));
    expect(seatOf(internals, 'jt-d').dropped).toBe(true);

    // Join-in-progress: teams are 0:{A,D(reserved)} 2, 1:{B,C} 2, 2:empty -> E team 2.
    join(room, 'jt-e', 'Eve');
    const seatE = seatOf(internals, 'jt-e');
    expect(seatE.teamId).toBe(2);
    const playerE = playerOf(internals, 'jt-e');
    expect(playerE.teamId).toBe(2);
    expect(playerE.spawned).toBe(false);
    expect(playerE.alive).toBe(false);

    // Reconnect keeps D's team.
    room.onReconnect(asClient(clientD));
    expect(seatOf(internals, 'jt-d').teamId).toBe(0);
    expect(seatOf(internals, 'jt-d').seatKey).not.toBe('jt-d');

    internals.resetToLobby();
    expect(internals.roomPhase).toBe('waiting');
    expect(teamsOf(internals, ['jt-a', 'jt-b', 'jt-c', 'jt-d', 'jt-e'])).toEqual([
      0, 1, 1, 0, 2,
    ]);
    expect(seatOf(internals, 'jt-a').seatKey).toBe(keyA);
    expect(seatOf(internals, 'jt-c').seatKey).toBe(keyC);

    internals.startMatch();
    internals.syncState();
    expect(playerOf(internals, 'jt-b').teamId).toBe(1);
    expect(playerOf(internals, 'jt-c').teamId).toBe(1);
    expect(playerOf(internals, 'jt-e').teamId).toBe(2);
    expect(clientA.view).toBe(seatOf(internals, 'jt-a').view);
    expect(clientC.view).toBe(seatOf(internals, 'jt-c').view);
  });
});

// ---------------------------------------------------------------------------
// drop-stone: World semantics
// ---------------------------------------------------------------------------

describe('ADR-006 verifier: World voluntary Stone drop', () => {
  it('drops all carried Stones at the player position with radius 16, no expiry, droppedBy, stats recompute once, Ascension cancel, never dissolves', () => {
    const world = makeWorld();
    const player = world.addPlayer('p', { x: 40, y: -60 });
    const baseMaxHp = player.maxHp;
    const stones = [stoneIdAt(0), stoneIdAt(1), stoneIdAt(2)];
    for (const stone of stones) world.addStone(player.id, stone);
    expect(player.maxHp).toBeGreaterThan(baseMaxHp);
    player.hp = 50;
    const hpFraction = player.hp / player.maxHp;
    world.ascension = {
      holderId: player.id,
      endsAt: world.now + ASCENSION_DURATION_SEC,
    };

    expect(world.dropCarriedStonesVoluntary(player.id)).toBe(true);
    expect(world.ascension).toBeNull();
    expect(player.stones.size).toBe(0);
    expect(player.maxHp).toBe(baseMaxHp);
    expect(player.hp / player.maxHp).toBeCloseTo(hpFraction, 4);

    const drops = stoneDropsOf(world).sort((a, b) => a.id - b.id);
    expect(drops).toHaveLength(3);
    expect(new Set(drops.map((drop) => drop.stoneId))).toEqual(new Set(stones));
    for (const drop of drops) {
      expect(drop).toMatchObject({
        kind: 'stone',
        x: 40,
        y: -60,
        radius: 16,
        expiresAt: null,
        droppedBy: player.id,
      });
    }

    // Second call with no carried stones is a no-op.
    expect(world.dropCarriedStonesVoluntary(player.id)).toBe(false);
    // Stone drops never dissolve; the overlapping dropper stays guarded.
    stepMany(world, 46 * 30);
    expect(stoneDropsOf(world)).toHaveLength(3);
    expect(player.stones.size).toBe(0);
  });

  it('uses nearest open floor when the player centre is blocked', () => {
    const collider = {
      id: 'qa-block',
      kind: 'pillar' as const,
      vertices: [
        { x: -40, y: -840 },
        { x: 40, y: -840 },
        { x: 40, y: -760 },
        { x: -40, y: -760 },
      ],
      bounds: { minX: -40, minY: -840, maxX: 40, maxY: -760 },
    };
    const world = makeWorld({ ...OPEN_MAP, colliders: [collider] });
    const player = world.addPlayer('p', { x: 200, y: -800 });
    // Place the player's centre inside the blocked collider (no movement).
    player.x = 0;
    player.y = -800;
    world.addStone(player.id, stoneIdAt(0));
    expect(world.dropCarriedStonesVoluntary(player.id)).toBe(true);
    const drop = stoneDropsOf(world)[0];
    if (drop === undefined) throw new Error('expected stone drop');
    expect(Math.hypot(drop.x - 0, drop.y + 800)).toBeGreaterThan(0);
    expect(drop.radius).toBe(16);
    expect(drop.droppedBy).toBe(player.id);
  });

  it('is a no-op when dead, unspawned, missing, or carrying no Stone', () => {
    const world = makeWorld();
    const empty = world.addPlayer('empty', { x: 0, y: -800 });
    expect(world.dropCarriedStonesVoluntary(empty.id)).toBe(false);
    expect(stoneDropsOf(world)).toHaveLength(0);

    const unspawned = world.addUnspawnedPlayer('unspawned');
    world.addStone(unspawned.id, stoneIdAt(0));
    expect(world.dropCarriedStonesVoluntary(unspawned.id)).toBe(false);
    expect(unspawned.stones.has(stoneIdAt(0))).toBe(true);
    expect(stoneDropsOf(world)).toHaveLength(0);

    const dead = world.addPlayer('dead', { x: 200, y: -800 });
    world.addStone(dead.id, stoneIdAt(0));
    dead.alive = false;
    expect(world.dropCarriedStonesVoluntary(dead.id)).toBe(false);
    expect(dead.stones.has(stoneIdAt(0))).toBe(true);
    expect(stoneDropsOf(world)).toHaveLength(0);

    expect(world.dropCarriedStonesVoluntary(99999)).toBe(false);
  });

  it('is allowed while protected, Overloaded, grappled, or pulled and leaves those states untouched', () => {
    const world = makeWorld();
    const stone = stoneIdAt(0);

    const protectedPlayer = world.addPlayer('prot', { x: -400, y: -800 });
    protectedPlayer.protectedUntil = world.now + 10;
    world.addStone(protectedPlayer.id, stone);
    expect(world.dropCarriedStonesVoluntary(protectedPlayer.id)).toBe(true);
    expect(world.isImmune(protectedPlayer)).toBe(true);
    expect(protectedPlayer.protectedUntil).toBeGreaterThan(world.now);

    const overloaded = world.addPlayer('over', { x: -200, y: -800 });
    overloaded.stamina = 0;
    overloaded.overloaded = true;
    overloaded.lastStaminaSpendAt = world.now;
    world.addStone(overloaded.id, stone);
    expect(world.dropCarriedStonesVoluntary(overloaded.id)).toBe(true);
    expect(overloaded.overloaded).toBe(true);
    expect(overloaded.stamina).toBe(0);

    const grappled = world.addPlayer('grap', { x: 0, y: -800 });
    grappled.grappleTarget = { x: 300, y: -800 };
    world.addStone(grappled.id, stone);
    expect(world.dropCarriedStonesVoluntary(grappled.id)).toBe(true);
    expect(grappled.grappleTarget).toEqual({ x: 300, y: -800 });
    const grapDrop = stoneDropsOf(world).find(
      (drop) => drop.droppedBy === grappled.id,
    );
    expect(grapDrop?.x).toBe(0);
    expect(grapDrop?.y).toBe(-800);

    const puller = world.addPlayer('pull-src', { x: 500, y: -800 });
    const pulled = world.addPlayer('pulled', { x: 200, y: -800 });
    pulled.pullSourceId = puller.id;
    pulled.pullTimeLeft = 0.5;
    world.addStone(pulled.id, stone);
    expect(world.dropCarriedStonesVoluntary(pulled.id)).toBe(true);
    expect(pulled.pullSourceId).toBe(puller.id);
    expect(pulled.pullTimeLeft).toBe(0.5);
  });

  it('self-pickup guard blocks only the dropper while overlapping, clears outside radius 36, then allows re-pickup', () => {
    const world = makeWorld();
    const player = world.addPlayer('p', { x: 0, y: -800 });
    const stone = stoneIdAt(0);
    world.addStone(player.id, stone);
    expect(world.dropCarriedStonesVoluntary(player.id)).toBe(true);
    const drop = stoneDropsOf(world)[0];
    if (drop === undefined) throw new Error('expected stone drop');
    expect(drop.droppedBy).toBe(player.id);

    // Overlapping across ticks: dropper cannot re-pick.
    for (let i = 0; i < 30; i += 1) world.step(SIM_DT_SEC);
    expect(world.drops.has(drop.id)).toBe(true);
    expect(drop.droppedBy).toBe(player.id);
    expect(player.stones.size).toBe(0);

    const boundary = player.stats.radius + drop.radius;
    expect(boundary).toBe(36);
    expect(player.stats.radius).toBe(BASE_STATS.radius);
    player.x = drop.x + boundary;
    world.step(SIM_DT_SEC);
    expect(world.drops.has(drop.id)).toBe(true);
    expect(drop.droppedBy).toBe(player.id);

    // Just beyond player.radius + 16 (36 u) clears the guard permanently.
    player.x = drop.x + boundary + 1e-6;
    world.step(SIM_DT_SEC);
    expect(drop.droppedBy).toBeNull();
    expect(world.drops.has(drop.id)).toBe(true);
    expect(player.stones.size).toBe(0);

    // Walking back picks it up because the guard is cleared.
    player.x = drop.x;
    player.y = drop.y;
    world.step(SIM_DT_SEC);
    expect(world.drops.has(drop.id)).toBe(false);
    expect(player.stones.has(stone)).toBe(true);
  });

  it('allows a teammate or an enemy overlapping the drop to pick it up immediately', () => {
    for (const [dropperTeam, otherTeam, squadsMode] of [
      [0, 0, true],
      [0, 1, true],
      [null, null, false],
    ] as const) {
      const world = makeWorld();
      world.squadsMode = squadsMode;
      const dropper = world.addPlayer('d', { x: 0, y: -800 }, false, dropperTeam);
      const other = world.addPlayer('o', { x: 0, y: -800 }, false, otherTeam);
      const stone = stoneIdAt(0);
      world.addStone(dropper.id, stone);
      expect(world.dropCarriedStonesVoluntary(dropper.id)).toBe(true);
      world.step(SIM_DT_SEC);
      expect(dropper.stones.size).toBe(0);
      expect(other.stones.has(stone)).toBe(true);
      expect(stoneDropsOf(world)).toHaveLength(0);
    }
  });

  it('is not a cast: protection, cooldowns, Overcharge idle timer, and Catalyst Surge are unchanged', () => {
    const world = makeWorld();
    const player = world.addPlayer('p', { x: 0, y: -800 });
    expect(world.grantRune(player.id, 'catalyst-surge', 0)).toBe(true);
    expect(world.grantRune(player.id, 'long-dash', 1)).toBe(true);
    expect(world.grantRune(player.id, 'overcharge', 2)).toBe(true);
    world.step(SIM_DT_SEC);
    world.addStone(player.id, stoneIdAt(2));
    player.protectedUntil = world.now + 3;
    player.lastLmbCastAt = 0.125;
    player.stamina = 40;
    player.lastStaminaSpendAt = world.now;
    player.lmbReadyAt = world.now + 0.7;
    player.rmbReadyAt = world.now + 0.9;
    player.dashReadyAt = world.now + 0.4;
    player.catalystEmpowered = true;
    player.empowerDamageMultiplier = RUNE_TUNING.catalystSurge.damageMultiplier;
    player.empowerSizeMultiplier = RUNE_TUNING.catalystSurge.sizeMultiplier;
    const protectedUntil = player.protectedUntil;
    const cooldowns = {
      lmbReadyAt: player.lmbReadyAt,
      lmbCooldownSec: player.lmbCooldownSec,
      rmbReadyAt: player.rmbReadyAt,
      rmbCooldownSec: player.rmbCooldownSec,
      dashReadyAt: player.dashReadyAt,
    };

    expect(world.dropCarriedStonesVoluntary(player.id)).toBe(true);
    expect(stoneDropsOf(world)).toHaveLength(1);
    expect(player.protectedUntil).toBe(protectedUntil);
    expect(world.isImmune(player)).toBe(true);
    expect(player.stamina).toBe(40);
    expect(player.lastLmbCastAt).toBe(0.125);
    expect(player.overloaded).toBe(false);
    expect(player.catalystEmpowered).toBe(true);
    expect(player.empowerDamageMultiplier).toBe(
      RUNE_TUNING.catalystSurge.damageMultiplier,
    );
    expect(player.empowerSizeMultiplier).toBe(
      RUNE_TUNING.catalystSurge.sizeMultiplier,
    );
    expect({
      lmbReadyAt: player.lmbReadyAt,
      lmbCooldownSec: player.lmbCooldownSec,
      rmbReadyAt: player.rmbReadyAt,
      rmbCooldownSec: player.rmbCooldownSec,
      dashReadyAt: player.dashReadyAt,
    }).toEqual(cooldowns);
  });

  it('leaves the win condition unchanged: split teammates do not ascend; one player holding all 3 wins after 25 s', () => {
    const world = makeWorld(OPEN_MAP, 43);
    world.squadsMode = true;
    const playerA = world.addPlayer('a', { x: 0, y: -800 }, false, 0);
    const playerB = world.addPlayer('b', { x: 200, y: -800 }, false, 0);
    const [s0, s1, s2] = [stoneIdAt(0), stoneIdAt(1), stoneIdAt(2)];

    world.unsealStone(0, { x: 0, y: -800 });
    world.step(SIM_DT_SEC);
    expect(playerA.stones.has(s0)).toBe(true);

    world.unsealStone(1, { x: 200, y: -800 });
    world.unsealStone(2, { x: 200, y: -800 });
    world.step(SIM_DT_SEC);
    expect(playerB.stones.has(s1)).toBe(true);
    expect(playerB.stones.has(s2)).toBe(true);
    expect(playerA.stones.size).toBe(1);
    expect(playerB.stones.size).toBe(2);
    expect(world.ascension).toBeNull();

    // Teammates holding separate pieces never start Ascension or win.
    stepMany(world, 26 * 30);
    expect(world.ascension).toBeNull();
    expect(world.matchEnded).toBe(false);

    // B drops both; A walks over them and now holds all three.
    playerA.x = playerB.x;
    playerA.y = playerB.y;
    expect(world.dropCarriedStonesVoluntary(playerB.id)).toBe(true);
    world.step(SIM_DT_SEC);
    expect(playerB.stones.size).toBe(0);
    expect(playerA.stones.size).toBe(3);
    expect(world.ascension?.holderId).toBe(playerA.id);

    stepMany(world, 25 * 30 + 5);
    expect(world.matchEnded).toBe(true);
    expect(world.winnerId).toBe(playerA.id);
    expect(world.winnerTeamId).toBe(0);
    expect(world.endReason).toBe('ascension');
  });
});

// ---------------------------------------------------------------------------
// drop-stone: room handler guards
// ---------------------------------------------------------------------------

describe('ADR-006 verifier: room drop-stone handler', () => {
  it('ignores waiting/countdown, unspawned, and matchEnded; drops once alive/spawned in playing or overtime', async () => {
    const room = await createRoom();
    const internals = internalsOf(room);
    join(room, 'ds-a', 'Ada');
    join(room, 'ds-b', 'Bo');
    internals.handleDropStone('ds-a');
    expect(internals.world).toBeNull();

    internals.handleStartGame('ds-a');
    expect(internals.roomPhase).toBe('countdown');
    internals.handleDropStone('ds-a');
    expect(internals.world).toBeNull();

    internals.tickRoom(LOBBY_COUNTDOWN_SEC + 0.1);
    expect(internals.roomPhase).toBe('playing');
    const world = internals.world;
    if (world === null) throw new Error('expected world');
    const player = playerOf(internals, 'ds-a');
    expect(player.spawned).toBe(false);
    expect(player.alive).toBe(false);
    world.addStone(player.id, stoneIdAt(0));
    internals.handleDropStone('ds-a');
    expect(player.stones.has(stoneIdAt(0))).toBe(true);
    expect(stoneDropsOf(world)).toHaveLength(0);

    internals.handleRevive('ds-a');
    expect(player.spawned).toBe(true);
    expect(player.alive).toBe(true);

    // Allowed in overtime.
    internals.roomPhase = 'overtime';
    internals.handleDropStone('ds-a');
    expect(player.stones.size).toBe(0);
    expect(
      stoneDropsOf(world).filter((drop) => drop.droppedBy === player.id),
    ).toHaveLength(1);

    // Ignored once the world has ended.
    world.addStone(player.id, stoneIdAt(1));
    world.endMatch(player.id, 'ascension', null);
    internals.handleDropStone('ds-a');
    expect(player.stones.has(stoneIdAt(1))).toBe(true);
  });

  it('ignores a dropped/disconnected seat and works again after reconnect; /test is a no-op', async () => {
    const room = await createRoom();
    const internals = internalsOf(room);
    join(room, 'dsr-a', 'Ada');
    const clientB = join(room, 'dsr-b', 'Bo');
    internals.handleStartGame('dsr-a');
    internals.tickRoom(LOBBY_COUNTDOWN_SEC + 0.1);
    internals.handleRevive('dsr-a');
    const world = internals.world;
    if (world === null) throw new Error('expected world');
    // B stays unspawned so the transport drop does not run the death pipeline.
    const playerB = playerOf(internals, 'dsr-b');
    expect(playerB.alive).toBe(false);
    expect(playerB.spawned).toBe(false);
    world.addStone(playerB.id, stoneIdAt(0));
    internals.allowReconnection = vi.fn(() => new Promise<Client>(() => {}));

    room.onDrop(asClient(clientB));
    expect(seatOf(internals, 'dsr-b').dropped).toBe(true);
    expect(playerB.connected).toBe(false);
    internals.handleDropStone('dsr-b');
    expect(playerB.stones.has(stoneIdAt(0))).toBe(true);
    expect(stoneDropsOf(world)).toHaveLength(0);

    room.onReconnect(asClient(clientB));
    expect(seatOf(internals, 'dsr-b').dropped).toBe(false);
    expect(playerB.connected).toBe(true);
    // Still unspawned after reconnect: handler ignores until first spawn.
    internals.handleDropStone('dsr-b');
    expect(playerB.stones.has(stoneIdAt(0))).toBe(true);
    expect(stoneDropsOf(world)).toHaveLength(0);

    internals.handleRevive('dsr-b');
    expect(playerB.alive).toBe(true);
    expect(playerB.spawned).toBe(true);
    internals.handleDropStone('dsr-b');
    expect(playerB.stones.size).toBe(0);
    expect(
      stoneDropsOf(world).filter((drop) => drop.droppedBy === playerB.id),
    ).toHaveLength(1);

    const testRoom = await createTestRoom();
    const testInternals = internalsOf(testRoom);
    join(testRoom, 'dsr-test', 'Tester');
    const testWorld = testInternals.world;
    if (testWorld === null) throw new Error('expected test world');
    const testPlayer = playerOf(testInternals, 'dsr-test');
    testWorld.addStone(testPlayer.id, stoneIdAt(0));
    testInternals.handleDropStone('dsr-test');
    expect(testPlayer.stones.has(stoneIdAt(0))).toBe(true);
    expect(stoneDropsOf(testWorld)).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// Client markup / source / helpers
// ---------------------------------------------------------------------------

function source(relative: string): string {
  return readFileSync(new URL(relative, import.meta.url), 'utf8');
}

describe('ADR-006 verifier: client lobby markup, source contracts, and helpers', () => {
  it('markup has owner controls, team boxes, Drop Stone button, FFA list, and no Home mode/team picker', () => {
    const html = source('../packages/client/index.html');
    for (const id of [
      'lobby-owner-controls',
      'lobby-mode',
      'lobby-team-count',
      'start-game-button',
      'lobby-team-boxes',
      'drop-stone-button',
      'lobby-players',
    ]) {
      expect(html).toContain(`id="${id}"`);
    }
    expect(html).not.toContain('id="home-mode"');
    expect(html).not.toContain('id="home-team-count"');
    expect(html).not.toContain('id="home-team-count-label"');
  });

  it('main.ts creates with username only, confines joinOrCreate to TEST_ROOM_NAME, and sends all four ADR-006 messages', () => {
    const main = source('../packages/client/src/main.ts');
    const joinOrCreate = main.match(/joinOrCreate\(/g) ?? [];
    expect(joinOrCreate).toHaveLength(1);
    expect(main).toContain('client.joinOrCreate(TEST_ROOM_NAME');
    expect(main).toContain('const createOptions = { username: normalizedUsername };');
    expect(main).not.toContain('homeMode');
    expect(main).not.toContain('homeTeamCount');
    for (const selector of [
      '#lobby-owner-controls',
      '#lobby-mode',
      '#lobby-team-count',
      '#start-game-button',
      '#lobby-team-boxes',
      '#drop-stone-button',
    ]) {
      expect(main).toContain(selector);
    }
    for (const message of [
      'ROOM_OPTIONS',
      'SELECT_TEAM',
      'START_GAME',
      'DROP_STONE',
    ]) {
      expect(main).toContain(`room.send(CLIENT_MESSAGES.${message}`);
    }
    // FFA nametag list retained; Squads uses team boxes; drop button uses the helper.
    expect(main).toContain('formatLobbySeats(uiState.seatEntries, uiState.ownerSeatKey)');
    expect(main).toContain('groupLobbyTeams(');
    expect(main).toContain('shouldShowDropStoneButton(');
  });

  it('isRoomOwner and groupLobbyTeams handle owner/own flags, ordering, empty boxes, and invalid counts', () => {
    expect(isRoomOwner('1', '1')).toBe(true);
    expect(isRoomOwner('1', '2')).toBe(false);
    expect(isRoomOwner(null, '1')).toBe(false);
    expect(isRoomOwner(null, '')).toBe(false);

    const boxes = groupLobbyTeams(
      [
        { key: '10', username: 'Ten', teamId: 1 },
        { key: '2', username: '  Ada  ', teamId: 1 },
        { key: '1', username: '   ', teamId: 0 },
        { key: '3', username: 'Solo', teamId: 255 },
        { key: '4', username: 'NoTeam' },
        { key: '5', username: 'Out', teamId: 5 },
      ],
      3,
      '2',
      '10',
    );
    expect(boxes.map((box) => box.teamId)).toEqual([0, 1, 2]);
    expect(boxes.map((box) => box.label)).toEqual(['Team A', 'Team B', 'Team C']);
    expect(boxes[0]?.members).toEqual([
      { key: '1', name: 'Player', isOwner: false, isOwn: false },
    ]);
    expect(boxes[1]?.members).toEqual([
      { key: '2', name: 'Ada', isOwner: true, isOwn: false },
      { key: '10', name: 'Ten', isOwner: false, isOwn: true },
    ]);
    expect(boxes[2]?.members).toEqual([]);

    expect(groupLobbyTeams([], 0, '', null)).toEqual([]);
    expect(groupLobbyTeams([], 2.5, '', null)).toEqual([]);
    expect(groupLobbyTeams([], 9, '', null)).toHaveLength(5);
    const noOwner = groupLobbyTeams(
      [{ key: '1', username: 'Ada', teamId: 0 }],
      2,
      '',
      '1',
    );
    expect(noOwner[0]?.members).toEqual([
      { key: '1', name: 'Ada', isOwner: false, isOwn: true },
    ]);
  });

  it('shouldShowDropStoneButton shows only for a spawned, alive, Stone-carrying local player in playing/overtime', () => {
    const carrying = { spawned: true, alive: true, stonesMask: 0b001 };
    expect(shouldShowDropStoneButton(false, 'playing', carrying)).toBe(true);
    expect(
      shouldShowDropStoneButton(false, 'overtime', { ...carrying, stonesMask: 0b100 }),
    ).toBe(true);
    expect(
      shouldShowDropStoneButton(false, 'playing', { ...carrying, stonesMask: 0b110 }),
    ).toBe(true);
    expect(shouldShowDropStoneButton(true, 'playing', carrying)).toBe(false);
    for (const phase of ['waiting', 'countdown', 'ended', '']) {
      expect(shouldShowDropStoneButton(false, phase, carrying)).toBe(false);
    }
    expect(shouldShowDropStoneButton(false, 'playing', null)).toBe(false);
    expect(
      shouldShowDropStoneButton(false, 'playing', { ...carrying, spawned: false }),
    ).toBe(false);
    expect(
      shouldShowDropStoneButton(false, 'playing', { ...carrying, alive: false }),
    ).toBe(false);
    expect(
      shouldShowDropStoneButton(false, 'playing', { ...carrying, stonesMask: 0 }),
    ).toBe(false);
    expect(
      shouldShowDropStoneButton(false, 'playing', { ...carrying, stonesMask: 0b1000 }),
    ).toBe(false);
  });
});
