import {
  RUNE_TUNING,
  SIM_DT_SEC,
  add,
  dot,
  normalize,
  offsetConvexOutward,
  scale,
  segmentCircleFirstHit,
  segmentConvexFirstHit,
  segmentExitConvex,
  subtract,
  type Vec2,
} from '@spellrune/shared';
import {
  runProjectileHitHooks,
  runProjectileTickHooks,
} from '../runes/registry.js';
import type { ProjectileSim } from '../sim/entities.js';
import { roundGameValue } from '../sim/stats.js';
import { isSameTeam } from '../sim/teams.js';
import type { World } from '../sim/World.js';
import { explode } from './cast.js';

const TIME_EPSILON = 1e-9;
const POSITION_NUDGE = 1e-3;
const PRIORITY_PROJECTILE_WALL = 1;
const PRIORITY_PROJECTILE_PROJECTILE = 2;
const PRIORITY_PROJECTILE_ENTITY = 3;
const PRIORITY_TICK_END = 99;

type ProjectileEventKind =
  | 'wall'
  | 'boundary'
  | 'max-range'
  | 'return-origin'
  | 'projectile'
  | 'entity'
  | 'tick-end';

interface ProjectileEvent {
  readonly kind: ProjectileEventKind;
  readonly time: number;
  readonly priority: number;
  readonly eventId: string;
  readonly projectileId: number;
  readonly version: number;
  readonly point: Vec2;
  readonly distanceAtEvent: number;
  readonly normal?: Vec2;
  readonly targetId?: number;
  readonly targetKind?: 'player' | 'mob';
  readonly otherProjectileId?: number;
  readonly otherVersion?: number;
}

class EventHeap {
  private readonly items: ProjectileEvent[] = [];

  get size(): number {
    return this.items.length;
  }

  push(event: ProjectileEvent): void {
    this.items.push(event);
    let index = this.items.length - 1;
    while (index > 0) {
      const parent = (index - 1) >> 1;
      const parentItem = this.items[parent];
      const item = this.items[index];
      if (parentItem === undefined || item === undefined || !eventLess(item, parentItem)) {
        break;
      }
      this.items[index] = parentItem;
      this.items[parent] = item;
      index = parent;
    }
  }

  pop(): ProjectileEvent | undefined {
    const first = this.items[0];
    const last = this.items.pop();
    if (first === undefined || last === undefined) {
      return first;
    }
    if (this.items.length > 0) {
      this.items[0] = last;
      let index = 0;
      for (;;) {
        const left = index * 2 + 1;
        const right = left + 1;
        let smallest = index;
        const smallestItem = this.items[smallest];
        const leftItem = this.items[left];
        const rightItem = this.items[right];
        if (
          leftItem !== undefined &&
          smallestItem !== undefined &&
          eventLess(leftItem, smallestItem)
        ) {
          smallest = left;
        }
        const currentSmallest = this.items[smallest];
        if (
          rightItem !== undefined &&
          currentSmallest !== undefined &&
          eventLess(rightItem, currentSmallest)
        ) {
          smallest = right;
        }
        if (smallest === index) {
          break;
        }
        const swap = this.items[index];
        const target = this.items[smallest];
        if (swap === undefined || target === undefined) {
          break;
        }
        this.items[index] = target;
        this.items[smallest] = swap;
        index = smallest;
      }
    }
    return first;
  }
}

function eventLess(a: ProjectileEvent, b: ProjectileEvent): boolean {
  if (a.time !== b.time) return a.time < b.time;
  if (a.priority !== b.priority) return a.priority < b.priority;
  if (a.eventId !== b.eventId) return a.eventId < b.eventId;
  return a.projectileId < b.projectileId;
}

/**
 * Advances all projectiles for one tick using a single collision event queue
 * ordered by (timeOfImpact, priority, event ID, projectile ID).
 */
