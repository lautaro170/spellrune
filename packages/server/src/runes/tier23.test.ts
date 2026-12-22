import { describe, expect, it } from 'vitest';
import {
  INPUT_PRESSED,
  SIM_DT_SEC,
  STARTER_MAP,
  type InputFrame,
  type MapData,
} from '@spellrune/shared';
import { World } from '../sim/World.js';

const OPEN_MAP: MapData = { ...STARTER_MAP, colliders: [], camps: [], sanctums: [] };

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

function cast(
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

function sortedProjectiles(world: World) {
  return [...world.projectiles.values()].sort((a, b) => a.id - b.id);
}

describe('Tri-Fork, Ghost Shot, and Glass Archmage', () => {
  it('Tri-Fork adds two projectiles, reduces damage, and widens fan spread', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const player = world.addPlayer('p', { x: 0, y: 0 });
    world.grantRune(player.id, 'tri-fork');
    cast(world, player.id, 1000, 0);

    const projectiles = sortedProjectiles(world);
    expect(projectiles).toHaveLength(3);
    for (const projectile of projectiles) {
      expect(projectile.snapshot.damage).toBeCloseTo(18 * 0.6, 6);
    }
    const angles = projectiles.map((projectile) =>
      Math.atan2(projectile.vy, projectile.vx),
    );
    expect(Math.max(...angles) - Math.min(...angles)).toBeCloseTo(0.35, 5);

    const ringWorld = new World({ seed: 1, mapData: OPEN_MAP });
    const ringPlayer = ringWorld.addPlayer('p', { x: 0, y: 0 });
    ringWorld.setLmbSpell(ringPlayer.id, 'star-dust');
    ringWorld.grantRune(ringPlayer.id, 'tri-fork');
    cast(ringWorld, ringPlayer.id, 1000, 0);
    expect(ringWorld.projectiles.size).toBe(8);
  });

  it('Ghost Shot spawns a delayed 50% copy once and never recurses', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const player = world.addPlayer('p', { x: 0, y: 0 });
    world.grantRune(player.id, 'ghost-shot');

    cast(world, player.id, 1000, 0);
    expect(world.projectiles.size).toBe(1);

    stepMany(world, 15);
    const projectiles = sortedProjectiles(world);
    expect(projectiles).toHaveLength(2);
    const ghost = projectiles.find((projectile) => projectile.snapshot.isGhost);
    const original = projectiles.find((projectile) => !projectile.snapshot.isGhost);
    expect(ghost).toBeDefined();
    expect(original).toBeDefined();
    expect(ghost?.snapshot.damage).toBeCloseTo(9, 6);
    expect(original?.snapshot.damage).toBe(18);

    stepMany(world, 90);
    expect(world.projectiles.size).toBe(0);
  });

  it('Glass Archmage halves Max HP and doubles projectile damage and size', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const player = world.addPlayer('p', { x: 0, y: 0 });
    world.grantRune(player.id, 'glass-archmage');
    cast(world, player.id, 1000, 0);

    const projectile = sortedProjectiles(world)[0];
    expect(player.maxHp).toBe(50);
    expect(player.hp).toBe(50);
    expect(projectile?.snapshot.damage).toBe(36);
    expect(projectile?.snapshot.radius).toBe(24);
  });
});

