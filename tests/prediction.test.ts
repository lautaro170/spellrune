import { describe, expect, it } from 'vitest';
import {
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
});
