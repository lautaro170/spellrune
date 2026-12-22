import { describe, expect, it } from 'vitest';
import {
  INPUT_PRESSED,
  RUNES,
  RUNE_TUNING,
  SIM_DT_SEC,
  STARTER_MAP,
  type InputFrame,
  type MapData,
} from '@spellrune/shared';
import { World } from '../packages/server/src/sim/World.js';

const OPEN_MAP: MapData = {
  ...STARTER_MAP,
  colliders: [],
  camps: [],
  sanctums: [],
};

function wispMap(): MapData {
  return {
    ...OPEN_MAP,
    camps: [
      {
        id: 'test-camp',
        center: { x: 600, y: 0 },
        mobSpawns: [{ x: 600, y: 0 }],
      },
    ],
  };
}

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

function stepMany(world: World, ticks: number): void {
  for (let i = 0; i < ticks; i += 1) {
    world.step(SIM_DT_SEC);
  }
}

function advanceUntil(
  world: World,
  condition: () => boolean,
  maxTicks = 180,
): void {
  for (let i = 0; i < maxTicks; i += 1) {
    if (condition()) {
      return;
    }
    world.step(SIM_DT_SEC);
  }
  expect(condition()).toBe(true);
}

function castLmb(
  world: World,
  playerId: number,
  aimX: number,
  aimY: number,
  seq = 0,
): void {
  world.enqueueInput(
    playerId,
    input(seq, { pressedMask: INPUT_PRESSED.LMB, aimX, aimY }),
  );
  world.step();
}

describe('FEAT-010 Vampiric Spark tuning and description (independent)', () => {
  it('sets healFraction 0.1, removes icdSec, and describes 10% of all damage', () => {
    expect(RUNE_TUNING.vampiricSpark).toEqual({ healFraction: 0.1 });
    expect(Object.keys(RUNE_TUNING.vampiricSpark)).toEqual(['healFraction']);
    expect('icdSec' in RUNE_TUNING.vampiricSpark).toBe(false);
    expect(
      (RUNE_TUNING.vampiricSpark as unknown as Record<string, unknown>)[
        'icdSec'
      ],
    ).toBeUndefined();

    const rune = RUNES['vampiric-spark'];
    expect(rune.name).toBe('Vampiric Spark');
    expect(rune.description).toBe('Heals the owner for 10% of all damage dealt.');
    expect(rune.description).toMatch(/10%/);
    expect(rune.description).toMatch(/all damage/i);

    // Other rune ICDs and Maniac Wizard wording stay intact.
    expect(RUNE_TUNING.stickyFuse.icdSec).toBe(3.0);
    expect(RUNES['maniac-wizard'].description).not.toMatch(/vampiric/i);
  });
});

