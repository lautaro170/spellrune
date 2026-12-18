import { describe, expect, it } from 'vitest';
import {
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

const WALL_CENTER_X = 300;
const WALL_HALF_THICKNESS = 12;
const CASTER_START_X = 0;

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

function wallMap(): MapData {
  const wall = createCollider(
    'test-wall',
    'pillar',
    makeObbVertices(vec(WALL_CENTER_X, 0), WALL_HALF_THICKNESS, 100, 0),
  );
  return {
    ...STARTER_MAP,
    colliders: [wall],
    camps: [],
    sanctums: [],
  };
}

describe('BUG-005: Astral Hook wall grapple motion (RULES §4.8)', () => {
  it('pulls the caster toward the wall over ticks at 800 u/s without teleporting', () => {
    const world = new World({ seed: 1, mapData: wallMap() });
    const caster = world.addPlayer('caster', { x: CASTER_START_X, y: 0 });
    world.setRmbSpell(caster.id, 'astral-hook');

    const wallFaceX = WALL_CENTER_X - WALL_HALF_THICKNESS;
    const hookHitX = wallFaceX - COMBAT.astralHookRadius;
    const hookStep = COMBAT.astralHookSpeed * SIM_DT_SEC;
    const impactTick = Math.ceil(hookHitX / hookStep);
    expect(impactTick).toBe(10);

    const destinationX =
      wallFaceX - COMBAT.astralHookGrappleClearance;
    expect(destinationX).toBeCloseTo(260, 6);

    world.enqueueInput(
      caster.id,
      input(0, { pressedMask: INPUT_PRESSED.RMB, aimX: 1000, aimY: 0 }),
    );

    for (let tick = 1; tick <= impactTick; tick += 1) {
      world.step(SIM_DT_SEC);
    }

    // Hook spawns in the control phase and steps the same tick; it reaches the
    // expanded wall face (x = 288 - 12 = 276) on tick 10. Grappling must not
    // teleport the caster on the impact tick.
    expect(world.hooks.size).toBe(0);
    expect(caster.x).toBeCloseTo(CASTER_START_X, 6);
    expect(caster.y).toBeCloseTo(0, 6);

    const pullStep = COMBAT.astralHookPullSpeed * SIM_DT_SEC;
    const maxPullTicks =
      Math.ceil(
        (destinationX - CASTER_START_X) /
          (COMBAT.astralHookPullSpeed * SIM_DT_SEC),
      ) + 2;

    let seq = 1;
    const pullInput = (): InputFrame =>
      input(seq, {
        pressedMask: INPUT_PRESSED.DASH,
        moveX: -1,
        moveY: 0,
        aimX: 1000,
        aimY: 0,
      });

    // First control tick after impact: the caster starts moving toward the
    // wall, at most 800 u/s, never teleporting.
    world.enqueueInput(caster.id, pullInput());
    seq += 1;
    let previousX = caster.x;
    world.step(SIM_DT_SEC);
    let delta = caster.x - previousX;
    expect(delta).toBeGreaterThan(0);
    expect(delta).toBeLessThanOrEqual(pullStep + 1e-4);
    expect(delta).toBeCloseTo(pullStep, 3);

    // Subsequent ticks keep advancing at ~800 u/s (movement/dash input is
    // suppressed while grappled) until the clearance point is reached.
    let pullTicks = 1;
    previousX = caster.x;
    let arrived = Math.abs(caster.x - destinationX) <= 1e-3;
    while (!arrived && pullTicks < maxPullTicks) {
      world.enqueueInput(caster.id, pullInput());
      seq += 1;
      world.step(SIM_DT_SEC);
      pullTicks += 1;

      delta = caster.x - previousX;
      expect(delta).toBeGreaterThan(0);
      expect(delta).toBeLessThanOrEqual(pullStep + 1e-4);
      if (caster.x < destinationX - 1e-3) {
        expect(delta).toBeCloseTo(pullStep, 3);
      }

      previousX = caster.x;
      arrived = Math.abs(caster.x - destinationX) <= 1e-3;
    }

    expect(arrived).toBe(true);
    expect(pullTicks).toBeLessThanOrEqual(maxPullTicks);
    expect(caster.x).toBeCloseTo(destinationX, 3);
    expect(caster.y).toBeCloseTo(0, 6);

    // The arrival tick is still suppressed by the grapple; a neutral input on
    // the following control tick leaves the caster at the clearance point.
    world.enqueueInput(caster.id, input(seq, { aimX: 1000, aimY: 0 }));
    seq += 1;
    world.step(SIM_DT_SEC);
    expect(caster.x).toBeCloseTo(destinationX, 3);

    // Grapple state is cleared on arrival: normal movement works on the next
    // control tick.
    world.enqueueInput(
      caster.id,
      input(seq, { moveX: -1, moveY: 0, aimX: 1000, aimY: 0 }),
    );
    world.step(SIM_DT_SEC);
    expect(caster.x).toBeLessThan(destinationX - 1e-3);
  });
});