describe('Volatile Overload and Magnetic Pull', () => {
  it('Volatile Overload damages enemies and redirects hostile projectiles outward', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const caster = world.addPlayer('caster', { x: 0, y: 0 });
    const nearby = world.addPlayer('nearby', { x: 100, y: 0 });
    const shooter = world.addPlayer('shooter', { x: -100, y: 0 });
    world.grantRune(caster.id, 'volatile-overload');

    // Shooter fires an Arcane Bolt toward the caster from the left.
    world.enqueueInput(
      shooter.id,
      input(0, { pressedMask: INPUT_PRESSED.LMB, aimX: 0, aimY: 0 }),
    );
    world.step();
    expect(world.projectiles.size).toBe(1);

    // Caster overspends stamina with a dash, entering Overload.
    caster.stamina = 10;
    world.enqueueInput(
      caster.id,
      input(0, { pressedMask: INPUT_PRESSED.DASH, aimX: 1000, aimY: 0 }),
    );
    world.step();

    expect(caster.overloaded).toBe(true);
    expect(nearby.hp).toBe(75);
    const projectile = [...world.projectiles.values()][0];
    expect(projectile).toBeDefined();
    expect(projectile?.vx).toBeLessThan(-700);
  });

  it('Magnetic Pull curves projectiles toward the nearest eligible enemy', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const shooter = world.addPlayer('shooter', { x: 0, y: 0 });
    world.addPlayer('target', { x: 300, y: 300 });
    world.grantRune(shooter.id, 'magnetic-pull');

    cast(world, shooter.id, 1000, 0);
    stepMany(world, 10);

    const projectile = sortedProjectiles(world)[0];
    expect(projectile).toBeDefined();
    expect(projectile?.vy).toBeGreaterThan(0);
    expect(projectile?.y).toBeGreaterThan(0);
  });
});

describe('Sticky Fuse and Arcane Trail', () => {
  it('Sticky Fuse attaches on direct hit and detonates for fixed explosion damage', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const shooter = world.addPlayer('shooter', { x: 0, y: 0 });
    const target = world.addPlayer('target', { x: 150, y: 0 });
    world.grantRune(shooter.id, 'sticky-fuse');

    cast(world, shooter.id, 1000, 0);
    stepMany(world, 12);
    expect(target.hp).toBe(82);
    expect(world.fuses.size).toBe(1);

    stepMany(world, 60);
    expect(target.hp).toBe(82 - 25);
    expect(world.fuses.size).toBe(0);
  });

  it('Arcane Trail puddles damage without triggering Sticky Fuse', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const shooter = world.addPlayer('shooter', { x: 0, y: 0 });
    const target = world.addPlayer('target', { x: 90, y: 60 });
    world.grantRune(shooter.id, 'sticky-fuse');
    world.grantRune(shooter.id, 'arcane-trail');

    cast(world, shooter.id, 1000, 0);
    stepMany(world, 80);

    // Only the puddle at (90, 0) reaches the target: 4 ticks * 6 = 24.
    expect(target.hp).toBe(76);
    expect(world.fuses.size).toBe(0);

    stepMany(world, 40);
    expect(world.puddles.size).toBe(0);
    expect(target.hp).toBe(76);
  });
});

describe('Catalyst Surge and Overcharge', () => {
  it('Catalyst Surge restores stamina on RMB and empowers only the next LMB cast', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const player = world.addPlayer('p', { x: 0, y: 0 });
    world.setRmbSpell(player.id, 'counter');
    world.grantRune(player.id, 'catalyst-surge');
    player.stamina = 20;
    player.lastStaminaSpendAt = world.now;

    world.enqueueInput(
      player.id,
      input(0, { pressedMask: INPUT_PRESSED.RMB, aimX: 1000, aimY: 0 }),
    );
    world.step();
    expect(player.stamina).toBeCloseTo(70, 5);
    expect(player.catalystEmpowered).toBe(true);

    cast(world, player.id, 1000, 0, 1);
    const first = sortedProjectiles(world)[0];
    expect(first?.snapshot.damage).toBeCloseTo(18 * 1.3, 6);
    expect(first?.snapshot.radius).toBeCloseTo(12 * 1.2, 6);
    expect(player.catalystEmpowered).toBe(false);

    stepMany(world, 12);
    cast(world, player.id, 1000, 0, 2);
    const second = sortedProjectiles(world)[1];
    expect(second?.snapshot.damage).toBe(18);
    expect(second?.snapshot.radius).toBe(12);
  });

  it('Overcharge empowers a cast after 1.5 s without LMB and then resets', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const player = world.addPlayer('p', { x: 0, y: 0 });
    world.grantRune(player.id, 'overcharge');

    stepMany(world, 46);
    cast(world, player.id, 1000, 0);
    const first = sortedProjectiles(world)[0];
    expect(first?.snapshot.damage).toBeCloseTo(18 * 1.5, 6);
    expect(first?.snapshot.radius).toBe(18);

    stepMany(world, 12);
    cast(world, player.id, 1000, 0, 1);
    const second = sortedProjectiles(world)[1];
    expect(second?.snapshot.damage).toBe(18);
    expect(second?.snapshot.radius).toBe(12);
  });
});

