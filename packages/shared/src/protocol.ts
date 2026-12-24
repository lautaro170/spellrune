import { USERNAME_MAX_LENGTH } from './constants.js';
import {
  LMB_SPELL_IDS,
  RMB_SPELL_IDS,
  RUNE_IDS,
  type LmbSpellId,
  type RmbSpellId,
  type RuneId,
  type RuneSlotIndex,
} from './types.js';

export const INPUT_HELD = {
  LMB: 1 << 0,
  DASH: 1 << 1,
} as const;

export const INPUT_PRESSED = {
  LMB: 1 << 0,
  RMB: 1 << 1,
  DASH: 1 << 2,
} as const;

export interface InputFrame {
  /** Monotonic per-client input sequence number. */
  readonly seq: number;
  /** Held-button bits from INPUT_HELD. */
  readonly heldMask: number;
  /** Edge-triggered button bits from INPUT_PRESSED. */
  readonly pressedMask: number;
  /** Desired movement direction in [-1, 1]; normalized by the server. */
  readonly moveX: number;
  readonly moveY: number;
  /** World-space cursor target used for aiming. */
  readonly aimX: number;
  readonly aimY: number;
  /** Present only on the frame where a 1-4 rune-drop key was pressed. */
  readonly slotKey: RuneSlotIndex | null;
}

export const CLIENT_MESSAGES = {
  INPUT: 'input',
  LOADOUT: 'loadout',
  REVIVE: 'revive',
  USERNAME: 'username',
  TEST_RUNES: 'test-runes',
  ROOM_OPTIONS: 'room-options',
  SELECT_TEAM: 'select-team',
  START_GAME: 'start-game',
  DROP_STONE: 'drop-stone',
} as const;

export const SERVER_MESSAGES = {
  WELCOME: 'welcome',
  MATCH_EVENT: 'match-event',
} as const;

export const ROOM_NAME = 'arena';

/** Match format: free-for-all or fixed squads. */
export type RoomMode = 'ffa' | 'squads';

/** Options accepted when creating a room. */
export interface RoomCreateOptions {
  readonly mode?: RoomMode;
  readonly teamCount?: number;
  readonly username?: string;
}

/** Options accepted when joining an existing room. */
export interface RoomJoinOptions {
  readonly username?: string;
}

export interface WelcomeMessage {
  readonly sessionId: string;
  /** Room code for the current room. */
  readonly roomId: string;
  readonly simulationTickHz: number;
  readonly seated: boolean;
  readonly mode: RoomMode;
  readonly teamCount: number;
  /** Recipient's own non-sensitive lobby seat key (or '' if unseated). */
  readonly seatKey: string;
}

export interface MatchEventMessage {
  readonly type: string;
  readonly atTick: number;
}

export interface LoadoutMessage {
  readonly lmbSpellId: LmbSpellId;
  readonly rmbSpellId: RmbSpellId;
}

export const DEFAULT_LOADOUT = {
  lmbSpellId: 'arcane-bolt',
  rmbSpellId: 'runic-wall',
} as const satisfies LoadoutMessage;

export interface UsernameMessage {
  readonly username: string;
}

/** Test-room only: four unique rune slots (or null) applied immediately. */
export interface TestRunesMessage {
  readonly runes: readonly (RuneId | null)[];
}

export type ReviveMessage = Record<string, never>;

/** Owner-only lobby settings payload (waiting phase). */
export interface RoomOptionsMessage {
  readonly mode: RoomMode;
  readonly teamCount?: number;
}

/** Any seated player's manual Squads team selection payload. */
export interface SelectTeamMessage {
  readonly teamId: number;
}

export type StartGameMessage = Record<string, never>;

export type DropStoneMessage = Record<string, never>;

export function isLmbSpellId(value: unknown): value is LmbSpellId {
  return (
    typeof value === 'string' &&
    (LMB_SPELL_IDS as readonly string[]).includes(value)
  );
}

export function isRmbSpellId(value: unknown): value is RmbSpellId {
  return (
    typeof value === 'string' &&
    (RMB_SPELL_IDS as readonly string[]).includes(value)
  );
}

export function isRuneId(value: unknown): value is RuneId {
  return (
    typeof value === 'string' &&
    (RUNE_IDS as readonly string[]).includes(value)
  );
}

/**
 * Validates a `test-runes` payload: exactly four slots, each null or a known
 * rune ID, with no rune equipped in more than one slot.
 */
export function isValidTestRunesMessage(
  value: unknown,
): value is TestRunesMessage {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const runes = (value as Record<string, unknown>).runes;
  if (!Array.isArray(runes) || runes.length !== 4) {
    return false;
  }
  const seen = new Set<RuneId>();
  for (const rune of runes) {
    if (rune === null) {
      continue;
    }
    if (!isRuneId(rune) || seen.has(rune)) {
      return false;
    }
    seen.add(rune);
  }
  return true;
}

export function isValidLoadoutMessage(
  value: unknown,
): value is LoadoutMessage {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const message = value as Record<string, unknown>;
  return (
    isLmbSpellId(message.lmbSpellId) && isRmbSpellId(message.rmbSpellId)
  );
}

