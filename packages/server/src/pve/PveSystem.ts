import {
  PVE,
  SIM_DT_SEC,
  add,
  fan,
  moveCircle,
  offsetConvexOutward,
  ring,
  scale,
  segmentCircleFirstHit,
  segmentConvexFirstHit,
  segmentExitConvex,
  type Vec2,
} from '@spellrune/shared';
import type { MobProjectileSim, MobSim } from '../sim/entities.js';
import type { World } from '../sim/World.js';

const EPSILON = 1e-9;

export interface CampState {
  readonly id: string;
  respawnAt: number | null;
}

export interface WardenState {
  readonly sanctumIndex: number;
  respawnAt: number | null;
  firstKillDone: boolean;
}

export interface PveState {
  readonly camps: CampState[];
  readonly wardens: WardenState[];
  archonNextSpawnAt: number | null;
  archonWarned: boolean;
  archonAliveId: number | null;
}

function addMob(
  world: World,
  mob: Omit<MobSim, 'id'>,
): MobSim {
  const created: MobSim = { id: world.allocateMobId(), ...mob };
  world.mobs.set(created.id, created);
  return created;
}

function createWisp(world: World, campId: string, spawn: Vec2, spawnIndex: number): MobSim {
  const tuning = PVE.wisp;
  return addMob(world, {
    kind: 'wisp',
    x: spawn.x,
    y: spawn.y,
    homeX: spawn.x,
    homeY: spawn.y,
    hp: tuning.maxHp,
    maxHp: tuning.maxHp,
    radius: tuning.radius,
    moveSpeed: tuning.moveSpeed,
    aggroRadius: tuning.aggroRadius,
    leashRadius: tuning.leashRadius,
    alive: true,
    state: 'idle',
    targetId: null,
    nextAttackAt: world.now,
    attackIndex: 0,
    telegraphUntil: null,
    telegraphKind: null,
    telegraphDirX: 0,
    telegraphDirY: 0,
    campId,
    sanctumIndex: null,
    spawnIndex,
  });
}

function createWarden(world: World, sanctumIndex: number, home: Vec2): MobSim {
  const tuning = PVE.warden;
  return addMob(world, {
    kind: 'warden',
    x: home.x,
    y: home.y,
    homeX: home.x,
    homeY: home.y,
    hp: tuning.maxHp,
    maxHp: tuning.maxHp,
    radius: tuning.radius,
    moveSpeed: tuning.moveSpeed,
    aggroRadius: tuning.aggroRadius,
    leashRadius: tuning.leashRadius,
    alive: true,
    state: 'idle',
    targetId: null,
    nextAttackAt: world.now + tuning.firstAttackDelaySec,
    attackIndex: 0,
    telegraphUntil: null,
    telegraphKind: null,
    telegraphDirX: 0,
    telegraphDirY: 0,
    campId: null,
    sanctumIndex,
    spawnIndex: 0,
  });
}

function createArchon(world: World, home: Vec2): MobSim {
  const tuning = PVE.archon;
  return addMob(world, {
    kind: 'archon',
    x: home.x,
    y: home.y,
    homeX: home.x,
    homeY: home.y,
    hp: tuning.maxHp,
    maxHp: tuning.maxHp,
    radius: tuning.radius,
    moveSpeed: tuning.moveSpeed,
    aggroRadius: tuning.aggroRadius,
    leashRadius: tuning.leashRadius,
    alive: true,
    state: 'idle',
    targetId: null,
    nextAttackAt: world.now + tuning.firstAttackDelaySec,
    attackIndex: 0,
    telegraphUntil: null,
    telegraphKind: null,
    telegraphDirX: 0,
    telegraphDirY: 0,
    campId: null,
    sanctumIndex: null,
    spawnIndex: 0,
  });
}

