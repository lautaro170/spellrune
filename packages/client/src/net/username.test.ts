import { describe, expect, it } from 'vitest';
import {
  USERNAME_MAX_LENGTH,
  sanitizeUsername,
  sanitizeUsernameInput,
} from '@spellrune/shared';

describe('username input sanitization', () => {
  it('preserves spaces while typing so multi-word names keep their spaces', () => {
    expect(sanitizeUsernameInput('Ada Lovelace')).toBe('Ada Lovelace');
    expect(sanitizeUsernameInput('Ada ')).toBe('Ada ');
    expect(sanitizeUsernameInput('  Ada  ')).toBe('  Ada  ');
  });

  it('strips control characters and caps length while typing', () => {
    expect(sanitizeUsernameInput('A\u0000d\ta')).toBe('Ada');
    expect(sanitizeUsernameInput('Ada\u007f')).toBe('Ada');
    const long = 'a'.repeat(USERNAME_MAX_LENGTH + 5);
    expect(sanitizeUsernameInput(long)).toHaveLength(USERNAME_MAX_LENGTH);
    const withSpaces = 'Ada Lovelace the Third';
    expect(sanitizeUsernameInput(withSpaces)).toBe(
      Array.from(withSpaces).slice(0, USERNAME_MAX_LENGTH).join(''),
    );
  });

  it('normalizes by trimming for local state, storage, and messages', () => {
    expect(sanitizeUsername('Ada Lovelace ')).toBe('Ada Lovelace');
    expect(sanitizeUsername('  Ada  Lovelace  ')).toBe('Ada  Lovelace');
    expect(sanitizeUsername('   ')).toBe('');
    expect(sanitizeUsernameInput('   ')).toBe('   ');
  });
});
