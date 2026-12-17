import { describe, expect, it } from 'vitest';
import {
  COMBAT,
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

function wallMap(centerX: number): MapData {
  const wall = createCollider(
    'test-wall',
    'pillar',
    makeObbVertices(vec(centerX, 0), 12, 100, 0),
  );
  return { ...STARTER_MAP, colliders: [wall] };
}

describe('Runic Wall', () => {
  it('places a clamped wall, blocks projectiles, and expires after its duration', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const owner = world.addPlayer('owner', { x: 0, y: 200 });
    const attacker = world.addPlayer('attacker', { x: -300, y: 0 });
    const target = world.addPlayer('target', { x: 300, y: 0 });
    world.setRmbSpell(owner.id, 'runic-wall');
    owner.protectedUntil = world.now + 2;

    world.enqueueInput(
      owner.id,
      input(0, { pressedMask: INPUT_PRESSED.RMB, aimX: 0, aimY: 0 }),
    );
    world.step();
    expect(world.runicWalls.size).toBe(1);
    const wall = [...world.runicWalls.values()][0];
    expect(wall).toBeDefined();
    if (wall === undefined) return;
    expect(wall.center.x).toBeCloseTo(0, 6);
    expect(wall.center.y).toBeCloseTo(0, 6);
    expect(owner.rmbReadyAt).toBeGreaterThan(world.now);
    expect(owner.protectedUntil).toBeLessThanOrEqual(world.now);

    world.enqueueInput(
      attacker.id,
      input(0, { pressedMask: INPUT_PRESSED.LMB, aimX: 1000, aimY: 0 }),
    );
    stepMany(world, 20);
    expect(target.hp).toBe(100);
    expect(world.projectiles.size).toBe(0);

    stepMany(world, Math.ceil(COMBAT.runicWallDurationSec * 30) + 2);
    expect(world.runicWalls.size).toBe(0);
  });

  it('clamps the wall centre to the cast range', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const owner = world.addPlayer('owner', { x: 0, y: 0 });
    world.setRmbSpell(owner.id, 'runic-wall');
    world.enqueueInput(
      owner.id,
      input(0, { pressedMask: INPUT_PRESSED.RMB, aimX: 5000, aimY: 0 }),
    );
    world.step();
    const wall = [...world.runicWalls.values()][0];
    expect(wall).toBeDefined();
    if (wall === undefined) return;
    expect(wall.center.x).toBeCloseTo(COMBAT.runicWallCastRange, 5);
  });

  it('rejects placement overlapping a player and commits no cooldown', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const owner = world.addPlayer('owner', { x: 0, y: 0 });
    world.addPlayer('blocker', { x: 200, y: 0 });
    world.setRmbSpell(owner.id, 'runic-wall');
    world.enqueueInput(
      owner.id,
      input(0, { pressedMask: INPUT_PRESSED.RMB, aimX: 200, aimY: 0 }),
    );
    world.step();
    expect(world.runicWalls.size).toBe(0);
    expect(owner.rmbReadyAt).toBe(0);
  });

  it('blocks normal player movement', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const owner = world.addPlayer('owner', { x: 0, y: 200 });
    const runner = world.addPlayer('runner', { x: -220, y: 0 });
    world.setRmbSpell(owner.id, 'runic-wall');
    world.enqueueInput(
      owner.id,
      input(0, { pressedMask: INPUT_PRESSED.RMB, aimX: 0, aimY: 0 }),
    );
    world.step();

    for (let seq = 0; seq < 3; seq += 1) {
      world.enqueueInput(
        runner.id,
        input(seq, {
          pressedMask: seq === 0 ? INPUT_PRESSED.DASH : 0,
          moveX: 1,
          aimX: 1000,
          aimY: 0,
        }),
      );
      world.step();
    }

    expect(runner.x).toBeLessThan(-90 - 20 + 1e-3);
  });
});

