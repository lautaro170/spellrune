import { describe, expect, it } from 'vitest';
import {
  BASE_STATS,
  INPUT_PRESSED,
  SIM_DT_SEC,
  STARTER_MAP,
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

// docs/TUNING.md §3: 220 u / 0.12 s = 1833.33 u/s; at 30 Hz one tick is
// 61.111 u. 0.12 s spans ceil(0.12 * 30) = 4 ticks (3 full steps + remainder).
const DASH_SPEED = BASE_STATS.dashDistance / BASE_STATS.dashDurationSec;
const DASH_STEP = DASH_SPEED * SIM_DT_SEC;
const DASH_TICKS = Math.ceil(BASE_STATS.dashDurationSec / SIM_DT_SEC);
const EPS = 1e-4;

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

describe('BUG-006: dash is continuous swept motion over dashDurationSec (TUNING §3)', () => {
  it('spans dashDistance over 4 ticks at dash speed, locks direction, and rejects a second dash', () => {
    expect(DASH_TICKS).toBe(4);
    expect(DASH_SPEED).toBeCloseTo(1833.333333, 3);

    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const player = world.addPlayer('dasher', { x: 0, y: 0 });
    // Make respawn protection active at dash start so cancellation is observable.
    player.protectedUntil = world.now + BASE_STATS.respawnProtectionSec;

    // Tick 1: press DASH aiming straight down (+y), no movement input.
    world.enqueueInput(
      player.id,
      input(0, { pressedMask: INPUT_PRESSED.DASH, aimX: 0, aimY: 1000 }),
    );
    world.step(SIM_DT_SEC);

    const firstDelta = Math.hypot(player.x, player.y);
    expect(firstDelta).toBeGreaterThan(0);
    expect(firstDelta).toBeLessThanOrEqual(DASH_STEP + EPS);
    expect(firstDelta).toBeCloseTo(DASH_STEP, 3);
    expect(player.y).toBeCloseTo(DASH_STEP, 3);
    expect(player.x).toBeCloseTo(0, 6);

    // Start-of-dash stamina cost, cooldown, and protection cancellation happen
    // once at dash start.
    const staminaAfterDashStart =
      BASE_STATS.maxStamina - BASE_STATS.dashStaminaCost;
    expect(player.stamina).toBeCloseTo(staminaAfterDashStart, 6);
    const dashCooldownUntil = world.now + BASE_STATS.dashCooldownSec;
    expect(player.dashReadyAt).toBeCloseTo(dashCooldownUntil, 6);
    expect(player.protectedUntil).toBeLessThanOrEqual(world.now + 1e-9);
    const protectedUntilAfterStart = player.protectedUntil;

    let previousX = player.x;
    let previousY = player.y;
    let moved = firstDelta;
    let remaining = BASE_STATS.dashDistance - moved;
    let seq = 1;

    // Ticks 2..4: movement opposite the dash direction and a second DASH press
    // with lateral aim must neither redirect nor add to the locked dash.
    for (let tick = 2; tick <= DASH_TICKS; tick += 1) {
      const expectedStep = Math.min(DASH_STEP, remaining);
      world.enqueueInput(
        player.id,
        input(seq, {
          pressedMask: tick === 2 ? INPUT_PRESSED.DASH : 0,
          moveX: 0,
          moveY: -1,
          aimX: 1000,
          aimY: 0,
        }),
      );
      seq += 1;
      world.step(SIM_DT_SEC);

      const dx = player.x - previousX;
      const dy = player.y - previousY;
      const delta = Math.hypot(dx, dy);

      expect(delta).toBeGreaterThan(0);
      expect(delta).toBeLessThanOrEqual(DASH_STEP + EPS);
      expect(delta).toBeCloseTo(expectedStep, 3);
      expect(dy).toBeCloseTo(expectedStep, 3);
      expect(dx).toBeCloseTo(0, 6);
      expect(player.x).toBeCloseTo(0, 6);

      // Repeated dash/movement input during the dash does not spend stamina,
      // reset the cooldown, or re-cancel protection.
      expect(player.stamina).toBeCloseTo(staminaAfterDashStart, 6);
      expect(player.dashReadyAt).toBeCloseTo(dashCooldownUntil, 6);
      expect(player.protectedUntil).toBe(protectedUntilAfterStart);

      previousX = player.x;
      previousY = player.y;
      moved += delta;
      remaining = BASE_STATS.dashDistance - moved;
    }

    expect(moved).toBeCloseTo(BASE_STATS.dashDistance, 3);
    expect(player.y).toBeCloseTo(BASE_STATS.dashDistance, 3);
    expect(player.x).toBeCloseTo(0, 6);

    // Normal walking resumes once the dash completes.
    const beforeWalkY = player.y;
    world.enqueueInput(player.id, input(seq, { moveX: 0, moveY: -1 }));
    seq += 1;
    world.step(SIM_DT_SEC);
    expect(player.y - beforeWalkY).toBeCloseTo(
      -BASE_STATS.moveSpeed * SIM_DT_SEC,
      3,
    );
    expect(player.x).toBeCloseTo(0, 6);

    // A second dash during the cooldown is rejected with no movement.
    const beforeCooldownAttemptY = player.y;
    world.enqueueInput(
      player.id,
      input(seq, { pressedMask: INPUT_PRESSED.DASH, aimX: 0, aimY: 1000 }),
    );
    world.step(SIM_DT_SEC);
    expect(player.y).toBeCloseTo(beforeCooldownAttemptY, 6);
    expect(player.stamina).toBeCloseTo(staminaAfterDashStart, 6);
  });
});
