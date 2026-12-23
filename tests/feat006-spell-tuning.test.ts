import { describe, expect, it } from 'vitest';
import {
  INPUT_PRESSED,
  LMB_SPELLS,
  SIM_DT_SEC,
  STARTER_MAP,
  type InputFrame,
  type LmbSpellId,
  type MapData,
} from '@spellrune/shared';
import type { ProjectileSim } from '../packages/server/src/sim/entities.js';
import { World } from '../packages/server/src/sim/World.js';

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

function pressLmb(seq: number, aimX: number, aimY: number): InputFrame {
  return input(seq, { pressedMask: INPUT_PRESSED.LMB, aimX, aimY });
}

function castOnce(spellId: LmbSpellId, seed = 1): {
  world: World;
  player: ReturnType<World['addPlayer']>;
} {
  const world = new World({ seed, mapData: OPEN_MAP });
  const player = world.addPlayer('a', { x: 0, y: 0 });
  world.setLmbSpell(player.id, spellId);
  world.enqueueInput(player.id, pressLmb(0, 1000, 0));
  world.step();
  return { world, player };
}

function onlyProjectile(world: World): ProjectileSim {
  expect(world.projectiles.size).toBe(1);
  const projectile = [...world.projectiles.values()][0];
  if (projectile === undefined) {
    throw new Error('expected a projectile');
  }
  return projectile;
}

