import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  BASE_AOI_RADIUS,
  BASE_STATS,
  COMBAT,
  INPUT_PRESSED,
  LMB_SPELLS,
  SIM_DT_SEC,
  STARTER_MAP,
  type InputFrame,
  type MapData,
} from '@spellrune/shared';
import { Encoder, StateView } from '@colyseus/schema';
import {
  ArenaState,
  StompPulseSchema,
  type StompPulseSchema as StompPulseSchemaType,
} from '../packages/server/src/room/ArenaState.js';
import { ArenaRoom } from '../packages/server/src/room/ArenaRoom.js';
import { World } from '../packages/server/src/sim/World.js';
import {
  InterpolationBuffer,
  extractSnapshot,
  type ClientStompPulseState,
  type ClientState,
} from '../packages/client/src/net/state.js';
import {
  STOMP_DUST_PUFF_COUNT,
  STOMP_PULSE_START_SCALE,
  STOMP_SHAKE_MAX_AMPLITUDE,
  STOMP_SHAKE_PROXIMITY_FACTOR,
  stompCameraShake,
  stompDustPuffs,
  stompPulseShakeAmplitude,
  stompPulseVisual,
  stompShakeOffset,
} from '../packages/client/src/render/stompVisuals.js';
import {
  FLAME_EMBER_COUNT,
  FLAME_MAX_ALPHA,
  FLAME_MAX_SCALE,
  FLAME_MAX_WOBBLE_RAD,
  FLAME_MIN_ALPHA,
  FLAME_MIN_SCALE,
  flameEmbers,
  flameFlicker,
  flamePlumeGeometry,
} from '../packages/client/src/render/flameVisuals.js';
import {
  projectileGeometry,
  projectileRotation,
} from '../packages/client/src/render/projectileShapes.js';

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

function castLmb(
  world: World,
  playerId: number,
  aimX: number,
  aimY: number,
  seq = 0,
): void {
  world.enqueueInput(
    playerId,
    input(seq, { pressedMask: INPUT_PRESSED.LMB, aimX, aimY }),
  );
  world.step();
}

