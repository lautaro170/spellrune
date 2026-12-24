import {
  COMBAT,
  SIM_DT_SEC,
  add,
  length,
  offsetConvexOutward,
  scale,
  segmentCircleFirstHit,
  segmentConvexFirstHit,
  segmentExitConvex,
  type Vec2,
} from '@spellrune/shared';
import type { HookSim } from '../sim/entities.js';
import { isSameTeam } from '../sim/teams.js';
import type { World } from '../sim/World.js';

const EPSILON = 1e-9;

interface HookEvent {
  readonly t: number;
  readonly priority: number;
  readonly kind: 'wall' | 'boundary' | 'entity';
  readonly point: Vec2;
  readonly normal?: Vec2;
  readonly targetId?: number;
}

export function stepHooks(world: World): void {
  const hooks = [...world.hooks.values()].sort((a, b) => a.id - b.id);
  for (const hook of hooks) {
    if (!hook.alive) continue;
    const owner = world.players.get(hook.ownerId);
    if (owner === undefined || !owner.alive) {
      hook.alive = false;
      continue;
    }
    stepHook(world, hook, owner.id);
  }

  for (const [id, hook] of world.hooks) {
    if (!hook.alive) {
      world.hooks.delete(id);
    }
  }
}

function stepHook(world: World, hook: HookSim, ownerId: number): void {
  const speed = Math.hypot(hook.vx, hook.vy);
  if (speed <= EPSILON) {
    hook.alive = false;
    return;
  }
  const remainingRange = COMBAT.astralHookRange - hook.distanceTraveled;
  if (remainingRange <= EPSILON) {
    hook.alive = false;
    return;
  }

  const moveDistance = Math.min(speed * SIM_DT_SEC, remainingRange);
  const direction: Vec2 = { x: hook.vx / speed, y: hook.vy / speed };
  const from: Vec2 = { x: hook.x, y: hook.y };
  const to = add(from, scale(direction, moveDistance));

  // Hostile Spell Eater projectiles destroy an Astral Hook in flight.
  const enemyProjectiles = [...world.projectiles.values()].sort(
    (a, b) => a.id - b.id,
  );
  for (const projectile of enemyProjectiles) {
    if (
      !projectile.alive ||
      projectile.ownerId === ownerId ||
      isSameTeam(hook.ownerTeamId, projectile.snapshot.ownerTeamId) ||
      !projectile.snapshot.spellEater
    ) {
      continue;
    }
    const interception = segmentCircleFirstHit(
      from,
      to,
      { x: projectile.x, y: projectile.y },
      projectile.radius + hook.radius,
    );
    if (interception !== null) {
      hook.alive = false;
      return;
    }
  }

  let earliest: HookEvent | null = null;
  const consider = (event: HookEvent): void => {
    if (
      earliest === null ||
      event.t < earliest.t - EPSILON ||
      (Math.abs(event.t - earliest.t) <= EPSILON &&
        event.priority < earliest.priority)
    ) {
      earliest = event;
    }
  };

  for (const collider of world.mapData.colliders) {
    const hit = segmentConvexFirstHit(
      from,
      to,
      offsetConvexOutward(collider.vertices, hook.radius),
    );
    if (hit !== null) {
      consider({
        t: hit.t,
        priority: 1,
        kind: 'wall',
        point: hit.point,
        normal: hit.normal,
      });
    }
  }
  for (const wall of world.runicWalls.values()) {
    const hit = segmentConvexFirstHit(
      from,
      to,
      offsetConvexOutward(wall.collider.vertices, hook.radius),
    );
    if (hit !== null) {
      consider({
        t: hit.t,
        priority: 1,
        kind: 'wall',
        point: hit.point,
        normal: hit.normal,
      });
    }
  }

  const boundaryHit = segmentExitConvex(
    from,
    to,
    world.mapData.bounds,
    hook.radius,
  );
  if (boundaryHit !== null) {
    consider({
      t: boundaryHit.t,
      priority: 1,
      kind: 'boundary',
      point: boundaryHit.point,
      // segmentExitConvex returns the outward normal of the playable bounds;
      // negate it to match HookEvent's inward/playable convention used by
      // static and Runic Wall hits (normal points into free space).
      normal: scale(boundaryHit.normal, -1),
    });
  }

  const orderedPlayers = [...world.players.values()].sort(
    (a, b) => a.id - b.id,
  );
  for (const target of orderedPlayers) {
    if (
      target.id === ownerId ||
      !target.alive ||
      world.isImmune(target) ||
      isSameTeam(hook.ownerTeamId, target.teamId)
    ) {
      continue;
    }
    const hit = segmentCircleFirstHit(
      from,
      to,
      { x: target.x, y: target.y },
      target.stats.radius + hook.radius,
    );
    if (hit !== null) {
      consider({
        t: hit.t,
        priority: 3,
        kind: 'entity',
        point: hit.point,
        targetId: target.id,
      });
    }
  }

  if (earliest === null) {
    hook.x = to.x;
    hook.y = to.y;
    hook.distanceTraveled += moveDistance;
    if (hook.distanceTraveled >= COMBAT.astralHookRange - EPSILON) {
      hook.alive = false;
    }
    return;
  }

  const event: HookEvent = earliest;
  hook.x = event.point.x;
  hook.y = event.point.y;
  hook.distanceTraveled += event.t * moveDistance;

  if (event.kind === 'wall' || event.kind === 'boundary') {
    grappleCaster(world, ownerId, event.point, event.normal ?? { x: 0, y: 0 });
    hook.alive = false;
    return;
  }

  if (event.kind === 'entity' && event.targetId !== undefined) {
    const target = world.players.get(event.targetId);
    if (target !== undefined && target.alive) {
      if (world.triggerCounterIfActive(target)) {
        hook.alive = false;
        return;
      }
      target.pullSourceId = ownerId;
      target.pullTimeLeft = COMBAT.astralHookPullMaxDurationSec;
      target.knockbackX = 0;
      target.knockbackY = 0;
      target.knockbackTimeLeft = 0;
    } else {
      // Target became invalid inside the same tick; keep flying.
      return;
    }
    hook.alive = false;
  }
}

function grappleCaster(
  world: World,
  ownerId: number,
  hitPoint: Vec2,
  normal: Vec2,
): void {
  const caster = world.players.get(ownerId);
  if (caster === undefined || !caster.alive) {
    return;
  }
  const offset = COMBAT.astralHookGrappleClearance - COMBAT.astralHookRadius;
  const destination = add(hitPoint, scale(normal, offset));
  const delta = {
    x: destination.x - caster.x,
    y: destination.y - caster.y,
  };
  if (length(delta) <= EPSILON) {
    return;
  }
  world.startGrapple(ownerId, destination);
}
