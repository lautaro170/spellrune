import { describe, expect, it } from 'vitest';
import {
  formatCooldownRemaining,
  getCooldownInfo,
} from '../packages/client/src/ui/hud.js';
import {
  IntervalThrottle,
  PointerOverHudState,
  advanceFixedStep,
  isGroundTooltipEligible,
  quantizePercent,
  spellBoxCooldownState,
  type SpellBoxCooldownState,
} from '../packages/client/src/ui/perf.js';

const STEP = 1 / 30;

describe('BUG-008 IntervalThrottle cadence', () => {
  it('never runs more than once per interval and stays near 10 Hz at any poll rate', () => {
    for (const fps of [30, 60, 144, 240]) {
      const throttle = new IntervalThrottle(100);
      const frameMs = 1000 / fps;
      const runs: number[] = [];
      for (let frame = 0; frame * frameMs <= 2000; frame += 1) {
        const t = frame * frameMs;
        if (throttle.shouldRun(t)) runs.push(t);
      }
      // Runs happen immediately first, then at >= 100 ms cadence.
      expect(runs[0]).toBe(0);
      for (let i = 1; i < runs.length; i += 1) {
        const gap = (runs[i] ?? 0) - (runs[i - 1] ?? 0);
        expect(gap).toBeGreaterThanOrEqual(100 - 1e-9);
      }
      const spanSec = 2;
      expect(runs.length).toBeGreaterThanOrEqual(19);
      expect(runs.length).toBeLessThanOrEqual(21);
      expect(runs.length / spanSec).toBeLessThanOrEqual(10.5);
    }
  });

  it('handles irregular frame times and restarts immediately after reset', () => {
    const throttle = new IntervalThrottle(100);
    const deltas = [0, 7, 33, 16, 120, 8, 95, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4];
    let t = 0;
    const runs: number[] = [];
    for (const delta of deltas) {
      t += delta;
      if (throttle.shouldRun(t)) runs.push(t);
    }
    expect(runs[0]).toBe(0);
    for (let i = 1; i < runs.length; i += 1) {
      expect((runs[i] ?? 0) - (runs[i - 1] ?? 0)).toBeGreaterThanOrEqual(100);
    }
    // Polling within the interval after a run is rejected.
    const lastRun = runs[runs.length - 1] ?? 0;
    expect(throttle.shouldRun(lastRun + 99)).toBe(false);
    throttle.reset();
    expect(throttle.shouldRun(lastRun + 99)).toBe(true);
  });
});

