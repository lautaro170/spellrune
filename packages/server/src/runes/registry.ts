import {
  RUNE_IDS,
  RUNE_TUNING,
  type RuneId,
  type Vec2,
} from '@spellrune/shared';
import type { CastBlueprint } from '../combat/castBlueprint.js';
import type { PlayerSim, ProjectileSim } from '../sim/entities.js';
import { roundGameValue } from '../sim/stats.js';
import type { World } from '../sim/World.js';

const EPSILON = 1e-9;

export interface BuildCastContext {
  readonly player: PlayerSim;
  readonly blueprint: CastBlueprint;
}

export interface ProjectileTickContext {
  readonly world: World;
  readonly projectile: ProjectileSim;
}

export interface ProjectileHitContext {
  readonly world: World;
  readonly projectile: ProjectileSim;
  readonly targetId: number;
  readonly actualDamage: number;
  readonly point: Vec2;
}

export interface ProjectileWallContext {
  readonly world: World;
  readonly projectile: ProjectileSim;
  readonly point: Vec2;
  readonly normal: Vec2;
}

export interface RuneDefinition {
  readonly onBuildCast?: (context: BuildCastContext) => void;
  readonly onProjectileTick?: (context: ProjectileTickContext) => void;
  readonly onProjectileHit?: (context: ProjectileHitContext) => void;
  readonly onProjectileWallBounce?: (context: ProjectileWallContext) => void;
}

/**
 * Centralized ICD gate. Returns true and starts a new cooldown only when the
 * owner's previous cooldown for this rune has elapsed.
 */
export function tryConsumeIcd(
  player: PlayerSim,
  runeId: RuneId,
  durationSec: number,
  now: number,
): boolean {
  const readyAt = player.icds.get(runeId) ?? 0;
  if (now + EPSILON < readyAt) {
    return false;
  }
  player.icds.set(runeId, now + durationSec);
  return true;
}

const RUNE_DEFINITIONS: Partial<Record<RuneId, RuneDefinition>> = {
  'boomerang-arc': {
    onBuildCast: ({ blueprint }) => {
      blueprint.boomerang = true;
    },
  },
  ricochet: {
    onBuildCast: ({ blueprint }) => {
      blueprint.ricochetBounces = Math.max(
        blueprint.ricochetBounces,
        RUNE_TUNING.ricochet.maxBounces,
      );
    },
  },
  'vampiric-spark': {
    onBuildCast: ({ blueprint }) => {
      blueprint.vampiricSpark = true;
    },
  },
  'snipers-lens': {
    onBuildCast: ({ blueprint }) => {
      blueprint.speedMultiplier *= RUNE_TUNING.snipersLens.speedMultiplier;
      blueprint.rangeMultiplier *= RUNE_TUNING.snipersLens.rangeMultiplier;
      blueprint.sizeMultiplier *= RUNE_TUNING.snipersLens.radiusMultiplier;
    },
  },
  'heavy-shot': {
    onBuildCast: ({ blueprint }) => {
      blueprint.speedMultiplier *= RUNE_TUNING.heavyShot.speedMultiplier;
      blueprint.damageMultiplier *= RUNE_TUNING.heavyShot.damageMultiplier;
      blueprint.knockbackMultiplier *=
        RUNE_TUNING.heavyShot.knockbackMultiplier;
    },
  },
};

export function applyRuneBuildHooks(
  player: PlayerSim,
  blueprint: CastBlueprint,
): void {
  for (const runeId of RUNE_IDS) {
    if (!player.runes.includes(runeId)) {
      continue;
    }
    RUNE_DEFINITIONS[runeId]?.onBuildCast?.({ player, blueprint });
  }
}

export function runProjectileTickHooks(
  world: World,
  projectile: ProjectileSim,
): void {
  for (const runeId of RUNE_IDS) {
    const definition = RUNE_DEFINITIONS[runeId];
    if (definition?.onProjectileTick !== undefined) {
      definition.onProjectileTick({ world, projectile });
    }
  }
}

export function runProjectileHitHooks(context: ProjectileHitContext): void {
  const { world, projectile, actualDamage } = context;
  if (projectile.snapshot.vampiricSpark && actualDamage > 0) {
    const owner = world.players.get(projectile.ownerId);
    if (owner !== undefined && owner.alive) {
      if (
        tryConsumeIcd(
          owner,
          'vampiric-spark',
          RUNE_TUNING.vampiricSpark.icdSec,
          world.now,
        )
      ) {
        const heal = roundGameValue(
          actualDamage * RUNE_TUNING.vampiricSpark.healFraction,
        );
        owner.hp = Math.min(
          owner.maxHp,
          roundGameValue(owner.hp + heal),
        );
        if (owner.hp >= owner.maxHp - EPSILON) {
          owner.hp = owner.maxHp;
        }
      }
    }
  }
  for (const runeId of RUNE_IDS) {
    RUNE_DEFINITIONS[runeId]?.onProjectileHit?.(context);
  }
}