export function stepProjectiles(world: World): void {
  const queue = new EventHeap();
  const ordered = [...world.projectiles.values()].sort((a, b) => a.id - b.id);

  for (const projectile of ordered) {
    if (projectile.alive) {
      runProjectileTickHooks(world, projectile);
      if (projectile.alive) {
        scheduleSegment(world, projectile, 0, SIM_DT_SEC, queue);
      }
    }
  }
  scheduleSpellEaterPairs(ordered, queue);

  while (queue.size > 0) {
    const event = queue.pop();
    if (event === undefined) {
      break;
    }
    const projectile = world.projectiles.get(event.projectileId);
    if (
      projectile === undefined ||
      !projectile.alive ||
      projectile.version !== event.version
    ) {
      continue;
    }

    switch (event.kind) {
      case 'tick-end': {
        moveProjectileTo(projectile, event.point, event.distanceAtEvent);
        projectile.version += 1;
        break;
      }
      case 'max-range': {
        if (projectile.snapshot.boomerang && !projectile.returning) {
          turnAround(world, projectile, event, queue);
          break;
        }
        moveProjectileTo(projectile, event.point, projectile.snapshot.maxRange);
        if (projectile.snapshot.detonatesAtMaxRange) {
          detonateProjectile(world, projectile, event.point);
        }
        terminateProjectile(projectile);
        break;
      }
      case 'return-origin': {
        moveProjectileTo(projectile, event.point, event.distanceAtEvent);
        expireProjectile(world, projectile, event.point);
        break;
      }
      case 'wall':
      case 'boundary': {
        const normal = event.normal ?? { x: 0, y: 0 };
        moveProjectileTo(projectile, event.point, event.distanceAtEvent);
        if (projectile.bouncesLeft > 0 && !projectile.returning) {
          reflectProjectile(projectile, normal);
          if (event.time < SIM_DT_SEC - TIME_EPSILON) {
            scheduleSegment(
              world,
              projectile,
              event.time,
              SIM_DT_SEC - event.time,
              queue,
            );
          } else {
            projectile.version += 1;
          }
        } else {
          expireProjectile(world, projectile, event.point);
        }
        break;
      }
      case 'projectile': {
        if (
          event.otherProjectileId === undefined ||
          event.otherVersion === undefined
        ) {
          break;
        }
        const other = world.projectiles.get(event.otherProjectileId);
        if (
          other === undefined ||
          !other.alive ||
          other.version !== event.otherVersion
        ) {
          break;
        }
        const eaterA = projectile.snapshot.spellEater;
        const eaterB = other.snapshot.spellEater;
        if (eaterA && eaterB) {
          terminateProjectile(projectile);
          terminateProjectile(other);
        } else if (eaterA) {
          terminateProjectile(other);
        } else if (eaterB) {
          terminateProjectile(projectile);
        }
        break;
      }
      case 'entity': {
        if (event.targetId === undefined) {
          break;
        }
        if (event.targetKind === 'mob') {
          const mob = world.mobs.get(event.targetId);
          if (mob === undefined || !mob.alive) {
            break;
          }
          moveProjectileTo(projectile, event.point, event.distanceAtEvent);
          terminateProjectile(projectile);
          applyProjectileHitToMob(world, projectile, mob.id, event.point);
          break;
        }
        const target = world.players.get(event.targetId);
        if (
          target === undefined ||
          !target.alive ||
          world.isImmune(target) ||
          isSameTeam(projectile.snapshot.ownerTeamId, target.teamId)
        ) {
          // Stale entity event: the projectile still has its other candidates.
          break;
        }
        moveProjectileTo(projectile, event.point, event.distanceAtEvent);
        terminateProjectile(projectile);
        applyProjectileHit(world, projectile, target.id, event.point);
        break;
      }
    }
  }

  for (const [id, projectile] of world.projectiles) {
    if (!projectile.alive) {
      world.projectiles.delete(id);
    }
  }
}

