import type { RuneSlotIndex } from './types.js';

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
  /** Present only on the frame where a 1-4 swap key was pressed. */
  readonly swapSlot: RuneSlotIndex | null;
}

export const CLIENT_MESSAGES = {
  INPUT: 'input',
} as const;

export const SERVER_MESSAGES = {
  WELCOME: 'welcome',
  MATCH_EVENT: 'match-event',
} as const;

export const ROOM_NAME = 'arena';

export interface WelcomeMessage {
  readonly sessionId: string;
  readonly roomId: string;
  readonly simulationTickHz: number;
}

export interface MatchEventMessage {
  readonly type: string;
  readonly atTick: number;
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
    (frame.swapSlot === null ||
      (Number.isInteger(frame.swapSlot) &&
        (frame.swapSlot as number) >= 0 &&
        (frame.swapSlot as number) <= 3))
  );
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}
