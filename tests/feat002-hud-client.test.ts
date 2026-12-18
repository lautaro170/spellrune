import { describe, expect, it } from 'vitest';
import {
  LMB_SPELLS,
  LMB_SPELL_IDS,
  RMB_SPELLS,
  RMB_SPELL_IDS,
  RUNE_LIST,
} from '@spellrune/shared';
import {
  estimateServerTime,
  findHoveredGroundRune,
  formatCooldownRemaining,
  getCooldownInfo,
  getRuneTooltip,
  getSpellTooltip,
  positionTooltip,
  type HoverableDrop,
} from '../packages/client/src/ui/hud.js';
import {
  extractSnapshot,
  findLocalPlayer,
  type ClientPlayerState,
  type ClientState,
} from '../packages/client/src/net/state.js';

function mapOf<T>(entries: Record<string, T> = {}): {
  forEach(callback: (value: T, key: string) => void): void;
} {
  return {
    forEach(callback: (value: T, key: string) => void): void {
      for (const [key, value] of Object.entries(entries)) {
        callback(value, key);
      }
    },
  };
}

function playerState(
  overrides: Partial<ClientPlayerState> = {},
): ClientPlayerState {
  return {
    sessionId: 's1',
    x: 100,
    y: 100,
    aimAngle: 0,
    hp: 100,
    maxHp: 100,
    stamina: 100,
    maxStamina: 100,
    visionMultiplier: 1,
    alive: true,
    spawned: true,
    username: 'tester',
    overloaded: false,
    lmbSpellId: 'star-dust',
    rmbSpellId: 'blink',
    lmbReadyAt: 1.5,
    rmbReadyAt: 3.0,
    lmbCooldownSec: 0.35,
    rmbCooldownSec: 10.2,
    rune0: '',
    rune1: '',
    rune2: '',
    rune3: '',
    respawnAt: 0,
    protectedUntil: 0,
    lastProcessedSeq: 0,
    stonesMask: 0,
    dashRemaining: 0,
    dashDirX: 0,
    dashDirY: 0,
    ...overrides,
  };
}

function baseState(overrides: Partial<ClientState> = {}): ClientState {
  return {
    tick: 10,
    simulationTime: 1.0,
    phase: 'playing',
    connectedPlayers: 1,
    countdownSecondsLeft: 0,
    winnerId: 0,
    endReason: '',
    ascensionHolderId: 0,
    ascensionEndsAt: 0,
    archonWarning: false,
    players: mapOf<ClientPlayerState>({ s1: playerState() }),
    projectiles: mapOf(),
    mobs: mapOf(),
    walls: mapOf(),
    drops: mapOf(),
    puddles: mapOf(),
    fuses: mapOf(),
    hooks: mapOf(),
    mobProjectiles: mapOf(),
    stones: { forEach() {} },
    ...overrides,
  };
}

function runeDrop(
  runeId: string,
  x: number,
  y: number,
  radius: number,
  kind = 'rune',
): HoverableDrop {
  return { kind, x, y, radius, runeId };
}

