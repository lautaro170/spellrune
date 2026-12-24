import { afterEach, describe, expect, it, vi } from 'vitest';
import { SERVER_MESSAGES, TEST_ROOM_NAME } from '@spellrune/shared';
import type { Client } from 'colyseus';
import { ArenaRoom } from '../packages/server/src/room/ArenaRoom.js';
import {
  extractSnapshot,
  findLocalPlayer,
  type ClientState,
} from '../packages/client/src/net/state.js';

/**
 * BUG-010 independent verification.
 *
 * 1. Colyseus schema v5 omits `.view()`-filtered maps from decoded client
 *    state until an entity becomes view-visible; the first lobby state only
 *    carries scalars plus global `seats` and `stones`. `findLocalPlayer` and
 *    `extractSnapshot` must treat absent entity maps as empty.
 * 2. `ArenaRoom` must not send `welcome` during the join handshake; it defers
 *    to the next fixed tick so clients can register `onMessage('welcome')`
 *    after the join promise resolves.
 */

const EMPTY_EXTRAS = {
  mobs: [],
  walls: [],
  drops: [],
  puddles: [],
  cinderFields: [],
  cinderBlasts: [],
  stompPulses: [],
  stones: [],
  fuses: [],
  hooks: [],
  mobProjectiles: [],
};

function baseState(overrides: Record<string, unknown> = {}): ClientState {
  return {
    tick: 7,
    simulationTime: 0.35,
    phase: 'waiting',
    connectedPlayers: 1,
    countdownSecondsLeft: 0,
    winnerId: -1,
    endReason: '',
    ascensionHolderId: -1,
    ascensionEndsAt: 0,
    archonWarning: false,
    mode: 'ffa',
    teamCount: 0,
    winnerTeamId: -1,
    seats: new Map([['seat-0', { username: 'Ada', teamId: 255 }]]),
    stones: new Map(),
    ...overrides,
  } as unknown as ClientState;
}

const VIEW_FILTERED_MAPS = [
  'players',
  'projectiles',
  'mobs',
  'walls',
  'drops',
  'puddles',
  'cinderFields',
  'cinderBlasts',
  'stompPulses',
  'fuses',
  'hooks',
  'mobProjectiles',
  'allies',
] as const;

function localPlayerFixture(sessionId = 'sess-a'): Record<string, unknown> {
  return {
    sessionId,
    x: 120,
    y: 240,
    aimAngle: 0,
    hp: 90,
    maxHp: 100,
    alive: true,
    spawned: true,
    teamId: 1,
  };
}

