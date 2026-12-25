import { afterEach, describe, expect, it, vi } from 'vitest';
import { SERVER_MESSAGES, type RuneId } from '@spellrune/shared';
import { StateView } from '@colyseus/schema';
import type { Client } from 'colyseus';
import { ArenaRoom } from '../packages/server/src/room/ArenaRoom.js';
import type { ArenaState } from '../packages/server/src/room/ArenaState.js';
import type { World } from '../packages/server/src/sim/World.js';
import type { GroundDropSim } from '../packages/server/src/sim/entities.js';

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
  allowReconnection: ReturnType<typeof vi.fn>;
  handleRevive(sessionId: string): void;
  startMatch(): void;
  resetToLobby(): void;
  expireSeat(sessionId: string): void;
}

interface DisposableRoom {
  _simulationInterval?: ReturnType<typeof setInterval>;
  clock?: { stop?: () => void };
}

interface Deferred<T> {
  promise: Promise<T>;
  reject: (reason: unknown) => void;
}

function deferred<T>(): Deferred<T> {
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((_resolve, rej) => {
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

async function createRoom(): Promise<ArenaRoom> {
  const room = new ArenaRoom();
  await room.onCreate({ mode: 'ffa' });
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

function joinSeated(room: ArenaRoom, client: FakeClient, username: string): void {
  internalsOf(room).clients.push(client);
  room.onJoin(asClient(client), { username });
}

function groundRuneDrops(drops: readonly GroundDropSim[]): GroundDropSim[] {
  return drops.filter((drop) => drop.kind === 'rune');
}

function splitEquippedRunesFrom(
  drops: readonly GroundDropSim[],
  runeA: RuneId,
  runeB: RuneId,
): { dropped: RuneId; remaining: RuneId } {
  const runeDrops = groundRuneDrops(drops);
  expect(runeDrops).toHaveLength(1);
  const droppedRuneId = runeDrops[0]?.runeId ?? null;
  if (droppedRuneId === null) {
    throw new Error('expected a rune drop on the ground');
  }
  expect([runeA, runeB]).toContain(droppedRuneId);
  const remaining = droppedRuneId === runeA ? runeB : runeA;
  return { dropped: droppedRuneId, remaining };
}

function splitEquippedRunes(
  world: World,
  runeA: RuneId,
  runeB: RuneId,
): { dropped: RuneId; remaining: RuneId } {
  return splitEquippedRunesFrom([...world.drops.values()], runeA, runeB);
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

describe('FEAT-016 rematch reset to lobby (BUG-002)', () => {
  it('keeps connected seats with their existing views and drops reserved seats', async () => {
    const room = await createRoom();
    const internals = internalsOf(room);
    const clientA = fakeClient('A');
    const clientB = fakeClient('B');
    joinSeated(room, clientA, 'Ada');
    joinSeated(room, clientB, 'Bo');
    internals.startMatch();

    const seatA = internals.seats.get('A');
    const seatB = internals.seats.get('B');
    if (seatA === undefined || seatB === undefined) {
      throw new Error('expected seats A and B');
    }
    const seatKeyA = seatA.seatKey;
    const seatKeyB = seatB.seatKey;
    expect(seatKeyA).not.toBe('A');
    expect(seatKeyB).not.toBe('B');
    const oldViewA = seatA.view;
    const disposeSpyB = vi.spyOn(seatB.view, 'dispose');
    const reservation = deferred<Client>();
    internals.allowReconnection = vi.fn(() => reservation.promise);

    room.onDrop(asClient(clientB));
    expect(seatB.dropped).toBe(true);

    // Populate end-of-match fields to prove the reset clears them.
    internals.roomPhase = 'ended';
    internals.state.winnerId = 1;
    internals.state.winnerTeamId = 2;
    internals.state.endReason = 'last-connected';

    internals.resetToLobby();

    // Kept: connected seat A keeps its view, still shared by client and seat.
    expect(internals.seats.has('A')).toBe(true);
    expect(internals.seatOrder).toEqual(['A']);
    expect(Array.from(internals.state.seats.keys())).toEqual([seatKeyA]);
    expect(internals.state.seats.get(seatKeyA)?.username).toBe('Ada');
    expect(internals.state.connectedPlayers).toBe(1);
    expect(seatA.playerId).toBeNull();
    expect(seatA.dropped).toBe(false);
    expect(seatA.view).toBeInstanceOf(StateView);
    expect(seatA.view).toBe(oldViewA);
    expect(clientA.view).toBe(seatA.view);

    // Removed: reserved seat B is gone from every seat source, view disposed.
    expect(internals.seats.has('B')).toBe(false);
    expect(internals.seatOrder).not.toContain('B');
    expect(internals.state.seats.has(seatKeyB)).toBe(false);
    expect(internals.state.seats.size).toBe(1);
    expect(disposeSpyB).toHaveBeenCalledTimes(1);

    // A late expiry for the removed seat is a safe no-op.
    expect(() => internals.expireSeat('B')).not.toThrow();
    expect(internals.seats.has('B')).toBe(false);
    expect(internals.seatOrder).toEqual(['A']);
    expect(internals.state.seats.has(seatKeyB)).toBe(false);
    expect(internals.state.seats.size).toBe(1);

    // A late reconnect for the removed seat is turned away.
    room.onReconnect(asClient(clientB));
    expect(clientB.leave).toHaveBeenCalledTimes(1);

    // Match state fully reset to the lobby.
    expect(internals.world).toBeNull();
    expect(internals.state.winnerId).toBe(-1);
    expect(internals.state.winnerTeamId).toBe(-1);
    expect(internals.state.endReason).toBe('');
    expect(internals.state.phase).toBe('waiting');
    expect(internals.state.countdownSecondsLeft).toBe(0);
    expect(internals.state.players.size).toBe(0);
  });
});

describe('FEAT-016 drop vs leave (BUG-003)', () => {
  it('deliberate leave in a live match runs the death pipeline and frees the seat immediately', async () => {
    const room = await createRoom();
    const internals = internalsOf(room);
    const clientA = fakeClient('A');
    const clientB = fakeClient('B');
    joinSeated(room, clientA, 'Ada');
    joinSeated(room, clientB, 'Bo');
    internals.startMatch();
    internals.handleRevive('A');
    internals.handleRevive('B');

    const seatA = internals.seats.get('A');
    const world = internals.world;
    if (seatA === undefined || world === null || seatA.playerId === null) {
      throw new Error('expected live player A');
    }
    const seatKeyA = seatA.seatKey;
    const playerAId = seatA.playerId;
    expect(world.grantRune(playerAId, 'long-dash')).toBe(true);
    expect(world.grantRune(playerAId, 'ricochet')).toBe(true);

    const allowSpy = vi.fn(() => deferred<Client>().promise);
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
    expect(internals.seats.has('A')).toBe(false);
    expect(internals.seatOrder).toEqual(['B']);
    expect(internals.state.seats.has(seatKeyA)).toBe(false);
    expect(internals.state.seats.size).toBe(1);
    expect(internals.state.players.has(String(playerAId))).toBe(false);
    expect(world.players.has(playerAId)).toBe(false);
    expect(internals.state.connectedPlayers).toBe(1);
    // Match-end cleanup removes every ground drop from the world.
    expect(world.drops.size).toBe(0);

    // One rune dropped by the death pipeline, the other returned on elimination.
    const { dropped, remaining } = splitEquippedRunesFrom(
      capturedDrops,
      'long-dash',
      'ricochet',
    );
    expect(world.runePool.locationOf(dropped).kind).toBe('ground');
    expect(world.runePool.locationOf(remaining)).toEqual({ kind: 'available' });

    // One remaining player triggered the connection-end evaluation.
    expect(world.matchEnded).toBe(true);
    expect(internals.roomPhase).toBe('ended');
  });

  it('transport drop reserves the seat and only expires on its reconnect window', async () => {
    const room = await createRoom();
    const internals = internalsOf(room);
    const clientA = fakeClient('A');
    const clientB = fakeClient('B');
    joinSeated(room, clientA, 'Ada');
    joinSeated(room, clientB, 'Bo');
    internals.startMatch();
    internals.handleRevive('A');

    const seatA = internals.seats.get('A');
    const world = internals.world;
    if (seatA === undefined || world === null || seatA.playerId === null) {
      throw new Error('expected live player A');
    }
    const seatKeyA = seatA.seatKey;
    const playerAId = seatA.playerId;
    expect(world.grantRune(playerAId, 'long-dash')).toBe(true);
    expect(world.grantRune(playerAId, 'ricochet')).toBe(true);

    const reservation = deferred<Client>();
    const allowSpy = vi.fn(() => reservation.promise);
    internals.allowReconnection = allowSpy;

    room.onDrop(asClient(clientA));

    expect(allowSpy).toHaveBeenCalledTimes(1);
    expect(seatA.dropped).toBe(true);
    expect(internals.seats.has('A')).toBe(true);
    expect(internals.seatOrder).toEqual(['A', 'B']);
    // RULES §8.4: the lobby roster stays empty while the match is live.
    expect(internals.state.seats.size).toBe(0);
    expect(internals.state.connectedPlayers).toBe(2);
    const droppedPlayer = world.players.get(playerAId);
    expect(droppedPlayer).toBeDefined();
    expect(droppedPlayer?.alive).toBe(false);
    expect(droppedPlayer?.connected).toBe(false);

    // Death pipeline dropped one rune; the other stays equipped on the reserved seat.
    const { dropped, remaining } = splitEquippedRunes(
      world,
      'long-dash',
      'ricochet',
    );
    expect(world.runePool.locationOf(dropped).kind).toBe('ground');
    expect(world.runePool.locationOf(remaining)).toEqual({
      kind: 'equipped',
      playerId: playerAId,
    });
    expect(internals.state.players.has(String(playerAId))).toBe(true);

    // A leave while the seat is only reserved does not expire it.
    room.onLeave(asClient(clientA));
    expect(internals.seats.has('A')).toBe(true);
    expect(internals.seatOrder).toContain('A');
    expect(internals.state.seats.size).toBe(0);

    // Reconnect window expiry eliminates the seat and returns the remaining rune.
    reservation.reject(new Error('reconnect window expired'));
    await flushMicrotasks();
    expect(internals.seats.has('A')).toBe(false);
    expect(internals.seatOrder).toEqual(['B']);
    expect(internals.state.seats.has(seatKeyA)).toBe(false);
    expect(internals.state.seats.size).toBe(1);
    expect(internals.state.players.has(String(playerAId))).toBe(false);
    expect(world.players.has(playerAId)).toBe(false);
    expect(world.runePool.locationOf(remaining)).toEqual({ kind: 'available' });
    expect(world.runePool.locationOf(dropped).kind).toBe('ground');
  });

  it('reconnect within the window restores the reserved seat and player connection', async () => {
    const room = await createRoom();
    const internals = internalsOf(room);
    const clientA = fakeClient('A');
    const clientB = fakeClient('B');
    joinSeated(room, clientA, 'Ada');
    joinSeated(room, clientB, 'Bo');
    internals.startMatch();
    internals.handleRevive('A');

    const seatA = internals.seats.get('A');
    const world = internals.world;
    if (seatA === undefined || world === null || seatA.playerId === null) {
      throw new Error('expected live player A');
    }
    const playerAId = seatA.playerId;
    const reservation = deferred<Client>();
    internals.allowReconnection = vi.fn(() => reservation.promise);

    room.onDrop(asClient(clientA));
    expect(seatA.dropped).toBe(true);
    expect(world.players.get(playerAId)?.connected).toBe(false);

    room.onReconnect(asClient(clientA));

    expect(seatA.dropped).toBe(false);
    expect(clientA.view).toBe(seatA.view);
    expect(clientA.view).toBeInstanceOf(StateView);
    expect(world.players.get(playerAId)?.connected).toBe(true);
    expect(internals.seats.has('A')).toBe(true);
    expect(clientA.send).toHaveBeenCalledWith(
      SERVER_MESSAGES.WELCOME,
      expect.objectContaining({ seated: true }),
    );
  });

  it('leave in lobby or after the match ended simply frees the seat', async () => {
    const waitingRoom = await createRoom();
    const waiting = internalsOf(waitingRoom);
    const allowSpy = vi.fn();
    waiting.allowReconnection = allowSpy;
    const lobbyClient = fakeClient('lobby-1');
    joinSeated(waitingRoom, lobbyClient, 'Lobby');
    expect(waiting.state.seats.size).toBe(1);

    waitingRoom.onLeave(asClient(lobbyClient));

    expect(allowSpy).not.toHaveBeenCalled();
    expect(waiting.seats.has('lobby-1')).toBe(false);
    expect(waiting.seatOrder).toEqual([]);
    expect(waiting.state.seats.size).toBe(0);
    expect(waiting.state.connectedPlayers).toBe(0);
    expect(waiting.world).toBeNull();

    const endedRoom = await createRoom();
    const ended = internalsOf(endedRoom);
    ended.roomPhase = 'ended';
    const endedClient = fakeClient('ended-1');
    joinSeated(endedRoom, endedClient, 'Ended');
    const endedKey = lobbySeatKey(ended, 'ended-1');
    expect(ended.state.seats.has(endedKey)).toBe(true);
    expect(ended.state.seats.get(endedKey)?.username).toBe('Ended');

    endedRoom.onLeave(asClient(endedClient));

    expect(ended.seats.has('ended-1')).toBe(false);
    expect(ended.seatOrder).toEqual([]);
    expect(ended.state.seats.has(endedKey)).toBe(false);
    expect(ended.state.seats.size).toBe(0);
    expect(ended.world).toBeNull();
  });
});
