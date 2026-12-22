import { describe, expect, it } from 'vitest';
import {
  BASE_STATS,
  INPUT_PRESSED,
  SIM_DT_SEC,
  STARTER_MAP,
  createCollider,
  isOpenFloor,
  makeObbVertices,
  vec,
  type InputFrame,
  type MapData,
} from '@spellrune/shared';
import { World } from '../sim/World.js';
import { tryConsumeIcd } from './registry.js';

const OPEN_MAP: MapData = { ...STARTER_MAP, colliders: [], camps: [], sanctums: [] };
const DASH_TICKS = Math.ceil(BASE_STATS.dashDurationSec / SIM_DT_SEC);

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

function castLmb(
  world: World,
  playerId: number,
  aimX: number,
  aimY: number,
  seq = 0,
): void {
  world.enqueueInput(
    playerId,
    input(seq, {
      pressedMask: INPUT_PRESSED.LMB,
      aimX,
      aimY,
    }),
  );
  world.step();
}

function firstProjectile(world: World) {
  const projectile = [...world.projectiles.values()][0];
  expect(projectile).toBeDefined();
  return projectile;
}

describe('Tier 1 stat runes', () => {
  it('applies and reverses dash, regeneration, vision, and Glass Archmage stats', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const player = world.addPlayer('p', { x: 0, y: 0 });

    expect(world.grantRune(player.id, 'long-dash')).toBe(true);
    expect(world.grantRune(player.id, 'efficient-dash')).toBe(true);
    expect(world.grantRune(player.id, 'second-wind')).toBe(true);
    expect(world.grantRune(player.id, 'hawk-eye')).toBe(true);

    expect(player.stats.dashDistance).toBeCloseTo(
      BASE_STATS.dashDistance * 1.4,
      6,
    );
    expect(player.stats.dashStaminaCost).toBeCloseTo(
      BASE_STATS.dashStaminaCost * 0.5,
      6,
    );
    expect(player.stats.dashCooldownSec).toBeCloseTo(
      BASE_STATS.dashCooldownSec * 0.5,
      6,
    );
    expect(player.stats.staminaRegenDelaySec).toBeCloseTo(
      BASE_STATS.staminaRegenDelaySec * 0.5,
      6,
    );
    expect(player.stats.oocDelaySec).toBeCloseTo(BASE_STATS.oocDelaySec * 0.5, 6);
    expect(player.stats.visionMultiplier).toBeCloseTo(1.25, 6);

    world.returnEquippedRunes(player);
    expect(player.stats.dashDistance).toBe(BASE_STATS.dashDistance);
    expect(player.stats.dashStaminaCost).toBe(BASE_STATS.dashStaminaCost);
    expect(player.stats.dashCooldownSec).toBe(BASE_STATS.dashCooldownSec);
    expect(player.stats.visionMultiplier).toBe(1);
    expect(world.runePool.availableCount()).toBe(26);

    expect(world.grantRune(player.id, 'glass-archmage')).toBe(true);
    expect(player.maxHp).toBe(50);
    expect(player.hp).toBe(50);
    expect(player.stats.lmbDamageMultiplier).toBeCloseTo(2, 6);
    expect(player.stats.projectileSizeMultiplier).toBeCloseTo(2, 6);
    world.returnEquippedRunes(player);
    expect(player.maxHp).toBe(100);
    expect(player.hp).toBe(100);
    expect(world.runePool.availableCount()).toBe(26);
  });
});

describe('centralized ICD gate', () => {
  it('rejects triggers before the cooldown expires and accepts after it', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const player = world.addPlayer('p', { x: 0, y: 0 });
    expect(tryConsumeIcd(player, 'sticky-fuse', 3.0, 1.0)).toBe(true);
    expect(tryConsumeIcd(player, 'sticky-fuse', 3.0, 3.3)).toBe(false);
    expect(tryConsumeIcd(player, 'sticky-fuse', 3.0, 4.0)).toBe(true);
  });
});

