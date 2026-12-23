import { describe, expect, it } from 'vitest';
import {
  inactivePoolKeys,
  planPooledFrame,
} from './pooledReuse.js';

interface Item {
  readonly id: string;
  readonly geometry: string;
}

describe('planPooledFrame', () => {
  it('keeps per-key pool indices stable when item positions shuffle', () => {
    const keyOf = (item: Item) => item.geometry;
    const first = planPooledFrame(
      [
        { id: 'a1', geometry: 'flame' },
        { id: 'b1', geometry: 'arcane' },
        { id: 'a2', geometry: 'flame' },
      ],
      keyOf,
    );
    const shuffled = planPooledFrame(
      [
        { id: 'b1', geometry: 'arcane' },
        { id: 'a2', geometry: 'flame' },
        { id: 'a1', geometry: 'flame' },
      ],
      keyOf,
    );

    expect(first.slots).toEqual([
      { key: 'flame', poolIndex: 0 },
      { key: 'arcane', poolIndex: 0 },
      { key: 'flame', poolIndex: 1 },
    ]);
    expect(shuffled.slots).toEqual([
      { key: 'arcane', poolIndex: 0 },
      { key: 'flame', poolIndex: 0 },
      { key: 'flame', poolIndex: 1 },
    ]);
    expect(first.requiredByKey.get('flame')).toBe(2);
    expect(first.requiredByKey.get('arcane')).toBe(1);
    expect(shuffled.requiredByKey).toEqual(first.requiredByKey);
  });

  it('assigns the same key slot after one instance of a key expires', () => {
    const keyOf = (item: Item) => item.geometry;
    const before = planPooledFrame(
      [
        { id: 'flame-1', geometry: 'flame' },
        { id: 'flame-2', geometry: 'flame' },
        { id: 'flame-3', geometry: 'flame' },
      ],
      keyOf,
    );
    const after = planPooledFrame(
      [
        { id: 'flame-2', geometry: 'flame' },
        { id: 'flame-3', geometry: 'flame' },
      ],
      keyOf,
    );
    expect(before.slots.map((slot) => slot.poolIndex)).toEqual([0, 1, 2]);
    expect(after.slots.map((slot) => slot.poolIndex)).toEqual([0, 1]);
    expect(after.requiredByKey.get('flame')).toBe(2);
  });

  it('lists only keys absent from the current frame', () => {
    const plan = planPooledFrame(
      [
        { id: '1', geometry: 'flame' },
        { id: '2', geometry: 'shard' },
      ],
      (item: Item) => item.geometry,
    );
    expect(
      inactivePoolKeys(['flame', 'shard', 'cinder'], plan.requiredByKey),
    ).toEqual(['cinder']);
    expect(inactivePoolKeys(['flame'], new Map())).toEqual(['flame']);
  });
});
