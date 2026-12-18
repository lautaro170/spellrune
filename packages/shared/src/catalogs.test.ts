import { describe, expect, it } from 'vitest';
import { INPUT_HELD, isValidInputFrame } from './protocol.js';
import { LMB_SPELLS, RMB_SPELLS } from './spells.js';
import { RUNE_LIST, RUNES } from './runes.js';
import {
  LMB_SPELL_IDS,
  RMB_SPELL_IDS,
  RUNE_IDS,
  type RuneTier,
} from './types.js';

function isValid(frame: Record<string, unknown>): boolean {
  return isValidInputFrame(frame);
}

describe('static catalogs', () => {
  it('exposes exactly 22 runes with 11/8/3 tier distribution', () => {
    expect(RUNE_LIST).toHaveLength(22);
    expect(Object.keys(RUNES).sort()).toEqual([...RUNE_IDS].sort());

    const tiers = RUNE_LIST.reduce<Record<RuneTier, number>>(
      (counts, rune) => {
        counts[rune.tier] += 1;
        return counts;
      },
      { 1: 0, 2: 0, 3: 0 },
    );
    expect(tiers).toEqual({ 1: 11, 2: 8, 3: 3 });
  });

  it('has unique names across all runes', () => {
    const names = new Set(RUNE_LIST.map((rune) => rune.name));
    expect(names.size).toBe(22);
  });

  it('matches spell IDs to their configs', () => {
    expect(Object.keys(LMB_SPELLS).sort()).toEqual([...LMB_SPELL_IDS].sort());
    expect(Object.keys(RMB_SPELLS).sort()).toEqual([...RMB_SPELL_IDS].sort());
    expect(LMB_SPELLS['star-dust'].formation).toBe('ring');
    expect(LMB_SPELLS['star-dust'].baseCount).toBe(6);
  });

  it('gives every LMB and RMB spell a non-empty name and description', () => {
    for (const spell of [
      ...Object.values(LMB_SPELLS),
      ...Object.values(RMB_SPELLS),
    ]) {
      expect(spell.name.trim().length, `${spell.id} name`).toBeGreaterThan(0);
      expect(
        spell.description.trim().length,
        `${spell.id} description`,
      ).toBeGreaterThan(0);
    }
  });
});

describe('input frame validation', () => {
  const valid = {
    seq: 1,
    heldMask: INPUT_HELD.LMB,
    pressedMask: 0,
    moveX: 0.5,
    moveY: -0.5,
    aimX: 100,
    aimY: 200,
    swapSlot: null,
  };

  it('accepts finite frames with a valid swap slot', () => {
    expect(isValid(valid)).toBe(true);
    expect(isValid({ ...valid, swapSlot: 3 })).toBe(true);
  });

  it('rejects malformed values', () => {
    expect(isValid({ ...valid, seq: -1 })).toBe(false);
    expect(isValid({ ...valid, moveX: Number.NaN })).toBe(false);
    expect(isValid({ ...valid, swapSlot: 4 })).toBe(false);
    expect(isValidInputFrame(null)).toBe(false);
  });
});
