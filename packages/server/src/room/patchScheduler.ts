/**
 * Drift-compensated state-patch cadence math.
 *
 * `@colyseus/core` arms patches with a naive `setInterval(broadcastPatch,
 * patchRate)`. Hosts with coarse timer granularity (Windows ~15.6 ms) round a
 * 50 ms interval up to ~62.5 ms (~16 Hz instead of the configured 20 Hz).
 * Scheduling each patch against an absolute deadline on the original grid
 * keeps the average cadence at the configured rate and skips beats missed by a
 * late timer instead of firing a catch-up burst.
 */

export interface PatchDeadline {
  /** Absolute timestamp (same clock as `now`) of the next patch deadline. */
  nextPatchAt: number;
  /** Delay before arming the next timer; always >= 0. */
  delayMs: number;
}

/**
 * Advances the patch deadline after the timer for `scheduledAt` fired at `now`.
 * The next deadline is the first point of the `scheduledAt + k * intervalMs`
 * grid strictly after `now`, so:
 * - rounding of individual timer delays never accumulates into cadence drift;
 * - a timer that fires one or more intervals late skips the missed beats
 *   rather than replaying them back-to-back to catch up.
 */
export function nextPatchDeadline(
  now: number,
  scheduledAt: number,
  intervalMs: number,
): PatchDeadline {
  const steps = Math.max(1, Math.floor((now - scheduledAt) / intervalMs) + 1);
  const nextPatchAt = scheduledAt + steps * intervalMs;
  return { nextPatchAt, delayMs: Math.max(0, nextPatchAt - now) };
}