describe('FEAT-010 Vampiric Spark player damage healing (independent)', () => {
  it('direct hit heals 10% of actual damage and two hits < 0.5 s apart both heal with no ICD entry', () => {
    // Arcane Bolt: 18 actual damage -> 1.8 heal.
    const arcaneWorld = new World({ seed: 1, mapData: OPEN_MAP });
    const arcaneAttacker = arcaneWorld.addPlayer('attacker', { x: 0, y: 0 });
    const arcaneTarget = arcaneWorld.addPlayer('target', { x: 150, y: 0 });
    arcaneAttacker.hp = 50;
    arcaneAttacker.lastDamageAt = arcaneWorld.now;
    expect(arcaneWorld.grantRune(arcaneAttacker.id, 'vampiric-spark')).toBe(true);
    arcaneWorld.setLmbSpell(arcaneAttacker.id, 'arcane-bolt');

    castLmb(arcaneWorld, arcaneAttacker.id, 1000, 0, 0);
    advanceUntil(arcaneWorld, () => arcaneTarget.hp < 100, 30);
    expect(arcaneTarget.hp).toBe(82);
    expect(arcaneAttacker.hp).toBeCloseTo(50 + 18 * 0.1, 6);
    expect(arcaneAttacker.hp).toBeCloseTo(51.8, 6);
    expect(arcaneAttacker.icds.has('vampiric-spark')).toBe(false);
    expect(arcaneAttacker.icds.size).toBe(0);

    // Flame Wave: two 12-damage hits < 0.5 s apart both heal (1.2 each).
    const waveWorld = new World({ seed: 1, mapData: OPEN_MAP });
    const waveAttacker = waveWorld.addPlayer('attacker', { x: 0, y: 0 });
    const waveTarget = waveWorld.addPlayer('target', { x: 150, y: 0 });
    waveAttacker.hp = 50;
    waveAttacker.lastDamageAt = waveWorld.now;
    expect(waveWorld.grantRune(waveAttacker.id, 'vampiric-spark')).toBe(true);
    waveWorld.setLmbSpell(waveAttacker.id, 'flame-wave');

    castLmb(waveWorld, waveAttacker.id, 1000, 0, 0);
    advanceUntil(waveWorld, () => waveTarget.hp < 100, 30);
    expect(waveTarget.hp).toBe(88);
    expect(waveAttacker.hp).toBeCloseTo(50 + 12 * 0.1, 6);
    expect(waveAttacker.hp).toBeCloseTo(51.2, 6);
    const firstHitAt = waveWorld.now;

    stepMany(waveWorld, 4);
    castLmb(waveWorld, waveAttacker.id, 1000, 0, 1);
    advanceUntil(waveWorld, () => waveTarget.hp < 88, 30);
    expect(waveWorld.now - firstHitAt).toBeLessThan(0.5);
    expect(waveTarget.hp).toBe(76);
    expect(waveAttacker.hp).toBeCloseTo(50 + 12 * 0.1 * 2, 6);
    expect(waveAttacker.hp).toBeCloseTo(52.4, 6);
    expect(waveAttacker.icds.has('vampiric-spark')).toBe(false);
    expect(waveAttacker.icds.size).toBe(0);
  });

  it('direct hit on a player uses the cast snapshot; explosion uses the live equipped rune', () => {
    // Unequip after cast: the direct hit still heals via the snapshot flag.
    const unequipWorld = new World({ seed: 1, mapData: OPEN_MAP });
    const a1 = unequipWorld.addPlayer('a', { x: 0, y: 0 });
    const t1 = unequipWorld.addPlayer('t', { x: 150, y: 0 });
    a1.hp = 50;
    a1.lastDamageAt = unequipWorld.now;
    expect(unequipWorld.grantRune(a1.id, 'vampiric-spark')).toBe(true);
    castLmb(unequipWorld, a1.id, 1000, 0);
    unequipWorld.returnEquippedRunes(a1);
    expect(a1.runes.includes('vampiric-spark')).toBe(false);
    advanceUntil(unequipWorld, () => t1.hp < 100, 30);
    expect(t1.hp).toBe(82);
    expect(a1.hp).toBeCloseTo(50 + 18 * 0.1, 6);

    // Equip after cast: the direct-hit snapshot had no Vampiric Spark.
    const equipWorld = new World({ seed: 1, mapData: OPEN_MAP });
    const a2 = equipWorld.addPlayer('a', { x: 0, y: 0 });
    const t2 = equipWorld.addPlayer('t', { x: 150, y: 0 });
    a2.hp = 50;
    a2.lastDamageAt = equipWorld.now;
    castLmb(equipWorld, a2.id, 1000, 0);
    expect(equipWorld.grantRune(a2.id, 'vampiric-spark')).toBe(true);
    advanceUntil(equipWorld, () => t2.hp < 100, 30);
    expect(t2.hp).toBe(82);
    expect(a2.hp).toBeCloseTo(50, 6);

    // Equip after cast with Cinder: direct hit is snapshot-scoped (no heal),
    // explosion uses the live equipped rune (heals 20 * 0.1 = 2).
    const liveWorld = new World({ seed: 1, mapData: OPEN_MAP });
    const a3 = liveWorld.addPlayer('a', { x: 0, y: 0 });
    const t3 = liveWorld.addPlayer('t', { x: 200, y: 0 });
    a3.hp = 50;
    a3.lastDamageAt = liveWorld.now;
    liveWorld.setLmbSpell(a3.id, 'cinder-bomb');
    castLmb(liveWorld, a3.id, 1000, 0);
    expect(liveWorld.grantRune(a3.id, 'vampiric-spark')).toBe(true);
    advanceUntil(liveWorld, () => liveWorld.cinderFields.size > 0, 60);
    expect(t3.hp).toBe(68); // 12 direct + 20 explosion
    expect(a3.hp).toBeCloseTo(50 + 20 * 0.1, 6);
    expect(a3.hp).toBeCloseTo(52, 6);
  });

  it('Cinder Bomb direct hit, explosion, and field ticks each heal 10% of actual damage', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const caster = world.addPlayer('caster', { x: 0, y: 0 });
    const target = world.addPlayer('target', { x: 200, y: 0 });
    caster.hp = 50;
    caster.lastDamageAt = world.now;
    world.setLmbSpell(caster.id, 'cinder-bomb');
    expect(world.grantRune(caster.id, 'vampiric-spark')).toBe(true);

    castLmb(world, caster.id, 1000, 0);
    advanceUntil(world, () => world.cinderFields.size > 0, 60);
    // Direct 12 + explosion 20 = 32 actual damage -> 3.2 heal before ticks.
    expect(target.hp).toBe(68);
    expect(caster.hp).toBeCloseTo(50 + 32 * 0.1, 6);
    expect(caster.hp).toBeCloseTo(53.2, 6);

    stepMany(world, 15);
    expect(target.hp).toBe(58);
    expect(caster.hp).toBeCloseTo(54.2, 6);
    stepMany(world, 15);
    expect(target.hp).toBe(48);
    expect(caster.hp).toBeCloseTo(55.2, 6);
    expect(world.cinderFields.size).toBe(0);
    expect(caster.icds.has('vampiric-spark')).toBe(false);
  });

  it('Counter blast heals its owner 10% of actual damage; the absorbed hit deals 0 and heals nothing', () => {
    // Defender with Vampiric Spark absorbs an Arcane Bolt and fires Counter.
    const blastWorld = new World({ seed: 1, mapData: OPEN_MAP });
    const attacker = blastWorld.addPlayer('attacker', { x: 0, y: 0 });
    const defender = blastWorld.addPlayer('defender', { x: 150, y: 0 });
    attacker.hp = 50;
    attacker.lastDamageAt = blastWorld.now;
    defender.hp = 50;
    defender.lastDamageAt = blastWorld.now;
    blastWorld.setRmbSpell(defender.id, 'counter');
    expect(blastWorld.grantRune(defender.id, 'vampiric-spark')).toBe(true);

    blastWorld.enqueueInput(
      defender.id,
      input(0, { pressedMask: INPUT_PRESSED.RMB, aimX: 1000, aimY: 0 }),
    );
    blastWorld.enqueueInput(
      attacker.id,
      input(0, { pressedMask: INPUT_PRESSED.LMB, aimX: 1000, aimY: 0 }),
    );
    blastWorld.step(SIM_DT_SEC);
    expect(defender.counterUntil).toBeGreaterThan(blastWorld.now);
    advanceUntil(blastWorld, () => attacker.hp < 50, 20);
    // Counter blast (35) hits the attacker (distance 150, radius 160 + 20).
    expect(attacker.hp).toBe(15);
    expect(defender.hp).toBeCloseTo(50 + 35 * 0.1, 6);
    expect(defender.hp).toBeCloseTo(53.5, 6);
    expect(defender.icds.has('vampiric-spark')).toBe(false);

    // Attacker with Vampiric Spark: its own absorbed hit is 0 actual damage,
    // so it still only loses the 35 blast damage (15, not 16.8).
    const absorbWorld = new World({ seed: 1, mapData: OPEN_MAP });
    const absorbAttacker = absorbWorld.addPlayer('attacker', { x: 0, y: 0 });
    const absorbDefender = absorbWorld.addPlayer('defender', { x: 150, y: 0 });
    absorbAttacker.hp = 50;
    absorbAttacker.lastDamageAt = absorbWorld.now;
    absorbDefender.hp = 50;
    absorbDefender.lastDamageAt = absorbWorld.now;
    absorbWorld.setRmbSpell(absorbDefender.id, 'counter');
    expect(absorbWorld.grantRune(absorbAttacker.id, 'vampiric-spark')).toBe(
      true,
    );
    absorbWorld.enqueueInput(
      absorbDefender.id,
      input(0, { pressedMask: INPUT_PRESSED.RMB, aimX: 1000, aimY: 0 }),
    );
    absorbWorld.enqueueInput(
      absorbAttacker.id,
      input(0, { pressedMask: INPUT_PRESSED.LMB, aimX: 1000, aimY: 0 }),
    );
    absorbWorld.step(SIM_DT_SEC);
    advanceUntil(absorbWorld, () => absorbAttacker.hp < 50, 20);
    expect(absorbDefender.hp).toBe(50);
    expect(absorbAttacker.hp).toBe(15);
    expect(absorbAttacker.icds.has('vampiric-spark')).toBe(false);
  });

  it('Arcane Trail puddle hazard tick heals 10% of actual damage (6 -> 0.6)', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const caster = world.addPlayer('caster', { x: 0, y: 0 });
    // Off the flight line (no direct hit) but inside the x = 90 puddle (55 <= 45 + 20).
    const target = world.addPlayer('target', { x: 90, y: 55 });
    caster.hp = 50;
    caster.lastDamageAt = world.now;
    expect(world.grantRune(caster.id, 'vampiric-spark')).toBe(true);
    expect(world.grantRune(caster.id, 'arcane-trail')).toBe(true);
    world.setLmbSpell(caster.id, 'arcane-bolt');

    castLmb(world, caster.id, 1000, 0);
    advanceUntil(world, () => world.puddles.size > 0, 30);
    const puddle = [...world.puddles.values()][0];
    expect(puddle).toBeDefined();
    if (puddle === undefined) return;
    expect(puddle.x).toBeCloseTo(90, 3);
    expect(target.hp).toBe(100);
    expect(caster.hp).toBeCloseTo(50, 6);

    advanceUntil(world, () => target.hp < 100, 30);
    expect(target.hp).toBe(94);
    expect(caster.hp).toBeCloseTo(50 + 6 * 0.1, 6);
    expect(caster.hp).toBeCloseTo(50.6, 6);
    expect(caster.icds.has('vampiric-spark')).toBe(false);
  });
});

