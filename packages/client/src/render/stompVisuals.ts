import { COMBAT } from '@spellrune/shared';

/**
 * Pure, time-driven visuals for FEAT-014 Star Dust cast pulses. The scene
 * renderer applies the returned scale/alpha to pooled Graphics and uses the
 * shake helpers to offset the world container (client-only presentation).
 */

/** Server lifetime of a Star Dust cast pulse visual. */
export const STOMP_PULSE_LIFETIME_SEC = COMBAT.stompPulseVisualSec;

/** Shockwave ring starts at 25% of the cast max range and expands to full. */
export const STOMP_PULSE_START_SCALE = 0.25;

/** Fixed number of deterministic radial dust puffs per pulse. */
export const STOMP_DUST_PUFF_COUNT = 12;

/** Peak camera shake amplitude in world units at pulse spawn. */
export const STOMP_SHAKE_MAX_AMPLITUDE = 10;

/** A pulse shakes the camera only within radius * this factor. */
export const STOMP_SHAKE_PROXIMITY_FACTOR = 1.25;

const STOMP_RING_ALPHA = 0.9;

export interface StompPulseVisual {
  readonly visible: boolean;
  /** 0 at cast, 1 at visual expiry. */
  readonly progress: number;
  /** Ring scale relative to the cast max range (0.25 → 1). */
  readonly scale: number;
  /** Ring and dust fade-out alpha. */
  readonly alpha: number;
}

export interface StompDustPuff {
  /** Radians around the pulse centre. */
  readonly angle: number;
  /** Radial distance from the pulse centre in world units. */
  readonly distance: number;
  /** Puff diameter/radius scale in world units. */
  readonly scale: number;
  /** Relative opacity multiplier (0..1). */
  readonly alpha: number;
}

export interface StompPulseLike {
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly startedAt: number;
  readonly expiresAt: number;
}

export interface StompShakeOffset {
  readonly x: number;
  readonly y: number;
}

export interface StompCameraShake {
  readonly amplitude: number;
  readonly x: number;
  readonly y: number;
}

const HIDDEN_PULSE: StompPulseVisual = {
  visible: false,
  progress: 1,
  scale: 1,
  alpha: 0,
};

const ZERO_SHAKE: StompCameraShake = { amplitude: 0, x: 0, y: 0 };

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function unitHash(index: number, salt: number): number {
  let x =
    Math.imul(index + 1, 0x9e3779b1) ^ Math.imul(salt + 1, 0x85ebca6b);
  x = Math.imul(x ^ (x >>> 15), 0x2c1b3c6d);
  x = Math.imul(x ^ (x >>> 12), 0x297a2d39);
  x = (x ^ (x >>> 15)) >>> 0;
  return x / 0xffffffff;
}

/**
 * Expanding ground ring for a Star Dust cast pulse. `startedAt`, `expiresAt`
 * and `now` are simulation-time seconds. Guards invalid ranges so the renderer
 * can hide the ring instead of producing non-finite transforms.
 */
export function stompPulseVisual(
  startedAt: number,
  expiresAt: number,
  now: number,
): StompPulseVisual {
  if (
    !Number.isFinite(startedAt) ||
    !Number.isFinite(expiresAt) ||
    !Number.isFinite(now)
  ) {
    return HIDDEN_PULSE;
  }
  const duration = expiresAt - startedAt;
  if (!(duration > 0)) {
    return HIDDEN_PULSE;
  }
  const elapsed = now - startedAt;
  if (!(elapsed < duration)) {
    return HIDDEN_PULSE;
  }
  const progress = clamp01(elapsed / duration);
  const eased = 1 - (1 - progress) * (1 - progress);
  const remaining = 1 - progress;
  return {
    visible: true,
    progress,
    scale: STOMP_PULSE_START_SCALE + (1 - STOMP_PULSE_START_SCALE) * eased,
    alpha: STOMP_RING_ALPHA * remaining,
  };
}

/**
 * Deterministic radial dust puffs spread around the pulse centre. Specs are
 * derived only from the pulse radius (no RNG or wall clock), so every frame
 * and every client agrees on the layout.
 */
