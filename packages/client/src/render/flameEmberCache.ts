import { flameEmbers, type FlameEmberVisual } from './flameVisuals.js';

export function flameEmberCacheKey(
  projectileId: string,
  radius: number,
): string {
  return `${projectileId}:${radius}`;
}

/**
 * Bounded per-projectile cache for the deterministic Flame Wave ember trail
 * specs. Output is identical to calling `flameEmbers(id, radius)` directly;
 * callers retain only active projectile keys each frame so old ids are
 * reclaimed immediately, with a size cap as a safety net.
 */
export class FlameEmberCache {
  private readonly entries = new Map<string, readonly FlameEmberVisual[]>();
  private readonly maxEntries: number;

  constructor(maxEntries = 128) {
    const safeMax = Number.isFinite(maxEntries) ? Math.floor(maxEntries) : 128;
    this.maxEntries = Math.max(1, safeMax);
  }

  get size(): number {
    return this.entries.size;
  }

  get(projectileId: string, radius: number): readonly FlameEmberVisual[] {
    const key = flameEmberCacheKey(projectileId, radius);
    const existing = this.entries.get(key);
    if (existing !== undefined) {
      return existing;
    }
    const specs = flameEmbers(projectileId, radius);
    if (this.entries.size >= this.maxEntries) {
      const oldest = this.entries.keys().next().value;
      if (oldest !== undefined) {
        this.entries.delete(oldest);
      }
    }
    this.entries.set(key, specs);
    return specs;
  }

  /** Drops cached specs for ids/radii not active this frame. */
  retain(activeKeys: ReadonlySet<string>): void {
    for (const key of [...this.entries.keys()]) {
      if (!activeKeys.has(key)) {
        this.entries.delete(key);
      }
    }
  }
}