describe('FEAT-010 Vampiric Spark mob damage healing (independent)', () => {
  it('direct hit on a mob heals 10% of actual damage', () => {
    const world = new World({ seed: 1, mapData: wispMap() });
    const wisp = [...world.mobs.values()][0];
    expect(wisp?.kind).toBe('wisp');
    if (wisp === undefined) return;
    expect(wisp.x).toBe(600);
    const caster = world.addPlayer('caster', { x: 0, y: 0 });
    caster.hp = 50;
    caster.lastDamageAt = world.now;
    expect(world.grantRune(caster.id, 'vampiric-spark')).toBe(true);
    world.setLmbSpell(caster.id, 'arcane-bolt');

    castLmb(world, caster.id, 1000, 0);
    advanceUntil(world, () => wisp.hp < 60, 40);
    expect(wisp.hp).toBe(42); // 60 - 18 direct
    expect(caster.hp).toBeCloseTo(50 + 18 * 0.1, 6);
    expect(caster.hp).toBeCloseTo(51.8, 6);
    expect(caster.icds.has('vampiric-spark')).toBe(false);
  });

  it('explosion and lingering-field hazard on a mob each heal 10% of actual damage', () => {
    const world = new World({ seed: 1, mapData: wispMap() });
    const wisp = [...world.mobs.values()][0];
    expect(wisp?.kind).toBe('wisp');
    if (wisp === undefined) return;
    const caster = world.addPlayer('caster', { x: 0, y: 0 });
    caster.hp = 50;
    caster.lastDamageAt = world.now;
    world.setLmbSpell(caster.id, 'cinder-bomb');
    expect(world.grantRune(caster.id, 'vampiric-spark')).toBe(true);

    castLmb(world, caster.id, 1000, 0);
    advanceUntil(world, () => world.cinderFields.size > 0, 60);
    // Max-range explosion at x = 560 (radius 120) hits the wisp at x = 600.
    expect(wisp.hp).toBe(40); // 60 - 20 explosion
    expect(caster.hp).toBeCloseTo(50 + 20 * 0.1, 6);
    expect(caster.hp).toBeCloseTo(52, 6);

    stepMany(world, 15);
    expect(wisp.hp).toBe(30);
    expect(caster.hp).toBeCloseTo(53, 6);
    stepMany(world, 15);
    expect(wisp.hp).toBe(20);
    expect(caster.hp).toBeCloseTo(54, 6);
    expect(world.cinderFields.size).toBe(0);
    expect(caster.icds.has('vampiric-spark')).toBe(false);
  });
});

