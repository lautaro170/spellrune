import {
  RUNES,
  RUNE_IDS,
  type RuneId,
  type RuneTier,
} from '@spellrune/shared';

export type RuneLocation =
  | { readonly kind: 'available' }
  | { readonly kind: 'equipped'; readonly playerId: number }
  | { readonly kind: 'ground'; readonly dropId: number };

/**
 * Owns the 22 unique runes for one match. Every transition is explicit so
 * pool conservation can be tested directly.
 */
export class RunePool {
  private readonly locations = new Map<RuneId, RuneLocation>();

  constructor() {
    for (const runeId of RUNE_IDS) {
      this.locations.set(runeId, { kind: 'available' });
    }
  }

  locationOf(runeId: RuneId): RuneLocation {
    const location = this.locations.get(runeId);
    if (location === undefined) {
      throw new Error(`Unknown rune ${runeId}`);
    }
    return location;
  }

  availableOfTier(tier: RuneTier): RuneId[] {
    return RUNE_IDS.filter(
      (runeId) =>
        RUNES[runeId].tier === tier &&
        this.locationOf(runeId).kind === 'available',
    );
  }

  availableCount(): number {
    let count = 0;
    for (const location of this.locations.values()) {
      if (location.kind === 'available') count += 1;
    }
    return count;
  }

  /** Available -> equipped by player. */
  equipAvailable(runeId: RuneId, playerId: number): boolean {
    if (this.locationOf(runeId).kind !== 'available') {
      return false;
    }
    this.locations.set(runeId, { kind: 'equipped', playerId });
    return true;
  }

  /** Equipped by player -> equipped by player (used when rebuilding slots). */
  returnEquipped(runeId: RuneId, playerId: number): boolean {
    const location = this.locationOf(runeId);
    if (location.kind !== 'equipped' || location.playerId !== playerId) {
      return false;
    }
    this.locations.set(runeId, { kind: 'available' });
    return true;
  }

  /** Equipped by player -> ground drop. */
  moveEquippedToGround(
    runeId: RuneId,
    playerId: number,
    dropId: number,
  ): boolean {
    const location = this.locationOf(runeId);
    if (location.kind !== 'equipped' || location.playerId !== playerId) {
      return false;
    }
    this.locations.set(runeId, { kind: 'ground', dropId });
    return true;
  }

  /** Available or ground -> ground drop. */
  moveToGroundFromAvailable(runeId: RuneId, dropId: number): boolean {
    if (this.locationOf(runeId).kind !== 'available') {
      return false;
    }
    this.locations.set(runeId, { kind: 'ground', dropId });
    return true;
  }

  /** Ground drop -> equipped by player. */
  equipFromGround(runeId: RuneId, dropId: number, playerId: number): boolean {
    const location = this.locationOf(runeId);
    if (location.kind !== 'ground' || location.dropId !== dropId) {
      return false;
    }
    this.locations.set(runeId, { kind: 'equipped', playerId });
    return true;
  }

  /** Ground drop -> available. */
  dissolveGroundDrop(runeId: RuneId, dropId: number): boolean {
    const location = this.locationOf(runeId);
    if (location.kind !== 'ground' || location.dropId !== dropId) {
      return false;
    }
    this.locations.set(runeId, { kind: 'available' });
    return true;
  }
}
