import { COMBAT } from '@spellrune/shared';

/**
 * Pure, time-driven visuals for FEAT-008 Cinder Bomb effects. Both helpers are
 * evaluated per frame from simulation time; the scene renderer only applies
 * the returned alpha/scale to pooled Graphics (no redraw per frame).
 */

/** Server lifetime of a lingering Cinder field (shared combat constant). */
export const CINDER_FIELD_LIFETIME_SEC = COMBAT.cinderFieldDurationSec;

/** Blast rings start at 25% of the detonation radius and expand to full size. */
export const BLAST_START_SCALE = 0.25;

const FIELD_START_ALPHA = 0.78;
const FIELD_END_ALPHA = 0.18;
const BLAST_RING_ALPHA = 0.9;
const BLAST_FLASH_ALPHA = 0.6;

export interface CinderFieldVisual {
  readonly visible: boolean;
  /** 0 at field spawn, 1 at expiry. */
  readonly progress: number;
  /** Fade-out alpha for the pooled burn circle. */
  readonly alpha: number;
}

export interface CinderBlastVisual {
  readonly visible: boolean;
  /** 0 at detonation, 1 when the blast visual expires. */
  readonly progress: number;
  /** Ring scale relative to the full blast radius (0.25 → 1). */
  readonly scale: number;
  /** Expanding ring alpha. */
  readonly alpha: number;
  /** Center flash alpha; fades faster than the ring. */
  readonly flashAlpha: number;
}

const HIDDEN_FIELD: CinderFieldVisual = {
  visible: false,
  progress: 1,
  alpha: 0,
};

const HIDDEN_BLAST: CinderBlastVisual = {
  visible: false,
  progress: 1,
  scale: 1,
  alpha: 0,
  flashAlpha: 0,
};

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

/**
 * Fading burn circle for a lingering Cinder field. `expiresAt` and `now` are
 * simulation-time seconds; the field has no `startedAt`, so progress assumes
 * the server's 1.0 s lifetime.
 */
export function fieldVisual(
  expiresAt: number,
  now: number,
  lifetimeSec: number = CINDER_FIELD_LIFETIME_SEC,
): CinderFieldVisual {
  if (
    !Number.isFinite(expiresAt) ||
    !Number.isFinite(now) ||
    !Number.isFinite(lifetimeSec) ||
    lifetimeSec <= 0
  ) {
    return HIDDEN_FIELD;
  }
  const remaining = expiresAt - now;
  if (!(remaining > 0)) {
    return HIDDEN_FIELD;
  }
  const progress = clamp01(1 - remaining / lifetimeSec);
  const alpha =
    FIELD_START_ALPHA + (FIELD_END_ALPHA - FIELD_START_ALPHA) * progress;
  return { visible: true, progress, alpha };
}

/**
 * Expanding ring + flash for a Cinder detonation. `startedAt`, `expiresAt`
 * and `now` are simulation-time seconds; the ring eases out from 25% to the
 * full detonation radius while both alphas fade.
 */
export function blastVisual(
  startedAt: number,
  expiresAt: number,
  now: number,
): CinderBlastVisual {
  if (
    !Number.isFinite(startedAt) ||
    !Number.isFinite(expiresAt) ||
    !Number.isFinite(now)
  ) {
    return HIDDEN_BLAST;
  }
  const duration = expiresAt - startedAt;
  if (!(duration > 0)) {
    return HIDDEN_BLAST;
  }
  const elapsed = now - startedAt;
  if (!(elapsed < duration)) {
    return HIDDEN_BLAST;
  }
  const progress = clamp01(elapsed / duration);
  const eased = 1 - (1 - progress) * (1 - progress);
  const remaining = 1 - progress;
  return {
    visible: true,
    progress,
    scale: BLAST_START_SCALE + (1 - BLAST_START_SCALE) * eased,
    alpha: BLAST_RING_ALPHA * remaining,
    flashAlpha: BLAST_FLASH_ALPHA * remaining * remaining,
  };
}