function firstPulse(world: World) {
  const pulse = [...world.stompPulses.values()][0];
  expect(pulse).toBeDefined();
  return pulse;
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
  stompPulseSchemas: Map<number, StompPulseSchemaType>;
  syncState(): void;
  resetToLobby(): void;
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

function expectFiniteGeometry(
  points: readonly { readonly x: number; readonly y: number }[],
  polygon: readonly number[],
): void {
  expect(points.length).toBeGreaterThan(0);
  for (const point of points) {
    expect(Number.isFinite(point.x)).toBe(true);
    expect(Number.isFinite(point.y)).toBe(true);
  }
  expect(polygon).toHaveLength(points.length * 2);
  for (const value of polygon) {
    expect(Number.isFinite(value)).toBe(true);
  }
}

describe('FEAT-014 Star Dust tuning config', () => {
  it('has knockback 70 with every other stat unchanged and stompPulseVisualSec 0.35', () => {
    const starDust = LMB_SPELLS['star-dust'];
    expect(starDust.knockback).toBe(70);
    expect(starDust.radius).toBe(24);
    expect(starDust.damage).toBe(20);
    expect(starDust.baseCount).toBe(6);
    expect(starDust.formation).toBe('ring');
    expect(starDust.spreadRadians).toBe(Math.PI * 2);
    expect(starDust.speed).toBe(620);
    expect(starDust.maxRange).toBe(300);
    expect(starDust.cooldownSec).toBe(0.7);
    expect(starDust.staminaCost).toBe(18);
    expect(starDust.expiryAoeRadius).toBe(0);
    expect(starDust.expiryAoeDamage).toBe(0);
    expect(starDust.detonatesAtMaxRange).toBe(false);
    expect(COMBAT.stompPulseVisualSec).toBe(0.35);
  });
});

describe('FEAT-014 World Star Dust pulse behavior', () => {
  it('spawns one pulse at the caster centre with maxRange radius and 0.35 s lifetime', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const player = world.addPlayer('caster', { x: 50, y: -20 });
    world.setLmbSpell(player.id, 'star-dust');
    castLmb(world, player.id, 600, -20);

    expect(world.projectiles.size).toBe(6);
    expect(world.stompPulses.size).toBe(1);
    const pulse = firstPulse(world);
    expect(pulse).toBeDefined();
    if (pulse === undefined) return;
    expect(pulse.x).toBeCloseTo(50, 6);
    expect(pulse.y).toBeCloseTo(-20, 6);
    expect(pulse.radius).toBe(300);
    expect(pulse.startedAt).toBeCloseTo(world.now, 9);
    expect(pulse.expiresAt - pulse.startedAt).toBeCloseTo(0.35, 9);

    // 0.35 s = 10.5 ticks at 30 Hz: present through +10 ticks, expired at +11.
    stepMany(world, 10);
    expect(world.stompPulses.get(pulse.id)).toBeDefined();
    expect(world.stompPulses.size).toBe(1);
    stepMany(world, 1);
    expect(world.stompPulses.get(pulse.id)).toBeUndefined();
    expect(world.stompPulses.size).toBe(0);
  });

  it('propagates Sniper Lens and Mirror World maxRange while anchoring the pulse at the caster', () => {
    // Sniper's Lens alone -> 300 * 1.4 = 420.
    const lensWorld = new World({ seed: 1, mapData: OPEN_MAP });
    const lensPlayer = lensWorld.addPlayer('lens', { x: 10, y: 20 });
    lensWorld.grantRune(lensPlayer.id, 'snipers-lens');
    lensWorld.setLmbSpell(lensPlayer.id, 'star-dust');
    castLmb(lensWorld, lensPlayer.id, 700, 20);
    expect(lensWorld.stompPulses.size).toBe(1);
    const lensPulse = firstPulse(lensWorld);
    expect(lensPulse).toBeDefined();
    if (lensPulse === undefined) return;
    expect(lensPulse.x).toBeCloseTo(10, 6);
    expect(lensPulse.y).toBeCloseTo(20, 6);
    expect(lensPulse.radius).toBe(420);
    const lensProjectile = [...lensWorld.projectiles.values()][0];
    expect(lensProjectile?.snapshot.maxRange).toBe(420);

    // Mirror World alone -> base 300; projectiles spawn mirrored but pulse is
    // anchored at the caster.
    const mirrorWorld = new World({ seed: 1, mapData: OPEN_MAP });
    const mirrorPlayer = mirrorWorld.addPlayer('mirror', { x: 100, y: 50 });
    mirrorWorld.grantRune(mirrorPlayer.id, 'mirror-world');
    mirrorWorld.setLmbSpell(mirrorPlayer.id, 'star-dust');
    castLmb(mirrorWorld, mirrorPlayer.id, 140, 50);
    expect(mirrorWorld.stompPulses.size).toBe(1);
    const mirrorPulse = firstPulse(mirrorWorld);
    expect(mirrorPulse).toBeDefined();
    if (mirrorPulse === undefined) return;
    expect(mirrorPulse.x).toBeCloseTo(100, 6);
    expect(mirrorPulse.y).toBeCloseTo(50, 6);
    expect(mirrorPulse.radius).toBe(300);
    const mirrorProjectile = [...mirrorWorld.projectiles.values()][0];
    expect(mirrorProjectile?.snapshot.castOrigin.x).toBeCloseTo(100, 6);
    expect(mirrorProjectile?.snapshot.spatialOrigin.x).toBeCloseTo(140, 6);
    expect(mirrorProjectile?.snapshot.maxRange).toBe(300);

    // Mirror World + Sniper's Lens -> 420 at caster centre.
    const comboWorld = new World({ seed: 1, mapData: OPEN_MAP });
    const comboPlayer = comboWorld.addPlayer('combo', { x: 100, y: 50 });
    comboWorld.grantRune(comboPlayer.id, 'snipers-lens');
    comboWorld.grantRune(comboPlayer.id, 'mirror-world');
    comboWorld.setLmbSpell(comboPlayer.id, 'star-dust');
    castLmb(comboWorld, comboPlayer.id, 140, 50);
    expect(comboWorld.stompPulses.size).toBe(1);
    const comboPulse = firstPulse(comboWorld);
    expect(comboPulse).toBeDefined();
    if (comboPulse === undefined) return;
    expect(comboPulse.x).toBeCloseTo(100, 6);
    expect(comboPulse.y).toBeCloseTo(50, 6);
    expect(comboPulse.radius).toBe(420);
    const comboProjectile = [...comboWorld.projectiles.values()][0];
    expect(comboProjectile?.snapshot.maxRange).toBe(420);
    expect(comboProjectile?.snapshot.spatialOrigin.x).toBeCloseTo(140, 6);
  });

  it('spawns no pulse for other spells or failed Star Dust casts', () => {
    for (const spellId of ['arcane-bolt', 'cinder-bomb', 'flame-wave']) {
      const world = new World({ seed: 1, mapData: OPEN_MAP });
      const player = world.addPlayer('caster', { x: 0, y: 0 });
      world.setLmbSpell(player.id, spellId);
      castLmb(world, player.id, 500, 0);
      expect(world.projectiles.size).toBeGreaterThan(0);
      expect(world.stompPulses.size).toBe(0);
    }

    // Zero stamina.
    const zeroWorld = new World({ seed: 1, mapData: OPEN_MAP });
    const zero = zeroWorld.addPlayer('zero', { x: 0, y: 0 });
    zeroWorld.setLmbSpell(zero.id, 'star-dust');
    zero.stamina = 0;
    zero.lastStaminaSpendAt = zeroWorld.now;
    castLmb(zeroWorld, zero.id, 500, 0);
    expect(zeroWorld.projectiles.size).toBe(0);
    expect(zeroWorld.stompPulses.size).toBe(0);

    // Overloaded.
    const overloadWorld = new World({ seed: 1, mapData: OPEN_MAP });
    const overloaded = overloadWorld.addPlayer('overloaded', { x: 0, y: 0 });
    overloadWorld.setLmbSpell(overloaded.id, 'star-dust');
    // Overload clears at step start if stamina is already full.
    overloaded.stamina = 50;
    overloaded.overloaded = true;
    castLmb(overloadWorld, overloaded.id, 500, 0);
    expect(overloadWorld.projectiles.size).toBe(0);
    expect(overloadWorld.stompPulses.size).toBe(0);

    // Dead.
    const deadWorld = new World({ seed: 1, mapData: OPEN_MAP });
    const dead = deadWorld.addPlayer('dead', { x: 0, y: 0 });
    deadWorld.setLmbSpell(dead.id, 'star-dust');
    dead.alive = false;
    castLmb(deadWorld, dead.id, 500, 0);
    expect(deadWorld.projectiles.size).toBe(0);
    expect(deadWorld.stompPulses.size).toBe(0);

    // Cooldown: immediate second cast is rejected.
    const cooldownWorld = new World({ seed: 1, mapData: OPEN_MAP });
    const cooldown = cooldownWorld.addPlayer('cooldown', { x: 0, y: 0 });
    cooldownWorld.setLmbSpell(cooldown.id, 'star-dust');
    castLmb(cooldownWorld, cooldown.id, 500, 0);
    expect(cooldownWorld.stompPulses.size).toBe(1);
    expect(cooldownWorld.projectiles.size).toBe(6);
    castLmb(cooldownWorld, cooldown.id, 500, 0, 1);
    expect(cooldownWorld.stompPulses.size).toBe(1);
    expect(cooldownWorld.projectiles.size).toBe(6);
  });

  it('does not spawn an extra pulse when the Ghost Shot copy executes', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const player = world.addPlayer('caster', { x: 0, y: 0 });
    world.grantRune(player.id, 'ghost-shot');
    world.setLmbSpell(player.id, 'star-dust');

    castLmb(world, player.id, 500, 0);
    expect(world.stompPulses.size).toBe(1);
    expect(world.ghostCasts).toHaveLength(1);

    let guard = 0;
    while (world.ghostCasts.length > 0 && guard < 60) {
      world.step(SIM_DT_SEC);
      guard += 1;
    }
    expect(world.ghostCasts).toHaveLength(0);
    // Original pulse expired by now; the ghost copy must not have spawned one.
    expect(world.stompPulses.size).toBe(0);
    const ghostProjectiles = [...world.projectiles.values()].filter(
      (projectile) => projectile.snapshot.isGhost,
    );
    expect(ghostProjectiles).toHaveLength(6);
  });
});