function scheduleSpellEaterPairs(
  projectiles: readonly ProjectileSim[],
  queue: EventHeap,
): void {
  for (let i = 0; i < projectiles.length; i += 1) {
    const a = projectiles[i];
    if (a === undefined || !a.alive) continue;
    for (let j = i + 1; j < projectiles.length; j += 1) {
      const b = projectiles[j];
      if (b === undefined || !b.alive) continue;
      if (
        a.ownerId === b.ownerId ||
        isSameTeam(a.snapshot.ownerTeamId, b.snapshot.ownerTeamId)
      ) {
        continue;
      }
      if (!a.snapshot.spellEater && !b.snapshot.spellEater) continue;

      const relativeVelocity = {
        x: a.vx - b.vx,
        y: a.vy - b.vy,
      };
      const from: Vec2 = { x: a.x, y: a.y };
      const to = add(from, scale(relativeVelocity, SIM_DT_SEC));
      const hit = segmentCircleFirstHit(
        from,
        to,
        { x: b.x, y: b.y },
        a.radius + b.radius,
      );
      if (hit === null) continue;
      const time = hit.t * SIM_DT_SEC;
      queue.push({
        kind: 'projectile',
        time,
        priority: PRIORITY_PROJECTILE_PROJECTILE,
        eventId: `projectile:${a.id}:${b.id}`,
        projectileId: a.id,
        version: a.version,
        otherProjectileId: b.id,
        otherVersion: b.version,
        point: hit.point,
        distanceAtEvent: a.distanceTraveled,
      });
    }
  }
}

function applyProjectileHit(
  world: World,
  projectile: ProjectileSim,
  targetId: number,
  point: Vec2,
): void {
  const target = world.players.get(targetId);
  if (target === undefined) {
    return;
  }
  const direction =
    Math.hypot(projectile.vx, projectile.vy) > TIME_EPSILON
      ? normalize({ x: projectile.vx, y: projectile.vy })
      : { x: 0, y: 0 };
  const actualDamage = world.applyDamage(
    targetId,
    projectile.damage,
    projectile.ownerId,
    'direct',
  );
  runProjectileHitHooks({
    world,
    projectile,
    targetId,
    actualDamage,
    point,
  });

  if (projectile.snapshot.knockback > 0 && target.alive) {
    world.applyKnockback(
      targetId,
      direction.x * projectile.snapshot.knockback,
      direction.y * projectile.snapshot.knockback,
    );
  }

  detonateProjectile(world, projectile, point);
}

function applyProjectileHitToMob(
  world: World,
  projectile: ProjectileSim,
  mobId: number,
  point: Vec2,
): void {
  world.applyDamageToMob(mobId, projectile.damage, projectile.ownerId, 'direct');
  detonateProjectile(world, projectile, point);
}

function expireProjectile(
  world: World,
  projectile: ProjectileSim,
  point: Vec2,
): void {
  detonateProjectile(world, projectile, point);
  terminateProjectile(projectile);
}

/**
 * Single resolution point for a detonating projectile (direct hit, wall/boundary
 * expiry, max-range expiry, Boomerang return origin/hit/wall): applies the
 * shared Explosion, then records the Cinder Bomb blast visual + lingering
 * Hazard field for Cinder only. Non-projectile termination (Spell Eater) never
 * reaches this helper.
 */
function detonateProjectile(
  world: World,
  projectile: ProjectileSim,
  point: Vec2,
): void {
  const radius = projectile.snapshot.expiryAoeRadius;
  const damage = projectile.snapshot.expiryAoeDamage;
  if (radius <= 0 || damage <= 0) {
    return;
  }
  explode(
    world,
    projectile.ownerId,
    point,
    radius,
    damage,
    0,
    projectile.snapshot.ownerTeamId,
  );
  if (projectile.snapshot.spellId === 'cinder-bomb') {
    world.spawnCinderDetonation(projectile.ownerId, point, projectile.snapshot);
  }
}

function reflectProjectile(projectile: ProjectileSim, normal: Vec2): void {
  const velocity: Vec2 = { x: projectile.vx, y: projectile.vy };
  const reflected: Vec2 = {
    x: velocity.x - 2 * dot(velocity, normal) * normal.x,
    y: velocity.y - 2 * dot(velocity, normal) * normal.y,
  };
  const reflectedDir = normalize(reflected);
  projectile.vx = reflected.x;
  projectile.vy = reflected.y;
  projectile.bouncesLeft -= 1;
  projectile.bouncesUsed += 1;
  projectile.damage = roundGameValue(
    projectile.snapshot.damage *
      (1 + RUNE_TUNING.ricochet.damageBonusPerBounce * projectile.bouncesUsed),
  );
  // Nudge off the contact surface so the next segment does not report t = 0
  // on the same wall.
  projectile.x += reflectedDir.x * POSITION_NUDGE;
  projectile.y += reflectedDir.y * POSITION_NUDGE;
}