/**
 * Normalises a loadout payload. Missing or invalid picks fall back to the
 * default loadout per slot (RULES §2.1 / DEFAULT D1).
 */
export function sanitizeLoadoutMessage(value: unknown): LoadoutMessage {
  const message =
    typeof value === 'object' && value !== null
      ? (value as Record<string, unknown>)
      : {};
  return {
    lmbSpellId: isLmbSpellId(message.lmbSpellId)
      ? message.lmbSpellId
      : DEFAULT_LOADOUT.lmbSpellId,
    rmbSpellId: isRmbSpellId(message.rmbSpellId)
      ? message.rmbSpellId
      : DEFAULT_LOADOUT.rmbSpellId,
  };
}

export function isValidUsernameMessage(
  value: unknown,
): value is UsernameMessage {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as Record<string, unknown>).username === 'string'
  );
}

function stripUsernameControlChars(value: string): string {
  let printable = '';
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    const isControl =
      code < 0x20 || code === 0x7f || (code >= 0x80 && code <= 0x9f);
    if (!isControl) {
      printable += char;
    }
  }
  return printable;
}

function capUsernameLength(value: string): string {
  const chars = Array.from(value);
  if (chars.length > USERNAME_MAX_LENGTH) {
    return chars.slice(0, USERNAME_MAX_LENGTH).join('');
  }
  return value;
}

/**
 * Live-input sanitization for the username field: strips control characters
 * and caps at USERNAME_MAX_LENGTH code points while preserving whitespace so
 * multi-word names can be typed. Trim on blur/commit with sanitizeUsername.
 */
export function sanitizeUsernameInput(value: unknown): string {
  if (typeof value !== 'string') {
    return '';
  }
  return capUsernameLength(stripUsernameControlChars(value));
}

/**
 * Strips control characters, trims surrounding whitespace, and caps the
 * result at USERNAME_MAX_LENGTH code points.
 */
export function sanitizeUsername(value: unknown): string {
  if (typeof value !== 'string') {
    return '';
  }
  const trimmed = stripUsernameControlChars(value).trim();
  return capUsernameLength(trimmed).trim();
}

export function isValidReviveMessage(value: unknown): value is ReviveMessage {
  return (
    value === undefined ||
    value === null ||
    (typeof value === 'object' && !Array.isArray(value))
  );
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isRoomMode(value: unknown): value is RoomMode {
  return value === 'ffa' || value === 'squads';
}

function isTeamCount(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 2 &&
    value <= 5
  );
}

/**
 * Validates and normalises a `room-options` payload, mirroring room creation
 * options: Squads requires an integer teamCount 2-5; FFA normalises teamCount
 * to 0 but rejects a present invalid teamCount. Returns null when invalid.
 */
export function sanitizeRoomOptionsMessage(
  value: unknown,
): { mode: RoomMode; teamCount: number } | null {
  if (!isPlainObject(value)) {
    return null;
  }
  const mode = value.mode;
  if (!isRoomMode(mode)) {
    return null;
  }
  if (mode === 'squads') {
    if (!isTeamCount(value.teamCount)) {
      return null;
    }
    return { mode: 'squads', teamCount: value.teamCount };
  }
  if (value.teamCount !== undefined && !isTeamCount(value.teamCount)) {
    return null;
  }
  return { mode: 'ffa', teamCount: 0 };
}

/**
 * Validates a `select-team` payload: plain object with an integer teamId >= 0.
 * The upper bound (teamCount) is checked by the room.
 */
export function isValidSelectTeamMessage(
  value: unknown,
): value is SelectTeamMessage {
  if (!isPlainObject(value)) {
    return false;
  }
  const teamId = value.teamId;
  return (
    typeof teamId === 'number' && Number.isInteger(teamId) && teamId >= 0
  );
}

export function isValidStartGameMessage(
  value: unknown,
): value is StartGameMessage {
  return (
    value === undefined ||
    value === null ||
    (typeof value === 'object' && !Array.isArray(value))
  );
}

export function isValidDropStoneMessage(
  value: unknown,
): value is DropStoneMessage {
  return (
    value === undefined ||
    value === null ||
    (typeof value === 'object' && !Array.isArray(value))
  );
}

export function isValidInputFrame(value: unknown): value is InputFrame {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const frame = value as Record<string, unknown>;
  return (
    Number.isInteger(frame.seq) &&
    (frame.seq as number) >= 0 &&
    Number.isInteger(frame.heldMask) &&
    Number.isInteger(frame.pressedMask) &&
    isFiniteNumber(frame.moveX) &&
    isFiniteNumber(frame.moveY) &&
    isFiniteNumber(frame.aimX) &&
    isFiniteNumber(frame.aimY) &&
    (frame.slotKey === null ||
      (Number.isInteger(frame.slotKey) &&
        (frame.slotKey as number) >= 0 &&
        (frame.slotKey as number) <= 3))
  );
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}