export function createPveState(world: World): PveState {
  const camps: CampState[] = [];
  for (const camp of world.mapData.camps) {
    camps.push({ id: camp.id, respawnAt: null });
    camp.mobSpawns.forEach((spawn, index) => {
      createWisp(world, camp.id, spawn, index);
    });
  }

  const wardens: WardenState[] = [];
  world.mapData.sanctums.forEach((sanctum, index) => {
    wardens.push({ sanctumIndex: index, respawnAt: null, firstKillDone: false });
    createWarden(world, index, sanctum.center);
  });

  const hasPve =
    world.mapData.camps.length > 0 || world.mapData.sanctums.length > 0;
  return {
    camps,
    wardens,
    archonNextSpawnAt: hasPve ? PVE.archonFirstSpawnSec : null,
    archonWarned: false,
    archonAliveId: null,
  };
}

export function stepPve(world: World): void {
  stepMobProjectiles(world);
  processTimers(world);

  const orderedMobs = [...world.mobs.values()].sort((a, b) => a.id - b.id);
  for (const mob of orderedMobs) {
    if (mob.alive) {
      updateMob(world, mob);
    }
  }
}

export function handleMobDeath(
  world: World,
  mob: MobSim,
  _sourceId?: number,
): void {
  const position = { x: mob.x, y: mob.y };
  if (mob.kind === 'wisp') {
    const camp = world.pve.camps.find((candidate) => candidate.id === mob.campId);
    if (camp === undefined || camp.respawnAt !== null) {
      return;
    }
    const anyAlive = [...world.mobs.values()].some(
      (candidate) =>
        candidate.alive &&
        candidate.kind === 'wisp' &&
        candidate.campId === mob.campId,
    );
    if (!anyAlive) {
      world.spawnGeneratedDrop(1, position);
      camp.respawnAt = world.now + PVE.wispCampRespawnSec;
    }
    return;
  }

  if (mob.kind === 'warden' && mob.sanctumIndex !== null) {
    const state = world.pve.wardens[mob.sanctumIndex];
    if (state === undefined) {
      return;
    }
    if (!state.firstKillDone) {
      state.firstKillDone = true;
      const sanctum = world.mapData.sanctums[mob.sanctumIndex];
      world.unsealStone(mob.sanctumIndex, sanctum?.altar ?? position);
      world.spawnGeneratedDrop(2, position);
    } else {
      const tier =
        world.rng.next() < PVE.wardenUpgradeToTier3Chance ? 3 : 2;
      world.spawnGeneratedDrop(tier, position);
    }
    state.respawnAt = world.now + PVE.wardenRespawnSec;
    return;
  }

  if (mob.kind === 'archon') {
    world.spawnGeneratedDrop(3, position);
    world.spawnGeneratedDrop(2, position);
    world.pve.archonAliveId = null;
    world.pve.archonNextSpawnAt = world.now + PVE.archonRespawnIntervalSec;
    world.pve.archonWarned = false;
  }
}

function processTimers(world: World): void {
  for (const camp of world.pve.camps) {
    if (camp.respawnAt === null || world.now + EPSILON < camp.respawnAt) {
      continue;
    }
    camp.respawnAt = null;
    for (const mob of world.mobs.values()) {
      if (mob.kind === 'wisp' && mob.campId === camp.id) {
        reviveMob(world, mob);
      }
    }
  }

  for (const warden of world.pve.wardens) {
    if (warden.respawnAt === null || world.now + EPSILON < warden.respawnAt) {
      continue;
    }
    warden.respawnAt = null;
    for (const mob of world.mobs.values()) {
      if (mob.kind === 'warden' && mob.sanctumIndex === warden.sanctumIndex) {
        reviveMob(world, mob);
      }
    }
  }

  if (world.pve.archonAliveId !== null) {
    const aliveMob = world.mobs.get(world.pve.archonAliveId);
    if (aliveMob === undefined || !aliveMob.alive) {
      world.pve.archonAliveId = null;
    }
  }

  if (
    world.pve.archonAliveId === null &&
    world.pve.archonNextSpawnAt !== null
  ) {
    const next = world.pve.archonNextSpawnAt;
    if (
      !world.pve.archonWarned &&
      world.now + EPSILON >= next - PVE.archonWarningSec
    ) {
      world.pve.archonWarned = true;
      world.pings.push({
        type: 'archon-warning',
        x: 0,
        y: 0,
        at: world.now,
      });
    }
    if (world.now + EPSILON >= next) {
      const archon = createArchon(world, { x: 0, y: 0 });
      world.pve.archonAliveId = archon.id;
      world.pve.archonNextSpawnAt = null;
      world.pve.archonWarned = false;
    }
  }
}