describe('FEAT-014 StompPulse schema, AOI, spectator, and reset parity', () => {
  it('exposes StompPulseSchema fields on ArenaState', () => {
    const pulse = new StompPulseSchema();
    pulse.x = 50;
    pulse.y = -20;
    pulse.radius = 300;
    pulse.startedAt = 1.0;
    pulse.expiresAt = 1.35;
    expect(pulse.x).toBeCloseTo(50, 9);
    expect(pulse.y).toBeCloseTo(-20, 9);
    expect(pulse.radius).toBe(300);
    expect(pulse.startedAt).toBeCloseTo(1.0, 9);
    expect(pulse.expiresAt).toBeCloseTo(1.35, 9);

    const state = new ArenaState();
    expect(state.stompPulses.size).toBe(0);
  });

  it('syncs pulses to near seats and spectators only, then removes them on expiry', () => {
    const room = new ArenaRoom();
    const internals = room as unknown as RoomInternals;
    internals.state = new ArenaState();
    // Bind StateView visibility bits to the state root as Colyseus does.
    expect(new Encoder(internals.state)).toBeDefined();

    const world = new World({ seed: 1, mapData: OPEN_MAP });
    internals.world = world;

    const near = world.addPlayer('near', { x: 0, y: 0 });
    const far = world.addPlayer('far', { x: -1450, y: 0 });
    expect(far.x).toBeCloseTo(-1450, 3);

    const nearSeat = seatFor(near.id);
    const farSeat = seatFor(far.id);
    const spectatorView = new StateView();
    internals.seats.set('near', nearSeat);
    internals.seats.set('far', farSeat);
    internals.spectators.set('spec', spectatorView);

    const visionRadius =
      BASE_AOI_RADIUS * near.stats.visionMultiplier + BASE_STATS.radius * 0.5;
    expect(visionRadius + 300 + 40).toBeLessThan(1450);

    world.setLmbSpell(near.id, 'star-dust');
    castLmb(world, near.id, 1000, 0);
    expect(world.stompPulses.size).toBe(1);
    const pulseSim = firstPulse(world);
    if (pulseSim === undefined) return;

    internals.syncState();
    const pulseSchema = internals.state.stompPulses.get(String(pulseSim.id));
    expect(pulseSchema).toBeDefined();
    if (pulseSchema === undefined) return;
    expect(pulseSchema.x).toBeCloseTo(0, 6);
    expect(pulseSchema.y).toBeCloseTo(0, 6);
    expect(pulseSchema.radius).toBe(300);
    expect(pulseSchema.startedAt).toBeCloseTo(pulseSim.startedAt, 9);
    expect(pulseSchema.expiresAt).toBeCloseTo(pulseSim.startedAt + 0.35, 9);

    expect(nearSeat.view.has(pulseSchema)).toBe(true);
    expect(farSeat.view.has(pulseSchema)).toBe(false);
    expect(spectatorView.has(pulseSchema)).toBe(true);

    stepMany(world, 11);
    expect(world.stompPulses.size).toBe(0);
    internals.syncState();
    expect(internals.state.stompPulses.size).toBe(0);
    expect(
      internals.state.stompPulses.get(String(pulseSim.id)),
    ).toBeUndefined();
    expect(internals.stompPulseSchemas.size).toBe(0);
    expect(nearSeat.view.has(pulseSchema)).toBe(false);
    expect(farSeat.view.has(pulseSchema)).toBe(false);
    expect(spectatorView.has(pulseSchema)).toBe(false);
  });

  it('clears stomp pulse state and schema bookkeeping on reset', () => {
    const room = new ArenaRoom();
    const internals = room as unknown as RoomInternals;
    internals.state = new ArenaState();
    expect(new Encoder(internals.state)).toBeDefined();

    const world = new World({ seed: 1, mapData: OPEN_MAP });
    internals.world = world;
    const player = world.addPlayer('caster', { x: 0, y: 0 });
    world.setLmbSpell(player.id, 'star-dust');
    castLmb(world, player.id, 1000, 0);
    expect(world.stompPulses.size).toBe(1);

    internals.syncState();
    const pulseId = firstPulse(world)?.id;
    expect(pulseId).toBeDefined();
    expect(internals.state.stompPulses.size).toBe(1);
    expect(internals.stompPulseSchemas.size).toBe(1);

    internals.resetToLobby();
    expect(internals.world).toBeNull();
    expect(internals.state.stompPulses.size).toBe(0);
    expect(internals.stompPulseSchemas.size).toBe(0);
    if (pulseId !== undefined) {
      expect(internals.state.stompPulses.get(String(pulseId))).toBeUndefined();
    }
  });
});

