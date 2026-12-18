import { describe, expect, it } from 'vitest';
import {
  USERNAME_MAX_LENGTH,
  isValidLoadoutMessage,
  isValidReviveMessage,
  sanitizeUsername,
} from '@spellrune/shared';
import {
  sanitizeLoadoutPayload,
  sanitizeUsernamePayload,
} from './messageSanitizer.js';

describe('sanitizeLoadoutPayload', () => {
  it('accepts valid LMB/RMB spell combinations', () => {
    expect(
      sanitizeLoadoutPayload({
        lmbSpellId: 'cinder-bomb',
        rmbSpellId: 'counter',
      }),
    ).toEqual({ lmbSpellId: 'cinder-bomb', rmbSpellId: 'counter' });
    expect(
      isValidLoadoutMessage({ lmbSpellId: 'star-dust', rmbSpellId: 'recall-sigil' }),
    ).toBe(true);
  });

  it('defaults missing or invalid picks per slot', () => {
    expect(sanitizeLoadoutPayload(null)).toEqual({
      lmbSpellId: 'arcane-bolt',
      rmbSpellId: 'runic-wall',
    });
    expect(
      sanitizeLoadoutPayload({ lmbSpellId: 'not-a-spell', rmbSpellId: 'counter' }),
    ).toEqual({ lmbSpellId: 'arcane-bolt', rmbSpellId: 'counter' });
    expect(
      sanitizeLoadoutPayload({ lmbSpellId: 'flame-wave', rmbSpellId: 42 }),
    ).toEqual({ lmbSpellId: 'flame-wave', rmbSpellId: 'runic-wall' });
    expect(
      isValidLoadoutMessage({ lmbSpellId: 'flame-wave', rmbSpellId: 'runic-wall' }),
    ).toBe(true);
    expect(isValidLoadoutMessage({ lmbSpellId: 'counter', rmbSpellId: 'counter' })).toBe(
      false,
    );
  });
});

describe('sanitizeUsernamePayload', () => {
  it('strips control characters, trims, and caps at USERNAME_MAX_LENGTH', () => {
    expect(sanitizeUsernamePayload({ username: '  Ada\u0000Lovelace\t ' })).toBe(
      'AdaLovelace',
    );
    const long = 'x'.repeat(USERNAME_MAX_LENGTH + 10);
    expect(sanitizeUsernamePayload({ username: long })).toHaveLength(
      USERNAME_MAX_LENGTH,
    );
    expect(USERNAME_MAX_LENGTH).toBe(20);
    expect(sanitizeUsername('  trimmed  ')).toBe('trimmed');
  });

  it('rejects malformed username payloads', () => {
    expect(sanitizeUsernamePayload(null)).toBeNull();
    expect(sanitizeUsernamePayload('Ada')).toBeNull();
    expect(sanitizeUsernamePayload({ username: 42 })).toBeNull();
  });
});

describe('isValidReviveMessage', () => {
  it('accepts an empty revive action payload', () => {
    expect(isValidReviveMessage({})).toBe(true);
    expect(isValidReviveMessage(undefined)).toBe(true);
  });
});
