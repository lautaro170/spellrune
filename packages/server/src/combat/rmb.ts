import {
  COMBAT,
  circleIntersectsConvex,
  convexPolygonsIntersect,
  findNearestOpenFloor,
  fromAngle,
  isInsidePlayable,
  isOpenFloor,
  length,
  makeObbVertices,
  normalize,
  polygonBounds,
  subtract,
  type RmbSpellId,
  type Vec2,
} from '@spellrune/shared';
import type { PlayerSim, RunicWallSim } from '../sim/entities.js';
import type { World } from '../sim/World.js';

const EPSILON = 1e-9;

export interface RunicWallPlan {
  readonly spellId: 'runic-wall';
  readonly playerId: number;
  readonly center: Vec2;
  readonly rotation: number;
}

export interface RecallPlacePlan {
  readonly spellId: 'recall-sigil';
  readonly playerId: number;
  readonly mode: 'place';
}

export interface RecallTeleportPlan {
  readonly spellId: 'recall-sigil';
  readonly playerId: number;
  readonly mode: 'recall';
  readonly landing: Vec2;
}

export interface AstralHookPlan {
  readonly spellId: 'astral-hook';
  readonly playerId: number;
  readonly direction: Vec2;
}

export interface CounterPlan {
  readonly spellId: 'counter';
  readonly playerId: number;
}

export type RmbCastPlan =
  | RunicWallPlan
  | RecallPlacePlan
  | RecallTeleportPlan
  | AstralHookPlan
  | CounterPlan;

export interface RmbFailure {
  readonly failure: string;
}

export function isRmbFailure(
  value: RmbCastPlan | RmbFailure,
): value is RmbFailure {
  return 'failure' in value;
}

interface RmbHandler {
  readonly id: RmbSpellId;
  readonly cooldownSec: number;
  resolve(world: World, player: PlayerSim, target: Vec2): RmbCastPlan | RmbFailure;
}

function cancelProtection(world: World, player: PlayerSim): void {
  if (world.now < player.protectedUntil) {
    player.protectedUntil = world.now;
  }
}

function scaledCooldown(player: PlayerSim, baseSeconds: number): number {
  return baseSeconds * player.stats.rmbCooldownMultiplier;
}

function readyAt(world: World, player: PlayerSim): boolean {
  return world.now + EPSILON >= player.rmbReadyAt;
}

function startRmbCooldown(
  world: World,
  player: PlayerSim,
  baseSeconds: number,
): void {
  const cooldownSec = scaledCooldown(player, baseSeconds);
  player.rmbCooldownSec = cooldownSec;
  player.rmbReadyAt = world.now + cooldownSec;
}

function wallPolygon(center: Vec2, rotation: number): Vec2[] {
  return makeObbVertices(
    center,
    COMBAT.runicWallLength / 2,
    COMBAT.runicWallThickness / 2,
    rotation,
  );
}

const runicWallHandler: RmbHandler = {
  id: 'runic-wall',
  cooldownSec: COMBAT.runicWallCooldownSec,
  resolve(world, player, target) {
    if (!readyAt(world, player)) {
      return { failure: 'cooldown' };
    }
    const offset = subtract(target, { x: player.x, y: player.y });
    const distance = length(offset);
    const direction =
      distance > EPSILON ? normalize(offset) : fromAngle(player.aimAngle);
    const clampedDistance = Math.min(distance, COMBAT.runicWallCastRange);
    const center = {
      x: player.x + direction.x * clampedDistance,
      y: player.y + direction.y * clampedDistance,
    };
    const rotation =
      Math.atan2(direction.y, direction.x) + Math.PI / 2;
    const polygon = wallPolygon(center, rotation);

    for (const vertex of polygon) {
      if (!isInsidePlayable(world.mapData, vertex, 0.5)) {
        return { failure: 'placement-outside-arena' };
      }
    }
    for (const collider of world.mapData.colliders) {
      if (convexPolygonsIntersect(polygon, collider.vertices)) {
        return { failure: 'placement-blocked-by-wall' };
      }
    }
    for (const wall of world.runicWalls.values()) {
      if (convexPolygonsIntersect(polygon, wall.collider.vertices)) {
        return { failure: 'placement-overlaps-runic-wall' };
      }
    }
    for (const other of world.players.values()) {
      if (
        other.alive &&
        circleIntersectsConvex(
          { x: other.x, y: other.y },
          other.stats.radius,
          polygon,
        )
      ) {
        return { failure: 'placement-overlaps-player' };
      }
    }

    return {
      spellId: 'runic-wall',
      playerId: player.id,
      center,
      rotation,
    };
  },
};