describe('FEAT-014 client stomp pulse projection', () => {
  it('projects stompPulses into extras, defaults absent maps to empty, and preserves on sampling', () => {
    const bare = emptyClientState();
    expect('stompPulses' in bare).toBe(false);
    const bareSnapshot = extractSnapshot(bare);
    expect(bareSnapshot.extras?.stompPulses).toEqual([]);
    expect(extractSnapshot(emptyClientState()).extras?.stompPulses).toEqual(
      [],
    );

    const first: ClientStompPulseState = {
      x: 50,
      y: -20,
      radius: 300,
      startedAt: 1.0,
      expiresAt: 1.35,
    };
    const second: ClientStompPulseState = {
      x: -120,
      y: 80,
      radius: 420,
      startedAt: 1.05,
      expiresAt: 1.4,
    };
    const state: ClientState = {
      ...emptyClientState(),
      simulationTime: 1.1,
      stompPulses: new Map([
        ['3', first],
        ['8', second],
      ]),
    };
    const snapshot = extractSnapshot(state);
    expect(snapshot.extras?.stompPulses).toEqual([
      { x: 50, y: -20, radius: 300, startedAt: 1.0, expiresAt: 1.35 },
      { x: -120, y: 80, radius: 420, startedAt: 1.05, expiresAt: 1.4 },
    ]);

    const buffer = new InterpolationBuffer();
    buffer.push({
      ...extractSnapshot(emptyClientState()),
      simulationTime: 1.0,
    });
    buffer.push(snapshot);
    const sampled = buffer.sample(null);
    expect(sampled.extras.stompPulses).toEqual([
      { x: 50, y: -20, radius: 300, startedAt: 1.0, expiresAt: 1.35 },
      { x: -120, y: 80, radius: 420, startedAt: 1.05, expiresAt: 1.4 },
    ]);
  });
});

