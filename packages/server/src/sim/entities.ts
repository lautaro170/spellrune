import {
  BASE_STATS,
  type InputFrame,
  type RuneId,
  type StoneId,
  type Vec2,
} from '@spellrune/shared';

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
  rmbCooldownMultiplier: number;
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
  overloaded: boolean;
  stats: PlayerStats;
  stones: Set<StoneId>;
  runes: Array<RuneId | null>;
  icds: Map<RuneId, number>;
  lastDamageAt: number;
  lastStaminaSpendAt: number;
  dashReadyAt: number;
  respawnAt: number | null;
  protectedUntil: number;
  overtimeDeaths: number;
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
    rmbCooldownMultiplier: 1,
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
    overloaded: false,
    stats,
    stones: new Set<StoneId>(),
    runes: [null, null, null, null],
    icds: new Map<RuneId, number>(),
    lastDamageAt: -Infinity,
    lastStaminaSpendAt: -Infinity,
    dashReadyAt: 0,
    respawnAt: null,
    protectedUntil: 0,
    overtimeDeaths: 0,
    inputQueue: [],
    lastQueuedSeq: -1,
    lastProcessedSeq: -1,
    connected: true,
  };
}
