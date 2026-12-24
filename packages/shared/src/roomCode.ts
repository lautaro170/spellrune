import type { RoomMode } from './protocol.js';

/**
 * Alphabet for human-shared room codes. Excludes 0/O, 1/I/L to avoid
 * look-alike ambiguity when read aloud or typed from a screen.
 */
export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export const ROOM_CODE_LENGTH = 6;

const ROOM_CODE_CHARS = new Set(ROOM_CODE_ALPHABET);

/**
 * Normalises a user-typed room code: trims surrounding whitespace, uppercases,
 * and validates length and alphabet. Returns null for anything that cannot be
 * a room code (including non-strings).
 */
export function normalizeRoomCode(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const code = value.trim().toUpperCase();
  if (code.length !== ROOM_CODE_LENGTH) {
    return null;
  }
  for (const char of code) {
    if (!ROOM_CODE_CHARS.has(char)) {
      return null;
    }
  }
  return code;
}

export function isValidRoomMode(value: unknown): value is RoomMode {
  return value === 'ffa' || value === 'squads';
}

export function isValidTeamCount(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 2 &&
    value <= 5
  );
}
