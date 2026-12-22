import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  COMBAT,
  INPUT_PRESSED,
  LMB_SPELLS,
  SIM_DT_SEC,
  STARTER_MAP,
  createCollider,
  makeObbVertices,
  vec,
  type InputFrame,
  type MapData,
  type RuneId,
} from '@spellrune/shared';
import type { CinderFieldSim } from '../packages/server/src/sim/entities.js';
import { World } from '../packages/server/src/sim/World.js';

const OPEN_MAP: MapData = {
  ...STARTER_MAP,
  colliders: [],
  camps: [],
  sanctums: [],
};

const CINDER = LMB_SPELLS['cinder-bomb'];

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

function pressRmb(seq: number, aimX: number, aimY: number): InputFrame {
  return input(seq, { pressedMask: INPUT_PRESSED.RMB, aimX, aimY });
}

function stepMany(world: World, ticks: number): void {
  for (let i = 0; i < ticks; i += 1) {
    world.step(SIM_DT_SEC);
  }
}

function advanceUntil(
  world: World,
  condition: () => boolean,
  maxTicks = 180,
): void {
  for (let i = 0; i < maxTicks; i += 1) {
    if (condition()) {
      return;
    }
    world.step(SIM_DT_SEC);
  }
  expect(condition()).toBe(true);
}

function fields(world: World): CinderFieldSim[] {
  return [...world.cinderFields.values()].sort((a, b) => a.id - b.id);
}

function waitForField(world: World, maxTicks = 120): CinderFieldSim[] {
  advanceUntil(world, () => world.cinderFields.size > 0, maxTicks);
  const spawned = fields(world);
  expect(spawned.length).toBeGreaterThan(0);
  return spawned;
}

function wallMap(centerX: number): MapData {
  const wall = createCollider(
    'test-wall',
    'pillar',
    makeObbVertices(vec(centerX, 0), 12, 100, 0),
  );
  return { ...STARTER_MAP, colliders: [wall] };
}

interface CastOptions {
  readonly runes?: readonly RuneId[];
  readonly targetX?: number;
  readonly targetVitalityStone?: boolean;
  readonly idleTicks?: number;
  readonly primeCatalystSurge?: boolean;
}

function castCinder(options: CastOptions = {}): {
  world: World;
  caster: ReturnType<World['addPlayer']>;
  target: ReturnType<World['addPlayer']>;
} {
  const world = new World({ seed: 1, mapData: OPEN_MAP });
  const caster = world.addPlayer('caster', { x: 0, y: 0 });
  const target = world.addPlayer('target', {
    x: options.targetX ?? 200,
    y: 0,
  });
  if (options.targetVitalityStone === true) {
    expect(world.grantRune(target.id, 'vitality-stone')).toBe(true);
  }
  world.setLmbSpell(caster.id, 'cinder-bomb');
  for (const rune of options.runes ?? []) {
    expect(world.grantRune(caster.id, rune)).toBe(true);
  }
  if (options.idleTicks !== undefined) {
    stepMany(world, options.idleTicks);
  }
  let seq = 0;
  if (options.primeCatalystSurge === true) {
    world.setRmbSpell(caster.id, 'counter');
    world.enqueueInput(caster.id, pressRmb(seq, 1000, 0));
    world.step();
    seq += 1;
    expect(caster.catalystEmpowered).toBe(true);
  }
  world.enqueueInput(caster.id, pressLmb(seq, 1000, 0));
  world.step();
  return { world, caster, target };
}

function firstProjectileSnapshot(world: World) {
  const projectile = [...world.projectiles.values()][0];
  expect(projectile).toBeDefined();
  if (projectile === undefined) {
    throw new Error('expected a cinder-bomb projectile');
  }
  return projectile.snapshot;
}