describe('getCooldownInfo', () => {
  it('is inactive with full progress when readyAt <= nowSec', () => {
    expect(getCooldownInfo(1.0, 0.35, 1.0)).toEqual({
      active: false,
      remaining: 0,
      progress: 1,
    });
    expect(getCooldownInfo(0.5, 0.35, 1.0)).toEqual({
      active: false,
      remaining: 0,
      progress: 1,
    });
  });

  it('treats readyAt within 1e-9 of now as inactive', () => {
    const info = getCooldownInfo(1.0 + 5e-10, 0.35, 1.0);
    expect(info.active).toBe(false);
    expect(info.progress).toBe(1);
    expect(Number.isNaN(info.remaining)).toBe(false);
    expect(Number.isNaN(info.progress)).toBe(false);
  });

  it('is active when remaining > 1e-9', () => {
    const info = getCooldownInfo(1.0 + 1e-8, 0.35, 1.0);
    expect(info.active).toBe(true);
    expect(info.remaining).toBeCloseTo(1e-8, 12);
    expect(info.progress).toBeGreaterThan(0.99);
    expect(info.progress).toBeLessThanOrEqual(1);
  });

  it('computes remaining and clamped progress for a 0.35s cast cooldown', () => {
    const castNow = 10.0;
    const readyAt = castNow + 0.35;

    const atCast = getCooldownInfo(readyAt, 0.35, castNow);
    expect(atCast.active).toBe(true);
    expect(atCast.remaining).toBeCloseTo(0.35, 12);
    expect(atCast.progress).toBeCloseTo(0, 12);

    const mid = getCooldownInfo(readyAt, 0.35, castNow + 0.175);
    expect(mid.active).toBe(true);
    expect(mid.remaining).toBeCloseTo(0.175, 12);
    expect(mid.progress).toBeCloseTo(0.5, 12);

    const atReady = getCooldownInfo(readyAt, 0.35, readyAt);
    expect(atReady.active).toBe(false);
    expect(atReady.remaining).toBe(0);
    expect(atReady.progress).toBe(1);
  });

  it('computes Mercury RMB 10.2s cooldown mid-way and clamps', () => {
    const readyAt = 100 + 10.2;
    const mid = getCooldownInfo(readyAt, 10.2, 100 + 5.1);
    expect(mid.active).toBe(true);
    expect(mid.remaining).toBeCloseTo(5.1, 10);
    expect(mid.progress).toBeCloseTo(0.5, 10);

    // now before cast: remaining exceeds duration, progress clamps to 0
    const early = getCooldownInfo(readyAt, 10.2, readyAt - 20.4);
    expect(early.active).toBe(true);
    expect(early.progress).toBe(0);

    // never exceeds 1 or falls below 0
    const past = getCooldownInfo(readyAt, 10.2, readyAt + 1);
    expect(past.progress).toBe(1);
  });

  it('duration 0 with active cooldown yields progress 1 and no NaN', () => {
    const info = getCooldownInfo(2.0, 0, 1.0);
    expect(info.active).toBe(true);
    expect(info.remaining).toBe(1.0);
    expect(info.progress).toBe(1);
    expect(Number.isNaN(info.progress)).toBe(false);
    expect(Number.isNaN(info.remaining)).toBe(false);
  });

  it('never returns NaN for negative duration either', () => {
    const info = getCooldownInfo(2.0, -1, 1.0);
    expect(Number.isNaN(info.progress)).toBe(false);
    expect(Number.isNaN(info.remaining)).toBe(false);
    expect(info.progress).toBeGreaterThanOrEqual(0);
    expect(info.progress).toBeLessThanOrEqual(1);
  });
});

describe('formatCooldownRemaining', () => {
  it('returns 0.0s for zero and negative values', () => {
    expect(formatCooldownRemaining(0)).toBe('0.0s');
    expect(formatCooldownRemaining(-0.5)).toBe('0.0s');
  });

  it('rounds up to tenths', () => {
    expect(formatCooldownRemaining(0.31)).toBe('0.4s');
    expect(formatCooldownRemaining(0.001)).toBe('0.1s');
    expect(formatCooldownRemaining(2.0)).toBe('2.0s');
    expect(formatCooldownRemaining(10.2)).toBe('10.2s');
    expect(formatCooldownRemaining(10.21)).toBe('10.3s');
  });
});

describe('estimateServerTime', () => {
  it('adds elapsedMs/1000 when running', () => {
    expect(estimateServerTime(10, 250, true)).toBeCloseTo(10.25, 12);
    expect(estimateServerTime(10, 1500, true)).toBeCloseTo(11.5, 12);
  });

  it('returns simulationTime when not running', () => {
    expect(estimateServerTime(10, 250, false)).toBe(10);
  });

  it('handles zero and negative elapsed', () => {
    expect(estimateServerTime(10, 0, true)).toBe(10);
    expect(estimateServerTime(10, -500, true)).toBeCloseTo(9.5, 12);
    expect(estimateServerTime(10, -500, false)).toBe(10);
  });
});

