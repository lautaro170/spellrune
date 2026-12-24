import { describe, expect, it } from 'vitest';
import { INPUT_HELD, INPUT_PRESSED, type InputFrame } from '@spellrune/shared';
import { sanitizeInputFrame } from './inputSanitizer.js';

const VALID: InputFrame = {
  seq: 12,
  heldMask: INPUT_HELD.LMB,
  pressedMask: INPUT_PRESSED.DASH,
  moveX: 0.5,
  moveY: -0.5,
  aimX: 100,
  aimY: -200,
  slotKey: null,
};

describe('sanitizeInputFrame', () => {
  it('accepts valid frames unchanged within bounds', () => {
    expect(sanitizeInputFrame(VALID, 5000)).toEqual(VALID);
  });

  it('clamps movement and aim coordinates and strips unknown button bits', () => {
    const sanitized = sanitizeInputFrame(
      {
        ...VALID,
        heldMask: 0xff,
        pressedMask: 0xff,
        moveX: 12,
        moveY: -9,
        aimX: 99_999,
        aimY: -99_999,
        slotKey: 2,
      },
      5000,
    );
    expect(sanitized).not.toBeNull();
    if (sanitized === null) return;
    expect(sanitized.heldMask).toBe(0x7);
    expect(sanitized.pressedMask).toBe(0x7);
    expect(sanitized.moveX).toBe(1);
    expect(sanitized.moveY).toBe(-1);
    expect(sanitized.aimX).toBe(5000);
    expect(sanitized.aimY).toBe(-5000);
    expect(sanitized.slotKey).toBe(2);
  });

  it('rejects malformed frames, unsafe sequences, and bad slot keys', () => {
    expect(sanitizeInputFrame(null, 5000)).toBeNull();
    expect(sanitizeInputFrame({ ...VALID, moveX: Number.NaN }, 5000)).toBeNull();
    expect(sanitizeInputFrame({ ...VALID, seq: -1 }, 5000)).toBeNull();
    expect(sanitizeInputFrame({ ...VALID, seq: 0x80000000 }, 5000)).toBeNull();
    expect(sanitizeInputFrame({ ...VALID, seq: 1.5 }, 5000)).toBeNull();
    expect(sanitizeInputFrame({ ...VALID, slotKey: 4 }, 5000)).toBeNull();
    expect(sanitizeInputFrame({ ...VALID, slotKey: -1 }, 5000)).toBeNull();
    expect(sanitizeInputFrame({ ...VALID, slotKey: 1.5 }, 5000)).toBeNull();
    expect(sanitizeInputFrame({ ...VALID, slotKey: undefined }, 5000)).toBeNull();
    expect(
      sanitizeInputFrame({ ...VALID, aimX: Number.POSITIVE_INFINITY }, 5000),
    ).toBeNull();
  });
});
