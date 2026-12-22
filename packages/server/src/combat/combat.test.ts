import { describe, expect, it } from 'vitest';
import {
  INPUT_HELD,
  INPUT_PRESSED,
  SIM_DT_SEC,
  STARTER_MAP,
  createCollider,
  makeObbVertices,
  vec,
  type InputFrame,
  type MapData,
} from '@spellrune/shared';
import type { PlayerSim } from '../sim/entities.js';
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

function aimAt(player: PlayerSim, targetX: number, targetY: number): InputFrame {
  return input(0, {
    pressedMask: INPUT_PRESSED.LMB,
    aimX: targetX,
    aimY: targetY,
  });
}

function stepMany(world: World, ticks: number): void {
  for (let i = 0; i < ticks; i += 1) {
    world.step(SIM_DT_SEC);
  }
}

function wallMap(centerX: number): MapData {
  const wall = createCollider(
    'test-wall',
    'pillar',
    makeObbVertices(vec(centerX, 0), 12, 100, 0),
  );
  return { ...STARTER_MAP, colliders: [wall] };
}

describe('LMB cast pipeline', () => {
  it('spawns a snapshotted projectile, spends stamina, cancels protection, and respects cooldown', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const player = world.addPlayer('a', { x: 0, y: 0 });
    world.addStone(player.id, 'sulfur');
    player.protectedUntil = world.now + 2;

    world.enqueueInput(player.id, aimAt(player, 1000, 0));
    world.step();

    expect(world.projectiles.size).toBe(1);
    const projectile = [...world.projectiles.values()][0];
    expect(projectile).toBeDefined();
    if (projectile === undefined) return;
    expect(projectile.ownerId).toBe(player.id);
    expect(projectile.snapshot.spellId).toBe('arcane-bolt');
    expect(projectile.damage).toBeCloseTo(18 * 1.15, 6);
    expect(projectile.radius).toBeCloseTo(12 * 1.15, 6);
    expect(projectile.snapshot.damage).toBe(projectile.damage);
    expect(player.stamina).toBeCloseTo(92, 6);
    expect(player.protectedUntil).toBeLessThanOrEqual(world.now);

    // Cooldown blocks a second cast on the next tick.
    world.enqueueInput(player.id, aimAt(player, 1000, 0));
    world.step();
    expect(world.projectiles.size).toBe(1);
  });

  it('auto-casts on held LMB once the cooldown is ready', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const player = world.addPlayer('a', { x: 0, y: 0 });
    const frame = input(0, {
      heldMask: INPUT_HELD.LMB,
      aimX: 1000,
      aimY: 0,
    });
    world.enqueueInput(player.id, frame);
    world.step();
    expect(world.projectiles.size).toBe(1);

    stepMany(world, 10); // tick 11: still before the 0.35 s cooldown at tick 12
    world.enqueueInput(player.id, { ...frame, seq: 1 });
    world.step();
    expect(world.projectiles.size).toBe(2);
  });

  it('spawns the expected formation for every primary spell', () => {
    for (const [spellId, expectedCount] of [
      ['arcane-bolt', 1],
      ['cinder-bomb', 1],
      ['flame-wave', 1],
      ['star-dust', 6],
    ] as const) {
      const world = new World({ seed: 1, mapData: OPEN_MAP });
      const player = world.addPlayer('a', { x: 0, y: 0 });
      world.setLmbSpell(player.id, spellId);
      world.enqueueInput(player.id, aimAt(player, 1000, 0));
      world.step();
      expect(world.projectiles.size).toBe(expectedCount);
      if (spellId === 'star-dust') {
        const sum = [...world.projectiles.values()].reduce(
          (acc, projectile) => ({ x: acc.x + projectile.vx, y: acc.y + projectile.vy }),
          { x: 0, y: 0 },
        );
        expect(Math.hypot(sum.x, sum.y)).toBeLessThan(1e-6);
      }
    }
  });

  it('does not cast when Overloaded or at exactly zero stamina', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const player = world.addPlayer('a', { x: 0, y: 0 });
    player.overloaded = true;
    player.stamina = 10;
    player.lastStaminaSpendAt = world.now;
    world.enqueueInput(player.id, aimAt(player, 1000, 0));
    world.step();
    expect(world.projectiles.size).toBe(0);

    player.overloaded = false;
    player.stamina = 0;
    player.lastStaminaSpendAt = world.now;
    world.enqueueInput(player.id, input(1, {
      pressedMask: INPUT_PRESSED.LMB,
      aimX: 1000,
      aimY: 0,
    }));
    world.step();
    expect(world.projectiles.size).toBe(0);
  });

  it('enters Overload after a cast that overspends stamina, but still fires', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    playerSetup(world);
    const player = world.mustGetPlayer(1);
    player.stamina = 4;
    world.enqueueInput(player.id, aimAt(player, 1000, 0));
    world.step();
    expect(world.projectiles.size).toBe(1);
    expect(player.stamina).toBe(0);
    expect(player.overloaded).toBe(true);
  });
});

function playerSetup(world: World): PlayerSim {
  return world.addPlayer('a', { x: 0, y: 0 });
}

