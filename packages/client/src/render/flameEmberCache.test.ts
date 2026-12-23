import { describe, expect, it } from 'vitest';
import { FlameEmberCache, flameEmberCacheKey } from './flameEmberCache.js';
import { flameEmbers } from './flameVisuals.js';

describe('FlameEmberCache', () => {
  it('reuses cached specs per id/radius with identical deterministic output', () => {
    const cache = new FlameEmberCache();
    const first = cache.get('7', 36.4);
    const second = cache.get('7', 36.4);
    expect(second).toBe(first);
    expect(first).toEqual(flameEmbers('7', 36.4));
    expect(cache.size).toBe(1);

    const differentRadius = cache.get('7', 50);
    expect(differentRadius).not.toBe(first);
    expect(differentRadius).toEqual(flameEmbers('7', 50));
    expect(cache.size).toBe(2);
  });

  it('drops inactive keys on retain so expired projectile ids do not accumulate', () => {
    const cache = new FlameEmberCache();
    const active = cache.get('1', 36.4);
    cache.get('2', 36.4);
    expect(cache.size).toBe(2);

    cache.retain(new Set([flameEmberCacheKey('1', 36.4)]));
    expect(cache.size).toBe(1);
    expect(cache.get('1', 36.4)).toBe(active);

    cache.retain(new Set());
    expect(cache.size).toBe(0);
  });

  it('caps total entries as a safety net', () => {
    const cache = new FlameEmberCache(2);
    cache.get('1', 36.4);
    cache.get('2', 36.4);
    cache.get('3', 36.4);
    expect(cache.size).toBe(2);
    // Oldest entry was evicted; active recent entries stay cached.
    expect(cache.get('3', 36.4)).toBe(cache.get('3', 36.4));
    expect(cache.get('2', 36.4)).toBe(cache.get('2', 36.4));
  });
});
