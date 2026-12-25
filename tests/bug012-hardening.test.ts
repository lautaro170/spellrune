import { afterEach, describe, expect, it, vi } from 'vitest';
import { Decoder, Encoder, StateView } from '@colyseus/schema';
import type { Client } from 'colyseus';
import { ArenaRoom } from '../packages/server/src/room/ArenaRoom.js';
import { ArenaState, type AllySchema, type MobProjectileSchema, type PlayerSchema } from '../packages/server/src/room/ArenaState.js';
import type { World } from '../packages/server/src/sim/World.js';
import type {
  CastSnapshot,
  CinderBlastSim,
  CinderFieldSim,
  FuseSim,
  GroundDropSim,
  HookSim,
  MobProjectileSim,
  MobSim,
  ProjectileSim,
  PuddleSim,
  RunicWallSim,
  ScheduledGhostCast,
  StompPulseSim,
} from '../packages/server/src/sim/entities.js';

/**
 * BUG-012 hardening regressions.
 *
 * (a) Every transient entity type must leave both the server state and the
 *     decoded client state when a match ends.
 * (b) A reset->startMatch transition that happens before any patch is flushed
 *     must not leave stale entities or old player schemas in the client view.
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
  playerSchemas: Map<number, PlayerSchema>;
  allySchemas: Map<number, AllySchema>;
  mobProjectileSchemas: Map<number, MobProjectileSchema>;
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

interface ClientSetup {
  sessionId: string;
  username: string;
  client: FakeClient;
  wire: WireClient;
  playerId: number;
}

interface Setup {
  room: ArenaRoom;
  internals: RoomInternals;
  encoder: Encoder;
  clients: ClientSetup[];
  world: World;
}

function clientOf(setup: Setup, sessionId: string): ClientSetup {
  const found = setup.clients.find((entry) => entry.sessionId === sessionId);
  if (found === undefined) throw new Error(`expected client ${sessionId}`);
  return found;
}

/**
 * Joins the given sessions, starts the match and revives everyone. Extra
 * players are placed next to player A so every injected entity is AOI-visible
 * to every viewer.
 */
async function setupLiveMatch(
  seats: ReadonlyArray<{ sessionId: string; username: string }> = [
    { sessionId: 'A', username: 'Ada' },
    { sessionId: 'B', username: 'Bo' },
  ],
): Promise<Setup> {
  const room = new ArenaRoom();
  await room.onCreate({ mode: 'ffa' });
  rooms.push(room);
  const internals = room as unknown as RoomInternals;
  const encoder = new Encoder(internals.state);
  const clients: ClientSetup[] = [];
  for (const seat of seats) {
    const client = fakeClient(seat.sessionId);
    internals.clients.push(client);
    room.onJoin(client as unknown as Client, { username: seat.username });
    clients.push({
      sessionId: seat.sessionId,
      username: seat.username,
      client,
      wire: new WireClient(encoder, client),
      playerId: -1,
    });
  }
  internals.startMatch();
  const world = internals.world;
  if (world === null) throw new Error('expected world');
  const first = clients[0];
  if (first === undefined) throw new Error('expected at least one seat');
  const anchor = internals.seats.get(first.sessionId);
  if (anchor === undefined || anchor.playerId === null) throw new Error('expected seat A');
  const anchorPlayer = world.players.get(anchor.playerId);
  if (anchorPlayer === undefined) throw new Error('expected player A');

  for (const [index, entry] of clients.entries()) {
    internals.handleRevive(entry.sessionId);
    const seat = internals.seats.get(entry.sessionId);
    if (seat === undefined || seat.playerId === null) {
      throw new Error(`expected seat ${entry.sessionId}`);
    }
    const player = world.players.get(seat.playerId);
    if (player === undefined) throw new Error('expected player sim');
    expect(player.alive).toBe(true);
    player.x = anchorPlayer.x + index * 5;
    player.y = anchorPlayer.y;
    entry.playerId = player.id;
  }

  return { room, internals, encoder, clients, world };
}