describe('FEAT-010 Vampiric Spark guards, rounding, and clamping (independent)', () => {
  it('zero actual damage (protected, invulnerable, mob overkill) heals nothing or only actual damage', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const attacker = world.addPlayer('attacker', { x: 0, y: 0 });
    const protectedTarget = world.addPlayer('protected', { x: 150, y: 0 });
    const invulnerableTarget = world.addPlayer('invulnerable', {
      x: 300,
      y: 0,
    });
    attacker.hp = 50;
    attacker.lastDamageAt = world.now;
    expect(world.grantRune(attacker.id, 'vampiric-spark')).toBe(true);

    protectedTarget.protectedUntil = 10;
    invulnerableTarget.counterInvulnerableUntil = 10;
    expect(
      world.applyDamage(protectedTarget.id, 30, attacker.id, 'explosion'),
    ).toBe(0);
    expect(
      world.applyDamage(protectedTarget.id, 10, attacker.id, 'hazard'),
    ).toBe(0);
    expect(
      world.applyDamage(invulnerableTarget.id, 30, attacker.id, 'explosion'),
    ).toBe(0);
    expect(
      world.applyDamage(invulnerableTarget.id, 10, attacker.id, 'hazard'),
    ).toBe(0);
    expect(protectedTarget.hp).toBe(100);
    expect(invulnerableTarget.hp).toBe(100);
    expect(attacker.hp).toBeCloseTo(50, 6);

    // Mob zero-damage event heals nothing; overkill heals only actual HP removed.
    const mobWorld = new World({ seed: 1, mapData: wispMap() });
    const wisp = [...mobWorld.mobs.values()][0];
    expect(wisp).toBeDefined();
    if (wisp === undefined) return;
    const mobAttacker = mobWorld.addPlayer('attacker', { x: 0, y: 0 });
    mobAttacker.hp = 50;
    mobAttacker.lastDamageAt = mobWorld.now;
    expect(mobWorld.grantRune(mobAttacker.id, 'vampiric-spark')).toBe(true);

    expect(mobWorld.applyDamageToMob(wisp.id, 0, mobAttacker.id, 'direct')).toBe(
      0,
    );
    expect(mobAttacker.hp).toBeCloseTo(50, 6);
    wisp.hp = 5;
    expect(mobWorld.applyDamageToMob(wisp.id, 18, mobAttacker.id, 'direct')).toBe(
      5,
    );
    expect(wisp.alive).toBe(false);
    expect(mobAttacker.hp).toBeCloseTo(50 + 5 * 0.1, 6);
    expect(mobAttacker.hp).toBeCloseTo(50.5, 6);
  });

  it('rounds heals from actual damage, clamps at Max HP, and skips dead owners including posthumous projectiles', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const attacker = world.addPlayer('attacker', { x: 0, y: 0 });
    const target = world.addPlayer('target', { x: 150, y: 0 });
    attacker.hp = 50;
    attacker.lastDamageAt = world.now;
    expect(world.grantRune(attacker.id, 'vampiric-spark')).toBe(true);

    // 7 actual damage -> 0.7 heal.
    expect(world.applyDamage(target.id, 7, attacker.id, 'explosion')).toBe(7);
    expect(attacker.hp).toBeCloseTo(50.7, 6);
    expect(attacker.icds.has('vampiric-spark')).toBe(false);

    // Clamp at Max HP: 30 actual -> 3 heal from 99.5 clamps to 100.
    attacker.hp = 99.5;
    expect(world.applyDamage(target.id, 30, attacker.id, 'explosion')).toBe(30);
    expect(attacker.hp).toBe(100);
    expect(attacker.hp).toBeLessThanOrEqual(attacker.maxHp);

    // Dead owner (rune still equipped) -> damage applies, no heal.
    attacker.hp = 0;
    attacker.alive = false;
    expect(world.applyDamage(target.id, 10, attacker.id, 'hazard')).toBe(10);
    expect(attacker.hp).toBe(0);

    // Posthumous direct hit: projectile still damages, dead owner heals nothing.
    const posthumous = new World({ seed: 1, mapData: OPEN_MAP });
    const deadAttacker = posthumous.addPlayer('dead-attacker', { x: 0, y: 0 });
    const victim = posthumous.addPlayer('victim', { x: 400, y: 0 });
    deadAttacker.hp = 50;
    deadAttacker.lastDamageAt = posthumous.now;
    expect(posthumous.grantRune(deadAttacker.id, 'vampiric-spark')).toBe(true);
    posthumous.setLmbSpell(deadAttacker.id, 'arcane-bolt');
    castLmb(posthumous, deadAttacker.id, 1000, 0);
    expect(posthumous.applyDamage(deadAttacker.id, 1000)).toBeGreaterThan(0);
    expect(deadAttacker.alive).toBe(false);
    expect(deadAttacker.hp).toBe(0);
    stepMany(posthumous, 30);
    expect(victim.hp).toBe(82);
    expect(deadAttacker.hp).toBe(0);
  });
});
