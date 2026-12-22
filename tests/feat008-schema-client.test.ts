import { describe, expect, it } from 'vitest';
import {
  BASE_AOI_RADIUS,
  BASE_STATS,
  INPUT_PRESSED,
  SIM_DT_SEC,
  STARTER_MAP,
  type InputFrame,
  type MapData,
} from '@spellrune/shared';
import { Encoder, StateView } from '@colyseus/schema';
import {
  CinderBlastSchema,
  CinderFieldSchema,
  ArenaState,
  type CinderBlastSchema as CinderBlastSchemaType,
  type CinderFieldSchema as CinderFieldSchemaType,
} from '../packages/server/src/room/ArenaState.js';
import { ArenaRoom } from '../packages/server/src/room/ArenaRoom.js';
import { World } from '../packages/server/src/sim/World.js';
import {
  extractSnapshot,
  InterpolationBuffer,
  type ClientCinderBlastState,
  type ClientCinderFieldState,
  type ClientState,
} from '../packages/client/src/net/state.js';
import {
  BLAST_START_SCALE,
  blastVisual,
  fieldVisual,
} from '../packages/client/src/render/cinderVisuals.js';

const OPEN_MAP: MapData = {
  ...STARTER_MAP,
  colliders: [],
  camps: [],
  sanctums: [],
};

function input(seq: number, overrides: Partial<InputFrame> = {}): InputFrame {
  return {
    seq,
    heldMask: 0,
    pressedMask: 0,
    moveX: 0,
    moveY: 0,
    aimX: 0,
    aimY: 0,
    swapSlot: null,
    ...overrides,
  };
}

function stepMany(world: World, ticks: number): void {
  for (let index = 0; index < ticks; index += 1) {
    world.step(SIM_DT_SEC);
  }
}

function emptyClientState(): ClientState {
  return {
    tick: 1,
    simulationTime: 0,
    phase: 'playing',
    connectedPlayers: 0,
    countdownSecondsLeft: 0,
    winnerId: -1,
    endReason: '',
    ascensionHolderId: -1,
    ascensionEndsAt: 0,
    archonWarning: false,
    players: new Map(),
    projectiles: new Map(),
    mobs: new Map(),
    walls: new Map(),
    drops: new Map(),
    puddles: new Map(),
    cinderFields: new Map(),
    cinderBlasts: new Map(),
    fuses: new Map(),
    hooks: new Map(),
    mobProjectiles: new Map(),
    stones: new Map(),
  };
}

interface SeatInternals {
  playerId: number | null;
  view: StateView;
  dropped: boolean;
  lmbSpellId: string;
  rmbSpellId: string;
  username: string;
}

interface RoomInternals {
  state: ArenaState;
  world: World | null;
  seats: Map<string, SeatInternals>;
  spectators: Map<string, StateView>;
  syncState(): void;
}

function seatFor(playerId: number): SeatInternals {
  return {
    playerId,
    view: new StateView(),
    dropped: false,
    lmbSpellId: 'arcane-bolt',
    rmbSpellId: 'runic-wall',
    username: '',
  };
}

