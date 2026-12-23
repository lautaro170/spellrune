import { describe, expect, it } from 'vitest';
import {
  INPUT_PRESSED,
  LMB_SPELLS,
  STARTER_MAP,
  type InputFrame,
  type LmbSpellId,
  type MapData,
  type RuneId,
} from '@spellrune/shared';
import { projectileGeometry } from '../packages/client/src/render/projectileShapes.js';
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

function castOnce(
  spellId: LmbSpellId,
  runes?: readonly (RuneId | null)[],
  seed = 1,
): { world: World; player: ReturnType<World['addPlayer']> } {
  const world = new World({ seed, mapData: OPEN_MAP });
  const player = world.addPlayer('a', { x: 0, y: 0 });
  if (runes !== undefined) {
    expect(world.setTestRunes(player.id, runes)).toBe(true);
  }
  world.setLmbSpell(player.id, spellId);
  world.enqueueInput(player.id, pressLmb(0, 1000, 0));
  world.step();
  return { world, player };
}

function projectilesOf(world: World): ProjectileSim[] {
  return [...world.projectiles.values()].sort((a, b) => a.id - b.id);
}

describe('FEAT-012 playtest 2 projectile sizes (independent verification)', () => {
  it('sets Star Dust radius 24 and Flame Wave radius 36.4 with all other fields unchanged', () => {
    const starDust = LMB_SPELLS['star-dust'];
    expect(starDust.id).toBe('star-dust');
    expect(starDust.radius).toBe(24);
    expect(starDust.radius).toBe(8 * 3);
    expect(starDust.formation).toBe('ring');
    expect(starDust.baseCount).toBe(6);
    expect(starDust.spreadRadians).toBeCloseTo(Math.PI * 2, 9);
    expect(starDust.damage).toBe(20);
    expect(starDust.speed).toBe(620);
    expect(starDust.maxRange).toBe(300);
    expect(starDust.cooldownSec).toBe(0.7);
    expect(starDust.staminaCost).toBe(18);
    // Knockback updated by FEAT-014 (playtest 2 stomp feel: 25 -> 70).
    expect(starDust.knockback).toBe(70);
    expect(starDust.expiryAoeRadius).toBe(0);
    expect(starDust.expiryAoeDamage).toBe(0);
    expect(starDust.detonatesAtMaxRange).toBe(false);

    const flameWave = LMB_SPELLS['flame-wave'];
    expect(flameWave.id).toBe('flame-wave');
    expect(flameWave.radius).toBe(36.4);
    expect(flameWave.radius).toBeCloseTo(28 * 1.3, 9);
    expect(flameWave.formation).toBe('fan');
    expect(flameWave.baseCount).toBe(1);
    expect(flameWave.spreadRadians).toBe(0);
    expect(flameWave.damage).toBe(12);
    expect(flameWave.speed).toBe(800);
    expect(flameWave.maxRange).toBe(368);
    expect(flameWave.cooldownSec).toBe(0.2);
    expect(flameWave.staminaCost).toBe(5);
    expect(flameWave.knockback).toBe(40);
    expect(flameWave.expiryAoeRadius).toBe(0);
    expect(flameWave.expiryAoeDamage).toBe(0);
    expect(flameWave.detonatesAtMaxRange).toBe(false);
  });

  it('casts base Star Dust shards at radius 24 and Flame Wave at radius 36.4', () => {
    const flameCast = castOnce('flame-wave');
    expect(flameCast.world.projectiles.size).toBe(1);
    const flameProjectile = projectilesOf(flameCast.world)[0];
    expect(flameProjectile).toBeDefined();
    if (flameProjectile === undefined) return;
    expect(flameProjectile.radius).toBeCloseTo(36.4, 6);
    expect(flameProjectile.snapshot.radius).toBeCloseTo(36.4, 6);
    expect(flameProjectile.damage).toBeCloseTo(12, 6);
    expect(Math.hypot(flameProjectile.vx, flameProjectile.vy)).toBeCloseTo(
      800,
      6,
    );

    const dustCast = castOnce('star-dust');
    expect(dustCast.world.projectiles.size).toBe(6);
    let vxSum = 0;
    let vySum = 0;
    for (const projectile of projectilesOf(dustCast.world)) {
      expect(projectile.radius).toBeCloseTo(24, 6);
      expect(projectile.snapshot.radius).toBeCloseTo(24, 6);
      expect(projectile.damage).toBeCloseTo(20, 6);
      expect(Math.hypot(projectile.vx, projectile.vy)).toBeCloseTo(620, 6);
      vxSum += projectile.vx;
      vySum += projectile.vy;
    }
    // Still the balanced six-shard ring.
    expect(Math.hypot(vxSum, vySum)).toBeLessThan(1e-6);
  });

  it("still scales the new radii with Glass Archmage x2 and Sniper's Lens x0.75", () => {
    const glassFlame = castOnce('flame-wave', ['glass-archmage', null, null, null]);
    expect(glassFlame.world.projectiles.size).toBe(1);
    const glassFlameProjectile = projectilesOf(glassFlame.world)[0];
    expect(glassFlameProjectile).toBeDefined();
    if (glassFlameProjectile === undefined) return;
    expect(glassFlameProjectile.radius).toBeCloseTo(72.8, 6);
    expect(glassFlameProjectile.snapshot.radius).toBeCloseTo(72.8, 6);

    const glassDust = castOnce('star-dust', ['glass-archmage', null, null, null]);
    expect(glassDust.world.projectiles.size).toBe(6);
    for (const projectile of projectilesOf(glassDust.world)) {
      expect(projectile.radius).toBeCloseTo(48, 6);
      expect(projectile.snapshot.radius).toBeCloseTo(48, 6);
    }

    const lensFlame = castOnce('flame-wave', ['snipers-lens', null, null, null]);
    expect(lensFlame.world.projectiles.size).toBe(1);
    const lensFlameProjectile = projectilesOf(lensFlame.world)[0];
    expect(lensFlameProjectile).toBeDefined();
    if (lensFlameProjectile === undefined) return;
    expect(lensFlameProjectile.radius).toBeCloseTo(27.3, 6);
    expect(lensFlameProjectile.snapshot.radius).toBeCloseTo(27.3, 6);

    const lensDust = castOnce('star-dust', ['snipers-lens', null, null, null]);
    expect(lensDust.world.projectiles.size).toBe(6);
    for (const projectile of projectilesOf(lensDust.world)) {
      expect(projectile.radius).toBeCloseTo(18, 6);
      expect(projectile.snapshot.radius).toBeCloseTo(18, 6);
    }
  });

  it('leaves Arcane Bolt and Cinder Bomb configs and cast radii unchanged', () => {
    const arcane = LMB_SPELLS['arcane-bolt'];
    expect(arcane.id).toBe('arcane-bolt');
    expect(arcane.formation).toBe('fan');
    expect(arcane.baseCount).toBe(1);
    expect(arcane.spreadRadians).toBe(0);
    expect(arcane.damage).toBe(18);
    expect(arcane.speed).toBe(720);
    expect(arcane.radius).toBe(12);
    expect(arcane.maxRange).toBe(700);
    expect(arcane.cooldownSec).toBe(0.35);
    expect(arcane.staminaCost).toBe(8);
    expect(arcane.knockback).toBe(60);
    expect(arcane.expiryAoeRadius).toBe(0);
    expect(arcane.expiryAoeDamage).toBe(0);
    expect(arcane.detonatesAtMaxRange).toBe(false);

    const cinder = LMB_SPELLS['cinder-bomb'];
    expect(cinder.id).toBe('cinder-bomb');
    expect(cinder.formation).toBe('fan');
    expect(cinder.baseCount).toBe(1);
    expect(cinder.spreadRadians).toBe(0);
    // Damage values updated by FEAT-013 (Cinder Bomb option A); radii unchanged.
    expect(cinder.damage).toBe(12);
    expect(cinder.speed).toBe(480);
    expect(cinder.radius).toBe(14);
    expect(cinder.maxRange).toBe(560);
    expect(cinder.cooldownSec).toBe(1.2);
    expect(cinder.staminaCost).toBe(20);
    expect(cinder.knockback).toBe(90);
    expect(cinder.expiryAoeRadius).toBe(120);
    expect(cinder.expiryAoeDamage).toBe(20);
    expect(cinder.detonatesAtMaxRange).toBe(true);

    const arcaneCast = castOnce('arcane-bolt');
    expect(arcaneCast.world.projectiles.size).toBe(1);
    const arcaneProjectile = projectilesOf(arcaneCast.world)[0];
    expect(arcaneProjectile).toBeDefined();
    if (arcaneProjectile === undefined) return;
    expect(arcaneProjectile.radius).toBeCloseTo(12, 6);
    expect(arcaneProjectile.snapshot.radius).toBeCloseTo(12, 6);

    const cinderCast = castOnce('cinder-bomb');
    expect(cinderCast.world.projectiles.size).toBe(1);
    const cinderProjectile = projectilesOf(cinderCast.world)[0];
    expect(cinderProjectile).toBeDefined();
    if (cinderProjectile === undefined) return;
    expect(cinderProjectile.radius).toBeCloseTo(14, 6);
    expect(cinderProjectile.snapshot.radius).toBeCloseTo(14, 6);
  });

  it('keeps FEAT-007 crescent helpers valid at the new radii', () => {
    for (const [spellId, radius, kind] of [
      ['flame-wave', 36.4, 'wave'],
      ['star-dust', 24, 'shard'],
      ['flame-wave', 72.8, 'wave'],
      ['star-dust', 48, 'shard'],
    ] as const) {
      const geometry = projectileGeometry(spellId, radius);
      expect(geometry.kind).toBe(kind);
      expect(geometry.radius).toBeCloseTo(radius, 6);
      expect(geometry.points.length).toBeGreaterThan(2);
      expect(geometry.polygon).toHaveLength(geometry.points.length * 2);
      const xs = geometry.points.map((point) => point.x);
      const ys = geometry.points.map((point) => point.y);
      for (const value of [...xs, ...ys, ...geometry.polygon]) {
        expect(Number.isFinite(value)).toBe(true);
      }
      expect(Math.min(...xs)).toBeGreaterThan(0);
      expect(Math.min(...ys) + Math.max(...ys)).toBeCloseTo(0, 6);
      const maxDistance = Math.max(
        ...geometry.points.map((point) => Math.hypot(point.x, point.y)),
      );
      expect(maxDistance).toBeGreaterThan(0);
      expect(maxDistance).toBeLessThanOrEqual(geometry.radius * 1.5);
    }
  });
});
