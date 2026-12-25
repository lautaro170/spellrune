import {
  ASCENSION_DURATION_SEC,
  BASE_STATS,
  COMBAT,
  INPUT_HELD,
  INPUT_PRESSED,
  MATCH_STANDARD_PHASE_SEC,
  RUNES,
  RUNE_IDS,
  SIM_DT_SEC,
  RUNE_TUNING,
  STARTER_MAP,
  STONE_IDS,
  VITALITY_SPARK,
  WORLD,
  add,
  circleIntersectsConvex,
  convexPolygonMinThickness,
  dot,
  ensureCcw,
  findNearestOpenFloor,
  fromAngle,
  isOpenFloor,
  isRuneId,
  moveCircle,
  normalize,
  resolveCircleConvex,
  resolveCircleInsideConvex,
  scale,
  subtract,
  type ConvexCollider,
  type RuneId,
  type InputFrame,
  type LmbSpellId,
  type MapData,
  type MatchEndReason,
  type RmbSpellId,
  type RuneTier,
  type StoneId,
  type Vec2,
} from '@spellrune/shared';
import { explode, tryCastLmb } from '../combat/cast.js';
import { spawnProjectileSet } from '../combat/cast.js';
import { stepHooks } from '../combat/hookSystem.js';
import { stepProjectiles } from '../combat/projectileSystem.js';
import { isSameTeam } from './teams.js';
import {
  runDamageTriggeredHooks,
  runOverloadHooks,
  runRmbCastHooks,
} from '../runes/registry.js';
import { RunePool } from '../match/RunePool.js';
import {
  createPveState,
  handleMobDeath,
  stepPve,
  type PveState,
} from '../pve/PveSystem.js';
import {
  executeRmbCast,
  isRmbFailure,
  resolveRmbCast,
} from '../combat/rmb.js';
import {
  KNOCKBACK_DURATION_SEC,
  createPlayerSim,
  type CastSnapshot,
  type CinderBlastSim,
  type CinderFieldSim,
  type FuseSim,
  type GroundDropKind,
  type GroundDropSim,
  type HookSim,
  type MobProjectileSim,
  type MobSim,
  type PlayerSim,
  type ProjectileSim,
  type PuddleSim,
  type RunicWallSim,
  type ScheduledGhostCast,
  type StompPulseSim,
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
  readonly runePool = new RunePool();
  readonly drops = new Map<number, GroundDropSim>();
  readonly fuses = new Map<number, FuseSim>();
  readonly puddles = new Map<number, PuddleSim>();
  readonly cinderFields = new Map<number, CinderFieldSim>();
  readonly cinderBlasts = new Map<number, CinderBlastSim>();
  readonly stompPulses = new Map<number, StompPulseSim>();
  readonly ghostCasts: ScheduledGhostCast[] = [];
  readonly mobs = new Map<number, MobSim>();
  readonly mobProjectiles = new Map<number, MobProjectileSim>();
  readonly unsealedSanctums = new Set<number>();
  readonly pings: Array<{
    readonly type: string;
    readonly x: number;
    readonly y: number;
    readonly at: number;
  }> = [];
  readonly pve: PveState;

  tick = 0;
  now = 0;
  ascension: { readonly holderId: number; readonly endsAt: number } | null =
    null;
  matchEnded = false;
  /** Set by the room for Squads worlds; FFA worlds keep this false (FEAT-017). */
  squadsMode = false;
  winnerId: number | null = null;
  /** Squads winning team id; null in FFA or when no team won (FEAT-017). */
  winnerTeamId: number | null = null;
  endReason: MatchEndReason | null = null;

  private nextPlayerId = 1;
  private nextProjectileId = 1;
  private nextWallId = 1;
  private nextHookId = 1;
  private nextDropId = 1;
  private nextFuseId = 1;
  private nextPuddleId = 1;
  private nextCinderFieldId = 1;
  private nextCinderBlastId = 1;
  private nextStompPulseId = 1;
  private nextMobId = 1;
  private nextMobProjectileId = 1;
  private wallsVersion = 0;
  private dynamicCache: {
    readonly version: number;
    readonly colliders: readonly ConvexCollider[];
  } | null = null;
  private readonly spawnLastUsedAt = new Map<string, number>();

  constructor(options: WorldOptions = {}) {
    this.mapData = options.mapData ?? STARTER_MAP;
    this.rng = options.rng ?? new SeededRng(options.seed ?? 0x51c0ffee);
    this.pve = createPveState(this);
  }

  addPlayer(
    sessionId: string,
    spawn?: Vec2,
    unspawned = false,
    teamId: number | null = null,
  ): PlayerSim {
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
    player.teamId = teamId;
    player.lastProcessedSeq = -1;
    if (unspawned) {
      // Holds a live seat but is not yet active in the arena (RULES §3.5).
      player.alive = false;
      player.spawned = false;
      player.respawnAt = null;
      player.protectedUntil = 0;
    }
    this.players.set(id, player);
    return player;
  }

  /** Adds a seated player who enters `playing` unspawned (RULES §3.5). */
  addUnspawnedPlayer(
    sessionId: string,
    teamId: number | null = null,
  ): PlayerSim {
    return this.addPlayer(sessionId, undefined, true, teamId);
  }

  /**
   * Manual revive / first-spawn request (RULES §3.2, §3.4, §3.5). Returns
   * false without changing state when the player is not eligible.
   */
  revivePlayer(playerId: number): boolean {
    const player = this.players.get(playerId);
    if (
      player === undefined ||
      !player.connected ||
      this.matchEnded ||
      player.alive
    ) {
      return false;
    }
    if (!player.spawned) {
      this.respawnPlayer(player);
      return true;
    }
    if (
      player.respawnAt === null ||
      this.now + TIME_EPSILON < player.respawnAt
    ) {
      return false;
    }
    this.respawnPlayer(player);
    return true;
  }

  mustGetPlayer(playerId: number): PlayerSim {
    const player = this.players.get(playerId);
    if (player === undefined) {
      throw new Error(`Unknown player ${playerId}`);
    }
    return player;
  }

  removePlayer(playerId: number): void {
    const player = this.players.get(playerId);
    if (player !== undefined) {
      player.grappleTarget = null;
      this.clearDash(player);
      this.returnEquippedRunes(player);
    }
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

  allocateMobId(): number {
    const id = this.nextMobId;
    this.nextMobId += 1;
    return id;
  }

  allocateMobProjectileId(): number {
    const id = this.nextMobProjectileId;
    this.nextMobProjectileId += 1;
    return id;
  }

  /** Applies player/other damage to a mob; returns HP actually removed. */
  applyDamageToMob(
    mobId: number,
    amount: number,
    sourceId?: number,
    _kind: string = 'direct',
  ): number {
    const mob = this.mobs.get(mobId);
    if (mob === undefined || !mob.alive || amount <= 0) {
      return 0;
    }
    const before = mob.hp;
    mob.hp = roundGameValue(Math.max(0, before - amount));
    if (mob.hp <= 0) {
      mob.hp = 0;
      mob.alive = false;
      mob.targetId = null;
      mob.state = 'idle';
      mob.telegraphUntil = null;
      mob.telegraphKind = null;
      handleMobDeath(this, mob, sourceId);
    }
    const actualDamage = roundGameValue(before - mob.hp);
    if (actualDamage > 0 && sourceId !== undefined && sourceId >= 0) {
      runDamageTriggeredHooks(this, sourceId, actualDamage);
    }
    return actualDamage;
  }

  explodeMobAttack(attack: {
    readonly x: number;
    readonly y: number;
    readonly radius: number;
    readonly damage: number;
  }): void {
    explode(this, -1, { x: attack.x, y: attack.y }, attack.radius, attack.damage);
  }

  setLmbSpell(playerId: number, spellId: LmbSpellId): void {
    this.mustGetPlayer(playerId).lmbSpellId = spellId;
  }

  setRmbSpell(playerId: number, spellId: RmbSpellId): void {
    this.mustGetPlayer(playerId).rmbSpellId = spellId;
  }

  /**
   * Changes the player's loadout while dead or unspawned; locked while alive
   * and after match end (RULES §2.1). Returns false when rejected.
   */
  setLoadout(
    playerId: number,
    lmbSpellId: LmbSpellId,
    rmbSpellId: RmbSpellId,
  ): boolean {
    const player = this.players.get(playerId);
    if (player === undefined || player.alive || this.matchEnded) {
      return false;
    }
    player.lmbSpellId = lmbSpellId;
    player.rmbSpellId = rmbSpellId;
    return true;
  }

  /**
   * Test-room only: directly overwrites the player's four rune slots without
   * consulting the rune pool or the alive lock, then recomputes derived stats.
   * Rejects malformed, unknown, or duplicate slot arrays without mutating
   * state. Never used by normal matches.
   */
  setTestRunes(playerId: number, runes: readonly (RuneId | null)[]): boolean {
    const player = this.players.get(playerId);
    if (player === undefined || runes.length !== 4) {
      return false;
    }
    const seen = new Set<RuneId>();
    for (const runeId of runes) {
      if (runeId === null) {
        continue;
      }
      if (!isRuneId(runeId) || seen.has(runeId)) {
        return false;
      }
      seen.add(runeId);
    }
    player.runes = [
      runes[0] ?? null,
      runes[1] ?? null,
      runes[2] ?? null,
      runes[3] ?? null,
    ];
    recomputeStats(player);
    return true;
  }

  /**
   * Test-room only: clears equipped rune slots without touching the rune pool
   * (test-only runes are applied outside pool ownership) and recomputes stats.
   */
  clearTestRunes(playerId: number): void {
    const player = this.players.get(playerId);
    if (player === undefined) {
      return;
    }
    player.runes = [null, null, null, null];
    recomputeStats(player);
  }

  /** Sets the synced username while dead or unspawned; locked while alive. */
  setUsername(playerId: number, username: string): boolean {
    const player = this.players.get(playerId);
    if (player === undefined || player.alive || this.matchEnded) {
      return false;
    }
    player.username = username;
    return true;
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
      player.teamId,
    );
    return true;
  }

  enqueueInput(playerId: number, frame: InputFrame): boolean {
    const player = this.mustGetPlayer(playerId);
    if (!player.connected || frame.seq <= player.lastQueuedSeq) {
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
          slotKey: frame.slotKey ?? newest.slotKey,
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

  // -------------------------------------------------------------------------
  // Rune ownership, drops, and pickups
  // -------------------------------------------------------------------------

  allocateDropId(): number {
    const id = this.nextDropId;
    this.nextDropId += 1;
    return id;
  }

  // -------------------------------------------------------------------------
  // Philosopher's Stone, Ascension, match end, and disconnect/eliminate
  // -------------------------------------------------------------------------

  unsealStone(sanctumIndex: number, position: Vec2): GroundDropSim | null {
    const stoneId = STONE_IDS[sanctumIndex];
    if (stoneId === undefined || this.unsealedSanctums.has(sanctumIndex)) {
      return null;
    }
    this.unsealedSanctums.add(sanctumIndex);
    const dropId = this.allocateDropId();
    return this.createDrop(
      dropId,
      'stone',
      null,
      stoneId,
      position,
      16,
      null,
    );
  }

  private isAllThreeStones(player: PlayerSim): boolean {
    return STONE_IDS.every((stoneId) => player.stones.has(stoneId));
  }

  private startAscensionIfEligible(player: PlayerSim): void {
    if (
      player.alive &&
      this.ascension === null &&
      this.isAllThreeStones(player)
    ) {
      this.ascension = {
        holderId: player.id,
        endsAt: this.now + ASCENSION_DURATION_SEC,
      };
    }
  }

  private dropCarriedStones(player: PlayerSim): void {
    const carried = STONE_IDS.filter((stoneId) => player.stones.has(stoneId));
    if (carried.length === 0) {
      return;
    }
    if (this.ascension?.holderId === player.id) {
      this.ascension = null;
    }
    for (const stoneId of carried) {
      player.stones.delete(stoneId);
    }
    recomputeStats(player);

    const deathPosition: Vec2 = { x: player.x, y: player.y };
    const dynamic = this.dynamicColliders();
    if (carried.length === STONE_IDS.length) {
      const baseAngle = this.rng.next() * Math.PI * 2;
      const scatterRadius = 140;
      const searchRadius = 240;
      carried.forEach((stoneId, index) => {
        const nominal = add(
          deathPosition,
          fromAngle(baseAngle + (index * Math.PI * 2) / 3, scatterRadius),
        );
        const landing =
          findNearestOpenFloor(this.mapData, nominal, 16, dynamic, {
            maxDistance: searchRadius,
            step: 8,
          }) ??
          findNearestOpenFloor(this.mapData, deathPosition, 16, dynamic, {
            maxDistance: 220,
            step: 8,
          }) ??
          deathPosition;
        const dropId = this.allocateDropId();
        this.createDrop(dropId, 'stone', null, stoneId, landing, 16, null);
      });
      return;
    }

    for (const stoneId of carried) {
      const dropId = this.allocateDropId();
      this.createDrop(dropId, 'stone', null, stoneId, deathPosition, 16, null);
    }
  }

  /**
   * Voluntary Stone drop (RULES §5/§6, ADR-006): drops every carried Stone
   * piece at the player's centre as normal Stone drops with the self-pickup
   * guard (`droppedBy` = player id). Cancels active Ascension if the player is
   * its holder. Returns false (no-op) if the player is missing, dead,
   * unspawned, or carries no Stone piece.
   */
  dropCarriedStonesVoluntary(playerId: number): boolean {
    const player = this.players.get(playerId);
    if (
      player === undefined ||
      !player.alive ||
      !player.spawned ||
      player.stones.size === 0
    ) {
      return false;
    }
    const carried = STONE_IDS.filter((stoneId) => player.stones.has(stoneId));
    if (carried.length === 0) {
      return false;
    }
    if (this.ascension?.holderId === player.id) {
      this.ascension = null;
    }
    for (const stoneId of carried) {
      player.stones.delete(stoneId);
    }
    recomputeStats(player);

    const position: Vec2 = { x: player.x, y: player.y };
    for (const stoneId of carried) {
      const dropId = this.allocateDropId();
      this.createDrop(
        dropId,
        'stone',
        null,
        stoneId,
        position,
        16,
        null,
        player.id,
      );
    }
    return true;
  }

  private evaluateAscension(): void {
    if (this.matchEnded || this.ascension === null) {
      return;
    }
    const holder = this.players.get(this.ascension.holderId);
    if (
      holder === undefined ||
      !holder.alive ||
      !this.isAllThreeStones(holder)
    ) {
      this.ascension = null;
      return;
    }
    if (this.now + TIME_EPSILON >= this.ascension.endsAt) {
      this.endMatch(holder.id, 'ascension', holder.teamId);
    }
  }

  endMatch(
    winnerId: number | null,
    reason: MatchEndReason,
    winnerTeamId: number | null = null,
  ): void {
    if (this.matchEnded) {
      return;
    }
    this.matchEnded = true;
    this.winnerId = winnerId;
    this.winnerTeamId = winnerTeamId;
    this.endReason = reason;
  }

  /**
   * Clears in-flight combat/PvE entities when a match ends (RULES §1/§8.1).
   * Also resets the PvE archon warning (state + event ping) so the ended
   * banner cannot retain an "ARCHON INCOMING" warning. `unsealedSanctums` is
   * deliberately kept so ground Stones do not flip back to sealed during the
   * result hold.
   */
  clearTransientEntities(): void {
    const hadWalls = this.runicWalls.size > 0;
    this.pve.archonWarned = false;
    this.pings.length = 0;
    this.projectiles.clear();
    this.runicWalls.clear();
    this.hooks.clear();
    this.fuses.clear();
    this.puddles.clear();
    this.cinderFields.clear();
    this.cinderBlasts.clear();
    this.stompPulses.clear();
    this.ghostCasts.length = 0;
    this.drops.clear();
    this.mobProjectiles.clear();
    this.mobs.clear();
    if (hadWalls) {
      this.wallsVersion += 1;
      this.dynamicCache = null;
    }
  }

  /**
   * Ends the match once only one live side remains. A seat in its reconnect
   * window still counts as live. Squads is decided explicitly (`squadsMode`
   * from the room, or any player carrying a team id) so FFA 'last-connected'
   * never leaks into a Squads world.
   * - FFA: at most one live seat remains -> that seat wins as
   *   'last-connected', or 'no-players' when empty.
   * - Squads: at most one distinct team with a live seat remains ->
   *   'last-team' with `winnerTeamId` set (and `winnerId` null), or
   *   'no-players' when no live team remains. Null-team leftovers are ignored
   *   while a team is alive and never win.
   * Returns true when this call ended the match.
   */
  evaluateConnectionEnd(): boolean {
    if (this.matchEnded) {
      return false;
    }
    const live = [...this.players.values()];
    const squads =
      this.squadsMode || live.some((player) => player.teamId !== null);
    if (squads) {
      const liveTeams = new Set<number>();
      for (const player of live) {
        if (player.teamId !== null) {
          liveTeams.add(player.teamId);
        }
      }
      if (liveTeams.size > 1) {
        return false;
      }
      if (liveTeams.size === 1) {
        const winningTeam = liveTeams.values().next().value ?? null;
        this.endMatch(null, 'last-team', winningTeam);
        return true;
      }
      this.endMatch(null, 'no-players');
      return true;
    }
    if (live.length <= 1) {
      const winner = live[0]?.id ?? null;
      this.endMatch(winner, winner === null ? 'no-players' : 'last-connected');
      return true;
    }
    return false;
  }

  /** Disconnect runs the normal death pipeline immediately, keeping the seat. */
  disconnectPlayer(playerId: number): void {
    const player = this.players.get(playerId);
    if (player === undefined) {
      return;
    }
    player.connected = false;
    player.counterUntil = 0;
    player.counterInvulnerableUntil = 0;
    player.pullSourceId = null;
    player.pullTimeLeft = 0;
    player.grappleTarget = null;
    this.clearDash(player);
    if (player.alive) {
      player.hp = 0;
      this.killPlayer(player);
    }
    player.inputQueue = [];
    player.lastProcessedSeq = Math.max(
      player.lastProcessedSeq,
      player.lastQueuedSeq,
    );
  }

  reconnectPlayer(playerId: number): boolean {
    const player = this.players.get(playerId);
    if (player === undefined || player.connected) {
      return false;
    }
    player.connected = true;
    return true;
  }

  /** Removes a seat for good (disconnect window expiry or consented leave). */
  eliminatePlayer(playerId: number): void {
    const player = this.players.get(playerId);
    if (player === undefined) {
      return;
    }
    player.connected = false;
    if (player.alive) {
      player.hp = 0;
      this.killPlayer(player);
    }
    this.removePlayer(playerId);
  }

  // -------------------------------------------------------------------------
  // Tier 2/3 rune runtime entities: Ghost casts, Sticky Fuse, Arcane Trail
  // -------------------------------------------------------------------------

  scheduleGhostCast(cast: ScheduledGhostCast): void {
    this.ghostCasts.push(cast);
  }

  attachFuse(
    ownerId: number,
    targetId: number,
    radius: number,
    damage: number,
    delaySec: number,
    ownerTeamId: number | null = null,
  ): void {
    const id = this.nextFuseId;
    this.nextFuseId += 1;
    this.fuses.set(id, {
      id,
      ownerId,
      ownerTeamId,
      targetId,
      detonateAt: this.now + delaySec,
      radius,
      damage,
    });
  }

  spawnPuddle(
    ownerId: number,
    position: Vec2,
    ownerTeamId: number | null = null,
  ): PuddleSim {
    const id = this.nextPuddleId;
    this.nextPuddleId += 1;
    const tuning = RUNE_TUNING.arcaneTrail;
    const puddle: PuddleSim = {
      id,
      ownerId,
      ownerTeamId,
      x: position.x,
      y: position.y,
      radius: tuning.puddleRadius,
      nextTickAt: this.now + tuning.tickIntervalSec,
      ticksDone: 0,
      maxTicks: tuning.maxTicksPerPuddle,
      tickIntervalSec: tuning.tickIntervalSec,
      damage: tuning.tickDamage,
    };
    this.puddles.set(id, puddle);
    return puddle;
  }

  /**
   * Records a Cinder Bomb detonation: the transient explosion visual plus the
   * lingering Hazard field. Centralized so every detonation path (direct hit,
   * wall expiry, max range, Boomerang return) produces both exactly once.
   */
  spawnCinderDetonation(
    ownerId: number,
    point: Vec2,
    snapshot: CastSnapshot,
  ): CinderFieldSim {
    const blastId = this.nextCinderBlastId;
    this.nextCinderBlastId += 1;
    this.cinderBlasts.set(blastId, {
      id: blastId,
      x: point.x,
      y: point.y,
      radius: snapshot.expiryAoeRadius,
      startedAt: this.now,
      expiresAt: this.now + COMBAT.cinderBlastVisualSec,
    });

    const fieldId = this.nextCinderFieldId;
    this.nextCinderFieldId += 1;
    const field: CinderFieldSim = {
      id: fieldId,
      ownerId,
      ownerTeamId: snapshot.ownerTeamId,
      x: point.x,
      y: point.y,
      radius: snapshot.expiryAoeRadius,
      damage: roundGameValue(
        snapshot.expiryAoeDamage / COMBAT.cinderFieldDamageDivisor,
      ),
      nextTickAt: this.now + COMBAT.cinderFieldTickIntervalSec,
      ticksDone: 0,
      maxTicks: COMBAT.cinderFieldMaxTicks,
      tickIntervalSec: COMBAT.cinderFieldTickIntervalSec,
      expiresAt: this.now + COMBAT.cinderFieldDurationSec,
    };
    this.cinderFields.set(fieldId, field);
    return field;
  }

  /**
   * Records a Star Dust cast shockwave visual. Only the original LMB cast
   * calls this (scheduled Ghost copies never spawn an extra pulse).
   */
  spawnStompPulse(point: Vec2, radius: number): StompPulseSim {
    const id = this.nextStompPulseId;
    this.nextStompPulseId += 1;
    const pulse: StompPulseSim = {
      id,
      x: point.x,
      y: point.y,
      radius,
      startedAt: this.now,
      expiresAt: this.now + COMBAT.stompPulseVisualSec,
    };
    this.stompPulses.set(id, pulse);
    return pulse;
  }

  private processDueGhostCasts(): void {
    if (this.ghostCasts.length === 0) {
      return;
    }
    const remaining: ScheduledGhostCast[] = [];
    for (const cast of this.ghostCasts) {
      if (this.now + TIME_EPSILON >= cast.executeAt) {
        spawnProjectileSet(this, cast.snapshot, cast.spawns, cast.directions);
      } else {
        remaining.push(cast);
      }
    }
    this.ghostCasts.splice(0, this.ghostCasts.length, ...remaining);
  }

  private processFuses(): void {
    const ordered = [...this.fuses.values()].sort((a, b) => a.id - b.id);
    for (const fuse of ordered) {
      if (this.now + TIME_EPSILON < fuse.detonateAt) {
        continue;
      }
      this.fuses.delete(fuse.id);
      const target = this.players.get(fuse.targetId);
      if (target !== undefined && target.alive) {
        explode(
          this,
          fuse.ownerId,
          { x: target.x, y: target.y },
          fuse.radius,
          fuse.damage,
          0,
          fuse.ownerTeamId,
        );
      }
    }
  }

  private removeFusesTargeting(playerId: number): void {
    for (const [fuseId, fuse] of this.fuses) {
      if (fuse.targetId === playerId) {
        this.fuses.delete(fuseId);
      }
    }
  }

  private tickPuddles(): void {
    if (this.puddles.size === 0 && this.cinderFields.size === 0) {
      return;
    }
    const applied = new Set<string>();
    const orderedPuddles = [...this.puddles.values()].sort(
      (a, b) => a.id - b.id,
    );
    const orderedFields = [...this.cinderFields.values()].sort(
      (a, b) => a.id - b.id,
    );
    const orderedPlayers = [...this.players.values()]
      .filter((player) => player.alive)
      .sort((a, b) => a.id - b.id);
    const orderedMobs = [...this.mobs.values()]
      .filter((mob) => mob.alive)
      .sort((a, b) => a.id - b.id);

    const applyHazardTick = (
      ownerId: number,
      ownerTeamId: number | null,
      x: number,
      y: number,
      radius: number,
      damage: number,
    ): void => {
      for (const target of orderedPlayers) {
        if (target.id === ownerId || !target.alive) continue;
        if (this.isImmune(target)) continue;
        if (isSameTeam(ownerTeamId, target.teamId)) continue;
        const distance = Math.hypot(target.x - x, target.y - y);
        if (distance > radius + target.stats.radius + TIME_EPSILON) {
          continue;
        }
        const stackKey = `${ownerId}:${target.id}`;
        if (applied.has(stackKey)) {
          continue;
        }
        applied.add(stackKey);
        this.applyDamage(target.id, damage, ownerId, 'hazard');
      }
      for (const mob of orderedMobs) {
        if (!mob.alive) continue;
        const distance = Math.hypot(mob.x - x, mob.y - y);
        if (distance > radius + mob.radius + TIME_EPSILON) {
          continue;
        }
        const stackKey = `${ownerId}:mob:${mob.id}`;
        if (applied.has(stackKey)) {
          continue;
        }
        applied.add(stackKey);
        this.applyDamageToMob(mob.id, damage, ownerId, 'hazard');
      }
    };

    for (const puddle of orderedPuddles) {
      while (
        puddle.ticksDone < puddle.maxTicks &&
        puddle.nextTickAt <= this.now + TIME_EPSILON
      ) {
        puddle.ticksDone += 1;
        puddle.nextTickAt += puddle.tickIntervalSec;
        applyHazardTick(
          puddle.ownerId,
          puddle.ownerTeamId,
          puddle.x,
          puddle.y,
          puddle.radius,
          puddle.damage,
        );
      }
    }

    for (const field of orderedFields) {
      while (
        field.ticksDone < field.maxTicks &&
        field.nextTickAt <= this.now + TIME_EPSILON
      ) {
        field.ticksDone += 1;
        field.nextTickAt += field.tickIntervalSec;
        applyHazardTick(
          field.ownerId,
          field.ownerTeamId,
          field.x,
          field.y,
          field.radius,
          field.damage,
        );
      }
    }

    for (const [puddleId, puddle] of this.puddles) {
      if (puddle.ticksDone >= puddle.maxTicks) {
        this.puddles.delete(puddleId);
      }
    }
    for (const [fieldId, field] of this.cinderFields) {
      if (field.ticksDone >= field.maxTicks) {
        this.cinderFields.delete(fieldId);
      }
    }
  }

  private createDrop(
    id: number,
    kind: GroundDropKind,
    runeId: RuneId | null,
    stoneId: StoneId | null,
    position: Vec2,
    radius: number,
    expiresAt: number | null,
    droppedBy: number | null = null,
  ): GroundDropSim {
    const safe =
      findNearestOpenFloor(
        this.mapData,
        position,
        radius,
        this.dynamicColliders(),
      ) ?? position;
    const drop: GroundDropSim = {
      id,
      kind,
      runeId,
      stoneId,
      x: safe.x,
      y: safe.y,
      radius,
      expiresAt,
      droppedBy,
    };
    this.drops.set(id, drop);
    return drop;
  }

  /** Equips an available rune directly (loadout/tests). */
  grantRune(playerId: number, runeId: RuneId, slot?: number): boolean {
    const player = this.mustGetPlayer(playerId);
    const index =
      slot ?? player.runes.findIndex((equipped) => equipped === null);
    if (
      index < 0 ||
      index > 3 ||
      player.runes[index] !== null ||
      player.runes.includes(runeId)
    ) {
      return false;
    }
    if (!this.runePool.equipAvailable(runeId, player.id)) {
      return false;
    }
    player.runes[index] = runeId;
    recomputeStats(player);
    return true;
  }

  returnEquippedRunes(player: PlayerSim): void {
    let changed = false;
    for (let slot = 0; slot < player.runes.length; slot += 1) {
      const runeId = player.runes[slot];
      if (runeId === null || runeId === undefined) continue;
      if (this.runePool.returnEquipped(runeId, player.id)) {
        player.runes[slot] = null;
        changed = true;
      }
    }
    if (changed) {
      recomputeStats(player);
    }
  }

  /**
   * Moves one equipped rune from the player to a ground drop. `droppedBy`
   * arms the self-pickup guard for a voluntary drop; death drops omit it.
   */
  dropEquippedRune(
    player: PlayerSim,
    runeId: RuneId,
    position: Vec2,
    droppedBy: number | null = null,
  ): GroundDropSim | null {
    const slot = player.runes.indexOf(runeId);
    if (slot < 0) {
      return null;
    }
    const dropId = this.allocateDropId();
    if (!this.runePool.moveEquippedToGround(runeId, player.id, dropId)) {
      return null;
    }
    player.runes[slot] = null;
    recomputeStats(player);
    const drop = this.createDrop(
      dropId,
      'rune',
      runeId,
      null,
      position,
      12,
      this.now + WORLD.groundDropDespawnSec,
      droppedBy,
    );
    return drop;
  }

  spawnSparkDrop(position: Vec2): GroundDropSim {
    const dropId = this.allocateDropId();
    return this.createDrop(
      dropId,
      'spark',
      null,
      null,
      position,
      10,
      this.now + VITALITY_SPARK.despawnSec,
    );
  }

  /**
   * PvE-generated drop: claims a uniformly random available rune of the
   * requested tier (RUNE_IDS order), or produces a Vitality Spark if empty.
   */
  spawnGeneratedDrop(tier: RuneTier, position: Vec2): GroundDropSim {
    const available = this.runePool.availableOfTier(tier);
    if (available.length === 0) {
      return this.spawnSparkDrop(position);
    }
    const runeId = this.rng.pick(available);
    const dropId = this.allocateDropId();
    if (!this.runePool.moveToGroundFromAvailable(runeId, dropId)) {
      return this.spawnSparkDrop(position);
    }
    return this.createDrop(
      dropId,
      'rune',
      runeId,
      null,
      position,
      12,
      this.now + WORLD.groundDropDespawnSec,
    );
  }

  private dropDeathRewards(victim: PlayerSim, killer?: PlayerSim): void {
    const deathPosition: Vec2 = { x: victim.x, y: victim.y };
    const equipped = RUNE_IDS.filter((runeId) =>
      victim.runes.includes(runeId),
    );
    if (equipped.length === 0) {
      this.spawnSparkDrop(deathPosition);
      return;
    }

    let chosen: RuneId;
    if (
      killer !== undefined &&
      killer.id !== victim.id &&
      killer.runes.includes('lucky-charm')
    ) {
      const highestTier = Math.max(
        ...equipped.map((runeId) => RUNES[runeId].tier),
      );
      const tied = equipped.filter(
        (runeId) => RUNES[runeId].tier === highestTier,
      );
      chosen = this.rng.pick(tied);
    } else {
      chosen = this.rng.pick(equipped);
    }
    this.dropEquippedRune(victim, chosen, deathPosition);
  }

  private expireDrops(): void {
    for (const [dropId, drop] of this.drops) {
      if (
        drop.expiresAt === null ||
        this.now + TIME_EPSILON < drop.expiresAt
      ) {
        continue;
      }
      if (
        drop.kind === 'rune' &&
        drop.runeId !== null &&
        this.runePool.dissolveGroundDrop(drop.runeId, dropId)
      ) {
        this.drops.delete(dropId);
      } else if (drop.kind === 'spark') {
        this.drops.delete(dropId);
      }
    }
  }

  /**
   * D24 self-pickup guard: a voluntary drop keeps its guard while the dropper
   * overlaps its pickup radius and clears permanently once the dropper's
   * centre is farther than player.radius + drop.radius. Resolved before the
   * pickup loop so both happen deterministically in the consequences phase.
   */
  private clearSelfPickupGuards(): void {
    const orderedDrops = [...this.drops.values()].sort((a, b) => a.id - b.id);
    for (const drop of orderedDrops) {
      if (drop.droppedBy === null) {
        continue;
      }
      const dropper = this.players.get(drop.droppedBy);
      if (dropper === undefined) {
        drop.droppedBy = null;
        continue;
      }
      const distance = Math.hypot(dropper.x - drop.x, dropper.y - drop.y);
      if (distance > dropper.stats.radius + drop.radius + TIME_EPSILON) {
        drop.droppedBy = null;
      }
    }
  }

  private processPickups(): void {
    this.clearSelfPickupGuards();
    const orderedDrops = [...this.drops.values()].sort((a, b) => a.id - b.id);
    const orderedPlayers = [...this.players.values()]
      .filter((player) => player.alive)
      .sort((a, b) => a.id - b.id);

    for (const drop of orderedDrops) {
      if (!this.drops.has(drop.id)) {
        continue;
      }
      for (const player of orderedPlayers) {
        if (drop.droppedBy === player.id) {
          continue;
        }
        const distance = Math.hypot(player.x - drop.x, player.y - drop.y);
        if (distance > player.stats.radius + drop.radius + TIME_EPSILON) {
          continue;
        }
        if (drop.kind === 'stone') {
          if (drop.stoneId === null || player.stones.has(drop.stoneId)) {
            continue;
          }
          player.stones.add(drop.stoneId);
          this.drops.delete(drop.id);
          recomputeStats(player);
          this.startAscensionIfEligible(player);
          break;
        }
        if (drop.kind === 'rune') {
          if (drop.runeId === null) break;
          const slot = player.runes.findIndex((rune) => rune === null);
          if (slot < 0) continue;
          if (
            !this.runePool.equipFromGround(
              drop.runeId,
              drop.id,
              player.id,
            )
          ) {
            break;
          }
          player.runes[slot] = drop.runeId;
          this.drops.delete(drop.id);
          recomputeStats(player);
          break;
        }
        // Vitality Spark consumable.
        player.hp = Math.min(
          player.maxHp,
          roundGameValue(
            player.hp + player.maxHp * VITALITY_SPARK.hpFraction,
          ),
        );
        if (player.hp >= player.maxHp - TIME_EPSILON) {
          player.hp = player.maxHp;
        }
        player.stamina = player.maxStamina;
        player.overloaded = false;
        player.lastStaminaSpendAt = -Infinity;
        this.drops.delete(drop.id);
        break;
      }
    }
  }

  /**
   * Rune drop input (RULES §5): drops the rune in `slotIndex` at the player's
   * centre. Only valid while alive, spawned, and the slot holds a rune;
   * otherwise a no-op. Allowed while protected, Overloaded, grappled, or
   * pulled; not a cast, so no cooldown and no protection/timer side effects.
   */
  private dropRuneFromSlot(player: PlayerSim, slotIndex: number): boolean {
    if (!player.alive || !player.spawned) {
      return false;
    }
    if (!Number.isInteger(slotIndex) || slotIndex < 0 || slotIndex > 3) {
      return false;
    }
    const runeId = player.runes[slotIndex];
    if (runeId === null || runeId === undefined) {
      return false;
    }
    return (
      this.dropEquippedRune(
        player,
        runeId,
        { x: player.x, y: player.y },
        player.id,
      ) !== null
    );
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
    const actualDamage = roundGameValue(before - target.hp);
    if (
      actualDamage > 0 &&
      (kind === 'explosion' || kind === 'hazard') &&
      sourceId !== undefined &&
      sourceId >= 0 &&
      sourceId !== targetId
    ) {
      runDamageTriggeredHooks(this, sourceId, actualDamage);
    }
    return actualDamage;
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
    if (this.matchEnded) {
      return;
    }

    // 1. Clock and timers.
    this.tick += 1;
    this.now = this.tick * SIM_DT_SEC;
    this.expireTimedObjects();
    this.expireDrops();
    this.processDueGhostCasts();
    this.processFuses();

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
    this.tickPuddles();
    stepPve(this);

    // 6. Consequences: pickups and Ascension. Revive/respawn is request-driven
    // (World.revivePlayer), never automatic.
    this.processPickups();
    this.evaluateAscension();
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
    for (const [blastId, blast] of this.cinderBlasts) {
      if (this.now + TIME_EPSILON >= blast.expiresAt) {
        this.cinderBlasts.delete(blastId);
      }
    }
    for (const [pulseId, pulse] of this.stompPulses) {
      if (this.now + TIME_EPSILON >= pulse.expiresAt) {
        this.stompPulses.delete(pulseId);
      }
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
    let slotKey: number | null = null;
    let castTarget: Vec2 = {
      x: player.x + fromAngle(player.aimAngle).x * 100,
      y: player.y + fromAngle(player.aimAngle).y * 100,
    };

    if (frame !== undefined) {
      player.lastProcessedSeq = frame.seq;
      moveX = frame.moveX;
      moveY = frame.moveY;
      slotKey = frame.slotKey;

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
    const grappled = this.updateGrapple(player);
    const movementSuppressed = pulled || grappled;
    this.updateKnockback(player);

    const moveLength = Math.hypot(moveX, moveY);
    let direction: Vec2 | null = null;
    let dashDirection: Vec2 | null = null;
    if (moveLength > 1e-9) {
      const factor = moveLength > 1 ? 1 / moveLength : 1;
      direction = { x: moveX * factor, y: moveY * factor };
      // Dashing uses the full unit direction even for fractional analog input.
      dashDirection = { x: moveX / moveLength, y: moveY / moveLength };
    }

    if (movementSuppressed && player.dashRemaining > TIME_EPSILON) {
      // Grapple/pull displacement takes over; the remaining dash is cancelled.
      this.clearDash(player);
    }

    const canStartDash =
      !movementSuppressed &&
      wantsDash &&
      player.dashRemaining <= TIME_EPSILON &&
      !player.overloaded &&
      player.stamina > TIME_EPSILON &&
      this.now + TIME_EPSILON >= player.dashReadyAt;

    if (canStartDash) {
      this.performDash(player, dashDirection);
    }

    if (
      !movementSuppressed &&
      player.dashRemaining > TIME_EPSILON
    ) {
      this.updateDash(player);
    } else if (!movementSuppressed && !canStartDash && direction !== null) {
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
      tryCastLmb(this, player, castTarget);
    }
    if (wantsRmb) {
      const plan = resolveRmbCast(this, player, castTarget);
      if (!isRmbFailure(plan) && executeRmbCast(this, plan)) {
        runRmbCastHooks(this, player);
      }
    }
    if (slotKey !== null) {
      this.dropRuneFromSlot(player, slotKey);
    }
  }

  /** Starts a swept, tick-based pull of the caster toward a grapple point. */
  startGrapple(playerId: number, destination: Vec2): void {
    const player = this.players.get(playerId);
    if (player === undefined || !player.alive) {
      return;
    }
    player.grappleTarget = { x: destination.x, y: destination.y };
  }

  private updateGrapple(player: PlayerSim): boolean {
    const target = player.grappleTarget;
    if (target === null) {
      return false;
    }
    const dx = target.x - player.x;
    const dy = target.y - player.y;
    const distance = Math.hypot(dx, dy);
    if (distance <= TIME_EPSILON) {
      player.grappleTarget = null;
      return true;
    }

    const intended = Math.min(
      COMBAT.astralHookGrappleSpeed * SIM_DT_SEC,
      distance,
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
    if (distance - intended <= TIME_EPSILON) {
      player.grappleTarget = null;
    } else if (movedDistance < intended - 1e-4) {
      player.grappleTarget = null;
    }
    return true;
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
    const direction = moveDirection ?? fromAngle(player.aimAngle);
    this.spendStamina(player, player.stats.dashStaminaCost);
    player.dashReadyAt = this.now + player.stats.dashCooldownSec;

    // Offensive actions drop respawn protection immediately.
    if (this.now < player.protectedUntil) {
      player.protectedUntil = this.now;
    }

    player.dashDirX = direction.x;
    player.dashDirY = direction.y;
    player.dashRemaining = player.stats.dashDistance;
    player.dashSpeed = player.stats.dashDistance / BASE_STATS.dashDurationSec;
  }

  /** Advances an active dash by one swept tick along its locked direction. */
  private updateDash(player: PlayerSim): boolean {
    if (player.dashRemaining <= TIME_EPSILON) {
      this.clearDash(player);
      return false;
    }
    const direction = { x: player.dashDirX, y: player.dashDirY };
    const speed = player.dashSpeed;
    const intended = Math.min(speed * SIM_DT_SEC, player.dashRemaining);
    const radius = player.stats.radius;
    const from = { x: player.x, y: player.y };

    if (player.stats.phaseStride) {
      this.movePhaseStride(player, direction, intended, from);
    } else {
      const moved = moveCircle(
        this.mapData,
        from,
        { x: direction.x * intended, y: direction.y * intended },
        radius,
        this.dynamicColliders(),
      );
      player.x = moved.position.x;
      player.y = moved.position.y;
    }

    const movedDistance = Math.hypot(
      player.x - from.x,
      player.y - from.y,
    );
    if (movedDistance < intended - 1e-4) {
      this.clearDash(player);
      return true;
    }

    // A Phase Stride wall-clearance push can move farther than the tick's
    // intended step; charge the actual distance so total dash displacement
    // cannot inflate.
    const consumed = movedDistance > intended ? movedDistance : intended;
    player.dashRemaining -= consumed;
    if (player.dashRemaining <= TIME_EPSILON) {
      this.clearDash(player);
    }
    return true;
  }

  private movePhaseStride(
    player: PlayerSim,
    direction: Vec2,
    distance: number,
    from: Vec2,
  ): void {
    const radius = player.stats.radius;
    const delta = {
      x: direction.x * distance,
      y: direction.y * distance,
    };
    const thinLimit = RUNE_TUNING.phaseStride.thinWallMaxThickness;
    const blockingStatic: ConvexCollider[] = [];
    const ignoredColliders: ConvexCollider[] = [];
    for (const collider of this.mapData.colliders) {
      if (convexPolygonMinThickness(collider.vertices) <= thinLimit + 1e-6) {
        ignoredColliders.push({
          ...collider,
          vertices: ensureCcw(collider.vertices),
        });
      } else {
        blockingStatic.push(collider);
      }
    }
    for (const wall of this.runicWalls.values()) {
      ignoredColliders.push({
        ...wall.collider,
        vertices: ensureCcw(wall.collider.vertices),
      });
    }

    let position = moveCircle(
      { bounds: this.mapData.bounds, colliders: blockingStatic },
      from,
      delta,
      radius,
    ).position;

    // Exit any overlapping ignored thin/Runic collider through its nearest
    // forward-facing clearance plane so a shallow contact cannot lurch far.
    const dashDirection = normalize(direction);
    for (const ignored of ignoredColliders) {
      position = this.exitPhaseStrideCollider(
        position,
        radius,
        ignored,
        dashDirection,
      );
    }

    // Stay inside the arena boundary after any far-edge push.
    const clamped = resolveCircleInsideConvex(
      position,
      radius,
      this.mapData.bounds,
    );
    position = clamped.position;
    if (
      !isOpenFloor(
        this.mapData,
        position,
        radius,
        this.dynamicColliders(),
      ) ||
      ignoredColliders.some((ignored) =>
        circleIntersectsConvex(position, radius, ignored.vertices),
      )
    ) {
      const rescued = findNearestOpenFloor(
        this.mapData,
        position,
        radius,
        this.dynamicColliders(),
        { maxDistance: 512, step: 8 },
      );
      if (rescued !== null) {
        position = rescued;
      }
    }

    player.x = position.x;
    player.y = position.y;
  }

  /**
   * Bounded Phase Stride exit: push the circle out through the forward-facing
   * edge that clears the polygon with the smallest push. Falls back to the
   * nearest valid exit when no single edge plane is clear.
   */
  private exitPhaseStrideCollider(
    position: Vec2,
    radius: number,
    collider: ConvexCollider,
    direction: Vec2,
  ): Vec2 {
    const polygon = collider.vertices;
    if (!circleIntersectsConvex(position, radius, polygon)) {
      return position;
    }

    const clearance = radius + 1e-4;
    const candidates: Array<{ readonly position: Vec2; readonly push: number }> =
      [];
    for (let i = 0; i < polygon.length; i += 1) {
      const a = polygon[i];
      const b = polygon[(i + 1) % polygon.length];
      if (a === undefined || b === undefined) {
        continue;
      }
      const edge = subtract(b, a);
      const outward = normalize({ x: edge.y, y: -edge.x });
      if (dot(outward, direction) <= 1e-9) {
        continue;
      }
      const signedDistance = dot(subtract(position, a), outward);
      const push = clearance - signedDistance;
      if (push <= 0) {
        continue;
      }
      candidates.push({
        position: add(position, scale(outward, push)),
        push,
      });
    }
    candidates.sort((left, right) => left.push - right.push);
    for (const candidate of candidates) {
      if (!circleIntersectsConvex(candidate.position, radius, polygon)) {
        return candidate.position;
      }
    }

    // Nearest valid exit; the caller's open-floor rescue catches any residual
    // overlap.
    return resolveCircleConvex(position, radius, polygon).position;
  }

  private clearDash(player: PlayerSim): void {
    player.dashRemaining = 0;
    player.dashDirX = 0;
    player.dashDirY = 0;
    player.dashSpeed = 0;
  }

  spendStamina(player: PlayerSim, cost: number): void {
    player.lastStaminaSpendAt = this.now;
    player.stamina = roundGameValue(player.stamina - cost);
    if (player.stamina < 0) {
      player.stamina = 0;
      if (!player.overloaded) {
        player.overloaded = true;
        runOverloadHooks(this, player);
      }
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
    player.grappleTarget = null;
    player.catalystEmpowered = false;
    player.empowerDamageMultiplier = 1;
    player.empowerSizeMultiplier = 1;
    player.knockbackX = 0;
    player.knockbackY = 0;
    player.knockbackTimeLeft = 0;
    this.clearDash(player);
    player.inputQueue = [];
    player.lastProcessedSeq = Math.max(
      player.lastProcessedSeq,
      player.lastQueuedSeq,
    );
    this.removeFusesTargeting(player.id);

    const killer =
      sourceId !== undefined && sourceId !== player.id
        ? this.players.get(sourceId)
        : undefined;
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
    this.dropDeathRewards(player, killer);
    this.dropCarriedStones(player);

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
    recomputeStats(player);
    const spawn = this.chooseRespawnPoint(player);
    player.x = spawn.position.x;
    player.y = spawn.position.y;
    if (spawn.anchorId !== null) {
      this.spawnLastUsedAt.set(spawn.anchorId, this.now);
    }
    player.spawned = true;
    player.alive = true;
    player.hp = player.maxHp;
    player.stamina = player.maxStamina;
    player.overloaded = false;
    player.respawnAt = null;
    player.lastDamageAt = this.now;
    player.lastStaminaSpendAt = -Infinity;
    player.dashReadyAt = this.now;
    player.recallAnchor = null;
    player.counterUntil = 0;
    player.counterInvulnerableUntil = 0;
    player.pullSourceId = null;
    player.pullTimeLeft = 0;
    player.grappleTarget = null;
    player.lastLmbCastAt = this.now;
    player.catalystEmpowered = false;
    player.empowerDamageMultiplier = 1;
    player.empowerSizeMultiplier = 1;
    player.knockbackX = 0;
    player.knockbackY = 0;
    player.knockbackTimeLeft = 0;
    this.clearDash(player);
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
      (candidate) =>
        candidate.alive &&
        candidate.id !== player.id &&
        !isSameTeam(player.teamId, candidate.teamId),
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
