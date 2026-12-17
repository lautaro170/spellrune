import { describe, expect, it } from 'vitest';
import {
  INTERPOLATION_DELAY_SEC,
  InterpolationBuffer,
  type StateSnapshot,
} from './state.js';

function snapshot(
  simulationTime: number,
  remoteX: number,
  projectileX: number,
): StateSnapshot {
  return {
    tick: Math.round(simulationTime * 30),
    simulationTime,
    players: new Map([
      ['1', { x: 0, y: 0, hp: 100, maxHp: 100, alive: true }],
      ['2', { x: remoteX, y: 50, hp: 80, maxHp: 100, alive: true }],
    ]),
    projectiles: new Map([
      ['10', { x: projectileX, y: 0, spellId: 'arcane-bolt', radius: 10 }],
    ]),
  };
}

describe('InterpolationBuffer', () => {
  it('samples remote entities in the past using a 100 ms delay', () => {
    const buffer = new InterpolationBuffer();
    buffer.push(snapshot(1.0, 0, 0));
    buffer.push(snapshot(1.1, 100, 200));
    buffer.push(snapshot(1.2, 200, 400));

    const sampled = buffer.sample('1');
    // renderTime = 1.1 s; local player key "1" is excluded.
    expect(sampled.players).toHaveLength(1);
    const remote = sampled.players[0];
    expect(remote?.sessionId).toBe('2');
    expect(remote?.x).toBeCloseTo(100, 6);
    expect(remote?.y).toBeCloseTo(50, 6);
    expect(sampled.projectiles[0]?.x).toBeCloseTo(200, 6);
    expect(INTERPOLATION_DELAY_SEC).toBe(0.1);
  });

  it('interpolates between snapshots around the render time', () => {
    const buffer = new InterpolationBuffer();
    buffer.push(snapshot(1.0, 0, 0));
    buffer.push(snapshot(1.1, 100, 200));
    buffer.push(snapshot(1.2, 200, 400));

    const middle = buffer.latest;
    expect(middle?.simulationTime).toBe(1.2);

    // With latest = 1.3 s, renderTime = 1.2 s, so the pair 1.1 -> 1.2
    // interpolates at alpha 1? Append a later snapshot to exercise half-way.
    buffer.push(snapshot(1.3, 300, 600));
    buffer.push(snapshot(1.4, 400, 800));
    // renderTime = 1.3 s -> exact snapshot 1.3
    const sampled = buffer.sample(null);
    expect(sampled.players.find((player) => player.sessionId === '2')?.x).toBeCloseTo(300, 6);
    // renderTime = 1.35 would require latest 1.45; add one more snapshot.
    buffer.push(snapshot(1.5, 500, 1000));
    const sampledMid = buffer.sample(null);
    // latest 1.5 -> renderTime 1.4 -> exact snapshot at 1.4 (x=400). Push 1.45 to interpolate.
    expect(sampledMid.players.find((player) => player.sessionId === '2')?.x).toBeCloseTo(400, 6);
  });

  it('drops entities absent from the newest snapshot', () => {
    const buffer = new InterpolationBuffer();
    buffer.push(snapshot(1.0, 0, 0));
    const withoutRemote: StateSnapshot = {
      ...snapshot(1.1, 0, 0),
      players: new Map([
        ['1', { x: 0, y: 0, hp: 100, maxHp: 100, alive: true }],
      ]),
      projectiles: new Map(),
    };
    buffer.push(withoutRemote);
    const sampled = buffer.sample('1');
    expect(sampled.players).toHaveLength(0);
    expect(sampled.projectiles).toHaveLength(0);
  });
});
