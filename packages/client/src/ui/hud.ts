import { LMB_SPELLS, RMB_SPELLS, RUNE_LIST } from '@spellrune/shared';

export interface HoverableDrop {
  kind: string;
  x: number;
  y: number;
  radius: number;
  runeId: string;
}

export interface Point {
  x: number;
  y: number;
}

export interface CooldownInfo {
  active: boolean;
  remaining: number;
  progress: number;
}

export interface TooltipInfo {
  title: string;
  description: string;
}

export interface DropStoneCandidate {
  readonly spawned: boolean;
  readonly alive: boolean;
  readonly stonesMask: number;
}

/** HUD Drop Stone button visibility (RULES §5 / ADR-006 §5). */
export function shouldShowDropStoneButton(
  testMode: boolean,
  phase: string,
  player: DropStoneCandidate | null,
): boolean {
  if (testMode) return false;
  if (phase !== 'playing' && phase !== 'overtime') return false;
  if (player === null || !player.spawned || !player.alive) return false;
  return (player.stonesMask & 0b111) !== 0;
}

const COOLDOWN_EPSILON = 1e-9;
const TOOLTIP_OFFSET_PX = 14;
const RUNE_HOVER_MIN_RADIUS = 20;

const SPELL_LIST = [
  ...Object.values(LMB_SPELLS),
  ...Object.values(RMB_SPELLS),
];

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function getCooldownInfo(
  readyAt: number,
  durationSec: number,
  nowSec: number,
): CooldownInfo {
  const difference = readyAt - nowSec;
  const active = difference > COOLDOWN_EPSILON;
  const remaining = Math.max(0, difference);
  const progress = clamp(
    active && durationSec > 0 ? 1 - remaining / durationSec : 1,
    0,
    1,
  );
  return { active, remaining, progress };
}

export function estimateServerTime(
  simulationTime: number,
  elapsedMsSinceState: number,
  running: boolean,
): number {
  return running ? simulationTime + elapsedMsSinceState / 1000 : simulationTime;
}

export function formatCooldownRemaining(remainingSec: number): string {
  if (remainingSec <= 0) {
    return '0.0s';
  }
  const tenths = Math.ceil(remainingSec * 10) / 10;
  return `${tenths.toFixed(1)}s`;
}

export function findHoveredGroundRune(
  drops: readonly HoverableDrop[],
  pointerWorld: Point,
): HoverableDrop | null {
  let best: HoverableDrop | null = null;
  let bestPointerDistance = Number.POSITIVE_INFINITY;
  for (const drop of drops) {
    if (drop.kind !== 'rune' || drop.runeId.length === 0) {
      continue;
    }
    const pointerDistance = Math.hypot(
      drop.x - pointerWorld.x,
      drop.y - pointerWorld.y,
    );
    if (pointerDistance > Math.max(drop.radius, RUNE_HOVER_MIN_RADIUS)) {
      continue;
    }
    if (pointerDistance < bestPointerDistance) {
      best = drop;
      bestPointerDistance = pointerDistance;
    }
  }
  return best;
}

export function getRuneTooltip(runeId: string): TooltipInfo | null {
  const rune = RUNE_LIST.find((candidate) => candidate.id === runeId);
  if (rune === undefined) {
    return null;
  }
  return { title: rune.name, description: rune.description };
}

export function getSpellTooltip(spellId: string): TooltipInfo | null {
  const spell = SPELL_LIST.find((candidate) => candidate.id === spellId);
  if (spell === undefined) {
    return null;
  }
  return { title: spell.name, description: spell.description };
}

export function positionTooltip(
  pointer: Point,
  tooltipSize: { width: number; height: number },
  viewport: { width: number; height: number },
  margin = 12,
): Point {
  let x = pointer.x + TOOLTIP_OFFSET_PX;
  let y = pointer.y + TOOLTIP_OFFSET_PX;
  if (x + tooltipSize.width > viewport.width - margin) {
    x = pointer.x - TOOLTIP_OFFSET_PX - tooltipSize.width;
  }
  if (y + tooltipSize.height > viewport.height - margin) {
    y = pointer.y - TOOLTIP_OFFSET_PX - tooltipSize.height;
  }
  const maxX = Math.max(margin, viewport.width - tooltipSize.width - margin);
  const maxY = Math.max(margin, viewport.height - tooltipSize.height - margin);
  return {
    x: clamp(x, margin, maxX),
    y: clamp(y, margin, maxY),
  };
}
