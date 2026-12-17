import {
  BASE_STATS,
  COMBAT,
  INPUT_HELD,
  INPUT_PRESSED,
  MATCH_STANDARD_PHASE_SEC,
  SIM_DT_SEC,
  STARTER_MAP,
  findNearestOpenFloor,
  fromAngle,
  isOpenFloor,
  moveCircle,
  type ConvexCollider,
  type InputFrame,
  type LmbSpellId,
  type MapData,
  type RmbSpellId,
  type StoneId,
  type Vec2,
} from '@spellrune/shared';
import { explode, tryCastLmb } from '../combat/cast.js';
import { stepHooks } from '../combat/hookSystem.js';
import { stepProjectiles } from '../combat/projectileSystem.js';
import {
  executeRmbCast,
  isRmbFailure,
  resolveRmbCast,
} from '../combat/rmb.js';
import {
  KNOCKBACK_DURATION_SEC,
  createPlayerSim,
  type HookSim,
  type PlayerSim,
  type ProjectileSim,
  type RunicWallSim,
} from './entities.js';
import { SeededRng } from './rng.js';
import { clamp, recomputeStats, roundGameValue } from './stats.js';

const MAX_INPUT_QUEUE = 4;
const TIME_EPSILON = 1e-9;

export interface WorldOptions {
  readonly mapData?: MapData;
  readonly rng?: SeededRng;
  readonly seed?: number;
}

export interface PlayerSnapshot {
  readonly id: number;
  readonly x: number;
  readonly y: number;
  readonly hp: number;
  readonly stamina: number;
  readonly alive: boolean;
  readonly overloaded: boolean;
  readonly protectedUntil: number;
  readonly respawnAt: number | null;
}

export interface ProjectileSnapshot {
  readonly id: number;
  readonly ownerId: number;
  readonly spellId: LmbSpellId;
  readonly x: number;
  readonly y: number;
  readonly vx: number;
  readonly vy: number;
  readonly damage: number;
  readonly radius: number;
  readonly distanceTraveled: number;
  readonly bouncesLeft: number;
  readonly alive: boolean;
}

export interface WorldSnapshot {
  readonly tick: number;
  readonly now: number;
  readonly rngState: number;
  readonly players: readonly PlayerSnapshot[];
  readonly projectiles: readonly ProjectileSnapshot[];
  readonly kills: readonly { readonly playerId: number; readonly count: number }[];
}

/**
 * Pure deterministic simulation root. No Colyseus, Node, or wall-clock APIs.
 */
export class World {
  readonly mapData: MapData;
  readonly rng: SeededRng;
  readonly players = new Map<number, PlayerSim>();
  readonly projectiles = new Map<number, ProjectileSim>();
  readonly runicWalls = new Map<number, RunicWallSim>();
  readonly hooks = new Map<number, HookSim>();
  readonly kills = new Map<number, number>();

  tick = 0;
  now = 0;

  private nextPlayerId = 1;
  private nextProjectileId = 1;
  private nextWallId = 1;
  private nextHookId = 1;
  private wallsVersion = 0;
  private dynamicCache: {
    readonly version: number;
    readonly colliders: readonly ConvexCollider[];
  } | null = null;
  private readonly spawnLastUsedAt = new Map<string, number>();

  constructor(options: WorldOptions = {}) {
    this.mapData = options.mapData ?? STARTER_MAP;
    this.rng = options.rng ?? new SeededRng(options.seed ?? 0x51c0ffee);
  }

  addPlayer(sessionId: string, spawn?: Vec2): PlayerSim {
    const id = this.nextPlayerId;
    this.nextPlayerId += 1;

    const fallbackSpawn =
      this.mapData.spawnPoints[
        (id - 1) % Math.max(1, this.mapData.spawnPoints.length)
      ]?.position ?? {
        x: 0,
        y: 0,
      };
    const desired = spawn ?? fallbackSpawn;
    const radius = BASE_STATS.radius;
    const safeSpawn = isOpenFloor(
      this.mapData,
      desired,
      radius,
      this.dynamicColliders(),
    )
      ? desired
      : (findNearestOpenFloor(
          this.mapData,
          desired,
          radius,
          this.dynamicColliders(),
        ) ?? desired);

    const player = createPlayerSim(id, sessionId, safeSpawn);
    player.lastProcessedSeq = -1;
    this.players.set(id, player);
    return player;
  }

  mustGetPlayer(playerId: number): PlayerSim {
    const player = this.players.get(playerId);
    if (player === undefined) {
      throw new Error(`Unknown player ${playerId}`);
    }
    return player;
  }

