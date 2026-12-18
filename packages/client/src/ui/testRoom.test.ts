import { describe, expect, it } from 'vitest';
import { ROOM_NAME, TEST_ROOM_NAME } from '@spellrune/shared';
import {
  applyRuneSelection,
  isTestRoute,
  normalizeRuneSelection,
  resolveTestRuneSync,
  roomNameForPathname,
  runeSelectionsEqual,
} from './testRoom.js';

describe('test route helpers', () => {
  it('recognizes only /test and /test/ as the test route', () => {
    expect(isTestRoute('/test')).toBe(true);
    expect(isTestRoute('/test/')).toBe(true);

    expect(isTestRoute('/')).toBe(false);
    expect(isTestRoute('/testing')).toBe(false);
    expect(isTestRoute('/test/extra')).toBe(false);
    expect(isTestRoute('/test-2')).toBe(false);
    expect(isTestRoute('')).toBe(false);
  });

  it('maps the test route to the test room and everything else to the normal room', () => {
    expect(roomNameForPathname('/test')).toBe(TEST_ROOM_NAME);
    expect(roomNameForPathname('/test/')).toBe(TEST_ROOM_NAME);
    expect(roomNameForPathname('/')).toBe(ROOM_NAME);
    expect(roomNameForPathname('/testing')).toBe(ROOM_NAME);
    expect(roomNameForPathname('/index.html')).toBe(ROOM_NAME);
    expect(TEST_ROOM_NAME).not.toBe(ROOM_NAME);
  });
});

describe('normalizeRuneSelection', () => {
  it('always returns four slots, padding short input and truncating long input', () => {
    expect(normalizeRuneSelection([])).toEqual([null, null, null, null]);
    expect(normalizeRuneSelection(['hawk-eye'])).toEqual([
      'hawk-eye',
      null,
      null,
      null,
    ]);
    expect(
      normalizeRuneSelection([
        'hawk-eye',
        'ricochet',
        'phase-stride',
        'boomerang-arc',
        'heavy-shot',
      ]),
    ).toEqual(['hawk-eye', 'ricochet', 'phase-stride', 'boomerang-arc']);
  });

  it('maps empty, unknown, and duplicate values to null keeping the first occurrence', () => {
    expect(
      normalizeRuneSelection([
        '',
        null,
        'not-a-rune',
        undefined,
      ]),
    ).toEqual([null, null, null, null]);
    expect(
      normalizeRuneSelection([
        'hawk-eye',
        'ricochet',
        'hawk-eye',
        'ricochet',
      ]),
    ).toEqual(['hawk-eye', 'ricochet', null, null]);
  });
});

describe('runeSelectionsEqual', () => {
  it('compares normalized four-slot selections', () => {
    expect(
      runeSelectionsEqual(
        ['hawk-eye', null, 'ricochet', null],
        ['hawk-eye', '', 'ricochet', undefined],
      ),
    ).toBe(true);
    expect(
      runeSelectionsEqual(
        ['hawk-eye', null, null, null],
        [null, 'hawk-eye', null, null],
      ),
    ).toBe(false);
    expect(
      runeSelectionsEqual(['not-a-rune', null, null, null], [
        null,
        null,
        null,
        null,
      ]),
    ).toBe(true);
  });
});

describe('resolveTestRuneSync', () => {
  it('adopts authoritative server runes when nothing is pending', () => {
    expect(
      resolveTestRuneSync(['hawk-eye', null, null, null], {
        selected: normalizeRuneSelection([]),
        pending: null,
      }),
    ).toEqual({
      selected: ['hawk-eye', null, null, null],
      pending: null,
    });
  });

  it('keeps the local pending selection while server snapshots are stale', () => {
    const pending = normalizeRuneSelection([
      'ricochet',
      'hawk-eye',
      null,
      null,
    ]);
    const resolved = resolveTestRuneSync(
      ['hawk-eye', 'ricochet', null, null],
      { selected: pending, pending },
    );
    expect(resolved.selected).toEqual(pending);
    expect(resolved.pending).toEqual(pending);
  });

  it('clears pending once the server matches the pending selection', () => {
    const pending = normalizeRuneSelection([
      'ricochet',
      'hawk-eye',
      null,
      null,
    ]);
    const resolved = resolveTestRuneSync(
      ['ricochet', 'hawk-eye', null, null],
      { selected: pending, pending },
    );
    expect(resolved.selected).toEqual(pending);
    expect(resolved.pending).toBeNull();
  });
});

describe('applyRuneSelection', () => {
  const empty = [null, null, null, null];

  it('equips a rune into an empty slot without mutating the input', () => {
    const current = [...empty];
    const next = applyRuneSelection(current, 1, 'hawk-eye');
    expect(next).toEqual([null, 'hawk-eye', null, null]);
    expect(current).toEqual([null, null, null, null]);
    expect(next).not.toBe(current);
  });

  it('clears a slot when selecting empty', () => {
    const current = ['hawk-eye', 'ricochet', null, null];
    expect(applyRuneSelection(current, 0, null)).toEqual([
      null,
      'ricochet',
      null,
      null,
    ]);
    expect(applyRuneSelection(current, 0, '')).toEqual([
      null,
      'ricochet',
      null,
      null,
    ]);
  });

  it('swaps with the old slot value when the rune is already in another slot', () => {
    const current = ['hawk-eye', 'ricochet', null, null];
    expect(applyRuneSelection(current, 0, 'ricochet')).toEqual([
      'ricochet',
      'hawk-eye',
      null,
      null,
    ]);
    // Swapping into a previously empty slot clears the rune's old slot.
    expect(applyRuneSelection(current, 2, 'hawk-eye')).toEqual([
      null,
      'ricochet',
      'hawk-eye',
      null,
    ]);
  });

  it('keeps a rune in place when selecting the same rune in its own slot', () => {
    const current = ['hawk-eye', null, null, null];
    expect(applyRuneSelection(current, 0, 'hawk-eye')).toEqual([
      'hawk-eye',
      null,
      null,
      null,
    ]);
  });

  it('normalises duplicate input and ignores out-of-range slot indices', () => {
    const duplicated = ['hawk-eye', 'hawk-eye', null, null];
    expect(applyRuneSelection(duplicated, 1, 'ricochet')).toEqual([
      'hawk-eye',
      'ricochet',
      null,
      null,
    ]);
    expect(applyRuneSelection(['hawk-eye', null, null, null], 4, 'ricochet')).toEqual([
      'hawk-eye',
      null,
      null,
      null,
    ]);
    expect(applyRuneSelection(['hawk-eye', null, null, null], -1, 'ricochet')).toEqual([
      'hawk-eye',
      null,
      null,
      null,
    ]);
  });

  it('never produces a duplicate rune across four slots', () => {
    const runes = [
      'hawk-eye',
      'ricochet',
      'phase-stride',
      'boomerang-arc',
    ] as const;
    let selection = normalizeRuneSelection(runes);
    for (const runeId of runes) {
      for (let slotIndex = 0; slotIndex < 4; slotIndex += 1) {
        selection = applyRuneSelection(selection, slotIndex, runeId);
        const equipped = selection.filter((value) => value !== null);
        expect(new Set(equipped).size).toBe(equipped.length);
        expect(selection).toHaveLength(4);
      }
    }
  });
});
