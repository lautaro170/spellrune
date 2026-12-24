import { describe, expect, it } from 'vitest';
import {
  estimateServerTime,
  findHoveredGroundRune,
  formatCooldownRemaining,
  getCooldownInfo,
  getRuneTooltip,
  getSpellTooltip,
  positionTooltip,
  shouldShowDropStoneButton,
  type HoverableDrop,
} from './hud.js';

function runeDrop(
  x: number,
  y: number,
  radius: number,
  runeId: string,
  kind = 'rune',
): HoverableDrop {
  return { kind, x, y, radius, runeId };
}

describe('getCooldownInfo', () => {
  it('reports full remaining and zero progress at cast, then updates progress over time', () => {
    const start = getCooldownInfo(10.2, 10.2, 0);
    expect(start.active).toBe(true);
    expect(start.remaining).toBeCloseTo(10.2, 9);
    expect(start.progress).toBeCloseTo(0, 9);

    const middle = getCooldownInfo(10.2, 10.2, 5.1);
    expect(middle.active).toBe(true);
    expect(middle.remaining).toBeCloseTo(5.1, 9);
    expect(middle.progress).toBeCloseTo(0.5, 9);

    const mercuryRecall = getCooldownInfo(8.5, 8.5, 6.8);
    expect(mercuryRecall.remaining).toBeCloseTo(1.7, 9);
    expect(mercuryRecall.progress).toBeCloseTo(0.8, 9);
  });

  it('treats the ready timestamp and epsilon boundary as inactive with full progress', () => {
    const ready = getCooldownInfo(10.2, 10.2, 10.2);
    expect(ready).toEqual({ active: false, remaining: 0, progress: 1 });

    const beyond = getCooldownInfo(10.2, 10.2, 11);
    expect(beyond.active).toBe(false);
    expect(beyond.remaining).toBe(0);
    expect(beyond.progress).toBe(1);

    const insideEpsilon = getCooldownInfo(10.2, 10.2, 10.2 - 1e-10);
    expect(insideEpsilon.active).toBe(false);
    expect(insideEpsilon.progress).toBe(1);

    const justActive = getCooldownInfo(10.2, 10.2, 10.2 - 1e-8);
    expect(justActive.active).toBe(true);
    expect(justActive.remaining).toBeCloseTo(1e-8, 12);
    expect(justActive.progress).toBeLessThanOrEqual(1);
    expect(justActive.progress).toBeCloseTo(1, 6);
  });

  it('clamps progress to [0, 1] and falls back to 1 when duration is unknown', () => {
    const overdrawn = getCooldownInfo(10, 10, -1);
    expect(overdrawn.active).toBe(true);
    expect(overdrawn.remaining).toBe(11);
    expect(overdrawn.progress).toBe(0);

    const unknownDuration = getCooldownInfo(10, 0, 5);
    expect(unknownDuration.active).toBe(true);
    expect(unknownDuration.remaining).toBe(5);
    expect(unknownDuration.progress).toBe(1);
  });
});

describe('estimateServerTime', () => {
  it('adds elapsed milliseconds only while the simulation is running', () => {
    expect(estimateServerTime(12.5, 250, true)).toBeCloseTo(12.75, 9);
    expect(estimateServerTime(12.5, 0, true)).toBe(12.5);
    expect(estimateServerTime(12.5, 250, false)).toBe(12.5);
  });
});

describe('formatCooldownRemaining', () => {
  it('ceils to tenths with a trailing 0.0s at or below zero', () => {
    expect(formatCooldownRemaining(2.4)).toBe('2.4s');
    expect(formatCooldownRemaining(2.41)).toBe('2.5s');
    expect(formatCooldownRemaining(0.01)).toBe('0.1s');
    expect(formatCooldownRemaining(0.05)).toBe('0.1s');
    expect(formatCooldownRemaining(10.2)).toBe('10.2s');
    expect(formatCooldownRemaining(12)).toBe('12.0s');
    expect(formatCooldownRemaining(0)).toBe('0.0s');
    expect(formatCooldownRemaining(-0.5)).toBe('0.0s');
  });
});

describe('findHoveredGroundRune', () => {
  it('selects a ground rune under the pointer regardless of player position', () => {
    const drop = runeDrop(1000, -800, 12, 'ricochet');
    expect(findHoveredGroundRune([drop], { x: 1000, y: -800 })).toBe(drop);
  });

  it('enforces the 20-unit hover margin and the drop radius when larger', () => {
    const small = runeDrop(0, 0, 12, 'ricochet');
    expect(findHoveredGroundRune([small], { x: 19, y: 0 })).toBe(small);
    expect(findHoveredGroundRune([small], { x: 20, y: 0 })).toBe(small);
    expect(findHoveredGroundRune([small], { x: 21, y: 0 })).toBeNull();

    const large = runeDrop(0, 0, 30, 'ricochet');
    expect(findHoveredGroundRune([large], { x: 0, y: 29 })).toBe(large);
    expect(findHoveredGroundRune([large], { x: 0, y: 31 })).toBeNull();
  });

  it('chooses the rune nearest to the pointer', () => {
    const farther = runeDrop(0, 0, 20, 'ricochet');
    const nearer = runeDrop(10, 0, 20, 'hawk-eye');
    expect(findHoveredGroundRune([farther, nearer], { x: 8, y: 0 })).toBe(
      nearer,
    );
    expect(findHoveredGroundRune([farther, nearer], { x: 2, y: 0 })).toBe(
      farther,
    );
  });

  it('ignores non-rune drops and empty rune IDs', () => {
    const drops = [
      runeDrop(0, 0, 20, 'ricochet', 'spark'),
      runeDrop(0, 0, 20, '', 'rune'),
      runeDrop(0, 0, 20, '', 'stone'),
    ];
    expect(findHoveredGroundRune(drops, { x: 0, y: 0 })).toBeNull();

    const mixed = [
      runeDrop(0, 0, 20, 'ricochet', 'spark'),
      runeDrop(0, 0, 20, 'hawk-eye', 'rune'),
    ];
    expect(findHoveredGroundRune(mixed, { x: 0, y: 0 })?.runeId).toBe(
      'hawk-eye',
    );
  });
});