function reviveMob(world: World, mob: MobSim): void {
  mob.x = mob.homeX;
  mob.y = mob.homeY;
  mob.hp = mob.maxHp;
  mob.alive = true;
  mob.state = 'idle';
  mob.targetId = null;
  mob.telegraphUntil = null;
  mob.telegraphKind = null;
  mob.telegraphDirX = 0;
  mob.telegraphDirY = 0;
  mob.attackIndex = 0;
  const firstDelay =
    mob.kind === 'wisp'
      ? 0
      : mob.kind === 'warden'
        ? PVE.warden.firstAttackDelaySec
        : PVE.archon.firstAttackDelaySec;
  mob.nextAttackAt = world.now + firstDelay;
}

function updateMob(world: World, mob: MobSim): void {
  const distanceHome = Math.hypot(mob.x - mob.homeX, mob.y - mob.homeY);
  if (mob.state === 'leashing' || distanceHome > mob.leashRadius + EPSILON) {
    mob.state = 'leashing';
    mob.targetId = null;
    mob.telegraphUntil = null;
    mob.telegraphKind = null;
    const dx = mob.homeX - mob.x;
    const dy = mob.homeY - mob.y;
    const distance = Math.hypot(dx, dy);
    if (distance <= 12) {
      mob.x = mob.homeX;
      mob.y = mob.homeY;
      mob.hp = mob.maxHp;
      mob.state = 'idle';
      return;
    }
    const stepDistance = Math.min(
      mob.moveSpeed * 1.5 * SIM_DT_SEC,
      distance,
    );
    const moved = moveCircle(
      world.mapData,
      { x: mob.x, y: mob.y },
      { x: (dx / distance) * stepDistance, y: (dy / distance) * stepDistance },
      mob.radius,
      world.dynamicColliders(),
    );
    mob.x = moved.position.x;
    mob.y = moved.position.y;
    return;
  }

  // Resolve a pending telegraph before any new action.
  if (mob.telegraphUntil !== null && mob.telegraphKind !== null) {
    if (world.now + EPSILON < mob.telegraphUntil) {
      return;
    }
    const kind = mob.telegraphKind;
    const dir = { x: mob.telegraphDirX, y: mob.telegraphDirY };
    mob.telegraphUntil = null;
    mob.telegraphKind = null;
    mob.state = 'chase';
    if (kind === 'wisp-bolt') {
      spawnMobProjectile(world, mob, dir, {
        speed: PVE.wisp.boltSpeed,
        radius: PVE.wisp.boltRadius,
        damage: PVE.wisp.boltDamage,
        maxRange: PVE.wisp.boltMaxRange,
      });
      mob.nextAttackAt = world.now + PVE.wisp.attackCooldownSec;
    } else if (kind === 'warden-slam') {
      const moved = moveCircle(
        world.mapData,
        { x: mob.x, y: mob.y },
        scale(dir, PVE.warden.dashDistance),
        mob.radius,
        world.dynamicColliders(),
      );
      mob.x = moved.position.x;
      mob.y = moved.position.y;
      world.explodeMobAttack({
        x: mob.x,
        y: mob.y,
        radius: PVE.warden.slamRadius,
        damage: PVE.warden.slamDamage,
      });
      mob.nextAttackAt = world.now + PVE.warden.dashSlamCooldownSec;
    } else {
      world.explodeMobAttack({
        x: mob.x,
        y: mob.y,
        radius: PVE.archon.novaRadius,
        damage: PVE.archon.novaDamage,
      });
      mob.nextAttackAt = world.now + PVE.archon.novaCooldownSec;
    }
    return;
  }

  const target = selectTarget(world, mob);
  if (target === null) {
    mob.targetId = null;
    mob.state = 'idle';
    return;
  }
  mob.targetId = target.id;
  mob.state = 'chase';
  const dx = target.x - mob.x;
  const dy = target.y - mob.y;
  const distance = Math.hypot(dx, dy);
  const dir = distance > EPSILON ? { x: dx / distance, y: dy / distance } : { x: 1, y: 0 };

  if (mob.kind === 'wisp') {
    if (distance > 240 && distance > EPSILON) {
      moveMob(world, mob, dir, SIM_DT_SEC);
    }
    if (world.now + EPSILON >= mob.nextAttackAt) {
      startTelegraph(world, mob, 'wisp-bolt', dir, PVE.wisp.telegraphSec);
    }
    return;
  }

  if (mob.kind === 'warden') {
    if (distance > 320 && distance > EPSILON) {
      moveMob(world, mob, dir, SIM_DT_SEC);
    }
    if (world.now + EPSILON < mob.nextAttackAt || distance > 420) {
      return;
    }
    if (mob.attackIndex % 2 === 0) {
      const angle = Math.atan2(dy, dx);
      for (const shardDir of ring(angle, PVE.warden.ringCount)) {
        spawnMobProjectile(world, mob, shardDir, {
          speed: PVE.warden.ringSpeed,
          radius: PVE.warden.ringRadius,
          damage: PVE.warden.ringDamage,
          maxRange: PVE.warden.ringMaxRange,
        });
      }
      mob.attackIndex += 1;
      mob.nextAttackAt = world.now + PVE.warden.ringCooldownSec;
    } else {
      startTelegraph(world, mob, 'warden-slam', dir, PVE.warden.dashTelegraphSec);
      mob.attackIndex += 1;
    }
    return;
  }

  // Archon
  if (distance > 360 && distance > EPSILON) {
    moveMob(world, mob, dir, SIM_DT_SEC);
  }
  if (world.now + EPSILON < mob.nextAttackAt || distance > 560) {
    return;
  }
  if (mob.attackIndex % 2 === 0) {
    const angle = Math.atan2(dy, dx);
    for (const boltDir of fan(
      angle,
      PVE.archon.volleyCount,
      PVE.archon.volleySpreadRad,
    )) {
      spawnMobProjectile(world, mob, boltDir, {
        speed: PVE.archon.volleySpeed,
        radius: PVE.archon.volleyRadius,
        damage: PVE.archon.volleyDamage,
        maxRange: PVE.archon.volleyMaxRange,
      });
    }
    mob.attackIndex += 1;
    mob.nextAttackAt = world.now + PVE.archon.volleyCooldownSec;
  } else {
    startTelegraph(world, mob, 'archon-nova', dir, PVE.archon.novaTelegraphSec);
    mob.attackIndex += 1;
  }
}

