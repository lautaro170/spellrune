import { BASE_STATS, STONE_BUFFS, STONE_IDS } from '@spellrune/shared';
import { applyRuneStatModifiers } from '../runes/statEffects.js';
import { createBaseStats, type PlayerSim, type PlayerStats } from './entities.js';

export const STAT_PRECISION = 1e6;

export function roundGameValue(value: number): number {
  return Math.round(value * STAT_PRECISION) / STAT_PRECISION;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Recomputes all derived stats from base values, Stone pieces, and (in later
 * milestones) equipped runes. Current HP scales to preserve its percentage.
 * When Max HP does not change, current HP is left byte-for-byte untouched to
 * guarantee zero drift across repeated recomputations.
 */
export function recomputeStats(player: PlayerSim): void {
  const previousMaxHp = player.maxHp;
  const previousMaxStamina = player.maxStamina;
  const hpFraction =
    previousMaxHp > 0 ? clamp(player.hp / previousMaxHp, 0, 1) : 1;
  const staminaFraction =
    previousMaxStamina > 0
      ? clamp(player.stamina / previousMaxStamina, 0, 1)
      : 1;

  const stats: PlayerStats = createBaseStats();

  for (const stoneId of STONE_IDS) {
    if (!player.stones.has(stoneId)) {
      continue;
    }
    if (stoneId === 'sulfur') {
      stats.lmbDamageMultiplier *= STONE_BUFFS.sulfurDamageMultiplier;
      stats.projectileSizeMultiplier *= STONE_BUFFS.sulfurSizeMultiplier;
    } else if (stoneId === 'mercury') {
      stats.staminaRegenPerSec *= STONE_BUFFS.mercuryStaminaRegenMultiplier;
      stats.rmbCooldownMultiplier *= STONE_BUFFS.mercuryRmbCooldownMultiplier;
    } else if (stoneId === 'salt') {
      stats.maxHp *= STONE_BUFFS.saltMaxHpMultiplier;
    }
  }

  applyRuneStatModifiers(player.runes, stats);

  stats.maxHp = roundGameValue(stats.maxHp);
  stats.maxStamina = roundGameValue(stats.maxStamina);
  stats.staminaRegenPerSec = roundGameValue(stats.staminaRegenPerSec);
  stats.moveSpeed = roundGameValue(stats.moveSpeed);
  stats.dashDistance = roundGameValue(stats.dashDistance);
  stats.dashCooldownSec = roundGameValue(stats.dashCooldownSec);
  stats.dashStaminaCost = roundGameValue(stats.dashStaminaCost);
  stats.staminaRegenDelaySec = roundGameValue(stats.staminaRegenDelaySec);
  stats.oocDelaySec = roundGameValue(stats.oocDelaySec);
  stats.lmbDamageMultiplier = roundGameValue(stats.lmbDamageMultiplier);
  stats.projectileSizeMultiplier = roundGameValue(
    stats.projectileSizeMultiplier,
  );
  stats.lmbCooldownMultiplier = roundGameValue(stats.lmbCooldownMultiplier);
  stats.rmbCooldownMultiplier = roundGameValue(stats.rmbCooldownMultiplier);
  stats.visionMultiplier = roundGameValue(stats.visionMultiplier);

  player.stats = stats;
  player.maxHp = stats.maxHp;
  player.maxStamina = stats.maxStamina;

  if (previousMaxHp === stats.maxHp) {
    player.hp = roundGameValue(player.hp);
  } else {
    player.hp = roundGameValue(hpFraction * stats.maxHp);
  }

  if (previousMaxStamina === stats.maxStamina) {
    player.stamina = roundGameValue(player.stamina);
  } else {
    player.stamina = roundGameValue(staminaFraction * stats.maxStamina);
  }

  if (player.hp >= player.maxHp - 1e-9 && player.hp > 0) {
    player.hp = player.maxHp;
  }
  if (player.stamina >= player.maxStamina - 1e-9) {
    player.stamina = player.maxStamina;
  }
  if (player.overloaded && player.stamina >= player.maxStamina - 1e-9) {
    player.overloaded = false;
  }
}

/** Convenience used by tests and effect code before the full combat pipeline. */
export function fullHeal(player: PlayerSim): void {
  player.hp = player.maxHp;
  player.stamina = player.maxStamina;
  player.overloaded = false;
}

export function resetRegenTimers(player: PlayerSim, now: number): void {
  player.lastDamageAt = now;
  player.lastStaminaSpendAt = -Infinity;
  player.overloaded = false;
  player.stamina = player.maxStamina;
  player.hp = player.maxHp;
}

// Keep an explicit reference so future rune modifier tables can share the
// same base without duplicating constants.
export const SIM_BASE_HP = BASE_STATS.maxHp;