  removePlayer(playerId: number): void {
    this.players.delete(playerId);
    this.kills.delete(playerId);
    for (const [projectileId, projectile] of this.projectiles) {
      if (projectile.ownerId === playerId) {
        projectile.alive = false;
        this.projectiles.delete(projectileId);
      }
    }
  }

  allocateProjectileId(): number {
    const id = this.nextProjectileId;
    this.nextProjectileId += 1;
    return id;
  }

  allocateWallId(): number {
    const id = this.nextWallId;
    this.nextWallId += 1;
    this.wallsVersion += 1;
    return id;
  }

  allocateHookId(): number {
    const id = this.nextHookId;
    this.nextHookId += 1;
    return id;
  }

  setLmbSpell(playerId: number, spellId: LmbSpellId): void {
    this.mustGetPlayer(playerId).lmbSpellId = spellId;
  }

  setRmbSpell(playerId: number, spellId: RmbSpellId): void {
    this.mustGetPlayer(playerId).rmbSpellId = spellId;
  }

  dynamicColliders(): readonly ConvexCollider[] {
    if (
      this.dynamicCache === null ||
      this.dynamicCache.version !== this.wallsVersion
    ) {
      this.dynamicCache = {
        version: this.wallsVersion,
        colliders: [...this.runicWalls.values()]
          .sort((a, b) => a.id - b.id)
          .map((wall) => wall.collider),
      };
    }
    return this.dynamicCache.colliders;
  }

  isImmune(player: PlayerSim): boolean {
    return (
      this.now < player.protectedUntil - TIME_EPSILON ||
      this.now < player.counterInvulnerableUntil - TIME_EPSILON
    );
  }

  /**
   * If the player has an open Counter absorb window, consume it, grant the
   * invulnerability window, and fire the Counter blast. Returns false when no
   * absorb window is open.
   */
  triggerCounterIfActive(player: PlayerSim): boolean {
    if (!player.alive || this.now + TIME_EPSILON >= player.counterUntil) {
      return false;
    }
    player.counterUntil = 0;
    player.counterInvulnerableUntil =
      this.now + COMBAT.counterInvulnerabilitySec;
    explode(
      this,
      player.id,
      { x: player.x, y: player.y },
      COMBAT.counterBlastRadius,
      COMBAT.counterBlastDamage,
      COMBAT.counterBlastKnockback,
    );
    return true;
  }

  enqueueInput(playerId: number, frame: InputFrame): boolean {
    const player = this.mustGetPlayer(playerId);
    if (frame.seq <= player.lastQueuedSeq) {
      return false;
    }
    if (player.inputQueue.length >= MAX_INPUT_QUEUE) {
      const newest = player.inputQueue[MAX_INPUT_QUEUE - 1];
      if (newest !== undefined) {
        player.inputQueue[MAX_INPUT_QUEUE - 1] = {
          ...newest,
          seq: frame.seq,
          heldMask: frame.heldMask,
          pressedMask: newest.pressedMask | frame.pressedMask,
          moveX: frame.moveX,
          moveY: frame.moveY,
          aimX: frame.aimX,
          aimY: frame.aimY,
          swapSlot: frame.swapSlot ?? newest.swapSlot,
        };
      }
    } else {
      player.inputQueue.push(frame);
    }
    player.lastQueuedSeq = frame.seq;
    return true;
  }

  recomputeStats(player: PlayerSim): void {
    recomputeStats(player);
  }

  addStone(playerId: number, stone: StoneId): void {
    const player = this.mustGetPlayer(playerId);
    player.stones.add(stone);
    recomputeStats(player);
  }

  removeStone(playerId: number, stone: StoneId): void {
    const player = this.mustGetPlayer(playerId);
    player.stones.delete(stone);
    recomputeStats(player);
  }

  /**
   * Applies damage unless the target is dead, immune, or absorbs the event
   * with Counter. Returns the amount actually removed from HP.
   */
  applyDamage(
    targetId: number,
    amount: number,
    sourceId?: number,
    kind: 'direct' | 'explosion' | 'hazard' = 'direct',
  ): number {
    const target = this.mustGetPlayer(targetId);
    if (!target.alive || amount <= 0) {
      return 0;
    }
    if (
      (kind === 'direct' || kind === 'explosion') &&
      this.triggerCounterIfActive(target)
    ) {
      return 0;
    }
    if (this.isImmune(target)) {
      return 0;
    }

    const before = target.hp;
    target.hp = roundGameValue(Math.max(0, before - amount));
    target.lastDamageAt = this.now;
    if (target.hp <= 0) {
      target.hp = 0;
      this.killPlayer(target, sourceId);
    }
    return roundGameValue(before - target.hp);
  }

