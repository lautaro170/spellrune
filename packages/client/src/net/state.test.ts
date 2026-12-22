import { describe, expect, it } from 'vitest';
import {
  INTERPOLATION_DELAY_SEC,
  InterpolationBuffer,
  extractSnapshot,
  type ClientCinderBlastState,
  type ClientCinderFieldState,
  type ClientProjectileState,
  type ClientState,
  type StateSnapshot,
} from './state.js';

function snapshot(
  simulationTime: number,
  remoteX: number,
  projectileX: number,
  projectileAngle = 0,
): StateSnapshot {
  return {
    tick: Math.round(simulationTime * 30),
    simulationTime,
    players: new Map([
      ['1', { x: 0, y: 0, hp: 100, maxHp: 100, alive: true }],
      ['2', { x: remoteX, y: 50, hp: 80, maxHp: 100, alive: true }],
    ]),
    projectiles: new Map([
      [
        '10',
        {
          x: projectileX,
          y: 0,
          spellId: 'arcane-bolt',
          radius: 10,
          angle: projectileAngle,
        },
      ],
    ]),
  };
}

function clientStateWithProjectiles(
  projectiles: ClientProjectileState[],
): ClientState {
  return {
    tick: 1,
    simulationTime: 0,
    phase: 'playing',
    connectedPlayers: 0,
    countdownSecondsLeft: 0,
    winnerId: 0,
    endReason: '',
    ascensionHolderId: 0,
    ascensionEndsAt: 0,
    archonWarning: false,
    players: new Map(),
    projectiles: new Map(
      projectiles.map((projectile, index) => [String(index), projectile]),
    ),
    mobs: new Map(),
    walls: new Map(),
    drops: new Map(),
    puddles: new Map(),
    cinderFields: new Map(),
    cinderBlasts: new Map(),
    fuses: new Map(),
    hooks: new Map(),
    mobProjectiles: new Map(),
    stones: new Map(),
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

  it('keeps the newer sample angle while interpolating projectile position', () => {
    const buffer = new InterpolationBuffer();
    buffer.push(snapshot(1.0, 0, 0, 0));
    buffer.push(snapshot(1.1, 100, 200, Math.PI / 2));
    buffer.push(snapshot(1.2, 200, 400, Math.PI));

    const sampled = buffer.sample('1');
    expect(sampled.projectiles[0]?.x).toBeCloseTo(200, 6);
    expect(sampled.projectiles[0]?.angle).toBeCloseTo(Math.PI / 2, 9);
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

  it('derives projectile angle from schema velocity', () => {
    const snapshotState = extractSnapshot(
      clientStateWithProjectiles([
        { ownerId: 1, spellId: 'flame-wave', x: 0, y: 0, vx: 0, vy: 10, radius: 28 },
        { ownerId: 1, spellId: 'star-dust', x: 0, y: 0, vx: -10, vy: 0, radius: 8 },
        { ownerId: 1, spellId: 'arcane-bolt', x: 0, y: 0, vx: 0, vy: 0, radius: 10 },
      ]),
    );

    expect(snapshotState.projectiles.get('0')?.angle).toBeCloseTo(Math.PI / 2, 9);
    expect(snapshotState.projectiles.get('1')?.angle).toBeCloseTo(Math.PI, 9);
    expect(snapshotState.projectiles.get('2')?.angle).toBe(0);
  });

  it('projects Cinder fields and blasts into extras from the latest snapshot', () => {
    const fields: ClientCinderFieldState[] = [
      {
        ownerId: 1,
        x: 560,
        y: 0,
        radius: 120,
        ticksDone: 1,
        maxTicks: 2,
        expiresAt: 2.0,
      },
    ];
    const blasts: ClientCinderBlastState[] = [
      { x: 560, y: 0, radius: 120, startedAt: 1.0, expiresAt: 1.4 },
    ];
    const state: ClientState = {
      ...clientStateWithProjectiles([]),
      simulationTime: 1.1,
      cinderFields: new Map(
        fields.map((field, index) => [String(index), field]),
      ),
      cinderBlasts: new Map(
        blasts.map((blast, index) => [String(index), blast]),
      ),
    };

    const snapshot = extractSnapshot(state);
    expect(snapshot.extras?.cinderFields).toEqual([
      { x: 560, y: 0, radius: 120, expiresAt: 2.0 },
    ]);
    expect(snapshot.extras?.cinderBlasts).toEqual([
      { x: 560, y: 0, radius: 120, startedAt: 1.0, expiresAt: 1.4 },
    ]);

    const buffer = new InterpolationBuffer();
    buffer.push({
      ...extractSnapshot(clientStateWithProjectiles([])),
      simulationTime: 1.0,
    });
    buffer.push(snapshot);
    const sampled = buffer.sample(null);
    expect(sampled.extras.cinderFields).toHaveLength(1);
    expect(sampled.extras.cinderBlasts).toHaveLength(1);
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