/** Minimal sim objects (only the fields syncState/AOI read are populated). */
function injectTransients(world: World, ownerId: number): void {
  const player = world.players.get(ownerId);
  if (player === undefined) throw new Error('expected owner player');
  const x = player.x;
  const y = player.y;
  const snapshot = { spellId: 'arcane-bolt' } as unknown as CastSnapshot;

  world.projectiles.set(900, {
    id: 900,
    ownerId,
    snapshot,
    x: x + 4,
    y,
    vx: 0,
    vy: 0,
    damage: 10,
    radius: 12,
    distanceTraveled: 0,
  } as unknown as ProjectileSim);
  world.mobs.set(910, {
    id: 910,
    kind: 'wisp',
    x: x + 4,
    y: y + 4,
    hp: 10,
    maxHp: 10,
    radius: 14,
    alive: true,
    state: 'idle',
  } as unknown as MobSim);
  world.runicWalls.set(920, {
    id: 920,
    ownerId,
    center: { x: x + 4, y: y - 6 },
    rotation: 0,
    thickness: 24,
    expiresAt: world.now + 5,
  } as unknown as RunicWallSim);
  world.drops.set(930, {
    id: 930,
    kind: 'rune',
    runeId: 'ricochet',
    stoneId: null,
    x: x + 4,
    y: y + 6,
    radius: 12,
    expiresAt: world.now + 30,
    droppedBy: null,
  } satisfies GroundDropSim);
  world.puddles.set(940, {
    id: 940,
    ownerId,
    x: x + 4,
    y,
    radius: 45,
    ticksDone: 0,
    maxTicks: 4,
  } as unknown as PuddleSim);
  world.cinderFields.set(950, {
    id: 950,
    ownerId,
    x: x + 4,
    y,
    radius: 40,
    ticksDone: 0,
    maxTicks: 4,
    expiresAt: world.now + 2,
  } as unknown as CinderFieldSim);
  world.cinderBlasts.set(960, {
    id: 960,
    x: x + 4,
    y,
    radius: 30,
    startedAt: world.now,
    expiresAt: world.now + 0.4,
  } satisfies CinderBlastSim);
  world.stompPulses.set(970, {
    id: 970,
    x: x + 4,
    y,
    radius: 30,
    startedAt: world.now,
    expiresAt: world.now + 0.4,
  } satisfies StompPulseSim);
  world.fuses.set(980, {
    id: 980,
    ownerId,
    targetId: ownerId,
    detonateAt: world.now + 2,
  } as unknown as FuseSim);
  world.hooks.set(990, {
    id: 990,
    ownerId,
    x: x + 4,
    y,
  } as unknown as HookSim);
  world.mobProjectiles.set(995, {
    id: 995,
    ownerMobId: 910,
    x: x + 4,
    y,
    radius: 8,
  } as unknown as MobProjectileSim);
  world.ghostCasts.push({} as unknown as ScheduledGhostCast);
}

const TRANSIENT_MAPS = [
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
] as const;

function decodedSizes(state: ArenaState): Record<(typeof TRANSIENT_MAPS)[number], number> {
  return {
    projectiles: state.projectiles.size,
    mobs: state.mobs.size,
    walls: state.walls.size,
    drops: state.drops.size,
    puddles: state.puddles.size,
    cinderFields: state.cinderFields.size,
    cinderBlasts: state.cinderBlasts.size,
    stompPulses: state.stompPulses.size,
    fuses: state.fuses.size,
    hooks: state.hooks.size,
    mobProjectiles: state.mobProjectiles.size,
  };
}