  applyKnockback(targetId: number, deltaX: number, deltaY: number): void {
    const target = this.mustGetPlayer(targetId);
    if (!target.alive || this.isImmune(target)) {
      return;
    }
    if (Math.abs(deltaX) <= TIME_EPSILON && Math.abs(deltaY) <= TIME_EPSILON) {
      return;
    }
    target.knockbackX += deltaX;
    target.knockbackY += deltaY;
    target.knockbackTimeLeft = Math.max(
      target.knockbackTimeLeft,
      KNOCKBACK_DURATION_SEC,
    );
  }

  step(dt: number = SIM_DT_SEC): void {
    if (Math.abs(dt - SIM_DT_SEC) > 1e-6) {
      throw new RangeError('World.step requires the fixed simulation timestep');
    }

    // 1. Clock and timers.
    this.tick += 1;
    this.now = this.tick * SIM_DT_SEC;
    this.expireTimedObjects();

    const orderedIds = [...this.players.keys()].sort((a, b) => a - b);

    // 2. Control and movement.
    for (const id of orderedIds) {
      const player = this.players.get(id);
      if (player === undefined) continue;
      if (player.alive) {
        this.updatePlayerControl(player);
      } else {
        this.drainDeadInputs(player);
      }
    }

    // 3. Spatial index rebuild (projectiles query current world state; the
    // uniform broadphase arrives with the larger entity counts in M8).
    // 4. Hooks and projectile collision events resolved chronologically.
    stepHooks(this);
    stepProjectiles(this);

    // 5. Hazards and mobs arrive in later milestones.

    // 6. Consequences (respawns; deaths/drops/win checks join in later milestones).
    for (const id of orderedIds) {
      const player = this.players.get(id);
      if (
        player !== undefined &&
        !player.alive &&
        player.respawnAt !== null &&
        this.now + TIME_EPSILON >= player.respawnAt
      ) {
        this.respawnPlayer(player);
      }
    }
  }

  private expireTimedObjects(): void {
    let wallsChanged = false;
    for (const [id, wall] of this.runicWalls) {
      if (this.now + TIME_EPSILON >= wall.expiresAt) {
        this.runicWalls.delete(id);
        wallsChanged = true;
      }
    }
    if (wallsChanged) {
      this.wallsVersion += 1;
    }
    for (const player of this.players.values()) {
      if (
        player.recallAnchor !== null &&
        this.now + TIME_EPSILON >= player.recallAnchor.expiresAt
      ) {
        player.recallAnchor = null;
      }
    }
  }

  getSnapshot(): WorldSnapshot {
    const players = [...this.players.values()]
      .sort((a, b) => a.id - b.id)
      .map<PlayerSnapshot>((player) => ({
        id: player.id,
        x: player.x,
        y: player.y,
        hp: player.hp,
        stamina: player.stamina,
        alive: player.alive,
        overloaded: player.overloaded,
        protectedUntil: player.protectedUntil,
        respawnAt: player.respawnAt,
      }));
    const projectiles = [...this.projectiles.values()]
      .sort((a, b) => a.id - b.id)
      .map<ProjectileSnapshot>((projectile) => ({
        id: projectile.id,
        ownerId: projectile.ownerId,
        spellId: projectile.snapshot.spellId,
        x: projectile.x,
        y: projectile.y,
        vx: projectile.vx,
        vy: projectile.vy,
        damage: projectile.damage,
        radius: projectile.radius,
        distanceTraveled: projectile.distanceTraveled,
        bouncesLeft: projectile.bouncesLeft,
        alive: projectile.alive,
      }));
    const kills = [...this.kills.entries()]
      .sort(([a], [b]) => a - b)
      .map(([playerId, count]) => ({ playerId, count }));
    return {
      tick: this.tick,
      now: this.now,
      rngState: this.rng.getState(),
      players,
      projectiles,
      kills,
    };
  }

  // -------------------------------------------------------------------------
  // Player control, resources, and life cycle
  // -------------------------------------------------------------------------

