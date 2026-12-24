import {
  BASE_STATS,
  type ConvexCollider,
  type InputFrame,
  type LmbSpellId,
  type RmbSpellId,
  type RuneId,
  type StoneId,
  type Vec2,
} from '@spellrune/shared';

export const KNOCKBACK_DURATION_SEC = 0.12;

export interface RunicWallSim {
  readonly id: number;
  readonly ownerId: number;
  readonly center: Vec2;
  readonly rotation: number;
  readonly thickness: number;
  readonly expiresAt: number;
  readonly collider: ConvexCollider;
}

export interface HookSim {
  readonly id: number;
  readonly ownerId: number;
  readonly ownerTeamId: number | null;
  x: number;
  y: number;
  vx: number;
  vy: number;
  readonly radius: number;
  distanceTraveled: number;
  alive: boolean;
}

export interface RecallAnchor {
  readonly x: number;
  readonly y: number;
  readonly expiresAt: number;
}

export interface FuseSim {
  readonly id: number;
  readonly ownerId: number;
  readonly ownerTeamId: number | null;
  readonly targetId: number;
  readonly detonateAt: number;
  readonly radius: number;
  readonly damage: number;
}

export interface PuddleSim {
  readonly id: number;
  readonly ownerId: number;
  readonly ownerTeamId: number | null;
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  nextTickAt: number;
  ticksDone: number;
  readonly maxTicks: number;
  readonly tickIntervalSec: number;
  readonly damage: number;
}

export interface CinderFieldSim {
  readonly id: number;
  readonly ownerId: number;
  readonly ownerTeamId: number | null;
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly damage: number;
  nextTickAt: number;
  ticksDone: number;
  readonly maxTicks: number;
  readonly tickIntervalSec: number;
  readonly expiresAt: number;
}

export interface CinderBlastSim {
  readonly id: number;
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly startedAt: number;
  readonly expiresAt: number;
}

export interface StompPulseSim {
  readonly id: number;
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly startedAt: number;
  readonly expiresAt: number;
}

export interface ScheduledGhostCast {
  readonly executeAt: number;
  readonly ownerId: number;
  readonly snapshot: CastSnapshot;
  readonly spawns: readonly Vec2[];
  readonly directions: readonly Vec2[];
}

export type MobKind = 'wisp' | 'warden' | 'archon';
export type MobState = 'idle' | 'chase' | 'telegraph' | 'leashing';

export type MobTelegraphKind =
  | 'wisp-bolt'
  | 'warden-slam'
  | 'archon-nova';

export interface MobSim {
  readonly id: number;
  readonly kind: MobKind;
  x: number;
  y: number;
  readonly homeX: number;
  readonly homeY: number;
  hp: number;
  readonly maxHp: number;
  readonly radius: number;
  readonly moveSpeed: number;
  readonly aggroRadius: number;
  readonly leashRadius: number;
  alive: boolean;
  state: MobState;
  targetId: number | null;
  nextAttackAt: number;
  attackIndex: number;
  telegraphUntil: number | null;
  telegraphKind: MobTelegraphKind | null;
  telegraphDirX: number;
  telegraphDirY: number;
  readonly campId: string | null;
  readonly sanctumIndex: number | null;
  readonly spawnIndex: number;
}

export interface MobProjectileSim {
  readonly id: number;
  readonly ownerMobId: number;
  x: number;
  y: number;
  readonly vx: number;
  readonly vy: number;
  readonly radius: number;
  readonly damage: number;
  readonly maxRange: number;
  distanceTraveled: number;
  alive: boolean;
}

export interface CastSnapshot {
  readonly spellId: LmbSpellId;
  readonly ownerId: number;
  /** Owner's team captured at cast time (null in FFA); FEAT-017. */
  readonly ownerTeamId: number | null;
  readonly damage: number;
  readonly speed: number;
  readonly radius: number;
  readonly maxRange: number;
  readonly knockback: number;
  readonly expiryAoeRadius: number;
  readonly expiryAoeDamage: number;
  readonly detonatesAtMaxRange: boolean;
  readonly castOrigin: Vec2;
  readonly spatialOrigin: Vec2;
  readonly isGhost: boolean;
  readonly spellEater: boolean;
  readonly boomerang: boolean;
  readonly ricochetMaxBounces: number;
  readonly vampiricSpark: boolean;
  readonly magneticPull: boolean;
  readonly stickyFuse: boolean;
  readonly arcaneTrail: boolean;
}

export interface ProjectileSim {
  readonly id: number;
  readonly ownerId: number;
  readonly snapshot: CastSnapshot;
  x: number;
  y: number;
  vx: number;
  vy: number;
  damage: number;
  radius: number;
  distanceTraveled: number;
  bouncesUsed: number;
  bouncesLeft: number;
  returning: boolean;
  trailDistance: number;
  alive: boolean;
  /** Incremented whenever the active collision segment changes. */
  version: number;
}

export type GroundDropKind = 'rune' | 'spark' | 'stone';

export interface GroundDropSim {
  readonly id: number;
  readonly kind: GroundDropKind;
  readonly runeId: RuneId | null;
  readonly stoneId: StoneId | null;
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly expiresAt: number | null;
  /**
   * Self-pickup guard (RULES §5 D24): the player who voluntarily dropped this
   * rune, or null once cleared / for death, PvE, Spark, and Stone drops.
   */
  droppedBy: number | null;
}