describe('BUG-008 advanceFixedStep bounded catch-up', () => {
  it('keeps 30 ticks/s at 60 fps and 144 fps without accumulating drift or bursting', () => {
    for (const fps of [60, 144]) {
      let accumulator = 0;
      let ticks = 0;
      const frames = fps * 10;
      for (let frame = 0; frame < frames; frame += 1) {
        const result = advanceFixedStep(accumulator, 1 / fps, STEP);
        accumulator = result.accumulator;
        expect(result.ticks).toBeGreaterThanOrEqual(0);
        expect(result.ticks).toBeLessThanOrEqual(2);
        expect(result.accumulator).toBeGreaterThanOrEqual(0);
        expect(result.accumulator).toBeLessThan(STEP);
        ticks += result.ticks;
      }
      expect(ticks).toBeGreaterThanOrEqual(299);
      expect(ticks).toBeLessThanOrEqual(301);
    }
  });

  it('sustains ~30 ticks/s at 20 fps while never running more than 2 ticks per frame', () => {
    let accumulator = 0;
    let ticks = 0;
    let doubleTickFrames = 0;
    for (let frame = 0; frame < 60; frame += 1) {
      const result = advanceFixedStep(accumulator, 1 / 20, STEP);
      accumulator = result.accumulator;
      expect(result.ticks).toBeGreaterThanOrEqual(1);
      expect(result.ticks).toBeLessThanOrEqual(2);
      if (result.ticks === 2) doubleTickFrames += 1;
      expect(result.accumulator).toBeLessThan(STEP);
      ticks += result.ticks;
    }
    // 3 s at 20 fps -> 90 fixed ticks (30 Hz), not capped to 60 (20 Hz).
    expect(ticks).toBeGreaterThanOrEqual(89);
    expect(ticks).toBeLessThanOrEqual(91);
    expect(doubleTickFrames).toBeGreaterThan(0);
    expect(doubleTickFrames).toBeLessThan(60);
  });

  it('caps a 10 s stall to 2 ticks with remainder strictly below one step and no later burst', () => {
    const stalled = advanceFixedStep(0, 10, STEP);
    expect(stalled.ticks).toBe(2);
    expect(stalled.accumulator).toBeGreaterThan(0);
    expect(stalled.accumulator).toBeLessThan(STEP);

    // The capped backlog can never cause a follow-up burst; 30 frames at
    // 60 fps (15 nominal steps) produce at most one extra tick total.
    let accumulator = stalled.accumulator;
    let followUpTicks = 0;
    for (let frame = 0; frame < 30; frame += 1) {
      const result = advanceFixedStep(accumulator, 1 / 60, STEP);
      accumulator = result.accumulator;
      expect(result.ticks).toBeLessThanOrEqual(1);
      expect(result.accumulator).toBeLessThan(STEP);
      followUpTicks += result.ticks;
    }
    expect(followUpTicks).toBeLessThanOrEqual(16);
  });

  it('caps erratic frame times to at most 2 ticks per frame', () => {
    let accumulator = 0;
    const deltas = [0.016, 0.5, 2.0, 0.2, 0.016, 0.25, 0.034, 0.25, 0.016, 0.9];
    for (const delta of deltas) {
      const result = advanceFixedStep(accumulator, delta, STEP);
      accumulator = result.accumulator;
      expect(result.ticks).toBeGreaterThanOrEqual(0);
      expect(result.ticks).toBeLessThanOrEqual(2);
      expect(result.accumulator).toBeGreaterThanOrEqual(0);
      expect(result.accumulator).toBeLessThan(STEP);
      if (delta >= 2 * STEP) {
        expect(result.ticks).toBe(2);
      }
    }
  });

  it('honours an explicit maxTicksPerFrame override and floors non-integers', () => {
    const single = advanceFixedStep(0, 0.2, STEP, 1);
    expect(single.ticks).toBe(1);
    expect(single.accumulator).toBeLessThan(STEP);

    const triple = advanceFixedStep(0, 0.2, STEP, 3);
    expect(triple.ticks).toBe(3);
    expect(triple.accumulator).toBeLessThan(STEP);
    expect(triple.accumulator).toBeGreaterThan(STEP * 0.99);

    const five = advanceFixedStep(0, 0.5, STEP, 5);
    expect(five.ticks).toBe(5);
    expect(five.accumulator).toBeLessThan(STEP);

    const floored = advanceFixedStep(0, 0.5, STEP, 2.9);
    expect(floored.ticks).toBe(2);
    expect(floored.accumulator).toBeLessThan(STEP);
  });

  it('treats invalid maxTicksPerFrame as 1', () => {
    for (const invalid of [0, -2, 0.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      const result = advanceFixedStep(0, 0.5, STEP, invalid);
      expect(result.ticks).toBe(1);
      expect(result.accumulator).toBeLessThan(STEP);
    }
  });

  it('treats NaN/negative/Infinity deltas and accumulators as zero', () => {
    expect(advanceFixedStep(0, -1, STEP)).toEqual({ ticks: 0, accumulator: 0 });
    expect(advanceFixedStep(0, Number.NaN, STEP)).toEqual({
      ticks: 0,
      accumulator: 0,
    });
    expect(advanceFixedStep(0, Number.POSITIVE_INFINITY, STEP)).toEqual({
      ticks: 0,
      accumulator: 0,
    });
    // Garbage accumulator is discarded, valid delta still advances.
    const nanAcc = advanceFixedStep(Number.NaN, 1 / 30, STEP);
    expect(nanAcc.ticks).toBe(1);
    expect(nanAcc.accumulator).toBeLessThan(STEP);
    expect(advanceFixedStep(-5, 1 / 30, STEP).ticks).toBe(1);
    expect(
      advanceFixedStep(Number.POSITIVE_INFINITY, 1 / 30, STEP).ticks,
    ).toBe(1);
  });

  it('returns no ticks for invalid step sizes', () => {
    for (const step of [0, -STEP, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(advanceFixedStep(0.5, 1, step)).toEqual({
        ticks: 0,
        accumulator: 0,
      });
    }
  });
});

describe('BUG-008 HUD cooldown quantization and cache stability', () => {
  it('quantizes progress monotonically into whole percents 0..100', () => {
    let previous = -1;
    for (let i = 0; i <= 10_000; i += 1) {
      const value = quantizePercent(i / 10_000);
      expect(Number.isInteger(value)).toBe(true);
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThanOrEqual(100);
      expect(value).toBeGreaterThanOrEqual(previous);
      previous = value;
    }
    for (let percent = 0; percent <= 100; percent += 1) {
      expect(quantizePercent(percent / 100)).toBe(percent);
    }
    expect(quantizePercent(Number.POSITIVE_INFINITY)).toBe(0);
    expect(quantizePercent(Number.NEGATIVE_INFINITY)).toBe(0);
  });

  it('produces identical state for sub-percent/sub-tenth changes so DOM writes are skipped', () => {
    const a = spellBoxCooldownState({
      active: true,
      remaining: 1.0,
      progress: 0.4,
    });
    const b = spellBoxCooldownState({
      active: true,
      remaining: 0.996,
      progress: 0.4016,
    });
    expect(b).toEqual(a);
    expect(b.timerText).toBe('1.0s');
    expect(b.heightPercent).toBe(40);
  });

  it('formats timer text like legacy formatCooldownRemaining while active and clears when ready', () => {
    const active = spellBoxCooldownState(
      getCooldownInfo(10 + 0.26, 1.0, 10),
    );
    expect(active.active).toBe(true);
    expect(active.timerHidden).toBe(false);
    expect(active.timerText).toBe(formatCooldownRemaining(0.26));
    expect(active.heightPercent).toBe(quantizePercent(0.74));

    const ready = spellBoxCooldownState(getCooldownInfo(10, 1.0, 10));
    expect(ready).toEqual({
      active: false,
      heightPercent: 0,
      timerHidden: true,
      timerText: '',
    });
  });

  it('keeps timer-text DOM updates near 10 Hz over a 60 fps cooldown', () => {
    const duration = 1.5;
    const readyAt = 100 + duration;
    let previous: SpellBoxCooldownState | null = null;
    let textWrites = 0;
    let heightWrites = 0;
    let classWrites = 0;
    let frames = 0;
    for (let frame = 0; frame * (1 / 60) <= duration + 0.1; frame += 1) {
      const now = 100 + frame * (1 / 60);
      const state = spellBoxCooldownState(getCooldownInfo(readyAt, duration, now));
      frames += 1;
      if (previous === null) {
        textWrites += 1;
        heightWrites += 1;
        classWrites += 1;
      } else {
        if (state.timerText !== previous.timerText) textWrites += 1;
        if (state.heightPercent !== previous.heightPercent) heightWrites += 1;
        if (state.active !== previous.active) classWrites += 1;
      }
      previous = state;
    }
    expect(frames).toBeGreaterThan(90);
    // 1.5 s cooldown spans 15 tenths -> ~16 text writes (plus clear); not ~100.
    expect(textWrites).toBeGreaterThanOrEqual(14);
    expect(textWrites).toBeLessThanOrEqual(18);
    // Height only moves in whole-percent steps (never more than frames).
    expect(heightWrites).toBeLessThanOrEqual(frames);
    expect(heightWrites).toBeLessThanOrEqual(101);
    // Active class flips at start and end only.
    expect(classWrites).toBe(2);
    expect(previous?.active).toBe(false);
    expect(previous?.heightPercent).toBe(0);
    expect(previous?.timerHidden).toBe(true);
    expect(previous?.timerText).toBe('');
  });
});

describe('BUG-008 ground tooltip eligibility and cached pointer-over-HUD', () => {
  it('matches the full eligibility truth table', () => {
    for (const overlayVisible of [false, true]) {
      for (const targetSpawned of [false, true]) {
        for (const targetAlive of [false, true]) {
          for (const pointerOverInteractiveHud of [false, true]) {
            const expected =
              !overlayVisible &&
              targetSpawned &&
              targetAlive &&
              !pointerOverInteractiveHud;
            expect(
              isGroundTooltipEligible({
                overlayVisible,
                targetSpawned,
                targetAlive,
                pointerOverInteractiveHud,
              }),
            ).toBe(expected);
          }
        }
      }
    }
  });

  it('tracks pointer-over-HUD transitions and ignores duplicate events', () => {
    const state = new PointerOverHudState();
    expect(state.isOver).toBe(false);
    const sequence: Array<[boolean, boolean]> = [
      [true, true],
      [true, false],
      [false, true],
      [false, false],
      [true, true],
      [false, true],
    ];
    for (const [input, changed] of sequence) {
      expect(state.update(input)).toBe(changed);
      expect(state.isOver).toBe(input);
    }
  });

  it('combines overlay/target/pointer state the way the render loop does', () => {
    const pointer = new PointerOverHudState();
    const eligible = (overlayVisible: boolean, spawned: boolean, alive: boolean) =>
      isGroundTooltipEligible({
        overlayVisible,
        targetSpawned: spawned,
        targetAlive: alive,
        pointerOverInteractiveHud: pointer.isOver,
      });

    expect(eligible(false, true, true)).toBe(true);
    pointer.update(true);
    expect(eligible(false, true, true)).toBe(false);
    // Overlay becomes visible while pointer stays over HUD; closing overlay
    // fires a refresh in main.ts, modeled here by re-polling the element under
    // the stationary pointer.
    expect(eligible(true, true, true)).toBe(false);
    pointer.update(false);
    expect(eligible(false, true, true)).toBe(true);
    expect(eligible(false, true, false)).toBe(false);
    expect(eligible(false, false, true)).toBe(false);
  });
});