  private updatePlayerControl(player: PlayerSim): void {
    const frame = player.inputQueue.shift();
    let moveX = 0;
    let moveY = 0;
    let wantsDash = false;
    let wantsLmb = false;
    let wantsRmb = false;
    let castTarget: Vec2 = {
      x: player.x + fromAngle(player.aimAngle).x * 100,
      y: player.y + fromAngle(player.aimAngle).y * 100,
    };

    if (frame !== undefined) {
      player.lastProcessedSeq = frame.seq;
      moveX = frame.moveX;
      moveY = frame.moveY;

      const toAimX = frame.aimX - player.x;
      const toAimY = frame.aimY - player.y;
      if (Math.hypot(toAimX, toAimY) > 1e-6) {
        player.aimAngle = Math.atan2(toAimY, toAimX);
      }
      castTarget = { x: frame.aimX, y: frame.aimY };

      wantsDash =
        (frame.pressedMask & INPUT_PRESSED.DASH) !== 0 ||
        (frame.heldMask & INPUT_HELD.DASH) !== 0;
      wantsLmb =
        (frame.pressedMask & INPUT_PRESSED.LMB) !== 0 ||
        (frame.heldMask & INPUT_HELD.LMB) !== 0;
      wantsRmb = (frame.pressedMask & INPUT_PRESSED.RMB) !== 0;
    }

    this.updateResources(player);
    const pulled = this.updatePull(player);
    this.updateKnockback(player);

    const moveLength = Math.hypot(moveX, moveY);
    let direction: Vec2 | null = null;
    if (moveLength > 1e-9) {
      const factor = moveLength > 1 ? 1 / moveLength : 1;
      direction = { x: moveX * factor, y: moveY * factor };
    }

    if (
      !pulled &&
      wantsDash &&
      !player.overloaded &&
      player.stamina > TIME_EPSILON &&
      this.now + TIME_EPSILON >= player.dashReadyAt
    ) {
      this.performDash(player, direction);
    } else if (!pulled && direction !== null) {
      const delta = {
        x: direction.x * player.stats.moveSpeed * SIM_DT_SEC,
        y: direction.y * player.stats.moveSpeed * SIM_DT_SEC,
      };
      const moved = moveCircle(
        this.mapData,
        { x: player.x, y: player.y },
        delta,
        player.stats.radius,
        this.dynamicColliders(),
      );
      player.x = moved.position.x;
      player.y = moved.position.y;
    }

    if (wantsLmb) {
      tryCastLmb(this, player);
    }
    if (wantsRmb) {
      const plan = resolveRmbCast(this, player, castTarget);
      if (!isRmbFailure(plan)) {
        executeRmbCast(this, plan);
      }
    }
  }

  private updatePull(player: PlayerSim): boolean {
    if (player.pullSourceId === null) {
      return false;
    }
    const source = this.players.get(player.pullSourceId);
    if (source === undefined || !source.alive || player.pullTimeLeft <= 0) {
      player.pullSourceId = null;
      player.pullTimeLeft = 0;
      return false;
    }

    const dx = source.x - player.x;
    const dy = source.y - player.y;
    const distance = Math.hypot(dx, dy);
    const stopDistance = COMBAT.astralHookPullStopDistance;
    if (distance <= stopDistance + TIME_EPSILON) {
      player.pullSourceId = null;
      player.pullTimeLeft = 0;
      return false;
    }

    const intended = Math.min(
      COMBAT.astralHookPullSpeed * SIM_DT_SEC,
      distance - stopDistance,
    );
    const direction = { x: dx / distance, y: dy / distance };
    const from = { x: player.x, y: player.y };
    const moved = moveCircle(
      this.mapData,
      from,
      { x: direction.x * intended, y: direction.y * intended },
      player.stats.radius,
      this.dynamicColliders(),
    );
    player.x = moved.position.x;
    player.y = moved.position.y;
    const movedDistance = Math.hypot(
      player.x - from.x,
      player.y - from.y,
    );
    player.pullTimeLeft -= SIM_DT_SEC;
    if (
      player.pullTimeLeft <= TIME_EPSILON ||
      movedDistance < intended - 1e-4
    ) {
      player.pullSourceId = null;
      player.pullTimeLeft = 0;
    }
    return true;
  }