describe('FEAT-008 client extras projection', () => {
  it('extractSnapshot maps cinderFields and cinderBlasts into RenderExtras', () => {
    const field: ClientCinderFieldState = {
      ownerId: 1,
      x: 560,
      y: -20,
      radius: 120,
      ticksDone: 0,
      maxTicks: 2,
      expiresAt: 2.5,
    };
    const blast: ClientCinderBlastState = {
      x: 560,
      y: -20,
      radius: 120,
      startedAt: 1.5,
      expiresAt: 1.9,
    };
    const state: ClientState = {
      ...emptyClientState(),
      simulationTime: 1.6,
      cinderFields: new Map([['7', field]]),
      cinderBlasts: new Map([['9', blast]]),
    };

    const snapshot = extractSnapshot(state);
    expect(snapshot.extras?.cinderFields).toEqual([
      { x: 560, y: -20, radius: 120, expiresAt: 2.5 },
    ]);
    expect(snapshot.extras?.cinderBlasts).toEqual([
      {
        x: 560,
        y: -20,
        radius: 120,
        startedAt: 1.5,
        expiresAt: 1.9,
      },
    ]);
  });

  it('projects no cinder extras when state maps are empty and keeps latest snapshot extras', () => {
    const empty = extractSnapshot(emptyClientState());
    expect(empty.extras?.cinderFields).toEqual([]);
    expect(empty.extras?.cinderBlasts).toEqual([]);

    const buffer = new InterpolationBuffer();
    const first = extractSnapshot({
      ...emptyClientState(),
      simulationTime: 1.0,
      cinderFields: new Map([
        [
          '1',
          {
            ownerId: 1,
            x: 100,
            y: 0,
            radius: 120,
            ticksDone: 1,
            maxTicks: 2,
            expiresAt: 1.5,
          },
        ],
      ]),
    });
    const second = extractSnapshot({
      ...emptyClientState(),
      simulationTime: 1.1,
      cinderBlasts: new Map([
        [
          '2',
          { x: 100, y: 0, radius: 120, startedAt: 1.1, expiresAt: 1.5 },
        ],
      ]),
    });
    buffer.push(first);
    buffer.push(second);
    const sampled = buffer.sample(null);
    // Extras come from the newest authoritative snapshot (fields already gone).
    expect(sampled.extras.cinderFields).toEqual([]);
    expect(sampled.extras.cinderBlasts).toEqual([
      { x: 100, y: 0, radius: 120, startedAt: 1.1, expiresAt: 1.5 },
    ]);
  });
});

describe('FEAT-008 cinderVisuals animation bounds', () => {
  it('field stays visible before expiry, hides at/after expiry, and fades monotonically', () => {
    const expiresAt = 3.0;
    let previousAlpha = Number.POSITIVE_INFINITY;
    let previousProgress = -1;
    for (let step = 0; step < 20; step += 1) {
      const now = 2.0 + step * 0.05;
      const visual = fieldVisual(expiresAt, now);
      expect(visual.visible).toBe(true);
      expect(visual.progress).toBeGreaterThanOrEqual(previousProgress);
      expect(visual.progress).toBeLessThan(1);
      expect(visual.alpha).toBeGreaterThan(0);
      expect(visual.alpha).toBeLessThanOrEqual(previousAlpha);
      previousAlpha = visual.alpha;
      previousProgress = visual.progress;
    }
    expect(fieldVisual(expiresAt, expiresAt).visible).toBe(false);
    expect(fieldVisual(expiresAt, expiresAt + 0.2).visible).toBe(false);
    expect(fieldVisual(expiresAt, expiresAt).alpha).toBe(0);
  });

  it('blast stays visible in [startedAt, expiresAt), expands monotonically to 1, and fades out', () => {
    const startedAt = 2.0;
    const expiresAt = startedAt + 0.4;
    let previousScale = -1;
    let previousAlpha = Number.POSITIVE_INFINITY;
    let previousFlash = Number.POSITIVE_INFINITY;
    for (let step = 0; step < 40; step += 1) {
      const now = startedAt + (step * (expiresAt - startedAt)) / 40;
      const visual = blastVisual(startedAt, expiresAt, now);
      expect(visual.visible).toBe(true);
      expect(visual.scale).toBeGreaterThanOrEqual(previousScale);
      expect(visual.scale).toBeGreaterThanOrEqual(BLAST_START_SCALE);
      expect(visual.scale).toBeLessThanOrEqual(1);
      expect(visual.alpha).toBeGreaterThanOrEqual(0);
      expect(visual.alpha).toBeLessThanOrEqual(previousAlpha);
      expect(visual.flashAlpha).toBeGreaterThanOrEqual(0);
      expect(visual.flashAlpha).toBeLessThanOrEqual(previousFlash);
      expect(visual.flashAlpha).toBeLessThanOrEqual(visual.alpha + 1e-9);
      previousScale = visual.scale;
      previousAlpha = visual.alpha;
      previousFlash = visual.flashAlpha;
    }
    const atStart = blastVisual(startedAt, expiresAt, startedAt);
    expect(atStart.scale).toBeCloseTo(BLAST_START_SCALE, 9);
    expect(blastVisual(startedAt, expiresAt, expiresAt).visible).toBe(false);
    expect(blastVisual(startedAt, expiresAt, expiresAt + 0.5).visible).toBe(
      false,
    );
  });
});

