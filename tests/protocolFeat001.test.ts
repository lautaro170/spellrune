import { describe, expect, it } from 'vitest';
import {
  DEFAULT_LOADOUT,
  LMB_SPELL_IDS,
  RMB_SPELL_IDS,
  USERNAME_MAX_LENGTH,
  isLmbSpellId,
  isRmbSpellId,
  isValidLoadoutMessage,
  isValidReviveMessage,
  isValidUsernameMessage,
  sanitizeLoadoutMessage,
  sanitizeUsername,
} from '@spellrune/shared';

describe('FEAT-001 username sanitizer', () => {
  it('strips C0, DEL, and C1 control characters and trims whitespace', () => {
    expect(sanitizeUsername('  Ada\u0000Lovelace\t\n ')).toBe('AdaLovelace');
    expect(sanitizeUsername('\u0001\u001f\u007f\u0080\u009fGrace')).toBe('Grace');
    expect(sanitizeUsername('  \t\n  ')).toBe('');
    expect(sanitizeUsername('  padded  ')).toBe('padded');
  });

  it('caps at 20 Unicode code points without splitting surrogate pairs', () => {
    expect(USERNAME_MAX_LENGTH).toBe(20);
    const ascii = 'a'.repeat(USERNAME_MAX_LENGTH + 5);
    expect(sanitizeUsername(ascii)).toBe('a'.repeat(USERNAME_MAX_LENGTH));

    const emoji = '\u{1f600}'.repeat(USERNAME_MAX_LENGTH + 2);
    const capped = sanitizeUsername(emoji);
    expect(Array.from(capped)).toHaveLength(USERNAME_MAX_LENGTH);
    expect(capped).toBe('\u{1f600}'.repeat(USERNAME_MAX_LENGTH));

    // Exactly 20 emoji (40 UTF-16 code units) is kept in full.
    const exact = '\u{1f600}'.repeat(USERNAME_MAX_LENGTH);
    expect(sanitizeUsername(exact)).toBe(exact);

    // A mixed 20-code-point name with astral characters is preserved.
    const mixed = `A${'\u{1f680}'.repeat(18)}B`;
    expect(Array.from(mixed)).toHaveLength(20);
    expect(sanitizeUsername(mixed)).toBe(mixed);
  });

  it('returns an empty string for non-string values', () => {
    expect(sanitizeUsername(undefined)).toBe('');
    expect(sanitizeUsername(null)).toBe('');
    expect(sanitizeUsername(42)).toBe('');
    expect(sanitizeUsername({ username: 'Ada' })).toBe('');
    expect(sanitizeUsername(['Ada'])).toBe('');
    expect(sanitizeUsername(true)).toBe('');
  });
});

