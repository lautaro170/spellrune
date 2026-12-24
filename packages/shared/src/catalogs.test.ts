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
  it('exposes exactly 26 runes with 14/9/3 tier distribution', () => {
    expect(RUNE_LIST).toHaveLength(26);
    expect(Object.keys(RUNES).sort()).toEqual([...RUNE_IDS].sort());

    const tiers = RUNE_LIST.reduce<Record<RuneTier, number>>(
      (counts, rune) => {
        counts[rune.tier] += 1;
        return counts;
      },
      { 1: 0, 2: 0, 3: 0 },
    );
    expect(tiers).toEqual({ 1: 14, 2: 9, 3: 3 });
  });

  it('has unique names across all runes', () => {
    const names = new Set(RUNE_LIST.map((rune) => rune.name));
    expect(names.size).toBe(26);
  });

  it('matches spell IDs to their configs', () => {
    expect(Object.keys(LMB_SPELLS).sort()).toEqual([...LMB_SPELL_IDS].sort());
    expect(Object.keys(RMB_SPELLS).sort()).toEqual([...RMB_SPELL_IDS].sort());
    expect(LMB_SPELLS['star-dust'].formation).toBe('ring');
    expect(LMB_SPELLS['star-dust'].baseCount).toBe(6);
  });

  it('encodes the tuned LMB spell values', () => {
    const flameWave = LMB_SPELLS['flame-wave'];
    expect(flameWave.cooldownSec).toBe(0.2);
    expect(flameWave.staminaCost).toBe(5);
    expect(flameWave.maxRange).toBe(368);
    expect(flameWave.damage).toBe(12);
    expect(flameWave.speed).toBe(800);
    expect(flameWave.radius).toBe(36.4);

    const starDust = LMB_SPELLS['star-dust'];
    expect(starDust.damage).toBe(20);
    expect(starDust.formation).toBe('ring');
    expect(starDust.baseCount).toBe(6);
    expect(starDust.spreadRadians).toBeCloseTo(Math.PI * 2, 9);
    expect(starDust.radius).toBe(24);

    const cinderBomb = LMB_SPELLS['cinder-bomb'];
    expect(cinderBomb.cooldownSec).toBe(1.2);
    expect(cinderBomb.damage).toBe(12);
    expect(cinderBomb.radius).toBe(14);
    expect(cinderBomb.expiryAoeRadius).toBe(120);
    expect(cinderBomb.expiryAoeDamage).toBe(20);

    const arcaneBolt = LMB_SPELLS['arcane-bolt'];
    expect(arcaneBolt.radius).toBe(12);
    expect(arcaneBolt.damage).toBe(18);
    expect(arcaneBolt.cooldownSec).toBe(0.35);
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
    slotKey: null,
  };

  it('accepts finite frames with a valid slot key', () => {
    expect(isValid(valid)).toBe(true);
    expect(isValid({ ...valid, slotKey: 3 })).toBe(true);
  });

  it('rejects malformed values', () => {
    expect(isValid({ ...valid, seq: -1 })).toBe(false);
    expect(isValid({ ...valid, moveX: Number.NaN })).toBe(false);
    expect(isValid({ ...valid, slotKey: 4 })).toBe(false);
    expect(isValid({ ...valid, slotKey: -1 })).toBe(false);
    expect(isValid({ ...valid, slotKey: undefined })).toBe(false);
    expect(isValidInputFrame(null)).toBe(false);
  });
});