describe('Tier 1 cast runes', () => {
  it("applies Sniper's Lens and Heavy Shot snapshot modifiers", () => {
    const sniperWorld = new World({ seed: 1, mapData: OPEN_MAP });
    const sniper = sniperWorld.addPlayer('s', { x: 0, y: 0 });
    sniperWorld.grantRune(sniper.id, 'snipers-lens');
    castLmb(sniperWorld, sniper.id, 1000, 0);
    const sniperShot = firstProjectile(sniperWorld);
    expect(sniperShot.snapshot.speed).toBeCloseTo(720 * 1.4, 6);
    expect(sniperShot.snapshot.maxRange).toBeCloseTo(700 * 1.4, 5);
    expect(sniperShot.snapshot.radius).toBeCloseTo(12 * 0.75, 6);
    expect(sniperShot.snapshot.damage).toBe(18);

    const heavyWorld = new World({ seed: 1, mapData: OPEN_MAP });
    const heavy = heavyWorld.addPlayer('h', { x: 0, y: 0 });
    heavyWorld.grantRune(heavy.id, 'heavy-shot');
    castLmb(heavyWorld, heavy.id, 1000, 0);
    const heavyShot = firstProjectile(heavyWorld);
    expect(heavyShot.snapshot.speed).toBeCloseTo(720 * 0.75, 6);
    expect(heavyShot.snapshot.damage).toBeCloseTo(18 * 1.2, 6);
    expect(heavyShot.snapshot.knockback).toBeCloseTo(60 * 1.5, 6);
    expect(heavyShot.snapshot.radius).toBe(12);
  });

  it('Boomerang + Cinder Bomb returns to its origin, skips outbound detonation, and detonates at origin', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const caster = world.addPlayer('caster', { x: 0, y: 0 });
    const nearOrigin = world.addPlayer('near', { x: 0, y: 130 });
    const beyondRange = world.addPlayer('far', { x: 580, y: 80 });
    world.setLmbSpell(caster.id, 'cinder-bomb');
    world.grantRune(caster.id, 'boomerang-arc');

    castLmb(world, caster.id, 1000, 0);
    stepMany(world, 40); // past outbound max range, before return completes
    expect(beyondRange.hp).toBe(100);
    expect(world.projectiles.size).toBe(1);

    stepMany(world, 60);
    // Origin explosion (30) plus both Cinder field ticks (2 x 10).
    expect(nearOrigin.hp).toBe(50);
    expect(beyondRange.hp).toBe(100);
    expect(world.projectiles.size).toBe(0);
  });

  it('Ricochet bounces once and adds +20% direct damage on the bounce', () => {
    const wall = createCollider(
      'bounce-wall',
      'pillar',
      makeObbVertices(vec(300, 0), 12, 100, 0),
    );
    const map: MapData = { ...STARTER_MAP, colliders: [wall] };
    const world = new World({ seed: 1, mapData: map });
    const attacker = world.addPlayer('attacker', { x: 0, y: 0 });
    const target = world.addPlayer('target', { x: -150, y: 0 });
    world.grantRune(attacker.id, 'ricochet');

    castLmb(world, attacker.id, 1000, 0);
    stepMany(world, 40);

    expect(target.hp).toBeCloseTo(100 - 18 * 1.2, 5);
    expect(world.projectiles.size).toBe(0);
  });

  it('Phase Stride dashes through thin walls to the far edge while thick walls still clamp', () => {
    const thinWall = createCollider(
      'thin-wall',
      'sanctum-wall',
      makeObbVertices(vec(200, 0), 100, 12, Math.PI / 2),
    );
    const thinMap: MapData = { ...STARTER_MAP, colliders: [thinWall] };
    const thinWorld = new World({ seed: 1, mapData: thinMap });
    const strider = thinWorld.addPlayer('strider', { x: 0, y: 0 });
    thinWorld.grantRune(strider.id, 'phase-stride');
    thinWorld.enqueueInput(
      strider.id,
      input(0, { pressedMask: INPUT_PRESSED.DASH, aimX: 1000, aimY: 0 }),
    );
    stepMany(thinWorld, DASH_TICKS);
    expect(strider.x).toBeGreaterThanOrEqual(212 + 20 - 0.01);

    const thickWall = createCollider(
      'thick-wall',
      'pillar',
      makeObbVertices(vec(200, 0), 40, 30, 0),
    );
    const thickMap: MapData = { ...STARTER_MAP, colliders: [thickWall] };
    const thickWorld = new World({ seed: 1, mapData: thickMap });
    const blocked = thickWorld.addPlayer('blocked', { x: 0, y: 0 });
    thickWorld.grantRune(blocked.id, 'phase-stride');
    thickWorld.enqueueInput(
      blocked.id,
      input(0, { pressedMask: INPUT_PRESSED.DASH, aimX: 1000, aimY: 0 }),
    );
    stepMany(thickWorld, DASH_TICKS);
    expect(blocked.x).toBeLessThanOrEqual(160 - 20 + 0.01);
  });

  it('Phase Stride exits a shallow-angle thin wall contact with a bounded push', () => {
    const thinWall = createCollider(
      'shallow-thin-wall',
      'sanctum-wall',
      makeObbVertices(vec(150, 0), 300, 12, 0),
    );
    const map: MapData = { ...STARTER_MAP, colliders: [thinWall] };
    const world = new World({ seed: 1, mapData: map });
    // Starts just above the wall's inflated top clearance plane
    // (y = 12 + radius); the dash then dips shallowly into the wall.
    const start = { x: -120, y: 33 };
    expect(isOpenFloor(map, start, BASE_STATS.radius)).toBe(true);
    const strider = world.addPlayer('strider', start);
    world.grantRune(strider.id, 'phase-stride');
    const angle = -0.03;
    world.enqueueInput(
      strider.id,
      input(0, {
        pressedMask: INPUT_PRESSED.DASH,
        moveX: Math.cos(angle),
        moveY: Math.sin(angle),
      }),
    );
    world.step();

    const expectedStep =
      (BASE_STATS.dashDistance / BASE_STATS.dashDurationSec) * SIM_DT_SEC;
    const displacement = Math.hypot(strider.x - start.x, strider.y - start.y);
    // The old repeated +1 push loop lurched hundreds of units along the
    // shallow dash direction before clearing the wall.
    expect(displacement).toBeLessThan(expectedStep + 2 * BASE_STATS.radius + 10);
    expect(strider.y).toBeCloseTo(-(12 + BASE_STATS.radius), 2);
    expect(strider.x).toBeCloseTo(
      start.x + expectedStep * Math.cos(angle),
      4,
    );
    expect(
      isOpenFloor(map, { x: strider.x, y: strider.y }, BASE_STATS.radius),
    ).toBe(true);
    expect(strider.dashRemaining).toBeCloseTo(
      BASE_STATS.dashDistance - displacement,
      4,
    );
  });

  it('Vampiric Spark heals 10% of direct-hit damage with no ICD', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const attacker = world.addPlayer('attacker', { x: 0, y: 0 });
    const target = world.addPlayer('target', { x: 150, y: 0 });
    world.setLmbSpell(attacker.id, 'flame-wave');
    attacker.hp = 50;
    attacker.lastDamageAt = world.now;
    world.grantRune(attacker.id, 'vampiric-spark');

    castLmb(world, attacker.id, 1000, 0);
    let guard = 0;
    while (target.hp === 100 && guard < 30) {
      world.step(SIM_DT_SEC);
      guard += 1;
    }
    expect(target.hp).toBe(88);
    expect(attacker.hp).toBeCloseTo(50 + 12 * 0.1, 5);
    const firstHitAt = world.now;

    // A second hit within the old 0.5 s ICD heals in full.
    stepMany(world, 4);
    castLmb(world, attacker.id, 1000, 0, 1);
    guard = 0;
    while (target.hp === 88 && guard < 30) {
      world.step(SIM_DT_SEC);
      guard += 1;
    }
    expect(world.now - firstHitAt).toBeLessThan(0.5);
    expect(target.hp).toBe(76);
    expect(attacker.hp).toBeCloseTo(50 + 12 * 0.1 * 2, 5);
    expect(attacker.icds.has('vampiric-spark')).toBe(false);
  });

  it('Vampiric Spark heals from explosion/hazard player damage and all mob damage, with guards', () => {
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
    const attacker = world.addPlayer('attacker', { x: 0, y: 0 });
    const target = world.addPlayer('target', { x: 120, y: 0 });
    attacker.hp = 50;
    attacker.lastDamageAt = world.now;
    world.grantRune(attacker.id, 'vampiric-spark');

    expect(world.applyDamage(target.id, 30, attacker.id, 'explosion')).toBe(30);
    expect(attacker.hp).toBeCloseTo(53, 5);
    expect(world.applyDamage(target.id, 10, attacker.id, 'hazard')).toBe(10);
    expect(attacker.hp).toBeCloseTo(54, 5);
    expect(world.applyDamageToMob(wisp.id, 0, attacker.id, 'direct')).toBe(0);
    expect(attacker.hp).toBeCloseTo(54, 5);

    expect(world.applyDamageToMob(wisp.id, 20, attacker.id, 'direct')).toBe(20);
    expect(attacker.hp).toBeCloseTo(56, 5);
    expect(world.applyDamageToMob(wisp.id, 10, attacker.id, 'explosion')).toBe(10);
    expect(attacker.hp).toBeCloseTo(57, 5);
    expect(world.applyDamageToMob(wisp.id, 10, attacker.id, 'hazard')).toBe(10);
    expect(attacker.hp).toBeCloseTo(58, 5);
    expect(attacker.icds.has('vampiric-spark')).toBe(false);

    attacker.hp = 99.5;
    expect(world.applyDamageToMob(wisp.id, 10, attacker.id, 'direct')).toBe(10);
    expect(attacker.hp).toBe(100);

    attacker.hp = 0;
    attacker.alive = false;
    expect(world.applyDamageToMob(wisp.id, 10, attacker.id, 'direct')).toBe(10);
    expect(attacker.hp).toBe(0);
  });
});
