import { describe, expect, it } from 'vitest';
import {
  INTERPOLATION_DELAY_SEC,
  InterpolationBuffer,
  OWN_PROJECTILE_MAX_EXTRAPOLATION_SEC,
  extractSnapshot,
  type ClientProjectileState,
  type ClientState,
  type PlayerSample,
  type ProjectileSample,
  type StateSnapshot,
} from '../packages/client/src/net/state.js';

interface ProjectileOptions {
  ownerId?: number;
  vx?: number;
  vy?: number;
  spellId?: string;
  radius?: number;
  angle?: number;
}

function projectile(
  x: number,
  y: number,
  options: ProjectileOptions = {},
): ProjectileSample {
  return {
    x,
    y,
    spellId: options.spellId ?? 'arcane-bolt',
    radius: options.radius ?? 10,
    angle: options.angle ?? 0,
    ...(options.ownerId === undefined ? {} : { ownerId: options.ownerId }),
    ...(options.vx === undefined ? {} : { vx: options.vx }),
    ...(options.vy === undefined ? {} : { vy: options.vy }),
  };
}

function snapshot(
  simulationTime: number,
  projectiles: Record<string, ProjectileSample>,
  players: Record<string, { x: number; y: number }> = {
    '1': { x: 0, y: 0 },
    '2': { x: 500, y: 0 },
  },
): StateSnapshot {
  const playerMap = new Map<string, PlayerSample>();
  for (const [key, value] of Object.entries(players)) {
    playerMap.set(key, {
      x: value.x,
      y: value.y,
      hp: 100,
      maxHp: 100,
      alive: true,
    });
  }
  return {
    tick: Math.round(simulationTime * 30),
    simulationTime,
    players: playerMap,
    projectiles: new Map(Object.entries(projectiles)),
  };
}

function clientMap<T>(entries: Record<string, T>): {
  forEach(callback: (value: T, key: string) => void): void;
} {
  return {
    forEach(callback: (value: T, key: string) => void): void {
      for (const [key, entry] of Object.entries(entries)) {
        callback(entry, key);
      }
    },
  };
}

function clientStateWithProjectiles(
  projectiles: Record<string, ClientProjectileState>,
): ClientState {
  return {
    tick: 30,
    simulationTime: 1.5,
    phase: 'playing',
    connectedPlayers: 1,
    countdownSecondsLeft: 0,
    winnerId: -1,
    endReason: '',
    ascensionHolderId: -1,
    ascensionEndsAt: 0,
    archonWarning: false,
    players: clientMap({}),
    projectiles: clientMap(projectiles),
    mobs: clientMap({}),
    walls: clientMap({}),
    drops: clientMap({}),
    puddles: clientMap({}),
    cinderFields: clientMap({}),
    cinderBlasts: clientMap({}),
    fuses: clientMap({}),
    hooks: clientMap({}),
    mobProjectiles: clientMap({}),
    stones: clientMap({}),
  };
}

function findProjectile(
  sampled: ReturnType<InterpolationBuffer['sample']>,
  id: string,
) {
  return sampled.projectiles.find((entry) => entry.id === id);
}

describe('FEAT-011 extractSnapshot projectile fields', () => {
  it('carries ownerId, vx, vy and derived angle into ProjectileSample', () => {
    const extracted = extractSnapshot(
      clientStateWithProjectiles({
        '10': {
          ownerId: 1,
          spellId: 'flame-wave',
          x: 120,
          y: -40,
          vx: 3,
          vy: -4,
          radius: 28,
        },
        '20': {
          ownerId: 2,
          spellId: 'star-dust',
          x: 10,
          y: 20,
          vx: 0,
          vy: 0,
          radius: 8,
        },
      }),
    );

    expect(extracted.projectiles.get('10')).toMatchObject({
      x: 120,
      y: -40,
      spellId: 'flame-wave',
      radius: 28,
      ownerId: 1,
      vx: 3,
      vy: -4,
    });
    expect(extracted.projectiles.get('10')?.angle).toBeCloseTo(
      Math.atan2(-4, 3),
      9,
    );
    expect(extracted.projectiles.get('20')).toMatchObject({
      ownerId: 2,
      vx: 0,
      vy: 0,
    });
    expect(extracted.projectiles.get('20')?.angle).toBe(0);
  });
});