function selectTarget(world: World, mob: MobSim) {
  let best = null;
  let bestDistance = Infinity;
  const ordered = [...world.players.values()].sort((a, b) => a.id - b.id);
  for (const player of ordered) {
    if (!player.alive || world.isImmune(player)) {
      continue;
    }
    const distance = Math.hypot(player.x - mob.x, player.y - mob.y);
    if (distance <= mob.aggroRadius && distance < bestDistance) {
      best = player;
      bestDistance = distance;
    }
  }
  return best;
}

function moveMob(world: World, mob: MobSim, dir: Vec2, timeScale: number): void {
  const moved = moveCircle(
    world.mapData,
    { x: mob.x, y: mob.y },
    { x: dir.x * mob.moveSpeed * SIM_DT_SEC * timeScale, y: dir.y * mob.moveSpeed * SIM_DT_SEC * timeScale },
    mob.radius,
    world.dynamicColliders(),
  );
  mob.x = moved.position.x;
  mob.y = moved.position.y;
}

function startTelegraph(
  world: World,
  mob: MobSim,
  kind: 'wisp-bolt' | 'warden-slam' | 'archon-nova',
  dir: Vec2,
  durationSec: number,
): void {
  mob.state = 'telegraph';
  mob.telegraphKind = kind;
  mob.telegraphUntil = world.now + durationSec;
  mob.telegraphDirX = dir.x;
  mob.telegraphDirY = dir.y;
}