describe('BUG-010 client state readers with schema-omitted maps', () => {
  it('accepts the real lobby wire shape (no view-filtered maps) without throwing', () => {
    const state = baseState();
    for (const key of VIEW_FILTERED_MAPS) {
      expect(key in state).toBe(false);
      expect((state as unknown as Record<string, unknown>)[key]).toBeUndefined();
    }

    expect(() => findLocalPlayer(state, 'sess-a')).not.toThrow();
    expect(findLocalPlayer(state, 'sess-a')).toBeNull();

    let snapshot: ReturnType<typeof extractSnapshot> | undefined;
    expect(() => {
      snapshot = extractSnapshot(state);
    }).not.toThrow();
    expect(snapshot?.tick).toBe(7);
    expect(snapshot?.simulationTime).toBe(0.35);
    expect(snapshot?.players.size).toBe(0);
    expect(snapshot?.projectiles.size).toBe(0);
    expect(snapshot?.extras).toEqual(EMPTY_EXTRAS);
  });

  it('finds and extracts the local player when players exists but projectiles is absent', () => {
    const player = localPlayerFixture();
    const state = baseState({
      phase: 'playing',
      players: new Map([['3', player]]),
    });
    expect(state.projectiles).toBeUndefined();

    const local = findLocalPlayer(state, 'sess-a');
    expect(local).not.toBeNull();
    expect(local?.key).toBe('3');
    expect(local?.player.sessionId).toBe('sess-a');

    const snapshot = extractSnapshot(state);
    expect(snapshot.players.size).toBe(1);
    expect(snapshot.players.get('3')).toEqual({
      x: 120,
      y: 240,
      hp: 90,
      maxHp: 100,
      alive: true,
      teamId: 1,
    });
    expect(snapshot.projectiles.size).toBe(0);
    expect(snapshot.extras).toEqual(EMPTY_EXTRAS);
  });

  it('reads projectiles when projectiles exists but players is absent', () => {
    const state = baseState({
      phase: 'playing',
      projectiles: new Map([
        [
          '9',
          {
            ownerId: 3,
            spellId: 'arcane-bolt',
            x: 10,
            y: 20,
            vx: 3,
            vy: 4,
            radius: 10,
          },
        ],
      ]),
    });
    expect(state.players).toBeUndefined();

    expect(findLocalPlayer(state, 'sess-a')).toBeNull();
    const snapshot = extractSnapshot(state);
    expect(snapshot.players.size).toBe(0);
    expect(snapshot.projectiles.size).toBe(1);
    const projectile = snapshot.projectiles.get('9');
    expect(projectile?.x).toBe(10);
    expect(projectile?.y).toBe(20);
    expect(projectile?.spellId).toBe('arcane-bolt');
    expect(projectile?.radius).toBe(10);
    expect(projectile?.ownerId).toBe(3);
    expect(projectile?.vx).toBe(3);
    expect(projectile?.vy).toBe(4);
    expect(projectile?.angle).toBeCloseTo(Math.atan2(4, 3), 9);
    expect(snapshot.extras).toEqual(EMPTY_EXTRAS);
  });

  it('still maps every present extra map (guards do not silently drop data)', () => {
    const state = baseState({
      phase: 'playing',
      mobs: new Map([
        [
          'm1',
          {
            kind: 'imp',
            x: 1,
            y: 2,
            hp: 3,
            maxHp: 4,
            radius: 5,
            alive: true,
            state: 'idle',
            telegraphUntil: 6,
          },
        ],
      ]),
      walls: new Map([['w1', { x: 7, y: 8, rotation: 0.5 }]]),
      drops: new Map([['d1', { kind: 'rune', x: 9, y: 10, radius: 11, runeId: 'spark' }]]),
      puddles: new Map([['p1', { x: 12, y: 13, radius: 14 }]]),
      cinderFields: new Map([['cf1', { x: 15, y: 16, radius: 17, expiresAt: 18 }]]),
      cinderBlasts: new Map([
        ['cb1', { x: 19, y: 20, radius: 21, startedAt: 22, expiresAt: 23 }],
      ]),
      stompPulses: new Map([
        ['sp1', { x: 24, y: 25, radius: 26, startedAt: 27, expiresAt: 28 }],
      ]),
      stones: new Map([['st1', { stoneId: 'stone-1', x: 29, y: 30, state: 'held' }]]),
      fuses: new Map([['f1', { targetId: 31 }]]),
      hooks: new Map([['h1', { x: 32, y: 33 }]]),
      mobProjectiles: new Map([['mp1', { x: 34, y: 35, radius: 36 }]]),
    });

    const snapshot = extractSnapshot(state);
    expect(snapshot.players.size).toBe(0);
    expect(snapshot.projectiles.size).toBe(0);
    expect(snapshot.extras).toEqual({
      mobs: [
        {
          id: 'm1',
          kind: 'imp',
          x: 1,
          y: 2,
          hp: 3,
          maxHp: 4,
          radius: 5,
          alive: true,
          state: 'idle',
          telegraphUntil: 6,
        },
      ],
      walls: [{ x: 7, y: 8, rotation: 0.5 }],
      drops: [{ kind: 'rune', x: 9, y: 10, radius: 11, runeId: 'spark' }],
      puddles: [{ x: 12, y: 13, radius: 14 }],
      cinderFields: [{ x: 15, y: 16, radius: 17, expiresAt: 18 }],
      cinderBlasts: [{ x: 19, y: 20, radius: 21, startedAt: 22, expiresAt: 23 }],
      stompPulses: [{ x: 24, y: 25, radius: 26, startedAt: 27, expiresAt: 28 }],
      stones: [{ stoneId: 'stone-1', x: 29, y: 30, state: 'held' }],
      fuses: [{ targetId: 31 }],
      hooks: [{ x: 32, y: 33 }],
      mobProjectiles: [{ x: 34, y: 35, radius: 36 }],
    });
  });
});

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

interface RoomInternals {
  clients: FakeClient[];
  seats: Map<string, { seatKey: string }>;
  state: { seats: Map<string, unknown> };
  flushPendingWelcomes(): void;
}