describe('Recall Sigil', () => {
  it('places an anchor and teleports back while the normal cooldown is still running', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const player = world.addPlayer('recaller', { x: 0, y: 0 });
    world.setRmbSpell(player.id, 'recall-sigil');

    world.enqueueInput(
      player.id,
      input(0, { pressedMask: INPUT_PRESSED.RMB, aimX: 500, aimY: 0 }),
    );
    world.step();
    expect(player.recallAnchor).not.toBeNull();
    expect(player.rmbReadyAt).toBeGreaterThan(world.now);

    for (let seq = 1; seq <= 20; seq += 1) {
      world.enqueueInput(
        player.id,
        input(seq, { moveX: 1, aimX: 500, aimY: 0 }),
      );
      world.step();
    }
    expect(player.x).toBeGreaterThan(150);

    world.enqueueInput(
      player.id,
      input(21, { pressedMask: INPUT_PRESSED.RMB, aimX: 500, aimY: 0 }),
    );
    world.step();
    expect(player.x).toBeCloseTo(0, 5);
    expect(player.y).toBeCloseTo(0, 5);
    expect(player.recallAnchor).toBeNull();
    expect(player.rmbReadyAt).toBeGreaterThan(world.now);
  });

  it('relocates to open floor when a Runic Wall covers the anchor', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const recaller = world.addPlayer('recaller', { x: 0, y: 0 });
    const waller = world.addPlayer('waller', { x: 0, y: 200 });
    world.setRmbSpell(recaller.id, 'recall-sigil');
    world.setRmbSpell(waller.id, 'runic-wall');

    world.enqueueInput(
      recaller.id,
      input(0, { pressedMask: INPUT_PRESSED.RMB, aimX: 300, aimY: 0 }),
    );
    world.step();

    for (let seq = 1; seq <= 18; seq += 1) {
      world.enqueueInput(
        recaller.id,
        input(seq, { moveX: 1, aimX: 500, aimY: 0 }),
      );
      if (seq === 15) {
        world.enqueueInput(
          waller.id,
          input(0, { pressedMask: INPUT_PRESSED.RMB, aimX: 0, aimY: 0 }),
        );
      }
      world.step();
    }
    expect(world.runicWalls.size).toBe(1);
    const wall = [...world.runicWalls.values()][0];
    expect(wall).toBeDefined();

    world.enqueueInput(
      recaller.id,
      input(30, { pressedMask: INPUT_PRESSED.RMB, aimX: 500, aimY: 0 }),
    );
    world.step();

    expect(isOpenFloor(world.mapData, { x: recaller.x, y: recaller.y }, recaller.stats.radius, world.dynamicColliders())).toBe(true);
    expect(Math.hypot(recaller.x, recaller.y)).toBeLessThanOrEqual(COMBAT.recallRelocationSearchRadius + 1e-6);
    expect(recaller.recallAnchor).toBeNull();
  });
});

