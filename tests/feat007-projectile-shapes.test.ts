import { describe, expect, it } from 'vitest';
import {
  projectileGeometry,
  projectileRotation,
  velocityAngle,
  type ProjectileGeometry,
} from '../packages/client/src/render/projectileShapes.js';
import {
  InterpolationBuffer,
  extractSnapshot,
  type ClientProjectileState,
  type ClientState,
  type StateSnapshot,
} from '../packages/client/src/net/state.js';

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
    players: clientMap({}),
    projectiles: clientMap(projectiles),
    mobs: clientMap({}),
    walls: clientMap({}),
    drops: clientMap({}),
    puddles: clientMap({}),
    fuses: clientMap({}),
    hooks: clientMap({}),
    mobProjectiles: clientMap({}),
    stones: clientMap({}),
  };
}

function assertValidCrescent(geometry: ProjectileGeometry): void {
  expect(geometry.kind === 'wave' || geometry.kind === 'shard').toBe(true);
  expect(geometry.points.length).toBeGreaterThan(2);
  expect(geometry.polygon).toHaveLength(geometry.points.length * 2);
  const xs = geometry.points.map((point) => point.x);
  const ys = geometry.points.map((point) => point.y);
  for (const value of [...xs, ...ys, ...geometry.polygon]) {
    expect(Number.isFinite(value)).toBe(true);
  }
  // Nose faces local +X so rotation matches the flight angle.
  expect(Math.min(...xs)).toBeGreaterThan(0);
  // Symmetric about the flight axis.
  expect(Math.min(...ys) + Math.max(...ys)).toBeCloseTo(0, 6);
  // Simple outline: no self-intersections, no collinear zero-area degenerate polygon.
  const { area, selfIntersects } = polygonHealth(geometry.points);
  expect(Math.abs(area)).toBeGreaterThan(0);
  expect(selfIntersects).toBe(false);
  // Every point stays within a sane multiple of the collision radius.
  const maxDistance = Math.max(
    ...geometry.points.map((point) => Math.hypot(point.x, point.y)),
  );
  expect(maxDistance).toBeGreaterThan(0);
  expect(maxDistance).toBeLessThanOrEqual(geometry.radius * 1.5);
}

function polygonHealth(points: readonly { x: number; y: number }[]): {
  area: number;
  selfIntersects: boolean;
} {
  let area = 0;
  let selfIntersects = false;
  const count = points.length;
  for (let i = 0; i < count; i += 1) {
    const a = points[i];
    const b = points[(i + 1) % count];
    if (a === undefined || b === undefined) continue;
    area += a.x * b.y - b.x * a.y;
    for (let j = i + 2; j < count; j += 1) {
      if (i === 0 && j === count - 1) continue;
      const c = points[j];
      const d = points[(j + 1) % count];
      if (c === undefined || d === undefined) continue;
      if (segmentsIntersect(a, b, c, d)) selfIntersects = true;
    }
  }
  return { area: area / 2, selfIntersects };
}

function segmentsIntersect(
  a: { x: number; y: number },
  b: { x: number; y: number },
  c: { x: number; y: number },
  d: { x: number; y: number },
): boolean {
  const cross = (
    p: { x: number; y: number },
    q: { x: number; y: number },
    r: { x: number; y: number },
  ): number => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  const d1 = cross(a, b, c);
  const d2 = cross(a, b, d);
  const d3 = cross(c, d, a);
  const d4 = cross(c, d, b);
  return d1 * d2 < -1e-9 && d3 * d4 < -1e-9;
}

describe('FEAT-007 projectile shape mapping', () => {
  it('maps Flame Wave to wave, Star Dust to shard, and other spells to circle', () => {
    expect(projectileGeometry('flame-wave', 28).kind).toBe('wave');
    expect(projectileGeometry('star-dust', 8).kind).toBe('shard');
    for (const spellId of ['arcane-bolt', 'cinder-bomb']) {
      const geometry = projectileGeometry(spellId, 10);
      expect(geometry.kind).toBe('circle');
      expect(geometry.radius).toBe(10);
      expect(geometry.points).toHaveLength(0);
      expect(geometry.polygon).toHaveLength(0);
    }
  });

  it('builds valid crescents at base radii and after size buffs (Glass Archmage x2, Overload/catalyst scaling)', () => {
    // Base radii: Flame Wave 28, Star Dust 8.
    assertValidCrescent(projectileGeometry('flame-wave', 28));
    assertValidCrescent(projectileGeometry('star-dust', 8));
    // Glass Archmage x2 (and larger stacked size multipliers produce integer radii).
    assertValidCrescent(projectileGeometry('flame-wave', 56));
    assertValidCrescent(projectileGeometry('star-dust', 16));
    assertValidCrescent(projectileGeometry('flame-wave', 84));
    // Tri-Fork keeps per-projectile radii unchanged.
    assertValidCrescent(projectileGeometry('star-dust', 8));
  });

  it('scales crescent geometry linearly with the projectile radius', () => {
    const base = projectileGeometry('flame-wave', 28);
    const doubled = projectileGeometry('flame-wave', 56);
    expect(doubled.points).toHaveLength(base.points.length);
    for (let index = 0; index < base.points.length; index += 1) {
      const basePoint = base.points[index];
      const doubledPoint = doubled.points[index];
      expect(basePoint).toBeDefined();
      expect(doubledPoint).toBeDefined();
      if (basePoint === undefined || doubledPoint === undefined) continue;
      expect(doubledPoint.x).toBeCloseTo(basePoint.x * 2, 6);
      expect(doubledPoint.y).toBeCloseTo(basePoint.y * 2, 6);
    }

    const shard = projectileGeometry('star-dust', 8);
    const buffedShard = projectileGeometry('star-dust', 16);
    expect(buffedShard.points).toHaveLength(shard.points.length);
  });

  it('guards invalid radii without producing non-finite geometry', () => {
    for (const radius of [0, -5, Number.NaN, Number.POSITIVE_INFINITY]) {
      const geometry = projectileGeometry('flame-wave', radius);
      expect(geometry.kind).toBe('wave');
      expect(Number.isFinite(geometry.radius)).toBe(true);
      for (const point of geometry.points) {
        expect(Number.isFinite(point.x)).toBe(true);
        expect(Number.isFinite(point.y)).toBe(true);
      }
    }
  });

  it('rotates crescents by the flight angle and leaves circles unrotated', () => {
    expect(projectileRotation('wave', Math.PI / 2)).toBeCloseTo(Math.PI / 2, 9);
    expect(projectileRotation('shard', -Math.PI / 3)).toBeCloseTo(-Math.PI / 3, 9);
    expect(projectileRotation('circle', Math.PI / 2)).toBe(0);
    expect(projectileRotation('wave', Number.NaN)).toBe(0);
    expect(projectileRotation('shard', Number.POSITIVE_INFINITY)).toBe(0);
  });
});

