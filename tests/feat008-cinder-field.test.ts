import { describe, expect, it } from 'vitest';
import {
  INPUT_PRESSED,
  LMB_SPELLS,
  SIM_DT_SEC,
  STARTER_MAP,
  createCollider,
  makeObbVertices,
  vec,
  type InputFrame,
  type MapData,
} from '@spellrune/shared';
import { World } from '../packages/server/src/sim/World.js';

const OPEN_MAP: MapData = {
  ...STARTER_MAP,
  colliders: [],
  camps: [],
  sanctums: [],
};

/**
 * Agreed FEAT-008 simulation API. Declared locally so the tests can report a
 * clean missing-behaviour assertion (world.cinderFields === undefined) before
 * the feature is implemented.
 */
interface CinderFieldView {
  readonly id: number;
  readonly ownerId: number;
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly damage: number;
  nextTickAt: number;
  ticksDone: number;
  readonly maxTicks: number;
  readonly tickIntervalSec: number;
  readonly expiresAt: number;
}

type WorldWithCinderFields = World & {
  cinderFields?: Map<number, CinderFieldView>;
};

function rawFields(world: World): Map<number, CinderFieldView> | undefined {
  return (world as WorldWithCinderFields).cinderFields;
}

function fieldMap(world: World): Map<number, CinderFieldView> {
  const map = rawFields(world);
  expect(map).toBeInstanceOf(Map);
  if (!(map instanceof Map)) {
    throw new Error('world.cinderFields is not initialised');
  }
  return map as Map<number, CinderFieldView>;
}

function fields(world: World): CinderFieldView[] {
  return [...fieldMap(world).values()].sort((a, b) => a.id - b.id);
}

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

function hasField(world: World): boolean {
  return (rawFields(world)?.size ?? 0) > 0;
}

