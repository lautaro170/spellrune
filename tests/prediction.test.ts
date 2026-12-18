import { describe, expect, it } from 'vitest';
import {
  BASE_STATS,
  INPUT_HELD,
  INPUT_PRESSED,
  SIM_DT_SEC,
  STARTER_MAP,
  type InputFrame,
  type MapData,
} from '@spellrune/shared';
import { LocalPredictor } from '../packages/client/src/net/prediction.js';
import type { PlayerSim } from '../packages/server/src/sim/entities.js';
import { World } from '../packages/server/src/sim/World.js';

const OPEN_MAP: MapData = { ...STARTER_MAP, colliders: [], camps: [], sanctums: [] };
const DASH_STEP =
  (BASE_STATS.dashDistance / BASE_STATS.dashDurationSec) * SIM_DT_SEC;
const DASH_TICKS = Math.ceil(BASE_STATS.dashDurationSec / SIM_DT_SEC);

function input(seq: number, overrides: Partial<InputFrame> = {}): InputFrame {
  return {
    seq,
    heldMask: 0,
    pressedMask: 0,
    moveX: 0,
    moveY: 0,
    aimX: 1000,
    aimY: -800,
    swapSlot: null,
    ...overrides,
  };
}

function serverSnapshot(player: PlayerSim) {
  return {
    x: player.x,
    y: player.y,
    aimAngle: player.aimAngle,
    stamina: player.stamina,
    overloaded: player.overloaded,
    alive: player.alive,
    lastProcessedSeq: player.lastProcessedSeq,
    dashRemaining: player.dashRemaining,
    dashDirX: player.dashDirX,
    dashDirY: player.dashDirY,
  };
}

