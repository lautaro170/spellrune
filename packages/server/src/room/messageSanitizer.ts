import {
  isValidUsernameMessage,
  sanitizeLoadoutMessage,
  sanitizeUsername,
  type LoadoutMessage,
} from '@spellrune/shared';

/**
 * Validates and normalises out-of-band loadout payloads. Missing or invalid
 * picks fall back to the default loadout per slot (RULES section 2.1).
 */
export function sanitizeLoadoutPayload(raw: unknown): LoadoutMessage {
  return sanitizeLoadoutMessage(raw);
}

/**
 * Returns null for malformed username payloads; otherwise the sanitized
 * bounded printable string (RULES section 9).
 */
export function sanitizeUsernamePayload(raw: unknown): string | null {
  if (!isValidUsernameMessage(raw)) {
    return null;
  }
  return sanitizeUsername(raw.username);
}