describe('Mirror World', () => {
  it('spawns at the cursor clamped to spell range and fires back toward the caster', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const player = world.addPlayer('p', { x: 0, y: 0 });
    world.grantRune(player.id, 'mirror-world');

    cast(world, player.id, 5000, 0);

    const projectile = sortedProjectiles(world)[0];
    expect(projectile).toBeDefined();
    if (projectile === undefined) return;
    expect(projectile.snapshot.castOrigin).toEqual({ x: 0, y: 0 });
    expect(projectile.snapshot.spatialOrigin.x).toBe(700);
    expect(projectile.snapshot.spatialOrigin.y).toBe(0);
    expect(projectile.vx).toBeLessThan(0);
    expect(projectile.x).toBeLessThan(700);
    expect(projectile.y).toBeCloseTo(0, 6);
  });
});

describe('Spell Eater projectile interactions', () => {
  it('destroys an enemy projectile on contact and continues to hit the enemy', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const a = world.addPlayer('a', { x: 0, y: 0 });
    const b = world.addPlayer('b', { x: 400, y: 0 });
    world.grantRune(a.id, 'spell-eater');

    world.enqueueInput(a.id, input(0, { pressedMask: INPUT_PRESSED.LMB, aimX: 1000, aimY: 0 }));
    world.enqueueInput(b.id, input(0, { pressedMask: INPUT_PRESSED.LMB, aimX: -1000, aimY: 0 }));
    world.step();
    stepMany(world, 40);

    expect(a.hp).toBe(100);
    expect(b.hp).toBe(82);
    expect(world.projectiles.size).toBe(0);
  });

  it('cancels both projectiles when both carry Spell Eater', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const a = world.addPlayer('a', { x: 0, y: 0 });
    const b = world.addPlayer('b', { x: 400, y: 0 });
    world.grantRune(a.id, 'spell-eater');

    // A fires with Spell Eater, then loses the unique rune while the
    // projectile is still in flight; B picks it up and fires back.
    world.enqueueInput(
      a.id,
      input(0, { pressedMask: INPUT_PRESSED.LMB, aimX: 1000, aimY: 0 }),
    );
    world.step();
    world.returnEquippedRunes(a);
    world.grantRune(b.id, 'spell-eater');
    world.enqueueInput(
      b.id,
      input(0, { pressedMask: INPUT_PRESSED.LMB, aimX: -1000, aimY: 0 }),
    );
    stepMany(world, 40);

    expect(a.hp).toBe(100);
    expect(b.hp).toBe(100);
    expect(world.projectiles.size).toBe(0);
  });

  it('eats a Cinder Bomb silently, preventing its death explosion', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const a = world.addPlayer('a', { x: 0, y: 0 });
    const b = world.addPlayer('b', { x: 400, y: 0 });
    world.setLmbSpell(b.id, 'cinder-bomb');
    world.grantRune(a.id, 'spell-eater');

    world.enqueueInput(a.id, input(0, { pressedMask: INPUT_PRESSED.LMB, aimX: 1000, aimY: 0 }));
    world.enqueueInput(b.id, input(0, { pressedMask: INPUT_PRESSED.LMB, aimX: -1000, aimY: 0 }));
    world.step();
    stepMany(world, 45);

    expect(a.hp).toBe(100);
    expect(b.hp).toBe(82);
    expect(world.projectiles.size).toBe(0);
  });
});
