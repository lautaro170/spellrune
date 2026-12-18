import { describe, expect, it } from 'vitest';
import {
  ARENA_INRADIUS,
  COMBAT,
  INPUT_PRESSED,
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

const WALL_GRAPPLE_DESTINATION_X =
  300 - 12 - COMBAT.astralHookGrappleClearance;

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
  return {
    ...STARTER_MAP,
    colliders: [wall],
    camps: [],
    sanctums: [],
  };
}

const STATIC_WALL_IMPACT_TICK = Math.ceil(
  (300 - 12 - COMBAT.astralHookRadius) / (COMBAT.astralHookSpeed * SIM_DT_SEC),
);

function startWallGrapple(world: World): void {
  const caster = world.addPlayer('caster', { x: 0, y: 0 });
  world.setRmbSpell(caster.id, 'astral-hook');
  world.enqueueInput(
    caster.id,
    input(0, { pressedMask: INPUT_PRESSED.RMB, aimX: 1000, aimY: 0 }),
  );
  stepMany(world, STATIC_WALL_IMPACT_TICK);
}

describe('BUG-005: Astral Hook grapple edge cases', () => {
  it('boundary grapple pulls the caster to the configured clearance inside the arena', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const caster = world.addPlayer('caster', {
      x: 0,
      y: ARENA_INRADIUS * 0.9,
    });
    world.setRmbSpell(caster.id, 'astral-hook');

    world.enqueueInput(
      caster.id,
      input(0, { pressedMask: INPUT_PRESSED.RMB, aimX: 0, aimY: 4000 }),
    );
    stepMany(world, 35);

    const expectedY =
      ARENA_INRADIUS - COMBAT.astralHookGrappleClearance;
    expect(expectedY).toBeCloseTo(1940, 6);
    expect(world.hooks.size).toBe(0);
    expect(caster.x).toBeCloseTo(0, 3);
    expect(caster.y).toBeCloseTo(expectedY, 3);
    expect(caster.grappleTarget).toBeNull();
  });

  it('Runic Wall grapple pulls the caster to clearance on the near side without teleporting', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const waller = world.addPlayer('waller', { x: 300, y: 200 });
    const caster = world.addPlayer('caster', { x: 0, y: 0 });
    world.setRmbSpell(waller.id, 'runic-wall');
    world.setRmbSpell(caster.id, 'astral-hook');

    world.enqueueInput(
      waller.id,
      input(0, { pressedMask: INPUT_PRESSED.RMB, aimX: 300, aimY: 0 }),
    );
    world.step(SIM_DT_SEC);
    expect(world.runicWalls.size).toBe(1);
    const wall = [...world.runicWalls.values()][0];
    expect(wall).toBeDefined();
    if (wall === undefined) return;
    expect(wall.center.x).toBeCloseTo(300, 6);
    expect(wall.center.y).toBeCloseTo(0, 6);

    const nearFaceX = wall.center.x - COMBAT.runicWallLength / 2;
    const hitX = nearFaceX - COMBAT.astralHookRadius;
    const impactTick = Math.ceil(
      hitX / (COMBAT.astralHookSpeed * SIM_DT_SEC),
    );

    world.enqueueInput(
      caster.id,
      input(0, { pressedMask: INPUT_PRESSED.RMB, aimX: 1000, aimY: 0 }),
    );
    stepMany(world, impactTick);
    expect(world.hooks.size).toBe(0);
    expect(caster.x).toBeCloseTo(0, 6);
    expect(caster.y).toBeCloseTo(0, 6);

    stepMany(world, 20);
    const expectedX =
      nearFaceX - COMBAT.astralHookGrappleClearance;
    expect(expectedX).toBeCloseTo(182, 6);
    expect(caster.x).toBeCloseTo(expectedX, 2);
    expect(caster.y).toBeCloseTo(0, 6);
    expect(caster.grappleTarget).toBeNull();
    expect(world.runicWalls.size).toBe(1);
  });

  it('death mid-pull clears the grapple and stops caster movement', () => {
    const world = new World({ seed: 1, mapData: wallMap(300) });
    startWallGrapple(world);
    const caster = world.mustGetPlayer(1);

    expect(caster.x).toBeCloseTo(0, 6);
    expect(caster.grappleTarget).not.toBeNull();

    world.step(SIM_DT_SEC);
    expect(caster.x).toBeGreaterThan(0);
    expect(caster.x).toBeLessThan(WALL_GRAPPLE_DESTINATION_X);
    expect(caster.grappleTarget).not.toBeNull();

    world.applyDamage(caster.id, 1000);
    expect(caster.alive).toBe(false);
    expect(caster.hp).toBe(0);
    expect(caster.grappleTarget).toBeNull();

    const xAtDeath = caster.x;
    stepMany(world, 5);
    expect(caster.x).toBeCloseTo(xAtDeath, 6);
    expect(caster.grappleTarget).toBeNull();
  });

  it('disconnect mid-pull clears the grapple and stops caster movement', () => {
    const world = new World({ seed: 1, mapData: wallMap(300) });
    startWallGrapple(world);
    const caster = world.mustGetPlayer(1);

    expect(caster.x).toBeCloseTo(0, 6);
    expect(caster.grappleTarget).not.toBeNull();

    world.step(SIM_DT_SEC);
    expect(caster.x).toBeGreaterThan(0);
    expect(caster.x).toBeLessThan(WALL_GRAPPLE_DESTINATION_X);
    expect(caster.grappleTarget).not.toBeNull();

    world.disconnectPlayer(caster.id);
    expect(caster.connected).toBe(false);
    expect(caster.alive).toBe(false);
    expect(caster.grappleTarget).toBeNull();

    const xAtDisconnect = caster.x;
    stepMany(world, 5);
    expect(caster.x).toBeCloseTo(xAtDisconnect, 6);
    expect(caster.grappleTarget).toBeNull();
  });

  it('casts remain allowed while the caster is being pulled', () => {
    const world = new World({ seed: 1, mapData: wallMap(300) });
    startWallGrapple(world);
    const caster = world.mustGetPlayer(1);

    expect(caster.x).toBeCloseTo(0, 6);
    expect(caster.grappleTarget).not.toBeNull();

    world.enqueueInput(
      caster.id,
      input(1, {
        pressedMask: INPUT_PRESSED.LMB,
        aimX: -1000,
        aimY: 0,
      }),
    );
    world.step(SIM_DT_SEC);

    expect(caster.x).toBeGreaterThan(0);
    expect(caster.x).toBeLessThan(WALL_GRAPPLE_DESTINATION_X);
    expect(caster.grappleTarget).not.toBeNull();
    expect(caster.lmbReadyAt).toBeGreaterThan(world.now);
    expect(
      [...world.projectiles.values()].some(
        (projectile) => projectile.ownerId === caster.id && projectile.alive,
      ),
    ).toBe(true);
  });
});
