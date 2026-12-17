import {
  BASE_STATS,
  INPUT_HELD,
  INPUT_PRESSED,
  MATCH_STANDARD_PHASE_SEC,
  SIM_DT_SEC,
  STARTER_MAP,
  findNearestOpenFloor,
  fromAngle,
  isOpenFloor,
  moveCircle,
  type InputFrame,
  type MapData,
  type StoneId,
  type Vec2,
} from '@spellrune/shared';
import { createPlayerSim, type PlayerSim } from './entities.js';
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

export interface WorldSnapshot {
  readonly tick: number;
  readonly now: number;
  readonly rngState: number;
  readonly players: readonly PlayerSnapshot[];
}

/**
 * Pure deterministic simulation root. No Colyseus, Node, or wall-clock APIs.
 */
export class World {
  readonly mapData: MapData;
  readonly rng: SeededRng;
  readonly players = new Map<number, PlayerSim>();

  tick = 0;
  now = 0;

  private nextPlayerId = 1;
  private readonly spawnLastUsedAt = new Map<string, number>();

  constructor(options: WorldOptions = {}) {
    this.mapData = options.mapData ?? STARTER_MAP;
    this.rng = options.rng ?? new SeededRng(options.seed ?? 0x51c0ffee);
  }

  addPlayer(sessionId: string, spawn?: Vec2): PlayerSim {
    const id = this.nextPlayerId;
    this.nextPlayerId += 1;

    const fallbackSpawn = this.mapData.spawnPoints[0]?.position ?? {
      x: 0,
      y: 0,
    };
    const desired = spawn ?? fallbackSpawn;
    const radius = BASE_STATS.radius;
    const safeSpawn = isOpenFloor(this.mapData, desired, radius)
      ? desired
      : (findNearestOpenFloor(this.mapData, desired, radius) ?? desired);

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
   * Applies damage unless the target is dead or protected. Returns the amount
   * actually removed from HP.
   */
  applyDamage(targetId: number, amount: number, _sourceId?: number): number {
    const target = this.mustGetPlayer(targetId);
    if (!target.alive || amount <= 0) {
      return 0;
    }
    if (this.now < target.protectedUntil - TIME_EPSILON) {
      return 0;
    }

    const before = target.hp;
    target.hp = roundGameValue(Math.max(0, before - amount));
    target.lastDamageAt = this.now;
    if (target.hp <= 0) {
      target.hp = 0;
      this.killPlayer(target);
    }
    return roundGameValue(before - target.hp);
  }

  step(dt: number = SIM_DT_SEC): void {
    if (Math.abs(dt - SIM_DT_SEC) > 1e-6) {
      throw new RangeError('World.step requires the fixed simulation timestep');
    }

    // 1. Clock and timers.
    this.tick += 1;
    this.now = this.tick * SIM_DT_SEC;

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

    // 3-5. Spatial index, projectiles, hazards, and mobs arrive in later
    // milestones. The fixed order remains reserved here.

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
    return {
      tick: this.tick,
      now: this.now,
      rngState: this.rng.getState(),
      players,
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

    if (frame !== undefined) {
      player.lastProcessedSeq = frame.seq;
      moveX = frame.moveX;
      moveY = frame.moveY;

      const toAimX = frame.aimX - player.x;
      const toAimY = frame.aimY - player.y;
      if (Math.hypot(toAimX, toAimY) > 1e-6) {
        player.aimAngle = Math.atan2(toAimY, toAimX);
      }

      wantsDash =
        (frame.pressedMask & INPUT_PRESSED.DASH) !== 0 ||
        (frame.heldMask & INPUT_HELD.DASH) !== 0;
    }

    this.updateResources(player);

    const moveLength = Math.hypot(moveX, moveY);
    let direction: Vec2 | null = null;
    if (moveLength > 1e-9) {
      const factor = moveLength > 1 ? 1 / moveLength : 1;
      direction = { x: moveX * factor, y: moveY * factor };
    }

    if (
      wantsDash &&
      !player.overloaded &&
      player.stamina > TIME_EPSILON &&
      this.now + TIME_EPSILON >= player.dashReadyAt
    ) {
      this.performDash(player, direction);
    } else if (direction !== null) {
      const delta = {
        x: direction.x * player.stats.moveSpeed * SIM_DT_SEC,
        y: direction.y * player.stats.moveSpeed * SIM_DT_SEC,
      };
      const moved = moveCircle(
        this.mapData,
        { x: player.x, y: player.y },
        delta,
        player.stats.radius,
      );
      player.x = moved.position.x;
      player.y = moved.position.y;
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
    );
    player.x = moved.position.x;
    player.y = moved.position.y;
  }

  private spendStamina(player: PlayerSim, cost: number): void {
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

  private killPlayer(player: PlayerSim): void {
    if (!player.alive) {
      return;
    }
    player.alive = false;
    player.hp = 0;
    player.stamina = 0;
    player.overloaded = false;
    player.inputQueue = [];
    player.lastProcessedSeq = Math.max(
      player.lastProcessedSeq,
      player.lastQueuedSeq,
    );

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
    for (const anchor of this.mapData.spawnPoints) {
      if (!isOpenFloor(this.mapData, anchor.position, radius)) {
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
      position: findNearestOpenFloor(this.mapData, fallback, radius) ?? fallback,
      anchorId: null,
    };
  }
}
