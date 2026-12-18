import {
  ROOM_NAME,
  TEST_ROOM_NAME,
  isRuneId,
  type RuneId,
} from '@spellrune/shared';

/** Canonical empty-slot representation shared with the `test-runes` message. */
export type RuneSlotValue = RuneId | null;
export type RuneSelection = readonly RuneSlotValue[];

export function isTestRoute(pathname: string): boolean {
  return pathname === '/test' || pathname === '/test/';
}

export function roomNameForPathname(pathname: string): string {
  return isTestRoute(pathname) ? TEST_ROOM_NAME : ROOM_NAME;
}

/**
 * Normalises arbitrary slot input into exactly four slots of unique rune IDs
 * or null. Empty, unknown, and duplicate values become null; later duplicates
 * are dropped in favour of the first occurrence.
 */
export function normalizeRuneSelection(
  runes: readonly (string | null | undefined)[],
): RuneSelection {
  const normalized: RuneSlotValue[] = [];
  const seen = new Set<RuneId>();
  for (let index = 0; index < 4; index += 1) {
    const value = runes[index];
    if (value === null || value === undefined || !isRuneId(value)) {
      normalized.push(null);
      continue;
    }
    if (seen.has(value)) {
      normalized.push(null);
      continue;
    }
    seen.add(value);
    normalized.push(value);
  }
  return normalized;
}

/** Compares two slot lists after normalising them to four canonical slots. */
export function runeSelectionsEqual(
  left: readonly (string | null | undefined)[],
  right: readonly (string | null | undefined)[],
): boolean {
  const normalizedLeft = normalizeRuneSelection(left);
  const normalizedRight = normalizeRuneSelection(right);
  return normalizedLeft.every(
    (value, index) => value === normalizedRight[index],
  );
}

export interface TestRuneSyncState {
  readonly selected: RuneSelection;
  readonly pending: RuneSelection | null;
}

/**
 * Reconciles an authoritative server rune snapshot with local state.
 *
 * With no pending local edit the server snapshot is adopted. While a local
 * `test-runes` edit is pending, the server snapshot is only adopted (and the
 * pending flag cleared) once it matches the pending selection; stale snapshots
 * keep the local selection so non-focused slots are not reverted mid-edit.
 */
export function resolveTestRuneSync(
  serverRunes: readonly (string | null | undefined)[],
  state: TestRuneSyncState,
): TestRuneSyncState {
  const authoritative = normalizeRuneSelection(serverRunes);
  if (state.pending === null) {
    return { selected: authoritative, pending: null };
  }
  const pending = normalizeRuneSelection(state.pending);
  if (runeSelectionsEqual(authoritative, pending)) {
    return { selected: authoritative, pending: null };
  }
  return { selected: normalizeRuneSelection(state.selected), pending };
}

/**
 * Applies a slot selection without ever duplicating a rune: selecting a rune
 * already equipped in another slot swaps it with this slot's previous value.
 * Selecting empty clears the slot. Returns a fresh four-slot array and never
 * mutates `current`.
 */
export function applyRuneSelection(
  current: readonly (string | null | undefined)[],
  slotIndex: number,
  runeId: string | null,
): RuneSelection {
  const next = [...normalizeRuneSelection(current)];
  if (!Number.isInteger(slotIndex) || slotIndex < 0 || slotIndex > 3) {
    return next;
  }
  const selected: RuneId | null = isRuneId(runeId) ? runeId : null;
  const previous = next[slotIndex] ?? null;
  if (selected === null) {
    next[slotIndex] = null;
    return next;
  }
  const existingIndex = next.indexOf(selected);
  if (existingIndex !== -1 && existingIndex !== slotIndex) {
    next[existingIndex] = previous;
  }
  next[slotIndex] = selected;
  return next;
}
