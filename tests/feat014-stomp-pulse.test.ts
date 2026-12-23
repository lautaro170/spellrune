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
    stompPulses: new Map(),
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

describe('FEAT-014 Star Dust cast pulse simulation', () => {
  it('tunes Star Dust knockback to 70 while leaving Flame Wave and other stats unchanged', () => {
    const starDust = LMB_SPELLS['star-dust'];
    expect(starDust.knockback).toBe(70);
    expect(starDust.radius).toBe(24);
    expect(starDust.damage).toBe(20);
    expect(starDust.speed).toBe(620);
    expect(starDust.maxRange).toBe(300);
    expect(starDust.cooldownSec).toBe(0.7);
    expect(starDust.staminaCost).toBe(18);
    expect(starDust.baseCount).toBe(6);

    const flameWave = LMB_SPELLS['flame-wave'];
    expect(flameWave.radius).toBe(36.4);
    expect(flameWave.damage).toBe(12);
    expect(flameWave.speed).toBe(800);
    expect(flameWave.maxRange).toBe(368);
    expect(flameWave.cooldownSec).toBe(0.2);
    expect(flameWave.staminaCost).toBe(5);
    expect(flameWave.knockback).toBe(40);
    expect(COMBAT.stompPulseVisualSec).toBe(0.35);
  });

  it('spawns one pulse at the caster centre with base maxRange radius and expires after 0.35 s', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const player = world.addPlayer('caster', { x: 50, y: -20 });
    world.setLmbSpell(player.id, 'star-dust');
    castLmb(world, player.id, 600, -20);

    expect(world.projectiles.size).toBe(6);
    expect(world.stompPulses.size).toBe(1);
    const pulse = [...world.stompPulses.values()][0];
    expect(pulse).toBeDefined();
    if (pulse === undefined) return;
    expect(pulse.x).toBeCloseTo(50, 6);
    expect(pulse.y).toBeCloseTo(-20, 6);
    expect(pulse.radius).toBe(300);
    expect(pulse.startedAt).toBeCloseTo(world.now, 9);
    expect(pulse.expiresAt).toBeCloseTo(world.now + 0.35, 9);

    // Lifetime is 0.35 s = 10.5 ticks at 30 Hz: present through +10 ticks,
    // removed on the next tick.
    stepMany(world, 10);
    expect(world.stompPulses.size).toBe(1);
    expect(world.stompPulses.get(pulse.id)).toBeDefined();
    stepMany(world, 1);
    expect(world.stompPulses.size).toBe(0);
    expect(world.stompPulses.get(pulse.id)).toBeUndefined();
  });

  it('spawns no pulse for other spells, failed casts, or blocked cooldown casts', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const player = world.addPlayer('caster', { x: 0, y: 0 });
    world.setLmbSpell(player.id, 'arcane-bolt');
    castLmb(world, player.id, 500, 0);
    expect(world.projectiles.size).toBe(1);
    expect(world.stompPulses.size).toBe(0);

    const failedWorld = new World({ seed: 1, mapData: OPEN_MAP });
    const failed = failedWorld.addPlayer('failed', { x: 0, y: 0 });
    failedWorld.setLmbSpell(failed.id, 'star-dust');
    failed.stamina = 0;
    failed.lastStaminaSpendAt = failedWorld.now;
    castLmb(failedWorld, failed.id, 500, 0);
    expect(failedWorld.projectiles.size).toBe(0);
    expect(failedWorld.stompPulses.size).toBe(0);

    failed.stamina = 50;
    failed.overloaded = true;
    castLmb(failedWorld, failed.id, 500, 0, 1);
    expect(failedWorld.projectiles.size).toBe(0);
    expect(failedWorld.stompPulses.size).toBe(0);

    failed.overloaded = false;
    castLmb(failedWorld, failed.id, 500, 0, 2);
    expect(failedWorld.stompPulses.size).toBe(1);
    // Immediate second cast is blocked by the 0.7 s cooldown; no extra pulse.
    castLmb(failedWorld, failed.id, 500, 0, 3);
    expect(failedWorld.stompPulses.size).toBe(1);
    expect(failedWorld.projectiles.size).toBe(6);
  });

  it('uses the rune-modified final maxRange and keeps the pulse at cast origin under Mirror World', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const player = world.addPlayer('caster', { x: 100, y: 50 });
    world.grantRune(player.id, 'snipers-lens');
    world.grantRune(player.id, 'mirror-world');
    world.setLmbSpell(player.id, 'star-dust');

    // Cursor 40 u away: Mirror World spawns projectiles at (140, 50) aiming
    // back through the caster, while the pulse stays at the caster centre.
    castLmb(world, player.id, 140, 50);

    expect(world.stompPulses.size).toBe(1);
    const pulse = [...world.stompPulses.values()][0];
    expect(pulse).toBeDefined();
    if (pulse === undefined) return;
    expect(pulse.x).toBeCloseTo(100, 6);
    expect(pulse.y).toBeCloseTo(50, 6);
    expect(pulse.radius).toBe(420); // 300 * 1.4 Sniper's Lens

    const firstProjectile = [...world.projectiles.values()][0];
    expect(firstProjectile).toBeDefined();
    if (firstProjectile === undefined) return;
    expect(firstProjectile.snapshot.castOrigin.x).toBeCloseTo(100, 6);
    expect(firstProjectile.snapshot.castOrigin.y).toBeCloseTo(50, 6);
    expect(firstProjectile.snapshot.spatialOrigin.x).toBeCloseTo(140, 6);
    expect(firstProjectile.snapshot.spatialOrigin.y).toBeCloseTo(50, 6);
    expect(firstProjectile.snapshot.maxRange).toBe(420);
  });

  it('does not spawn an extra pulse when the Ghost Shot copy executes', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const player = world.addPlayer('caster', { x: 0, y: 0 });
    world.grantRune(player.id, 'ghost-shot');
    world.setLmbSpell(player.id, 'star-dust');

    castLmb(world, player.id, 500, 0);
    expect(world.stompPulses.size).toBe(1);
    expect(world.ghostCasts).toHaveLength(1);

    // Ghost delay is 0.5 s (> pulse lifetime); step until the scheduled copy
    // executes.
    stepMany(world, 15);
    expect(world.ghostCasts).toHaveLength(0);
    expect(world.stompPulses.size).toBe(0);
    const ghostProjectiles = [...world.projectiles.values()].filter(
      (projectile) => projectile.snapshot.isGhost,
    );
    expect(ghostProjectiles).toHaveLength(6);
  });
});

