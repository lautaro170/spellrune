import { RUNE_IDS, RUNE_TUNING, type RuneId } from '@spellrune/shared';
import type { PlayerStats } from '../sim/entities.js';

export function hasEquippedRune(
  equipped: readonly (RuneId | null)[],
  runeId: RuneId,
): boolean {
  return equipped.includes(runeId);
}

/**
 * Applies stat-only rune effects in fixed RUNE_IDS declaration order.
 * Cast-time and trigger effects live in the rune registry.
 */
export function applyRuneStatModifiers(
  equipped: readonly (RuneId | null)[],
  stats: PlayerStats,
): void {
  for (const runeId of RUNE_IDS) {
    if (!equipped.includes(runeId)) {
      continue;
    }
    switch (runeId) {
      case 'phase-stride':
        stats.phaseStride = true;
        break;
      case 'long-dash':
        stats.dashDistance *= RUNE_TUNING.longDash.dashDistanceMultiplier;
        break;
      case 'efficient-dash':
        stats.dashStaminaCost *=
          RUNE_TUNING.efficientDash.dashStaminaCostMultiplier;
        stats.dashCooldownSec *=
          RUNE_TUNING.efficientDash.dashCooldownMultiplier;
        break;
      case 'second-wind':
        stats.staminaRegenDelaySec *=
          RUNE_TUNING.secondWind.staminaRegenDelayMultiplier;
        stats.oocDelaySec *= RUNE_TUNING.secondWind.oocDelayMultiplier;
        break;
      case 'hawk-eye':
        stats.visionMultiplier *= RUNE_TUNING.hawkEye.visionMultiplier;
        break;
      case 'vitality-stone':
        stats.maxHp *= RUNE_TUNING.vitalityStone.maxHpMultiplier;
        break;
      case 'magical-mushrooms':
        stats.lmbDamageMultiplier *=
          RUNE_TUNING.magicalMushrooms.lmbDamageMultiplier;
        stats.maxHp *= RUNE_TUNING.magicalMushrooms.maxHpMultiplier;
        stats.lmbCooldownMultiplier *=
          RUNE_TUNING.magicalMushrooms.lmbCooldownMultiplier;
        stats.rmbCooldownMultiplier *=
          RUNE_TUNING.magicalMushrooms.rmbCooldownMultiplier;
        break;
      case 'magical-boots':
        stats.moveSpeed *= RUNE_TUNING.magicalBoots.moveSpeedMultiplier;
        break;
      case 'maniac-wizard':
        stats.lmbCooldownMultiplier *=
          RUNE_TUNING.maniacWizard.lmbCooldownMultiplier;
        stats.rmbCooldownMultiplier *=
          RUNE_TUNING.maniacWizard.rmbCooldownMultiplier;
        stats.dashCooldownSec *= RUNE_TUNING.maniacWizard.dashCooldownMultiplier;
        break;
      case 'glass-archmage':
        stats.maxHp *= RUNE_TUNING.glassArchmage.maxHpMultiplier;
        stats.lmbDamageMultiplier *=
          RUNE_TUNING.glassArchmage.damageMultiplier;
        stats.projectileSizeMultiplier *=
          RUNE_TUNING.glassArchmage.sizeMultiplier;
        break;
      default:
        break;
    }
  }
}
