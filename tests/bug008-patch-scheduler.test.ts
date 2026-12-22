import { describe, expect, it } from 'vitest';
import { STATE_PATCH_HZ } from '@spellrune/shared';
import { nextPatchDeadline } from '../packages/server/src/room/patchScheduler.js';

const INTERVAL_MS = 1000 / STATE_PATCH_HZ;
const WINDOWS_TICK_MS = 15.625;

describe('BUG-008 nextPatchDeadline invariants', () => {
  it('always returns the first grid deadline strictly after now with delay <= interval', () => {
    const scheduledAt = 5000;
    for (let offset = 0; offset <= 600; offset += 0.25) {
      const now = scheduledAt + offset;
      const next = nextPatchDeadline(now, scheduledAt, INTERVAL_MS);
      expect(next.nextPatchAt).toBeGreaterThan(now);
      expect(next.delayMs).toBeCloseTo(next.nextPatchAt - now, 9);
      expect(next.delayMs).toBeGreaterThan(0);
      expect(next.delayMs).toBeLessThanOrEqual(INTERVAL_MS + 1e-9);
      // Stays on the original grid anchored at scheduledAt.
      const gridSteps = (next.nextPatchAt - scheduledAt) / INTERVAL_MS;
      expect(Math.abs(gridSteps - Math.round(gridSteps))).toBeLessThan(1e-9);
      expect(Math.round(gridSteps)).toBeGreaterThanOrEqual(1);
    }
  });

  it('never fires a catch-up burst after a multi-interval late timer', () => {
    const scheduledAt = 1000;
    const now = scheduledAt + 4.8 * INTERVAL_MS;
    const first = nextPatchDeadline(now, scheduledAt, INTERVAL_MS);
    expect(first.nextPatchAt).toBeCloseTo(scheduledAt + 5 * INTERVAL_MS, 9);
    expect(first.delayMs).toBeCloseTo(10, 9);

    // Exact multiple late: next beat is one full interval later, not immediate.
    const exact = nextPatchDeadline(
      scheduledAt + 5 * INTERVAL_MS,
      scheduledAt,
      INTERVAL_MS,
    );
    expect(exact.nextPatchAt).toBeCloseTo(scheduledAt + 6 * INTERVAL_MS, 9);
    expect(exact.delayMs).toBeCloseTo(INTERVAL_MS, 9);
  });
});

interface SimulatedFire {
  readonly fireAt: number;
  readonly deadline: number;
}

function quantizeUp(now: number, delayMs: number, tickMs: number): number {
  return Math.ceil((now + delayMs) / tickMs) * tickMs;
}

/** Independent model of a self-rescheduling timer on a coarse host clock. */
function simulateRoomScheduler(options: {
  durationMs: number;
  tickMs: number;
  jitterCycleMs?: readonly number[];
  stall?: { fromMs: number; toMs: number };
}): SimulatedFire[] {
  const fires: SimulatedFire[] = [];
  let now = 0;
  let nextPatchAt = INTERVAL_MS;
  let pendingDelay = INTERVAL_MS;
  let iteration = 0;
  while (true) {
    const jitter =
      options.jitterCycleMs === undefined
        ? 0
        : (options.jitterCycleMs[iteration % options.jitterCycleMs.length] ?? 0);
    iteration += 1;
    let fireAt = quantizeUp(now, Math.max(0, pendingDelay + jitter), options.tickMs);
    if (fireAt <= now) {
      fireAt = now;
    }
    if (
      options.stall !== undefined &&
      fireAt >= options.stall.fromMs &&
      fireAt < options.stall.toMs
    ) {
      fireAt = options.stall.toMs;
    }
    if (fireAt > options.durationMs) break;
    now = fireAt;
    if (now < nextPatchAt) {
      // ArenaRoom re-arms instead of broadcasting early.
      pendingDelay = nextPatchAt - now;
      continue;
    }
    const deadline = nextPatchAt;
    fires.push({ fireAt: now, deadline });
    const next = nextPatchDeadline(now, nextPatchAt, INTERVAL_MS);
    nextPatchAt = next.nextPatchAt;
    pendingDelay = next.delayMs;
    if (now >= options.durationMs) break;
  }
  return fires;
}