describe('findHoveredGroundRune', () => {
  it('returns null when player is null', () => {
    const drop = runeDrop('ricochet', 10, 10, 8);
    expect(findHoveredGroundRune([drop], { x: 10, y: 10 }, null, 96)).toBe(
      null,
    );
  });

  it('accepts swap range boundary 96 and rejects beyond', () => {
    const atBoundary = runeDrop('ricochet', 96, 0, 8);
    const player = { x: 0, y: 0 };
    expect(
      findHoveredGroundRune([atBoundary], { x: 96, y: 0 }, player, 96),
    ).toBe(atBoundary);

    const beyond = runeDrop('ricochet', 96.001, 0, 8);
    expect(findHoveredGroundRune([beyond], { x: 96.001, y: 0 }, player, 96)).toBe(
      null,
    );
  });

  it('uses max(radius, 20) pointer hit radius', () => {
    const small = runeDrop('ricochet', 100, 0, 8);
    const player = { x: 0, y: 0 };
    expect(findHoveredGroundRune([small], { x: 120, y: 0 }, player, 200)).toBe(
      small,
    );
    expect(findHoveredGroundRune([small], { x: 120.001, y: 0 }, player, 200)).toBe(
      null,
    );

    const big = runeDrop('ricochet', 100, 0, 35);
    expect(findHoveredGroundRune([big], { x: 135, y: 0 }, player, 200)).toBe(big);
    expect(findHoveredGroundRune([big], { x: 135.001, y: 0 }, player, 200)).toBe(
      null,
    );
  });

  it('ignores non-rune kinds and empty runeId', () => {
    const player = { x: 0, y: 0 };
    const spark = runeDrop('ricochet', 10, 0, 8, 'spark');
    const stone = runeDrop('ricochet', 10, 0, 8, 'stone');
    const empty = runeDrop('', 10, 0, 8, 'rune');
    expect(
      findHoveredGroundRune([spark, stone, empty], { x: 10, y: 0 }, player, 96),
    ).toBe(null);
  });

  it('selects nearest pointer among in-range runes even if another is nearer player', () => {
    const player = { x: 0, y: 0 };
    const nearPlayer = runeDrop('a', 10, 0, 8);
    const nearPointer = runeDrop('b', 80, 0, 8);
    expect(
      findHoveredGroundRune(
        [nearPlayer, nearPointer],
        { x: 80, y: 0 },
        player,
        96,
      ),
    ).toBe(nearPointer);
  });

  it('ignores out-of-range rune even when it is closer to pointer', () => {
    const player = { x: 0, y: 0 };
    const outOfRange = runeDrop('a', 200, 0, 30); // 200 from player > 96
    const inRange = runeDrop('b', 90, 0, 8); // 90 from player <= 96; pointer dist 10
    expect(
      findHoveredGroundRune(
        [outOfRange, inRange],
        { x: 200, y: 0 },
        player,
        96,
      ),
    ).toBe(null);

    expect(
      findHoveredGroundRune(
        [outOfRange, inRange],
        { x: 190, y: 0 },
        player,
        96,
      ),
    ).toBe(null);

    // pointer near inRange selects it while outOfRange is still ignored
    expect(
      findHoveredGroundRune(
        [outOfRange, inRange],
        { x: 92, y: 0 },
        player,
        96,
      ),
    ).toBe(inRange);
  });
});

describe('tooltips', () => {
  it('returns exact catalog name and non-empty description for every rune', () => {
    for (const rune of RUNE_LIST) {
      const tooltip = getRuneTooltip(rune.id);
      expect(tooltip).not.toBeNull();
      expect(tooltip?.title).toBe(rune.name);
      expect(tooltip?.description).toBe(rune.description);
      expect((tooltip?.description ?? '').trim().length).toBeGreaterThan(0);
    }
  });

  it('returns null for unknown or empty rune id', () => {
    expect(getRuneTooltip('not-a-rune')).toBeNull();
    expect(getRuneTooltip('')).toBeNull();
  });

  it('returns exact catalog name and non-empty description for every LMB/RMB spell', () => {
    for (const id of LMB_SPELL_IDS) {
      const spell = LMB_SPELLS[id];
      expect(spell.name.trim().length).toBeGreaterThan(0);
      expect(spell.description.trim().length).toBeGreaterThan(0);
      const tooltip = getSpellTooltip(id);
      expect(tooltip).toEqual({
        title: spell.name,
        description: spell.description,
      });
    }
    for (const id of RMB_SPELL_IDS) {
      const spell = RMB_SPELLS[id];
      expect(spell.name.trim().length).toBeGreaterThan(0);
      expect(spell.description.trim().length).toBeGreaterThan(0);
      const tooltip = getSpellTooltip(id);
      expect(tooltip).toEqual({
        title: spell.name,
        description: spell.description,
      });
    }
  });

  it('returns null for unknown or empty spell id', () => {
    expect(getSpellTooltip('not-a-spell')).toBeNull();
    expect(getSpellTooltip('')).toBeNull();
  });
});