function waitForField(world: World, maxTicks = 120): CinderFieldView[] {
  // Fail immediately with the missing-API assertion when the feature is absent
  // instead of silently looping until the spawn timeout.
  fieldMap(world);
  advanceUntil(world, () => hasField(world), maxTicks);
  const spawned = fields(world);
  expect(spawned.length).toBeGreaterThan(0);
  return spawned;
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

function wallMap(centerX: number): MapData {
  const wall = createCollider(
    'test-wall',
    'pillar',
    makeObbVertices(vec(centerX, 0), 12, 100, 0),
  );
  return { ...STARTER_MAP, colliders: [wall] };
}

describe('FEAT-008 Cinder Bomb lingering field: detonation points', () => {
  it('max-range detonation spawns a field at the end of the path with 120 radius, 2 ticks, and 10 damage per tick', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const caster = world.addPlayer('caster', { x: 0, y: 0 });
    const target = world.addPlayer('target', { x: 660, y: 0 });
    world.setLmbSpell(caster.id, 'cinder-bomb');
    castLmb(world, caster.id, 1000, 0);

    const spawned = waitForField(world);
    expect(spawned).toHaveLength(1);
    const field = spawned[0];
    expect(field).toBeDefined();
    if (field === undefined) return;

    expect(field.ownerId).toBe(caster.id);
    expect(field.x).toBeCloseTo(560, 3);
    expect(field.y).toBeCloseTo(0, 6);
    expect(field.radius).toBeCloseTo(
      LMB_SPELLS['cinder-bomb'].expiryAoeRadius,
      6,
    );
    expect(field.radius).toBe(120);
    expect(field.damage).toBe(10);
    expect(field.maxTicks).toBe(2);
    expect(field.tickIntervalSec).toBe(0.5);
    expect(field.ticksDone).toBe(0);

    const spawnNow = world.now;
    expect(spawnNow).toBeCloseTo(35 / 30, 2);
    expect(field.nextTickAt).toBeCloseTo(spawnNow + 0.5, 6);
    expect(field.expiresAt).toBeCloseTo(spawnNow + 1.0, 6);

    // The max-range explosion already hit the target once (20).
    expect(target.hp).toBe(80);
    stepMany(world, 14); // just before +0.5 s
    expect(target.hp).toBe(80);
    stepMany(world, 1); // +0.5 s tick
    expect(target.hp).toBe(70);
    expect(fields(world)).toHaveLength(1);
    stepMany(world, 14); // just before +1.0 s
    expect(target.hp).toBe(70);
    stepMany(world, 1); // +1.0 s tick, then cleanup
    expect(target.hp).toBe(60);
    expect(fieldMap(world).size).toBe(0);

    stepMany(world, 20);
    expect(target.hp).toBe(60);
    expect(fieldMap(world).size).toBe(0);
  });

  it('direct-hit detonation spawns a field at the hit point and the target takes direct + explosion + field ticks', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const caster = world.addPlayer('caster', { x: 0, y: 0 });
    const target = world.addPlayer('target', { x: 200, y: 0 });
    world.setLmbSpell(caster.id, 'cinder-bomb');
    castLmb(world, caster.id, 1000, 0);

    const spawned = waitForField(world);
    expect(spawned).toHaveLength(1);
    const field = spawned[0];
    expect(field).toBeDefined();
    if (field === undefined) return;

    // Contact at target.x - (target.radius + projectile.radius) = 166.
    expect(field.x).toBeCloseTo(166, 3);
    expect(field.y).toBeCloseTo(0, 6);
    expect(field.radius).toBe(120);
    expect(target.hp).toBe(68); // 100 - 12 direct - 20 explosion

    stepMany(world, 15);
    expect(target.hp).toBe(58);
    stepMany(world, 15);
    expect(target.hp).toBe(48);
    expect(fieldMap(world).size).toBe(0);
  });

  it('wall-expiry detonation spawns a field at the wall contact point', () => {
    const world = new World({ seed: 1, mapData: wallMap(250) });
    const caster = world.addPlayer('caster', { x: 0, y: 0 });
    const target = world.addPlayer('target', { x: 180, y: 80 });
    world.setLmbSpell(caster.id, 'cinder-bomb');
    castLmb(world, caster.id, 1000, 0);

    const spawned = waitForField(world);
    expect(spawned).toHaveLength(1);
    const field = spawned[0];
    expect(field).toBeDefined();
    if (field === undefined) return;

    // Wall near face is x = 250 - 12 = 238; projectile centre contact at 224.
    expect(field.x).toBeCloseTo(224, 1);
    expect(field.y).toBeCloseTo(0, 6);
    expect(world.projectiles.size).toBe(0);
    expect(target.hp).toBe(80); // 100 - 20 explosion

    stepMany(world, 15);
    expect(target.hp).toBe(70);
    stepMany(world, 15);
    expect(target.hp).toBe(60);
    expect(fieldMap(world).size).toBe(0);
  });

  it('Boomerang Arc returning Cinder spawns a field at the spatial origin, not at outbound max range', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const caster = world.addPlayer('caster', { x: 0, y: 0 });
    const nearOrigin = world.addPlayer('near', { x: 0, y: 130 });
    world.setLmbSpell(caster.id, 'cinder-bomb');
    world.grantRune(caster.id, 'boomerang-arc');
    castLmb(world, caster.id, 1000, 0);

    // Past outbound max range (tick 35) and mid-return (tick 41).
    stepMany(world, 40);
    expect(fieldMap(world).size).toBe(0);
    expect(world.projectiles.size).toBe(1);
    expect(nearOrigin.hp).toBe(100);

    const spawned = waitForField(world);
    expect(spawned).toHaveLength(1);
    const field = spawned[0];
    expect(field).toBeDefined();
    if (field === undefined) return;

    expect(field.x).toBeCloseTo(0, 3);
    expect(field.y).toBeCloseTo(0, 3);
    expect(field.ownerId).toBe(caster.id);
    expect(world.projectiles.size).toBe(0);
    expect(nearOrigin.hp).toBe(80); // 20 explosion at origin

    stepMany(world, 14);
    expect(nearOrigin.hp).toBe(80);
    stepMany(world, 1);
    expect(nearOrigin.hp).toBe(70);
    stepMany(world, 14);
    expect(nearOrigin.hp).toBe(70);
    stepMany(world, 1);
    expect(nearOrigin.hp).toBe(60);
    expect(fieldMap(world).size).toBe(0);
  });

  it('Boomerang return hitting an enemy detonates and spawns the field at the hit point', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const caster = world.addPlayer('caster', { x: 0, y: 0 });
    world.setLmbSpell(caster.id, 'cinder-bomb');
    world.grantRune(caster.id, 'boomerang-arc');
    castLmb(world, caster.id, 1000, 0);

    // Outbound has already passed x = 400 (projectile at x = 480 on tick 30).
    stepMany(world, 30);
    const enemy = world.addPlayer('enemy', { x: 400, y: 0 });
    expect(enemy.hp).toBe(100);

    const spawned = waitForField(world);
    expect(spawned).toHaveLength(1);
    const field = spawned[0];
    expect(field).toBeDefined();
    if (field === undefined) return;

    // Moving left, first contact at enemy.x + (enemy.radius + projectile.radius).
    expect(field.x).toBeCloseTo(434, 1);
    expect(field.y).toBeCloseTo(0, 6);
    expect(fieldMap(world).size).toBe(1);
    expect(world.projectiles.size).toBe(0);
    expect(enemy.hp).toBe(68); // 100 - 12 direct - 20 explosion

    stepMany(world, 15);
    expect(enemy.hp).toBe(58);
    stepMany(world, 15);
    expect(enemy.hp).toBe(48);
    expect(fieldMap(world).size).toBe(0);
  });

  it('Boomerang return hitting a wall detonates and spawns the field at the wall contact point', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const caster = world.addPlayer('caster', { x: 0, y: 0 });
    const waller = world.addPlayer('waller', { x: -200, y: 0 });
    world.setLmbSpell(caster.id, 'cinder-bomb');
    world.grantRune(caster.id, 'boomerang-arc');
    world.setRmbSpell(waller.id, 'runic-wall');
    castLmb(world, caster.id, 1000, 0);

    // Projectile is outbound at x = 160 (past the wall plane x = 60); place a
    // Runic Wall behind it so it is only present on the return leg.
    stepMany(world, 9);
    world.enqueueInput(
      waller.id,
      input(0, { pressedMask: INPUT_PRESSED.RMB, aimX: 300, aimY: 0 }),
    );
    world.step();
    expect(world.runicWalls.size).toBe(1);
    const wall = [...world.runicWalls.values()][0];
    expect(wall).toBeDefined();
    expect(wall?.center.x).toBeCloseTo(60, 3);

    // Still returning (tick 36, x = 544); no outbound detonation.
    stepMany(world, 25);
    expect(fieldMap(world).size).toBe(0);
    expect(world.projectiles.size).toBe(1);

    const spawned = waitForField(world);
    expect(spawned).toHaveLength(1);
    const field = spawned[0];
    expect(field).toBeDefined();
    if (field === undefined) return;

    // Vertical wall at x = 60 with half-thickness 12; contact centre x = 60 + 12 + 14 = 86.
    expect(field.x).toBeCloseTo(86, 1);
    expect(field.y).toBeCloseTo(0, 6);
    expect(fieldMap(world).size).toBe(1);
    expect(world.projectiles.size).toBe(0);

    stepMany(world, 30);
    expect(fieldMap(world).size).toBe(0);
  });
});