describe('FEAT-011 own projectile rendering', () => {
  it('keeps documented interpolation constants unchanged', () => {
    expect(INTERPOLATION_DELAY_SEC).toBe(0.1);
    expect(OWN_PROJECTILE_MAX_EXTRAPOLATION_SEC).toBe(0.06);
  });

  it('renders own projectiles from latest and remotes at the 100 ms sample', () => {
    const buffer = new InterpolationBuffer();
    // Own projectile: velocity (1000, -100); remote projectile: velocity (1000, 0).
    buffer.push(
      snapshot(1.0, {
        '10': projectile(100, 50, { ownerId: 1, vx: 1000, vy: -100 }),
        '20': projectile(0, 0, { ownerId: 2, vx: 1000, vy: 0 }),
      }),
    );
    buffer.push(
      snapshot(1.1, {
        '10': projectile(200, 40, { ownerId: 1, vx: 1000, vy: -100 }),
        '20': projectile(100, 0, { ownerId: 2, vx: 1000, vy: 0 }),
      }),
    );
    buffer.push(
      snapshot(1.2, {
        '10': projectile(300, 30, { ownerId: 1, vx: 1000, vy: -100 }),
        '20': projectile(200, 0, { ownerId: 2, vx: 1000, vy: 0 }),
      }),
    );

    const sampled = buffer.sample('1', 1.23);
    expect(sampled.projectiles).toHaveLength(2);
    expect(sampled.projectiles.map((entry) => entry.id).sort()).toEqual([
      '10',
      '20',
    ]);

    // Own: latest (300, 30) + (1000, -100) * (1.23 - 1.2).
    const own = findProjectile(sampled, '10');
    expect(own?.x).toBeCloseTo(330, 6);
    expect(own?.y).toBeCloseTo(27, 6);

    // Remote: render time is 1.2 - 0.1 = 1.1, i.e. x = 100, not latest 200 and
    // not extrapolated to 230.
    const remote = findProjectile(sampled, '20');
    expect(remote?.x).toBeCloseTo(100, 6);
    expect(remote?.y).toBeCloseTo(0, 6);
  });

  it('extrapolates 0.03 s and 0.06 s and clamps slower/faster render times', () => {
    const buffer = new InterpolationBuffer();
    buffer.push(
      snapshot(1.2, {
        '10': projectile(300, 30, { ownerId: 1, vx: 1000, vy: -100 }),
      }),
    );

    const at003 = buffer.sample('1', 1.23).projectiles[0];
    expect(at003?.x).toBeCloseTo(330, 6);
    expect(at003?.y).toBeCloseTo(27, 6);

    const at006 = buffer.sample('1', 1.26).projectiles[0];
    expect(at006?.x).toBeCloseTo(360, 6);
    expect(at006?.y).toBeCloseTo(24, 6);

    // 0.2 s ahead clamps to 0.06 s of travel.
    const clamped = buffer.sample('1', 1.4).projectiles[0];
    expect(clamped?.x).toBeCloseTo(360, 6);
    expect(clamped?.y).toBeCloseTo(24, 6);

    // At or before latest, omitted, NaN, or ±Infinity: no extrapolation.
    for (const renderTime of [
      1.2,
      1.1,
      0,
      undefined,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
    ]) {
      const sampled =
        renderTime === undefined
          ? buffer.sample('1')
          : buffer.sample('1', renderTime);
      const entry = sampled.projectiles[0];
      expect(entry?.x).toBeCloseTo(300, 6);
      expect(entry?.y).toBeCloseTo(30, 6);
    }
  });

  it('renders latest-only own projectiles immediately and drops absent ones', () => {
    const buffer = new InterpolationBuffer();
    buffer.push(
      snapshot(1.0, {
        '10': projectile(100, 0, { ownerId: 1, vx: 1000, vy: 0 }),
      }),
    );
    buffer.push(
      snapshot(1.1, {
        '10': projectile(200, 0, { ownerId: 1, vx: 1000, vy: 0 }),
      }),
    );
    buffer.push(snapshot(1.2, {}));

    // Own projectile exists in older snapshots (including the one selected by
    // the 100 ms render time) but not in latest: it must disappear promptly.
    expect(buffer.sample('1', 1.23).projectiles).toEqual([]);
    expect(buffer.sample('1', 1.12).projectiles).toEqual([]);

    // Own projectile present only in the latest snapshot appears immediately.
    buffer.push(
      snapshot(1.3, {
        '11': projectile(700, 90, { ownerId: 1, vx: 500, vy: 0 }),
      }),
    );
    const immediate = buffer.sample('1', 1.3);
    expect(immediate.projectiles.map((entry) => entry.id)).toEqual(['11']);
    expect(immediate.projectiles[0]?.x).toBeCloseTo(700, 6);
    expect(immediate.projectiles[0]?.y).toBeCloseTo(90, 6);
  });

  it('never duplicates own projectiles that also exist in older snapshots', () => {
    const buffer = new InterpolationBuffer();
    for (const [simulationTime, ownX, remoteX] of [
      [1.0, 100, 0],
      [1.1, 200, 100],
      [1.2, 300, 200],
      [1.3, 400, 300],
    ] as const) {
      buffer.push(
        snapshot(simulationTime, {
          '10': projectile(ownX, 0, { ownerId: 1, vx: 1000, vy: 0 }),
          '20': projectile(remoteX, 0, { ownerId: 2, vx: 1000, vy: 0 }),
        }),
      );
    }

    // renderTime = 1.2 falls between snapshots 1.1/1.2, both of which still
    // contain own projectile '10'; latest is 1.3.
    const sampled = buffer.sample('1', 1.33);
    expect(sampled.projectiles.map((entry) => entry.id).sort()).toEqual([
      '10',
      '20',
    ]);
    expect(new Set(sampled.projectiles.map((entry) => entry.id)).size).toBe(
      sampled.projectiles.length,
    );
    // Own comes from latest 1.3 at x=400 + 1000 * 0.03, not from snapshot 1.2.
    expect(findProjectile(sampled, '10')?.x).toBeCloseTo(430, 6);
    // Remote comes from the 1.2 render sample.
    expect(findProjectile(sampled, '20')?.x).toBeCloseTo(200, 6);
  });

  it('treats legacy projectiles without ownerId as remote', () => {
    const buffer = new InterpolationBuffer();
    for (const [simulationTime, x] of [
      [1.0, 0],
      [1.1, 100],
      [1.2, 200],
    ] as const) {
      buffer.push(
        snapshot(simulationTime, {
          // No ownerId and no velocity fields (legacy fixture shape).
          '30': projectile(x, 0),
        }),
      );
    }

    const sampled = buffer.sample('1', 1.4);
    expect(sampled.projectiles).toHaveLength(1);
    expect(sampled.projectiles[0]?.id).toBe('30');
    expect(sampled.projectiles[0]?.x).toBeCloseTo(100, 6);
  });

  it('renders own projectiles with missing velocity at latest position without NaN', () => {
    const buffer = new InterpolationBuffer();
    buffer.push(
      snapshot(1.2, {
        '40': projectile(500, -20, { ownerId: 1 }),
      }),
    );
    const sampled = buffer.sample('1', 1.4);
    expect(sampled.projectiles).toHaveLength(1);
    expect(sampled.projectiles[0]?.x).toBeCloseTo(500, 6);
    expect(sampled.projectiles[0]?.y).toBeCloseTo(-20, 6);
  });

  it('treats null, empty, and non-numeric local keys as remote for every projectile', () => {
    const buffer = new InterpolationBuffer();
    for (const [simulationTime, x] of [
      [1.0, 100],
      [1.1, 200],
      [1.2, 300],
    ] as const) {
      buffer.push(
        snapshot(simulationTime, {
          '10': projectile(x, 0, { ownerId: 1, vx: 1000, vy: 0 }),
          '30': projectile(x, 0),
        }),
      );
    }

    // Baseline: no local key, 100 ms interpolation at renderTime = 1.1 -> x=200.
    const baseline = buffer.sample(null);
    expect(baseline.projectiles).toHaveLength(2);
    expect(findProjectile(baseline, '10')?.x).toBeCloseTo(200, 6);
    expect(findProjectile(baseline, '30')?.x).toBeCloseTo(200, 6);

    for (const localKey of [null, '', 'abc', '1abc', 'player-1']) {
      const sampled = buffer.sample(localKey, 1.4);
      expect(sampled.projectiles).toHaveLength(2);
      // No extrapolation and no latest-position rendering when the local owner
      // cannot be identified.
      expect(findProjectile(sampled, '10')?.x).toBeCloseTo(200, 6);
      expect(findProjectile(sampled, '30')?.x).toBeCloseTo(200, 6);
    }
  });
});