  private updateKnockback(player: PlayerSim): void {
    if (player.knockbackTimeLeft <= TIME_EPSILON) {
      player.knockbackX = 0;
      player.knockbackY = 0;
      return;
    }
    if (
      Math.abs(player.knockbackX) <= TIME_EPSILON &&
      Math.abs(player.knockbackY) <= TIME_EPSILON
    ) {
      player.knockbackTimeLeft = 0;
      return;
    }

    const step = Math.min(SIM_DT_SEC, player.knockbackTimeLeft);
    const fraction = step / player.knockbackTimeLeft;
    const delta = {
      x: player.knockbackX * fraction,
      y: player.knockbackY * fraction,
    };
    const moved = moveCircle(
      this.mapData,
      { x: player.x, y: player.y },
      delta,
      player.stats.radius,
      this.dynamicColliders(),
    );
    player.x = moved.position.x;
    player.y = moved.position.y;
    player.knockbackX -= delta.x;
    player.knockbackY -= delta.y;
    player.knockbackTimeLeft -= step;
    if (player.knockbackTimeLeft <= TIME_EPSILON) {
      player.knockbackTimeLeft = 0;
      player.knockbackX = 0;
      player.knockbackY = 0;
    }
  }

  private updateResources(player: PlayerSim): void {
    const stats = player.stats;

    if (player.stamina < player.maxStamina) {
      if (
        this.now - player.lastStaminaSpendAt + TIME_EPSILON >=
        stats.staminaRegenDelaySec
      ) {
        player.stamina = Math.min(
          player.maxStamina,
          roundGameValue(
            player.stamina + stats.staminaRegenPerSec * SIM_DT_SEC,
          ),
        );
      }
    }
    if (player.overloaded && player.stamina >= player.maxStamina - TIME_EPSILON) {
      player.stamina = player.maxStamina;
      player.overloaded = false;
    }

    if (
      player.hp > 0 &&
      player.hp < player.maxHp &&
      this.now - player.lastDamageAt + TIME_EPSILON >= stats.oocDelaySec
    ) {
      player.hp = Math.min(
        player.maxHp,
        roundGameValue(
          player.hp + player.maxHp * stats.oocRegenFractionPerSec * SIM_DT_SEC,
        ),
      );
      if (player.hp >= player.maxHp - TIME_EPSILON) {
        player.hp = player.maxHp;
      }
    }
  }

  private performDash(player: PlayerSim, moveDirection: Vec2 | null): void {
    const direction =
      moveDirection ?? fromAngle(player.aimAngle);
    this.spendStamina(player, player.stats.dashStaminaCost);
    player.dashReadyAt = this.now + player.stats.dashCooldownSec;

    // Offensive actions drop respawn protection immediately.
    if (this.now < player.protectedUntil) {
      player.protectedUntil = this.now;
    }

    const delta = {
      x: direction.x * player.stats.dashDistance,
      y: direction.y * player.stats.dashDistance,
    };
    const moved = moveCircle(
      this.mapData,
      { x: player.x, y: player.y },
      delta,
      player.stats.radius,
      this.dynamicColliders(),
    );
    player.x = moved.position.x;
    player.y = moved.position.y;
  }

  spendStamina(player: PlayerSim, cost: number): void {
    player.lastStaminaSpendAt = this.now;
    player.stamina = roundGameValue(player.stamina - cost);
    if (player.stamina < 0) {
      player.stamina = 0;
      player.overloaded = true;
    }
  }

  private drainDeadInputs(player: PlayerSim): void {
    while (player.inputQueue.length > 0) {
      const frame = player.inputQueue[0];
      if (frame === undefined) break;
      player.inputQueue.shift();
      player.lastProcessedSeq = Math.max(player.lastProcessedSeq, frame.seq);
    }
  }

  private killPlayer(player: PlayerSim, sourceId?: number): void {
    if (!player.alive) {
      return;
    }
    player.alive = false;
    player.hp = 0;
    player.stamina = 0;
    player.overloaded = false;
    player.recallAnchor = null;
    player.counterUntil = 0;
    player.counterInvulnerableUntil = 0;
    player.pullSourceId = null;
    player.pullTimeLeft = 0;
    player.knockbackX = 0;
    player.knockbackY = 0;
    player.knockbackTimeLeft = 0;
    player.inputQueue = [];
    player.lastProcessedSeq = Math.max(
      player.lastProcessedSeq,
      player.lastQueuedSeq,
    );

    if (sourceId !== undefined && sourceId !== player.id) {
      const killer = this.players.get(sourceId);
      if (killer !== undefined) {
        this.kills.set(killer.id, (this.kills.get(killer.id) ?? 0) + 1);
        if (killer.alive) {
          killer.hp = Math.min(
            killer.maxHp,
            roundGameValue(
              killer.hp + killer.maxHp * BASE_STATS.killSiphonHpFraction,
            ),
          );
          if (killer.hp >= killer.maxHp - TIME_EPSILON) {
            killer.hp = killer.maxHp;
          }
          killer.stamina = killer.maxStamina;
          killer.overloaded = false;
          killer.lastStaminaSpendAt = -Infinity;
        }
      }
    }

    let delay: number;
    if (this.now < MATCH_STANDARD_PHASE_SEC) {
      const progress = clamp(this.now / MATCH_STANDARD_PHASE_SEC, 0, 1);
      delay =
        BASE_STATS.respawnStartSec +
        (BASE_STATS.respawnAtOvertimeSec - BASE_STATS.respawnStartSec) *
          progress;
    } else {
      delay = Math.min(
        BASE_STATS.respawnCapSec,
        BASE_STATS.respawnAtOvertimeSec +
          BASE_STATS.overtimeRespawnStepSec * player.overtimeDeaths,
      );
      player.overtimeDeaths += 1;
    }
    player.respawnAt = roundGameValue(this.now + delay);
  }