function moveProjectileTo(
  projectile: ProjectileSim,
  point: Vec2,
  distanceAtEvent: number,
): void {
  projectile.x = point.x;
  projectile.y = point.y;
  projectile.distanceTraveled = distanceAtEvent;
}

function terminateProjectile(projectile: ProjectileSim): void {
  projectile.alive = false;
  projectile.version += 1;
}

function turnAround(
  world: World,
  projectile: ProjectileSim,
  event: ProjectileEvent,
  queue: EventHeap,
): void {
  moveProjectileTo(projectile, event.point, projectile.snapshot.maxRange);
  const origin = projectile.snapshot.spatialOrigin;
  const offset = subtract(origin, event.point);
  const distance = Math.hypot(offset.x, offset.y);
  if (distance <= TIME_EPSILON) {
    expireProjectile(world, projectile, event.point);
    return;
  }
  const direction = normalize(offset);
  const returnSpeed =
    projectile.snapshot.speed * RUNE_TUNING.boomerangArc.returnSpeedMultiplier;
  projectile.vx = direction.x * returnSpeed;
  projectile.vy = direction.y * returnSpeed;
  projectile.returning = true;

  const remainingTime = SIM_DT_SEC - event.time;
  if (remainingTime > TIME_EPSILON) {
    scheduleSegment(world, projectile, event.time, remainingTime, queue);
  } else {
    projectile.version += 1;
  }
}

