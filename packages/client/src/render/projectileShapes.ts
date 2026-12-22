import type { Vec2 } from '@spellrune/shared';

/**
 * Visual-only projectile silhouettes. Collision still uses the server's
 * circular radius; these shapes are purely presentation.
 */
export type ProjectileShapeKind = 'circle' | 'wave' | 'shard';

export interface ProjectileGeometry {
  readonly kind: ProjectileShapeKind;
  /** Circle radius for circles; nominal projectile radius for crescents. */
  readonly radius: number;
  /** Local-space crescent outline with its nose along +X; empty for circles. */
  readonly points: readonly Vec2[];
  /** Flattened copy of `points` for Pixi `Graphics.poly`; empty for circles. */
  readonly polygon: number[];
}

interface CrescentSpec {
  readonly kind: 'wave' | 'shard';
  readonly outerRadiusScale: number;
  readonly halfSweepRad: number;
  readonly innerRatio: number;
  readonly segments: number;
}

const CRESCENT_SPECS: ReadonlyMap<string, CrescentSpec> = new Map([
  [
    'flame-wave',
    {
      kind: 'wave',
      outerRadiusScale: 1,
      halfSweepRad: 0.85,
      innerRatio: 0.55,
      segments: 8,
    },
  ],
  [
    'star-dust',
    {
      kind: 'shard',
      outerRadiusScale: 1.25,
      halfSweepRad: 0.95,
      innerRatio: 0.45,
      segments: 8,
    },
  ],
]);

function crescentPoints(radius: number, spec: CrescentSpec): Vec2[] {
  const outerRadius = radius * spec.outerRadiusScale;
  const points: Vec2[] = [];

  // Leading edge: outer arc from the trailing-left tip to the trailing-right tip.
  for (let index = 0; index <= spec.segments; index += 1) {
    const t = -1 + (2 * index) / spec.segments;
    const theta = t * spec.halfSweepRad;
    points.push({
      x: outerRadius * Math.cos(theta),
      y: outerRadius * Math.sin(theta),
    });
  }

  // Trailing edge: inner arc back to the tips, tapering to sharp ends.
  for (let index = spec.segments - 1; index >= 1; index -= 1) {
    const t = -1 + (2 * index) / spec.segments;
    const theta = t * spec.halfSweepRad;
    const innerRadius =
      outerRadius * (spec.innerRatio + (1 - spec.innerRatio) * Math.abs(t) ** 2);
    points.push({
      x: innerRadius * Math.cos(theta),
      y: innerRadius * Math.sin(theta),
    });
  }

  return points;
}

function flattenPoints(points: readonly Vec2[]): number[] {
  const flattened: number[] = [];
  for (const point of points) {
    flattened.push(point.x, point.y);
  }
  return flattened;
}

/** Flight direction in radians from a velocity vector; zero vector falls back to 0. */
export function velocityAngle(vx: number, vy: number): number {
  if (!Number.isFinite(vx) || !Number.isFinite(vy)) {
    return 0;
  }
  if (vx === 0 && vy === 0) {
    return 0;
  }
  return Math.atan2(vy, vx);
}

/** Selects the projectile silhouette for a spell and builds its local-space geometry. */
export function projectileGeometry(
  spellId: string,
  radius: number,
): ProjectileGeometry {
  const safeRadius = Number.isFinite(radius) && radius > 0 ? radius : 0;
  const spec = CRESCENT_SPECS.get(spellId);
  if (spec === undefined) {
    return {
      kind: 'circle',
      radius: safeRadius,
      points: [],
      polygon: [],
    };
  }

  const points = crescentPoints(safeRadius, spec);
  return {
    kind: spec.kind,
    radius: safeRadius,
    points,
    polygon: flattenPoints(points),
  };
}

/** Rotation applied to a projectile's Graphics: flight angle for crescents, 0 for circles. */
export function projectileRotation(
  kind: ProjectileShapeKind,
  angle: number,
): number {
  if (kind === 'circle') {
    return 0;
  }
  return Number.isFinite(angle) ? angle : 0;
}
