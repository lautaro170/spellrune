/**
 * Independent verification suite for FEAT-017 (Squads mode), derived from
 * docs/RULES.md, docs/adr/ADR-005-multiplayer-experience.md and the FEAT-017
 * contract. It does not import the implementer's FEAT-017 test helpers.
 */
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Encoder, type StateView } from '@colyseus/schema';
import type { Client } from 'colyseus';
import {
  ASCENSION_DURATION_SEC,
  COMBAT,
  LOBBY_COUNTDOWN_SEC,
  INPUT_PRESSED,
  MAX_PLAYERS,
  RUNE_TUNING,
  SIM_DT_SEC,
  STARTER_MAP,
  type InputFrame,
  type MapData,
} from '@spellrune/shared';
import { explode } from '../packages/server/src/combat/area.js';
import { ArenaRoom } from '../packages/server/src/room/ArenaRoom.js';
import type {
  AllySchema,
  ArenaState,
  PlayerSchema,
} from '../packages/server/src/room/ArenaState.js';
import type { PlayerSim } from '../packages/server/src/sim/entities.js';
import { World } from '../packages/server/src/sim/World.js';
import { formatSquadSeats } from '../packages/client/src/ui/lobby.js';
import {
  MAX_TEAMS,
  NO_TEAM,
  TEAM_LETTERS,
  teamColor,
  teamColorCss,
  teamLabel,
} from '../packages/client/src/ui/teams.js';

const OPEN_MAP: MapData = {
  ...STARTER_MAP,
  colliders: [],
  camps: [],
  sanctums: [],
};

function wispMap(): MapData {
  return {
    ...OPEN_MAP,
    camps: [
      {
        id: 'verifier-camp',
        center: { x: 600, y: 0 },
        mobSpawns: [{ x: 600, y: 0 }],
      },
    ],
  };
}

function input(seq: number, overrides: Partial<InputFrame> = {}): InputFrame {
  return {
    seq,
    heldMask: 0,
    pressedMask: 0,
    moveX: 0,
    moveY: 0,
    aimX: 0,
    aimY: 0,
    slotKey: null,
    ...overrides,
  };
}

function stepMany(world: World, ticks: number): void {
  for (let i = 0; i < ticks; i += 1) {
    world.step(SIM_DT_SEC);
  }
}

function advanceUntil(
  world: World,
  condition: () => boolean,
  maxTicks = 240,
): void {
  for (let i = 0; i < maxTicks; i += 1) {
    if (condition()) return;
    world.step(SIM_DT_SEC);
  }
  expect(condition()).toBe(true);
}

function addTeamPlayer(
  world: World,
  sessionId: string,
  x: number,
  y: number,
  teamId: number | null,
): PlayerSim {
  return world.addPlayer(sessionId, { x, y }, false, teamId);
}

function castLmb(
  world: World,
  playerId: number,
  aimX: number,
  aimY: number,
): void {
  world.enqueueInput(
    playerId,
    input(0, { pressedMask: INPUT_PRESSED.LMB, aimX, aimY }),
  );
}

function castRmb(
  world: World,
  playerId: number,
  aimX: number,
  aimY: number,
): void {
  world.enqueueInput(
    playerId,
    input(0, { pressedMask: INPUT_PRESSED.RMB, aimX, aimY }),
  );
}

// ---------------------------------------------------------------------------
// Headless ArenaRoom harness
// ---------------------------------------------------------------------------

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
  countdownSeconds: number;
  countdownRemaining: number;
  playerSchemas: Map<number, PlayerSchema>;
  allySchemas: Map<number, AllySchema>;
  allowReconnection: ReturnType<typeof vi.fn>;
  handleRevive(sessionId: string): void;
  handleStartGame(sessionId: string): void;
  handleSelectTeam(sessionId: string, raw: unknown): void;
  startMatch(): void;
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

function join(room: ArenaRoom, sessionId: string): FakeClient {
  const client = fakeClient(sessionId);
  internalsOf(room).clients.push(client);
  room.onJoin(asClient(client), { username: sessionId });
  return client;
}

function seatOf(internals: RoomInternals, sessionId: string): SeatInternals {
  const seat = internals.seats.get(sessionId);
  if (seat === undefined) throw new Error(`expected seat ${sessionId}`);
  return seat;
}