function spawnMobProjectile(
  world: World,
  mob: MobSim,
  dir: Vec2,
  tuning: { speed: number; radius: number; damage: number; maxRange: number },
): void {
  const id = world.allocateMobProjectileId();
  const projectile: MobProjectileSim = {
    id,
    ownerMobId: mob.id,
    x: mob.x + dir.x * mob.radius,
    y: mob.y + dir.y * mob.radius,
    vx: dir.x * tuning.speed,
    vy: dir.y * tuning.speed,
    radius: tuning.radius,
    damage: tuning.damage,
    maxRange: tuning.maxRange,
    distanceTraveled: 0,
    alive: true,
  };
  world.mobProjectiles.set(id, projectile);
}

function stepMobProjectiles(world: World): void {
  const ordered = [...world.mobProjectiles.values()]
    .filter((projectile) => projectile.alive)
    .sort((a, b) => a.id - b.id);

  for (const projectile of ordered) {
    const speed = Math.hypot(projectile.vx, projectile.vy);
    if (speed <= EPSILON) {
      projectile.alive = false;
      continue;
    }
    const remainingRange = projectile.maxRange - projectile.distanceTraveled;
    const stepDistance = Math.min(speed * SIM_DT_SEC, remainingRange);
    if (stepDistance <= EPSILON) {
      projectile.alive = false;
      continue;
    }
    const direction: Vec2 = {
      x: projectile.vx / speed,
      y: projectile.vy / speed,
    };
    const from: Vec2 = { x: projectile.x, y: projectile.y };
    const to = add(from, scale(direction, stepDistance));

    let best: {
      t: number;
      priority: number;
      hit: 'wall' | 'player';
      point: Vec2;
      targetId?: number;
    } | null = null;
    const consider = (candidate: NonNullable<typeof best>): void => {
      if (
        best === null ||
        candidate.t < best.t - EPSILON ||
        (Math.abs(candidate.t - best.t) <= EPSILON &&
          candidate.priority < best.priority)
      ) {
        best = candidate;
      }
    };

    for (const collider of world.mapData.colliders) {
      const hit = segmentConvexFirstHit(
        from,
        to,
        offsetConvexOutward(collider.vertices, projectile.radius),
      );
      if (hit !== null) {
        consider({ t: hit.t, priority: 1, hit: 'wall', point: hit.point });
      }
    }
    for (const wall of world.runicWalls.values()) {
      const hit = segmentConvexFirstHit(
        from,
        to,
        offsetConvexOutward(wall.collider.vertices, projectile.radius),
      );
      if (hit !== null) {
        consider({ t: hit.t, priority: 1, hit: 'wall', point: hit.point });
      }
    }
    const boundary = segmentExitConvex(
      from,
      to,
      world.mapData.bounds,
      projectile.radius,
    );
    if (boundary !== null) {
      consider({ t: boundary.t, priority: 1, hit: 'wall', point: boundary.point });
    }
    const players = [...world.players.values()]
      .filter((player) => player.alive && !world.isImmune(player))
      .sort((a, b) => a.id - b.id);
    for (const player of players) {
      const hit = segmentCircleFirstHit(
        from,
        to,
        { x: player.x, y: player.y },
        player.stats.radius + projectile.radius,
      );
      if (hit !== null) {
        consider({
          t: hit.t,
          priority: 3,
          hit: 'player',
          point: hit.point,
          targetId: player.id,
        });
      }
    }

    if (best === null) {
      projectile.x = to.x;
      projectile.y = to.y;
      projectile.distanceTraveled += stepDistance;
      if (projectile.distanceTraveled >= projectile.maxRange - EPSILON) {
        projectile.alive = false;
      }
      continue;
    }

    const event = best as NonNullable<typeof best>;
    projectile.x = event.point.x;
    projectile.y = event.point.y;
    projectile.distanceTraveled += event.t * stepDistance;
    projectile.alive = false;
    if (event.hit === 'player' && event.targetId !== undefined) {
      world.applyDamage(event.targetId, projectile.damage, undefined, 'direct');
    }
  }

  for (const [id, projectile] of world.mobProjectiles) {
    if (!projectile.alive) {
      world.mobProjectiles.delete(id);
    }
  }
}
