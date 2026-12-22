import { describe, expect, it } from 'vitest';
import {
  BASE_STATS,
  INPUT_PRESSED,
  LMB_SPELLS,
  LMB_SPELL_IDS,
  RMB_SPELL_IDS,
  RMB_SPELLS,
  RUNES,
  RUNE_IDS,
  RUNE_LIST,
  RUNE_TUNING,
  SIM_DT_SEC,
  STARTER_MAP,
  isRuneId,
  isValidTestRunesMessage,
  type InputFrame,
  type MapData,
  type RuneId,
} from '@spellrune/shared';
import { World } from '../packages/server/src/sim/World.js';
import { roundGameValue } from '../packages/server/src/sim/stats.js';
import { RunePool } from '../packages/server/src/match/RunePool.js';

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

function stepMany(world: World, ticks: number): void {
  for (let i = 0; i < ticks; i += 1) {
    world.step(SIM_DT_SEC);
  }
}

function makePlayer(x = 0, y = 0): {
  world: World;
  player: ReturnType<World['addPlayer']>;
} {
  const world = new World({ seed: 1, mapData: OPEN_MAP });
  const player = world.addPlayer('p', { x, y });
  return { world, player };
}

const NEW_RUNES: readonly (readonly [RuneId, string, 1 | 2])[] = [
  ['vitality-stone', 'Vitality Stone', 1],
  ['magical-mushrooms', 'Magical Mushrooms', 1],
  ['magical-boots', 'Magical Boots', 1],
  ['maniac-wizard', 'Maniac Wizard', 2],
];

describe('FEAT-009 catalog and tuning data (independent)', () => {
  it('RUNE_IDS has 26 entries in tier order with the new runes in the ruled positions', () => {
    expect(RUNE_IDS).toHaveLength(26);
    expect(new Set(RUNE_IDS).size).toBe(26);

    // Exact ruled ordering relative to existing neighbours.
    expect(RUNE_IDS.indexOf('hawk-eye')).toBe(10);
    expect(RUNE_IDS.slice(11, 14)).toEqual([
      'vitality-stone',
      'magical-mushrooms',
      'magical-boots',
    ]);
    expect(RUNE_IDS.indexOf('overcharge')).toBe(21);
    expect(RUNE_IDS[22]).toBe('maniac-wizard');
    expect(RUNE_IDS[23]).toBe('glass-archmage');

    // Tier runs: 14 Tier 1, then 9 Tier 2, then 3 Tier 3.
    const tiers = RUNE_IDS.map((id) => RUNES[id].tier);
    expect(tiers.slice(0, 14).every((t) => t === 1)).toBe(true);
    expect(tiers.slice(14, 23).every((t) => t === 2)).toBe(true);
    expect(tiers.slice(23).every((t) => t === 3)).toBe(true);
  });

  it('RUNES matches RUNE_IDS order with names, tiers, and semantic descriptions', () => {
    expect(RUNE_LIST).toHaveLength(26);
    expect(RUNE_LIST.map((rune) => rune.id)).toEqual([...RUNE_IDS]);
    expect(new Set(RUNE_LIST.map((rune) => rune.name)).size).toBe(26);

    for (const runeId of RUNE_IDS) {
      const rune = RUNES[runeId];
      expect(rune.id).toBe(runeId);
      expect(rune.name.trim().length).toBeGreaterThan(0);
      expect(rune.description.trim().length).toBeGreaterThan(0);
    }

    for (const [id, name, tier] of NEW_RUNES) {
      expect(RUNES[id].name).toBe(name);
      expect(RUNES[id].tier).toBe(tier);
    }

    expect(RUNES['vitality-stone'].description).toMatch(/max hp/i);
    expect(RUNES['vitality-stone'].description).toMatch(/double/i);
    expect(RUNES['magical-mushrooms'].description).toMatch(/20%/);
    expect(RUNES['magical-mushrooms'].description).toMatch(/lmb/i);
    expect(RUNES['magical-mushrooms'].description).toMatch(/rmb/i);
    expect(RUNES['magical-boots'].description).toMatch(/movement speed/i);
    expect(RUNES['maniac-wizard'].description).toMatch(/halves/i);
    expect(RUNES['maniac-wizard'].description).toMatch(/cooldown/i);
  });

  it('RUNE_TUNING encodes the exact owner-ruled multipliers', () => {
    expect(RUNE_TUNING.vitalityStone).toEqual({ maxHpMultiplier: 2.0 });
    expect(RUNE_TUNING.magicalMushrooms).toEqual({
      lmbDamageMultiplier: 1.2,
      maxHpMultiplier: 1.2,
      lmbCooldownMultiplier: 0.8,
      rmbCooldownMultiplier: 0.8,
    });
    expect(RUNE_TUNING.magicalBoots).toEqual({ moveSpeedMultiplier: 1.3 });
    expect(RUNE_TUNING.maniacWizard).toEqual({
      lmbCooldownMultiplier: 0.5,
      rmbCooldownMultiplier: 0.5,
      dashCooldownMultiplier: 0.5,
    });
  });
});