function internalsOf(room: ArenaRoom): RoomInternals {
  return room as unknown as RoomInternals;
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

async function createTestRoom(): Promise<ArenaRoom> {
  const room = new ArenaRoom();
  room.roomName = TEST_ROOM_NAME;
  await room.onCreate({});
  return track(room);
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

function welcomeCalls(client: FakeClient): unknown[][] {
  return client.send.mock.calls.filter(
    ([type]) => type === SERVER_MESSAGES.WELCOME,
  );
}

describe('BUG-010 welcome deferral', () => {
  it('does not send welcome during onJoin; flushes it once on the next tick', async () => {
    const room = await createRoom();
    const internals = internalsOf(room);
    const client = fakeClient('sess-welcome-a');
    internals.clients.push(client);

    room.onJoin(asClient(client), { username: 'Ada' });
    expect(welcomeCalls(client)).toHaveLength(0);

    internals.flushPendingWelcomes();
    const calls = welcomeCalls(client);
    expect(calls).toHaveLength(1);
    const welcome = calls[0]?.[1] as Record<string, unknown>;
    expect(welcome.seated).toBe(true);
    expect(welcome.sessionId).toBe('sess-welcome-a');
    expect(welcome.roomId).toBe(room.roomId);
    expect(welcome.roomId).toMatch(/^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6}$/);
    expect(welcome.roomId).not.toContain('sess-welcome-a');
    expect(welcome.mode).toBe('ffa');
    expect(welcome.teamCount).toBe(0);
    expect(typeof welcome.simulationTickHz).toBe('number');
    // ADR-006: welcome carries the recipient's own lobby seat key, which must
    // match the seat's roster key and never be the sessionId.
    const seat = internals.seats.get('sess-welcome-a');
    if (seat === undefined) throw new Error('expected seat');
    expect(welcome.seatKey).toBe(seat.seatKey);
    expect(welcome.seatKey).not.toBe('sess-welcome-a');
    expect(internals.state.seats.has(seat.seatKey)).toBe(true);
    // Exact protocol payload keys (WelcomeMessage): no extra sessionId-derived
    // fields beyond the protocol's own sessionId field.
    expect(Object.keys(welcome).sort()).toEqual([
      'mode',
      'roomId',
      'seatKey',
      'seated',
      'sessionId',
      'simulationTickHz',
      'teamCount',
    ]);

    // A second flush must not resend.
    internals.flushPendingWelcomes();
    expect(welcomeCalls(client)).toHaveLength(1);
  });

  it('propagates squads mode and teamCount through the deferred welcome', async () => {
    const room = await createRoom({ mode: 'squads', teamCount: 2 });
    const internals = internalsOf(room);
    const client = fakeClient('sess-squads');
    internals.clients.push(client);

    room.onJoin(asClient(client), { username: 'Ada' });
    expect(welcomeCalls(client)).toHaveLength(0);

    internals.flushPendingWelcomes();
    const calls = welcomeCalls(client);
    expect(calls).toHaveLength(1);
    const welcome = calls[0]?.[1] as Record<string, unknown>;
    expect(welcome.seated).toBe(true);
    expect(welcome.mode).toBe('squads');
    expect(welcome.teamCount).toBe(2);
    expect(welcome.roomId).toBe(room.roomId);
    expect(welcome.seatKey).toBe(internals.seats.get('sess-squads')?.seatKey);
    expect(welcome.seatKey).not.toBe('sess-squads');
  });

  it('defers test-room joins the same way', async () => {
    const room = await createTestRoom();
    const internals = internalsOf(room);
    const client = fakeClient('sess-testroom');
    internals.clients.push(client);

    room.onJoin(asClient(client));
    expect(welcomeCalls(client)).toHaveLength(0);

    internals.flushPendingWelcomes();
    const calls = welcomeCalls(client);
    expect(calls).toHaveLength(1);
    const welcome = calls[0]?.[1] as Record<string, unknown>;
    expect(welcome.seated).toBe(true);
    expect(welcome.roomId).toBe(room.roomId);
    expect(welcome.mode).toBe('ffa');
    expect(welcome.teamCount).toBe(0);
  });

  it('sends welcome immediately on reconnect', async () => {
    const room = await createRoom();
    const internals = internalsOf(room);
    const client = fakeClient('sess-reconnect');
    internals.clients.push(client);

    room.onJoin(asClient(client), { username: 'Ada' });
    internals.flushPendingWelcomes();
    expect(welcomeCalls(client)).toHaveLength(1);
    client.send.mockClear();

    room.onReconnect(asClient(client));
    const calls = welcomeCalls(client);
    expect(calls).toHaveLength(1);
    const welcome = calls[0]?.[1] as Record<string, unknown>;
    expect(welcome.seated).toBe(true);
    expect(welcome.mode).toBe('ffa');
    expect(welcome.seatKey).toBe(internals.seats.get('sess-reconnect')?.seatKey);
  });

  it('clears pending welcomes on dispose and does not send or throw', async () => {
    const room = await createRoom();
    const internals = internalsOf(room);
    const client = fakeClient('sess-dispose');
    internals.clients.push(client);

    room.onJoin(asClient(client), { username: 'Ada' });
    expect(welcomeCalls(client)).toHaveLength(0);

    room.onDispose();
    expect(() => internals.flushPendingWelcomes()).not.toThrow();
    expect(welcomeCalls(client)).toHaveLength(0);
  });

  it('skips a client that left before the flush without failing the flush', async () => {
    const room = await createRoom();
    const internals = internalsOf(room);
    const left = fakeClient('sess-left');
    const stays = fakeClient('sess-stays');
    internals.clients.push(left, stays);

    room.onJoin(asClient(left), { username: 'Gone' });
    room.onJoin(asClient(stays), { username: 'Here' });

    const index = internals.clients.indexOf(left);
    if (index >= 0) internals.clients.splice(index, 1);
    room.onLeave(asClient(left));

    expect(() => internals.flushPendingWelcomes()).not.toThrow();
    expect(welcomeCalls(left)).toHaveLength(0);
    const calls = welcomeCalls(stays);
    expect(calls).toHaveLength(1);
    expect((calls[0]?.[1] as Record<string, unknown>).seated).toBe(true);
  });
});