export function stompDustPuffs(radius: number): readonly StompDustPuff[] {
  const safeRadius = Number.isFinite(radius) && radius > 0 ? radius : 0;
  const puffs: StompDustPuff[] = [];
  for (let index = 0; index < STOMP_DUST_PUFF_COUNT; index += 1) {
    const slot = (Math.PI * 2) / STOMP_DUST_PUFF_COUNT;
    const angle =
      index * slot + (unitHash(index, 1) - 0.5) * slot * 0.35;
    const radial = unitHash(index, 2);
    const size = unitHash(index, 3);
    const distance = safeRadius * (0.35 + 0.55 * radial);
    const scale =
      safeRadius > 0 ? safeRadius * (0.035 + 0.03 * size) : 1;
    const alpha = 0.4 + 0.4 * (1 - radial * 0.5);
    puffs.push({ angle, distance, scale, alpha });
  }
  return puffs;
}

/**
 * Camera shake amplitude for one pulse: zero when the pulse is invalid,
 * expired, or farther than `radius * STOMP_SHAKE_PROXIMITY_FACTOR` from the
 * camera; otherwise decays quadratically over the pulse lifetime.
 */
export function stompPulseShakeAmplitude(
  pulse: StompPulseLike,
  cameraX: number,
  cameraY: number,
  now: number,
  maxAmplitude: number = STOMP_SHAKE_MAX_AMPLITUDE,
): number {
  if (
    !Number.isFinite(pulse.x) ||
    !Number.isFinite(pulse.y) ||
    !Number.isFinite(pulse.radius) ||
    !Number.isFinite(cameraX) ||
    !Number.isFinite(cameraY) ||
    !Number.isFinite(now) ||
    !Number.isFinite(maxAmplitude) ||
    !(pulse.radius > 0) ||
    !(maxAmplitude > 0)
  ) {
    return 0;
  }
  const visual = stompPulseVisual(pulse.startedAt, pulse.expiresAt, now);
  if (!visual.visible) {
    return 0;
  }
  const distance = Math.hypot(pulse.x - cameraX, pulse.y - cameraY);
  if (!(distance <= pulse.radius * STOMP_SHAKE_PROXIMITY_FACTOR)) {
    return 0;
  }
  const remaining = 1 - visual.progress;
  const amplitude = maxAmplitude * remaining * remaining;
  return Math.max(0, Math.min(maxAmplitude, amplitude));
}

/**
 * Deterministic bounded camera offset from simulation time. Each component is
 * bounded by the (clamped) amplitude so shake can never drift the view.
 */
export function stompShakeOffset(
  amplitude: number,
  now: number,
): StompShakeOffset {
  if (!Number.isFinite(amplitude) || !Number.isFinite(now)) {
    return { x: 0, y: 0 };
  }
  const bounded = Math.max(
    0,
    Math.min(STOMP_SHAKE_MAX_AMPLITUDE, amplitude),
  );
  if (!(bounded > 0)) {
    return { x: 0, y: 0 };
  }
  return {
    x: bounded * Math.sin(now * 173),
    y: bounded * Math.sin(now * 211 + 1.3),
  };
}

/**
 * Combined client-only camera shake for all active pulses. Uses the strongest
 * near pulse so stacked casts stay bounded, and never mutates the camera.
 */
export function stompCameraShake(
  pulses: readonly StompPulseLike[],
  camera: { readonly x: number; readonly y: number },
  now: number,
): StompCameraShake {
  if (
    !Number.isFinite(camera.x) ||
    !Number.isFinite(camera.y) ||
    !Number.isFinite(now)
  ) {
    return ZERO_SHAKE;
  }
  let amplitude = 0;
  for (const pulse of pulses) {
    const candidate = stompPulseShakeAmplitude(
      pulse,
      camera.x,
      camera.y,
      now,
    );
    if (candidate > amplitude) {
      amplitude = candidate;
    }
  }
  if (!(amplitude > 0)) {
    return ZERO_SHAKE;
  }
  const offset = stompShakeOffset(amplitude, now);
  return { amplitude, x: offset.x, y: offset.y };
}
