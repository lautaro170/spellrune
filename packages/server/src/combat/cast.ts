import {
  LMB_SPELLS,
  RUNE_TUNING,
  add,
  fan,
  findNearestOpenFloor,
  isOpenFloor,
  length,
  normalize,
  ring,
  scale,
  subtract,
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
    ownerTeamId: player.teamId,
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
export function tryCastLmb(
  world: World,
  player: PlayerSim,
  aimTarget?: Vec2,
): boolean {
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
  const cooldownSec = roundGameValue(
    config.cooldownSec * player.stats.lmbCooldownMultiplier,
  );
  player.lmbReadyAt = world.now + cooldownSec;
  player.lmbCooldownSec = cooldownSec;

  if (world.now < player.protectedUntil) {
    player.protectedUntil = world.now;
  }

  const blueprint = createBaseBlueprint(player);
  if (player.catalystEmpowered) {
    blueprint.damageMultiplier *= player.empowerDamageMultiplier;
    blueprint.sizeMultiplier *= player.empowerSizeMultiplier;
  }
  const overchargeActive =
    player.runes.includes('overcharge') &&
    world.now - player.lastLmbCastAt + CAST_EPSILON >=
      RUNE_TUNING.overcharge.idleSec;
  if (overchargeActive) {
    blueprint.damageMultiplier *= RUNE_TUNING.overcharge.damageMultiplier;
    blueprint.sizeMultiplier *= RUNE_TUNING.overcharge.sizeMultiplier;
  }
  applyRuneBuildHooks(player, blueprint);

  const casterPosition: Vec2 = { x: player.x, y: player.y };
  let spatialOrigin: Vec2 = casterPosition;
  let baseAngle = player.aimAngle;

  if (blueprint.mirrorWorld && aimTarget !== undefined) {
    const offset = subtract(aimTarget, casterPosition);
    const cursorDistance = length(offset);
    if (cursorDistance > RUNE_TUNING.mirrorWorld.cursorEpsilonUnits) {
      const direction = normalize(offset);
      const maxRange = roundGameValue(
        config.maxRange * blueprint.rangeMultiplier,
      );
      const clampedDistance = Math.min(cursorDistance, maxRange);
      const desired = add(casterPosition, scale(direction, clampedDistance));
      const radius = roundGameValue(config.radius * blueprint.sizeMultiplier);
      const dynamic = world.dynamicColliders();
      let spawn: Vec2;
      if (isOpenFloor(world.mapData, desired, radius, dynamic)) {
        spawn = desired;
      } else {
        spawn =
          findNearestOpenFloor(world.mapData, desired, radius, dynamic, {
            maxDistance: RUNE_TUNING.mirrorWorld.openFloorSearchRadius,
            step: 8,
          }) ?? casterPosition;
      }
      spatialOrigin = spawn;
      const towardCaster = subtract(casterPosition, spawn);
      if (length(towardCaster) > CAST_EPSILON) {
        baseAngle = Math.atan2(towardCaster.y, towardCaster.x);
      }
    }
  }

  const snapshot = snapshotFromBlueprint(
    player,
    blueprint,
    casterPosition,
    spatialOrigin,
  );
  const directions =
    blueprint.formation === 'ring'
      ? ring(baseAngle, blueprint.count)
      : fan(baseAngle, blueprint.count, blueprint.spreadRadians);
  const spawns = directions.map(() => spatialOrigin);
  spawnProjectileSet(world, snapshot, spawns, directions);

  if (snapshot.spellId === 'star-dust') {
    world.spawnStompPulse(casterPosition, snapshot.maxRange);
  }

  const ghost = blueprint.ghost;
  if (ghost !== null) {
    const ghostSnapshot: CastSnapshot = {
      ...snapshot,
      damage: roundGameValue(snapshot.damage * ghost.damageMultiplier),
      expiryAoeDamage: roundGameValue(
        snapshot.expiryAoeDamage * ghost.damageMultiplier,
      ),
      isGhost: true,
    };
    world.scheduleGhostCast({
      executeAt: world.now + ghost.delaySec,
      ownerId: player.id,
      snapshot: ghostSnapshot,
      spawns: [...spawns],
      directions: [...directions],
    });
  }

  player.lastLmbCastAt = world.now;
  if (player.catalystEmpowered) {
    player.catalystEmpowered = false;
    player.empowerDamageMultiplier = 1;
    player.empowerSizeMultiplier = 1;
  }
  return true;
}

export { explode, type DamageKind } from './area.js';
