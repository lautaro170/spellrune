import { afterEach, describe, expect, it, vi } from 'vitest';
import { Decoder, Encoder, StateView } from '@colyseus/schema';
import type { Client } from 'colyseus';
import { ArenaRoom } from '../packages/server/src/room/ArenaRoom.js';
import { ArenaState } from '../packages/server/src/room/ArenaState.js';
import type { World } from '../packages/server/src/sim/World.js';
import type {
  CastSnapshot,
  GroundDropSim,
  ProjectileSim,
  RunicWallSim,
} from '../packages/server/src/sim/entities.js';

/**
 * BUG-012 independent reproduction.
 *
 * Transient world objects (projectiles, ground drops, runic walls) that are
 * present when a round ends or when the room resets to lobby must not remain
 * in the state decoded by a connected client (nor leak into the next match).
 */

const ROOM_STATE = 14;
const ROOM_STATE_PATCH = 15;

interface FakeClient {
  sessionId: string;
  view: StateView;
  send: ReturnType<typeof vi.fn>;
  leave: ReturnType<typeof vi.fn>;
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
  world: World | null;
  seats: Map<string, SeatInternals>;
  seatOrder: string[];
  clients: FakeClient[];
  handleRevive(sessionId: string): void;
  startMatch(): void;
  resetToLobby(): void;
  syncState(): void;
  finishMatch(): void;
}
interface DisposableRoom {
  _simulationInterval?: ReturnType<typeof setInterval>;
  clock?: { stop?: () => void };
}

const rooms: ArenaRoom[] = [];
afterEach(() => {
  for (const room of rooms.splice(0)) {
    const raw = room as unknown as DisposableRoom;
    if (raw._simulationInterval !== undefined) clearInterval(raw._simulationInterval);
    raw.clock?.stop?.();
    room.onDispose();
  }
});

function fakeClient(sessionId: string): FakeClient {
  return { sessionId, view: new StateView(), send: vi.fn(), leave: vi.fn() };
}

class WireClient {
  readonly state = new ArenaState();
  readonly decoder = new Decoder(this.state);
  constructor(private readonly encoder: Encoder, private readonly client: FakeClient) {}

  full(): void {
    this.encoder.sharedBuffer[0] = ROOM_STATE;
    const it = { offset: 1 };
    const shared = this.encoder.encodeAll(it).slice();
    this.encoder.sharedBuffer.set(shared);
    const frame = this.encoder.encodeAllView(this.client.view, shared.byteLength, {
      offset: shared.byteLength,
    });
    this.decoder.decodeResync(frame, { offset: 1 });
    this.encoder.discardChanges();
  }

  patch(): void {
    const it = { offset: 1 };
    this.encoder.sharedBuffer[0] = ROOM_STATE_PATCH;
    if (this.encoder.hasChanges) {
      this.encoder.encode(it);
      const sharedOffset = it.offset;
      const frame = this.encoder.encodeView(this.client.view, sharedOffset, it);
      this.decoder.decode(frame, { offset: 1 });
      this.encoder.discardChanges();
    } else {
      const frame = this.encoder.encodeView(this.client.view, 1, it);
      this.decoder.decode(frame, { offset: 1 });
    }
  }
}

interface Setup {
  room: ArenaRoom;
  internals: RoomInternals;
  encoder: Encoder;
  clientA: FakeClient;
  clientB: FakeClient;
  wireA: WireClient;
  wireB: WireClient;
  world: World;
  seatA: SeatInternals;
}

async function setupRoomWithEntities(): Promise<Setup> {
  const room = new ArenaRoom();
  await room.onCreate({ mode: 'ffa' });
  rooms.push(room);
  const internals = room as unknown as RoomInternals;
  const encoder = new Encoder(internals.state);
  const clientA = fakeClient('A');
  const clientB = fakeClient('B');
  internals.clients.push(clientA, clientB);
  room.onJoin(clientA as unknown as Client, { username: 'Ada' });
  room.onJoin(clientB as unknown as Client, { username: 'Bo' });
  internals.startMatch();
  internals.handleRevive('A');
  internals.handleRevive('B');

  const world = internals.world;
  if (world === null) throw new Error('expected world');
  const seatA = internals.seats.get('A');
  if (seatA === undefined || seatA.playerId === null) throw new Error('expected seat A');
  const player = world.players.get(seatA.playerId);
  if (player === undefined) throw new Error('expected player A');
  expect(player.alive).toBe(true);

  // Inject transient entities near player A (world.step is NOT called, so they stay).
  const snapshot = { spellId: 'arcane-bolt' } as unknown as CastSnapshot;
  const projectile: ProjectileSim = {
    id: 900,
    ownerId: player.id,
    snapshot,
    x: player.x + 10,
    y: player.y,
    vx: 0,
    vy: 0,
    damage: 10,
    radius: 12,
    distanceTraveled: 0,
    bouncesUsed: 0,
    bouncesLeft: 0,
    returning: false,
    trailDistance: 0,
    alive: true,
    version: 0,
  };
  world.projectiles.set(projectile.id, projectile);

  const drop: GroundDropSim = {
    id: 901,
    kind: 'rune',
    runeId: 'ricochet',
    stoneId: null,
    x: player.x,
    y: player.y + 10,
    radius: 12,
    expiresAt: world.now + 30,
    droppedBy: null,
  };
  world.drops.set(drop.id, drop);

  const wall = {
    id: 902,
    ownerId: player.id,
    center: { x: player.x, y: player.y - 10 },
    rotation: 0,
    thickness: 24,
    expiresAt: world.now + 5,
  } as unknown as RunicWallSim;
  world.runicWalls.set(wall.id, wall);

  internals.syncState();

  const wireA = new WireClient(encoder, clientA);
  const wireB = new WireClient(encoder, clientB);
  wireA.full();
  wireB.full();
  expect(wireA.state.projectiles.size).toBeGreaterThan(0);
  expect(wireA.state.drops.size).toBeGreaterThan(0);
  expect(wireA.state.walls.size).toBeGreaterThan(0);

  return { room, internals, encoder, clientA, clientB, wireA, wireB, world, seatA };
}

describe('BUG-012 transient entity cleanup on round end / reset', () => {
  it('removes tracked transient entities from decoded client state after the round ends', async () => {
    const { internals, wireA, wireB, world } = await setupRoomWithEntities();

    world.endMatch(null, 'no-players');
    internals.finishMatch();
    internals.syncState();
    wireA.patch();
    wireB.patch();

    // After a round has finished, transient objects must be gone.
    expect(wireA.state.projectiles.size).toBe(0);
    expect(wireA.state.drops.size).toBe(0);
    expect(wireA.state.walls.size).toBe(0);
  });

  it('leaves no stale transient entities after resetToLobby and the next startMatch', async () => {
    const { internals, wireA, wireB, world } = await setupRoomWithEntities();

    world.endMatch(null, 'no-players');
    internals.finishMatch();
    internals.syncState();
    wireA.patch();
    wireB.patch();

    internals.resetToLobby();
    internals.syncState();
    wireA.patch();
    wireB.patch();
    expect(wireA.state.projectiles.size).toBe(0);
    expect(wireA.state.drops.size).toBe(0);
    expect(wireA.state.walls.size).toBe(0);

    internals.startMatch();
    internals.syncState();
    wireA.patch();
    wireB.patch();
    expect(wireA.state.projectiles.size).toBe(0);
    expect(wireA.state.drops.size).toBe(0);
    expect(wireA.state.walls.size).toBe(0);
  });
});