describe('FEAT-009 per-rune server effects (independent)', () => {
  it('base stats without runes: moveSpeed is exactly 280 and multipliers are 1', () => {
    const { player } = makePlayer();
    expect(BASE_STATS.moveSpeed).toBe(280);
    expect(player.stats.moveSpeed).toBe(280);
    expect(player.stats.maxHp).toBe(100);
    expect(player.stats.lmbDamageMultiplier).toBe(1);
    expect(player.stats.lmbCooldownMultiplier).toBe(1);
    expect(player.stats.rmbCooldownMultiplier).toBe(1);
    expect(player.stats.dashCooldownSec).toBe(BASE_STATS.dashCooldownSec);
  });

  it('Vitality Stone doubles Max HP and reverses on unequip', () => {
    const { world, player } = makePlayer();
    expect(world.grantRune(player.id, 'vitality-stone')).toBe(true);
    expect(player.maxHp).toBe(200);
    expect(player.stats.maxHp).toBe(200);
    expect(player.hp).toBe(200);

    world.returnEquippedRunes(player);
    expect(player.maxHp).toBe(100);
    expect(player.stats.maxHp).toBe(100);
    expect(player.hp).toBe(100);
  });

  it('Magical Mushrooms applies +20% LMB damage, +20% Max HP, and 0.8 LMB/RMB cooldown (dash unchanged)', () => {
    const { world, player } = makePlayer();
    expect(world.grantRune(player.id, 'magical-mushrooms')).toBe(true);
    expect(player.stats.lmbDamageMultiplier).toBeCloseTo(1.2, 6);
    expect(player.maxHp).toBe(120);
    expect(player.stats.maxHp).toBe(120);
    expect(player.hp).toBe(120);
    expect(player.stats.lmbCooldownMultiplier).toBeCloseTo(0.8, 6);
    expect(player.stats.rmbCooldownMultiplier).toBeCloseTo(0.8, 6);
    expect(player.stats.dashCooldownSec).toBe(BASE_STATS.dashCooldownSec);
    expect(player.stats.moveSpeed).toBe(280);
    expect(player.stats.lmbCooldownMultiplier).not.toBe(1);

    world.returnEquippedRunes(player);
    expect(player.stats.lmbDamageMultiplier).toBe(1);
    expect(player.maxHp).toBe(100);
    expect(player.hp).toBe(100);
    expect(player.stats.lmbCooldownMultiplier).toBe(1);
    expect(player.stats.rmbCooldownMultiplier).toBe(1);
    expect(player.stats.dashCooldownSec).toBe(BASE_STATS.dashCooldownSec);
  });

  it('Magical Boots multiplies move speed by 1.3 and reverses on unequip', () => {
    const { world, player } = makePlayer();
    expect(world.grantRune(player.id, 'magical-boots')).toBe(true);
    expect(player.stats.moveSpeed).toBe(364);
    world.returnEquippedRunes(player);
    expect(player.stats.moveSpeed).toBe(280);
  });

  it('Magical Boots changes real per-tick displacement from 280 u/s to 364 u/s', () => {
    const base = makePlayer();
    base.world.enqueueInput(
      base.player.id,
      input(0, { moveX: 1, moveY: 0, aimX: 100, aimY: 0 }),
    );
    base.world.step(SIM_DT_SEC);
    expect(base.player.x).toBeCloseTo(280 * SIM_DT_SEC, 6);
    expect(base.player.y).toBeCloseTo(0, 6);

    const boots = makePlayer();
    boots.world.grantRune(boots.player.id, 'magical-boots');
    boots.world.enqueueInput(
      boots.player.id,
      input(0, { moveX: 1, moveY: 0, aimX: 100, aimY: 0 }),
    );
    boots.world.step(SIM_DT_SEC);
    expect(boots.player.x).toBeCloseTo(364 * SIM_DT_SEC, 6);
    expect(boots.player.y).toBeCloseTo(0, 6);
    expect(boots.player.x / SIM_DT_SEC).toBeCloseTo(364, 6);
  });

  it('Maniac Wizard halves LMB, RMB, and dash cooldowns and reverses on unequip', () => {
    const { world, player } = makePlayer();
    expect(world.grantRune(player.id, 'maniac-wizard')).toBe(true);
    expect(player.stats.lmbCooldownMultiplier).toBeCloseTo(0.5, 6);
    expect(player.stats.rmbCooldownMultiplier).toBeCloseTo(0.5, 6);
    expect(player.stats.dashCooldownSec).toBeCloseTo(
      BASE_STATS.dashCooldownSec * 0.5,
      6,
    );
    expect(player.stats.dashCooldownSec).toBe(1.1);
    // Unrelated stats untouched.
    expect(player.stats.lmbDamageMultiplier).toBe(1);
    expect(player.stats.maxHp).toBe(100);
    expect(player.stats.moveSpeed).toBe(280);

    world.returnEquippedRunes(player);
    expect(player.stats.lmbCooldownMultiplier).toBe(1);
    expect(player.stats.rmbCooldownMultiplier).toBe(1);
    expect(player.stats.dashCooldownSec).toBe(BASE_STATS.dashCooldownSec);
    expect(player.stats.dashCooldownSec).toBe(2.2);
  });
});

