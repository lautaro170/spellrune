import {
  add,
  length,
  resolveCircleConvex,
  resolveCircleInsideConvex,
  scale,
} from './geometry.js';
import type { ConvexCollider, MapData } from './mapData.js';
import type { Vec2 } from './types.js';

const SOLVER_PASSES = 6;

export interface CircleMoveResult {
  readonly position: Vec2;
  readonly hitWall: boolean;
}

/**
 * Moves a circle by delta with dense anti-tunneling substeps, resolving
 * static walls, the playable boundary, and optional dynamic colliders.
 * Shared by server simulation and client prediction.
 */
export function moveCircle(
  map: Pick<MapData, 'bounds' | 'colliders'>,
  from: Vec2,
  delta: Vec2,
  radius: number,
  extraColliders: readonly ConvexCollider[] = [],
): CircleMoveResult {
  const distance = length(delta);
  if (distance <= 1e-9) {
    return { position: from, hitWall: false };
  }

  const maxStep = Math.max(1, radius * 0.5);
  const steps = Math.min(512, Math.ceil(distance / maxStep));
  const step = scale(delta, 1 / steps);

  let position = from;
  let hitWall = false;

  for (let i = 0; i < steps; i += 1) {
    position = add(position, step);

    for (let pass = 0; pass < SOLVER_PASSES; pass += 1) {
      let changed = false;

      const boundary = resolveCircleInsideConvex(
        position,
        radius,
        map.bounds,
      );
      if (boundary.collided) {
        position = boundary.position;
        changed = true;
        hitWall = true;
      }

      for (const collider of map.colliders) {
        const resolved = resolveCircleConvex(
          position,
          radius,
          collider.vertices,
        );
        if (resolved.collided) {
          position = resolved.position;
          changed = true;
          hitWall = true;
        }
      }

      for (const collider of extraColliders) {
        const resolved = resolveCircleConvex(
          position,
          radius,
          collider.vertices,
        );
        if (resolved.collided) {
          position = resolved.position;
          changed = true;
          hitWall = true;
        }
      }

      if (!changed) {
        break;
      }
    }
  }

  return { position, hitWall };
}