const recallHandler: RmbHandler = {
  id: 'recall-sigil',
  cooldownSec: COMBAT.recallSigilCooldownSec,
  resolve(world, player) {
    if (player.recallAnchor !== null) {
      const anchor = player.recallAnchor;
      if (world.now + EPSILON >= anchor.expiresAt) {
        player.recallAnchor = null;
        return { failure: 'anchor-expired' };
      }
      const landing = findNearestOpenFloor(
        world.mapData,
        { x: anchor.x, y: anchor.y },
        player.stats.radius,
        world.dynamicColliders(),
        {
          maxDistance: COMBAT.recallRelocationSearchRadius,
          step: 8,
        },
      );
      if (landing === null) {
        return { failure: 'no-valid-landing' };
      }
      return {
        spellId: 'recall-sigil',
        playerId: player.id,
        mode: 'recall',
        landing,
      };
    }

    if (!readyAt(world, player)) {
      return { failure: 'cooldown' };
    }
    if (
      !isOpenFloor(
        world.mapData,
        { x: player.x, y: player.y },
        player.stats.radius,
        world.dynamicColliders(),
      )
    ) {
      return { failure: 'anchor-not-open-floor' };
    }
    return { spellId: 'recall-sigil', playerId: player.id, mode: 'place' };
  },
};

const astralHookHandler: RmbHandler = {
  id: 'astral-hook',
  cooldownSec: COMBAT.astralHookCooldownSec,
  resolve(world, player, target) {
    if (!readyAt(world, player)) {
      return { failure: 'cooldown' };
    }
    const offset = subtract(target, { x: player.x, y: player.y });
    const direction =
      length(offset) > EPSILON ? normalize(offset) : fromAngle(player.aimAngle);
    return {
      spellId: 'astral-hook',
      playerId: player.id,
      direction,
    };
  },
};

const counterHandler: RmbHandler = {
  id: 'counter',
  cooldownSec: COMBAT.counterCooldownSec,
  resolve(world, player) {
    if (!readyAt(world, player)) {
      return { failure: 'cooldown' };
    }
    return { spellId: 'counter', playerId: player.id };
  },
};

const HANDLERS: Readonly<Record<RmbSpellId, RmbHandler>> = {
  'runic-wall': runicWallHandler,
  'recall-sigil': recallHandler,
  'astral-hook': astralHookHandler,
  counter: counterHandler,
};

export function resolveRmbCast(
  world: World,
  player: PlayerSim,
  target: Vec2,
): RmbCastPlan | RmbFailure {
  if (!player.alive) {
    return { failure: 'dead' };
  }
  return HANDLERS[player.rmbSpellId].resolve(world, player, target);
}

export function executeRmbCast(world: World, plan: RmbCastPlan): boolean {
  const player = world.players.get(plan.playerId);
  if (player === undefined || !player.alive) {
    return false;
  }

  switch (plan.spellId) {
    case 'runic-wall': {
      const id = world.allocateWallId();
      const polygon = wallPolygon(plan.center, plan.rotation);
      const wall: RunicWallSim = {
        id,
        ownerId: player.id,
        center: plan.center,
        rotation: plan.rotation,
        thickness: COMBAT.runicWallThickness,
        expiresAt: world.now + COMBAT.runicWallDurationSec,
        collider: {
          id: `runic-wall-${id}`,
          kind: 'runic-wall',
          vertices: polygon,
          bounds: polygonBounds(polygon),
        },
      };
      world.runicWalls.set(id, wall);
      startRmbCooldown(world, player, COMBAT.runicWallCooldownSec);
      cancelProtection(world, player);
      return true;
    }
    case 'recall-sigil': {
      if (plan.mode === 'place') {
        player.recallAnchor = {
          x: player.x,
          y: player.y,
          expiresAt: world.now + COMBAT.recallAnchorDurationSec,
        };
        startRmbCooldown(world, player, COMBAT.recallSigilCooldownSec);
      } else {
        player.x = plan.landing.x;
        player.y = plan.landing.y;
        player.recallAnchor = null;
        startRmbCooldown(world, player, COMBAT.recallSigilCooldownSec);
        player.pullSourceId = null;
        player.pullTimeLeft = 0;
        player.grappleTarget = null;
        player.knockbackX = 0;
        player.knockbackY = 0;
        player.knockbackTimeLeft = 0;
        player.dashRemaining = 0;
        player.dashDirX = 0;
        player.dashDirY = 0;
        player.dashSpeed = 0;
      }
      cancelProtection(world, player);
      return true;
    }
    case 'astral-hook': {
      const id = world.allocateHookId();
      world.hooks.set(id, {
        id,
        ownerId: player.id,
        ownerTeamId: player.teamId,
        x: player.x,
        y: player.y,
        vx: plan.direction.x * COMBAT.astralHookSpeed,
        vy: plan.direction.y * COMBAT.astralHookSpeed,
        radius: COMBAT.astralHookRadius,
        distanceTraveled: 0,
        alive: true,
      });
      startRmbCooldown(world, player, COMBAT.astralHookCooldownSec);
      cancelProtection(world, player);
      return true;
    }
    case 'counter': {
      startRmbCooldown(world, player, COMBAT.counterCooldownSec);
      player.counterUntil = world.now + COMBAT.counterWindowSec;
      cancelProtection(world, player);
      return true;
    }
  }
}