describe('FEAT-008 ArenaState schema + AOI projection', () => {
  it('accepts CinderFieldSchema and CinderBlastSchema fields', () => {
    const field = new CinderFieldSchema();
    field.ownerId = 3;
    field.x = 560;
    field.y = 10;
    field.radius = 120;
    field.ticksDone = 1;
    field.maxTicks = 2;
    field.expiresAt = 2.1667;
    expect(field.ownerId).toBe(3);
    expect(field.x).toBeCloseTo(560, 9);
    expect(field.y).toBeCloseTo(10, 9);
    expect(field.radius).toBe(120);
    expect(field.ticksDone).toBe(1);
    expect(field.maxTicks).toBe(2);
    expect(field.expiresAt).toBeCloseTo(2.1667, 9);

    const blast = new CinderBlastSchema();
    blast.x = 560;
    blast.y = 10;
    blast.radius = 120;
    blast.startedAt = 1.1667;
    blast.expiresAt = 1.5667;
    expect(blast.x).toBeCloseTo(560, 9);
    expect(blast.radius).toBe(120);
    expect(blast.startedAt).toBeCloseTo(1.1667, 9);
    expect(blast.expiresAt).toBeCloseTo(1.5667, 9);

    const state = new ArenaState();
    expect(state.cinderFields.size).toBe(0);
    expect(state.cinderBlasts.size).toBe(0);
  });

  it('projects cinder fields/blasts with AOI for seats, always for spectators, and cleans up on expiry', () => {
    const room = new ArenaRoom();
    const internals = room as unknown as RoomInternals;
    internals.state = new ArenaState();
    // Bind StateView visibility bits to the state root as Colyseus does.
    expect(new Encoder(internals.state)).toBeDefined();

    const world = new World({ seed: 1, mapData: OPEN_MAP });
    internals.world = world;

    const near = world.addPlayer('near', { x: 0, y: 0 });
    const far = world.addPlayer('far', { x: -1100, y: 0 });
    expect(far.x).toBeCloseTo(-1100, 3);

    const nearSeat = seatFor(near.id);
    const farSeat = seatFor(far.id);
    const spectatorView = new StateView();
    internals.seats.set('near', nearSeat);
    internals.seats.set('far', farSeat);
    internals.spectators.set('spec', spectatorView);

    const detonationX = 560;
    const visionRadius =
      BASE_AOI_RADIUS * near.stats.visionMultiplier + BASE_STATS.radius * 0.5;
    const farDistance = Math.hypot(detonationX - far.x, 0 - far.y);
    expect(visionRadius + 120 + 40).toBeGreaterThanOrEqual(detonationX);
    expect(farDistance).toBeGreaterThan(visionRadius + 120 + 40);

    world.setLmbSpell(near.id, 'cinder-bomb');
    world.enqueueInput(
      near.id,
      input(0, { pressedMask: INPUT_PRESSED.LMB, aimX: 1000, aimY: 0 }),
    );
    world.step();
    for (
      let guard = 0;
      guard < 90 && world.cinderFields.size === 0;
      guard += 1
    ) {
      world.step(SIM_DT_SEC);
    }
    expect(world.cinderFields.size).toBe(1);
    expect(world.cinderBlasts.size).toBe(1);
    const detonationTick = world.tick;

    internals.syncState();
    const fieldSim = [...world.cinderFields.values()][0];
    const blastSim = [...world.cinderBlasts.values()][0];
    expect(fieldSim).toBeDefined();
    expect(blastSim).toBeDefined();
    if (fieldSim === undefined || blastSim === undefined) return;

    const fieldSchema: CinderFieldSchemaType | undefined =
      internals.state.cinderFields.get(String(fieldSim.id));
    const blastSchema: CinderBlastSchemaType | undefined =
      internals.state.cinderBlasts.get(String(blastSim.id));
    expect(fieldSchema).toBeDefined();
    expect(blastSchema).toBeDefined();
    if (fieldSchema === undefined || blastSchema === undefined) return;

    expect(fieldSchema.x).toBeCloseTo(560, 3);
    expect(fieldSchema.radius).toBe(120);
    expect(fieldSchema.maxTicks).toBe(2);
    expect(fieldSchema.expiresAt).toBeCloseTo(
      detonationTick * SIM_DT_SEC + 1.0,
      6,
    );
    expect(blastSchema.x).toBeCloseTo(560, 3);
    expect(blastSchema.radius).toBe(120);
    expect(blastSchema.startedAt).toBeCloseTo(detonationTick * SIM_DT_SEC, 6);
    expect(blastSchema.expiresAt).toBeCloseTo(
      detonationTick * SIM_DT_SEC + 0.4,
      6,
    );

    expect(nearSeat.view.has(fieldSchema)).toBe(true);
    expect(nearSeat.view.has(blastSchema)).toBe(true);
    expect(farSeat.view.has(fieldSchema)).toBe(false);
    expect(farSeat.view.has(blastSchema)).toBe(false);
    expect(spectatorView.has(fieldSchema)).toBe(true);
    expect(spectatorView.has(blastSchema)).toBe(true);

    // Blast lifetime is 0.4 s (12 ticks); step past it but before the 1.0 s
    // field expiry.
    stepMany(world, 12);
    expect(world.cinderBlasts.size).toBe(0);
    expect(world.cinderFields.size).toBe(1);
    internals.syncState();
    expect(internals.state.cinderBlasts.size).toBe(0);
    expect(internals.state.cinderBlasts.get(String(blastSim.id))).toBeUndefined();
    expect(nearSeat.view.has(blastSchema)).toBe(false);
    expect(spectatorView.has(blastSchema)).toBe(false);
    expect(internals.state.cinderFields.size).toBe(1);
    expect(nearSeat.view.has(fieldSchema)).toBe(true);
    expect(spectatorView.has(fieldSchema)).toBe(true);
    expect(farSeat.view.has(fieldSchema)).toBe(false);

    // Step past both field ticks (+0.5 s and +1.0 s); field is removed.
    stepMany(world, 19);
    expect(world.cinderFields.size).toBe(0);
    internals.syncState();
    expect(internals.state.cinderFields.size).toBe(0);
    expect(
      internals.state.cinderFields.get(String(fieldSim.id)),
    ).toBeUndefined();
    expect(nearSeat.view.has(fieldSchema)).toBe(false);
    expect(spectatorView.has(fieldSchema)).toBe(false);
  });
});

