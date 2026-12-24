import { describe, expect, it } from 'vitest';
import {
  isValidRoomMode,
  isValidTeamCount,
  normalizeRoomCode,
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
} from './roomCode.js';

describe('room code helpers', () => {
  it('uses a 31-char alphabet without look-alike characters', () => {
    expect(ROOM_CODE_ALPHABET).toHaveLength(31);
    expect(new Set(ROOM_CODE_ALPHABET).size).toBe(31);
    for (const char of '0O1IL') {
      expect(ROOM_CODE_ALPHABET).not.toContain(char);
    }
    expect(ROOM_CODE_LENGTH).toBe(6);
  });

  it('normalizes valid codes regardless of case or surrounding whitespace', () => {
    expect(normalizeRoomCode('ABCDEF')).toBe('ABCDEF');
    expect(normalizeRoomCode('abcdef')).toBe('ABCDEF');
    expect(normalizeRoomCode('  ab23cd  ')).toBe('AB23CD');
  });

  it('rejects wrong lengths, invalid characters, and non-strings', () => {
    expect(normalizeRoomCode('ABCDE')).toBeNull();
    expect(normalizeRoomCode('ABCDEFG')).toBeNull();
    expect(normalizeRoomCode('ABCDE0')).toBeNull();
    expect(normalizeRoomCode('ABCDEO')).toBeNull();
    expect(normalizeRoomCode('ABCDE1')).toBeNull();
    expect(normalizeRoomCode('ABCDEI')).toBeNull();
    expect(normalizeRoomCode('ABCDEL')).toBeNull();
    expect(normalizeRoomCode('')).toBeNull();
    expect(normalizeRoomCode(null)).toBeNull();
    expect(normalizeRoomCode(undefined)).toBeNull();
    expect(normalizeRoomCode(123456)).toBeNull();
  });

  it('validates room modes', () => {
    expect(isValidRoomMode('ffa')).toBe(true);
    expect(isValidRoomMode('squads')).toBe(true);
    expect(isValidRoomMode('FFA')).toBe(false);
    expect(isValidRoomMode('teams')).toBe(false);
    expect(isValidRoomMode(null)).toBe(false);
    expect(isValidRoomMode(undefined)).toBe(false);
    expect(isValidRoomMode(2)).toBe(false);
  });

  it('accepts team counts 2 through 5 inclusive', () => {
    for (let count = 2; count <= 5; count += 1) {
      expect(isValidTeamCount(count)).toBe(true);
    }
    expect(isValidTeamCount(1)).toBe(false);
    expect(isValidTeamCount(6)).toBe(false);
    expect(isValidTeamCount(2.5)).toBe(false);
    expect(isValidTeamCount('3')).toBe(false);
    expect(isValidTeamCount(Number.NaN)).toBe(false);
    expect(isValidTeamCount(null)).toBe(false);
  });
});