function naiveSetInterval(durationMs: number, tickMs: number): number[] {
  const fires: number[] = [];
  let now = 0;
  while (true) {
    const fireAt = quantizeUp(now, INTERVAL_MS, tickMs);
    if (fireAt > durationMs) break;
    now = fireAt;
    fires.push(now);
  }
  return fires;
}

function averageHz(times: readonly number[]): number {
  const first = times[0];
  const last = times[times.length - 1];
  if (first === undefined || last === undefined || last <= first) return 0;
  return (times.length - 1) / ((last - first) / 1000);
}

describe('BUG-008 patch scheduler cadence', () => {
  it('reproduces the naive ~16 Hz baseline on a 15.625 ms host clock', () => {
    const naive = naiveSetInterval(60_000, WINDOWS_TICK_MS);
    expect(averageHz(naive)).toBeLessThan(17);
    expect(averageHz(naive)).toBeGreaterThan(15.5);
  });

  it('holds 20 Hz over 60 s on a coarse clock with every fire on the deadline grid', () => {
    const fires = simulateRoomScheduler({
      durationMs: 60_000,
      tickMs: WINDOWS_TICK_MS,
    });
    const times = fires.map((fire) => fire.fireAt);
    expect(averageHz(times)).toBeGreaterThanOrEqual(19.8);
    expect(averageHz(times)).toBeLessThanOrEqual(20.2);

    for (let i = 0; i < fires.length; i += 1) {
      const fire = fires[i];
      expect(fire).toBeDefined();
      if (fire === undefined) continue;
      // Fire time is the deadline rounded up to the next host tick.
      expect(fire.fireAt).toBeGreaterThanOrEqual(fire.deadline - 1e-9);
      expect(fire.fireAt - fire.deadline).toBeLessThanOrEqual(
        WINDOWS_TICK_MS + 1e-9,
      );
      // Deadline advances by exactly one interval per broadcast (no skips, no drift).
      expect(fire.deadline).toBeCloseTo((i + 1) * INTERVAL_MS, 9);
    }

    const gaps = times.slice(1).map((t, index) => t - (times[index] ?? t));
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(INTERVAL_MS - WINDOWS_TICK_MS - 1e-9);
    expect(Math.max(...gaps)).toBeLessThanOrEqual(INTERVAL_MS + WINDOWS_TICK_MS + 1e-9);
    // No bursts: consecutive broadcasts are never within a quarter interval.
    expect(Math.min(...gaps)).toBeGreaterThan(0.25 * INTERVAL_MS);
  });

  it('does not burst after a 250 ms event-loop stall and skips only the missed beats', () => {
    const stall = { fromMs: 5_000, toMs: 5_250 };
    const fires = simulateRoomScheduler({
      durationMs: 10_000,
      tickMs: WINDOWS_TICK_MS,
      stall,
    });
    // 200 grid deadlines; deadlines in [5000, 5250) are swallowed by the stall.
    const missed = fires.length === 0 ? 0 : 200 - fires.length;
    expect(missed).toBeGreaterThanOrEqual(4);
    expect(missed).toBeLessThanOrEqual(5);
    const afterStall = fires.filter((fire) => fire.fireAt >= stall.toMs);
    // Only one delayed fire happens when the stall ends; missed beats are
    // dropped, then the normal cadence resumes with no catch-up burst.
    expect(afterStall[0]?.fireAt).toBe(stall.toMs);
    expect(afterStall[1]?.fireAt).toBeGreaterThanOrEqual(
      stall.toMs + INTERVAL_MS - WINDOWS_TICK_MS - 1e-9,
    );
    expect(afterStall[1]?.fireAt).toBeLessThanOrEqual(
      stall.toMs + INTERVAL_MS + WINDOWS_TICK_MS + 1e-9,
    );
  });

  it('remains ~20 Hz under deterministic timer jitter and never broadcasts twice quickly', () => {
    const fires = simulateRoomScheduler({
      durationMs: 20_000,
      tickMs: WINDOWS_TICK_MS,
      jitterCycleMs: [-3, 0, 7, 15, 2, -2],
    });
    const times = fires.map((fire) => fire.fireAt);
    expect(averageHz(times)).toBeGreaterThanOrEqual(19);
    expect(averageHz(times)).toBeLessThanOrEqual(21);
    const gaps = times.slice(1).map((t, index) => t - (times[index] ?? t));
    expect(Math.min(...gaps)).toBeGreaterThan(0.5 * INTERVAL_MS);
  });
});