function scheduleSegment(
  world: World,
  projectile: ProjectileSim,
  startTime: number,
  remainingTime: number,
  queue: EventHeap,
): void {
  projectile.version += 1;
  const version = projectile.version;
  if (!projectile.alive || remainingTime <= TIME_EPSILON) {
    return;
  }

  const speed = Math.hypot(projectile.vx, projectile.vy);
  if (speed <= TIME_EPSILON) {
    return;
  }

  const direction: Vec2 = {
    x: projectile.vx / speed,
    y: projectile.vy / speed,
  };
  const startDistance = projectile.distanceTraveled;
  const returning = projectile.returning;
  const remainingRange = returning
    ? Infinity
    : Math.max(0, projectile.snapshot.maxRange - startDistance);
  const distanceBudget = speed * remainingTime;
  const sweepDistance = Math.min(distanceBudget, remainingRange);
  const sweepTime = sweepDistance / speed;
  const from: Vec2 = { x: projectile.x, y: projectile.y };
  const to = add(from, scale(direction, sweepDistance));

  if (sweepDistance > TIME_EPSILON) {
    for (const collider of world.mapData.colliders) {
      const inflated = offsetConvexOutward(collider.vertices, projectile.radius);
      const hit = segmentConvexFirstHit(from, to, inflated);
      if (hit !== null) {
        queue.push({
          kind: 'wall',
          time: startTime + hit.t * sweepTime,
          priority: PRIORITY_PROJECTILE_WALL,
          eventId: `wall:${collider.id}`,
          projectileId: projectile.id,
          version,
          point: hit.point,
          distanceAtEvent: startDistance + hit.t * sweepDistance,
          normal: hit.normal,
        });
      }
    }

    const orderedWalls = [...world.runicWalls.values()].sort(
      (a, b) => a.id - b.id,
    );
    for (const wall of orderedWalls) {
      const inflated = offsetConvexOutward(
        wall.collider.vertices,
        projectile.radius,
      );
      const hit = segmentConvexFirstHit(from, to, inflated);
      if (hit !== null) {
        queue.push({
          kind: 'wall',
          time: startTime + hit.t * sweepTime,
          priority: PRIORITY_PROJECTILE_WALL,
          eventId: `wall:${wall.collider.id}`,
          projectileId: projectile.id,
          version,
          point: hit.point,
          distanceAtEvent: startDistance + hit.t * sweepDistance,
          normal: hit.normal,
        });
      }
    }

    const boundaryHit = segmentExitConvex(
      from,
      to,
      world.mapData.bounds,
      projectile.radius,
    );
    if (boundaryHit !== null) {
      queue.push({
        kind: 'boundary',
        time: startTime + boundaryHit.t * sweepTime,
        priority: PRIORITY_PROJECTILE_WALL,
        eventId: 'boundary',
        projectileId: projectile.id,
        version,
        point: boundaryHit.point,
        distanceAtEvent: startDistance + boundaryHit.t * sweepDistance,
        normal: boundaryHit.normal,
      });
    }

    const orderedPlayers = [...world.players.values()].sort(
      (a, b) => a.id - b.id,
    );
    for (const target of orderedPlayers) {
      if (
        target.id === projectile.ownerId ||
        !target.alive ||
        world.isImmune(target) ||
        isSameTeam(projectile.snapshot.ownerTeamId, target.teamId)
      ) {
        continue;
      }
      const hit = segmentCircleFirstHit(
        from,
        to,
        { x: target.x, y: target.y },
        target.stats.radius + projectile.radius,
      );
      if (hit !== null) {
        queue.push({
          kind: 'entity',
          time: startTime + hit.t * sweepTime,
          priority: PRIORITY_PROJECTILE_ENTITY,
          eventId: `entity:player:${target.id}`,
          projectileId: projectile.id,
          version,
          point: hit.point,
          distanceAtEvent: startDistance + hit.t * sweepDistance,
          targetId: target.id,
          targetKind: 'player',
        });
      }
    }

    const orderedMobs = [...world.mobs.values()]
      .filter((mob) => mob.alive)
      .sort((a, b) => a.id - b.id);
    for (const mob of orderedMobs) {
      const hit = segmentCircleFirstHit(
        from,
        to,
        { x: mob.x, y: mob.y },
        mob.radius + projectile.radius,
      );
      if (hit !== null) {
        queue.push({
          kind: 'entity',
          time: startTime + hit.t * sweepTime,
          priority: PRIORITY_PROJECTILE_ENTITY,
          eventId: `entity:mob:${mob.id}`,
          projectileId: projectile.id,
          version,
          point: hit.point,
          distanceAtEvent: startDistance + hit.t * sweepDistance,
          targetId: mob.id,
          targetKind: 'mob',
        });
      }
    }
  }

  if (returning) {
    const origin = projectile.snapshot.spatialOrigin;
    const offset = subtract(origin, from);
    const along = dot(offset, direction);
    if (along <= TIME_EPSILON) {
      queue.push({
        kind: 'return-origin',
        time: startTime,
        priority: PRIORITY_PROJECTILE_WALL,
        eventId: 'return-origin',
        projectileId: projectile.id,
        version,
        point: origin,
        distanceAtEvent: startDistance,
      });
    } else if (along <= sweepDistance + TIME_EPSILON) {
      queue.push({
        kind: 'return-origin',
        time: startTime + along / speed,
        priority: PRIORITY_PROJECTILE_WALL,
        eventId: 'return-origin',
        projectileId: projectile.id,
        version,
        point: origin,
        distanceAtEvent: startDistance + along,
      });
    }
  }

  if (!returning && remainingRange <= distanceBudget + TIME_EPSILON) {
    const rangeTime = remainingRange / speed;
    queue.push({
      kind: 'max-range',
      time: startTime + rangeTime,
      priority: PRIORITY_PROJECTILE_WALL,
      eventId: 'max-range',
      projectileId: projectile.id,
      version,
      point: add(from, scale(direction, remainingRange)),
      distanceAtEvent: projectile.snapshot.maxRange,
    });
  } else {
    queue.push({
      kind: 'tick-end',
      time: startTime + remainingTime,
      priority: PRIORITY_TICK_END,
      eventId: 'tick-end',
      projectileId: projectile.id,
      version,
      point: to,
      distanceAtEvent: startDistance + sweepDistance,
    });
  }
}