  private respawnPlayer(player: PlayerSim): void {
    const spawn = this.chooseRespawnPoint(player);
    player.x = spawn.position.x;
    player.y = spawn.position.y;
    if (spawn.anchorId !== null) {
      this.spawnLastUsedAt.set(spawn.anchorId, this.now);
    }
    player.alive = true;
    player.hp = player.maxHp;
    player.stamina = player.maxStamina;
    player.overloaded = false;
    player.respawnAt = null;
    player.lastDamageAt = this.now;
    player.lastStaminaSpendAt = -Infinity;
    player.dashReadyAt = this.now;
    player.lmbReadyAt = this.now;
    player.rmbReadyAt = this.now;
    player.recallAnchor = null;
    player.counterUntil = 0;
    player.counterInvulnerableUntil = 0;
    player.pullSourceId = null;
    player.pullTimeLeft = 0;
    player.knockbackX = 0;
    player.knockbackY = 0;
    player.knockbackTimeLeft = 0;
    player.protectedUntil = this.now + player.stats.respawnProtectionSec;
    player.inputQueue = [];
    player.lastProcessedSeq = Math.max(
      player.lastProcessedSeq,
      player.lastQueuedSeq,
    );
  }

  /**
   * Deterministic safe-spawn selection: valid perimeter anchors score by
   * distance to the nearest living enemy, minus a reuse penalty for recently
   * used anchors. Ties prefer the oldest last-used anchor, then anchor order.
   */
  private chooseRespawnPoint(player: PlayerSim): {
    position: Vec2;
    anchorId: string | null;
  } {
    const radius = player.stats.radius;
    const enemies = [...this.players.values()].filter(
      (candidate) => candidate.alive && candidate.id !== player.id,
    );

    let best: Vec2 | null = null;
    let bestAnchorId: string | null = null;
    let bestScore = -Infinity;
    let bestLastUsed = -Infinity;
    const dynamicColliders = this.dynamicColliders();
    for (const anchor of this.mapData.spawnPoints) {
      if (
        !isOpenFloor(
          this.mapData,
          anchor.position,
          radius,
          dynamicColliders,
        )
      ) {
        continue;
      }
      let nearestEnemy = Infinity;
      for (const enemy of enemies) {
        const distance = Math.hypot(
          enemy.x - anchor.position.x,
          enemy.y - anchor.position.y,
        );
        if (distance < nearestEnemy) {
          nearestEnemy = distance;
        }
      }
      const lastUsed = this.spawnLastUsedAt.get(anchor.id) ?? -Infinity;
      const recentlyUsed =
        lastUsed !== -Infinity &&
        this.now - lastUsed < BASE_STATS.respawnReuseWindowSec - TIME_EPSILON;
      const score = recentlyUsed
        ? nearestEnemy - BASE_STATS.respawnReusePenalty
        : nearestEnemy;

      const betterScore = score > bestScore + TIME_EPSILON;
      const tiedScore = Math.abs(score - bestScore) <= TIME_EPSILON;
      const olderUse = lastUsed < bestLastUsed - TIME_EPSILON;
      if (betterScore || (tiedScore && olderUse)) {
        bestScore = score;
        bestLastUsed = lastUsed;
        best = anchor.position;
        bestAnchorId = anchor.id;
      }
    }

    if (best !== null) {
      return { position: best, anchorId: bestAnchorId };
    }

    const fallback = this.mapData.spawnPoints[0]?.position ?? { x: 0, y: 0 };
    return {
      position:
        findNearestOpenFloor(this.mapData, fallback, radius, dynamicColliders) ??
        fallback,
      anchorId: null,
    };
  }
}