describe('BUG-012 hardening', () => {
  it('clears every transient entity type from server and decoded client state at match end', async () => {
    const setup = await setupLiveMatch();
    const { internals, world } = setup;
    const a = clientOf(setup, 'A');
    const b = clientOf(setup, 'B');

    injectTransients(world, a.playerId);
    internals.syncState();
    a.wire.full();
    b.wire.full();

    for (const map of TRANSIENT_MAPS) {
      expect(a.wire.state[map].size, `A.${map}`).toBeGreaterThan(0);
      expect(b.wire.state[map].size, `B.${map}`).toBeGreaterThan(0);
    }
    expect(world.ghostCasts.length).toBe(1);

    // PvE archon warning state and its ping must not survive match end; an
    // unsealed sanctum must stay unsealed through the result hold.
    world.pve.archonWarned = true;
    world.pings.push({ type: 'archon-warning', x: 0, y: 0, at: world.now });
    world.unsealedSanctums.add(0);
    internals.syncState();
    a.wire.patch();
    b.wire.patch();
    expect(a.wire.state.archonWarning).toBe(true);

    world.endMatch(null, 'no-players');
    internals.finishMatch();
    internals.syncState();
    a.wire.patch();
    b.wire.patch();

    const empty: Record<(typeof TRANSIENT_MAPS)[number], number> = {
      projectiles: 0,
      mobs: 0,
      walls: 0,
      drops: 0,
      puddles: 0,
      cinderFields: 0,
      cinderBlasts: 0,
      stompPulses: 0,
      fuses: 0,
      hooks: 0,
      mobProjectiles: 0,
    };
    expect(decodedSizes(a.wire.state)).toEqual(empty);
    expect(decodedSizes(b.wire.state)).toEqual(empty);
    expect(decodedSizes(internals.state)).toEqual(empty);
    expect(world.ghostCasts.length).toBe(0);
    expect(internals.state.archonWarning).toBe(false);
    expect(a.wire.state.archonWarning).toBe(false);
    expect(world.pve.archonWarned).toBe(false);
    expect(world.pings.length).toBe(0);
    expect(world.unsealedSanctums.has(0)).toBe(true);
  });

  it('handles resetToLobby -> startMatch within one patch interval without stale entities or players', async () => {
    const setup = await setupLiveMatch([{ sessionId: 'A', username: 'Ada' }]);
    const { internals, world } = setup;
    const a = clientOf(setup, 'A');
    const seatA = internals.seats.get('A');
    if (seatA === undefined) throw new Error('expected seat A');
    const viewA = seatA.view;
    const oldSchemaA = internals.playerSchemas.get(seatA.playerId ?? -1);
    if (oldSchemaA === undefined) throw new Error('expected old player schema');

    injectTransients(world, a.playerId);
    internals.syncState();
    expect(oldSchemaA.spawned).toBe(true);
    a.wire.full();
    expect(a.wire.state.projectiles.size).toBeGreaterThan(0);
    expect(a.wire.state.players.get(String(a.playerId))?.spawned).toBe(true);

    // Same-interval race: no patch is flushed between finish, reset and start.
    world.endMatch(null, 'no-players');
    internals.finishMatch();
    internals.resetToLobby();
    expect(internals.playerSchemas.size).toBe(0);
    expect(internals.allySchemas.size).toBe(0);
    expect(internals.mobProjectileSchemas.size).toBe(0);
    internals.syncState();
    internals.startMatch();
    internals.syncState();

    a.wire.patch();

    // The connected seat keeps its StateView; only the new match schema remains.
    expect(seatA.view).toBe(viewA);
    expect(a.client.view).toBe(seatA.view);
    const newWorld = internals.world;
    if (newWorld === null) throw new Error('expected new world');
    const newSchemaA = internals.playerSchemas.get(seatA.playerId ?? -1);
    if (newSchemaA === undefined) throw new Error('expected new player schema');
    expect(newSchemaA).not.toBe(oldSchemaA);
    expect(newSchemaA.spawned).toBe(false);
    expect(seatA.view.has(oldSchemaA)).toBe(false);
    expect(seatA.view.has(newSchemaA)).toBe(true);

    // No stale transient entities and exactly the new match's single player.
    expect(a.wire.state.projectiles.size).toBe(0);
    expect(a.wire.state.drops.size).toBe(0);
    expect(a.wire.state.walls.size).toBe(0);
    const expectedKey = String(seatA.playerId);
    expect([...a.wire.state.players.keys()]).toEqual([expectedKey]);
    expect(a.wire.state.players.size).toBe(newWorld.players.size);
    const decodedPlayer = a.wire.state.players.get(expectedKey);
    expect(decodedPlayer?.sessionId).toBe('A');
    expect(decodedPlayer?.username).toBe('Ada');
    expect(decodedPlayer?.spawned).toBe(false);
    expect(newWorld.players.size).toBe(1);
  });
});