describe('FEAT-009 stacking with existing runes and Stone (independent)', () => {
  it('Maniac Wizard x Mercury gives 0.425 RMB cooldown multiplier and 5.1 s Runic Wall cooldown', () => {
    const { world, player } = makePlayer(0, 200);
    world.setRmbSpell(player.id, 'runic-wall');
    world.addStone(player.id, 'mercury');
    expect(world.grantRune(player.id, 'maniac-wizard')).toBe(true);

    expect(player.stats.rmbCooldownMultiplier).toBeCloseTo(0.425, 6);
    expect(player.stats.lmbCooldownMultiplier).toBeCloseTo(0.5, 6);

    world.enqueueInput(player.id, pressRmb(0, 150, 200));
    world.step(SIM_DT_SEC);

    expect(player.rmbCooldownSec).toBeCloseTo(12 * 0.425, 6);
    expect(player.rmbCooldownSec).toBeCloseTo(5.1, 6);
    expect(player.rmbReadyAt).toBeCloseTo(world.now + 5.1, 6);
  });

  it('Magical Mushrooms x Sulfur scales Cinder Bomb direct and expiry AoE damage by 1.15 x 1.2', () => {
    const { world, player } = makePlayer();
    world.setLmbSpell(player.id, 'cinder-bomb');
    world.addStone(player.id, 'sulfur');
    expect(world.grantRune(player.id, 'magical-mushrooms')).toBe(true);

    expect(player.stats.lmbDamageMultiplier).toBeCloseTo(1.15 * 1.2, 6);
    expect(player.maxHp).toBe(120);

    world.enqueueInput(player.id, pressLmb(0, 10000, 0));
    world.step(SIM_DT_SEC);

    const projectile = [...world.projectiles.values()][0];
    expect(projectile).toBeDefined();
    expect(projectile?.snapshot.damage).toBeCloseTo(12 * 1.15 * 1.2, 6);
    expect(projectile?.snapshot.expiryAoeDamage).toBeCloseTo(
      20 * 1.15 * 1.2,
      6,
    );
    expect(projectile?.damage).toBeCloseTo(16.56, 6);
  });

  it('Magical Mushrooms x Sulfur expiry explosion deals the scaled damage to a target', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const caster = world.addPlayer('caster', { x: 0, y: 0 });
    // Off the flight path (no direct hit) but inside the 120 u expiry radius.
    const target = world.addPlayer('target', { x: 560, y: 100 });
    world.setLmbSpell(caster.id, 'cinder-bomb');
    world.addStone(caster.id, 'sulfur');
    expect(world.grantRune(caster.id, 'magical-mushrooms')).toBe(true);

    world.enqueueInput(caster.id, pressLmb(0, 10000, 0));
    world.step(SIM_DT_SEC);

    let ticks = 0;
    while (world.projectiles.size > 0 && ticks < 90) {
      world.step(SIM_DT_SEC);
      ticks += 1;
    }
    expect(world.projectiles.size).toBe(0);
    expect(target.hp).toBeCloseTo(100 - 20 * 1.15 * 1.2, 5);
    expect(target.hp).toBeCloseTo(72.4, 5);
  });

  it('Vitality Stone x Glass Archmage = 100 Max HP with HP% preserved in both equip orders', () => {
    const ordered = makePlayer();
    ordered.player.hp = 60;
    expect(ordered.world.grantRune(ordered.player.id, 'vitality-stone')).toBe(
      true,
    );
    expect(ordered.player.maxHp).toBe(200);
    expect(ordered.player.hp).toBe(120);
    expect(ordered.world.grantRune(ordered.player.id, 'glass-archmage')).toBe(
      true,
    );
    expect(ordered.player.maxHp).toBe(100);
    expect(ordered.player.hp).toBe(60);
    ordered.world.returnEquippedRunes(ordered.player);
    expect(ordered.player.maxHp).toBe(100);
    expect(ordered.player.hp).toBe(60);

    const reversed = makePlayer();
    reversed.player.hp = 60;
    expect(reversed.world.grantRune(reversed.player.id, 'glass-archmage')).toBe(
      true,
    );
    expect(reversed.player.maxHp).toBe(50);
    expect(reversed.player.hp).toBe(30);
    expect(reversed.world.grantRune(reversed.player.id, 'vitality-stone')).toBe(
      true,
    );
    expect(reversed.player.maxHp).toBe(100);
    expect(reversed.player.hp).toBe(60);
    reversed.world.returnEquippedRunes(reversed.player);
    expect(reversed.player.maxHp).toBe(100);
    expect(reversed.player.hp).toBe(60);
  });

  it('Vitality Stone compounds with Salt to 250 Max HP', () => {
    const { world, player } = makePlayer();
    world.addStone(player.id, 'salt');
    expect(world.grantRune(player.id, 'vitality-stone')).toBe(true);
    expect(player.maxHp).toBe(250);
    expect(player.stats.maxHp).toBe(250);
    expect(player.hp).toBe(250);
    world.returnEquippedRunes(player);
    expect(player.maxHp).toBe(125);
  });
});

