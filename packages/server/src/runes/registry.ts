import {
  RUNE_IDS,
  RUNE_TUNING,
  SIM_DT_SEC,
  type RuneId,
  type Vec2,
} from '@spellrune/shared';
import { explode } from '../combat/area.js';
import type { CastBlueprint } from '../combat/castBlueprint.js';
import type { PlayerSim, ProjectileSim } from '../sim/entities.js';
import { roundGameValue } from '../sim/stats.js';
import { isSameTeam } from '../sim/teams.js';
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

export interface RmbCastContext {
  readonly world: World;
  readonly player: PlayerSim;
}

export interface OverloadContext {
  readonly world: World;
  readonly player: PlayerSim;
}

export interface RuneDefinition {
  readonly onBuildCast?: (context: BuildCastContext) => void;
  readonly onProjectileTick?: (context: ProjectileTickContext) => void;
  readonly onProjectileHit?: (context: ProjectileHitContext) => void;
  readonly onProjectileWallBounce?: (context: ProjectileWallContext) => void;
  readonly onRmbCast?: (context: RmbCastContext) => void;
  readonly onOverload?: (context: OverloadContext) => void;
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

function normalizeAngle(angle: number): number {
  const tau = Math.PI * 2;
  let normalized = angle % tau;
  if (normalized > Math.PI) normalized -= tau;
  if (normalized < -Math.PI) normalized += tau;
  return normalized;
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
  'tri-fork': {
    onBuildCast: ({ blueprint }) => {
      blueprint.count += RUNE_TUNING.triFork.extraProjectiles;
      blueprint.damageMultiplier *= RUNE_TUNING.triFork.damageMultiplier;
      if (blueprint.formation === 'fan') {
        blueprint.spreadRadians = Math.max(
          blueprint.spreadRadians,
          RUNE_TUNING.triFork.minFanSpreadRadians,
        );
      }
    },
  },
  'ghost-shot': {
    onBuildCast: ({ blueprint }) => {
      blueprint.ghost = {
        delaySec: RUNE_TUNING.ghostShot.delaySec,
        damageMultiplier: RUNE_TUNING.ghostShot.damageMultiplier,
      };
    },
  },
  'volatile-overload': {
    onOverload: ({ world, player }) => {
      const center = { x: player.x, y: player.y };
      const { radius, damage } = RUNE_TUNING.volatileOverload;
      const projectiles = [...world.projectiles.values()].sort(
        (a, b) => a.id - b.id,
      );
      for (const projectile of projectiles) {
        if (
          !projectile.alive ||
          projectile.ownerId === player.id ||
          isSameTeam(player.teamId, projectile.snapshot.ownerTeamId)
        ) {
          continue;
        }
        const dx = projectile.x - center.x;
        const dy = projectile.y - center.y;
        const distance = Math.hypot(dx, dy);
        if (distance > radius + projectile.radius) {
          continue;
        }
        const speed = Math.hypot(projectile.vx, projectile.vy);
        if (speed <= EPSILON) continue;
        const direction =
          distance > EPSILON
            ? { x: dx / distance, y: dy / distance }
            : { x: 1, y: 0 };
        projectile.vx = direction.x * speed;
        projectile.vy = direction.y * speed;
      }
      explode(world, player.id, center, radius, damage, 0, player.teamId);
    },
  },
  'magnetic-pull': {
    onBuildCast: ({ blueprint }) => {
      blueprint.magneticPull = true;
    },
    onProjectileTick: ({ world, projectile }) => {
      if (!projectile.snapshot.magneticPull || projectile.returning) {
        return;
      }
      const speed = Math.hypot(projectile.vx, projectile.vy);
      if (speed <= EPSILON) {
        return;
      }
      let target: PlayerSim | null = null;
      let bestDistanceSq = Infinity;
      const ordered = [...world.players.values()].sort(
        (a, b) => a.id - b.id,
      );
      for (const candidate of ordered) {
        if (
          candidate.id === projectile.ownerId ||
          !candidate.alive ||
          world.isImmune(candidate) ||
          isSameTeam(projectile.snapshot.ownerTeamId, candidate.teamId)
        ) {
          continue;
        }
        const dx = candidate.x - projectile.x;
        const dy = candidate.y - projectile.y;
        const distanceSq = dx * dx + dy * dy;
        if (distanceSq < bestDistanceSq - EPSILON) {
          bestDistanceSq = distanceSq;
          target = candidate;
        }
      }
      if (target === null) {
        return;
      }
      const currentAngle = Math.atan2(projectile.vy, projectile.vx);
      const desiredAngle = Math.atan2(target.y - projectile.y, target.x - projectile.x);
      const difference = normalizeAngle(desiredAngle - currentAngle);
      const maxTurn =
        RUNE_TUNING.magneticPull.turnRateRadPerSec * SIM_DT_SEC;
      const turn = Math.max(-maxTurn, Math.min(maxTurn, difference));
      const nextAngle = currentAngle + turn;
      projectile.vx = Math.cos(nextAngle) * speed;
      projectile.vy = Math.sin(nextAngle) * speed;
    },
  },
  'sticky-fuse': {
    onBuildCast: ({ blueprint }) => {
      blueprint.stickyFuse = true;
    },
    onProjectileHit: ({ world, projectile, targetId, actualDamage }) => {
      if (!projectile.snapshot.stickyFuse || actualDamage <= 0) {
        return;
      }
      const owner = world.players.get(projectile.ownerId);
      if (owner === undefined) {
        return;
      }
      if (
        !tryConsumeIcd(
          owner,
          'sticky-fuse',
          RUNE_TUNING.stickyFuse.icdSec,
          world.now,
        )
      ) {
        return;
      }
      world.attachFuse(
        owner.id,
        targetId,
        RUNE_TUNING.stickyFuse.explosionRadius,
        RUNE_TUNING.stickyFuse.explosionDamage,
        RUNE_TUNING.stickyFuse.fuseDelaySec,
        projectile.snapshot.ownerTeamId,
      );
    },
  },
  'arcane-trail': {
    onBuildCast: ({ blueprint }) => {
      blueprint.arcaneTrail = true;
    },
    onProjectileTick: ({ world, projectile }) => {
      if (!projectile.snapshot.arcaneTrail) {
        return;
      }
      const speed = Math.hypot(projectile.vx, projectile.vy);
      if (speed <= EPSILON) {
        return;
      }
      const direction = { x: projectile.vx / speed, y: projectile.vy / speed };
      const spacing = RUNE_TUNING.arcaneTrail.dropSpacingUnits;
      let budget = speed * SIM_DT_SEC;
      let accumulated = projectile.trailDistance;
      while (accumulated + budget >= spacing) {
        const distanceToDrop = spacing - accumulated;
        world.spawnPuddle(
          projectile.ownerId,
          {
            x: projectile.x + direction.x * distanceToDrop,
            y: projectile.y + direction.y * distanceToDrop,
          },
          projectile.snapshot.ownerTeamId,
        );
        budget -= distanceToDrop;
        accumulated = 0;
      }
      projectile.trailDistance = accumulated + budget;
    },
  },
  'catalyst-surge': {
    onRmbCast: ({ player }) => {
      if (!player.alive) {
        return;
      }
      const restore = roundGameValue(
        player.maxStamina * RUNE_TUNING.catalystSurge.staminaRestoreFraction,
      );
      player.stamina = Math.min(
        player.maxStamina,
        roundGameValue(player.stamina + restore),
      );
      if (player.overloaded && player.stamina >= player.maxStamina - EPSILON) {
        player.stamina = player.maxStamina;
        player.overloaded = false;
      }
      if (!player.catalystEmpowered) {
        player.catalystEmpowered = true;
        player.empowerDamageMultiplier = roundGameValue(
          player.empowerDamageMultiplier *
            RUNE_TUNING.catalystSurge.damageMultiplier,
        );
        player.empowerSizeMultiplier = roundGameValue(
          player.empowerSizeMultiplier *
            RUNE_TUNING.catalystSurge.sizeMultiplier,
        );
      }
    },
  },
  'glass-archmage': {},
  'mirror-world': {
    onBuildCast: ({ blueprint }) => {
      blueprint.mirrorWorld = true;
    },
  },
  'spell-eater': {
    onBuildCast: ({ blueprint }) => {
      blueprint.spellEater = true;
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
    RUNE_DEFINITIONS[runeId]?.onProjectileTick?.({ world, projectile });
  }
}

function healFromVampiricSpark(
  world: World,
  ownerId: number,
  actualDamage: number,
): void {
  if (actualDamage <= 0) {
    return;
  }
  const owner = world.players.get(ownerId);
  if (owner === undefined || !owner.alive) {
    return;
  }
  const heal = roundGameValue(
    actualDamage * RUNE_TUNING.vampiricSpark.healFraction,
  );
  owner.hp = Math.min(owner.maxHp, roundGameValue(owner.hp + heal));
  if (owner.hp >= owner.maxHp - EPSILON) {
    owner.hp = owner.maxHp;
  }
}

export function runProjectileHitHooks(context: ProjectileHitContext): void {
  const { world, projectile, actualDamage } = context;
  if (projectile.snapshot.vampiricSpark) {
    healFromVampiricSpark(world, projectile.ownerId, actualDamage);
  }
  for (const runeId of RUNE_IDS) {
    RUNE_DEFINITIONS[runeId]?.onProjectileHit?.(context);
  }
}

/**
 * DamageTriggered hook (RULES §2.3): Explosion and Hazard actual damage to an
 * enemy player, and any actual damage to a mob, heals the owner when they
 * currently have Vampiric Spark equipped. Direct hits on enemy players use the
 * snapshot-scoped path in runProjectileHitHooks instead. No ICD.
 */
export function runDamageTriggeredHooks(
  world: World,
  ownerId: number,
  actualDamage: number,
): void {
  const owner = world.players.get(ownerId);
  if (owner === undefined || !owner.runes.includes('vampiric-spark')) {
    return;
  }
  healFromVampiricSpark(world, ownerId, actualDamage);
}

export function runRmbCastHooks(world: World, player: PlayerSim): void {
  for (const runeId of RUNE_IDS) {
    if (!player.runes.includes(runeId)) {
      continue;
    }
    RUNE_DEFINITIONS[runeId]?.onRmbCast?.({ world, player });
  }
}

export function runOverloadHooks(world: World, player: PlayerSim): void {
  for (const runeId of RUNE_IDS) {
    if (!player.runes.includes(runeId)) {
      continue;
    }
    RUNE_DEFINITIONS[runeId]?.onOverload?.({ world, player });
  }
}
