import { describe, expect, it } from 'vitest';
import {
  IntervalThrottle,
  PointerOverHudState,
  advanceFixedStep,
  isGroundTooltipEligible,
  quantizePercent,
  spellBoxCooldownState,
} from './perf.js';

describe('IntervalThrottle', () => {
  it('runs the first call, then only once per interval on cadence', () => {
    const throttle = new IntervalThrottle(100);
    expect(throttle.shouldRun(1000)).toBe(true);
    expect(throttle.shouldRun(1016)).toBe(false);
    expect(throttle.shouldRun(1099)).toBe(false);
    expect(throttle.shouldRun(1100)).toBe(true);
    expect(throttle.shouldRun(1101)).toBe(false);
    expect(throttle.shouldRun(1200)).toBe(true);
  });

  it('caps redraw rate at ~10 Hz when polled every 16 ms frame', () => {
    const throttle = new IntervalThrottle(100);
    let runs = 0;
    for (let frame = 0; frame < 60; frame += 1) {
      if (throttle.shouldRun(frame * 16)) runs += 1;
    }
    expect(runs).toBeGreaterThanOrEqual(9);
    expect(runs).toBeLessThanOrEqual(10);
  });
});

describe('advanceFixedStep', () => {
  const STEP = 1 / 30;

  it('runs 30 ticks per second at a steady 60 fps', () => {
    let accumulator = 0;
    let ticks = 0;
    for (let frame = 0; frame < 120; frame += 1) {
      const result = advanceFixedStep(accumulator, 1 / 60, STEP);
      accumulator = result.accumulator;
      ticks += result.ticks;
    }
    expect(ticks).toBe(60);
    expect(accumulator).toBeLessThan(STEP);
  });

  it('runs ~30 ticks per second at a steady 144 fps', () => {
    let accumulator = 0;
    let ticks = 0;
    const frames = 288; // 2 s at 144 fps
    for (let frame = 0; frame < frames; frame += 1) {
      const result = advanceFixedStep(accumulator, 1 / 144, STEP);
      accumulator = result.accumulator;
      expect(result.ticks).toBeLessThanOrEqual(2);
      ticks += result.ticks;
    }
    expect(ticks).toBeGreaterThanOrEqual(59);
    expect(ticks).toBeLessThanOrEqual(60);
    expect(accumulator).toBeLessThan(STEP);
  });

  it('averages ~30 ticks per second at 20 fps with 1/2 tick alternation', () => {
    let accumulator = 0;
    let ticks = 0;
    let doubleTickFrames = 0;
    const frames = 40; // 2 s at 20 fps
    for (let frame = 0; frame < frames; frame += 1) {
      const result = advanceFixedStep(accumulator, 0.05, STEP);
      accumulator = result.accumulator;
      expect(result.ticks === 1 || result.ticks === 2).toBe(true);
      if (result.ticks === 2) doubleTickFrames += 1;
      ticks += result.ticks;
    }
    expect(ticks).toBeGreaterThanOrEqual(59);
    expect(ticks).toBeLessThanOrEqual(60);
    expect(doubleTickFrames).toBeGreaterThan(0);
    expect(doubleTickFrames).toBeLessThan(frames);
    expect(accumulator).toBeLessThan(STEP);
  });

  it('caps a 10 s stall to two ticks and keeps backlog strictly below one step', () => {
    const stall = advanceFixedStep(0, 10, STEP);
    expect(stall.ticks).toBe(2);
    expect(stall.accumulator).toBeLessThan(STEP);
    expect(stall.accumulator).toBeGreaterThan(0);
    const followUp = advanceFixedStep(stall.accumulator, 1 / 60, STEP);
    expect(followUp.ticks).toBeLessThanOrEqual(2);
    expect(followUp.accumulator).toBeLessThan(STEP);
  });

  it('honours an explicit maxTicksPerFrame override', () => {
    const single = advanceFixedStep(0, 0.2, STEP, 1);
    expect(single.ticks).toBe(1);
    expect(single.accumulator).toBeLessThan(STEP);
    const triple = advanceFixedStep(0, 0.2, STEP, 3);
    expect(triple.ticks).toBe(3);
    expect(triple.accumulator).toBeLessThan(STEP);
    expect(triple.accumulator).toBeGreaterThan(STEP * 0.99);
  });

  it('keeps a sub-step remainder from slightly slow frames', () => {
    const result = advanceFixedStep(0, 0.04, STEP);
    expect(result.ticks).toBe(1);
    expect(result.accumulator).toBeCloseTo(0.04 - STEP, 9);
  });

  it('does not tick before the accumulator reaches the step', () => {
    const result = advanceFixedStep(0, 0.02, STEP);
    expect(result.ticks).toBe(0);
    expect(result.accumulator).toBeCloseTo(0.02, 9);
  });

  it('treats non-finite or negative inputs as zero instead of poisoning the accumulator', () => {
    expect(advanceFixedStep(Number.NaN, Number.NaN, STEP)).toEqual({
      ticks: 0,
      accumulator: 0,
    });
    expect(advanceFixedStep(0, Number.POSITIVE_INFINITY, STEP)).toEqual({
      ticks: 0,
      accumulator: 0,
    });
    expect(advanceFixedStep(0, -1, STEP)).toEqual({ ticks: 0, accumulator: 0 });
    expect(advanceFixedStep(-5, 0.05, STEP).ticks).toBe(1);
    expect(advanceFixedStep(0, 0.1, 0)).toEqual({ ticks: 0, accumulator: 0 });
    expect(
      advanceFixedStep(0, 0.1, Number.NaN),
    ).toEqual({ ticks: 0, accumulator: 0 });
  });
});