describe('FEAT-014 StompPulse schema, AOI, and spectator projection', () => {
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

  it('shows the pulse to near seats and spectators, hides it from far seats, and cleans up on expiry', () => {
    const room = new ArenaRoom();
    const internals = room as unknown as RoomInternals;
    internals.state = new ArenaState();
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
    expect(Math.abs(far.x)).toBeGreaterThan(visionRadius + 300 + 40);

    world.setLmbSpell(near.id, 'star-dust');
    castLmb(world, near.id, 1000, 0);

    expect(world.stompPulses.size).toBe(1);
    const pulseSim = [...world.stompPulses.values()][0];
    expect(pulseSim).toBeDefined();
    if (pulseSim === undefined) return;

    internals.syncState();
    const pulseSchema: StompPulseSchemaType | undefined =
      internals.state.stompPulses.get(String(pulseSim.id));
    expect(pulseSchema).toBeDefined();
    if (pulseSchema === undefined) return;
    expect(pulseSchema.x).toBeCloseTo(0, 6);
    expect(pulseSchema.y).toBeCloseTo(0, 6);
    expect(pulseSchema.radius).toBe(300);
    expect(pulseSchema.startedAt).toBeCloseTo(pulseSim.startedAt, 9);
    expect(pulseSchema.expiresAt).toBeCloseTo(
      pulseSim.startedAt + 0.35,
      9,
    );

    expect(nearSeat.view.has(pulseSchema)).toBe(true);
    expect(farSeat.view.has(pulseSchema)).toBe(false);
    expect(spectatorView.has(pulseSchema)).toBe(true);

    // Expire the pulse and verify schema-map deletion + view cleanup.
    stepMany(world, 11);
    expect(world.stompPulses.size).toBe(0);
    internals.syncState();
    expect(internals.state.stompPulses.size).toBe(0);
    expect(
      internals.state.stompPulses.get(String(pulseSim.id)),
    ).toBeUndefined();
    expect(nearSeat.view.has(pulseSchema)).toBe(false);
    expect(spectatorView.has(pulseSchema)).toBe(false);
  });
});

describe('FEAT-014 client stomp extras projection', () => {
  it('maps stompPulses into RenderExtras, defaults to empty, and preserves them when sampling', () => {
    const empty = extractSnapshot(emptyClientState());
    expect(empty.extras?.stompPulses).toEqual([]);

    const pulse: ClientStompPulseState = {
      x: 50,
      y: -20,
      radius: 300,
      startedAt: 1.0,
      expiresAt: 1.35,
    };
    const state: ClientState = {
      ...emptyClientState(),
      simulationTime: 1.1,
      stompPulses: new Map([['3', pulse]]),
    };
    const snapshot = extractSnapshot(state);
    expect(snapshot.extras?.stompPulses).toEqual([
      { x: 50, y: -20, radius: 300, startedAt: 1.0, expiresAt: 1.35 },
    ]);

    const buffer = new InterpolationBuffer();
    buffer.push({ ...extractSnapshot(emptyClientState()), simulationTime: 1.0 });
    buffer.push(snapshot);
    const sampled = buffer.sample(null);
    expect(sampled.extras.stompPulses).toEqual([
      { x: 50, y: -20, radius: 300, startedAt: 1.0, expiresAt: 1.35 },
    ]);
  });
});