describe('FEAT-014 stompVisuals helper invariants', () => {
  it('expands the ring from 0.25 to 1 while fading and hides invalid ranges', () => {
    const startedAt = 4;
    const expiresAt = startedAt + 0.35;
    const start = stompPulseVisual(startedAt, expiresAt, startedAt);
    expect(start.visible).toBe(true);
    expect(start.progress).toBeCloseTo(0, 9);
    expect(start.scale).toBeCloseTo(0.25, 9);
    expect(start.scale).toBeCloseTo(STOMP_PULSE_START_SCALE, 9);
    expect(start.alpha).toBeGreaterThan(0);

    let previousScale = -1;
    let previousAlpha = Number.POSITIVE_INFINITY;
    for (let step = 0; step < 20; step += 1) {
      const now = startedAt + ((expiresAt - startedAt) * step) / 20;
      const visual = stompPulseVisual(startedAt, expiresAt, now);
      expect(visual.visible).toBe(true);
      expect(Number.isFinite(visual.progress)).toBe(true);
      expect(visual.progress).toBeGreaterThanOrEqual(0);
      expect(visual.progress).toBeLessThan(1);
      expect(visual.scale).toBeGreaterThanOrEqual(previousScale);
      expect(visual.scale).toBeGreaterThanOrEqual(0.25);
      expect(visual.scale).toBeLessThanOrEqual(1);
      expect(visual.alpha).toBeGreaterThan(0);
      expect(visual.alpha).toBeLessThanOrEqual(previousAlpha);
      previousScale = visual.scale;
      previousAlpha = visual.alpha;
    }
    expect(previousScale).toBeGreaterThan(0.25);

    const atExpiry = stompPulseVisual(startedAt, expiresAt, expiresAt);
    expect(atExpiry.visible).toBe(false);
    expect(atExpiry.alpha).toBe(0);
    expect(stompPulseVisual(startedAt, expiresAt, expiresAt + 0.2).visible).toBe(
      false,
    );

    const invalidRanges: [number, number, number][] = [
      [Number.NaN, expiresAt, startedAt],
      [startedAt, Number.NaN, startedAt],
      [startedAt, expiresAt, Number.NaN],
      [startedAt, expiresAt, Number.POSITIVE_INFINITY],
      [startedAt, startedAt, startedAt],
      [expiresAt, startedAt, startedAt],
    ];
    for (const [s, e, n] of invalidRanges) {
      const visual = stompPulseVisual(s, e, n);
      expect(visual.visible).toBe(false);
      expect(visual.alpha).toBe(0);
      expect(Number.isFinite(visual.scale)).toBe(true);
    }
  });

  it('produces deterministic bounded finite dust puffs', () => {
    const radius = 300;
    const puffs = stompDustPuffs(radius);
    expect(puffs).toHaveLength(STOMP_DUST_PUFF_COUNT);
    expect(STOMP_DUST_PUFF_COUNT).toBeGreaterThan(0);
    expect(stompDustPuffs(radius)).toEqual(puffs);

    for (const puff of puffs) {
      expect(Number.isFinite(puff.angle)).toBe(true);
      expect(Number.isFinite(puff.distance)).toBe(true);
      expect(Number.isFinite(puff.scale)).toBe(true);
      expect(Number.isFinite(puff.alpha)).toBe(true);
      expect(Math.abs(puff.angle)).toBeLessThanOrEqual(Math.PI * 2);
      expect(puff.distance).toBeGreaterThanOrEqual(0);
      expect(puff.distance).toBeLessThanOrEqual(radius);
      expect(puff.scale).toBeGreaterThan(0);
      expect(puff.scale).toBeLessThanOrEqual(radius);
      expect(puff.alpha).toBeGreaterThan(0);
      expect(puff.alpha).toBeLessThanOrEqual(1);
    }

    for (const bad of [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      -10,
      0,
    ]) {
      const safePuffs = stompDustPuffs(bad);
      expect(safePuffs).toHaveLength(STOMP_DUST_PUFF_COUNT);
      for (const puff of safePuffs) {
        expect(Number.isFinite(puff.angle)).toBe(true);
        expect(Number.isFinite(puff.distance)).toBe(true);
        expect(Number.isFinite(puff.scale)).toBe(true);
        expect(Number.isFinite(puff.alpha)).toBe(true);
      }
    }
  });

  it('bounds shake by proximity, decays over lifetime, and clamps offset amplitude', () => {
    const pulse = {
      x: 0,
      y: 0,
      radius: 300,
      startedAt: 10,
      expiresAt: 10.35,
    };
    const proximity = 300 * STOMP_SHAKE_PROXIMITY_FACTOR;
    expect(proximity).toBeCloseTo(375, 9);

    const atCentre = stompPulseShakeAmplitude(pulse, 0, 0, 10);
    expect(atCentre).toBeCloseTo(STOMP_SHAKE_MAX_AMPLITUDE, 9);
    expect(stompPulseShakeAmplitude(pulse, proximity - 1, 0, 10)).toBeCloseTo(
      atCentre,
      9,
    );
    expect(stompPulseShakeAmplitude(pulse, proximity + 1, 0, 10)).toBe(0);
    expect(stompPulseShakeAmplitude(pulse, 1200, 0, 10)).toBe(0);

    const mid = stompPulseShakeAmplitude(pulse, 0, 0, 10 + 0.175);
    const late = stompPulseShakeAmplitude(pulse, 0, 0, 10.34);
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(atCentre);
    expect(late).toBeLessThan(mid);
    expect(stompPulseShakeAmplitude(pulse, 0, 0, 10.35)).toBe(0);
    expect(stompPulseShakeAmplitude({ ...pulse, radius: Number.NaN }, 0, 0, 10)).toBe(
      0,
    );
    expect(stompPulseShakeAmplitude(pulse, Number.NaN, 0, 10)).toBe(0);

    for (let step = 0; step < 60; step += 1) {
      const now = step / 60;
      const offset = stompShakeOffset(7.5, now);
      expect(Number.isFinite(offset.x)).toBe(true);
      expect(Number.isFinite(offset.y)).toBe(true);
      expect(Math.abs(offset.x)).toBeLessThanOrEqual(7.5 + 1e-9);
      expect(Math.abs(offset.y)).toBeLessThanOrEqual(7.5 + 1e-9);
      expect(stompShakeOffset(7.5, now)).toEqual(offset);
    }
    expect(stompShakeOffset(0, 1)).toEqual({ x: 0, y: 0 });
    expect(stompShakeOffset(-5, 1)).toEqual({ x: 0, y: 0 });
    expect(stompShakeOffset(Number.NaN, 1)).toEqual({ x: 0, y: 0 });
    expect(stompShakeOffset(5, Number.NaN)).toEqual({ x: 0, y: 0 });

    const clamped = stompShakeOffset(1000, 0.123);
    expect(Math.abs(clamped.x)).toBeLessThanOrEqual(
      STOMP_SHAKE_MAX_AMPLITUDE + 1e-9,
    );
    expect(Math.abs(clamped.y)).toBeLessThanOrEqual(
      STOMP_SHAKE_MAX_AMPLITUDE + 1e-9,
    );

    const shake = stompCameraShake([pulse], { x: 50, y: -20 }, 10.01);
    expect(shake.amplitude).toBeGreaterThan(0);
    expect(shake.amplitude).toBeLessThanOrEqual(STOMP_SHAKE_MAX_AMPLITUDE);
    expect(Number.isFinite(shake.x)).toBe(true);
    expect(Number.isFinite(shake.y)).toBe(true);
    expect(Math.abs(shake.x)).toBeLessThanOrEqual(
      STOMP_SHAKE_MAX_AMPLITUDE + 1e-9,
    );
    expect(Math.abs(shake.y)).toBeLessThanOrEqual(
      STOMP_SHAKE_MAX_AMPLITUDE + 1e-9,
    );
  });
});

