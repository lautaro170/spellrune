import {
  LMB_SPELLS,
  fan,
  normalize,
  ring,
  type Vec2,
} from '@spellrune/shared';
import { applyRuneBuildHooks } from '../runes/registry.js';
import type {
  CastSnapshot,
  PlayerSim,
  ProjectileSim,
} from '../sim/entities.js';
import { roundGameValue } from '../sim/stats.js';
import type { World } from '../sim/World.js';
import {
  createBaseBlueprint,
  type CastBlueprint,
} from './castBlueprint.js';

const CAST_EPSILON = 1e-9;

export function snapshotFromBlueprint(
  player: PlayerSim,
  blueprint: CastBlueprint,
  origin: Vec2,
  spatialOrigin: Vec2 = origin,
): CastSnapshot {
  const config = LMB_SPELLS[blueprint.spellId];
  return {
    spellId: blueprint.spellId,
    ownerId: player.id,
    damage: roundGameValue(config.damage * blueprint.damageMultiplier),
    speed: roundGameValue(config.speed * blueprint.speedMultiplier),
    radius: roundGameValue(config.radius * blueprint.sizeMultiplier),
    maxRange: roundGameValue(config.maxRange * blueprint.rangeMultiplier),
    knockback: roundGameValue(
      config.knockback * blueprint.knockbackMultiplier,
    ),
    expiryAoeRadius: config.expiryAoeRadius,
    expiryAoeDamage: roundGameValue(
      config.expiryAoeDamage * blueprint.damageMultiplier,
    ),
    detonatesAtMaxRange: config.detonatesAtMaxRange,
    castOrigin: origin,
    spatialOrigin,
    isGhost: false,
    spellEater: blueprint.spellEater,
    boomerang: blueprint.boomerang,
    ricochetMaxBounces: blueprint.ricochetBounces,
    vampiricSpark: blueprint.vampiricSpark,
    magneticPull: blueprint.magneticPull,
    stickyFuse: blueprint.stickyFuse,
    arcaneTrail: blueprint.arcaneTrail,
  };
}

export function spawnProjectileSet(
  world: World,
  snapshot: CastSnapshot,
  spawns: readonly Vec2[],
  directions: readonly Vec2[],
): ProjectileSim[] {
  const spawned: ProjectileSim[] = [];
  const count = Math.min(spawns.length, directions.length);
  for (let index = 0; index < count; index += 1) {
    const spawn = spawns[index];
    const direction = directions[index];
    if (spawn === undefined || direction === undefined) continue;
    const projectile: ProjectileSim = {
      id: world.allocateProjectileId(),
      ownerId: snapshot.ownerId,
      snapshot,
      x: spawn.x,
      y: spawn.y,
      vx: direction.x * snapshot.speed,
      vy: direction.y * snapshot.speed,
      damage: snapshot.damage,
      radius: snapshot.radius,
      distanceTraveled: 0,
      bouncesUsed: 0,
      bouncesLeft: snapshot.ricochetMaxBounces,
      returning: false,
      trailDistance: 0,
      alive: true,
      version: 0,
    };
    world.projectiles.set(projectile.id, projectile);
    spawned.push(projectile);
  }
  return spawned;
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

  const blueprint = createBaseBlueprint(player);
  applyRuneBuildHooks(player, blueprint);

  const origin: Vec2 = { x: player.x, y: player.y };
  const snapshot = snapshotFromBlueprint(player, blueprint, origin);
  const directions =
    blueprint.formation === 'ring'
      ? ring(player.aimAngle, blueprint.count)
      : fan(player.aimAngle, blueprint.count, blueprint.spreadRadians);

  spawnProjectileSet(
    world,
    snapshot,
    directions.map(() => origin),
    directions,
  );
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