describe('projectile collisions and damage', () => {
  it('hits the earliest target in time-of-impact order, regardless of ID', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const attacker = world.addPlayer('a', { x: 0, y: 0 });
    const far = world.addPlayer('far', { x: 400, y: 0 });
    const near = world.addPlayer('near', { x: 160, y: 0 });

    world.enqueueInput(attacker.id, aimAt(attacker, 1000, 0));
    stepMany(world, 20);

    expect(near.hp).toBe(100 - 18);
    expect(far.hp).toBe(100);
    expect(world.projectiles.size).toBe(0);
  });

  it('kills on lethal damage and applies Kill Siphon and kill credit', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const attacker = world.addPlayer('a', { x: 0, y: 0 });
    const victim = world.addPlayer('v', { x: 200, y: 0 });
    attacker.hp = 50;
    attacker.stamina = 30;
    attacker.lastDamageAt = world.now;
    victim.hp = 10;

    world.enqueueInput(attacker.id, aimAt(attacker, 1000, 0));
    stepMany(world, 20);

    expect(victim.alive).toBe(false);
    expect(victim.respawnAt).not.toBeNull();
    expect(world.kills.get(attacker.id)).toBe(1);
    expect(attacker.hp).toBe(80);
    expect(attacker.stamina).toBe(attacker.maxStamina);
  });

  it('ignores protected targets and lets projectiles pass through them', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const attacker = world.addPlayer('a', { x: 0, y: 0 });
    const protectedTarget = world.addPlayer('p', { x: 100, y: 0 });
    const behind = world.addPlayer('b', { x: 300, y: 0 });
    protectedTarget.protectedUntil = world.now + 5;

    world.enqueueInput(attacker.id, aimAt(attacker, 1000, 0));
    stepMany(world, 20);

    expect(protectedTarget.hp).toBe(100);
    expect(behind.hp).toBe(82);
  });

  it('applies Cinder Bomb direct damage and explosion to the hit target', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const attacker = world.addPlayer('a', { x: 0, y: 0 });
    const victim = world.addPlayer('v', { x: 200, y: 0 });
    world.setLmbSpell(attacker.id, 'cinder-bomb');

    world.enqueueInput(attacker.id, aimAt(attacker, 1000, 0));
    stepMany(world, 30);

    // 22 direct + 30 explosion + one Cinder field tick (10) at +0.5 s.
    expect(victim.hp).toBe(100 - 22 - 30 - 10);
    expect(world.projectiles.size).toBe(0);
  });

  it('detonates Cinder Bomb on wall expiry and on max range', () => {
    const wallWorld = new World({ seed: 1, mapData: wallMap(250) });
    const wallAttacker = wallWorld.addPlayer('a', { x: 0, y: 0 });
    const wallVictim = wallWorld.addPlayer('v', { x: 180, y: 80 });
    wallWorld.setLmbSpell(wallAttacker.id, 'cinder-bomb');
    wallWorld.enqueueInput(wallAttacker.id, aimAt(wallAttacker, 1000, 0));
    stepMany(wallWorld, 25);
    expect(wallVictim.hp).toBe(70);
    expect(wallWorld.projectiles.size).toBe(0);

    const rangeWorld = new World({ seed: 1, mapData: OPEN_MAP });
    const rangeAttacker = rangeWorld.addPlayer('a', { x: 0, y: 0 });
    const rangeVictim = rangeWorld.addPlayer('v', { x: 580, y: 80 });
    rangeWorld.setLmbSpell(rangeAttacker.id, 'cinder-bomb');
    rangeWorld.enqueueInput(rangeAttacker.id, aimAt(rangeAttacker, 1000, 0));
    stepMany(rangeWorld, 45);
    expect(rangeVictim.hp).toBe(70);
    expect(rangeWorld.projectiles.size).toBe(0);
  });

  it('causes splash damage to nearby enemies without hitting distant ones', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const attacker = world.addPlayer('a', { x: 0, y: 0 });
    const victim = world.addPlayer('v', { x: 200, y: 0 });
    const nearby = world.addPlayer('n', { x: 300, y: 40 });
    const distant = world.addPlayer('d', { x: 700, y: 0 });
    world.setLmbSpell(attacker.id, 'cinder-bomb');

    world.enqueueInput(attacker.id, aimAt(attacker, 1000, 0));
    stepMany(world, 30);

    // By tick 30 the Cinder field has resolved its first 10-damage tick,
    // which also overlaps the nearby target; the distant target is untouched.
    expect(victim.hp).toBe(38);
    expect(nearby.hp).toBe(60);
    expect(distant.hp).toBe(100);
  });

  it('expires Star Dust shards silently at max range', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const attacker = world.addPlayer('a', { x: 0, y: 0 });
    world.setLmbSpell(attacker.id, 'star-dust');
    world.enqueueInput(attacker.id, aimAt(attacker, 1000, 0));
    world.step();
    expect(world.projectiles.size).toBe(6);
    stepMany(world, 20);
    expect(world.projectiles.size).toBe(0);
  });
});