describe('Counter', () => {
  it('absorbs a direct hit, negates damage, and blasts the attacker', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const attacker = world.addPlayer('attacker', { x: 0, y: 0 });
    const defender = world.addPlayer('defender', { x: 120, y: 0 });
    world.setRmbSpell(defender.id, 'counter');

    world.enqueueInput(
      defender.id,
      input(0, { pressedMask: INPUT_PRESSED.RMB, aimX: 500, aimY: 0 }),
    );
    world.step();
    expect(defender.counterUntil).toBeGreaterThan(world.now);

    world.enqueueInput(
      attacker.id,
      input(0, { pressedMask: INPUT_PRESSED.LMB, aimX: 1000, aimY: 0 }),
    );
    stepMany(world, 10);

    expect(defender.hp).toBe(100);
    expect(defender.counterInvulnerableUntil).toBeGreaterThan(world.now);
    expect(attacker.hp).toBe(100 - COMBAT.counterBlastDamage);
    expect(world.projectiles.size).toBe(0);
  });

  it('absorbs Cinder Bomb direct hits and blocks the follow-up explosion with invulnerability', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const attacker = world.addPlayer('attacker', { x: 0, y: 0 });
    const defender = world.addPlayer('defender', { x: 120, y: 0 });
    world.setLmbSpell(attacker.id, 'cinder-bomb');
    world.setRmbSpell(defender.id, 'counter');

    world.enqueueInput(
      defender.id,
      input(0, { pressedMask: INPUT_PRESSED.RMB, aimX: 500, aimY: 0 }),
    );
    world.step();
    world.enqueueInput(
      attacker.id,
      input(0, { pressedMask: INPUT_PRESSED.LMB, aimX: 1000, aimY: 0 }),
    );
    stepMany(world, 15);

    expect(defender.hp).toBe(100);
    expect(attacker.hp).toBe(100 - COMBAT.counterBlastDamage);
    expect(world.projectiles.size).toBe(0);
  });

  it('does not absorb hazard damage', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const attacker = world.addPlayer('attacker', { x: 300, y: 0 });
    const defender = world.addPlayer('defender', { x: 0, y: 0 });
    world.setRmbSpell(defender.id, 'counter');
    world.enqueueInput(
      defender.id,
      input(0, { pressedMask: INPUT_PRESSED.RMB, aimX: 500, aimY: 0 }),
    );
    world.step();
    expect(defender.counterUntil).toBeGreaterThan(world.now);

    const dealt = world.applyDamage(defender.id, 10, attacker.id, 'hazard');
    expect(dealt).toBe(10);
    expect(defender.hp).toBe(90);
    expect(defender.counterUntil).toBeGreaterThan(world.now);
  });
});

describe('Astral Hook', () => {
  it('pulls an enemy toward the caster and stops at the minimum distance', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const caster = world.addPlayer('caster', { x: 0, y: 0 });
    const target = world.addPlayer('target', { x: 300, y: 0 });
    world.setRmbSpell(caster.id, 'astral-hook');

    world.enqueueInput(
      caster.id,
      input(0, { pressedMask: INPUT_PRESSED.RMB, aimX: 300, aimY: 0 }),
    );
    stepMany(world, 35);

    expect(Math.hypot(target.x - caster.x, target.y - caster.y)).toBeCloseTo(
      COMBAT.astralHookPullStopDistance,
      1,
    );
    expect(target.hp).toBe(100);
    expect(target.pullSourceId).toBeNull();
    expect(world.hooks.size).toBe(0);
  });

  it('is cancelled by Counter without pulling or damaging the target', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const caster = world.addPlayer('caster', { x: 0, y: 0 });
    const target = world.addPlayer('target', { x: 300, y: 0 });
    world.setRmbSpell(caster.id, 'astral-hook');
    world.setRmbSpell(target.id, 'counter');

    world.enqueueInput(
      target.id,
      input(0, { pressedMask: INPUT_PRESSED.RMB, aimX: 500, aimY: 0 }),
    );
    world.step();
    world.enqueueInput(
      caster.id,
      input(0, { pressedMask: INPUT_PRESSED.RMB, aimX: 300, aimY: 0 }),
    );
    stepMany(world, 25);

    expect(target.x).toBe(300);
    expect(target.y).toBe(0);
    expect(target.hp).toBe(100);
    expect(target.counterInvulnerableUntil).toBeGreaterThan(world.now);
  });

  it('grapples the caster to a wall at the configured clearance', () => {
    const world = new World({ seed: 1, mapData: wallMap(300) });
    const caster = world.addPlayer('caster', { x: 0, y: 0 });
    world.setRmbSpell(caster.id, 'astral-hook');

    world.enqueueInput(
      caster.id,
      input(0, { pressedMask: INPUT_PRESSED.RMB, aimX: 1000, aimY: 0 }),
    );
    stepMany(world, 30);

    expect(caster.x).toBeCloseTo(
      300 - 12 - COMBAT.astralHookGrappleClearance,
      2,
    );
    expect(world.hooks.size).toBe(0);
  });
});