function worldPlayerOf(
  internals: RoomInternals,
  sessionId: string,
): PlayerSim {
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
// 1. Squads options and state
// ---------------------------------------------------------------------------

describe('FEAT-017 verifier: options and state', () => {
  it('accepts teamCount 2..5 for squads and projects mode/teamCount', async () => {
    for (const teamCount of [2, 3, 4, 5]) {
      const probe = new ArenaRoom();
      expect(probe.onAuth(asClient(fakeClient('auth')), {
        mode: 'squads',
        teamCount,
      })).toBe(true);
      const room = await createRoom({ mode: 'squads', teamCount });
      const state = internalsOf(room).state;
      expect(state.mode).toBe('squads');
      expect(state.teamCount).toBe(teamCount);
    }
  });

  it('rejects squads with missing, out-of-range, or non-integer teamCount', async () => {
    const probe = new ArenaRoom();
    for (const options of [
      { mode: 'squads' },
      { mode: 'squads', teamCount: 0 },
      { mode: 'squads', teamCount: 1 },
      { mode: 'squads', teamCount: 6 },
      { mode: 'squads', teamCount: 2.5 },
      { mode: 'squads', teamCount: '3' },
    ]) {
      expect(() => probe.onAuth(asClient(fakeClient('auth')), options)).toThrow(
        /invalid_team_count/,
      );
    }
    for (const options of [
      { mode: 'squads' },
      { mode: 'squads', teamCount: 1 },
      { mode: 'squads', teamCount: 6 },
      { mode: 'squads', teamCount: 2.5 },
    ]) {
      const room = track(new ArenaRoom());
      await expect(room.onCreate(options)).rejects.toThrow(
        /invalid_team_count/,
      );
    }
  });

  it('keeps FFA unchanged: teamCount 0, null seat teams, schema sentinel 255, empty allies', async () => {
    const room = await createRoom({ mode: 'ffa' });
    const internals = internalsOf(room);
    expect(internals.state.mode).toBe('ffa');
    expect(internals.state.teamCount).toBe(0);
    join(room, 'ffa-1');
    join(room, 'ffa-2');
    const seat1 = seatOf(internals, 'ffa-1');
    expect(seat1.teamId).toBeNull();
    const roster = internals.state.seats.get(seat1.seatKey);
    expect(roster?.teamId).toBe(255);

    internals.startMatch();
    internals.syncState();
    const p1 = worldPlayerOf(internals, 'ffa-1');
    expect(p1.teamId).toBeNull();
    expect(playerSchemaOf(internals, p1.id).teamId).toBe(255);
    expect(internals.state.allies.size).toBe(0);
    expect(internals.allySchemas.size).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// 2. Auto-balance, reserved seats, rematch, join-in-progress
// ---------------------------------------------------------------------------

describe('FEAT-017 verifier: auto-balance', () => {
  it('spreads seats round-robin within one seat for N=2..5 (ties lowest index)', async () => {
    for (const teamCount of [2, 3, 4, 5]) {
      const room = await createRoom({ mode: 'squads', teamCount });
      const internals = internalsOf(room);
      const total = Math.min(teamCount * 2 + 1, MAX_PLAYERS);
      for (let i = 0; i < total; i += 1) {
        join(room, `bal-${teamCount}-${i}`);
      }
      const counts = new Array<number>(teamCount).fill(0);
      for (let i = 0; i < total; i += 1) {
        const teamId = seatOf(internals, `bal-${teamCount}-${i}`).teamId;
        expect(teamId).toBe(i % teamCount);
        if (teamId !== null) counts[teamId] = (counts[teamId] ?? 0) + 1;
      }
      expect(Math.max(...counts) - Math.min(...counts)).toBeLessThanOrEqual(1);
      // Every seat's roster entry carries its team.
      for (const seat of internals.seats.values()) {
        expect(internals.state.seats.get(seat.seatKey)?.teamId).toBe(
          seat.teamId,
        );
      }
    }
  });

  it('counts reserved dropped seats, assigns join-in-progress teams, and keeps teams/seatKeys across rematch', async () => {
    const room = await createRoom({ mode: 'squads', teamCount: 2 });
    const internals = internalsOf(room);
    const clientA = join(room, 'rb-a');
    join(room, 'rb-b');
    const clientC = join(room, 'rb-c');
    expect(seatOf(internals, 'rb-a').teamId).toBe(0);
    expect(seatOf(internals, 'rb-b').teamId).toBe(1);
    expect(seatOf(internals, 'rb-c').teamId).toBe(0);

    internals.startMatch();
    internals.syncState();
    const keyA = seatOf(internals, 'rb-a').seatKey;
    const keyB = seatOf(internals, 'rb-b').seatKey;
    // Drop C with a pending reservation: seat (team 0) stays reserved.
    internals.allowReconnection = vi.fn(
      () => new Promise<Client>(() => {}),
    );
    room.onDrop(asClient(clientC));
    expect(seatOf(internals, 'rb-c').dropped).toBe(true);
    expect(internals.seats.has('rb-c')).toBe(true);

    // Teams currently: 0 -> {a, c(reserved)} = 2, 1 -> {b} = 1. New seat -> team 1.
    join(room, 'rb-d');
    const seatD = seatOf(internals, 'rb-d');
    expect(seatD.teamId).toBe(1);
    const playerD = worldPlayerOf(internals, 'rb-d');
    expect(playerD.teamId).toBe(1);
    expect(playerD.spawned).toBe(false);
    internals.syncState();
    expect(playerSchemaOf(internals, playerD.id).teamId).toBe(1);
    expect(clientA.view).toBe(seatOf(internals, 'rb-a').view);

    // Rematch: seats keep their teams and seatKeys; world players match seats.
    internals.resetToLobby();
    expect(internals.seats.has('rb-c')).toBe(false);
    expect(seatOf(internals, 'rb-a').teamId).toBe(0);
    expect(seatOf(internals, 'rb-b').teamId).toBe(1);
    expect(seatOf(internals, 'rb-d').teamId).toBe(1);
    expect(seatOf(internals, 'rb-a').seatKey).toBe(keyA);
    expect(seatOf(internals, 'rb-b').seatKey).toBe(keyB);
    expect(internals.state.seats.get(keyA)?.teamId).toBe(0);

    internals.startMatch();
    internals.syncState();
    expect(worldPlayerOf(internals, 'rb-a').teamId).toBe(0);
    expect(worldPlayerOf(internals, 'rb-b').teamId).toBe(1);
    expect(worldPlayerOf(internals, 'rb-d').teamId).toBe(1);
    expect(
      playerSchemaOf(internals, worldPlayerOf(internals, 'rb-d').id).teamId,
    ).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// 3. Countdown condition
// ---------------------------------------------------------------------------

describe('FEAT-017 verifier: countdown condition (ADR-006)', () => {
  it('never auto-starts in waiting for FFA or covered Squads, even at 10 seats', async () => {
    expect(LOBBY_COUNTDOWN_SEC).toBe(5);
    const ffaRoom = await createRoom({ mode: 'ffa' });
    const ffa = internalsOf(ffaRoom);
    ffa.countdownSeconds = LOBBY_COUNTDOWN_SEC;
    for (let i = 0; i < MAX_PLAYERS; i += 1) join(ffaRoom, `ffa-${i}`);
    for (let i = 0; i < 10; i += 1) ffa.tickRoom(1 / 30);
    expect(ffa.roomPhase).toBe('waiting');
    expect(ffa.countdownRemaining).toBe(0);
    expect(ffa.world).toBeNull();

    const squadsRoom = await createRoom({ mode: 'squads', teamCount: 5 });
    const squads = internalsOf(squadsRoom);
    squads.countdownSeconds = LOBBY_COUNTDOWN_SEC;
    for (let i = 0; i < MAX_PLAYERS; i += 1) {
      join(squadsRoom, `sq-${i}`);
      expect(seatOf(squads, `sq-${i}`).teamId).toBe(i % 5);
    }
    for (let i = 0; i < 10; i += 1) squads.tickRoom(1 / 30);
    // ADR-006: no seat-count, coverage, or 10-seat auto-start.
    expect(squads.roomPhase).toBe('waiting');
    expect(squads.countdownRemaining).toBe(0);
    expect(squads.world).toBeNull();
  });

  it('owner start-game enters the 5 s countdown; non-owner start is ignored', async () => {
    const room = await createRoom({ mode: 'squads', teamCount: 2 });
    const internals = internalsOf(room);
    expect(internals.countdownSeconds).toBe(LOBBY_COUNTDOWN_SEC);
    join(room, 'own-1');
    join(room, 'own-2');
    internals.tickRoom(1 / 30);
    expect(internals.roomPhase).toBe('waiting');

    internals.handleStartGame('own-2');
    expect(internals.roomPhase).toBe('waiting');
    expect(internals.countdownRemaining).toBe(0);

    internals.handleStartGame('own-1');
    expect(internals.roomPhase).toBe('countdown');
    expect(internals.countdownRemaining).toBe(5);
    internals.syncState();
    expect(internals.state.phase).toBe('countdown');
    expect(internals.state.countdownSecondsLeft).toBe(5);
  });

  it('countdown is not cancelled by leaves, team changes, or owner transfer, and expiry starts even solo/empty teams', async () => {
    const room = await createRoom({ mode: 'squads', teamCount: 3 });
    const internals = internalsOf(room);
    internals.countdownSeconds = LOBBY_COUNTDOWN_SEC;
    const clientOwner = join(room, 'cd-1');
    join(room, 'cd-2');
    join(room, 'cd-3');
    expect(seatOf(internals, 'cd-1').teamId).toBe(0);
    expect(seatOf(internals, 'cd-2').teamId).toBe(1);
    expect(seatOf(internals, 'cd-3').teamId).toBe(2);

    internals.handleStartGame('cd-1');
    expect(internals.roomPhase).toBe('countdown');

    // Team changes are allowed during countdown and do not cancel it.
    internals.handleSelectTeam('cd-2', { teamId: 0 });
    expect(seatOf(internals, 'cd-2').teamId).toBe(0);
    expect(internals.roomPhase).toBe('countdown');

    // Owner drop during countdown transfers ownership but countdown continues.
    room.onDrop(asClient(clientOwner));
    expect(internals.seats.has('cd-1')).toBe(false);
    expect(internals.state.ownerSeatKey).toBe(seatOf(internals, 'cd-2').seatKey);
    expect(internals.roomPhase).toBe('countdown');

    // Now solo-remaining seat cd-3 moved into one team, leaving Team C empty.
    internals.handleSelectTeam('cd-3', { teamId: 0 });
    expect(internals.roomPhase).toBe('countdown');

    // Leave one seat so only a solo player remains with empty teams.
    const client2 = fakeClient('cd-2');
    // Find the existing fake client for cd-2 in internals.clients.
    const liveClient2 =
      internals.clients.find((client) => client.sessionId === 'cd-2') ??
      client2;
    room.onLeave(asClient(liveClient2));
    expect(internals.seatOrder).toEqual(['cd-3']);
    expect(internals.roomPhase).toBe('countdown');

    // Expiry starts the match regardless of seat count / empty teams, not at 10.
    internals.tickRoom(LOBBY_COUNTDOWN_SEC - 0.1);
    expect(internals.roomPhase).toBe('countdown');
    internals.tickRoom(0.2);
    expect(internals.roomPhase).toBe('playing');
    expect(internals.world).not.toBeNull();
    expect(internals.seats.size).toBe(1);
    internals.syncState();
    expect(playerSchemaOf(internals, worldPlayerOf(internals, 'cd-3').id).teamId).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// 4. Allies view filtering and lobby roster
// ---------------------------------------------------------------------------

describe('FEAT-017 verifier: allies and roster', () => {
  it('projects state.allies for own team incl. self regardless of AOI, never enemies, updates and clears', async () => {
    const room = await createRoom({ mode: 'squads', teamCount: 2 });
    const internals = internalsOf(room);
    // Attach the state root so StateView visibility bits bind.
    expect(new Encoder(internals.state)).toBeDefined();
    join(room, 'al-a');
    join(room, 'al-b');
    join(room, 'al-c');
    join(room, 'al-d');
    // Teams: a=0 (id1), b=1 (id2), c=0 (id3), d=1 (id4).
    internals.startMatch();
    for (const sessionId of ['al-a', 'al-b', 'al-c', 'al-d']) {
      internals.handleRevive(sessionId);
    }
    internals.syncState();
    expect(internals.state.allies.size).toBe(4);

    const pa = worldPlayerOf(internals, 'al-a');
    const pb = worldPlayerOf(internals, 'al-b');
    const pc = worldPlayerOf(internals, 'al-c');
    const pd = worldPlayerOf(internals, 'al-d');

    for (const [sessionId, player] of [
      ['al-a', pa],
      ['al-b', pb],
      ['al-c', pc],
      ['al-d', pd],
    ] as const) {
      const ally = allySchemaOf(internals, player.id);
      expect(ally.teamId).toBe(seatOf(internals, sessionId).teamId);
      expect(ally.x).toBeCloseTo(player.x, 6);
      expect(ally.y).toBeCloseTo(player.y, 6);
      expect(ally.alive).toBe(true);
    }

    // Move C far away so it leaves A's AOI, then re-sync.
    pc.x = pa.x + 4000;
    pc.y = pa.y + 4000;
    pc.alive = false;
    pc.hp = 0;
    internals.syncState();
    expect(internals.state.allies.size).toBe(4);
    const movedC = allySchemaOf(internals, pc.id);
    expect(movedC.x).toBeCloseTo(pc.x, 6);
    expect(movedC.y).toBeCloseTo(pc.y, 6);
    expect(movedC.alive).toBe(false);

    const viewA = seatOf(internals, 'al-a').view;
    expect(viewA.has(playerSchemaOf(internals, pc.id))).toBe(false);
    expect(viewA.has(allySchemaOf(internals, pc.id))).toBe(true);
    expect(viewA.has(allySchemaOf(internals, pa.id))).toBe(true);
    expect(viewA.has(allySchemaOf(internals, pb.id))).toBe(false);
    expect(viewA.has(allySchemaOf(internals, pd.id))).toBe(false);

    const viewB = seatOf(internals, 'al-b').view;
    expect(viewB.has(allySchemaOf(internals, pb.id))).toBe(true);
    expect(viewB.has(allySchemaOf(internals, pd.id))).toBe(true);
    expect(viewB.has(allySchemaOf(internals, pa.id))).toBe(false);
    expect(viewB.has(allySchemaOf(internals, pc.id))).toBe(false);

    internals.resetToLobby();
    expect(internals.state.allies.size).toBe(0);
    expect(internals.allySchemas.size).toBe(0);
  });

  it('lobby roster carries teamId in waiting/countdown and is cleared during the match', async () => {
    const room = await createRoom({ mode: 'squads', teamCount: 2 });
    const internals = internalsOf(room);
    join(room, 'ro-1');
    join(room, 'ro-2');
    join(room, 'ro-3');
    const expected = new Map([
      ['ro-1', 0],
      ['ro-2', 1],
      ['ro-3', 0],
    ]);
    for (const [sessionId, teamId] of expected) {
      const seat = seatOf(internals, sessionId);
      expect(internals.state.seats.get(seat.seatKey)?.teamId).toBe(teamId);
    }
    internals.roomPhase = 'countdown';
    internals.syncState();
    expect(internals.state.seats.size).toBe(3);
    expect(
      internals.state.seats.get(seatOf(internals, 'ro-3').seatKey)?.teamId,
    ).toBe(0);

    internals.startMatch();
    internals.syncState();
    expect(internals.state.seats.size).toBe(0);
    expect(internals.state.connectedPlayers).toBe(3);
  });
});

// ---------------------------------------------------------------------------
// 5. No friendly damage (World)
// ---------------------------------------------------------------------------

describe('FEAT-017 verifier: friendly projectile passthrough', () => {
  it('passes through a teammate to hit an enemy behind without consuming or fusing the teammate', () => {
    const world = new World({ seed: 17, mapData: OPEN_MAP });
    const shooter = addTeamPlayer(world, 'shooter', 0, 0, 0);
    const mate = addTeamPlayer(world, 'mate', 120, 0, 0);
    const enemy = addTeamPlayer(world, 'enemy', 260, 0, 1);
    expect(world.grantRune(shooter.id, 'sticky-fuse')).toBe(true);

    castLmb(world, shooter.id, 1000, 0);
    world.step();
    stepMany(world, 5);
    expect(world.projectiles.size).toBe(1);
    expect(mate.hp).toBe(100);
    expect(mate.knockbackTimeLeft).toBe(0);

    advanceUntil(world, () => enemy.hp < 100, 40);
    expect(mate.hp).toBe(100);
    expect(mate.knockbackTimeLeft).toBe(0);
    expect(enemy.hp).toBe(82);
    const fuses = [...world.fuses.values()];
    expect(fuses).toHaveLength(1);
    expect(fuses[0]?.targetId).toBe(enemy.id);
    expect(fuses[0]?.ownerTeamId).toBe(0);
  });

  it('a teammate projectile passing through an open Counter window leaves the window intact', () => {
    const world = new World({ seed: 17, mapData: OPEN_MAP });
    const defender = addTeamPlayer(world, 'defender', 0, 0, 0);
    const shooter = addTeamPlayer(world, 'shooter', -160, 0, 0);
    const enemy = addTeamPlayer(world, 'enemy', 160, 0, 1);
    world.setRmbSpell(defender.id, 'counter');

    castRmb(world, defender.id, 500, 0);
    castLmb(world, shooter.id, 1000, 0);
    world.step();
    expect(defender.counterUntil).toBeGreaterThan(world.now);

    advanceUntil(world, () => enemy.hp < 100, 60);
    expect(defender.hp).toBe(100);
    expect(defender.counterInvulnerableUntil).toBe(0);
    expect(enemy.hp).toBe(82);
  });
});

describe('FEAT-017 verifier: friendly explosions and hazards', () => {
  it('Cinder Bomb burst and lingering field skip a teammate and damage enemies', () => {
    const world = new World({ seed: 17, mapData: OPEN_MAP });
    const shooter = addTeamPlayer(world, 'shooter', 0, 0, 0);
    const direct = addTeamPlayer(world, 'direct', 140, 0, 1);
    const side = addTeamPlayer(world, 'side', 140, 60, 1);
    const mate = addTeamPlayer(world, 'mate', 140, -60, 0);
    world.setLmbSpell(shooter.id, 'cinder-bomb');

    castLmb(world, shooter.id, 1000, 0);
    world.step();
    advanceUntil(world, () => side.hp < 100, 40);
    expect(side.hp).toBe(80);
    expect(mate.hp).toBe(100);
    expect(world.cinderFields.size).toBe(1);
    expect(direct.alive).toBe(true);

    stepMany(world, 40);
    expect(side.hp).toBe(60);
    expect(mate.hp).toBe(100);
  });

  it('Arcane Trail puddles skip a teammate and damage an enemy', () => {
    const world = new World({ seed: 17, mapData: OPEN_MAP });
    const shooter = addTeamPlayer(world, 'shooter', 0, 0, 0);
    const mate = addTeamPlayer(world, 'mate', 90, 60, 0);
    const enemy = addTeamPlayer(world, 'enemy', 90, -60, 1);
    expect(world.grantRune(shooter.id, 'arcane-trail')).toBe(true);

    castLmb(world, shooter.id, 1000, 0);
    world.step();
    stepMany(world, 80);
    expect(mate.hp).toBe(100);
    expect(enemy.hp).toBe(76);
  });

  it('Sticky Fuse detonation skips a teammate and damages the enemy', () => {
    const world = new World({ seed: 17, mapData: OPEN_MAP });
    const shooter = addTeamPlayer(world, 'shooter', 0, 0, 0);
    const mate = addTeamPlayer(world, 'mate', 150, -60, 0);
    const enemy = addTeamPlayer(world, 'enemy', 150, 0, 1);
    expect(world.grantRune(shooter.id, 'sticky-fuse')).toBe(true);

    castLmb(world, shooter.id, 1000, 0);
    world.step();
    advanceUntil(world, () => enemy.hp < 100, 40);
    expect(world.fuses.size).toBe(1);
    stepMany(world, 60);
    expect(world.fuses.size).toBe(0);
    expect(mate.hp).toBe(100);
    expect(enemy.hp).toBe(82 - RUNE_TUNING.stickyFuse.explosionDamage);
  });

  it('Counter blast skips the defender teammate and damages the enemy', () => {
    const world = new World({ seed: 17, mapData: OPEN_MAP });
    const defender = addTeamPlayer(world, 'defender', 0, 0, 0);
    const mate = addTeamPlayer(world, 'mate', 70, 0, 0);
    const enemy = addTeamPlayer(world, 'enemy', -70, 0, 1);
    world.setRmbSpell(defender.id, 'counter');

    castRmb(world, defender.id, 500, 0);
    world.step();
    expect(defender.counterUntil).toBeGreaterThan(world.now);

    explode(world, enemy.id, { x: enemy.x, y: enemy.y }, 80, 30, 0, enemy.teamId);
    expect(defender.hp).toBe(100);
    expect(defender.counterUntil).toBe(0);
    expect(enemy.hp).toBe(100 - COMBAT.counterBlastDamage);
    expect(mate.hp).toBe(100);
  });

  it('a teammate explosion in range does not consume a Counter window; a later enemy explosion still is absorbed', () => {
    const world = new World({ seed: 17, mapData: OPEN_MAP });
    const defender = addTeamPlayer(world, 'defender', 0, 0, 0);
    const mate = addTeamPlayer(world, 'mate', -70, 0, 0);
    const enemy = addTeamPlayer(world, 'enemy', 70, 0, 1);
    world.setRmbSpell(defender.id, 'counter');

    castRmb(world, defender.id, 500, 0);
    world.step();
    expect(defender.counterUntil).toBeGreaterThan(world.now);

    explode(world, mate.id, { x: mate.x, y: mate.y }, 80, 30, 40, mate.teamId);
    expect(defender.hp).toBe(100);
    expect(defender.counterUntil).toBeGreaterThan(world.now);
    expect(defender.counterInvulnerableUntil).toBe(0);
    expect(defender.knockbackTimeLeft).toBe(0);
    expect(mate.hp).toBe(100);
    expect(enemy.hp).toBe(100);

    explode(world, enemy.id, { x: enemy.x, y: enemy.y }, 80, 30, 0, enemy.teamId);
    expect(defender.hp).toBe(100);
    expect(defender.counterUntil).toBe(0);
    expect(defender.counterInvulnerableUntil).toBeGreaterThan(world.now);
    expect(enemy.hp).toBe(100 - COMBAT.counterBlastDamage);
    expect(mate.hp).toBe(100);
  });
});

describe('FEAT-017 verifier: rune hostility', () => {
  it('Volatile Overload skips teammate damage, redirects enemy projectiles, and leaves teammate projectiles alone', () => {
    const world = new World({ seed: 17, mapData: OPEN_MAP });
    const caster = addTeamPlayer(world, 'caster', 0, 0, 0);
    const mate = addTeamPlayer(world, 'mate', 100, 0, 0);
    const enemy = addTeamPlayer(world, 'enemy', -100, 0, 1);
    expect(world.grantRune(caster.id, 'volatile-overload')).toBe(true);

    castLmb(world, enemy.id, 0, 0);
    castLmb(world, mate.id, 0, 0);
    world.step();
    expect(world.projectiles.size).toBe(2);

    caster.stamina = 10;
    world.enqueueInput(
      caster.id,
      input(0, { pressedMask: INPUT_PRESSED.DASH, aimX: 1000, aimY: 0 }),
    );
    world.step();

    expect(caster.overloaded).toBe(true);
    expect(caster.hp).toBe(100);
    expect(mate.hp).toBe(100);
    expect(enemy.hp).toBe(100 - RUNE_TUNING.volatileOverload.damage);

    const projectiles = [...world.projectiles.values()];
    const enemyProjectile = projectiles.find((p) => p.ownerId === enemy.id);
    const mateProjectile = projectiles.find((p) => p.ownerId === mate.id);
    expect(enemyProjectile).toBeDefined();
    expect(mateProjectile).toBeDefined();
    expect(enemyProjectile?.vx).toBeLessThan(-700);
    // Mate projectile keeps its original leftward heading (speed 720).
    expect(mateProjectile?.vx).toBeLessThan(0);
    expect(mateProjectile?.vx).toBeGreaterThan(-800);
  });

  it('Astral Hook passes through a teammate (no pull, no Counter) and pulls an enemy behind', () => {
    const world = new World({ seed: 17, mapData: OPEN_MAP });
    const caster = addTeamPlayer(world, 'caster', 0, 0, 0);
    const mate = addTeamPlayer(world, 'mate', 150, 0, 0);
    const enemy = addTeamPlayer(world, 'enemy', 300, 0, 1);
    world.setRmbSpell(caster.id, 'astral-hook');
    world.setRmbSpell(mate.id, 'counter');

    castRmb(world, mate.id, 500, 0);
    castRmb(world, caster.id, 300, 0);
    world.step();
    expect(mate.counterUntil).toBeGreaterThan(world.now);
    stepMany(world, 35);

    expect(mate.hp).toBe(100);
    expect(mate.pullSourceId).toBeNull();
    expect(mate.x).toBe(150);
    expect(mate.counterInvulnerableUntil).toBe(0);
    expect(enemy.hp).toBe(100);
    expect(
      Math.hypot(enemy.x - caster.x, enemy.y - caster.y),
    ).toBeCloseTo(COMBAT.astralHookPullStopDistance, 1);
    expect(world.hooks.size).toBe(0);
  });

  it('a teammate Spell Eater projectile does not destroy an allied Astral Hook in flight', () => {
    const world = new World({ seed: 17, mapData: OPEN_MAP });
    const caster = addTeamPlayer(world, 'caster', 0, 0, 0);
    const mate = addTeamPlayer(world, 'mate', 400, 0, 0);
    const enemy = addTeamPlayer(world, 'enemy', 480, 0, 1);
    world.setRmbSpell(caster.id, 'astral-hook');
    expect(world.grantRune(mate.id, 'spell-eater')).toBe(true);

    castRmb(world, caster.id, 520, 0);
    castLmb(world, mate.id, -1000, 0);
    world.step();
    // Hook (900 u/s) and mate projectile (720 u/s) cross near x≈222 at ~0.25 s.
    stepMany(world, 9);
    expect(world.hooks.size).toBe(1);
    const mateProjectile = [...world.projectiles.values()].find(
      (p) => p.ownerId === mate.id,
    );
    expect(mateProjectile).toBeDefined();
    expect(mateProjectile?.alive).toBe(true);
    expect(mate.hp).toBe(100);
    expect(enemy.hp).toBe(100);

    stepMany(world, 45);
    expect(enemy.hp).toBe(100);
    expect(mate.hp).toBe(100);
    expect(caster.hp).toBe(100);
    expect(
      Math.hypot(enemy.x - caster.x, enemy.y - caster.y),
    ).toBeCloseTo(COMBAT.astralHookPullStopDistance, 1);
  });

  it('Magnetic Pull steers toward an enemy even when a teammate is closer to the projectile', () => {
    const world = new World({ seed: 17, mapData: OPEN_MAP });
    const shooter = addTeamPlayer(world, 'shooter', 0, 0, 0);
    addTeamPlayer(world, 'mate', 150, -100, 0);
    addTeamPlayer(world, 'enemy', 300, 300, 1);
    expect(world.grantRune(shooter.id, 'magnetic-pull')).toBe(true);

    castLmb(world, shooter.id, 1000, 0);
    world.step();
    stepMany(world, 10);

    const projectile = [...world.projectiles.values()][0];
    expect(projectile).toBeDefined();
    expect(projectile?.vy).toBeGreaterThan(0);
    expect(projectile?.y).toBeGreaterThan(0);
  });

  it('Spell Eater ignores a teammate projectile and destroys an enemy projectile', () => {
    const world = new World({ seed: 17, mapData: OPEN_MAP });
    const eater = addTeamPlayer(world, 'eater', 0, 0, 0);
    const mate = addTeamPlayer(world, 'mate', 400, 0, 0);
    expect(world.grantRune(eater.id, 'spell-eater')).toBe(true);

    castLmb(world, eater.id, 1000, 0);
    castLmb(world, mate.id, -1000, 0);
    world.step();
    stepMany(world, 11);

    const projectiles = [...world.projectiles.values()];
    const eaterProjectile = projectiles.find((p) => p.ownerId === eater.id);
    const mateProjectile = projectiles.find((p) => p.ownerId === mate.id);
    expect(eaterProjectile?.alive).toBe(true);
    expect(mateProjectile?.alive).toBe(true);
    expect(eaterProjectile?.x).toBeGreaterThan(mateProjectile?.x ?? Infinity);
    expect(eater.hp).toBe(100);
    expect(mate.hp).toBe(100);

    // Separate world: an enemy Cinder Bomb is still eaten silently.
    const enemyWorld = new World({ seed: 17, mapData: OPEN_MAP });
    const enemyEater = addTeamPlayer(enemyWorld, 'eater', 0, 0, 0);
    const cinder = addTeamPlayer(enemyWorld, 'cinder', 400, 0, 1);
    expect(enemyWorld.grantRune(enemyEater.id, 'spell-eater')).toBe(true);
    enemyWorld.setLmbSpell(cinder.id, 'cinder-bomb');
    castLmb(enemyWorld, enemyEater.id, 1000, 0);
    castLmb(enemyWorld, cinder.id, -1000, 0);
    enemyWorld.step();
    advanceUntil(enemyWorld, () => cinder.hp < 100, 40);

    expect(cinder.hp).toBe(82);
    expect(enemyEater.hp).toBe(100);
    expect(enemyWorld.cinderFields.size).toBe(0);
    expect(enemyWorld.cinderBlasts.size).toBe(0);
  });

  it('Vampiric Spark heals only for actual enemy damage, never from teammates', () => {
    const healFraction = RUNE_TUNING.vampiricSpark.healFraction;

    // Mixed explosion.
    const mixed = new World({ seed: 17, mapData: OPEN_MAP });
    const owner = addTeamPlayer(mixed, 'owner', 1000, 0, 0);
    owner.hp = 50;
    owner.lastDamageAt = mixed.now;
    expect(mixed.grantRune(owner.id, 'vampiric-spark')).toBe(true);
    const mate = addTeamPlayer(mixed, 'mate', 0, 0, 0);
    const enemy = addTeamPlayer(mixed, 'enemy', 20, 0, 1);
    explode(mixed, owner.id, { x: 0, y: 0 }, 200, 20, 0, owner.teamId);
    expect(mate.hp).toBe(100);
    expect(enemy.hp).toBe(80);
    expect(owner.hp).toBeCloseTo(50 + 20 * healFraction, 6);

    // Teammate-only explosion.
    const mateOnly = new World({ seed: 17, mapData: OPEN_MAP });
    const lonely = addTeamPlayer(mateOnly, 'owner', 1000, 0, 0);
    lonely.hp = 50;
    lonely.lastDamageAt = mateOnly.now;
    expect(mateOnly.grantRune(lonely.id, 'vampiric-spark')).toBe(true);
    addTeamPlayer(mateOnly, 'mate', 0, 0, 0);
    explode(mateOnly, lonely.id, { x: 0, y: 0 }, 200, 20, 0, lonely.teamId);
    expect(lonely.hp).toBe(50);

    // Direct hit passes through the teammate and heals only for the enemy hit.
    const direct = new World({ seed: 17, mapData: OPEN_MAP });
    const shooter = addTeamPlayer(direct, 'shooter', 0, 0, 0);
    shooter.hp = 50;
    // Suppress out-of-combat regen so only Vampiric Spark healing moves HP.
    shooter.lastDamageAt = direct.now;
    const frontMate = addTeamPlayer(direct, 'mate', 120, 0, 0);
    const target = addTeamPlayer(direct, 'enemy', 280, 0, 1);
    expect(direct.grantRune(shooter.id, 'vampiric-spark')).toBe(true);
    castLmb(direct, shooter.id, 1000, 0);
    direct.step();
    advanceUntil(direct, () => target.hp < 100, 40);
    expect(frontMate.hp).toBe(100);
    expect(target.hp).toBe(82);
    expect(shooter.hp).toBeCloseTo(50 + 18 * healFraction, 4);
  });

  it('spawn scoring treats teammates as allies: revive prefers an anchor far from the enemy even next to a teammate', () => {
    const world = new World({ seed: 17, mapData: OPEN_MAP });
    const points = STARTER_MAP.spawnPoints;
    const enemyAnchor = points[0];
    const victimAnchor = points[1];
    if (enemyAnchor === undefined || victimAnchor === undefined) {
      throw new Error('expected spawn points');
    }
    addTeamPlayer(
      world,
      'enemy',
      enemyAnchor.position.x,
      enemyAnchor.position.y,
      1,
    );
    const victim = addTeamPlayer(
      world,
      'victim',
      victimAnchor.position.x,
      victimAnchor.position.y,
      0,
    );
    const distances = points.map((anchor) =>
      Math.hypot(
        anchor.position.x - enemyAnchor.position.x,
        anchor.position.y - enemyAnchor.position.y,
      ),
    );
    const tieEpsilon = 1e-6;
    const farthestIndex = distances.reduce(
      (best, value, index) =>
        value > (distances[best] ?? -Infinity) + tieEpsilon ? index : best,
      0,
    );
    const farthest = points[farthestIndex];
    const maxDistance = distances[farthestIndex];
    if (farthest === undefined || maxDistance === undefined) {
      throw new Error('expected farthest spawn point');
    }
    const mate = addTeamPlayer(
      world,
      'mate',
      farthest.position.x,
      farthest.position.y,
      0,
    );

    world.step();
    expect(world.applyDamage(victim.id, victim.maxHp * 10)).toBeGreaterThan(0);
    expect(victim.alive).toBe(false);
    stepMany(world, 100);
    expect(world.revivePlayer(victim.id)).toBe(true);

    const chosenDistance = Math.hypot(
      victim.x - enemyAnchor.position.x,
      victim.y - enemyAnchor.position.y,
    );
    expect(chosenDistance).toBeCloseTo(maxDistance, 4);
    expect(Math.hypot(victim.x - mate.x, victim.y - mate.y)).toBeCloseTo(0, 4);
    expect(Number.isFinite(farthestIndex)).toBe(true);
  });

  it('PvE mobs remain hostile to a player regardless of their teammate', () => {
    const world = new World({ seed: 17, mapData: wispMap() });
    const victim = addTeamPlayer(world, 'victim', 600, 80, 0);
    addTeamPlayer(world, 'mate', 600, 140, 0);

    let targeted = false;
    for (let i = 0; i < 240 && victim.hp === 100; i += 1) {
      world.step(SIM_DT_SEC);
      if (
        [...world.mobs.values()].some((mob) => mob.targetId === victim.id)
      ) {
        targeted = true;
      }
    }
    expect(targeted).toBe(true);
    expect(victim.hp).toBeLessThan(100);
  });
});

// ---------------------------------------------------------------------------
// 6. Match end matrix
// ---------------------------------------------------------------------------

describe('FEAT-017 verifier: match end', () => {
  it('Squads Ascension ends with winnerId, winnerTeamId, and ascension', () => {
    const world = new World({ seed: 17, mapData: OPEN_MAP });
    const holder = addTeamPlayer(world, 'holder', 0, 0, 0);
    addTeamPlayer(world, 'enemy', 900, 0, 1);

    const stones = [
      [0, 'sulfur'],
      [1, 'mercury'],
      [2, 'salt'],
    ] as const;
    for (const [sanctumIndex, stoneId] of stones) {
      const drop = world.unsealStone(sanctumIndex, {
        x: holder.x,
        y: holder.y,
      });
      expect(drop?.stoneId).toBe(stoneId);
      world.step();
    }
    expect(world.ascension).not.toBeNull();
    stepMany(world, Math.ceil(ASCENSION_DURATION_SEC * 30) + 5);
    expect(world.matchEnded).toBe(true);
    expect(world.endReason).toBe('ascension');
    expect(world.winnerId).toBe(holder.id);
    expect(world.winnerTeamId).toBe(0);
  });

  it('Squads last-team counts reserved reconnect and unspawned seats as live', () => {
    const world = new World({ seed: 17, mapData: OPEN_MAP });
    addTeamPlayer(world, 'a0', 0, 0, 0);
    world.addUnspawnedPlayer('a1', 0);
    const b0 = addTeamPlayer(world, 'b0', 400, 0, 1);
    const b1 = addTeamPlayer(world, 'b1', 500, 0, 1);
    expect(world.evaluateConnectionEnd()).toBe(false);

    // b1 drops into its reconnect window (still live) and expires.
    world.disconnectPlayer(b1.id);
    expect(world.evaluateConnectionEnd()).toBe(false);
    world.eliminatePlayer(b1.id);
    expect(world.evaluateConnectionEnd()).toBe(false);

    world.eliminatePlayer(b0.id);
    expect(world.evaluateConnectionEnd()).toBe(true);
    expect(world.endReason).toBe('last-team');
    expect(world.winnerTeamId).toBe(0);
    expect(world.winnerId).toBeNull();

    // A team whose only connected seat is in its reconnect window stays live.
    const reserved = new World({ seed: 17, mapData: OPEN_MAP });
    const r0 = addTeamPlayer(reserved, 'r0', 0, 0, 0);
    addTeamPlayer(reserved, 'r1', 60, 0, 0);
    const e0 = addTeamPlayer(reserved, 'e0', 400, 0, 1);
    reserved.disconnectPlayer(r0.id);
    expect(reserved.evaluateConnectionEnd()).toBe(false);
    reserved.eliminatePlayer(e0.id);
    expect(reserved.evaluateConnectionEnd()).toBe(true);
    expect(reserved.endReason).toBe('last-team');
    expect(reserved.winnerTeamId).toBe(0);
    expect(reserved.winnerId).toBeNull();
  });

  it('Squads with no live seats ends with no-players and both winners null', () => {
    const world = new World({ seed: 17, mapData: OPEN_MAP });
    const a0 = addTeamPlayer(world, 'a0', 0, 0, 0);
    const a1 = addTeamPlayer(world, 'a1', 60, 0, 0);
    const b0 = addTeamPlayer(world, 'b0', 400, 0, 1);
    world.eliminatePlayer(a1.id);
    world.eliminatePlayer(b0.id);
    world.eliminatePlayer(a0.id);
    expect(world.evaluateConnectionEnd()).toBe(true);
    expect(world.endReason).toBe('no-players');
    expect(world.winnerId).toBeNull();
    expect(world.winnerTeamId).toBeNull();
  });

  it('FFA keeps last-connected and no-players with winnerTeamId null', () => {
    const ffa = new World({ seed: 17, mapData: OPEN_MAP });
    const survivor = ffa.addPlayer('p1', { x: 0, y: 0 });
    const dropped = ffa.addPlayer('p2', { x: 400, y: 0 });
    ffa.eliminatePlayer(dropped.id);
    expect(ffa.evaluateConnectionEnd()).toBe(true);
    expect(ffa.endReason).toBe('last-connected');
    expect(ffa.winnerId).toBe(survivor.id);
    expect(ffa.winnerTeamId).toBeNull();

    const empty = new World({ seed: 17, mapData: OPEN_MAP });
    const only = empty.addPlayer('p1', { x: 0, y: 0 });
    empty.eliminatePlayer(only.id);
    expect(empty.evaluateConnectionEnd()).toBe(true);
    expect(empty.endReason).toBe('no-players');
    expect(empty.winnerId).toBeNull();
    expect(empty.winnerTeamId).toBeNull();
  });

  it('syncState projects winnerTeamId (-1 before end, team id after last-team, -1 in FFA)', async () => {
    const squads = await createRoom({ mode: 'squads', teamCount: 2 });
    const internals = internalsOf(squads);
    join(squads, 'we-a');
    join(squads, 'we-b');
    internals.startMatch();
    internals.syncState();
    expect(internals.state.winnerTeamId).toBe(-1);
    expect(internals.state.winnerId).toBe(-1);

    const world = internals.world;
    if (world === null) throw new Error('expected world');
    const playerB = worldPlayerOf(internals, 'we-b');
    expect(playerB.teamId).toBe(1);
    world.eliminatePlayer(playerB.id);
    expect(world.evaluateConnectionEnd()).toBe(true);
    internals.syncState();
    expect(internals.state.winnerTeamId).toBe(0);
    expect(internals.state.winnerId).toBe(-1);
    expect(internals.state.endReason).toBe('last-team');

    const ffaRoom = await createRoom({ mode: 'ffa' });
    const ffa = internalsOf(ffaRoom);
    join(ffaRoom, 'we-f1');
    join(ffaRoom, 'we-f2');
    ffa.startMatch();
    const ffaWorld = ffa.world;
    if (ffaWorld === null) throw new Error('expected ffa world');
    const winner = worldPlayerOf(ffa, 'we-f1');
    const loser = worldPlayerOf(ffa, 'we-f2');
    ffaWorld.eliminatePlayer(loser.id);
    expect(ffaWorld.evaluateConnectionEnd()).toBe(true);
    ffa.syncState();
    expect(ffa.state.winnerTeamId).toBe(-1);
    expect(ffa.state.winnerId).toBe(winner.id);
    expect(ffa.state.endReason).toBe('last-connected');
  });
});

// ---------------------------------------------------------------------------
// 7. Client helpers and markup/source contracts
// ---------------------------------------------------------------------------

function source(relative: string): string {
  return readFileSync(new URL(relative, import.meta.url), 'utf8');
}

describe('FEAT-017 verifier: client helpers and static contracts', () => {
  it('ui/teams.ts labels and colours teams A-E and rejects unassigned ids', () => {
    expect(MAX_TEAMS).toBe(5);
    expect(NO_TEAM).toBe(255);
    expect(TEAM_LETTERS).toEqual(['A', 'B', 'C', 'D', 'E']);
    const colors = new Set<number>();
    for (let teamId = 0; teamId < 5; teamId += 1) {
      expect(teamLabel(teamId)).toBe(`Team ${TEAM_LETTERS[teamId]}`);
      const color = teamColor(teamId);
      expect(color).not.toBeNull();
      if (color !== null) colors.add(color);
      expect(teamColorCss(teamId)).toMatch(/^#[0-9a-f]{6}$/);
    }
    expect(colors.size).toBe(5);
    for (const invalid of [NO_TEAM, -1, 5, 1.5, Number.NaN]) {
      expect(teamLabel(invalid)).toBe('');
      expect(teamColor(invalid)).toBeNull();
      expect(teamColorCss(invalid)).toBe('');
    }
  });

  it('formatSquadSeats sorts numeric keys, prefixes team labels, and skips 255', () => {
    const entries = [
      { key: '10', username: 'Ten', teamId: 1 },
      { key: '2', username: 'Ada', teamId: 0 },
      { key: '1', username: '  One  ', teamId: 1 },
      { key: '3', username: 'Solo', teamId: 255 },
      { key: '4', username: 'Anon', teamId: 3 },
    ];
    expect(formatSquadSeats(entries)).toEqual([
      'Team B · One',
      'Team A · Ada',
      'Solo',
      'Team D · Anon',
      'Team B · Ten',
    ]);
    expect(entries.map((entry) => entry.key)).toEqual(['10', '2', '1', '3', '4']);
  });

  it('home has no mode/team-count picker; lobby exposes owner controls, team boxes, and Drop Stone', () => {
    const html = source('../packages/client/index.html');
    expect(html).not.toContain('id="home-mode"');
    expect(html).not.toContain('id="home-team-count"');
    for (const id of [
      'lobby-owner-controls',
      'lobby-mode',
      'lobby-team-count',
      'start-game-button',
      'lobby-team-boxes',
      'lobby-players',
      'drop-stone-button',
    ]) {
      expect(html).toContain(`id="${id}"`);
    }
    expect(html).toMatch(/<option value="ffa">/);
    expect(html).toMatch(/<option value="squads">/);
    for (const teams of ['2', '3', '4', '5']) {
      expect(html).toContain(`<option value="${teams}">`);
    }
  });

  it('main.ts creates with username only, keeps joinOrCreate confined to TEST_ROOM_NAME, and wires ADR-006 lobby UI', () => {
    const main = source('../packages/client/src/main.ts');
    const joinOrCreate = main.match(/joinOrCreate/g) ?? [];
    const testRoom = main.match(/joinOrCreate\(\s*TEST_ROOM_NAME/g) ?? [];
    expect(joinOrCreate.length).toBeGreaterThan(0);
    expect(joinOrCreate.length).toBe(testRoom.length);
    expect(main).toContain('const createOptions = { username: normalizedUsername };');
    expect(main).not.toContain('homeMode');
    expect(main).not.toContain('homeTeamCount');
    expect(main).toContain('client.create(ROOM_NAME, createOptions)');
    // Banner uses winnerTeamId for squads.
    expect(main).toContain('VICTORY — ${name} wins');
    expect(main).toContain('DEFEAT — ${name} wins');
    expect(main).toContain('`${name} wins`');
    // Lobby label, owner flag, team boxes, and message sends.
    expect(main).toContain('Squads · ${uiState.teamCount} teams');
    expect(main).toContain('groupLobbyTeams(');
    expect(main).toContain('isRoomOwner(ownSeatKey, uiState.ownerSeatKey)');
    expect(main).toContain('CLIENT_MESSAGES.ROOM_OPTIONS');
    expect(main).toContain('CLIENT_MESSAGES.SELECT_TEAM');
    expect(main).toContain('CLIENT_MESSAGES.START_GAME');
    expect(main).toContain('CLIENT_MESSAGES.DROP_STONE');
    expect(main).toContain('shouldShowDropStoneButton(');
    // Minimap draws allies from state.allies with team colours.
    expect(main).toContain('uiState.allies');
    expect(main).toContain('teamColorCss(ally.teamId)');
  });

  it('scene.ts colours squad players from teamId and keeps FFA colours', () => {
    const scene = source('../packages/client/src/render/scene.ts');
    expect(scene).toContain('teamColor(player.teamId ?? 255)');
    expect(scene).toContain('squadColor ?? (player.local ? 0x53d6ff : 0xf97316)');
    expect(scene).toContain('${player.teamId ?? 255}');
  });
});
