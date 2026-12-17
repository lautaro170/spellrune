import type { Vec2 } from './types.js';

const EPSILON = 1e-9;
const TAU = Math.PI * 2;

export const ZERO: Vec2 = Object.freeze({ x: 0, y: 0 });

export function vec(x: number, y: number): Vec2 {
  return { x, y };
}

export function add(a: Vec2, b: Vec2): Vec2 {
  return { x: a.x + b.x, y: a.y + b.y };
}

export function subtract(a: Vec2, b: Vec2): Vec2 {
  return { x: a.x - b.x, y: a.y - b.y };
}

export function scale(v: Vec2, factor: number): Vec2 {
  return { x: v.x * factor, y: v.y * factor };
}

export function dot(a: Vec2, b: Vec2): number {
  return a.x * b.x + a.y * b.y;
}

export function lengthSquared(v: Vec2): number {
  return dot(v, v);
}

export function length(v: Vec2): number {
  return Math.sqrt(lengthSquared(v));
}

export function distance(a: Vec2, b: Vec2): number {
  return length(subtract(a, b));
}

export function normalize(v: Vec2): Vec2 {
  const len = length(v);
  if (len <= EPSILON) {
    return ZERO;
  }
  return { x: v.x / len, y: v.y / len };
}

export function angleOf(v: Vec2): number {
  return Math.atan2(v.y, v.x);
}

export function fromAngle(angle: number, magnitude = 1): Vec2 {
  return { x: Math.cos(angle) * magnitude, y: Math.sin(angle) * magnitude };
}

export function rotate(v: Vec2, angle: number): Vec2 {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return {
    x: v.x * cos - v.y * sin,
    y: v.x * sin + v.y * cos,
  };
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Symmetric fan around an aim angle. One projectile points along aim;
 * two or more are evenly spread across the arc, always including the center
 * for odd counts.
 */
export function fan(
  aimAngle: number,
  count: number,
  spreadRadians: number,
): Vec2[] {
  if (!Number.isInteger(count) || count < 1) {
    throw new RangeError('fan count must be a positive integer');
  }
  if (spreadRadians < 0) {
    throw new RangeError('fan spread must be non-negative');
  }
  if (count === 1) {
    return [fromAngle(aimAngle)];
  }
  const step = spreadRadians / (count - 1);
  const start = aimAngle - spreadRadians / 2;
  const directions: Vec2[] = [];
  for (let i = 0; i < count; i += 1) {
    directions.push(fromAngle(start + step * i));
  }
  return directions;
}

/**
 * Evenly spaced 360-degree ring starting at aimAngle. Even counts produce
 * opposite pairs; odd counts produce a symmetric set around aimAngle.
 */
export function ring(aimAngle: number, count: number): Vec2[] {
  if (!Number.isInteger(count) || count < 1) {
    throw new RangeError('ring count must be a positive integer');
  }
  const step = TAU / count;
  const directions: Vec2[] = [];
  for (let i = 0; i < count; i += 1) {
    directions.push(fromAngle(aimAngle + step * i));
  }
  return directions;
}

export interface SweptHit {
  readonly t: number;
  readonly point: Vec2;
}

/**
 * First intersection of segment [from, to] with a circle, returned as a
 * normalized segment parameter t in [0, 1]. Starting inside the circle hits
 * at t = 0. Returns null when there is no hit in the segment.
 */
export function segmentCircleFirstHit(
  from: Vec2,
  to: Vec2,
  center: Vec2,
  radius: number,
): SweptHit | null {
  if (radius < 0) {
    throw new RangeError('circle radius must be non-negative');
  }
  const delta = subtract(to, from);
  const offset = subtract(from, center);
  const a = lengthSquared(delta);
  const c = lengthSquared(offset) - radius * radius;

  if (c <= 0) {
    return { t: 0, point: from };
  }
  if (a <= EPSILON) {
    return null;
  }

  const b = 2 * dot(offset, delta);
  const discriminant = b * b - 4 * a * c;
  if (discriminant < 0) {
    return null;
  }

  const sqrtDiscriminant = Math.sqrt(discriminant);
  const t = (-b - sqrtDiscriminant) / (2 * a);
  if (t < 0 || t > 1) {
    return null;
  }
  return {
    t,
    point: {
      x: from.x + delta.x * t,
      y: from.y + delta.y * t,
    },
  };
}