describe('FEAT-001 loadout protocol helpers', () => {
  it('recognizes exactly the catalog LMB and RMB spell IDs', () => {
    for (const id of LMB_SPELL_IDS) {
      expect(isLmbSpellId(id)).toBe(true);
      expect(isRmbSpellId(id)).toBe(false);
    }
    for (const id of RMB_SPELL_IDS) {
      expect(isRmbSpellId(id)).toBe(true);
      expect(isLmbSpellId(id)).toBe(false);
    }
    expect(isLmbSpellId('not-a-spell')).toBe(false);
    expect(isRmbSpellId('not-a-spell')).toBe(false);
    expect(isLmbSpellId('')).toBe(false);
    expect(isLmbSpellId(null)).toBe(false);
    expect(isLmbSpellId(7)).toBe(false);
    expect(isRmbSpellId(undefined)).toBe(false);
    expect(isRmbSpellId({})).toBe(false);
  });

  it('validates full loadout messages and rejects unknown or crossed IDs', () => {
    expect(
      isValidLoadoutMessage({ lmbSpellId: 'cinder-bomb', rmbSpellId: 'counter' }),
    ).toBe(true);
    expect(
      isValidLoadoutMessage({ lmbSpellId: 'arcane-bolt', rmbSpellId: 'runic-wall' }),
    ).toBe(true);
    expect(
      isValidLoadoutMessage({ lmbSpellId: 'counter', rmbSpellId: 'counter' }),
    ).toBe(false);
    expect(
      isValidLoadoutMessage({ lmbSpellId: 'arcane-bolt', rmbSpellId: 'star-dust' }),
    ).toBe(false);
    expect(isValidLoadoutMessage({ lmbSpellId: 'arcane-bolt' })).toBe(false);
    expect(isValidLoadoutMessage({ rmbSpellId: 'runic-wall' })).toBe(false);
    expect(
      isValidLoadoutMessage({ lmbSpellId: 'nope', rmbSpellId: 'runic-wall' }),
    ).toBe(false);
    expect(isValidLoadoutMessage(null)).toBe(false);
    expect(isValidLoadoutMessage(undefined)).toBe(false);
    expect(isValidLoadoutMessage('arcane-bolt')).toBe(false);
    expect(isValidLoadoutMessage([])).toBe(false);
  });

  it('defaults each slot independently to arcane-bolt + runic-wall', () => {
    expect(DEFAULT_LOADOUT).toEqual({
      lmbSpellId: 'arcane-bolt',
      rmbSpellId: 'runic-wall',
    });
    expect(sanitizeLoadoutMessage(undefined)).toEqual(DEFAULT_LOADOUT);
    expect(sanitizeLoadoutMessage(null)).toEqual(DEFAULT_LOADOUT);
    expect(sanitizeLoadoutMessage(42)).toEqual(DEFAULT_LOADOUT);
    expect(sanitizeLoadoutMessage({})).toEqual(DEFAULT_LOADOUT);

    expect(sanitizeLoadoutMessage({ lmbSpellId: 'flame-wave' })).toEqual({
      lmbSpellId: 'flame-wave',
      rmbSpellId: 'runic-wall',
    });
    expect(sanitizeLoadoutMessage({ rmbSpellId: 'recall-sigil' })).toEqual({
      lmbSpellId: 'arcane-bolt',
      rmbSpellId: 'recall-sigil',
    });
    expect(
      sanitizeLoadoutMessage({ lmbSpellId: 'bogus', rmbSpellId: 'counter' }),
    ).toEqual({
      lmbSpellId: 'arcane-bolt',
      rmbSpellId: 'counter',
    });
    expect(
      sanitizeLoadoutMessage({ lmbSpellId: 'star-dust', rmbSpellId: 'bogus' }),
    ).toEqual({
      lmbSpellId: 'star-dust',
      rmbSpellId: 'runic-wall',
    });
    expect(
      sanitizeLoadoutMessage({ lmbSpellId: 'counter', rmbSpellId: 'star-dust' }),
    ).toEqual(DEFAULT_LOADOUT);
    expect(
      sanitizeLoadoutMessage({ lmbSpellId: 12, rmbSpellId: null }),
    ).toEqual(DEFAULT_LOADOUT);
  });
});

describe('FEAT-001 username and revive payload validation', () => {
  it('accepts username messages only when username is a string', () => {
    expect(isValidUsernameMessage({ username: 'Ada' })).toBe(true);
    expect(isValidUsernameMessage({ username: '' })).toBe(true);
    expect(isValidUsernameMessage({ username: 'Ada', extra: 1 })).toBe(true);
    expect(isValidUsernameMessage({})).toBe(false);
    expect(isValidUsernameMessage({ username: 42 })).toBe(false);
    expect(isValidUsernameMessage({ username: null })).toBe(false);
    expect(isValidUsernameMessage(null)).toBe(false);
    expect(isValidUsernameMessage(undefined)).toBe(false);
    expect(isValidUsernameMessage('Ada')).toBe(false);
    expect(isValidUsernameMessage([])).toBe(false);
  });

  it('accepts empty revive payloads and rejects arrays/primitives', () => {
    expect(isValidReviveMessage({})).toBe(true);
    expect(isValidReviveMessage(undefined)).toBe(true);
    expect(isValidReviveMessage(null)).toBe(true);
    expect(isValidReviveMessage([])).toBe(false);
    expect(isValidReviveMessage('revive')).toBe(false);
    expect(isValidReviveMessage(1)).toBe(false);
    expect(isValidReviveMessage(true)).toBe(false);
  });
});