describe('FEAT-007 projectile angle extraction and interpolation', () => {
  it('derives angle from schema velocity components and falls back safely', () => {
    const snapshot = extractSnapshot(
      clientStateWithProjectiles({
        flame: {
          ownerId: 1,
          spellId: 'flame-wave',
          x: 10,
          y: 20,
          vx: 0,
          vy: 800,
          radius: 28,
        },
        shard: {
          ownerId: 1,
          spellId: 'star-dust',
          x: 0,
          y: 0,
          vx: -620,
          vy: 0,
          radius: 8,
        },
        zero: {
          ownerId: 1,
          spellId: 'arcane-bolt',
          x: 0,
          y: 0,
          vx: 0,
          vy: 0,
          radius: 10,
        },
        nonFinite: {
          ownerId: 1,
          spellId: 'cinder-bomb',
          x: 0,
          y: 0,
          vx: Number.NaN,
          vy: 10,
          radius: 14,
        },
      }),
    );

    expect(snapshot.projectiles.get('flame')?.angle).toBeCloseTo(Math.PI / 2, 9);
    expect(snapshot.projectiles.get('shard')?.angle).toBeCloseTo(Math.PI, 9);
    expect(snapshot.projectiles.get('zero')?.angle).toBe(0);
    expect(snapshot.projectiles.get('nonFinite')?.angle).toBe(0);
    // Position/projection fields are preserved alongside the angle.
    expect(snapshot.projectiles.get('flame')).toMatchObject({
      x: 10,
      y: 20,
      spellId: 'flame-wave',
      radius: 28,
    });
    expect(velocityAngle(3, 4)).toBeCloseTo(Math.atan2(4, 3), 12);
  });

  it('interpolates projectile position but uses the newer sample angle', () => {
    const buffer = new InterpolationBuffer();
    const makeSnapshot = (
      simulationTime: number,
      x: number,
      y: number,
      angle: number,
    ): StateSnapshot => ({
      tick: Math.round(simulationTime * 30),
      simulationTime,
      players: new Map(),
      projectiles: new Map([
        [
          '7',
          {
            x,
            y,
            spellId: 'flame-wave',
            radius: 28,
            angle,
          },
        ],
      ]),
    });

    buffer.push(makeSnapshot(1.0, 0, 0, 0));
    buffer.push(makeSnapshot(1.1, 100, 0, Math.PI / 2));
    buffer.push(makeSnapshot(1.2, 200, 0, Math.PI));

    // renderTime = 1.2 - 0.1 = 1.1, landing on the middle sample.
    const atMiddle = buffer.sample(null);
    expect(atMiddle.projectiles).toHaveLength(1);
    expect(atMiddle.projectiles[0]?.x).toBeCloseTo(100, 6);
    expect(atMiddle.projectiles[0]?.angle).toBeCloseTo(Math.PI / 2, 9);

    // Push another snapshot so renderTime (1.35 - 0.1 = 1.25) falls between
    // 1.2 and 1.3.
    buffer.push(makeSnapshot(1.3, 300, 0, (3 * Math.PI) / 2));
    buffer.push(makeSnapshot(1.35, 350, 0, (3 * Math.PI) / 2));
    const between = buffer.sample(null);
    const projectile = between.projectiles[0];
    expect(projectile).toBeDefined();
    expect(projectile?.x).toBeCloseTo(250, 6);
    // Interpolation uses the newer sample's angle (3π/2), not the older
    // interval's angle (π).
    expect(projectile?.angle).toBeCloseTo((3 * Math.PI) / 2, 9);
  });

  it('samples crescent rotation from extracted schema velocity through the full client pipeline', () => {
    const buffer = new InterpolationBuffer();
    const state = clientStateWithProjectiles({
      '9': {
        ownerId: 2,
        spellId: 'star-dust',
        x: 50,
        y: 60,
        vx: 0,
        vy: -620,
        radius: 8,
      },
    });
    state.simulationTime = 2.0;
    const snapshot = extractSnapshot(state);
    expect(snapshot.projectiles.get('9')?.angle).toBeCloseTo(-Math.PI / 2, 9);
    buffer.push(snapshot);
    buffer.push({ ...snapshot, simulationTime: 2.1 });
    const sampled = buffer.sample(null);
    const projectile = sampled.projectiles[0];
    expect(projectile).toBeDefined();
    if (projectile === undefined) return;
    const geometry = projectileGeometry(projectile.spellId, projectile.radius);
    expect(geometry.kind).toBe('shard');
    expect(projectileRotation(geometry.kind, projectile.angle)).toBeCloseTo(
      -Math.PI / 2,
      9,
    );
  });
});
