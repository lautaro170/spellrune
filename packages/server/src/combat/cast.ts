import {
  LMB_SPELLS,
  fan,
  normalize,
  ring,
  type Vec2,
} from '@spellrune/shared';
import type {
  CastSnapshot,
  PlayerSim,
  ProjectileSim,
} from '../sim/entities.js';
import { roundGameValue } from '../sim/stats.js';
import type { World } from '../sim/World.js';

const CAST_EPSILON = 1e-9;

export function buildBaseSnapshot(
  player: PlayerSim,
  origin: Vec2,
  spatialOrigin: Vec2 = origin,
): CastSnapshot {
  const config = LMB_SPELLS[player.lmbSpellId];
  return {
    spellId: config.id,
    ownerId: player.id,
    damage: roundGameValue(config.damage * player.stats.lmbDamageMultiplier),
    speed: config.speed,
    radius: roundGameValue(config.radius * player.stats.projectileSizeMultiplier),
    maxRange: config.maxRange,
    knockback: config.knockback,
    expiryAoeRadius: config.expiryAoeRadius,
    expiryAoeDamage: roundGameValue(
      config.expiryAoeDamage * player.stats.lmbDamageMultiplier,
    ),
    detonatesAtMaxRange: config.detonatesAtMaxRange,
    castOrigin: origin,
    spatialOrigin,
    isGhost: false,
    spellEater: false,
    boomerang: false,
    ricochetMaxBounces: 0,
  };
}

/**
 * Attempts an LMB cast for the player's selected primary spell. Returns false
 * without side effects when the player cannot cast. A cast that overspends
 * stamina still executes, then enters Overload for future actions.
 */
export function tryCastLmb(world: World, player: PlayerSim): boolean {
  if (
    !player.alive ||
    player.overloaded ||
    player.stamina <= CAST_EPSILON ||
    world.now + CAST_EPSILON < player.lmbReadyAt
  ) {
    return false;
  }

  const config = LMB_SPELLS[player.lmbSpellId];
  world.spendStamina(player, config.staminaCost);
  player.lmbReadyAt = world.now + config.cooldownSec;

  if (world.now < player.protectedUntil) {
    player.protectedUntil = world.now;
  }

  const origin: Vec2 = { x: player.x, y: player.y };
  const snapshot = buildBaseSnapshot(player, origin);
  const directions =
    config.formation === 'ring'
      ? ring(player.aimAngle, config.baseCount)
      : fan(player.aimAngle, config.baseCount, config.spreadRadians);

  for (const direction of directions) {
    const projectile: ProjectileSim = {
      id: world.allocateProjectileId(),
      ownerId: player.id,
      snapshot,
      x: origin.x,
      y: origin.y,
      vx: direction.x * snapshot.speed,
      vy: direction.y * snapshot.speed,
      damage: snapshot.damage,
      radius: snapshot.radius,
      distanceTraveled: 0,
      bouncesUsed: 0,
      bouncesLeft: snapshot.ricochetMaxBounces,
      alive: true,
      version: 0,
    };
    world.projectiles.set(projectile.id, projectile);
  }

  return true;
}

export type DamageKind = 'direct' | 'explosion' | 'hazard';

/**
 * Area damage from an explosion. The owner is immune. Protected targets and
 * dead entities are skipped. No line-of-sight check is applied. Targets with
 * an active Counter window are still offered to applyDamage so they can absorb
 * the event before damage is applied.
 */
export function explode(
  world: World,
  ownerId: number,
  center: Vec2,
  radius: number,
  damage: number,
  knockback = 0,
): void {
  if (radius <= 0 || damage <= 0) {
    return;
  }
  const ordered = [...world.players.values()].sort((a, b) => a.id - b.id);
  for (const target of ordered) {
    if (
      target.id === ownerId ||
      !target.alive ||
      world.isImmune(target)
    ) {
      continue;
    }
    const offsetX = target.x - center.x;
    const offsetY = target.y - center.y;
    const distance = Math.hypot(offsetX, offsetY);
    if (distance > radius + target.stats.radius + 1e-9) {
      continue;
    }
    world.applyDamage(target.id, damage, ownerId, 'explosion');
    if (knockback > 0 && target.alive) {
      const direction =
        distance > 1e-9
          ? normalize({ x: offsetX, y: offsetY })
          : { x: 0, y: 0 };
      world.applyKnockback(
        target.id,
        direction.x * knockback,
        direction.y * knockback,
      );
    }
  }
}
