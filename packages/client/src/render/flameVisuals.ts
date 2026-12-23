import type { Vec2 } from '@spellrune/shared';

/**
 * Pure, deterministic Flame Wave (FEAT-014) flamethrower visuals. Geometry is
 * local-space with the plume nose along +X so the scene can rotate it by the
 * projectile flight angle; animation only varies scale/alpha/rotation.
 */

export const FLAME_EMBER_COUNT = 6;
export const FLAME_MIN_SCALE = 0.9;
export const FLAME_MAX_SCALE = 1.1;
export const FLAME_MIN_ALPHA = 0.75;
export const FLAME_MAX_ALPHA = 1;
export const FLAME_MAX_WOBBLE_RAD = 0.12;

export interface FlameFlicker {
  /** Uniform plume scale multiplier (bounded ~0.9..1.1). */
  readonly scale: number;
  /** Plume opacity multiplier (bounded 0.75..1). */
  readonly alpha: number;
  /** Small rotation wobble in radians added to the flight angle. */
  readonly wobble: number;
}

export interface FlamePlumeGeometry {
  /** Local-space outer orange plume outline (closed simple polygon). */
  readonly outerPoints: readonly Vec2[];
  /** Flattened copy of `outerPoints` for Pixi `Graphics.poly`. */
  readonly outerPolygon: number[];
  /** Local-space bright inner core outline. */
  readonly innerPoints: readonly Vec2[];
  /** Flattened copy of `innerPoints` for Pixi `Graphics.poly`. */
  readonly innerPolygon: number[];
  /** Hot rounded nozzle glow centre/radius at the plume tail. */
  readonly nozzleX: number;
  readonly nozzleY: number;
  readonly nozzleRadius: number;
  /** Horizontal extrema of the plume (nozzle side negative, tip positive). */
  readonly tailX: number;
  readonly tipX: number;
}