describe('FEAT-013 Cinder Bomb option A (independent verification)', () => {
  it('uses exact ruled config values and leaves all other Cinder fields unchanged', () => {
    expect(CINDER).toEqual({
      id: 'cinder-bomb',
      name: 'Cinder Bomb',
      description:
        'Heavy projectile that detonates in an area on enemy hit, wall expiry, or at max range.',
      formation: 'fan',
      baseCount: 1,
      spreadRadians: 0,
      damage: 12,
      speed: 480,
      radius: 14,
      maxRange: 560,
      cooldownSec: 1.2,
      staminaCost: 20,
      knockback: 90,
      expiryAoeRadius: 120,
      expiryAoeDamage: 20,
      detonatesAtMaxRange: true,
    });
    expect(COMBAT.cinderFieldDamageDivisor).toBe(2);
    expect(
      Math.round(CINDER.expiryAoeDamage / COMBAT.cinderFieldDamageDivisor),
    ).toBe(10);
  });

  it('keeps effective field tick damage unchanged: base 10, Ghost 5, Heavy 12, Glass 20', () => {
    // Base: round(20 / 2) = 10.
    const base = castCinder({ targetX: 660 });
    const baseField = waitForField(base.world)[0];
    expect(baseField?.damage).toBe(10);
    expect(base.target.hp).toBe(80); // 100 - 20 explosion

    // Heavy Shot x1.2: round(20 * 1.2 / 2) = 12.
    const heavy = castCinder({ runes: ['heavy-shot'], targetX: 660 });
    const heavyField = waitForField(heavy.world)[0];
    expect(heavyField?.damage).toBe(12);
    expect(heavy.target.hp).toBe(76); // 100 - 24 explosion

    // Glass Archmage x2: round(20 * 2 / 2) = 20.
    const glass = castCinder({ runes: ['glass-archmage'], targetX: 660 });
    const glassField = waitForField(glass.world)[0];
    expect(glassField?.damage).toBe(20);
    expect(glass.target.hp).toBe(60); // 100 - 40 explosion

    // Ghost copy x0.5: original field 10, ghost field round(20 * 0.5 / 2) = 5.
    const ghost = castCinder({ runes: ['ghost-shot'], targetX: 660 });
    advanceUntil(ghost.world, () => ghost.world.cinderFields.size >= 2, 180);
    const ghostFields = fields(ghost.world);
    expect(ghostFields).toHaveLength(2);
    expect(
      ghostFields.map((field) => field.damage).sort((a, b) => a - b),
    ).toEqual([5, 10]);
    for (const field of ghostFields) {
      expect(field.radius).toBe(120);
    }
  });

  it('direct + explosion burst is 32; two unbuffed bursts total 64 < 100 HP', () => {
    const first = castCinder();
    advanceUntil(first.world, () => first.world.cinderFields.size > 0, 60);
    expect(first.target.hp).toBe(68);
    expect(first.target.hp).toBeCloseTo(100 - (12 + 20), 6);
    const firstBurst = 100 - first.target.hp;
    expect(firstBurst).toBe(32);

    const second = castCinder();
    advanceUntil(second.world, () => second.world.cinderFields.size > 0, 60);
    const secondBurst = 100 - second.target.hp;
    expect(secondBurst).toBe(32);

    const twoCastBurst = firstBurst + secondBurst;
    expect(twoCastBurst).toBe(64);
    expect(twoCastBurst).toBeLessThan(100);
    expect(100 - twoCastBurst).toBe(36);
    expect(first.target.alive).toBe(true);
    expect(second.target.alive).toBe(true);
  });

  it('Heavy x1.2 burst is 38.4 and Glass x2 burst is 64', () => {
    const heavy = castCinder({ runes: ['heavy-shot'] });
    const heavySnapshot = firstProjectileSnapshot(heavy.world);
    expect(heavySnapshot.damage).toBeCloseTo(12 * 1.2, 6);
    expect(heavySnapshot.expiryAoeDamage).toBeCloseTo(20 * 1.2, 6);
    advanceUntil(heavy.world, () => heavy.world.cinderFields.size > 0, 60);
    expect(heavy.target.hp).toBeCloseTo(100 - 38.4, 5);
    expect(heavy.target.hp).toBeCloseTo(61.6, 5);

    const glass = castCinder({ runes: ['glass-archmage'] });
    const glassSnapshot = firstProjectileSnapshot(glass.world);
    expect(glassSnapshot.damage).toBeCloseTo(12 * 2, 6);
    expect(glassSnapshot.expiryAoeDamage).toBeCloseTo(20 * 2, 6);
    advanceUntil(glass.world, () => glass.world.cinderFields.size > 0, 60);
    expect(glass.target.hp).toBeCloseTo(100 - 64, 5);
    expect(glass.target.hp).toBe(36);
  });

  it('Glass x Overcharge burst is 96, leaving a 100 HP target alive at 4 HP', () => {
    const { world, target } = castCinder({
      runes: ['glass-archmage', 'overcharge'],
      idleTicks: 46, // Overcharge ready after 1.5 s without LMB.
    });
    const snapshot = firstProjectileSnapshot(world);
    // Combined multiplier 2 x 1.5 = 3.
    expect(snapshot.damage).toBeCloseTo(12 * 3, 6);
    expect(snapshot.expiryAoeDamage).toBeCloseTo(20 * 3, 6);
    expect(snapshot.damage + snapshot.expiryAoeDamage).toBeCloseTo(96, 6);

    advanceUntil(world, () => world.cinderFields.size > 0, 60);
    expect(target.hp).toBeCloseTo(4, 5);
    expect(target.hp).toBe(4);
    expect(target.alive).toBe(true);
  });

  it('documents accepted residual: Glass x Overcharge x Catalyst Surge burst is 124.8 (~125)', () => {
    // Owner chose option A only; the triple-stack burst above 100 HP is an
    // accepted residual recorded in the FEAT-013 ticket.
    const { world, target } = castCinder({
      runes: ['glass-archmage', 'overcharge', 'catalyst-surge'],
      idleTicks: 46,
      primeCatalystSurge: true,
      targetVitalityStone: true,
    });
    const snapshot = firstProjectileSnapshot(world);
    // Combined multiplier 2 x 1.5 x 1.3 = 3.9.
    expect(snapshot.damage).toBeCloseTo(12 * 3.9, 6);
    expect(snapshot.expiryAoeDamage).toBeCloseTo(20 * 3.9, 6);
    const burst = snapshot.damage + snapshot.expiryAoeDamage;
    expect(burst).toBeCloseTo(124.8, 6);
    expect(burst).toBeGreaterThan(100);

    advanceUntil(world, () => world.cinderFields.size > 0, 60);
    // Target has Vitality Stone (200 Max HP) so the residual burst is measurable.
    expect(target.hp).toBeCloseTo(200 - 124.8, 5);
    expect(target.hp).toBeCloseTo(75.2, 5);
    expect(target.alive).toBe(true);
  });

  it('keeps field radius, 1 s duration, 2 x 0.5 s tick timing, and max-range detonation unchanged', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const caster = world.addPlayer('caster', { x: 0, y: 0 });
    const target = world.addPlayer('target', { x: 660, y: 0 });
    world.setLmbSpell(caster.id, 'cinder-bomb');
    world.enqueueInput(caster.id, pressLmb(0, 1000, 0));
    world.step();

    const spawned = waitForField(world);
    expect(spawned).toHaveLength(1);
    const field = spawned[0];
    expect(field).toBeDefined();
    if (field === undefined) return;

    expect(field.ownerId).toBe(caster.id);
    expect(field.x).toBeCloseTo(560, 3);
    expect(field.y).toBeCloseTo(0, 6);
    expect(field.radius).toBe(120);
    expect(field.radius).toBe(CINDER.expiryAoeRadius);
    expect(field.damage).toBe(10);
    expect(field.maxTicks).toBe(2);
    expect(field.tickIntervalSec).toBe(0.5);
    expect(field.ticksDone).toBe(0);
    const spawnNow = world.now;
    expect(field.nextTickAt).toBeCloseTo(spawnNow + 0.5, 6);
    expect(field.expiresAt).toBeCloseTo(spawnNow + 1.0, 6);

    // Max-range explosion is 20; ticks are 10 at +0.5 s and +1.0 s.
    expect(target.hp).toBe(80);
    stepMany(world, 14);
    expect(target.hp).toBe(80);
    stepMany(world, 1);
    expect(target.hp).toBe(70);
    expect(fields(world)).toHaveLength(1);
    stepMany(world, 14);
    expect(target.hp).toBe(70);
    stepMany(world, 1);
    expect(target.hp).toBe(60);
    expect(world.cinderFields.size).toBe(0);
  });

  it('keeps field trigger points: direct hit, wall expiry, and Boomerang return (owner immune)', () => {
    // Direct hit: field at the impact point, 12 direct + 20 explosion, then 2 x 10 ticks.
    const direct = castCinder({ targetX: 200 });
    const directFields = waitForField(direct.world);
    expect(directFields).toHaveLength(1);
    expect(directFields[0]?.x).toBeCloseTo(166, 3);
    expect(direct.target.hp).toBe(68);
    stepMany(direct.world, 15);
    expect(direct.target.hp).toBe(58);
    stepMany(direct.world, 15);
    expect(direct.target.hp).toBe(48);
    expect(direct.world.cinderFields.size).toBe(0);

    // Wall expiry: field at the wall contact point, explosion 20.
    const wallWorld = new World({ seed: 1, mapData: wallMap(250) });
    const wallCaster = wallWorld.addPlayer('caster', { x: 0, y: 0 });
    const wallTarget = wallWorld.addPlayer('target', { x: 180, y: 80 });
    wallWorld.setLmbSpell(wallCaster.id, 'cinder-bomb');
    wallWorld.enqueueInput(wallCaster.id, pressLmb(0, 1000, 0));
    wallWorld.step();
    const wallFields = waitForField(wallWorld);
    expect(wallFields).toHaveLength(1);
    expect(wallFields[0]?.x).toBeCloseTo(224, 1);
    expect(wallWorld.projectiles.size).toBe(0);
    expect(wallTarget.hp).toBe(80);
    stepMany(wallWorld, 30);
    expect(wallTarget.hp).toBe(60);
    expect(wallWorld.cinderFields.size).toBe(0);

    // Boomerang return: no outbound field; field at spatial origin; owner immune.
    const boom = new World({ seed: 1, mapData: OPEN_MAP });
    const boomCaster = boom.addPlayer('caster', { x: 0, y: 0 });
    const nearOrigin = boom.addPlayer('near', { x: 0, y: 130 });
    boom.setLmbSpell(boomCaster.id, 'cinder-bomb');
    expect(boom.grantRune(boomCaster.id, 'boomerang-arc')).toBe(true);
    boom.enqueueInput(boomCaster.id, pressLmb(0, 1000, 0));
    boom.step();
    stepMany(boom, 40);
    expect(boom.cinderFields.size).toBe(0);
    expect(boom.projectiles.size).toBe(1);
    expect(nearOrigin.hp).toBe(100);

    const boomFields = waitForField(boom);
    expect(boomFields).toHaveLength(1);
    expect(boomFields[0]?.x).toBeCloseTo(0, 3);
    expect(boomFields[0]?.y).toBeCloseTo(0, 3);
    expect(boomFields[0]?.radius).toBe(120);
    expect(nearOrigin.hp).toBe(80); // 20 explosion at origin
    expect(boomCaster.hp).toBe(100); // Owner immune to the explosion.
    stepMany(boom, 15);
    expect(nearOrigin.hp).toBe(70);
    expect(boomCaster.hp).toBe(100); // Owner immune to field ticks too.
    stepMany(boom, 15);
    expect(nearOrigin.hp).toBe(60);
    expect(boomCaster.hp).toBe(100);
    expect(boom.cinderFields.size).toBe(0);
  });

  it('has no stale "/ 3" divisor or "22 + 30" burst references in RULES.md or TUNING.md', () => {
    const rules = readFileSync(
      new URL('../docs/RULES.md', import.meta.url),
      'utf8',
    );
    const tuning = readFileSync(
      new URL('../docs/TUNING.md', import.meta.url),
      'utf8',
    );

    for (const doc of [rules, tuning]) {
      expect(doc).not.toMatch(/expiryAoeDamage\s*\/\s*3(?!\d)/);
      expect(doc).not.toMatch(/\b22\s*\+\s*30\b/);
      expect(doc).not.toMatch(/\b22\s+direct\b/);
      expect(doc).not.toMatch(/\b30\s+explosion\b/);
    }

    // Positive drift checks: the new ruled values are the documented ones.
    expect(rules).toContain('expiryAoeDamage / 2');
    expect(rules).toContain('12 direct + 20 explosion');
    expect(tuning).toContain('cinderFieldDamageDivisor` | 2');
    expect(tuning).toContain('expiryAoeDamage / 2');
    expect(tuning).toContain('12 + 20 on a centred direct hit (32)');
    expect(tuning).toContain('12 + 20 = 32 damage');
    expect(tuning).toContain('| `cinder-bomb` Cinder Bomb | fan (1) | 0 | 12 |');
  });
});
