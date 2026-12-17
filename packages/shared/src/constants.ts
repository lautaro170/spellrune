/**
 * Baseline gameplay and network tuning.
 *
 * These values are deliberately kept in one data-only module. They are
 * "sensitive guesses" for M0/M1 calibration and may change without code
 * changes elsewhere.
 */

export const SIM_TICK_HZ = 30;
export const SIM_DT_SEC = 1 / SIM_TICK_HZ;
export const STATE_PATCH_HZ = 20;

export const MIN_PLAYERS = 8;
export const MAX_PLAYERS = 10;
export const LOBBY_COUNTDOWN_SEC = 10;
export const RECONNECT_WINDOW_SEC = 60;
export const RESULT_HOLD_SEC = 20;

export const MATCH_STANDARD_PHASE_SEC = 10 * 60;
export const ASCENSION_DURATION_SEC = 25;

export const BASE_STATS = {
  maxHp: 100,
  maxStamina: 100,
  staminaRegenPerSec: 28,
  staminaRegenDelaySec: 0.8,
  moveSpeed: 280,
  radius: 20,
  dashDistance: 220,
  dashDurationSec: 0.12,
  dashCooldownSec: 2.2,
  dashStaminaCost: 25,
  oocDelaySec: 6,
  oocRegenFractionPerSec: 0.05,
  killSiphonHpFraction: 0.3,
  killSiphonStaminaFraction: 1,
  respawnStartSec: 3,
  respawnAtOvertimeSec: 8,
  overtimeRespawnStepSec: 5,
  respawnCapSec: 60,
  respawnProtectionSec: 2,
  respawnReuseWindowSec: 20,
  respawnReusePenalty: 300,
} as const;

export const VITALITY_SPARK = {
  hpFraction: 0.35,
  staminaFraction: 1,
  despawnSec: 45,
} as const;

export const WORLD = {
  tileSize: 64,
  designViewportWidth: 1600,
  designViewportHeight: 900,
  designMapScreens: 5,
  sanctumRadiusFactor: 0.65,
  spatialHashCellSize: 160,
  runeSwapRange: 96,
  groundDropDespawnSec: 45,
} as const;

export const BASE_AOI_RADIUS =
  Math.hypot(
    WORLD.designViewportWidth / 2,
    WORLD.designViewportHeight / 2,
  ) + WORLD.spatialHashCellSize;

export const PVE = {
  wispPackSize: 3,
  wispCampRespawnSec: 45,
  wardenRespawnSec: 150,
  wardenUpgradeToTier3Chance: 0.15,
  archonFirstSpawnSec: 150,
  archonRespawnIntervalSec: 180,
  archonWarningSec: 15,
} as const;

export const STONE_BUFFS = {
  sulfurDamageMultiplier: 1.15,
  sulfurSizeMultiplier: 1.15,
  mercuryStaminaRegenMultiplier: 1.25,
  mercuryRmbCooldownMultiplier: 0.85,
  saltMaxHpMultiplier: 1.25,
} as const;

export const COMBAT = {
  counterWindowSec: 0.75,
  counterInvulnerabilitySec: 1.0,
  counterCooldownSec: 8,
  counterBlastRadius: 160,
  counterBlastDamage: 35,
  counterBlastKnockback: 120,
  runicWallDurationSec: 6,
  runicWallCooldownSec: 12,
  runicWallCastRange: 260,
  runicWallLength: 180,
  runicWallThickness: 24,
  recallSigilCooldownSec: 10,
  recallAnchorDurationSec: 8,
  recallRelocationSearchRadius: 200,
  astralHookCooldownSec: 9,
  astralHookRange: 520,
  astralHookSpeed: 900,
  astralHookRadius: 12,
  astralHookPullSpeed: 800,
  astralHookPullStopDistance: 48,
  astralHookPullMaxDurationSec: 0.6,
  astralHookGrappleClearance: 28,
  thinWallMaxThickness: 32,
} as const;