describe('FEAT-009 cooldown application and projection (independent)', () => {
  it('LMB cast applies roundGameValue(config.cooldownSec x lmbCooldownMultiplier) for every spell and rune combo', () => {
    const combos: readonly {
      readonly label: string;
      readonly runes: readonly RuneId[];
      readonly mult: number;
    }[] = [
      { label: 'no runes', runes: [], mult: 1 },
      { label: 'maniac', runes: ['maniac-wizard'], mult: 0.5 },
      { label: 'mushrooms', runes: ['magical-mushrooms'], mult: 0.8 },
      {
        label: 'maniac + mushrooms',
        runes: ['maniac-wizard', 'magical-mushrooms'],
        mult: 0.4,
      },
    ];

    for (const combo of combos) {
      for (const spellId of LMB_SPELL_IDS) {
        const { world, player } = makePlayer();
        for (const runeId of combo.runes) {
          expect(world.grantRune(player.id, runeId)).toBe(true);
        }
        world.setLmbSpell(player.id, spellId);
        world.enqueueInput(player.id, pressLmb(0, 1000, 0));
        world.step(SIM_DT_SEC);

        const config = LMB_SPELLS[spellId];
        const expected = roundGameValue(
          config.cooldownSec * player.stats.lmbCooldownMultiplier,
        );
        expect(expected, `${combo.label} ${spellId}`).toBe(
          roundGameValue(config.cooldownSec * combo.mult),
        );
        expect(player.lmbCooldownSec, `${combo.label} ${spellId}`).toBe(expected);
        expect(
          player.lmbReadyAt - world.now,
          `${combo.label} ${spellId}`,
        ).toBeCloseTo(expected, 9);
      }
    }
  });

  it('rounds binary-unfriendly LMB cooldown products to the published value', () => {
    const cases: readonly {
      readonly spellId: (typeof LMB_SPELL_IDS)[number];
      readonly runes: readonly RuneId[];
      readonly expected: number;
    }[] = [
      { spellId: 'arcane-bolt', runes: ['magical-mushrooms'], expected: 0.28 },
      { spellId: 'flame-wave', runes: ['magical-mushrooms'], expected: 0.16 },
      { spellId: 'star-dust', runes: ['magical-mushrooms'], expected: 0.56 },
      { spellId: 'cinder-bomb', runes: ['magical-mushrooms'], expected: 0.96 },
      {
        spellId: 'arcane-bolt',
        runes: ['magical-mushrooms', 'maniac-wizard'],
        expected: 0.14,
      },
      {
        spellId: 'flame-wave',
        runes: ['magical-mushrooms', 'maniac-wizard'],
        expected: 0.08,
      },
      {
        spellId: 'star-dust',
        runes: ['magical-mushrooms', 'maniac-wizard'],
        expected: 0.28,
      },
      {
        spellId: 'cinder-bomb',
        runes: ['magical-mushrooms', 'maniac-wizard'],
        expected: 0.48,
      },
      { spellId: 'arcane-bolt', runes: ['maniac-wizard'], expected: 0.175 },
      { spellId: 'flame-wave', runes: ['maniac-wizard'], expected: 0.1 },
      { spellId: 'star-dust', runes: ['maniac-wizard'], expected: 0.35 },
    ];

    for (const testCase of cases) {
      const { world, player } = makePlayer();
      for (const runeId of testCase.runes) {
        expect(world.grantRune(player.id, runeId)).toBe(true);
      }
      world.setLmbSpell(player.id, testCase.spellId);
      world.enqueueInput(player.id, pressLmb(0, 1000, 0));
      world.step(SIM_DT_SEC);

      expect(
        player.lmbCooldownSec,
        `${testCase.spellId} ${testCase.runes.join('+')}`,
      ).toBe(testCase.expected);
      expect(
        player.lmbReadyAt,
        `${testCase.spellId} ${testCase.runes.join('+')}`,
      ).toBeCloseTo(world.now + testCase.expected, 9);
    }
  });

  it('RMB cast applies rmbCooldownMultiplier for all four RMB spells (Maniac and Mushrooms)', () => {
    const combos: readonly {
      readonly label: string;
      readonly runes: readonly RuneId[];
      readonly mult: number;
    }[] = [
      { label: 'maniac', runes: ['maniac-wizard'], mult: 0.5 },
      { label: 'mushrooms', runes: ['magical-mushrooms'], mult: 0.8 },
      {
        label: 'maniac + mushrooms',
        runes: ['maniac-wizard', 'magical-mushrooms'],
        mult: 0.4,
      },
    ];

    for (const combo of combos) {
      for (const spellId of RMB_SPELL_IDS) {
        const { world, player } = makePlayer();
        for (const runeId of combo.runes) {
          expect(world.grantRune(player.id, runeId)).toBe(true);
        }
        world.setRmbSpell(player.id, spellId);
        world.enqueueInput(player.id, pressRmb(0, 150, 0));
        world.step(SIM_DT_SEC);

        const base = RMB_SPELLS[spellId].cooldownSec;
        const expected = base * combo.mult;
        expect(
          player.rmbCooldownSec,
          `${combo.label} ${spellId}`,
        ).toBeCloseTo(expected, 6);
        expect(
          player.rmbReadyAt - world.now,
          `${combo.label} ${spellId}`,
        ).toBeCloseTo(expected, 6);
      }
    }
  });

  it('dash cooldown is halved by Maniac Wizard and unchanged by Magical Mushrooms', () => {
    const base = makePlayer();
    base.world.enqueueInput(
      base.player.id,
      input(0, { pressedMask: INPUT_PRESSED.DASH, moveX: 1, moveY: 0, aimX: 100, aimY: 0 }),
    );
    base.world.step(SIM_DT_SEC);
    expect(base.player.dashReadyAt).toBeCloseTo(
      base.world.now + BASE_STATS.dashCooldownSec,
      6,
    );
    expect(base.player.dashReadyAt - base.world.now).toBeCloseTo(2.2, 6);

    const maniac = makePlayer();
    maniac.world.grantRune(maniac.player.id, 'maniac-wizard');
    maniac.world.enqueueInput(
      maniac.player.id,
      input(0, { pressedMask: INPUT_PRESSED.DASH, moveX: 1, moveY: 0, aimX: 100, aimY: 0 }),
    );
    maniac.world.step(SIM_DT_SEC);
    expect(maniac.player.dashReadyAt - maniac.world.now).toBeCloseTo(1.1, 6);

    const mushrooms = makePlayer();
    mushrooms.world.grantRune(mushrooms.player.id, 'magical-mushrooms');
    mushrooms.world.enqueueInput(
      mushrooms.player.id,
      input(0, { pressedMask: INPUT_PRESSED.DASH, moveX: 1, moveY: 0, aimX: 100, aimY: 0 }),
    );
    mushrooms.world.step(SIM_DT_SEC);
    expect(mushrooms.player.dashReadyAt - mushrooms.world.now).toBeCloseTo(
      2.2,
      6,
    );

    const stacked = makePlayer();
    stacked.world.grantRune(stacked.player.id, 'maniac-wizard');
    stacked.world.grantRune(stacked.player.id, 'efficient-dash');
    stacked.world.enqueueInput(
      stacked.player.id,
      input(0, { pressedMask: INPUT_PRESSED.DASH, moveX: 1, moveY: 0, aimX: 100, aimY: 0 }),
    );
    stacked.world.step(SIM_DT_SEC);
    expect(stacked.player.dashReadyAt - stacked.world.now).toBeCloseTo(
      2.2 * 0.5 * 0.5,
      6,
    );
  });

  it('running LMB/RMB/dash cooldowns keep their started duration when runes are equipped or removed', () => {
    // LMB
    const lmb = makePlayer(0, 200);
    lmb.world.enqueueInput(lmb.player.id, pressLmb(0, 1000, 200));
    lmb.world.step(SIM_DT_SEC);
    expect(lmb.player.lmbCooldownSec).toBeCloseTo(0.35, 6);
    const lmbReadyAt = lmb.player.lmbReadyAt;
    const lmbCooldownSec = lmb.player.lmbCooldownSec;

    expect(lmb.world.grantRune(lmb.player.id, 'maniac-wizard')).toBe(true);
    expect(lmb.player.lmbReadyAt).toBe(lmbReadyAt);
    expect(lmb.player.lmbCooldownSec).toBe(lmbCooldownSec);

    expect(lmb.world.grantRune(lmb.player.id, 'magical-mushrooms')).toBe(true);
    expect(lmb.player.lmbReadyAt).toBe(lmbReadyAt);
    expect(lmb.player.lmbCooldownSec).toBe(lmbCooldownSec);

    // Advance to the original ready boundary (tick 12, t = 0.4 s).
    stepMany(lmb.world, 11);
    expect(lmb.world.now).toBeCloseTo(0.4, 6);
    expect(lmb.world.now).toBeGreaterThanOrEqual(lmbReadyAt);

    // Next cast with Maniac + Mushrooms uses the new 0.35 x 0.4 = 0.14 s.
    lmb.world.enqueueInput(lmb.player.id, pressLmb(1, 1000, 200));
    lmb.world.step(SIM_DT_SEC);
    expect(lmb.player.lmbCooldownSec).toBe(0.14);
    const stackedReadyAt = lmb.player.lmbReadyAt;
    expect(stackedReadyAt - lmb.world.now).toBeCloseTo(0.14, 9);

    // Removing runes mid-cooldown must not shorten/extend this running one.
    lmb.world.returnEquippedRunes(lmb.player);
    expect(lmb.player.lmbReadyAt).toBe(stackedReadyAt);
    expect(lmb.player.lmbCooldownSec).toBe(0.14);

    // RMB
    const rmb = makePlayer(0, 200);
    rmb.world.setRmbSpell(rmb.player.id, 'runic-wall');
    rmb.world.enqueueInput(rmb.player.id, pressRmb(0, 150, 200));
    rmb.world.step(SIM_DT_SEC);
    expect(rmb.player.rmbCooldownSec).toBeCloseTo(12, 6);
    const rmbReadyAt = rmb.player.rmbReadyAt;
    const rmbCooldownSec = rmb.player.rmbCooldownSec;

    expect(rmb.world.grantRune(rmb.player.id, 'maniac-wizard')).toBe(true);
    expect(rmb.player.rmbReadyAt).toBe(rmbReadyAt);
    expect(rmb.player.rmbCooldownSec).toBe(rmbCooldownSec);

    // 12 s from tick 1 = 0.0333 s -> ready boundary tick 361 (t = 12.0333 s).
    stepMany(rmb.world, 360);
    expect(rmb.world.now).toBeCloseTo(12.033333, 5);
    expect(rmb.world.now).toBeGreaterThanOrEqual(rmbReadyAt);

    rmb.world.enqueueInput(rmb.player.id, pressRmb(1, 150, 200));
    rmb.world.step(SIM_DT_SEC);
    expect(rmb.player.rmbCooldownSec).toBeCloseTo(12 * 0.5, 6);
    const maniacReadyAt = rmb.player.rmbReadyAt;
    expect(maniacReadyAt - rmb.world.now).toBeCloseTo(6, 6);

    rmb.world.returnEquippedRunes(rmb.player);
    expect(rmb.player.rmbReadyAt).toBe(maniacReadyAt);
    expect(rmb.player.rmbCooldownSec).toBeCloseTo(6, 6);

    // Dash
    const dash = makePlayer();
    dash.world.enqueueInput(
      dash.player.id,
      input(0, { pressedMask: INPUT_PRESSED.DASH, moveX: 1, moveY: 0, aimX: 100, aimY: 0 }),
    );
    dash.world.step(SIM_DT_SEC);
    const dashReadyAt = dash.player.dashReadyAt;
    expect(dash.world.grantRune(dash.player.id, 'maniac-wizard')).toBe(true);
    expect(dash.player.dashReadyAt).toBe(dashReadyAt);
    dash.world.returnEquippedRunes(dash.player);
    expect(dash.player.dashReadyAt).toBe(dashReadyAt);
  });
});

