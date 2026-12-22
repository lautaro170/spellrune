import { describe, expect, it } from 'vitest';
import {
  BASE_STATS,
  INPUT_PRESSED,
  RUNES,
  RUNE_IDS,
  RUNE_TUNING,
  STARTER_MAP,
  isRuneId,
  isValidTestRunesMessage,
  type InputFrame,
  type MapData,
  type RuneId,
} from '@spellrune/shared';
import { World } from '../sim/World.js';

const OPEN_MAP: MapData = {
  ...STARTER_MAP,
  colliders: [],
  camps: [],
  sanctums: [],
};

function input(seq: number, overrides: Partial<InputFrame> = {}): InputFrame {
  return {
    seq,
    heldMask: 0,
    pressedMask: 0,
    moveX: 0,
    moveY: 0,
    aimX: 0,
    aimY: 0,
    swapSlot: null,
    ...overrides,
  };
}

function pressLmb(seq: number, aimX: number, aimY: number): InputFrame {
  return input(seq, { pressedMask: INPUT_PRESSED.LMB, aimX, aimY });
}

function pressRmb(seq: number, aimX: number, aimY: number): InputFrame {
  return input(seq, { pressedMask: INPUT_PRESSED.RMB, aimX, aimY });
}

describe('FEAT-009 stat-only runes', () => {
  it('registers the four runes in catalog order, tuning, and test-room validation', () => {
    const expected: readonly (readonly [RuneId, string, 1 | 2])[] = [
      ['vitality-stone', 'Vitality Stone', 1],
      ['magical-mushrooms', 'Magical Mushrooms', 1],
      ['magical-boots', 'Magical Boots', 1],
      ['maniac-wizard', 'Maniac Wizard', 2],
    ];
    for (const [id, name, tier] of expected) {
      expect(RUNES[id].name).toBe(name);
      expect(RUNES[id].tier).toBe(tier);
      expect(RUNES[id].description.trim().length).toBeGreaterThan(0);
      expect(isRuneId(id)).toBe(true);
      expect(
        isValidTestRunesMessage({ runes: [id, null, null, null] }),
      ).toBe(true);
    }

    const hawkIndex = RUNE_IDS.indexOf('hawk-eye');
    expect(RUNE_IDS.slice(hawkIndex + 1, hawkIndex + 4)).toEqual([
      'vitality-stone',
      'magical-mushrooms',
      'magical-boots',
    ]);
    const overchargeIndex = RUNE_IDS.indexOf('overcharge');
    expect(RUNE_IDS[overchargeIndex + 1]).toBe('maniac-wizard');
    expect(RUNE_IDS[overchargeIndex + 2]).toBe('glass-archmage');

    expect(RUNE_TUNING.vitalityStone.maxHpMultiplier).toBe(2);
    expect(RUNE_TUNING.magicalMushrooms).toEqual({
      lmbDamageMultiplier: 1.2,
      maxHpMultiplier: 1.2,
      lmbCooldownMultiplier: 0.8,
      rmbCooldownMultiplier: 0.8,
    });
    expect(RUNE_TUNING.magicalBoots.moveSpeedMultiplier).toBe(1.3);
    expect(RUNE_TUNING.maniacWizard).toEqual({
      lmbCooldownMultiplier: 0.5,
      rmbCooldownMultiplier: 0.5,
      dashCooldownMultiplier: 0.5,
    });
  });

  it('applies and reverses each rune’s stat and cooldown modifiers', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const player = world.addPlayer('p', { x: 0, y: 0 });
    expect(player.stats.moveSpeed).toBe(280);
    expect(player.stats.lmbCooldownMultiplier).toBe(1);

    expect(world.grantRune(player.id, 'vitality-stone')).toBe(true);
    expect(player.maxHp).toBe(200);
    expect(player.stats.maxHp).toBe(200);
    expect(player.hp).toBe(200);
    world.returnEquippedRunes(player);
    expect(player.maxHp).toBe(100);

    expect(world.grantRune(player.id, 'magical-mushrooms')).toBe(true);
    expect(player.stats.lmbDamageMultiplier).toBeCloseTo(1.2, 6);
    expect(player.stats.maxHp).toBe(120);
    expect(player.stats.lmbCooldownMultiplier).toBeCloseTo(0.8, 6);
    expect(player.stats.rmbCooldownMultiplier).toBeCloseTo(0.8, 6);
    expect(player.stats.dashCooldownSec).toBe(BASE_STATS.dashCooldownSec);
    expect(player.stats.moveSpeed).toBe(280);
    world.returnEquippedRunes(player);

    expect(world.grantRune(player.id, 'magical-boots')).toBe(true);
    expect(player.stats.moveSpeed).toBe(364);
    world.returnEquippedRunes(player);
    expect(player.stats.moveSpeed).toBe(280);

    expect(world.grantRune(player.id, 'maniac-wizard')).toBe(true);
    expect(player.stats.lmbCooldownMultiplier).toBeCloseTo(0.5, 6);
    expect(player.stats.rmbCooldownMultiplier).toBeCloseTo(0.5, 6);
    expect(player.stats.dashCooldownSec).toBeCloseTo(
      BASE_STATS.dashCooldownSec * 0.5,
      6,
    );
    world.returnEquippedRunes(player);
    expect(player.stats.lmbCooldownMultiplier).toBe(1);
    expect(player.stats.rmbCooldownMultiplier).toBe(1);
    expect(player.stats.dashCooldownSec).toBe(BASE_STATS.dashCooldownSec);
    expect(player.stats.moveSpeed).toBe(280);
  });

  it('stacks Maniac Wizard with Mercury and applies the scaled RMB cooldown', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const player = world.addPlayer('p', { x: 0, y: 200 });
    world.setRmbSpell(player.id, 'runic-wall');
    world.addStone(player.id, 'mercury');
    world.grantRune(player.id, 'maniac-wizard');

    expect(player.stats.rmbCooldownMultiplier).toBeCloseTo(0.425, 6);
    expect(player.stats.lmbCooldownMultiplier).toBeCloseTo(0.5, 6);

    world.enqueueInput(player.id, pressRmb(1, 0, 0));
    world.step();

    expect(player.rmbCooldownSec).toBeCloseTo(12 * 0.425, 6);
    expect(player.rmbReadyAt).toBeCloseTo(world.now + 12 * 0.425, 6);
  });

  it('stacks Magical Mushrooms with Sulfur for direct and expiry AoE damage', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const player = world.addPlayer('p', { x: 0, y: 0 });
    world.setLmbSpell(player.id, 'cinder-bomb');
    world.addStone(player.id, 'sulfur');
    world.grantRune(player.id, 'magical-mushrooms');

    expect(player.stats.lmbDamageMultiplier).toBeCloseTo(1.38, 6);
    expect(player.stats.maxHp).toBe(120);

    world.enqueueInput(player.id, pressLmb(0, 1000, 0));
    world.step();

    expect(player.lmbCooldownSec).toBeCloseTo(1.2 * 0.8, 6);
    const projectile = [...world.projectiles.values()][0];
    expect(projectile?.snapshot.damage).toBeCloseTo(22 * 1.15 * 1.2, 6);
    expect(projectile?.snapshot.expiryAoeDamage).toBeCloseTo(
      30 * 1.15 * 1.2,
      6,
    );
  });

  it('rounds the LMB cooldown and uses it for lmbReadyAt and lmbCooldownSec', () => {
    const mushroomWorld = new World({ seed: 1, mapData: OPEN_MAP });
    const mushroomPlayer = mushroomWorld.addPlayer('p', { x: 0, y: 0 });
    mushroomWorld.grantRune(mushroomPlayer.id, 'magical-mushrooms');
    mushroomWorld.enqueueInput(mushroomPlayer.id, pressLmb(0, 1000, 0));
    mushroomWorld.step();
    // 0.35 * 0.8 is not exact in binary; rounding keeps the published value.
    expect(mushroomPlayer.lmbCooldownSec).toBe(0.28);
    expect(mushroomPlayer.lmbReadyAt).toBeCloseTo(mushroomWorld.now + 0.28, 6);

    const maniacWorld = new World({ seed: 1, mapData: OPEN_MAP });
    const maniacPlayer = maniacWorld.addPlayer('p', { x: 0, y: 0 });
    maniacWorld.grantRune(maniacPlayer.id, 'maniac-wizard');
    maniacWorld.enqueueInput(maniacPlayer.id, pressLmb(0, 1000, 0));
    maniacWorld.step();
    expect(maniacPlayer.lmbCooldownSec).toBe(0.175);
    expect(maniacPlayer.lmbReadyAt).toBeCloseTo(maniacWorld.now + 0.175, 6);
  });

  it('preserves HP percentage across Vitality Stone and Glass Archmage changes', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const player = world.addPlayer('p', { x: 0, y: 0 });
    player.hp = 60;

    expect(world.grantRune(player.id, 'vitality-stone')).toBe(true);
    expect(player.maxHp).toBe(200);
    expect(player.hp).toBe(120);

    expect(world.grantRune(player.id, 'glass-archmage')).toBe(true);
    expect(player.maxHp).toBe(100);
    expect(player.hp).toBe(60);

    world.returnEquippedRunes(player);
    expect(player.maxHp).toBe(100);
    expect(player.hp).toBe(60);

    expect(world.grantRune(player.id, 'glass-archmage')).toBe(true);
    expect(player.maxHp).toBe(50);
    expect(player.hp).toBe(30);
    world.returnEquippedRunes(player);
    expect(player.maxHp).toBe(100);
    expect(player.hp).toBe(60);
  });

  it('keeps running cooldowns unchanged when equipping or removing runes', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const player = world.addPlayer('p', { x: 0, y: 200 });
    world.setRmbSpell(player.id, 'runic-wall');

    world.enqueueInput(player.id, pressLmb(0, 1000, 0));
    world.step();
    const lmbReadyAt = player.lmbReadyAt;
    const lmbCooldownSec = player.lmbCooldownSec;

    expect(world.grantRune(player.id, 'maniac-wizard')).toBe(true);
    expect(player.lmbReadyAt).toBe(lmbReadyAt);
    expect(player.lmbCooldownSec).toBe(lmbCooldownSec);

    world.enqueueInput(player.id, pressRmb(1, 0, 0));
    world.step();
    const rmbReadyAt = player.rmbReadyAt;
    const rmbCooldownSec = player.rmbCooldownSec;
    expect(rmbCooldownSec).toBeCloseTo(12 * 0.5, 6);

    world.returnEquippedRunes(player);
    expect(player.lmbReadyAt).toBe(lmbReadyAt);
    expect(player.lmbCooldownSec).toBe(lmbCooldownSec);
    expect(player.rmbReadyAt).toBe(rmbReadyAt);
    expect(player.rmbCooldownSec).toBe(rmbCooldownSec);
  });

  it('exposes a 26-rune pool with 14/9/3 tier distribution', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    expect(RUNE_IDS).toHaveLength(26);
    expect(world.runePool.availableCount()).toBe(26);
    expect(world.runePool.availableOfTier(1)).toHaveLength(14);
    expect(world.runePool.availableOfTier(2)).toHaveLength(9);
    expect(world.runePool.availableOfTier(3)).toHaveLength(3);
  });

  it('applies all four runes through the test-room slot setter', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const player = world.addPlayer('p', { x: 0, y: 0 });
    expect(
      world.setTestRunes(player.id, [
        'vitality-stone',
        'magical-mushrooms',
        'magical-boots',
        'maniac-wizard',
      ]),
    ).toBe(true);

    expect(player.maxHp).toBe(240);
    expect(player.hp).toBe(240);
    expect(player.stats.lmbDamageMultiplier).toBeCloseTo(1.2, 6);
    expect(player.stats.moveSpeed).toBe(364);
    expect(player.stats.lmbCooldownMultiplier).toBeCloseTo(0.4, 6);
    expect(player.stats.rmbCooldownMultiplier).toBeCloseTo(0.4, 6);
    expect(player.stats.dashCooldownSec).toBeCloseTo(1.1, 6);

    world.clearTestRunes(player.id);
    expect(player.maxHp).toBe(100);
    expect(player.stats.moveSpeed).toBe(280);
    expect(player.stats.lmbCooldownMultiplier).toBe(1);
  });
});
