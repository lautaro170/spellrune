import { isValidInputFrame, type InputFrame } from '@spellrune/shared';

const BUTTON_MASK = 0x7;
const MAX_SEQ = 0x7fffffff;
const MAX_SLOT_KEY = 3;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Transport-boundary validation. Returns null for malformed frames; otherwise
 * strips unknown button bits, bounds movement/aim coordinates, and preserves
 * the caller's sequence number.
 */
export function sanitizeInputFrame(
  value: unknown,
  aimLimit: number,
): InputFrame | null {
  if (!isValidInputFrame(value)) {
    return null;
  }
  if (
    !Number.isSafeInteger(value.seq) ||
    value.seq < 0 ||
    value.seq > MAX_SEQ
  ) {
    return null;
  }
  if (
    typeof value.slotKey === 'number' &&
    (!Number.isInteger(value.slotKey) ||
      value.slotKey < 0 ||
      value.slotKey > MAX_SLOT_KEY)
  ) {
    return null;
  }

  return {
    seq: value.seq,
    heldMask: value.heldMask & BUTTON_MASK,
    pressedMask: value.pressedMask & BUTTON_MASK,
    moveX: clamp(value.moveX, -1, 1),
    moveY: clamp(value.moveY, -1, 1),
    aimX: clamp(value.aimX, -aimLimit, aimLimit),
    aimY: clamp(value.aimY, -aimLimit, aimLimit),
    slotKey: value.slotKey,
  };
}