describe('FEAT-008 Cinder field damage, scaling, and hazard semantics', () => {
  it('Ghost Shot Cinder field has half damage (5 per tick) and still ticks twice', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const caster = world.addPlayer('caster', { x: 0, y: 0 });
    world.setLmbSpell(caster.id, 'cinder-bomb');
    world.grantRune(caster.id, 'ghost-shot');
    castLmb(world, caster.id, 1000, 0);

    const first = waitForField(world);
    expect(first).toHaveLength(1);
    expect(first[0]?.damage).toBe(10);

    // Ghost copy detonates 0.5 s after the original (tick 50).
    advanceUntil(
      world,
      () => (rawFields(world)?.size ?? 0) >= 2,
      120,
    );
    const both = fields(world);
    expect(both).toHaveLength(2);
    const ghostField = both.find((field) => field.damage === 5);
    expect(ghostField).toBeDefined();
    if (ghostField === undefined) return;

    expect(ghostField.ownerId).toBe(caster.id);
    expect(ghostField.radius).toBe(120);
    expect(ghostField.maxTicks).toBe(2);
    expect(ghostField.tickIntervalSec).toBe(0.5);
    expect(ghostField.expiresAt).toBeCloseTo(world.now + 1.0, 6);

    // Let the original field finish (tick 65); only the ghost field remains.
    stepMany(world, 15);
    const remaining = fields(world);
    expect(remaining).toHaveLength(1);
    expect(remaining[0]?.damage).toBe(5);

    // Target added after earlier ticks, so only the ghost field's last tick
    // at +1.0 s (tick 80) can hit it.
    const target = world.addPlayer('target', { x: 560, y: 100 });
    stepMany(world, 14);
    expect(target.hp).toBe(100);
    stepMany(world, 1);
    expect(target.hp).toBe(95);
    expect(fieldMap(world).size).toBe(0);
  });

  it('field tick damage scales with the cast expiryAoeDamage (Heavy Shot: 12 per tick)', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const caster = world.addPlayer('caster', { x: 0, y: 0 });
    const target = world.addPlayer('target', { x: 660, y: 0 });
    world.setLmbSpell(caster.id, 'cinder-bomb');
    world.grantRune(caster.id, 'heavy-shot');
    castLmb(world, caster.id, 1000, 0);

    const spawned = waitForField(world);
    expect(spawned).toHaveLength(1);
    const field = spawned[0];
    expect(field).toBeDefined();
    if (field === undefined) return;

    expect(field.damage).toBe(12); // round(20 * 1.2 / 2)
    expect(field.radius).toBe(120);
    expect(field.maxTicks).toBe(2);
    expect(target.hp).toBe(76); // 100 - 24 explosion

    stepMany(world, 15);
    expect(target.hp).toBe(64);
    stepMany(world, 15);
    expect(target.hp).toBe(52);
    expect(fieldMap(world).size).toBe(0);
  });

  it('owner standing inside their own Cinder field takes no tick damage', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const caster = world.addPlayer('caster', { x: 0, y: 0 });
    world.addPlayer('victim', { x: 80, y: 0 });
    world.setLmbSpell(caster.id, 'cinder-bomb');
    castLmb(world, caster.id, 1000, 0);

    const spawned = waitForField(world, 60);
    expect(spawned).toHaveLength(1);
    const field = spawned[0];
    expect(field).toBeDefined();
    if (field === undefined) return;

    expect(field.x).toBeCloseTo(46, 2);
    expect(
      Math.hypot(caster.x - field.x, caster.y - field.y),
    ).toBeLessThanOrEqual(field.radius + caster.stats.radius);
    expect(caster.hp).toBe(100);

    stepMany(world, 30);
    expect(caster.hp).toBe(100);
    expect(fieldMap(world).size).toBe(0);
  });

  it('respawn protection and post-Counter invulnerability negate field ticks', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const caster = world.addPlayer('caster', { x: 0, y: 0 });
    const protectedTarget = world.addPlayer('protected', { x: 560, y: 100 });
    const invulnerableTarget = world.addPlayer('invulnerable', {
      x: 560,
      y: -100,
    });
    protectedTarget.protectedUntil = 10;
    invulnerableTarget.counterInvulnerableUntil = 10;
    world.setLmbSpell(caster.id, 'cinder-bomb');
    castLmb(world, caster.id, 1000, 0);

    const spawned = waitForField(world);
    expect(spawned).toHaveLength(1);
    expect(protectedTarget.hp).toBe(100);
    expect(invulnerableTarget.hp).toBe(100);

    stepMany(world, 30);
    expect(protectedTarget.hp).toBe(100);
    expect(invulnerableTarget.hp).toBe(100);
    expect(fieldMap(world).size).toBe(0);
  });

  it('field hazard ticks are not absorbed by an open Counter window (window unchanged, no blast)', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const caster = world.addPlayer('caster', { x: 0, y: 0 });
    world.setLmbSpell(caster.id, 'cinder-bomb');
    castLmb(world, caster.id, 1000, 0);

    waitForField(world);
    const defender = world.addPlayer('defender', { x: 560, y: 100 });
    world.setRmbSpell(defender.id, 'counter');
    world.enqueueInput(
      defender.id,
      input(0, { pressedMask: INPUT_PRESSED.RMB, aimX: 1000, aimY: 100 }),
    );
    world.step();
    expect(defender.counterUntil).toBeGreaterThan(world.now);
    const counterUntil = defender.counterUntil;
    expect(defender.hp).toBe(100);

    // First field tick at +0.5 s (tick 50) while the window is still open:
    // hazards are ignored by the absorb window but still deal their damage.
    stepMany(world, 14);
    expect(world.now).toBeCloseTo(50 / 30, 6);
    expect(defender.hp).toBe(90);
    expect(defender.counterUntil).toBe(counterUntil);
    expect(defender.counterInvulnerableUntil).toBe(0);
    expect(caster.hp).toBe(100);

    // Window expires at 1.2 + 0.75 = 1.95 s (before the +1.0 s tick at 2.17 s).
    stepMany(world, 15);
    expect(world.now).toBeCloseTo(65 / 30, 6);
    expect(defender.hp).toBe(80);
    expect(fieldMap(world).size).toBe(0);
  });

  it('field hazard ticks do not attach Sticky Fuse', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const caster = world.addPlayer('caster', { x: 0, y: 0 });
    const target = world.addPlayer('target', { x: 660, y: 0 });
    world.setLmbSpell(caster.id, 'cinder-bomb');
    world.grantRune(caster.id, 'sticky-fuse');
    castLmb(world, caster.id, 1000, 0);

    waitForField(world);
    expect(world.fuses.size).toBe(0);
    expect(target.hp).toBe(80);

    stepMany(world, 15);
    expect(target.hp).toBe(70);
    expect(world.fuses.size).toBe(0);
    stepMany(world, 15);
    expect(target.hp).toBe(60);
    expect(world.fuses.size).toBe(0);
    expect(fieldMap(world).size).toBe(0);
  });

  it('field hazard ticks grant kill credit to the owner', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const caster = world.addPlayer('caster', { x: 0, y: 0 });
    const target = world.addPlayer('target', { x: 660, y: 0 });
    world.setLmbSpell(caster.id, 'cinder-bomb');
    castLmb(world, caster.id, 1000, 0);

    waitForField(world);
    target.hp = 15;
    stepMany(world, 15);
    expect(target.alive).toBe(true);
    expect(target.hp).toBe(5);
    expect(world.kills.get(caster.id) ?? 0).toBe(0);

    stepMany(world, 15);
    expect(target.alive).toBe(false);
    expect(world.kills.get(caster.id)).toBe(1);
  });

  it('field hazard ticks feed the owner Vampiric Spark', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const caster = world.addPlayer('caster', { x: 0, y: 0 });
    caster.hp = 50;
    caster.lastDamageAt = world.now;
    world.setLmbSpell(caster.id, 'cinder-bomb');
    world.grantRune(caster.id, 'vampiric-spark');
    castLmb(world, caster.id, 1000, 0);

    waitForField(world);
    // Target enters after the detonation explosion so only field ticks damage it.
    const target = world.addPlayer('target', { x: 610, y: 0 });

    stepMany(world, 15);
    expect(target.hp).toBe(90);
    // FEAT-010: 10% of the 10 tick damage heals 1 per field tick.
    expect(caster.hp).toBeCloseTo(51, 5);

    stepMany(world, 15);
    expect(target.hp).toBe(80);
    expect(caster.hp).toBeCloseTo(52, 5);
    expect(fieldMap(world).size).toBe(0);
  });

  it('field ticks damage mobs inside the field', () => {
    const map: MapData = {
      ...OPEN_MAP,
      camps: [
        {
          id: 'test-camp',
          center: { x: 600, y: 0 },
          mobSpawns: [{ x: 600, y: 0 }],
        },
      ],
    };
    const world = new World({ seed: 1, mapData: map });
    const wisp = [...world.mobs.values()][0];
    expect(wisp).toBeDefined();
    if (wisp === undefined) return;
    expect(wisp.kind).toBe('wisp');
    expect(wisp.x).toBe(600);

    const caster = world.addPlayer('caster', { x: 0, y: 0 });
    world.setLmbSpell(caster.id, 'cinder-bomb');
    castLmb(world, caster.id, 1000, 0);

    const spawned = waitForField(world);
    expect(spawned).toHaveLength(1);
    expect(wisp.hp).toBe(40); // 60 - 20 explosion

    stepMany(world, 14);
    expect(wisp.hp).toBe(40);
    stepMany(world, 1);
    expect(wisp.hp).toBe(30);
    stepMany(world, 14);
    expect(wisp.hp).toBe(30);
    stepMany(world, 1);
    expect(wisp.hp).toBe(20);
    expect(fieldMap(world).size).toBe(0);
  });

  it('non-Cinder spells never spawn a Cinder field', () => {
    for (const spellId of ['arcane-bolt', 'flame-wave', 'star-dust'] as const) {
      const world = new World({ seed: 1, mapData: OPEN_MAP });
      const caster = world.addPlayer('caster', { x: 0, y: 0 });
      world.setLmbSpell(caster.id, spellId);
      castLmb(world, caster.id, 1000, 0);
      stepMany(world, 60);
      expect(world.projectiles.size).toBe(0);
      expect(fieldMap(world).size).toBe(0);
    }
  });
});

