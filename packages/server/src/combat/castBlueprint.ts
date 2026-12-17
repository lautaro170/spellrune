import { LMB_SPELLS, type LmbSpellId } from '@spellrune/shared';
import type { PlayerSim } from '../sim/entities.js';

export interface GhostBlueprint {
  readonly delaySec: number;
  readonly damageMultiplier: number;
}

/**
 * Mutable cast descriptor built before rune hooks run. Once hooks complete,
 * its values are snapshotted onto each spawned projectile and never read from
 * the live player again.
 */
export interface CastBlueprint {
  readonly spellId: LmbSpellId;
  readonly ownerId: number;
  readonly formation: 'fan' | 'ring';
  readonly spreadBaseRadians: number;
  count: number;
  spreadRadians: number;
  damageMultiplier: number;
  speedMultiplier: number;
  rangeMultiplier: number;
  sizeMultiplier: number;
  knockbackMultiplier: number;
  boomerang: boolean;
  ricochetBounces: number;
  spellEater: boolean;
  vampiricSpark: boolean;
  magneticPull: boolean;
  stickyFuse: boolean;
  arcaneTrail: boolean;
  mirrorWorld: boolean;
  ghost: GhostBlueprint | null;
}

export function createBaseBlueprint(player: PlayerSim): CastBlueprint {
  const config = LMB_SPELLS[player.lmbSpellId];
  return {
    spellId: config.id,
    ownerId: player.id,
    formation: config.formation,
    spreadBaseRadians: config.spreadRadians,
    count: config.baseCount,
    spreadRadians: config.spreadRadians,
    damageMultiplier: player.stats.lmbDamageMultiplier,
    speedMultiplier: 1,
    rangeMultiplier: 1,
    sizeMultiplier: player.stats.projectileSizeMultiplier,
    knockbackMultiplier: 1,
    boomerang: false,
    ricochetBounces: 0,
    spellEater: false,
    vampiricSpark: false,
    magneticPull: false,
    stickyFuse: false,
    arcaneTrail: false,
    mirrorWorld: false,
    ghost: null,
  };
}