describe('FEAT-009 Maniac Wizard does not alter rune ICDs (independent)', () => {
  it('Sticky Fuse ICD stays 3.0 s with Maniac Wizard equipped', () => {
    expect(RUNE_TUNING.stickyFuse.icdSec).toBe(3.0);
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const shooter = world.addPlayer('shooter', { x: 0, y: 0 });
    const target = world.addPlayer('target', { x: 150, y: 0 });
    expect(world.grantRune(shooter.id, 'sticky-fuse')).toBe(true);
    expect(world.grantRune(shooter.id, 'maniac-wizard')).toBe(true);

    world.enqueueInput(shooter.id, pressLmb(0, 1000, 0));
    world.step(SIM_DT_SEC);

    let guard = 0;
    while (!shooter.icds.has('sticky-fuse') && guard < 20) {
      world.step(SIM_DT_SEC);
      guard += 1;
    }
    expect(shooter.icds.has('sticky-fuse')).toBe(true);
    expect(world.fuses.size).toBe(1);
    const stickyReadyAt = shooter.icds.get('sticky-fuse');
    expect(stickyReadyAt).toBeDefined();
    expect((stickyReadyAt ?? 0) - world.now).toBeCloseTo(3.0, 6);
    expect(target.hp).toBe(82);

    // Advance past 1.5 s (would allow a second fuse if ICD were halved) but
    // before 3.0 s; the first fuse has exploded by now.
    while (world.now < 2.0) {
      world.step(SIM_DT_SEC);
    }
    expect(world.fuses.size).toBe(0);
    expect(target.hp).toBe(57);

    world.enqueueInput(shooter.id, pressLmb(1, 1000, 0));
    world.step(SIM_DT_SEC);
    guard = 0;
    while (target.hp > 39 && guard < 20) {
      world.step(SIM_DT_SEC);
      guard += 1;
    }
    // Second direct hit landed but no new fuse was attached (still in 3 s ICD).
    expect(target.hp).toBe(39);
    expect(world.fuses.size).toBe(0);
  });

  it('Vampiric Spark has no ICD config or owner.icds entry with Maniac Wizard equipped; two fast hits both heal', () => {
    expect(RUNE_TUNING.vampiricSpark).toEqual({ healFraction: 0.1 });
    expect(Object.keys(RUNE_TUNING.vampiricSpark)).toEqual(['healFraction']);
    expect('icdSec' in RUNE_TUNING.vampiricSpark).toBe(false);
    expect(
      (RUNE_TUNING.vampiricSpark as unknown as Record<string, unknown>)[
        'icdSec'
      ],
    ).toBeUndefined();

    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const attacker = world.addPlayer('attacker', { x: 0, y: 0 });
    const target = world.addPlayer('target', { x: 150, y: 0 });
    attacker.hp = 50;
    attacker.lastDamageAt = world.now;
    expect(world.grantRune(attacker.id, 'vampiric-spark')).toBe(true);
    expect(world.grantRune(attacker.id, 'maniac-wizard')).toBe(true);

    world.enqueueInput(attacker.id, pressLmb(0, 1000, 0));
    world.step(SIM_DT_SEC);
    let guard = 0;
    while (target.hp === 100 && guard < 20) {
      world.step(SIM_DT_SEC);
      guard += 1;
    }
    expect(target.hp).toBe(82);
    expect(attacker.hp).toBeCloseTo(50 + 18 * 0.1, 5);
    expect(attacker.icds.has('vampiric-spark')).toBe(false);
    const firstHitAt = world.now;

    // Second hit inside the old 0.5 s ICD window heals in full (no ICD).
    guard = 0;
    while (world.now < attacker.lmbReadyAt && guard < 20) {
      world.step(SIM_DT_SEC);
      guard += 1;
    }
    world.enqueueInput(attacker.id, pressLmb(1, 1000, 0));
    world.step(SIM_DT_SEC);
    guard = 0;
    while (target.hp === 82 && guard < 20) {
      world.step(SIM_DT_SEC);
      guard += 1;
    }
    expect(world.now - firstHitAt).toBeLessThan(0.5);
    expect(target.hp).toBe(64);
    expect(attacker.hp).toBeCloseTo(50 + 18 * 0.1 * 2, 5);
    expect(attacker.icds.has('vampiric-spark')).toBe(false);
  });
});

