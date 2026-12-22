import { describe, expect, it } from 'vitest';
import { STATE_PATCH_HZ } from '@spellrune/shared';
import { nextPatchDeadline } from './patchScheduler.js';

const INTERVAL_MS = 1000 / STATE_PATCH_HZ;
// Windows' default timer granularity: a 50 ms timer lands on the 62.5 ms tick.
const WINDOWS_TICK_MS = 15.625;

interface HostOptions {
  durationMs: number;
  /** Host timers only fire on multiples of this tick (coarse clock). */
  tickMs: number;
  /** Event-loop stall: timers due in [fromMs, toMs) fire at `toMs` instead. */
  stall?: { fromMs: number; toMs: number };
}

function quantize(now: number, delayMs: number, options: HostOptions): number {
  let fireAt = Math.ceil((now + delayMs) / options.tickMs) * options.tickMs;
  if (
    options.stall !== undefined &&
    fireAt >= options.stall.fromMs &&
    fireAt < options.stall.toMs
  ) {
    fireAt = options.stall.toMs;
  }
  return fireAt;
}

/** Mirrors ArenaRoom's self-rescheduling absolute-deadline patch timer. */
function simulateScheduledFires(options: HostOptions): number[] {
  let now = 0;
  let nextPatchAt = INTERVAL_MS;
  let pendingDelay = INTERVAL_MS;
  const fires: number[] = [];
  while (true) {
    const fireAt = quantize(now, pendingDelay, options);
    if (fireAt > options.durationMs) break;
    now = fireAt;
    if (now < nextPatchAt) {
      pendingDelay = nextPatchAt - now;
      continue;
    }
    fires.push(now);
    const next = nextPatchDeadline(now, nextPatchAt, INTERVAL_MS);
    nextPatchAt = next.nextPatchAt;
    pendingDelay = next.delayMs;
  }
  return fires;
}

/** Mirrors the library's naive `setInterval(broadcastPatch, patchRate)`. */
function simulateNaiveInterval(options: HostOptions): number[] {
  let now = 0;
  const fires: number[] = [];
  while (true) {
    const fireAt = quantize(now, INTERVAL_MS, options);
    if (fireAt > options.durationMs) break;
    now = fireAt;
    fires.push(now);
  }
  return fires;
}

function averageHz(fires: number[]): number {
  const first = fires[0];
  const last = fires[fires.length - 1];
  if (first === undefined || last === undefined || last <= first) return 0;
  return (fires.length - 1) / ((last - first) / 1000);
}

describe('nextPatchDeadline', () => {
  it('keeps the next deadline on the fixed interval grid', () => {
    expect(nextPatchDeadline(1000, 1000, INTERVAL_MS)).toEqual({
      nextPatchAt: 1050,
      delayMs: 50,
    });
    // Firing 17 ms late shortens only the next delay; deadlines do not drift.
    expect(nextPatchDeadline(1017, 1000, INTERVAL_MS)).toEqual({
      nextPatchAt: 1050,
      delayMs: 33,
    });
  });

  it('skips beats missed by a late timer instead of firing them back-to-back', () => {
    // 240 ms late = 4.8 intervals: the missed beats are dropped and the next
    // deadline is the next grid point, not an immediate catch-up fire.
    expect(nextPatchDeadline(1240, 1000, INTERVAL_MS)).toEqual({
      nextPatchAt: 1250,
      delayMs: 10,
    });
    expect(nextPatchDeadline(1050, 1000, INTERVAL_MS)).toEqual({
      nextPatchAt: 1100,
      delayMs: 50,
    });
  });
});

describe('patch scheduler cadence', () => {
  it('holds 20 Hz on a coarse-timer host where setInterval drifts to ~16 Hz', () => {
    const host: HostOptions = { durationMs: 60_000, tickMs: WINDOWS_TICK_MS };
    const naive = simulateNaiveInterval(host);
    const scheduled = simulateScheduledFires(host);

    // Regression marker for the BUG-008 baseline (measured 16.1 Hz, p50 62.2 ms).
    expect(averageHz(naive)).toBeLessThan(17);
    expect(averageHz(scheduled)).toBeGreaterThan(19.5);
    expect(averageHz(scheduled)).toBeLessThan(20.5);

    const gaps = scheduled
      .slice(1)
      .map((fireAt, index) => fireAt - (scheduled[index] ?? fireAt));
    expect(Math.max(...gaps)).toBeLessThanOrEqual(2 * INTERVAL_MS);
    expect(Math.min(...gaps)).toBeGreaterThan(0.9 * INTERVAL_MS);
  });

  it('skips beats missed during an event-loop stall instead of bursting', () => {
    const scheduled = simulateScheduledFires({
      durationMs: 10_000,
      tickMs: WINDOWS_TICK_MS,
      stall: { fromMs: 5_000, toMs: 5_250 },
    });
    // 200 nominal beats minus the 5 deadlines swallowed by the 250 ms stall.
    expect(scheduled.length).toBe(195);
    // Only the delayed fire happens right after the stall; no catch-up burst.
    expect(scheduled.filter((t) => t >= 5_250 && t < 5_300)).toEqual([5_250]);
  });
});