// Radii updated by FEAT-012 (playtest 2); Cinder Bomb damage updated by FEAT-013.
describe('FEAT-006 spell balance pass (independent verification)', () => {
  it('Flame Wave casts with 5 stamina / 0.20 s cooldown and expires at 368 u path length', () => {
    const config = LMB_SPELLS['flame-wave'];
    // Owner-ruled values; everything else unchanged (radius updated by FEAT-012).
    expect(config.cooldownSec).toBe(0.2);
    expect(config.staminaCost).toBe(5);
    expect(config.maxRange).toBe(368);
    expect(config.speed).toBe(800);
    expect(config.damage).toBe(12);
    expect(config.radius).toBe(36.4);
    expect(config.knockback).toBe(40);

    const { world, player } = castOnce('flame-wave');
    expect(player.stamina).toBeCloseTo(100 - config.staminaCost, 6);
    expect(player.stamina).toBeCloseTo(95, 6);
    expect(player.lmbCooldownSec).toBeCloseTo(config.cooldownSec, 6);
    expect(player.lmbCooldownSec).toBeCloseTo(0.2, 6);
    expect(player.lmbReadyAt).toBeCloseTo(world.now + config.cooldownSec, 6);

    const projectile = onlyProjectile(world);
    expect(projectile.damage).toBeCloseTo(config.damage, 6);
    expect(projectile.radius).toBeCloseTo(config.radius, 6);
    expect(Math.hypot(projectile.vx, projectile.vy)).toBeCloseTo(config.speed, 6);
    expect(projectile.snapshot.maxRange).toBeCloseTo(config.maxRange, 6);
    expect(projectile.snapshot.maxRange).toBeCloseTo(368, 6);

    const stepDistance = config.speed * SIM_DT_SEC;
    const ticksToExpire = Math.ceil(config.maxRange / stepDistance);
    expect(ticksToExpire).toBe(14);

    // The cast tick already advances the projectile once.
    expect(projectile.distanceTraveled).toBeCloseTo(stepDistance, 6);
    let maxObserved = projectile.distanceTraveled;

    for (let tick = 2; tick < ticksToExpire; tick += 1) {
      world.step(SIM_DT_SEC);
      const alive = onlyProjectile(world);
      maxObserved = Math.max(maxObserved, alive.distanceTraveled);
      expect(alive.distanceTraveled).toBeLessThanOrEqual(config.maxRange + 1e-6);
    }

    // Last alive tick: one step short of max range, still within 368 u.
    const lastAlive = onlyProjectile(world);
    expect(lastAlive.distanceTraveled).toBeCloseTo(
      (ticksToExpire - 1) * stepDistance,
      6,
    );
    expect(lastAlive.x).toBeCloseTo((ticksToExpire - 1) * stepDistance, 6);
    expect(maxObserved).toBeLessThanOrEqual(config.maxRange + 1e-6);

    // Next tick crosses 368 u and expires silently (no explosion/AoE).
    world.step(SIM_DT_SEC);
    expect(world.projectiles.size).toBe(0);
  });

  it('Flame Wave cooldown blocks before 0.20 s and allows the next cast once ready', () => {
    const { world, player } = castOnce('flame-wave');
    const firstReadyAt = player.lmbReadyAt;
    const cooldownTicks = Math.round(LMB_SPELLS['flame-wave'].cooldownSec * 30);
    // Cast happened on tick 1 (t = 1/30); 0.20 s ready boundary is tick 7.
    expect(cooldownTicks).toBe(6);
    expect(firstReadyAt).toBeCloseTo(1 * SIM_DT_SEC + 0.2, 6);

    // Advance to one tick before the boundary (tick 5).
    for (let tick = 2; tick < 1 + cooldownTicks - 1; tick += 1) {
      world.step(SIM_DT_SEC);
    }
    expect(world.now).toBeLessThan(firstReadyAt);

    // Attempt processed on tick 6 (t = 0.20 s), still blocked.
    world.enqueueInput(player.id, pressLmb(1, 1000, 0));
    world.step(SIM_DT_SEC);
    expect(world.now).toBeCloseTo(0.2, 6);
    expect(player.lmbReadyAt).toBe(firstReadyAt);
    expect(player.stamina).toBeCloseTo(95, 6);
    expect(world.projectiles.size).toBe(1);

    // Attempt processed on tick 7 (t = 7/30 s): now reaches firstReadyAt.
    world.enqueueInput(player.id, pressLmb(2, 1000, 0));
    world.step(SIM_DT_SEC);
    expect(world.now).toBeCloseTo(firstReadyAt, 6);
    expect(player.lmbReadyAt).toBeCloseTo(world.now + 0.2, 6);
    expect(player.stamina).toBeCloseTo(90, 6);
    expect(world.projectiles.size).toBe(2);
  });

  it('Arcane Bolt projectile radius is 12 u with other values unchanged', () => {
    const config = LMB_SPELLS['arcane-bolt'];
    expect(config.radius).toBe(12);
    expect(config.damage).toBe(18);
    expect(config.speed).toBe(720);
    expect(config.maxRange).toBe(700);
    expect(config.cooldownSec).toBe(0.35);
    expect(config.staminaCost).toBe(8);
    expect(config.knockback).toBe(60);

    const { world, player } = castOnce('arcane-bolt');
    const projectile = onlyProjectile(world);
    expect(projectile.radius).toBeCloseTo(config.radius, 6);
    expect(projectile.radius).toBeCloseTo(12, 6);
    expect(projectile.snapshot.radius).toBeCloseTo(12, 6);
    expect(projectile.damage).toBeCloseTo(18, 6);
    expect(player.stamina).toBeCloseTo(100 - config.staminaCost, 6);
  });

  it('Star Dust spawns a 6-shard ring, 20 damage per shard (120 burst)', () => {
    const config = LMB_SPELLS['star-dust'];
    expect(config.damage).toBe(20);
    expect(config.formation).toBe('ring');
    expect(config.baseCount).toBe(6);
    expect(config.spreadRadians).toBeCloseTo(Math.PI * 2, 9);
    expect(config.speed).toBe(620);
    // Radius updated by FEAT-012 (playtest 2: 8 -> 24).
    expect(config.radius).toBe(24);
    expect(config.maxRange).toBe(300);
    expect(config.cooldownSec).toBe(0.7);
    expect(config.staminaCost).toBe(18);
    // Knockback updated by FEAT-014 (playtest 2 stomp feel: 25 -> 70).
    expect(config.knockback).toBe(70);
    expect(config.damage * config.baseCount).toBe(120);

    const { world, player } = castOnce('star-dust');
    expect(world.projectiles.size).toBe(6);
    expect(player.stamina).toBeCloseTo(100 - config.staminaCost, 6);

    let vxSum = 0;
    let vySum = 0;
    for (const projectile of world.projectiles.values()) {
      expect(projectile.damage).toBeCloseTo(20, 6);
      expect(projectile.snapshot.damage).toBeCloseTo(20, 6);
      expect(projectile.radius).toBeCloseTo(24, 6);
      expect(Math.hypot(projectile.vx, projectile.vy)).toBeCloseTo(620, 6);
      vxSum += projectile.vx;
      vySum += projectile.vy;
    }
    // Balanced 360-degree ring.
    expect(Math.hypot(vxSum, vySum)).toBeLessThan(1e-6);
  });

  it('Cinder Bomb cast cooldown is 1.20 s with other values unchanged', () => {
    const config = LMB_SPELLS['cinder-bomb'];
    expect(config.cooldownSec).toBe(1.2);
    // Damage values updated by FEAT-013 (Cinder Bomb option A).
    expect(config.damage).toBe(12);
    expect(config.radius).toBe(14);
    expect(config.speed).toBe(480);
    expect(config.maxRange).toBe(560);
    expect(config.staminaCost).toBe(20);
    expect(config.knockback).toBe(90);
    expect(config.expiryAoeRadius).toBe(120);
    expect(config.expiryAoeDamage).toBe(20);

    const { world, player } = castOnce('cinder-bomb');
    const firstReadyAt = player.lmbReadyAt;
    expect(player.stamina).toBeCloseTo(100 - config.staminaCost, 6);
    expect(player.lmbCooldownSec).toBeCloseTo(config.cooldownSec, 6);
    expect(player.lmbCooldownSec).toBeCloseTo(1.2, 6);
    expect(firstReadyAt).toBeCloseTo(world.now + 1.2, 6);

    const firstProjectile = onlyProjectile(world);
    expect(firstProjectile.damage).toBeCloseTo(12, 6);
    expect(firstProjectile.radius).toBeCloseTo(14, 6);

    // Cast happened on tick 1; 1.20 s = 36 ticks, so ready boundary is tick 37.
    const cooldownTicks = Math.round(config.cooldownSec * 30);
    const readyTick = 1 + cooldownTicks;
    expect(cooldownTicks).toBe(36);
    expect(readyTick).toBe(37);
    let tick = 1;
    while (tick < readyTick - 2) {
      world.step(SIM_DT_SEC);
      tick += 1;
    }
    expect(tick).toBe(35);
    // The first bomb reached max range (560 u) on tick 35 and expired.
    expect(world.projectiles.size).toBe(0);

    // Attempt processed on tick 36 (t = 1.20 s, one tick before ready): blocked.
    world.enqueueInput(player.id, pressLmb(1, 1000, 0));
    world.step(SIM_DT_SEC);
    expect(world.now).toBeCloseTo(1.2, 6);
    expect(world.now).toBeLessThan(firstReadyAt);
    expect(player.lmbReadyAt).toBe(firstReadyAt);
    expect(world.projectiles.size).toBe(0);

    // Attempt processed on tick 37 (t = 37/30 s): allowed.
    world.enqueueInput(player.id, pressLmb(2, 1000, 0));
    world.step(SIM_DT_SEC);
    expect(world.now).toBeCloseTo(firstReadyAt, 6);
    expect(player.lmbReadyAt).toBeCloseTo(world.now + 1.2, 6);
    expect(player.lmbReadyAt).toBeGreaterThan(firstReadyAt);
    expect(world.projectiles.size).toBe(1);
  });
});