describe('FEAT-009 pool, economy, and test room (independent)', () => {
  it('RunePool starts with 26 available runes distributed 14/9/3 and conserves the new runes', () => {
    const pool = new RunePool();
    expect(pool.availableCount()).toBe(26);
    expect(pool.availableOfTier(1)).toHaveLength(14);
    expect(pool.availableOfTier(1)).toEqual(
      expect.arrayContaining([
        'vitality-stone',
        'magical-mushrooms',
        'magical-boots',
      ]),
    );
    expect(pool.availableOfTier(2)).toHaveLength(9);
    expect(pool.availableOfTier(2)).toContain('maniac-wizard');
    expect(pool.availableOfTier(3)).toHaveLength(3);

    for (const runeId of RUNE_IDS) {
      expect(pool.locationOf(runeId)).toEqual({ kind: 'available' });
    }

    expect(pool.equipAvailable('vitality-stone', 1)).toBe(true);
    expect(pool.equipAvailable('vitality-stone', 2)).toBe(false);
    expect(pool.availableCount()).toBe(25);
    expect(pool.locationOf('vitality-stone')).toEqual({
      kind: 'equipped',
      playerId: 1,
    });
    expect(pool.moveEquippedToGround('vitality-stone', 1, 7)).toBe(true);
    expect(pool.availableCount()).toBe(25);
    expect(pool.locationOf('vitality-stone')).toEqual({
      kind: 'ground',
      dropId: 7,
    });
    expect(pool.dissolveGroundDrop('vitality-stone', 7)).toBe(true);
    expect(pool.availableCount()).toBe(26);
    expect(pool.locationOf('vitality-stone')).toEqual({ kind: 'available' });
  });

  it('World pool grants and returns the four new runes without duplicates', () => {
    const { world, player } = makePlayer();
    expect(world.runePool.availableCount()).toBe(26);
    expect(world.runePool.availableOfTier(1)).toHaveLength(14);
    expect(world.runePool.availableOfTier(2)).toHaveLength(9);
    expect(world.runePool.availableOfTier(3)).toHaveLength(3);

    for (const [runeId] of NEW_RUNES) {
      expect(world.grantRune(player.id, runeId)).toBe(true);
      expect(world.grantRune(player.id, runeId)).toBe(false);
    }
    expect(player.runes).toEqual([
      'vitality-stone',
      'magical-mushrooms',
      'magical-boots',
      'maniac-wizard',
    ]);
    expect(world.runePool.availableCount()).toBe(22);
    expect(world.runePool.availableOfTier(1)).toHaveLength(11);
    expect(world.runePool.availableOfTier(2)).toHaveLength(8);

    world.removePlayer(player.id);
    expect(world.runePool.availableCount()).toBe(26);
    for (const [runeId] of NEW_RUNES) {
      expect(world.runePool.locationOf(runeId)).toEqual({ kind: 'available' });
    }
  });

  it('isRuneId and isValidTestRunesMessage accept the new rune IDs and reject duplicates', () => {
    for (const [runeId] of NEW_RUNES) {
      expect(isRuneId(runeId)).toBe(true);
      expect(
        isValidTestRunesMessage({ runes: [runeId, null, null, null] }),
      ).toBe(true);
      expect(
        isValidTestRunesMessage({ runes: [null, null, null, runeId] }),
      ).toBe(true);
    }
    expect(
      isValidTestRunesMessage({
        runes: [
          'vitality-stone',
          'magical-mushrooms',
          'magical-boots',
          'maniac-wizard',
        ],
      }),
    ).toBe(true);

    expect(isRuneId('not-a-rune')).toBe(false);
    expect(isRuneId('vitality-stones')).toBe(false);
    expect(isRuneId(null)).toBe(false);
    expect(
      isValidTestRunesMessage({
        runes: ['maniac-wizard', 'maniac-wizard', null, null],
      }),
    ).toBe(false);
    expect(
      isValidTestRunesMessage({
        runes: [
          'vitality-stone',
          'magical-mushrooms',
          'magical-boots',
          'magical-boots',
        ],
      }),
    ).toBe(false);
    for (const bad of [
      null,
      { runes: ['vitality-stone', null, null] },
      { runes: ['vitality-stone', null, null, null, null] },
      { runes: ['not-a-rune', null, null, null] },
    ]) {
      expect(isValidTestRunesMessage(bad)).toBe(false);
    }
  });

  it('test-room setTestRunes applies all four new runes while alive and preserves HP%', () => {
    const { world, player } = makePlayer();
    expect(player.alive).toBe(true);

    expect(
      world.setTestRunes(player.id, [
        'vitality-stone',
        'magical-mushrooms',
        'magical-boots',
        'maniac-wizard',
      ]),
    ).toBe(true);
    expect(player.runes).toEqual([
      'vitality-stone',
      'magical-mushrooms',
      'magical-boots',
      'maniac-wizard',
    ]);
    // 100 * 2.0 * 1.2 = 240 Max HP; multipliers 0.8 * 0.5 = 0.4.
    expect(player.maxHp).toBe(240);
    expect(player.hp).toBe(240);
    expect(player.stats.lmbDamageMultiplier).toBeCloseTo(1.2, 6);
    expect(player.stats.moveSpeed).toBe(364);
    expect(player.stats.lmbCooldownMultiplier).toBeCloseTo(0.4, 6);
    expect(player.stats.rmbCooldownMultiplier).toBeCloseTo(0.4, 6);
    expect(player.stats.dashCooldownSec).toBeCloseTo(1.1, 6);
    // Test-room bypass does not consume pool entries.
    expect(world.runePool.availableCount()).toBe(26);
    expect(world.runePool.locationOf('vitality-stone')).toEqual({
      kind: 'available',
    });

    world.clearTestRunes(player.id);
    expect(player.maxHp).toBe(100);
    expect(player.hp).toBe(100);
    expect(player.stats.moveSpeed).toBe(280);
    expect(player.stats.lmbCooldownMultiplier).toBe(1);
    expect(player.stats.rmbCooldownMultiplier).toBe(1);
    expect(player.stats.dashCooldownSec).toBeCloseTo(2.2, 6);

    // HP% preservation through the test-room setter.
    const hp = makePlayer();
    hp.world.applyDamage(hp.player.id, 40);
    expect(hp.player.hp).toBe(60);
    expect(
      hp.world.setTestRunes(hp.player.id, ['vitality-stone', null, null, null]),
    ).toBe(true);
    expect(hp.player.maxHp).toBe(200);
    expect(hp.player.hp).toBe(120);
    expect(
      hp.world.setTestRunes(hp.player.id, [
        'vitality-stone',
        'glass-archmage',
        null,
        null,
      ]),
    ).toBe(true);
    expect(hp.player.maxHp).toBe(100);
    expect(hp.player.hp).toBe(60);

    // Test-room rejects unknown/duplicate payloads without mutating state.
    const bad = makePlayer();
    const before = [...bad.player.runes];
    expect(
      bad.world.setTestRunes(bad.player.id, [
        'maniac-wizard',
        'maniac-wizard',
        null,
        null,
      ]),
    ).toBe(false);
    expect(
      bad.world.setTestRunes(
        bad.player.id,
        ['not-a-rune', null, null, null] as unknown as readonly (RuneId | null)[],
      ),
    ).toBe(false);
    expect(bad.player.runes).toEqual(before);
  });

  it('every new rune ID works through rune drops/pickups in the test room pool path', () => {
    // A rune granted through the pool is removed from available; returning it
    // restores the pool to 26 (conservation for each new rune individually).
    for (const [runeId] of NEW_RUNES) {
      const { world, player } = makePlayer();
      expect(world.grantRune(player.id, runeId)).toBe(true);
      expect(world.runePool.availableCount()).toBe(25);
      expect(world.runePool.locationOf(runeId)).toEqual({
        kind: 'equipped',
        playerId: player.id,
      });
      world.returnEquippedRunes(player);
      expect(world.runePool.availableCount()).toBe(26);
      expect(world.runePool.locationOf(runeId)).toEqual({ kind: 'available' });
    }
  });
});
