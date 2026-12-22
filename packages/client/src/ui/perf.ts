import { formatCooldownRemaining, type CooldownInfo } from './hud.js';

/** Time-based throttle for periodic UI work such as the minimap redraw. */
export class IntervalThrottle {
  private lastMs: number | null = null;

  constructor(private readonly intervalMs: number) {}

  shouldRun(nowMs: number): boolean {
    if (this.lastMs !== null && nowMs - this.lastMs < this.intervalMs) {
      return false;
    }
    this.lastMs = nowMs;
    return true;
  }

  reset(): void {
    this.lastMs = null;
  }
}

export interface FixedStepResult {
  readonly ticks: number;
  readonly accumulator: number;
}

const DEFAULT_MAX_TICKS_PER_FRAME = 2;
// Fraction of one step kept as backlog after capping (strictly below a step).
const MAX_BACKLOG_FRACTION = 0.999999;

/**
 * Advances a fixed-step accumulator by one rendered frame with bounded
 * catch-up: up to `maxTicksPerFrame` (default 2) fixed steps run per frame so
 * clients below 30 fps can still sustain ~30 input frames/s, while excess
 * backlog from a long stall is capped below one step so it can never burst.
 */
export function advanceFixedStep(
  accumulator: number,
  deltaSeconds: number,
  stepSeconds: number,
  maxTicksPerFrame: number = DEFAULT_MAX_TICKS_PER_FRAME,
): FixedStepResult {
  if (!(Number.isFinite(stepSeconds) && stepSeconds > 0)) {
    return { ticks: 0, accumulator: 0 };
  }
  const safeAccumulator =
    Number.isFinite(accumulator) && accumulator > 0 ? accumulator : 0;
  const safeDelta =
    Number.isFinite(deltaSeconds) && deltaSeconds > 0 ? deltaSeconds : 0;
  const maxTicks =
    Number.isFinite(maxTicksPerFrame) && maxTicksPerFrame >= 1
      ? Math.floor(maxTicksPerFrame)
      : 1;

  let total = safeAccumulator + safeDelta;
  let ticks = 0;
  while (total >= stepSeconds && ticks < maxTicks) {
    total -= stepSeconds;
    ticks += 1;
  }
  if (total >= stepSeconds) {
    total = stepSeconds * MAX_BACKLOG_FRACTION;
  }
  return { ticks, accumulator: total };
}

/** Quantizes a [0, 1] cooldown progress to whole-percent steps. */
export function quantizePercent(progress: number): number {
  const clamped = Math.max(
    0,
    Math.min(1, Number.isFinite(progress) ? progress : 0),
  );
  return Math.round(clamped * 100);
}

export interface SpellBoxCooldownState {
  readonly active: boolean;
  readonly heightPercent: number;
  readonly timerHidden: boolean;
  readonly timerText: string;
}

/** Desired cooldown DOM state for a spell box, quantized for cheap comparisons. */
export function spellBoxCooldownState(
  cooldown: CooldownInfo | null,
): SpellBoxCooldownState {
  if (cooldown === null || !cooldown.active) {
    return {
      active: false,
      heightPercent: 0,
      timerHidden: true,
      timerText: '',
    };
  }
  return {
    active: true,
    heightPercent: quantizePercent(cooldown.progress),
    timerHidden: false,
    timerText: formatCooldownRemaining(cooldown.remaining),
  };
}

export interface GroundTooltipEligibility {
  readonly overlayVisible: boolean;
  readonly targetSpawned: boolean;
  readonly targetAlive: boolean;
  readonly pointerOverInteractiveHud: boolean;
}

/** Ground rune tooltips only show while alive/spawned and not over HUD chrome. */
export function isGroundTooltipEligible(
  state: GroundTooltipEligibility,
): boolean {
  return (
    !state.overlayVisible &&
    state.targetSpawned &&
    state.targetAlive &&
    !state.pointerOverInteractiveHud
  );
}

/** Tracks whether the pointer is over interactive HUD chrome (cached, no hit-test). */
export class PointerOverHudState {
  private over = false;

  get isOver(): boolean {
    return this.over;
  }

  update(over: boolean): boolean {
    if (this.over === over) {
      return false;
    }
    this.over = over;
    return true;
  }
}