describe('quantizePercent', () => {
  it('rounds to whole percent and clamps out-of-range values', () => {
    expect(quantizePercent(0.374)).toBe(37);
    expect(quantizePercent(0.376)).toBe(38);
    expect(quantizePercent(-1)).toBe(0);
    expect(quantizePercent(2)).toBe(100);
    expect(quantizePercent(Number.NaN)).toBe(0);
  });
});

describe('spellBoxCooldownState', () => {
  it('returns the inactive shape when ready or missing', () => {
    expect(spellBoxCooldownState(null)).toEqual({
      active: false,
      heightPercent: 0,
      timerHidden: true,
      timerText: '',
    });
    expect(
      spellBoxCooldownState({ active: false, remaining: 0, progress: 1 }),
    ).toEqual({ active: false, heightPercent: 0, timerHidden: true, timerText: '' });
  });

  it('quantizes progress and formats remaining time while active', () => {
    expect(
      spellBoxCooldownState({ active: true, remaining: 0.26, progress: 0.5 }),
    ).toEqual({
      active: true,
      heightPercent: 50,
      timerHidden: false,
      timerText: '0.3s',
    });
  });
});

describe('isGroundTooltipEligible', () => {
  const eligible = {
    overlayVisible: false,
    targetSpawned: true,
    targetAlive: true,
    pointerOverInteractiveHud: false,
  };

  it('is true only when overlay is hidden, target is spawned/alive and pointer is not over HUD', () => {
    expect(isGroundTooltipEligible(eligible)).toBe(true);
    expect(isGroundTooltipEligible({ ...eligible, overlayVisible: true })).toBe(false);
    expect(isGroundTooltipEligible({ ...eligible, targetSpawned: false })).toBe(false);
    expect(isGroundTooltipEligible({ ...eligible, targetAlive: false })).toBe(false);
    expect(
      isGroundTooltipEligible({ ...eligible, pointerOverInteractiveHud: true }),
    ).toBe(false);
  });
});

describe('PointerOverHudState', () => {
  it('tracks transitions and reports only real changes', () => {
    const state = new PointerOverHudState();
    expect(state.isOver).toBe(false);
    expect(state.update(true)).toBe(true);
    expect(state.update(true)).toBe(false);
    expect(state.isOver).toBe(true);
    expect(state.update(false)).toBe(true);
    expect(state.isOver).toBe(false);
  });
});
