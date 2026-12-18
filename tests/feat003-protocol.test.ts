import { describe, expect, it } from 'vitest';
import {
  RUNE_IDS,
  STARTER_MAP,
  isValidTestRunesMessage,
  type MapData,
  type RuneId,
} from '@spellrune/shared';
import { World } from '../packages/server/src/sim/World.js';

const OPEN_MAP: MapData = {
  ...STARTER_MAP,
  colliders: [],
  camps: [],
  sanctums: [],
};

function makeWorld(): World {
  return new World({ seed: 1, mapData: OPEN_MAP });
}

describe('FEAT-003 isValidTestRunesMessage', () => {
  it('accepts four slots with null or unique known rune IDs', () => {
    expect(isValidTestRunesMessage({ runes: [null, null, null, null] })).toBe(
      true,
    );
    expect(
      isValidTestRunesMessage({
        runes: ['hawk-eye', null, 'glass-archmage', null],
      }),
    ).toBe(true);
    expect(
      isValidTestRunesMessage({
        runes: [
          'boomerang-arc',
          'ricochet',
          'phase-stride',
          'vampiric-spark',
        ],
      }),
    ).toBe(true);
    // Every catalog rune ID is accepted in a single slot.
    for (const runeId of RUNE_IDS) {
      expect(isValidTestRunesMessage({ runes: [runeId, null, null, null] })).toBe(
        true,
      );
    }
  });

  it('rejects wrong-length, malformed, unknown, and duplicate payloads', () => {
    for (const runes of [
      [],
      [null, null, null],
      [null, null, null, null, null],
      ['hawk-eye'],
    ]) {
      expect(isValidTestRunesMessage({ runes })).toBe(false);
    }

    for (const payload of [
      null,
      undefined,
      'test-runes',
      ['hawk-eye', null, null, null],
      {},
      { runes: null },
      { runes: 'hawk-eye' },
      { runes: {} },
      { runes: [null, null, null, 7] },
      { runes: [null, null, null, { id: 'hawk-eye' }] },
    ]) {
      expect(isValidTestRunesMessage(payload)).toBe(false);
    }

    expect(
      isValidTestRunesMessage({ runes: ['not-a-rune', null, null, null] }),
    ).toBe(false);
    expect(isValidTestRunesMessage({ runes: ['', null, null, null] })).toBe(
      false,
    );
    expect(
      isValidTestRunesMessage({ runes: ['hawk-eye', 'hawk-eye', null, null] }),
    ).toBe(false);
    expect(
      isValidTestRunesMessage({ runes: ['hawk-eye', null, 'hawk-eye', null] }),
    ).toBe(false);
  });
});

describe('FEAT-003 World.setTestRunes', () => {
  it('applies unique runes while alive and recomputes derived stats', () => {
    const world = makeWorld();
    const player = world.addPlayer('a', { x: 0, y: 0 });
    expect(player.alive).toBe(true);

    const applied = world.setTestRunes(player.id, [
      'hawk-eye',
      'glass-archmage',
      null,
      null,
    ]);

    expect(applied).toBe(true);
    expect(player.runes).toEqual(['hawk-eye', 'glass-archmage', null, null]);
    expect(player.stats.visionMultiplier).toBeCloseTo(1.25, 6);
    expect(player.stats.maxHp).toBe(50);
    expect(player.maxHp).toBe(50);
  });

  it('preserves HP percentage when Glass Archmage is equipped and removed', () => {
    const world = makeWorld();
    const player = world.addPlayer('a', { x: 0, y: 0 });
    world.applyDamage(player.id, 50);
    expect(player.hp).toBe(50);

    expect(
      world.setTestRunes(player.id, ['glass-archmage', null, null, null]),
    ).toBe(true);
    expect(player.maxHp).toBe(50);
    expect(player.hp).toBe(25);

    expect(world.setTestRunes(player.id, [null, null, null, null])).toBe(true);
    expect(player.maxHp).toBe(100);
    expect(player.hp).toBe(50);
  });

  it('rejects duplicates, wrong lengths, and unknown players without mutating state', () => {
    const world = makeWorld();
    const player = world.addPlayer('a', { x: 0, y: 0 });
    expect(world.setTestRunes(player.id, ['hawk-eye', null, null, null])).toBe(
      true,
    );
    const runesBefore = [...player.runes];
    const hpBefore = player.hp;
    const maxHpBefore = player.maxHp;
    const visionBefore = player.stats.visionMultiplier;

    const duplicateRunes: readonly (RuneId | null)[] = [
      'ricochet',
      'ricochet',
      null,
      null,
    ];
    expect(world.setTestRunes(player.id, duplicateRunes)).toBe(false);
    const unknownRunes = [
      'not-a-rune',
      null,
      null,
      null,
    ] as unknown as readonly (RuneId | null)[];
    expect(world.setTestRunes(player.id, unknownRunes)).toBe(false);
    expect(world.setTestRunes(player.id, ['ricochet', null, null])).toBe(false);
    expect(
      world.setTestRunes(player.id, ['ricochet', null, null, null, null]),
    ).toBe(false);
    expect(world.setTestRunes(999, ['ricochet', null, null, null])).toBe(false);

    expect(player.runes).toEqual(runesBefore);
    expect(player.hp).toBe(hpBefore);
    expect(player.maxHp).toBe(maxHpBefore);
    expect(player.stats.visionMultiplier).toBe(visionBefore);
  });

  it('clears test runes without corrupting rune-pool accounting on removal', () => {
    const world = makeWorld();
    const player = world.addPlayer('a', { x: 0, y: 0 });
    expect(
      world.setTestRunes(player.id, [
        'glass-archmage',
        'hawk-eye',
        null,
        null,
      ]),
    ).toBe(true);
    expect(player.maxHp).toBe(50);
    expect(world.runePool.availableCount()).toBe(RUNE_IDS.length);

    world.clearTestRunes(player.id);
    expect(player.runes).toEqual([null, null, null, null]);
    expect(player.maxHp).toBe(100);

    world.removePlayer(player.id);
    expect(world.runePool.availableCount()).toBe(RUNE_IDS.length);
  });
});