describe('FEAT-014 flameVisuals helper invariants', () => {
  it('produces deterministic bounded finite flicker from id and time', () => {
    const id = 'flame-17';
    const scales = new Set<number>();
    const alphas = new Set<number>();
    for (let step = 0; step <= 120; step += 1) {
      const time = step / 60;
      const flicker = flameFlicker(id, time);
      expect(flicker).toEqual(flameFlicker(id, time));
      expect(Number.isFinite(flicker.scale)).toBe(true);
      expect(Number.isFinite(flicker.alpha)).toBe(true);
      expect(Number.isFinite(flicker.wobble)).toBe(true);
      expect(flicker.scale).toBeGreaterThanOrEqual(FLAME_MIN_SCALE);
      expect(flicker.scale).toBeLessThanOrEqual(FLAME_MAX_SCALE);
      expect(flicker.alpha).toBeGreaterThanOrEqual(FLAME_MIN_ALPHA);
      expect(flicker.alpha).toBeLessThanOrEqual(FLAME_MAX_ALPHA);
      expect(Math.abs(flicker.wobble)).toBeLessThanOrEqual(
        FLAME_MAX_WOBBLE_RAD + 1e-12,
      );
      scales.add(flicker.scale);
      alphas.add(flicker.alpha);
    }
    expect(scales.size).toBeGreaterThan(1);
    expect(alphas.size).toBeGreaterThan(1);

    const invalidTime = flameFlicker(id, Number.NaN);
    expect(Number.isFinite(invalidTime.scale)).toBe(true);
    expect(Number.isFinite(invalidTime.alpha)).toBe(true);
    expect(Number.isFinite(invalidTime.wobble)).toBe(true);
    expect(flameFlicker(id, Number.POSITIVE_INFINITY)).toEqual(invalidTime);
  });

  it('builds deterministic finite outer/inner plume geometry', () => {
    const radius = 36.4;
    const geometry = flamePlumeGeometry(radius);
    expect(flamePlumeGeometry(radius)).toEqual(geometry);
    expectFiniteGeometry(geometry.outerPoints, geometry.outerPolygon);
    expectFiniteGeometry(geometry.innerPoints, geometry.innerPolygon);
    expect(geometry.innerPoints.length).toBeLessThan(
      geometry.outerPoints.length,
    );
    expect(geometry.tailX).toBeLessThan(0);
    expect(geometry.tipX).toBeGreaterThan(0);
    expect(geometry.tailX).toBeCloseTo(-radius * 0.8, 6);
    expect(geometry.tipX).toBeCloseTo(radius * 1.9, 6);
    expect(Number.isFinite(geometry.nozzleX)).toBe(true);
    expect(Number.isFinite(geometry.nozzleY)).toBe(true);
    expect(Number.isFinite(geometry.nozzleRadius)).toBe(true);
    expect(geometry.nozzleX).toBeLessThan(0);
    expect(geometry.nozzleRadius).toBeGreaterThan(0);

    const outerMaxX = Math.max(...geometry.outerPoints.map((p) => p.x));
    const innerMaxX = Math.max(...geometry.innerPoints.map((p) => p.x));
    expect(outerMaxX).toBeGreaterThan(innerMaxX);

    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, -1, 0]) {
      const safeGeometry = flamePlumeGeometry(bad);
      expectFiniteGeometry(safeGeometry.outerPoints, safeGeometry.outerPolygon);
      expectFiniteGeometry(safeGeometry.innerPoints, safeGeometry.innerPolygon);
      expect(Number.isFinite(safeGeometry.nozzleX)).toBe(true);
      expect(Number.isFinite(safeGeometry.nozzleY)).toBe(true);
      expect(Number.isFinite(safeGeometry.nozzleRadius)).toBe(true);
      expect(Number.isFinite(safeGeometry.tailX)).toBe(true);
      expect(Number.isFinite(safeGeometry.tipX)).toBe(true);
    }
  });

  it('produces deterministic finite ember offsets trailing behind the projectile', () => {
    const embers = flameEmbers('proj-9', 36.4);
    expect(embers).toHaveLength(FLAME_EMBER_COUNT);
    expect(FLAME_EMBER_COUNT).toBeGreaterThan(0);
    expect(flameEmbers('proj-9', 36.4)).toEqual(embers);
    for (const ember of embers) {
      expect(ember.offsetX).toBeLessThan(0);
      expect(Number.isFinite(ember.offsetX)).toBe(true);
      expect(Number.isFinite(ember.offsetY)).toBe(true);
      expect(Number.isFinite(ember.scale)).toBe(true);
      expect(Number.isFinite(ember.alpha)).toBe(true);
      expect(ember.scale).toBeGreaterThan(0);
      expect(ember.alpha).toBeGreaterThanOrEqual(0);
      expect(ember.alpha).toBeLessThanOrEqual(1);
    }

    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, -5, 0]) {
      const safeEmbers = flameEmbers('proj-9', bad);
      expect(safeEmbers).toHaveLength(FLAME_EMBER_COUNT);
      for (const ember of safeEmbers) {
        expect(Number.isFinite(ember.offsetX)).toBe(true);
        expect(Number.isFinite(ember.offsetY)).toBe(true);
        expect(Number.isFinite(ember.scale)).toBe(true);
        expect(Number.isFinite(ember.alpha)).toBe(true);
      }
    }
  });

  it('keeps Flame Wave stats and projectile shape mapping unchanged', () => {
    const flame = LMB_SPELLS['flame-wave'];
    expect(flame.radius).toBe(36.4);
    expect(flame.damage).toBe(12);
    expect(flame.speed).toBe(800);
    expect(flame.maxRange).toBe(368);
    expect(flame.cooldownSec).toBe(0.2);
    expect(flame.staminaCost).toBe(5);
    expect(flame.knockback).toBe(40);
    expect(flame.baseCount).toBe(1);
    expect(flame.formation).toBe('fan');
    expect(flame.spreadRadians).toBe(0);
    expect(flame.expiryAoeRadius).toBe(0);
    expect(flame.expiryAoeDamage).toBe(0);
    expect(flame.detonatesAtMaxRange).toBe(false);

    const wave = projectileGeometry('flame-wave', flame.radius);
    expect(wave.kind).toBe('wave');
    expect(wave.radius).toBe(36.4);
    expect(wave.points.length).toBeGreaterThan(0);
    expect(wave.polygon).toHaveLength(wave.points.length * 2);
    expect(projectileGeometry('star-dust', 24).kind).toBe('shard');
    expect(projectileGeometry('arcane-bolt', 12).kind).toBe('circle');
    expect(projectileGeometry('cinder-bomb', 14).kind).toBe('circle');
    expect(projectileRotation('wave', 1.23)).toBeCloseTo(1.23, 12);
    expect(projectileRotation('shard', 1.23)).toBeCloseTo(1.23, 12);
    expect(projectileRotation('circle', 1.23)).toBe(0);
  });
});