describe('shouldShowDropStoneButton', () => {
  const carrier = { spawned: true, alive: true, stonesMask: 0b101 };

  it('shows only for a live spawned Stone carrier in playing or overtime', () => {
    expect(shouldShowDropStoneButton(false, 'playing', carrier)).toBe(true);
    expect(shouldShowDropStoneButton(false, 'overtime', carrier)).toBe(true);
    expect(shouldShowDropStoneButton(false, 'waiting', carrier)).toBe(false);
    expect(shouldShowDropStoneButton(false, 'countdown', carrier)).toBe(false);
    expect(shouldShowDropStoneButton(false, 'ended', carrier)).toBe(false);
  });

  it('hides in test mode and without a spawned alive Stone carrier', () => {
    expect(shouldShowDropStoneButton(true, 'playing', carrier)).toBe(false);
    expect(shouldShowDropStoneButton(false, 'playing', null)).toBe(false);
    expect(
      shouldShowDropStoneButton(false, 'playing', {
        spawned: false,
        alive: true,
        stonesMask: 0b001,
      }),
    ).toBe(false);
    expect(
      shouldShowDropStoneButton(false, 'playing', {
        spawned: true,
        alive: false,
        stonesMask: 0b001,
      }),
    ).toBe(false);
    expect(
      shouldShowDropStoneButton(false, 'playing', {
        spawned: true,
        alive: true,
        stonesMask: 0,
      }),
    ).toBe(false);
    expect(
      shouldShowDropStoneButton(false, 'playing', {
        spawned: true,
        alive: true,
        stonesMask: 0b1000,
      }),
    ).toBe(false);
  });
});

describe('tooltips', () => {
  it('looks up rune and spell titles with non-empty descriptions', () => {
    const rune = getRuneTooltip('ricochet');
    expect(rune?.title).toBe('Ricochet');
    expect(rune?.description.length ?? 0).toBeGreaterThan(0);

    const lmb = getSpellTooltip('arcane-bolt');
    expect(lmb?.title).toBe('Arcane Bolt');
    expect(lmb?.description.length ?? 0).toBeGreaterThan(0);

    const rmb = getSpellTooltip('runic-wall');
    expect(rmb?.title).toBe('Runic Wall');
    expect(rmb?.description.length ?? 0).toBeGreaterThan(0);
  });

  it('returns null for unknown or empty IDs', () => {
    expect(getRuneTooltip('')).toBeNull();
    expect(getRuneTooltip('not-a-rune')).toBeNull();
    expect(getSpellTooltip('')).toBeNull();
    expect(getSpellTooltip('not-a-spell')).toBeNull();
  });
});

describe('positionTooltip', () => {
  const viewport = { width: 800, height: 600 };
  const size = { width: 120, height: 80 };

  it('places the tooltip right and below the pointer by default', () => {
    expect(positionTooltip({ x: 100, y: 100 }, size, viewport)).toEqual({
      x: 114,
      y: 114,
    });
  });

  it('flips left near the right edge and up near the bottom edge', () => {
    expect(positionTooltip({ x: 750, y: 100 }, size, viewport)).toEqual({
      x: 616,
      y: 114,
    });
    expect(positionTooltip({ x: 100, y: 550 }, size, viewport)).toEqual({
      x: 114,
      y: 456,
    });
    expect(positionTooltip({ x: 750, y: 550 }, size, viewport)).toEqual({
      x: 616,
      y: 456,
    });
  });

  it('does not flip when the right/bottom edge lands exactly on the margin', () => {
    expect(positionTooltip({ x: 654, y: 494 }, size, viewport)).toEqual({
      x: 668,
      y: 508,
    });
  });

  it('clamps into the viewport margin and never returns negative coordinates', () => {
    expect(positionTooltip({ x: -100, y: -100 }, size, viewport)).toEqual({
      x: 12,
      y: 12,
    });
    expect(
      positionTooltip({ x: 10, y: 10 }, size, {
        width: 100,
        height: 100,
      }),
    ).toEqual({ x: 12, y: 12 });
    expect(
      positionTooltip({ x: -100, y: -100 }, size, viewport, 4),
    ).toEqual({ x: 4, y: 4 });
  });
});