export interface PlayerStats {
  maxHp: number;
  maxStamina: number;
  staminaRegenPerSec: number;
  staminaRegenDelaySec: number;
  moveSpeed: number;
  radius: number;
  dashDistance: number;
  dashCooldownSec: number;
  dashStaminaCost: number;
  oocDelaySec: number;
  oocRegenFractionPerSec: number;
  respawnProtectionSec: number;
  lmbDamageMultiplier: number;
  projectileSizeMultiplier: number;
  lmbCooldownMultiplier: number;
  rmbCooldownMultiplier: number;
  visionMultiplier: number;
  phaseStride: boolean;
}

export interface PlayerSim {
  readonly id: number;
  readonly sessionId: string;
  x: number;
  y: number;
  aimAngle: number;
  hp: number;
  maxHp: number;
  stamina: number;
  maxStamina: number;
  alive: boolean;
  /** False until the character enters the arena (first spawn / respawn). */
  spawned: boolean;
  username: string;
  overloaded: boolean;
  /** Squads team index (0..teamCount-1); null in FFA (FEAT-017). */
  teamId: number | null;
  stats: PlayerStats;
  stones: Set<StoneId>;
  runes: Array<RuneId | null>;
  icds: Map<RuneId, number>;
  lastDamageAt: number;
  lastStaminaSpendAt: number;
  dashReadyAt: number;
  /** Distance left in the active swept dash; 0 when not dashing. */
  dashRemaining: number;
  dashDirX: number;
  dashDirY: number;
  /** Speed locked in at dash start (units/sec); 0 when not dashing. */
  dashSpeed: number;
  respawnAt: number | null;
  protectedUntil: number;
  overtimeDeaths: number;
  lmbSpellId: LmbSpellId;
  lmbReadyAt: number;
  lmbCooldownSec: number;
  rmbSpellId: RmbSpellId;
  rmbReadyAt: number;
  rmbCooldownSec: number;
  recallAnchor: RecallAnchor | null;
  counterUntil: number;
  counterInvulnerableUntil: number;
  pullSourceId: number | null;
  pullTimeLeft: number;
  grappleTarget: Vec2 | null;
  lastLmbCastAt: number;
  catalystEmpowered: boolean;
  empowerDamageMultiplier: number;
  empowerSizeMultiplier: number;
  knockbackX: number;
  knockbackY: number;
  knockbackTimeLeft: number;
  inputQueue: InputFrame[];
  lastQueuedSeq: number;
  lastProcessedSeq: number;
  connected: boolean;
}

export function createBaseStats(): PlayerStats {
  return {
    maxHp: BASE_STATS.maxHp,
    maxStamina: BASE_STATS.maxStamina,
    staminaRegenPerSec: BASE_STATS.staminaRegenPerSec,
    staminaRegenDelaySec: BASE_STATS.staminaRegenDelaySec,
    moveSpeed: BASE_STATS.moveSpeed,
    radius: BASE_STATS.radius,
    dashDistance: BASE_STATS.dashDistance,
    dashCooldownSec: BASE_STATS.dashCooldownSec,
    dashStaminaCost: BASE_STATS.dashStaminaCost,
    oocDelaySec: BASE_STATS.oocDelaySec,
    oocRegenFractionPerSec: BASE_STATS.oocRegenFractionPerSec,
    respawnProtectionSec: BASE_STATS.respawnProtectionSec,
    lmbDamageMultiplier: 1,
    projectileSizeMultiplier: 1,
    lmbCooldownMultiplier: 1,
    rmbCooldownMultiplier: 1,
    visionMultiplier: 1,
    phaseStride: false,
  };
}

export function createPlayerSim(
  id: number,
  sessionId: string,
  spawn: Vec2,
): PlayerSim {
  const stats = createBaseStats();
  return {
    id,
    sessionId,
    x: spawn.x,
    y: spawn.y,
    aimAngle: 0,
    hp: stats.maxHp,
    maxHp: stats.maxHp,
    stamina: stats.maxStamina,
    maxStamina: stats.maxStamina,
    alive: true,
    spawned: true,
    username: '',
    overloaded: false,
    teamId: null,
    stats,
    stones: new Set<StoneId>(),
    runes: [null, null, null, null],
    icds: new Map<RuneId, number>(),
    lastDamageAt: -Infinity,
    lastStaminaSpendAt: -Infinity,
    dashReadyAt: 0,
    dashRemaining: 0,
    dashDirX: 0,
    dashDirY: 0,
    dashSpeed: 0,
    respawnAt: null,
    protectedUntil: 0,
    overtimeDeaths: 0,
    lmbSpellId: 'arcane-bolt',
    lmbReadyAt: 0,
    lmbCooldownSec: 0,
    rmbSpellId: 'runic-wall',
    rmbReadyAt: 0,
    rmbCooldownSec: 0,
    recallAnchor: null,
    counterUntil: 0,
    counterInvulnerableUntil: 0,
    pullSourceId: null,
    pullTimeLeft: 0,
    grappleTarget: null,
    lastLmbCastAt: 0,
    catalystEmpowered: false,
    empowerDamageMultiplier: 1,
    empowerSizeMultiplier: 1,
    knockbackX: 0,
    knockbackY: 0,
    knockbackTimeLeft: 0,
    inputQueue: [],
    lastQueuedSeq: -1,
    lastProcessedSeq: -1,
    connected: true,
  };
}
