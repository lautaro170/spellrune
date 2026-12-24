import { afterEach, describe, expect, it, vi } from 'vitest';
import { Encoder, type StateView } from '@colyseus/schema';
import type { Client } from 'colyseus';
import { ArenaRoom } from '../packages/server/src/room/ArenaRoom.js';
import type {
  AllySchema,
  ArenaState,
  PlayerSchema,
} from '../packages/server/src/room/ArenaState.js';
import type { PlayerSim } from '../packages/server/src/sim/entities.js';
import type { World } from '../packages/server/src/sim/World.js';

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
  ownerSessionId: string | null;
  countdownSeconds: number;
  countdownRemaining: number;
  playerSchemas: Map<number, PlayerSchema>;
  allySchemas: Map<number, AllySchema>;
  startMatch(): void;
  handleRevive(sessionId: string): void;
  handleStartGame(sessionId: string): void;
  handleRoomOptions(sessionId: string, raw: unknown): void;
  handleSelectTeam(sessionId: string, raw: unknown): void;
  resetToLobby(): void;
  syncState(): void;
  tickRoom(dt: number): void;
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

async function createRoom(options: unknown): Promise<ArenaRoom> {
  const room = new ArenaRoom();
  await room.onCreate(options);
  return track(room);
}

function internalsOf(room: ArenaRoom): RoomInternals {
  return room as unknown as RoomInternals;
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

function playerSchemaOf(
  internals: RoomInternals,
  playerId: number,
): PlayerSchema {
  const schema = internals.state.players.get(String(playerId));
  if (schema === undefined) throw new Error(`expected PlayerSchema ${playerId}`);
  return schema;
}

function allySchemaOf(internals: RoomInternals, playerId: number): AllySchema {
  const schema = internals.state.allies.get(String(playerId));
  if (schema === undefined) throw new Error(`expected AllySchema ${playerId}`);
  return schema;
}

function join(room: ArenaRoom, sessionId: string): FakeClient {
  const client = fakeClient(sessionId);
  room.onJoin(asClient(client), { username: sessionId });
  return client;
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

describe('FEAT-017 Squads options and state', () => {
  it('accepts team counts 2..5 and exposes mode/teamCount on state', async () => {
    for (const teamCount of [2, 3, 4, 5]) {
      const room = await createRoom({ mode: 'squads', teamCount });
      const internals = internalsOf(room);
      expect(internals.state.mode).toBe('squads');
      expect(internals.state.teamCount).toBe(teamCount);
      expect(internals.state.winnerTeamId).toBe(-1);
    }
  });

  it('rejects squads with missing or invalid teamCount', async () => {
    const invalid: unknown[] = [
      { mode: 'squads' },
      { mode: 'squads', teamCount: 1 },
      { mode: 'squads', teamCount: 6 },
      { mode: 'squads', teamCount: 2.5 },
      { mode: 'squads', teamCount: '2' },
      { mode: 'ffa', teamCount: 1 },
      { mode: 'ffa', teamCount: 6 },
    ];
    for (const options of invalid) {
      const room = new ArenaRoom();
      await expect(room.onCreate(options)).rejects.toThrow(
        /invalid_team_count/,
      );
    }
  });

  it('keeps FFA with null team ids and the 255 schema sentinel', async () => {
    const room = await createRoom({ mode: 'ffa' });
    const internals = internalsOf(room);
    join(room, 'ffa-1');
    const seat = seatOf(internals, 'ffa-1');
    expect(internals.state.mode).toBe('ffa');
    expect(internals.state.teamCount).toBe(0);
    expect(seat.teamId).toBeNull();
    expect(internals.state.seats.get(seat.seatKey)?.teamId).toBe(255);
    internals.startMatch();
    internals.syncState();
    const player = playerOf(internals, 'ffa-1');
    expect(player.teamId).toBeNull();
    expect(playerSchemaOf(internals, player.id).teamId).toBe(255);
    expect(internals.state.allies.size).toBe(0);
  });
});

describe('FEAT-017 squad auto-balance', () => {
  it('balances 2 teams by fewest seats then lowest index', async () => {
    const room = await createRoom({ mode: 'squads', teamCount: 2 });
    const internals = internalsOf(room);
    const expected = [0, 1, 0, 1, 0];
    expected.forEach((team, index) => {
      join(room, `bal2-${index}`);
      expect(seatOf(internals, `bal2-${index}`).teamId).toBe(team);
    });
    const sizes = [0, 0];
    for (const seat of internals.seats.values()) {
      if (seat.teamId !== null) {
        sizes[seat.teamId] = (sizes[seat.teamId] ?? 0) + 1;
      }
    }
    expect(sizes).toEqual([3, 2]);
    expect(Math.abs((sizes[0] ?? 0) - (sizes[1] ?? 0))).toBeLessThanOrEqual(1);
  });

  it('balances 3 teams round-robin within one seat', async () => {
    const room = await createRoom({ mode: 'squads', teamCount: 3 });
    const internals = internalsOf(room);
    const expected = [0, 1, 2, 0, 1, 2, 0];
    expected.forEach((team, index) => {
      join(room, `bal3-${index}`);
      expect(seatOf(internals, `bal3-${index}`).teamId).toBe(team);
    });
    const sizes = [0, 0, 0];
    for (const seat of internals.seats.values()) {
      if (seat.teamId !== null) {
        sizes[seat.teamId] = (sizes[seat.teamId] ?? 0) + 1;
      }
    }
    expect(sizes).toEqual([3, 2, 2]);
  });

  it('counts reserved dropped seats and keeps teams across resetToLobby', async () => {
    const room = await createRoom({ mode: 'squads', teamCount: 2 });
    const internals = internalsOf(room);
    join(room, 'team-a');
    join(room, 'team-b');
    join(room, 'team-c');
    expect(seatOf(internals, 'team-a').teamId).toBe(0);
    expect(seatOf(internals, 'team-b').teamId).toBe(1);
    expect(seatOf(internals, 'team-c').teamId).toBe(0);

    internals.startMatch();
    internals.syncState();
    // Transport drop reserves the seat; it still counts toward its team.
    seatOf(internals, 'team-a').dropped = true;
    join(room, 'team-d');
    expect(seatOf(internals, 'team-d').teamId).toBe(1);

    internals.resetToLobby();
    // The dropped seat is released; surviving seats keep their teams.
    expect(internals.seats.has('team-a')).toBe(false);
    expect(seatOf(internals, 'team-b').teamId).toBe(1);
    expect(seatOf(internals, 'team-c').teamId).toBe(0);
    expect(seatOf(internals, 'team-d').teamId).toBe(1);
    expect(
      internals.state.seats.get(seatOf(internals, 'team-b').seatKey)?.teamId,
    ).toBe(1);
    expect(
      internals.state.seats.get(seatOf(internals, 'team-c').seatKey)?.teamId,
    ).toBe(0);
  });
});

describe('ADR-006 owner-started match rules', () => {
  it('never auto-starts while waiting, even with full seats', async () => {
    const squads = await createRoom({ mode: 'squads', teamCount: 3 });
    const squadsInternals = internalsOf(squads);
    join(squads, 'wait-s-0');
    join(squads, 'wait-s-1');
    join(squads, 'wait-s-2');
    squadsInternals.tickRoom(1 / 30);
    expect(squadsInternals.roomPhase).toBe('waiting');
    for (let index = 3; index < 10; index += 1) {
      join(squads, `wait-s-${index}`);
    }
    squadsInternals.tickRoom(1 / 30);
    expect(squadsInternals.roomPhase).toBe('waiting');

    const ffa = await createRoom({ mode: 'ffa' });
    const ffaInternals = internalsOf(ffa);
    join(ffa, 'wait-f-0');
    join(ffa, 'wait-f-1');
    ffaInternals.tickRoom(1 / 30);
    expect(ffaInternals.roomPhase).toBe('waiting');
  });

  it('starts countdown only for the owner start message', async () => {
    const room = await createRoom({ mode: 'squads', teamCount: 2 });
    const internals = internalsOf(room);
    internals.countdownSeconds = 5;
    join(room, 'ms-owner');
    join(room, 'ms-other');
    expect(internals.ownerSessionId).toBe('ms-owner');

    internals.handleStartGame('ms-other');
    expect(internals.roomPhase).toBe('waiting');
    expect(internals.countdownRemaining).toBe(0);

    internals.handleStartGame('ms-owner');
    expect(internals.roomPhase).toBe('countdown');
    expect(internals.countdownRemaining).toBe(5);

    internals.tickRoom(4.9);
    expect(internals.roomPhase).toBe('countdown');
    expect(internals.countdownRemaining).toBeGreaterThan(0);

    internals.tickRoom(0.2);
    expect(internals.roomPhase).toBe('playing');
  });

  it('keeps counting down through seat changes and expires with a solo owner', async () => {
    const room = await createRoom({ mode: 'squads', teamCount: 3 });
    const internals = internalsOf(room);
    internals.countdownSeconds = 5;
    join(room, 'ce-owner');
    join(room, 'ce-team1');
    join(room, 'ce-team2');
    internals.handleStartGame('ce-owner');
    expect(internals.roomPhase).toBe('countdown');

    // A team loses its only seat during countdown.
    internals.seats.delete('ce-team1');
    internals.tickRoom(1);
    expect(internals.roomPhase).toBe('countdown');
    const remaining = internals.countdownRemaining;
    expect(remaining).toBeGreaterThan(0);

    // A non-owner start attempt during countdown changes nothing.
    internals.handleStartGame('ce-team2');
    expect(internals.roomPhase).toBe('countdown');
    expect(internals.countdownRemaining).toBe(remaining);

    // Leaving only the owner with two empty teams still starts on expiry.
    internals.seats.delete('ce-team2');
    internals.tickRoom(4);
    expect(internals.roomPhase).toBe('playing');
  });

  it('expires after an owner transfer during countdown', async () => {
    const room = await createRoom({ mode: 'squads', teamCount: 2 });
    const internals = internalsOf(room);
    internals.countdownSeconds = 5;
    join(room, 'ot-owner');
    join(room, 'ot-next');
    internals.handleStartGame('ot-owner');
    expect(internals.roomPhase).toBe('countdown');

    seatOf(internals, 'ot-owner').dropped = true;
    join(room, 'ot-late');
    expect(internals.ownerSessionId).toBe('ot-next');
    internals.handleStartGame('ot-next');
    expect(internals.roomPhase).toBe('countdown');

    internals.tickRoom(1);
    expect(internals.roomPhase).toBe('countdown');
    internals.tickRoom(4);
    expect(internals.roomPhase).toBe('playing');
  });

  it('allows team selection during countdown', async () => {
    const room = await createRoom({ mode: 'squads', teamCount: 2 });
    const internals = internalsOf(room);
    internals.countdownSeconds = 5;
    join(room, 'ts-owner');
    join(room, 'ts-other');
    expect(seatOf(internals, 'ts-other').teamId).toBe(1);
    internals.handleStartGame('ts-owner');
    expect(internals.roomPhase).toBe('countdown');

    internals.handleSelectTeam('ts-other', { teamId: 0 });
    expect(seatOf(internals, 'ts-other').teamId).toBe(0);
    expect(internals.roomPhase).toBe('countdown');
  });
});

describe('FEAT-017 startMatch and join-in-progress teams', () => {
  it('assigns each world player and PlayerSchema the seat team in Squads', async () => {
    const room = await createRoom({ mode: 'squads', teamCount: 3 });
    const internals = internalsOf(room);
    join(room, 'sm-1');
    join(room, 'sm-2');
    join(room, 'sm-3');
    join(room, 'sm-4');
    internals.startMatch();
    internals.syncState();
    const expectedTeams = new Map([
      ['sm-1', 0],
      ['sm-2', 1],
      ['sm-3', 2],
      ['sm-4', 0],
    ]);
    for (const [sessionId, team] of expectedTeams) {
      const seat = seatOf(internals, sessionId);
      expect(seat.teamId).toBe(team);
      const player = playerOf(internals, sessionId);
      expect(player.teamId).toBe(team);
      expect(playerSchemaOf(internals, player.id).teamId).toBe(team);
    }
  });

  it('auto-balances and syncs a Squads join-in-progress', async () => {
    const room = await createRoom({ mode: 'squads', teamCount: 2 });
    const internals = internalsOf(room);
    join(room, 'jip-1');
    join(room, 'jip-2');
    internals.startMatch();
    internals.syncState();

    join(room, 'jip-3');
    const seat = seatOf(internals, 'jip-3');
    expect(seat.teamId).toBe(0);
    const player = playerOf(internals, 'jip-3');
    expect(player.teamId).toBe(0);
    expect(player.spawned).toBe(false);
    expect(playerSchemaOf(internals, player.id).teamId).toBe(0);

    join(room, 'jip-4');
    expect(seatOf(internals, 'jip-4').teamId).toBe(1);
    expect(playerOf(internals, 'jip-4').teamId).toBe(1);
  });
});

describe('FEAT-017 ally visibility', () => {
  it('syncs state.allies and exposes only own-team allies in each seat view', async () => {
    const room = await createRoom({ mode: 'squads', teamCount: 2 });
    const internals = internalsOf(room);
    // Attach the state root as Colyseus does so StateView visibility bits bind.
    expect(new Encoder(internals.state)).toBeDefined();
    const clientA = join(room, 'al-a');
    const clientB = join(room, 'al-b');
    const clientC = join(room, 'al-c');
    const clientD = join(room, 'al-d');
    // teams: a=0, b=1, c=0, d=1
    internals.startMatch();
    for (const sessionId of ['al-a', 'al-b', 'al-c', 'al-d']) {
      internals.handleRevive(sessionId);
    }
    internals.syncState();

    expect(internals.state.allies.size).toBe(4);
    for (const sessionId of ['al-a', 'al-b', 'al-c', 'al-d']) {
      const player = playerOf(internals, sessionId);
      const ally = allySchemaOf(internals, player.id);
      expect(ally.teamId).toBe(seatOf(internals, sessionId).teamId);
      expect(ally.x).toBe(player.x);
      expect(ally.y).toBe(player.y);
      expect(ally.alive).toBe(player.alive);
    }

    const playerA = playerOf(internals, 'al-a');
    const playerB = playerOf(internals, 'al-b');
    const playerC = playerOf(internals, 'al-c');
    const playerD = playerOf(internals, 'al-d');
    playerC.x += 123;
    playerC.y -= 45;
    playerC.alive = false;
    internals.syncState();
    const moved = allySchemaOf(internals, playerC.id);
    expect(moved.x).toBeCloseTo(playerC.x, 9);
    expect(moved.y).toBeCloseTo(playerC.y, 9);
    expect(moved.alive).toBe(false);

    const schemaA = allySchemaOf(internals, playerA.id);
    const schemaB = allySchemaOf(internals, playerB.id);
    const schemaC = allySchemaOf(internals, playerC.id);
    const schemaD = allySchemaOf(internals, playerD.id);
    const viewA = seatOf(internals, 'al-a').view;
    expect(viewA.has(schemaA)).toBe(true);
    expect(viewA.has(schemaC)).toBe(true);
    expect(viewA.has(schemaB)).toBe(false);
    expect(viewA.has(schemaD)).toBe(false);

    const viewB = seatOf(internals, 'al-b').view;
    expect(viewB.has(schemaB)).toBe(true);
    expect(viewB.has(schemaD)).toBe(true);
    expect(viewB.has(schemaA)).toBe(false);
    expect(viewB.has(schemaC)).toBe(false);

    expect(clientA.view).toBe(viewA);
    expect(clientB.view).toBe(viewB);
    expect(clientC.view).toBe(seatOf(internals, 'al-c').view);
    expect(clientD.view).toBe(seatOf(internals, 'al-d').view);
  });

  it('hides unspawned teammates ally entries until first spawn, keeping the own entry', async () => {
    const room = await createRoom({ mode: 'squads', teamCount: 2 });
    const internals = internalsOf(room);
    expect(new Encoder(internals.state)).toBeDefined();
    join(room, 'als-a');
    join(room, 'als-b');
    join(room, 'als-c');
    join(room, 'als-d');
    // teams: a=0, b=1, c=0, d=1; all enter playing unspawned
    internals.startMatch();
    internals.syncState();

    const playerA = playerOf(internals, 'als-a');
    const playerC = playerOf(internals, 'als-c');
    const viewA = seatOf(internals, 'als-a').view;
    expect(internals.state.allies.size).toBe(4);
    expect(viewA.has(allySchemaOf(internals, playerA.id))).toBe(true);
    expect(viewA.has(allySchemaOf(internals, playerC.id))).toBe(false);

    internals.handleRevive('als-c');
    internals.syncState();
    expect(playerC.spawned).toBe(true);
    expect(viewA.has(allySchemaOf(internals, playerC.id))).toBe(true);
    expect(viewA.has(allySchemaOf(internals, playerA.id))).toBe(true);
  });

  it('clears ally schemas when returning to the lobby', async () => {
    const room = await createRoom({ mode: 'squads', teamCount: 2 });
    const internals = internalsOf(room);
    join(room, 'alr-a');
    join(room, 'alr-b');
    internals.startMatch();
    internals.syncState();
    expect(internals.state.allies.size).toBe(2);
    expect(internals.allySchemas.size).toBe(2);

    internals.resetToLobby();
    expect(internals.state.allies.size).toBe(0);
    expect(internals.allySchemas.size).toBe(0);
  });
});

describe('FEAT-017 lobby roster team ids', () => {
  it('exposes seat teamIds while waiting/countdown and clears them in playing', async () => {
    const room = await createRoom({ mode: 'squads', teamCount: 2 });
    const internals = internalsOf(room);
    join(room, 'lr-1');
    join(room, 'lr-2');
    join(room, 'lr-3');
    const expectedTeams = new Map([
      ['lr-1', 0],
      ['lr-2', 1],
      ['lr-3', 0],
    ]);
    for (const [sessionId, team] of expectedTeams) {
      const seat = seatOf(internals, sessionId);
      const entry = internals.state.seats.get(seat.seatKey);
      expect(entry?.username).toBe(sessionId);
      expect(entry?.teamId).toBe(team);
    }
    internals.roomPhase = 'countdown';
    internals.syncState();
    expect(
      internals.state.seats.get(seatOf(internals, 'lr-2').seatKey)?.teamId,
    ).toBe(1);

    internals.startMatch();
    internals.syncState();
    expect(internals.state.seats.size).toBe(0);
  });
});