export interface FlameEmberVisual {
  /** Local-space offset behind the projectile (negative X). */
  readonly offsetX: number;
  readonly offsetY: number;
  readonly scale: number;
  readonly alpha: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function hashStringToUint32(value: string): number {
  const text = typeof value === 'string' ? value : '';
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function mixedUnit(baseHash: number, index: number, salt: number): number {
  let x =
    baseHash ^
    Math.imul(index + 1, 0x9e3779b1) ^
    Math.imul(salt + 1, 0x85ebca6b);
  x = Math.imul(x ^ (x >>> 15), 0x2c1b3c6d);
  x = Math.imul(x ^ (x >>> 12), 0x297a2d39);
  x = (x ^ (x >>> 15)) >>> 0;
  return x / 0xffffffff;
}

function flattenPoints(points: readonly Vec2[]): number[] {
  const flattened: number[] = [];
  for (const point of points) {
    flattened.push(point.x, point.y);
  }
  return flattened;
}

/** Stable 0..1 hash of a projectile id, used for deterministic flicker phases. */
export function projectileIdHash(projectileId: string): number {
  return hashStringToUint32(projectileId) / 0xffffffff;
}

/**
 * Deterministic flame flicker derived from the projectile id hash and
 * simulation time. All outputs stay within fixed bounds and are finite even
 * for invalid time input.
 */
export function flameFlicker(
  projectileId: string,
  simulationTime: number,
): FlameFlicker {
  const phase = projectileIdHash(projectileId) * Math.PI * 2;
  const time = Number.isFinite(simulationTime) ? simulationTime : 0;
  const scaleWave = 0.5 + 0.5 * Math.sin(time * 26 + phase);
  const alphaWave = 0.5 + 0.5 * Math.sin(time * 41 + phase * 1.7 + 1.1);
  const wobbleWave = Math.sin(time * 33 + phase * 0.6);
  return {
    scale: FLAME_MIN_SCALE + (FLAME_MAX_SCALE - FLAME_MIN_SCALE) * scaleWave,
    alpha: FLAME_MIN_ALPHA + (FLAME_MAX_ALPHA - FLAME_MIN_ALPHA) * alphaWave,
    wobble: FLAME_MAX_WOBBLE_RAD * wobbleWave,
  };
}

interface ConeParams {
  readonly radius: number;
  readonly tailX: number;
  readonly tipX: number;
  readonly baseHalfWidth: number;
  readonly segments: number;
  readonly seed: number;
  readonly raggedWidth: number;
  readonly raggedX: number;
  readonly taperPower: number;
  readonly tipShift: number;
}

function coneOutline(params: ConeParams): Vec2[] {
  const {
    radius,
    tailX,
    tipX,
    baseHalfWidth,
    segments,
    seed,
    raggedWidth,
    raggedX,
    taperPower,
    tipShift,
  } = params;
  const top: Vec2[] = [];
  const bottom: Vec2[] = [];
  for (let index = 0; index < segments; index += 1) {
    const t = index / segments;
    const taper = Math.pow(1 - t, taperPower);
    const topWidthJitter =
      1 +
      (mixedUnit(seed, index, 11) - 0.5) * 2 * raggedWidth * (0.3 + t);
    const bottomWidthJitter =
      1 +
      (mixedUnit(seed, index, 53) - 0.5) * 2 * raggedWidth * (0.3 + t);
    const topXJitter =
      (mixedUnit(seed, index, 23) - 0.5) * 2 * radius * raggedX * t * t;
    const bottomXJitter =
      (mixedUnit(seed, index, 67) - 0.5) * 2 * radius * raggedX * t * t;
    const baseX = tailX + (tipX - tailX) * t;
    top.push({
      x: baseX + topXJitter,
      y: -Math.max(0, baseHalfWidth * taper * topWidthJitter),
    });
    bottom.push({
      x: baseX + bottomXJitter,
      y: Math.max(0, baseHalfWidth * taper * bottomWidthJitter),
    });
  }
  const tipXJitter =
    (mixedUnit(seed, segments, 41) - 0.5) * 2 * radius * raggedX * 0.5;
  const tipYJitter =
    (mixedUnit(seed, segments, 37) - 0.5) * 2 * radius * tipShift;
  const points: Vec2[] = [...top, { x: tipX + tipXJitter, y: tipYJitter }];
  for (let index = bottom.length - 1; index >= 0; index -= 1) {
    const point = bottom[index];
    if (point !== undefined) {
      points.push(point);
    }
  }
  return points;
}

/**
 * Builds the Flame Wave plume geometry for a projectile radius: an orange
 * outer cone tapering to a ragged tip along +X, a bright inner core, and a
 * rounded nozzle glow at the tail. All coordinates are finite for any input.
 */
export function flamePlumeGeometry(radius: number): FlamePlumeGeometry {
  const safeRadius = Number.isFinite(radius) && radius > 0 ? radius : 0;
  const tailX = -safeRadius * 0.8;
  const tipX = safeRadius * 1.9;

  const outerPoints = coneOutline({
    radius: safeRadius,
    tailX,
    tipX,
    baseHalfWidth: safeRadius * 0.78,
    segments: 7,
    seed: hashStringToUint32('flame-wave:outer'),
    raggedWidth: 0.32,
    raggedX: 0.24,
    taperPower: 0.85,
    tipShift: 0.05,
  });
  const innerPoints = coneOutline({
    radius: safeRadius,
    tailX: -safeRadius * 0.55,
    tipX: safeRadius * 1.15,
    baseHalfWidth: safeRadius * 0.36,
    segments: 5,
    seed: hashStringToUint32('flame-wave:inner'),
    raggedWidth: 0.18,
    raggedX: 0.12,
    taperPower: 0.9,
    tipShift: 0.035,
  });

  return {
    outerPoints,
    outerPolygon: flattenPoints(outerPoints),
    innerPoints,
    innerPolygon: flattenPoints(innerPoints),
    nozzleX: -safeRadius * 0.68,
    nozzleY: 0,
    nozzleRadius: safeRadius * 0.32,
    tailX,
    tipX,
  };
}

/**
 * Deterministic ember trail specs behind a Flame Wave projectile. Offsets are
 * local-space (rotated by the flight angle in the renderer); every offset sits
 * behind the projectile (offsetX < 0 for a positive radius).
 */
export function flameEmbers(
  projectileId: string,
  radius: number,
): readonly FlameEmberVisual[] {
  const safeRadius = Number.isFinite(radius) && radius > 0 ? radius : 0;
  const baseHash = hashStringToUint32(projectileId);
  const embers: FlameEmberVisual[] = [];
  for (let index = 0; index < FLAME_EMBER_COUNT; index += 1) {
    const t = (index + 0.5) / FLAME_EMBER_COUNT;
    const along = mixedUnit(baseHash, index, 71);
    const side = mixedUnit(baseHash, index, 83);
    const size = mixedUnit(baseHash, index, 97);
    const shade = mixedUnit(baseHash, index, 109);
    const offsetX = -safeRadius * (0.85 + 1.35 * t + 0.25 * along);
    const offsetY = (side - 0.5) * safeRadius * (0.75 + 0.45 * t);
    const scale = Math.max(
      0.5,
      safeRadius * (0.04 + 0.045 * size) * (1.1 - 0.35 * t),
    );
    const alpha = clamp(
      0.35 + 0.45 * (1 - t) * (0.8 + 0.2 * shade),
      0.25,
      0.9,
    );
    embers.push({ offsetX, offsetY, scale, alpha });
  }
  return embers;
}