describe('FEAT-014 documentation drift', () => {
  it('documents Star Dust knockback 70 and stompPulseVisualSec 0.35 with no stale 25', () => {
    const tuning = readFileSync(
      new URL('../docs/TUNING.md', import.meta.url),
      'utf8',
    );
    const rules = readFileSync(
      new URL('../docs/RULES.md', import.meta.url),
      'utf8',
    );

    const starDustRow = tuning
      .split(/\r?\n/)
      .find((line) => line.includes('`star-dust` Star Dust'));
    expect(starDustRow).toBeDefined();
    if (starDustRow === undefined) return;
    const cells = starDustRow.split('|').map((cell) => cell.trim());
    expect(cells[1]).toContain('`star-dust` Star Dust');
    expect(cells[8]).toBe('0.70');
    expect(cells[9]).toBe('18');
    expect(cells[10]).toBe('70');
    expect(cells[11]).toBe('0 / 0');
    expect(starDustRow).not.toMatch(/\|\s*25\s*\|/);
    expect(tuning).not.toMatch(/`star-dust` Star Dust[^\n]*\|\s*25\s*\|/);
    expect(tuning).toContain('| `stompPulseVisualSec` | 0.35 |');
    expect(tuning).not.toMatch(/`star-dust` Star Dust[^\n]*\bknockback\b[^\n]*\b25\b/i);

    expect(rules).not.toMatch(/star[- ]dust[^\n]{0,200}\b25\b/i);
    expect(rules).not.toMatch(/\bknockback\b[^\n]{0,200}\b25\b/i);
  });
});