describe('FEAT-008 same-owner hazard overlap', () => {
  it('same-owner overlapping Cinder fields apply at most one tick per target per tick', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const caster = world.addPlayer('caster', { x: 0, y: 0 });
    const target = world.addPlayer('target', { x: 660, y: 0 });
    world.setLmbSpell(caster.id, 'cinder-bomb');
    world.grantRune(caster.id, 'ghost-shot');
    castLmb(world, caster.id, 1000, 0);

    fieldMap(world);
    advanceUntil(world, () => (rawFields(world)?.size ?? 0) >= 2, 180);
    expect(world.now).toBeCloseTo(50 / 30, 2);
    // By tick 50: original explosion 20, ghost explosion 10, original field tick 10.
    expect(target.hp).toBe(60);

    // Tick 65: original second tick (10) and ghost first tick (5) coincide.
    const before65 = target.hp;
    stepMany(world, 15);
    const drop65 = before65 - target.hp;
    expect([5, 10]).toContain(drop65);
    const remaining = fields(world);
    expect(remaining).toHaveLength(1);
    expect(remaining[0]?.damage).toBe(5);

    // Tick 80: ghost second tick only.
    const before80 = target.hp;
    stepMany(world, 15);
    expect(before80 - target.hp).toBe(5);
    expect(fieldMap(world).size).toBe(0);
  });

  it('same-owner Cinder field and Arcane Trail puddle apply at most one tick per target per tick', () => {
    // Wall centre x = 112 -> projectile contact at x = 86 during tick 6; the
    // Arcane Trail puddle at x = 90 is dropped on the same tick, so both
    // hazards share tick schedule +15/+30.
    const world = new World({ seed: 1, mapData: wallMap(112) });
    const caster = world.addPlayer('caster', { x: 0, y: 0 });
    const target = world.addPlayer('target', { x: 78, y: 58 });
    world.setLmbSpell(caster.id, 'cinder-bomb');
    world.grantRune(caster.id, 'arcane-trail');
    castLmb(world, caster.id, 1000, 0);

    const spawned = waitForField(world, 30);
    expect(world.now).toBeCloseTo(6 / 30, 2);
    expect(spawned).toHaveLength(1);
    expect(spawned[0]?.x).toBeCloseTo(86, 1);
    expect(world.puddles.size).toBe(1);
    expect(target.hp).toBe(80); // 100 - 20 explosion

    stepMany(world, 14); // tick 20: no hazard tick yet
    expect(target.hp).toBe(80);

    const before21 = target.hp;
    stepMany(world, 1); // tick 21: field and puddle both due
    const drop21 = before21 - target.hp;
    expect([6, 10]).toContain(drop21);

    stepMany(world, 14); // tick 35
    expect(target.hp).toBe(before21 - drop21);

    const before36 = target.hp;
    stepMany(world, 1); // tick 36: both due again; field is then removed
    const drop36 = before36 - target.hp;
    expect([6, 10]).toContain(drop36);
    expect(fieldMap(world).size).toBe(0);
    expect(world.puddles.size).toBe(1);

    const before51 = target.hp;
    stepMany(world, 15); // tick 51: puddle tick only
    expect(before51 - target.hp).toBe(6);

    const before66 = target.hp;
    stepMany(world, 15); // tick 66: puddle tick only, then removed
    expect(before66 - target.hp).toBe(6);
    expect(world.puddles.size).toBe(0);
  });
});