describe('client prediction reconciliation', () => {
  it('replays unacked inputs and converges to server walking state', () => {
    const world = new World({ seed: 7, mapData: OPEN_MAP });
    const player = world.addPlayer('local', { x: 0, y: -800 });
    const predictor = new LocalPredictor(serverSnapshot(player), world.now);
    let seq = 0;

    for (let tick = 0; tick < 45; tick += 1) {
      const frame = input(seq, {
        moveX: 1,
        moveY: tick % 3 === 0 ? 0.5 : -0.5,
        aimX: tick * 10,
        aimY: tick * 2,
      });
      seq += 1;

      predictor.addInput(frame);
      world.enqueueInput(player.id, frame);
      world.step();

      // Simulate 20 Hz state patches arriving from a delayed server.
      if (tick % 3 === 0) {
        predictor.reconcile(serverSnapshot(player), world.now);
      }
    }

    predictor.reconcile(serverSnapshot(player), world.now);
    expect(predictor.pendingCount).toBe(0);
    expect(predictor.state.x).toBeCloseTo(player.x, 6);
    expect(predictor.state.y).toBeCloseTo(player.y, 6);
    expect(predictor.state.stamina).toBeCloseTo(player.stamina, 5);
    expect(predictor.state.aimAngle).toBeCloseTo(player.aimAngle, 6);
  });

  it('converges after a predicted dash is reconciled against the server', () => {
    const world = new World({ seed: 7, mapData: OPEN_MAP });
    const player = world.addPlayer('local', { x: 0, y: -800 });
    const predictor = new LocalPredictor(serverSnapshot(player), world.now);
    let seq = 0;

    for (let tick = 0; tick < 30; tick += 1) {
      const frame = input(seq, {
        pressedMask: tick === 4 ? INPUT_PRESSED.DASH : 0,
        moveX: 0,
        moveY: -1,
        aimX: 0,
        aimY: -2000,
      });
      seq += 1;

      predictor.addInput(frame);
      world.enqueueInput(player.id, frame);
      world.step();
      if (tick % 4 === 0) {
        predictor.reconcile(serverSnapshot(player), world.now);
      }
    }

    predictor.reconcile(serverSnapshot(player), world.now);
    expect(predictor.pendingCount).toBe(0);
    expect(predictor.state.x).toBeCloseTo(player.x, 6);
    expect(predictor.state.y).toBeCloseTo(player.y, 6);
    expect(predictor.state.stamina).toBeCloseTo(player.stamina, 5);
    expect(predictor.state.stamina).toBeLessThan(player.maxStamina);
    expect(SIM_DT_SEC).toBeGreaterThan(0);
  });

  it('mirrors the server swept dash per tick and reconciles mid-dash', () => {
    const world = new World({ seed: 7, mapData: OPEN_MAP });
    const player = world.addPlayer('local', { x: 0, y: -800 });
    const predictor = new LocalPredictor(
      serverSnapshot(player),
      world.now,
      OPEN_MAP,
    );
    const dashTick = 3;
    let seq = 0;

    for (let tick = 0; tick < 10; tick += 1) {
      const frame = input(seq, {
        pressedMask: tick === dashTick ? INPUT_PRESSED.DASH : 0,
        heldMask: tick > dashTick ? INPUT_HELD.DASH : 0,
        moveX: 1,
        moveY: -1,
        aimX: 0,
        aimY: -2000,
      });
      seq += 1;

      const beforeX = player.x;
      const beforeY = player.y;
      predictor.addInput(frame);
      world.enqueueInput(player.id, frame);
      world.step();

      // BUG-006: the first dash tick only covers one swept step, not the
      // whole dashDistance.
      if (tick === dashTick) {
        const firstStep = Math.hypot(player.x - beforeX, player.y - beforeY);
        expect(firstStep).toBeCloseTo(DASH_STEP, 3);
        expect(firstStep).toBeLessThan(BASE_STATS.dashDistance);
      }

      // Reconcile every tick, including snapshots taken mid-dash.
      predictor.reconcile(serverSnapshot(player), world.now);
      expect(predictor.state.x).toBeCloseTo(player.x, 6);
      expect(predictor.state.y).toBeCloseTo(player.y, 6);
      expect(predictor.state.stamina).toBeCloseTo(player.stamina, 5);
      expect(predictor.state.dashRemaining).toBeCloseTo(
        player.dashRemaining,
        6,
      );
      expect(predictor.state.dashDirX).toBeCloseTo(player.dashDirX, 6);
      expect(predictor.state.dashDirY).toBeCloseTo(player.dashDirY, 6);
    }

    // The held dash input stayed suppressed by the cooldown: only one dash.
    expect(predictor.state.stamina).toBeCloseTo(
      BASE_STATS.maxStamina - BASE_STATS.dashStaminaCost,
      5,
    );
  });

  it('replays a pending dash-start frame after a stale snapshot without self-blocking', () => {
    const world = new World({ seed: 7, mapData: OPEN_MAP });
    const player = world.addPlayer('local', { x: 0, y: -800 });
    const predictor = new LocalPredictor(
      serverSnapshot(player),
      world.now,
      OPEN_MAP,
    );
    const frame = input(0, {
      pressedMask: INPUT_PRESSED.DASH,
      moveX: 0,
      moveY: -1,
      aimX: 0,
      aimY: -2000,
    });

    predictor.addInput(frame);
    const predictedY = predictor.state.y;
    expect(predictedY).toBeCloseTo(player.y - DASH_STEP, 6);
    expect(predictor.state.dashRemaining).toBeCloseTo(
      BASE_STATS.dashDistance - DASH_STEP,
      6,
    );

    // Snapshot from a server that has not processed seq 0 yet. Replaying the
    // pending frame must start the dash again despite its own cooldown stamp.
    predictor.reconcile(serverSnapshot(player), world.now);
    expect(predictor.pendingCount).toBe(1);
    expect(predictor.state.y).toBeCloseTo(predictedY, 6);
    expect(predictor.state.dashRemaining).toBeCloseTo(
      BASE_STATS.dashDistance - DASH_STEP,
      6,
    );
    expect(predictor.state.stamina).toBeCloseTo(
      BASE_STATS.maxStamina - BASE_STATS.dashStaminaCost,
      6,
    );

    world.enqueueInput(player.id, frame);
    world.step();
    predictor.reconcile(serverSnapshot(player), world.now);
    expect(predictor.pendingCount).toBe(0);
    expect(predictor.state.y).toBeCloseTo(player.y, 6);
    expect(predictor.state.dashRemaining).toBeCloseTo(player.dashRemaining, 6);
  });

  it('normalizes fractional move input for the dash while walking stays analog', () => {
    const world = new World({ seed: 7, mapData: OPEN_MAP });
    const player = world.addPlayer('local', { x: 0, y: -800 });
    const predictor = new LocalPredictor(
      serverSnapshot(player),
      world.now,
      OPEN_MAP,
    );
    const startX = player.x;
    const startY = player.y;
    let seq = 0;

    // Fractional move input (0.5, 0) must still dash at full unit direction
    // and distance, matching the predictor tick for tick.
    for (let tick = 0; tick < DASH_TICKS; tick += 1) {
      const frame = input(seq, {
        pressedMask: tick === 0 ? INPUT_PRESSED.DASH : 0,
        moveX: 0.5,
        moveY: 0,
        aimX: 0,
        aimY: -2000,
      });
      seq += 1;
      predictor.addInput(frame);
      world.enqueueInput(player.id, frame);
      world.step();
      predictor.reconcile(serverSnapshot(player), world.now);

      expect(predictor.state.x).toBeCloseTo(player.x, 6);
      expect(predictor.state.y).toBeCloseTo(player.y, 6);
      expect(predictor.state.dashRemaining).toBeCloseTo(
        player.dashRemaining,
        6,
      );
      expect(predictor.state.dashDirX).toBeCloseTo(player.dashDirX, 6);
      expect(predictor.state.dashDirY).toBeCloseTo(player.dashDirY, 6);
    }

    expect(player.x - startX).toBeCloseTo(BASE_STATS.dashDistance, 3);
    expect(player.y - startY).toBeCloseTo(0, 6);
    expect(predictor.state.x).toBeCloseTo(player.x, 6);

    // Analog walking magnitude is preserved once the dash has finished.
    const beforeWalkX = player.x;
    const walkFrame = input(seq, {
      moveX: 0.5,
      moveY: 0,
      aimX: 0,
      aimY: -2000,
    });
    seq += 1;
    predictor.addInput(walkFrame);
    world.enqueueInput(player.id, walkFrame);
    world.step();
    predictor.reconcile(serverSnapshot(player), world.now);

    expect(player.x - beforeWalkX).toBeCloseTo(
      0.5 * BASE_STATS.moveSpeed * SIM_DT_SEC,
      6,
    );
    expect(predictor.state.x).toBeCloseTo(player.x, 6);
  });

  it('suppresses a held dash after attaching to a mid-dash snapshot until cooldown elapses', () => {
    const world = new World({ seed: 7, mapData: OPEN_MAP });
    const player = world.addPlayer('local', { x: 0, y: -800 });
    const dashStart = input(0, {
      pressedMask: INPUT_PRESSED.DASH,
      moveY: -1,
      aimX: 0,
      aimY: -2000,
    });
    world.enqueueInput(player.id, dashStart);
    world.step();
    expect(player.dashRemaining).toBeGreaterThan(0);

    const predictor = new LocalPredictor(
      serverSnapshot(player),
      world.now,
      OPEN_MAP,
    );
    let seq = 1;

    for (let tick = 0; tick < 12; tick += 1) {
      const frame = input(seq, {
        pressedMask: INPUT_PRESSED.DASH,
        heldMask: INPUT_HELD.DASH,
        moveY: -1,
        aimX: 0,
        aimY: -2000,
      });
      seq += 1;
      predictor.addInput(frame);
      world.enqueueInput(player.id, frame);
      world.step();
      if (tick % 2 === 0) {
        predictor.reconcile(serverSnapshot(player), world.now);
      }
      expect(predictor.state.y).toBeCloseTo(player.y, 6);
      expect(predictor.state.stamina).toBeCloseTo(player.stamina, 5);
      expect(predictor.state.dashRemaining).toBeCloseTo(
        player.dashRemaining,
        6,
      );
    }

    expect(player.stamina).toBeCloseTo(
      BASE_STATS.maxStamina - BASE_STATS.dashStaminaCost,
      5,
    );
  });
});
