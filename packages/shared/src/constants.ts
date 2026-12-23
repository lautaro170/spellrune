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
export const USERNAME_MAX_LENGTH = 20;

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

export const RUNE_TUNING = {
  boomerangArc: { returnSpeedMultiplier: 1.0 },
  ricochet: { maxBounces: 2, damageBonusPerBounce: 0.2 },
  phaseStride: { thinWallMaxThickness: 32 },
  vampiricSpark: { healFraction: 0.1 },
  longDash: { dashDistanceMultiplier: 1.4 },
  efficientDash: {
    dashStaminaCostMultiplier: 0.5,
    dashCooldownMultiplier: 0.5,
  },
  snipersLens: {
    speedMultiplier: 1.4,
    rangeMultiplier: 1.4,
    radiusMultiplier: 0.75,
  },
  heavyShot: {
    speedMultiplier: 0.75,
    damageMultiplier: 1.2,
    knockbackMultiplier: 1.5,
  },
  secondWind: {
    staminaRegenDelayMultiplier: 0.5,
    oocDelayMultiplier: 0.5,
  },
  hawkEye: { visionMultiplier: 1.25 },
  vitalityStone: { maxHpMultiplier: 2.0 },
  magicalMushrooms: {
    lmbDamageMultiplier: 1.2,
    maxHpMultiplier: 1.2,
    lmbCooldownMultiplier: 0.8,
    rmbCooldownMultiplier: 0.8,
  },
  magicalBoots: { moveSpeedMultiplier: 1.3 },
  triFork: {
    extraProjectiles: 2,
    damageMultiplier: 0.6,
    minFanSpreadRadians: 0.35,
  },
  ghostShot: { delaySec: 0.5, damageMultiplier: 0.5 },
  volatileOverload: { radius: 160, damage: 25 },
  magneticPull: { turnRateRadPerSec: 2.0 },
  stickyFuse: {
    icdSec: 3.0,
    fuseDelaySec: 1.2,
    explosionRadius: 100,
    explosionDamage: 25,
  },
  arcaneTrail: {
    dropSpacingUnits: 90,
    puddleRadius: 45,
    puddleDurationSec: 2.0,
    tickIntervalSec: 0.5,
    tickDamage: 6,
    maxTicksPerPuddle: 4,
  },
  catalystSurge: {
    staminaRestoreFraction: 0.5,
    damageMultiplier: 1.3,
    sizeMultiplier: 1.2,
  },
  overcharge: {
    idleSec: 1.5,
    damageMultiplier: 1.5,
    sizeMultiplier: 1.5,
  },
  maniacWizard: {
    lmbCooldownMultiplier: 0.5,
    rmbCooldownMultiplier: 0.5,
    dashCooldownMultiplier: 0.5,
  },
  glassArchmage: {
    maxHpMultiplier: 0.5,
    damageMultiplier: 2.0,
    sizeMultiplier: 2.0,
  },
  mirrorWorld: {
    openFloorSearchRadius: 300,
    cursorEpsilonUnits: 4,
  },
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
  wisp: {
    maxHp: 60,
    radius: 14,
    moveSpeed: 150,
    aggroRadius: 420,
    leashRadius: 380,
    boltDamage: 10,
    boltSpeed: 420,
    boltRadius: 8,
    boltMaxRange: 460,
    attackCooldownSec: 1.8,
    telegraphSec: 0.45,
  },
  warden: {
    maxHp: 400,
    radius: 34,
    moveSpeed: 170,
    aggroRadius: 520,
    leashRadius: 520,
    firstAttackDelaySec: 1.0,
    ringCount: 10,
    ringDamage: 12,
    ringSpeed: 360,
    ringRadius: 10,
    ringMaxRange: 420,
    ringCooldownSec: 3.5,
    dashTelegraphSec: 0.8,
    dashDistance: 300,
    slamRadius: 110,
    slamDamage: 22,
    dashSlamCooldownSec: 5.0,
  },
  archon: {
    maxHp: 900,
    radius: 44,
    moveSpeed: 140,
    aggroRadius: 700,
    leashRadius: 700,
    firstAttackDelaySec: 1.0,
    volleyCount: 5,
    volleySpreadRad: 0.6,
    volleyDamage: 14,
    volleySpeed: 420,
    volleyRadius: 10,
    volleyMaxRange: 560,
    volleyCooldownSec: 2.5,
    novaTelegraphSec: 1.0,
    novaRadius: 160,
    novaDamage: 24,
    novaCooldownSec: 6.0,
  },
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
  astralHookGrappleSpeed: 800,
  thinWallMaxThickness: 32,
  cinderFieldDurationSec: 1.0,
  cinderFieldTickIntervalSec: 0.5,
  cinderFieldMaxTicks: 2,
  cinderFieldDamageDivisor: 2,
  cinderBlastVisualSec: 0.4,
  stompPulseVisualSec: 0.35,
} as const;