describe('FEAT-008 silent destroy never detonates', () => {
  it('Spell Eater destroying a Cinder Bomb spawns no field or blast and deals no explosion damage', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const eater = world.addPlayer('eater', { x: 0, y: 0 });
    const cinder = world.addPlayer('cinder', { x: 400, y: 0 });
    world.setLmbSpell(cinder.id, 'cinder-bomb');
    world.grantRune(eater.id, 'spell-eater');

    world.enqueueInput(
      eater.id,
      input(0, { pressedMask: INPUT_PRESSED.LMB, aimX: 1000, aimY: 0 }),
    );
    world.enqueueInput(
      cinder.id,
      input(0, { pressedMask: INPUT_PRESSED.LMB, aimX: -1000, aimY: 0 }),
    );
    world.step();
    for (
      let guard = 0;
      guard < 60 &&
      (world.projectiles.size > 0 ||
        world.cinderFields.size > 0 ||
        world.cinderBlasts.size > 0);
      guard += 1
    ) {
      world.step(SIM_DT_SEC);
    }
    stepMany(world, 20);

    expect(world.cinderFields.size).toBe(0);
    expect(world.cinderBlasts.size).toBe(0);
    expect(eater.hp).toBe(100);
    expect(cinder.hp).toBe(82); // DirectHit only, no lingering field ticks.
  });
});
