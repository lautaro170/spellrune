/**
 * Pure bookkeeping for keyed pooled rendering (FEAT-014 reviewer fix).
 *
 * Pooled Graphics are reused by geometry key, not by array position, so
 * reordering items between frames never forces re-tessellation. A slot only
 * encodes which key and which same-key instance serves an item.
 */

export interface PooledSlot {
  readonly key: string;
  readonly poolIndex: number;
}

export interface PooledFramePlan {
  /** One slot per input item, in input order (preserves draw order). */
  readonly slots: readonly PooledSlot[];
  /** How many simultaneous instances are required for each active key. */
  readonly requiredByKey: ReadonlyMap<string, number>;
}

/**
 * Assigns each item a pool index within its own key. Keyed slot numbers are
 * independent of the item's array position: shuffling items between frames
 * maps the same key to the same pool indices.
 */
export function planPooledFrame<T>(
  items: readonly T[],
  keyOf: (item: T) => string,
): PooledFramePlan {
  const requiredByKey = new Map<string, number>();
  const slots: PooledSlot[] = [];
  for (const item of items) {
    const key = keyOf(item);
    const poolIndex = requiredByKey.get(key) ?? 0;
    requiredByKey.set(key, poolIndex + 1);
    slots.push({ key, poolIndex });
  }
  return { slots, requiredByKey };
}

/** Pool keys that are no longer present in the current frame's plan. */
export function inactivePoolKeys(
  poolKeys: Iterable<string>,
  requiredByKey: ReadonlyMap<string, number>,
): string[] {
  const inactive: string[] = [];
  for (const key of poolKeys) {
    if (!requiredByKey.has(key)) {
      inactive.push(key);
    }
  }
  return inactive;
}