describe('positionTooltip', () => {
  const size = { width: 100, height: 50 };
  const viewport = { width: 800, height: 600 };

  it('places below-right of pointer normally', () => {
    expect(positionTooltip({ x: 100, y: 100 }, size, viewport, 12)).toEqual({
      x: 114,
      y: 114,
    });
  });

  it('flips left near right edge', () => {
    const pos = positionTooltip({ x: 780, y: 100 }, size, viewport, 12);
    expect(pos.x).toBe(780 - 14 - 100);
    expect(pos.y).toBe(114);
    expect(pos.x + size.width).toBeLessThanOrEqual(viewport.width - 12);
  });

  it('flips up near bottom edge', () => {
    const pos = positionTooltip({ x: 100, y: 590 }, size, viewport, 12);
    expect(pos.y).toBe(590 - 14 - 50);
    expect(pos.x).toBe(114);
    expect(pos.y + size.height).toBeLessThanOrEqual(viewport.height - 12);
  });

  it('clamps within margin for tiny viewport and never goes negative', () => {
    const tiny = { width: 80, height: 60 };
    const pos = positionTooltip({ x: 70, y: 55 }, size, tiny, 12);
    expect(pos.x).toBeGreaterThanOrEqual(12);
    expect(pos.y).toBeGreaterThanOrEqual(12);
    expect(pos.x).toBeLessThanOrEqual(Math.max(12, tiny.width - size.width - 12));
    expect(pos.y).toBeLessThanOrEqual(
      Math.max(12, tiny.height - size.height - 12),
    );

    const far = positionTooltip({ x: 0, y: 0 }, size, tiny, 12);
    expect(far.x).toBeGreaterThanOrEqual(0);
    expect(far.y).toBeGreaterThanOrEqual(0);
    expect(far.x).toBeLessThanOrEqual(tiny.width);
    expect(far.y).toBeLessThanOrEqual(tiny.height);

    const negativePointer = positionTooltip({ x: -50, y: -50 }, size, viewport);
    expect(negativePointer.x).toBeGreaterThanOrEqual(12);
    expect(negativePointer.y).toBeGreaterThanOrEqual(12);
  });
});

describe('extractSnapshot drops runeId mapping', () => {
  it('preserves runeId and geometry for drops including empty runeId', () => {
    const state = baseState({
      drops: mapOf({
        d1: { kind: 'rune', x: 12, y: 34, radius: 8, runeId: 'ricochet' },
        d2: { kind: 'rune', x: 56, y: 78, radius: 9, runeId: '' },
        d3: { kind: 'spark', x: 90, y: 12, radius: 4, runeId: '' },
      }),
    });

    const snapshot = extractSnapshot(state);
    const drops = snapshot.extras?.drops ?? [];
    expect(drops).toHaveLength(3);
    expect(drops[0]).toEqual({
      kind: 'rune',
      x: 12,
      y: 34,
      radius: 8,
      runeId: 'ricochet',
    });
    expect(drops[1]).toEqual({
      kind: 'rune',
      x: 56,
      y: 78,
      radius: 9,
      runeId: '',
    });
    expect(drops[2]).toEqual({
      kind: 'spark',
      x: 90,
      y: 12,
      radius: 4,
      runeId: '',
    });
  });
});

describe('ClientPlayerState cooldown fields', () => {
  it('accepts and exposes cooldown fields via findLocalPlayer', () => {
    const player: ClientPlayerState = playerState({
      lmbReadyAt: 2.25,
      rmbReadyAt: 11.2,
      lmbCooldownSec: 0.35,
      rmbCooldownSec: 10.2,
    });
    const state = baseState({ players: mapOf<ClientPlayerState>({ s1: player }) });
    const found = findLocalPlayer(state, 's1');
    expect(found).not.toBeNull();
    expect(found?.player.lmbReadyAt).toBe(2.25);
    expect(found?.player.rmbReadyAt).toBe(11.2);
    expect(found?.player.lmbCooldownSec).toBe(0.35);
    expect(found?.player.rmbCooldownSec).toBe(10.2);
  });
});
