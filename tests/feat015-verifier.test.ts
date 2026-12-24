import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  INPUT_PRESSED,
  RUNE_IDS,
  RUNE_TUNING,
  SIM_DT_SEC,
  STARTER_MAP,
  WORLD,
  isValidInputFrame,
  type InputFrame,
  type MapData,
  type RuneId,
  type RuneSlotIndex,
} from '@spellrune/shared';
import { World } from '../packages/server/src/sim/World.js';
import { sanitizeInputFrame } from '../packages/server/src/room/inputSanitizer.js';
import {
  findHoveredGroundRune,
  type HoverableDrop,
} from '../packages/client/src/ui/hud.js';

const OPEN_MAP: MapData = {
  ...STARTER_MAP,
  colliders: [],
  camps: [],
  sanctums: [],
};
const TIME_EPSILON = 1e-9;

function input(seq: number, overrides: Partial<InputFrame> = {}): InputFrame {
  return {
    seq,
    heldMask: 0,
    pressedMask: 0,
    moveX: 0,
    moveY: 0,
    aimX: 500,
    aimY: 0,
    slotKey: null,
    ...overrides,
  };
}

function stepMany(world: World, ticks: number): void {
  for (let i = 0; i < ticks; i += 1) {
    world.step(SIM_DT_SEC);
  }
}

function makeWorld(seed = 11): World {
  return new World({ seed, mapData: OPEN_MAP });
}

function runeDrops(world: World) {
  return [...world.drops.values()].filter((drop) => drop.kind === 'rune');
}

function onlyRuneDrop(world: World) {
  const drops = runeDrops(world);
  expect(drops).toHaveLength(1);
  const drop = drops[0];
  if (drop === undefined) {
    throw new Error('expected exactly one rune drop');
  }
  return drop;
}

describe('FEAT-015 independent — rune drop success (RULES §5)', () => {
  it('drops the addressed slot rune at the player centre with the RULES §5 ground-drop fields', () => {
    const world = makeWorld();
    const player = world.addPlayer('p', { x: 120.5, y: -300.25 });
    world.grantRune(player.id, 'hawk-eye', 0);
    world.grantRune(player.id, 'vitality-stone', 1);
    world.grantRune(player.id, 'second-wind', 3);
    expect(player.maxHp).toBe(200);

    world.enqueueInput(player.id, input(0, { slotKey: 1 }));
    world.step(SIM_DT_SEC);

    expect(player.runes).toEqual(['hawk-eye', null, null, 'second-wind']);
    expect(player.maxHp).toBe(100);
    expect(world.drops.size).toBe(1);
    const drop = onlyRuneDrop(world);
    expect(drop.kind).toBe('rune');
    expect(drop.runeId).toBe('vitality-stone');
    expect(drop.stoneId).toBeNull();
    expect(drop.x).toBe(120.5);
    expect(drop.y).toBe(-300.25);
    expect(drop.radius).toBe(12);
    expect(drop.droppedBy).toBe(player.id);
    expect(drop.expiresAt).toBeCloseTo(
      world.now + WORLD.groundDropDespawnSec,
      9,
    );
    expect(drop.expiresAt).toBeCloseTo(SIM_DT_SEC + 45, 9);
    expect(world.runePool.locationOf('vitality-stone')).toEqual({
      kind: 'ground',
      dropId: drop.id,
    });
    expect(world.runePool.locationOf('hawk-eye')).toEqual({
      kind: 'equipped',
      playerId: player.id,
    });
    expect(world.runePool.locationOf('second-wind')).toEqual({
      kind: 'equipped',
      playerId: player.id,
    });
  });

  it('recomputes stats on drop: Vitality Stone removal restores Max HP at preserved HP%', () => {
    const world = makeWorld();
    const player = world.addPlayer('p', { x: 0, y: -800 });
    world.grantRune(player.id, 'vitality-stone', 0);
    world.grantRune(player.id, 'magical-boots', 1);
    expect(player.maxHp).toBe(200);
    expect(player.stats.moveSpeed).toBeCloseTo(364, 6);

    world.applyDamage(player.id, 73);
    expect(player.hp).toBe(127); // 63.5% of 200

    world.enqueueInput(player.id, input(0, { slotKey: 0 }));
    world.step(SIM_DT_SEC);

    expect(player.maxHp).toBe(100);
    expect(player.hp).toBeCloseTo(63.5, 5); // RULES §2.5 1e-5 tolerance
    expect(player.runes).toEqual([null, 'magical-boots', null, null]);
    expect(player.stats.moveSpeed).toBeCloseTo(364, 6);
    expect(world.runePool.locationOf('vitality-stone')).toEqual({
      kind: 'ground',
      dropId: onlyRuneDrop(world).id,
    });
  });

  it('recomputes stats on drop: Glass Archmage removal restores Max HP/multipliers at preserved HP% and keeps running cooldown durations', () => {
    const world = makeWorld();
    const player = world.addPlayer('p', { x: 0, y: -800 });
    world.grantRune(player.id, 'glass-archmage', 0);
    expect(player.maxHp).toBe(50);
    expect(player.stats.lmbDamageMultiplier).toBeCloseTo(2, 6);
    expect(player.stats.projectileSizeMultiplier).toBeCloseTo(2, 6);
    player.lmbReadyAt = 5;
    player.lmbCooldownSec = 0.35;

    world.applyDamage(player.id, 17);
    expect(player.hp).toBe(33); // 66% of 50

    world.enqueueInput(player.id, input(0, { slotKey: 0 }));
    world.step(SIM_DT_SEC);

    expect(player.maxHp).toBe(100);
    expect(player.hp).toBeCloseTo(66, 5);
    expect(player.stats.lmbDamageMultiplier).toBe(1);
    expect(player.stats.projectileSizeMultiplier).toBe(1);
    expect(player.lmbReadyAt).toBe(5);
    expect(player.lmbCooldownSec).toBe(0.35);
    expect(player.runes).toEqual([null, null, null, null]);
    expect(world.runePool.locationOf('glass-archmage')).toEqual({
      kind: 'ground',
      dropId: onlyRuneDrop(world).id,
    });
  });

  it('keeps current HP exact when dropping a rune that does not change Max HP', () => {
    const world = makeWorld();
    const player = world.addPlayer('p', { x: 0, y: -800 });
    world.grantRune(player.id, 'magical-boots', 0);
    world.applyDamage(player.id, 62.876544);
    const hpBefore = player.hp;
    expect(hpBefore).toBe(37.123456);
    expect(player.stats.moveSpeed).toBeCloseTo(364, 6);

    world.enqueueInput(player.id, input(0, { slotKey: 0 }));
    world.step(SIM_DT_SEC);

    expect(player.maxHp).toBe(100);
    expect(player.hp).toBe(hpBefore);
    expect(player.stats.moveSpeed).toBe(280);
    expect(player.runes[0]).toBeNull();
  });
});

describe('FEAT-015 independent — rune drop no-ops (RULES §5)', () => {
  it('no-op for an empty slot: no drop, stat, HP, cooldown, or RNG change', () => {
    const world = makeWorld();
    const player = world.addPlayer('p', { x: 10, y: -800 });
    world.grantRune(player.id, 'hawk-eye', 2);
    world.applyDamage(player.id, 40);
    player.lmbReadyAt = 2;
    player.lmbCooldownSec = 0.35;
    player.rmbReadyAt = 3;
    player.rmbCooldownSec = 12;
    player.dashReadyAt = 4;
    player.dashCooldownSec = 2.2;
    const statsBefore = { ...player.stats };
    const hpBefore = player.hp;
    const staminaBefore = player.stamina;
    const lastLmbCastAtBefore = player.lastLmbCastAt;
    const rngBefore = world.rng.getState();

    const slots = [0, 1, 3] as const;
    slots.forEach((slot, seq) => {
      world.enqueueInput(player.id, input(seq, { slotKey: slot }));
    });
    for (let tick = 0; tick < slots.length; tick += 1) {
      world.step(SIM_DT_SEC);
    }

    expect(world.drops.size).toBe(0);
    expect(player.runes).toEqual([null, null, 'hawk-eye', null]);
    expect(world.runePool.locationOf('hawk-eye')).toEqual({
      kind: 'equipped',
      playerId: player.id,
    });
    expect(player.stats).toEqual(statsBefore);
    expect(player.hp).toBe(hpBefore);
    expect(player.stamina).toBe(staminaBefore);
    expect(world.rng.getState()).toBe(rngBefore);
    expect(player.lmbReadyAt).toBe(2);
    expect(player.lmbCooldownSec).toBe(0.35);
    expect(player.rmbReadyAt).toBe(3);
    expect(player.rmbCooldownSec).toBe(12);
    expect(player.dashReadyAt).toBe(4);
    expect(player.dashCooldownSec).toBe(2.2);
    expect(player.lastLmbCastAt).toBe(lastLmbCastAtBefore);
    expect(world.projectiles.size).toBe(0);
    expect(player.lastProcessedSeq).toBe(2);
  });

  it('no-op for a dead player: queued slotKey is drained without dropping or mutating remaining runes', () => {
    const world = makeWorld();
    const victim = world.addPlayer('victim', { x: 0, y: -800 });
    world.addPlayer('bystander', { x: 400, y: -800 });
    world.grantRune(victim.id, 'hawk-eye', 0);
    world.grantRune(victim.id, 'second-wind', 1);

    world.applyDamage(victim.id, 1000);
    expect(victim.alive).toBe(false);
    const dropsAfterDeath = world.drops.size;
    expect(dropsAfterDeath).toBe(1);
    const remainingSlot = victim.runes.findIndex((rune) => rune !== null);
    expect(remainingSlot).toBeGreaterThanOrEqual(0);
    const remainingRune = victim.runes[remainingSlot];
    expect(remainingRune).not.toBeNull();
    if (remainingRune === null || remainingRune === undefined) return;

    world.enqueueInput(
      victim.id,
      input(0, { slotKey: remainingSlot as RuneSlotIndex }),
    );
    world.step(SIM_DT_SEC);

    expect(victim.inputQueue).toHaveLength(0);
    expect(victim.lastProcessedSeq).toBe(0);
    expect(world.drops.size).toBe(dropsAfterDeath);
    expect(victim.runes[remainingSlot]).toBe(remainingRune);
    expect(world.runePool.locationOf(remainingRune)).toEqual({
      kind: 'equipped',
      playerId: victim.id,
    });
  });

  it('no-op for an unspawned player', () => {
    const world = makeWorld();
    const player = world.addUnspawnedPlayer('p');
    world.addPlayer('o', { x: 400, y: -800 });
    expect(player.alive).toBe(false);
    expect(player.spawned).toBe(false);
    expect(world.grantRune(player.id, 'hawk-eye', 0)).toBe(true);
    const statsBefore = { ...player.stats };

    world.enqueueInput(player.id, input(0, { slotKey: 0 }));
    world.step(SIM_DT_SEC);

    expect(world.drops.size).toBe(0);
    expect(player.runes).toEqual(['hawk-eye', null, null, null]);
    expect(player.stats).toEqual(statsBefore);
    expect(player.lastProcessedSeq).toBe(0);
    expect(world.runePool.locationOf('hawk-eye')).toEqual({
      kind: 'equipped',
      playerId: player.id,
    });
  });
});

describe('FEAT-015 independent — drop allowed while protected/Overloaded/grappled/pulled (RULES §5, §2.5, §3.4, §4.8)', () => {
  it('is allowed while respawn-protected and does not end or cancel protection', () => {
    const world = makeWorld();
    const player = world.addPlayer('p', { x: 0, y: -800 });
    world.addPlayer('e', { x: 400, y: -800 });
    world.applyDamage(player.id, 1000);
    stepMany(world, Math.ceil(3 * 30) + 1);
    expect(world.revivePlayer(player.id)).toBe(true);
    expect(player.alive).toBe(true);
    expect(player.protectedUntil).toBeGreaterThan(world.now);
    const protectedUntil = player.protectedUntil;
    expect(world.grantRune(player.id, 'magical-boots', 0)).toBe(true);

    world.enqueueInput(player.id, input(0, { slotKey: 0 }));
    world.step(SIM_DT_SEC);

    expect(player.runes[0]).toBeNull();
    const drop = onlyRuneDrop(world);
    expect(drop.runeId).toBe('magical-boots');
    expect(drop.droppedBy).toBe(player.id);
    expect(drop.x).toBeCloseTo(player.x, 9);
    expect(drop.y).toBeCloseTo(player.y, 9);
    expect(player.protectedUntil).toBe(protectedUntil);
    expect(world.isImmune(player)).toBe(true);
    expect(player.stats.moveSpeed).toBe(280);
  });

  it('is allowed while Overloaded and leaves Overload state and stamina unchanged', () => {
    const world = makeWorld();
    const player = world.addPlayer('p', { x: 0, y: -800 });
    world.grantRune(player.id, 'hawk-eye', 0);
    player.stamina = 0;
    player.overloaded = true;
    player.lastStaminaSpendAt = world.now;

    world.enqueueInput(player.id, input(0, { slotKey: 0 }));
    world.step(SIM_DT_SEC);

    expect(player.runes[0]).toBeNull();
    expect(onlyRuneDrop(world).runeId).toBe('hawk-eye');
    expect(player.overloaded).toBe(true);
    expect(player.stamina).toBe(0);
    expect(player.lastStaminaSpendAt).toBe(0);
  });

  it('is allowed while grappled and drops at the post-grapple player centre', () => {
    const world = makeWorld();
    const player = world.addPlayer('p', { x: 0, y: -800 });
    world.grantRune(player.id, 'hawk-eye', 0);
    world.startGrapple(player.id, { x: 300, y: -800 });

    world.enqueueInput(player.id, input(0, { slotKey: 0, moveX: -1 }));
    world.step(SIM_DT_SEC);

    expect(player.grappleTarget).not.toBeNull();
    expect(player.x).toBeCloseTo(800 / 30, 6);
    const drop = onlyRuneDrop(world);
    expect(drop.runeId).toBe('hawk-eye');
    expect(drop.x).toBeCloseTo(player.x, 9);
    expect(drop.y).toBeCloseTo(player.y, 9);
    expect(drop.droppedBy).toBe(player.id);
  });

  it('is allowed while pulled and drops at the post-pull player centre', () => {
    const world = makeWorld();
    const player = world.addPlayer('p', { x: 0, y: -800 });
    const puller = world.addPlayer('q', { x: 300, y: -800 });
    world.grantRune(player.id, 'hawk-eye', 0);
    player.pullSourceId = puller.id;
    player.pullTimeLeft = 0.6;

    world.enqueueInput(player.id, input(0, { slotKey: 0, moveX: -1 }));
    world.step(SIM_DT_SEC);

    expect(player.pullSourceId).toBe(puller.id);
    expect(player.x).toBeCloseTo(800 / 30, 6);
    const drop = onlyRuneDrop(world);
    expect(drop.runeId).toBe('hawk-eye');
    expect(drop.x).toBeCloseTo(player.x, 9);
    expect(drop.y).toBeCloseTo(player.y, 9);
  });

  it('does not reset the Overcharge idle timer: an idle-primed cast still fires empowered after a drop frame', () => {
    const world = makeWorld();
    const player = world.addPlayer('p', { x: 0, y: -800 });
    world.grantRune(player.id, 'overcharge', 0);
    world.grantRune(player.id, 'long-dash', 1);
    stepMany(world, 46);
    expect(world.now).toBeCloseTo(46 / 30, 9);
    expect(player.lastLmbCastAt).toBe(0);

    world.enqueueInput(player.id, input(0, { slotKey: 1 }));
    world.step(SIM_DT_SEC);
    expect(player.runes[1]).toBeNull();
    expect(player.lastLmbCastAt).toBe(0);

    world.enqueueInput(
      player.id,
      input(1, { pressedMask: INPUT_PRESSED.LMB, aimX: 1000, aimY: -800 }),
    );
    world.step(SIM_DT_SEC);
    const projectile = [...world.projectiles.values()][0];
    expect(projectile).toBeDefined();
    if (projectile === undefined) return;
    expect(projectile.snapshot.damage).toBeCloseTo(18 * 1.5, 6);
    expect(projectile.snapshot.radius).toBeCloseTo(12 * 1.5, 6);
    expect(player.lastLmbCastAt).toBeCloseTo(world.now, 9);
  });

  it('is not a cast: no Catalyst Surge trigger/consume and no stamina/cooldown side effects', () => {
    const world = makeWorld();
    const player = world.addPlayer('p', { x: 0, y: -800 });
    world.grantRune(player.id, 'catalyst-surge', 0);
    world.grantRune(player.id, 'long-dash', 1);
    player.stamina = 20;
    player.lastStaminaSpendAt = world.now;
    player.lmbReadyAt = 0.05;
    player.lmbCooldownSec = 0.35;
    player.rmbReadyAt = 0;
    player.rmbCooldownSec = 12;
    player.dashReadyAt = 0.25;
    player.dashCooldownSec = 2.2;
    const snapshot = {
      lmbReadyAt: player.lmbReadyAt,
      lmbCooldownSec: player.lmbCooldownSec,
      rmbReadyAt: player.rmbReadyAt,
      rmbCooldownSec: player.rmbCooldownSec,
      dashReadyAt: player.dashReadyAt,
      dashCooldownSec: player.dashCooldownSec,
      lastLmbCastAt: player.lastLmbCastAt,
      lastStaminaSpendAt: player.lastStaminaSpendAt,
      stamina: player.stamina,
      catalystEmpowered: player.catalystEmpowered,
    };

    world.enqueueInput(player.id, input(0, { slotKey: 1 }));
    world.step(SIM_DT_SEC);

    expect(player.runes[1]).toBeNull();
    expect(onlyRuneDrop(world).runeId).toBe('long-dash');
    expect(world.projectiles.size).toBe(0);
    expect(player.catalystEmpowered).toBe(false);
    expect({
      lmbReadyAt: player.lmbReadyAt,
      lmbCooldownSec: player.lmbCooldownSec,
      rmbReadyAt: player.rmbReadyAt,
      rmbCooldownSec: player.rmbCooldownSec,
      dashReadyAt: player.dashReadyAt,
      dashCooldownSec: player.dashCooldownSec,
      lastLmbCastAt: player.lastLmbCastAt,
      lastStaminaSpendAt: player.lastStaminaSpendAt,
      stamina: player.stamina,
      catalystEmpowered: player.catalystEmpowered,
    }).toEqual(snapshot);

    // Trigger Catalyst Surge with a valid RMB plan (Runic Wall placement).
    world.enqueueInput(
      player.id,
      input(1, { pressedMask: INPUT_PRESSED.RMB, aimX: 200, aimY: -800 }),
    );
    world.step(SIM_DT_SEC);
    expect(player.catalystEmpowered).toBe(true);
    expect(player.stamina).toBeCloseTo(70, 5); // 20 + 50% of 100

    // Dropping Catalyst Surge itself neither triggers nor consumes the primed cast.
    world.enqueueInput(player.id, input(2, { slotKey: 0 }));
    world.step(SIM_DT_SEC);
    expect(player.runes[0]).toBeNull();
    expect(player.catalystEmpowered).toBe(true);
    expect(player.empowerDamageMultiplier).toBeCloseTo(
      RUNE_TUNING.catalystSurge.damageMultiplier,
      6,
    );
    expect(player.empowerSizeMultiplier).toBeCloseTo(
      RUNE_TUNING.catalystSurge.sizeMultiplier,
      6,
    );

    // The next executed LMB consumes the prime, proving the drop did not.
    world.enqueueInput(
      player.id,
      input(3, { pressedMask: INPUT_PRESSED.LMB, aimX: 1000, aimY: -800 }),
    );
    world.step(SIM_DT_SEC);
    const projectile = [...world.projectiles.values()][0];
    expect(projectile).toBeDefined();
    if (projectile === undefined) return;
    expect(projectile.snapshot.damage).toBeCloseTo(18 * 1.3, 6);
    expect(projectile.snapshot.radius).toBeCloseTo(12 * 1.2, 6);
    expect(player.catalystEmpowered).toBe(false);
  });
});

describe('FEAT-015 independent — self-pickup guard D24 (RULES §5)', () => {
  it('keeps the dropper from picking up their own drop across many overlapping ticks', () => {
    const world = makeWorld();
    const player = world.addPlayer('p', { x: 0, y: -800 });
    world.grantRune(player.id, 'long-dash', 0);
    world.enqueueInput(player.id, input(0, { slotKey: 0 }));
    world.step(SIM_DT_SEC);
    const drop = onlyRuneDrop(world);
    expect(drop.droppedBy).toBe(player.id);

    stepMany(world, 120);

    expect(world.drops.has(drop.id)).toBe(true);
    expect(drop.droppedBy).toBe(player.id);
    expect(player.runes[0]).toBeNull();
    expect(world.runePool.locationOf('long-dash')).toEqual({
      kind: 'ground',
      dropId: drop.id,
    });
  });

  it('lets another overlapping player pick up the drop immediately in the same tick regardless of id order', () => {
    const world = makeWorld();
    const taker = world.addPlayer('taker', { x: 0, y: -800 });
    const dropper = world.addPlayer('dropper', { x: 0, y: -800 });
    world.grantRune(dropper.id, 'long-dash', 0);

    world.enqueueInput(dropper.id, input(0, { slotKey: 0 }));
    world.step(SIM_DT_SEC);

    expect(world.drops.size).toBe(0);
    expect(dropper.runes[0]).toBeNull();
    expect(taker.runes).toEqual(['long-dash', null, null, null]);
    expect(world.runePool.locationOf('long-dash')).toEqual({
      kind: 'equipped',
      playerId: taker.id,
    });
  });

  it('lets another player arriving later pick up while the dropper is still overlapping (guard is dropper-only)', () => {
    const world = makeWorld();
    const dropper = world.addPlayer('dropper', { x: 0, y: -800 });
    const late = world.addPlayer('late', { x: 300, y: -800 });
    world.grantRune(dropper.id, 'long-dash', 0);
    world.enqueueInput(dropper.id, input(0, { slotKey: 0 }));
    world.step(SIM_DT_SEC);
    const drop = onlyRuneDrop(world);

    stepMany(world, 10);
    expect(drop.droppedBy).toBe(dropper.id);

    late.x = drop.x;
    late.y = drop.y;
    world.step(SIM_DT_SEC);

    expect(world.drops.has(drop.id)).toBe(false);
    expect(late.runes[0]).toBe('long-dash');
    expect(dropper.runes[0]).toBeNull();
  });

  it('holds the guard at exactly player.radius + drop.radius and clears strictly beyond; returning equips the lowest empty slot', () => {
    const world = makeWorld();
    const player = world.addPlayer('p', { x: 0, y: -800 });
    world.grantRune(player.id, 'hawk-eye', 0);
    world.grantRune(player.id, 'long-dash', 1);
    world.grantRune(player.id, 'second-wind', 3);
    world.enqueueInput(player.id, input(0, { slotKey: 3 }));
    world.step(SIM_DT_SEC);
    const drop = onlyRuneDrop(world);
    expect(player.runes).toEqual(['hawk-eye', 'long-dash', null, null]);
    const boundary = player.stats.radius + drop.radius;
    expect(boundary).toBe(32);

    // Exactly on the boundary: guard holds.
    player.x = drop.x + boundary;
    player.y = drop.y;
    world.step(SIM_DT_SEC);
    expect(world.drops.has(drop.id)).toBe(true);
    expect(drop.droppedBy).toBe(player.id);
    expect(player.runes).toEqual(['hawk-eye', 'long-dash', null, null]);

    // Within TIME_EPSILON of the boundary: still holds.
    player.x = drop.x + boundary + 1e-10;
    world.step(SIM_DT_SEC);
    expect(drop.droppedBy).toBe(player.id);

    // Strictly beyond the boundary: guard clears; still out of pickup range.
    player.x = drop.x + boundary + 1e-6;
    world.step(SIM_DT_SEC);
    expect(drop.droppedBy).toBeNull();
    expect(world.drops.has(drop.id)).toBe(true);
    expect(player.runes).toEqual(['hawk-eye', 'long-dash', null, null]);

    // Return onto the drop: equips into lowest-index empty slot (2).
    player.x = drop.x;
    player.y = drop.y;
    world.step(SIM_DT_SEC);
    expect(world.drops.has(drop.id)).toBe(false);
    expect(player.runes).toEqual(['hawk-eye', 'long-dash', 'second-wind', null]);
    expect(world.runePool.locationOf('second-wind')).toEqual({
      kind: 'equipped',
      playerId: player.id,
    });
  });

  it('clears the guard on the tick a dash carries the dropper beyond the pickup radius', () => {
    const world = makeWorld();
    const player = world.addPlayer('p', { x: 0, y: -800 });
    world.grantRune(player.id, 'hawk-eye', 0);
    world.grantRune(player.id, 'second-wind', 1);
    world.enqueueInput(player.id, input(0, { slotKey: 1 }));
    world.step(SIM_DT_SEC);
    const drop = onlyRuneDrop(world);
    expect(drop.droppedBy).toBe(player.id);

    world.enqueueInput(
      player.id,
      input(1, { pressedMask: INPUT_PRESSED.DASH, moveX: 1 }),
    );
    world.step(SIM_DT_SEC);

    expect(player.x - drop.x).toBeGreaterThan(
      player.stats.radius + drop.radius,
    );
    expect(drop.droppedBy).toBeNull();
    expect(world.drops.has(drop.id)).toBe(true);

    stepMany(world, 5); // finish the sweep before teleporting back
    player.x = drop.x;
    player.y = drop.y;
    world.step(SIM_DT_SEC);
    expect(world.drops.has(drop.id)).toBe(false);
    expect(player.runes).toEqual(['hawk-eye', 'second-wind', null, null]);
  });

  it('clears the guard on the tick a Recall reactivation teleports the dropper beyond the pickup radius', () => {
    const world = makeWorld();
    const player = world.addPlayer('p', { x: 0, y: -800 });
    world.setRmbSpell(player.id, 'recall-sigil');
    world.grantRune(player.id, 'hawk-eye', 0);
    world.grantRune(player.id, 'second-wind', 1);
    let seq = 0;
    const next = () => {
      const value = seq;
      seq += 1;
      return value;
    };

    // Place the Recall anchor at (0, -800).
    world.enqueueInput(
      player.id,
      input(next(), { pressedMask: INPUT_PRESSED.RMB, aimX: 100, aimY: -800 }),
    );
    world.step(SIM_DT_SEC);
    const anchor = player.recallAnchor;
    expect(anchor).not.toBeNull();
    if (anchor === null) return;

    // Walk right well beyond the 32 u pickup radius.
    for (let i = 0; i < 20; i += 1) {
      world.enqueueInput(
        player.id,
        input(next(), { moveX: 1, aimX: 500, aimY: -800 }),
      );
      world.step(SIM_DT_SEC);
    }
    expect(player.x - anchor.x).toBeGreaterThan(64);

    // Drop the rune here; the guard arms at the drop point.
    world.enqueueInput(
      player.id,
      input(next(), { slotKey: 1, aimX: 500, aimY: -800 }),
    );
    world.step(SIM_DT_SEC);
    const drop = onlyRuneDrop(world);
    expect(drop.droppedBy).toBe(player.id);
    expect(Math.hypot(drop.x - anchor.x, drop.y - anchor.y)).toBeGreaterThan(
      32,
    );

    // Recall reactivation teleports back to the anchor in the same tick;
    // the consequences phase clears the guard.
    world.enqueueInput(
      player.id,
      input(next(), { pressedMask: INPUT_PRESSED.RMB, aimX: 500, aimY: -800 }),
    );
    world.step(SIM_DT_SEC);
    expect(player.recallAnchor).toBeNull();
    expect(player.x).toBeCloseTo(anchor.x, 6);
    expect(player.y).toBeCloseTo(anchor.y, 6);
    expect(drop.droppedBy).toBeNull();
    expect(world.drops.has(drop.id)).toBe(true);

    // Walk back onto the drop and pick it up.
    player.x = drop.x;
    player.y = drop.y;
    world.step(SIM_DT_SEC);
    expect(world.drops.has(drop.id)).toBe(false);
    expect(player.runes).toEqual(['hawk-eye', 'second-wind', null, null]);
  });

  it('gives death drops, PvE generated drops, and Sparks no self-pickup guard', () => {
    const world = makeWorld();
    const victim = world.addPlayer('victim', { x: 0, y: -800 });
    const killer = world.addPlayer('killer', { x: 400, y: -800 });
    world.grantRune(victim.id, 'long-dash', 0);
    world.applyDamage(victim.id, 1000, killer.id);
    const deathDrop = onlyRuneDrop(world);
    expect(deathDrop.runeId).toBe('long-dash');
    expect(deathDrop.droppedBy).toBeNull();

    // No guard for the victim's own death drop: after revive, walking onto it picks it up.
    stepMany(world, 95);
    expect(world.revivePlayer(victim.id)).toBe(true);
    victim.x = deathDrop.x;
    victim.y = deathDrop.y;
    world.step(SIM_DT_SEC);
    expect(world.drops.has(deathDrop.id)).toBe(false);
    expect(victim.runes[0]).toBe('long-dash');

    const generated = world.spawnGeneratedDrop(1, { x: -300, y: -800 });
    expect(generated.kind).toBe('rune');
    expect(generated.droppedBy).toBeNull();
    const spark = world.spawnSparkDrop({ x: -200, y: -800 });
    expect(spark.kind).toBe('spark');
    expect(spark.droppedBy).toBeNull();
  });

  it('clears a stale guard deterministically when the dropper is removed and leaves the drop pickable by others', () => {
    const world = makeWorld();
    const dropper = world.addPlayer('dropper', { x: 0, y: -800 });
    const other = world.addPlayer('other', { x: 300, y: -800 });
    world.grantRune(dropper.id, 'hawk-eye', 0);
    world.enqueueInput(dropper.id, input(0, { slotKey: 0 }));
    world.step(SIM_DT_SEC);
    const drop = onlyRuneDrop(world);
    expect(drop.droppedBy).toBe(dropper.id);

    world.removePlayer(dropper.id);
    expect(world.players.has(dropper.id)).toBe(false);
    world.step(SIM_DT_SEC);
    expect(drop.droppedBy).toBeNull();
    expect(world.drops.has(drop.id)).toBe(true);

    other.x = drop.x;
    other.y = drop.y;
    world.step(SIM_DT_SEC);
    expect(world.drops.has(drop.id)).toBe(false);
    expect(other.runes[0]).toBe('hawk-eye');
    expect(world.runePool.locationOf('hawk-eye')).toEqual({
      kind: 'equipped',
      playerId: other.id,
    });
  });

  it('clears the guard deterministically when the dropper is eliminated (eliminatePlayer path)', () => {
    const world = makeWorld();
    const dropper = world.addPlayer('dropper', { x: 0, y: -800 });
    const other = world.addPlayer('other', { x: 300, y: -800 });
    world.grantRune(dropper.id, 'hawk-eye', 0);
    world.grantRune(dropper.id, 'long-dash', 1);
    world.enqueueInput(dropper.id, input(0, { slotKey: 0 }));
    world.step(SIM_DT_SEC);
    const voluntary = onlyRuneDrop(world);
    expect(voluntary.droppedBy).toBe(dropper.id);

    world.eliminatePlayer(dropper.id);
    expect(world.players.has(dropper.id)).toBe(false);
    const drops = runeDrops(world);
    expect(drops).toHaveLength(2);
    const deathDrop = drops.find((drop) => drop.id !== voluntary.id);
    expect(deathDrop).toBeDefined();
    expect(deathDrop?.runeId).toBe('long-dash');
    expect(deathDrop?.droppedBy).toBeNull();
    expect(world.runePool.locationOf('long-dash')).toEqual({
      kind: 'ground',
      dropId: deathDrop?.id,
    });

    world.step(SIM_DT_SEC);
    expect(voluntary.droppedBy).toBeNull();
    expect(world.drops.has(voluntary.id)).toBe(true);

    other.x = voluntary.x;
    other.y = voluntary.y;
    world.step(SIM_DT_SEC);
    expect(world.drops.has(voluntary.id)).toBe(false);
    expect(other.runes[0]).toBe('hawk-eye');
  });

  it('clears the guard on the first tick after a dead dropper respawns far away, then walking back picks it up', () => {
    const world = makeWorld();
    const dropper = world.addPlayer('dropper', { x: 0, y: 0 });
    world.grantRune(dropper.id, 'hawk-eye', 0);
    world.grantRune(dropper.id, 'second-wind', 1);
    world.enqueueInput(dropper.id, input(0, { slotKey: 1 }));
    world.step(SIM_DT_SEC);
    const voluntary = onlyRuneDrop(world);
    expect(voluntary.runeId).toBe('second-wind');
    expect(voluntary.droppedBy).toBe(dropper.id);

    world.applyDamage(dropper.id, 1000);
    expect(dropper.alive).toBe(false);
    const deathDrop = runeDrops(world).find(
      (drop) => drop.id !== voluntary.id,
    );
    expect(deathDrop).toBeDefined();
    expect(deathDrop?.runeId).toBe('hawk-eye');
    expect(deathDrop?.droppedBy).toBeNull();
    expect(voluntary.droppedBy).toBe(dropper.id);

    // While dead at the drop position the guard remains armed.
    stepMany(world, 10);
    expect(voluntary.droppedBy).toBe(dropper.id);
    expect(world.drops.has(voluntary.id)).toBe(true);

    // Advance to the respawn cooldown boundary and revive at a far anchor.
    while (
      dropper.respawnAt !== null &&
      world.now + TIME_EPSILON < dropper.respawnAt
    ) {
      world.step(SIM_DT_SEC);
    }
    expect(world.revivePlayer(dropper.id)).toBe(true);
    expect(
      Math.hypot(dropper.x - voluntary.x, dropper.y - voluntary.y),
    ).toBeGreaterThan(dropper.stats.radius + voluntary.radius);

    // First tick after respawn: centre is beyond pickup radius, guard clears.
    world.step(SIM_DT_SEC);
    expect(voluntary.droppedBy).toBeNull();
    expect(world.drops.has(voluntary.id)).toBe(true);

    // Return to the drop: equips into empty slots.
    dropper.x = voluntary.x;
    dropper.y = voluntary.y;
    world.step(SIM_DT_SEC);
    expect(world.drops.has(voluntary.id)).toBe(false);
    expect(dropper.runes[0]).toBe('second-wind');
    expect(world.runePool.locationOf('second-wind')).toEqual({
      kind: 'equipped',
      playerId: dropper.id,
    });
  });

  it('dropEquippedRune leaves player.runes and RunePool untouched when the pool rejects the transition', () => {
    const world = makeWorld();
    const player = world.addPlayer('p', { x: 0, y: -800 });
    world.grantRune(player.id, 'hawk-eye', 0);
    const statsBefore = { ...player.stats };
    const hpBefore = player.hp;

    // Rune not owned by the player (still available in the pool).
    expect(
      world.dropEquippedRune(player, 'long-dash', { x: 0, y: -800 }, player.id),
    ).toBeNull();
    expect(player.runes).toEqual(['hawk-eye', null, null, null]);
    expect(world.runePool.locationOf('long-dash')).toEqual({
      kind: 'available',
    });
    expect(world.runePool.locationOf('hawk-eye')).toEqual({
      kind: 'equipped',
      playerId: player.id,
    });
    expect(world.drops.size).toBe(0);
    expect(player.stats).toEqual(statsBefore);
    expect(player.hp).toBe(hpBefore);

    // Test-only rune present in the slots but not equipped in the pool.
    const testWorld = makeWorld();
    const testPlayer = testWorld.addPlayer('t', { x: 0, y: -800 });
    expect(
      testWorld.setTestRunes(testPlayer.id, ['hawk-eye', null, null, null]),
    ).toBe(true);
    expect(testWorld.runePool.locationOf('hawk-eye')).toEqual({
      kind: 'available',
    });
    expect(
      testWorld.dropEquippedRune(
        testPlayer,
        'hawk-eye',
        { x: 0, y: -800 },
        testPlayer.id,
      ),
    ).toBeNull();
    expect(testPlayer.runes).toEqual(['hawk-eye', null, null, null]);
    expect(testWorld.runePool.locationOf('hawk-eye')).toEqual({
      kind: 'available',
    });
    expect(testWorld.drops.size).toBe(0);
  });

  it('test-room runes (setTestRunes bypassing RunePool) make a 1-4 drop a silent no-op', () => {
    const world = makeWorld();
    const player = world.addPlayer('t', { x: 0, y: -800 });
    expect(
      world.setTestRunes(player.id, ['hawk-eye', 'long-dash', null, null]),
    ).toBe(true);
    const statsBefore = { ...player.stats };

    world.enqueueInput(player.id, input(0, { slotKey: 0 }));
    world.step(SIM_DT_SEC);

    expect(player.runes).toEqual(['hawk-eye', 'long-dash', null, null]);
    expect(world.drops.size).toBe(0);
    expect(world.runePool.availableCount()).toBe(26);
    expect(player.stats).toEqual(statsBefore);
  });
});

describe('FEAT-015 independent — ground lifecycle, walk-over, and same-tick ordering (RULES §5)', () => {
  it('dissolves exactly at expiresAt, returns the rune to available, and is not pickable on/after expiry', () => {
    const world = makeWorld();
    const dropper = world.addPlayer('dropper', { x: 0, y: -800 });
    const picker = world.addPlayer('picker', { x: 400, y: -800 });
    world.grantRune(dropper.id, 'long-dash', 0);
    world.enqueueInput(dropper.id, input(0, { slotKey: 0 }));
    world.step(SIM_DT_SEC);
    const drop = onlyRuneDrop(world);
    expect(drop.expiresAt).not.toBeNull();
    if (drop.expiresAt === null) return;
    const expireTick = Math.round(drop.expiresAt / SIM_DT_SEC);
    expect(expireTick).toBe(1 + 45 * 30);

    while (world.tick < expireTick - 1) {
      world.step(SIM_DT_SEC);
    }
    expect(world.drops.has(drop.id)).toBe(true);
    expect(world.now + TIME_EPSILON).toBeLessThan(drop.expiresAt);
    expect(world.runePool.locationOf('long-dash')).toEqual({
      kind: 'ground',
      dropId: drop.id,
    });

    // Picker overlaps the drop and steps onto the expiry tick.
    picker.x = drop.x;
    picker.y = drop.y;
    world.step(SIM_DT_SEC);

    expect(world.now + TIME_EPSILON).toBeGreaterThanOrEqual(drop.expiresAt);
    expect(world.drops.has(drop.id)).toBe(false);
    expect(world.runePool.locationOf('long-dash')).toEqual({
      kind: 'available',
    });
    expect(picker.runes).toEqual([null, null, null, null]);
  });

  it('is pickable one tick before expiresAt (expiry boundary is the reason pickup fails on/after it)', () => {
    const world = makeWorld();
    const dropper = world.addPlayer('dropper', { x: 0, y: -800 });
    const picker = world.addPlayer('picker', { x: 400, y: -800 });
    world.grantRune(dropper.id, 'long-dash', 0);
    world.enqueueInput(dropper.id, input(0, { slotKey: 0 }));
    world.step(SIM_DT_SEC);
    const drop = onlyRuneDrop(world);
    expect(drop.expiresAt).not.toBeNull();
    if (drop.expiresAt === null) return;
    const expireTick = Math.round(drop.expiresAt / SIM_DT_SEC);

    while (world.tick < expireTick - 2) {
      world.step(SIM_DT_SEC);
    }
    picker.x = drop.x;
    picker.y = drop.y;
    world.step(SIM_DT_SEC);

    expect(world.now + TIME_EPSILON).toBeLessThan(drop.expiresAt);
    expect(world.drops.has(drop.id)).toBe(false);
    expect(picker.runes[0]).toBe('long-dash');
    expect(world.runePool.locationOf('long-dash')).toEqual({
      kind: 'equipped',
      playerId: picker.id,
    });
  });

  it('same-tick drop + pickup: dropping while overlapping another unguarded rune fills the empty slot with that rune in the same tick while the new drop stays guarded', () => {
    const world = makeWorld();
    const owner = world.addPlayer('owner', { x: 300, y: -800 });
    const player = world.addPlayer('p', { x: 0, y: -800 });
    world.grantRune(player.id, 'hawk-eye', 0);
    world.grantRune(player.id, 'long-dash', 1);
    world.grantRune(player.id, 'second-wind', 2);
    world.grantRune(player.id, 'ricochet', 3);
    world.grantRune(owner.id, 'magical-boots', 0);
    const preExisting = world.dropEquippedRune(
      owner,
      'magical-boots',
      { x: player.x, y: player.y },
    );
    expect(preExisting).not.toBeNull();
    if (preExisting === null) return;
    expect(preExisting.droppedBy).toBeNull();

    world.enqueueInput(player.id, input(0, { slotKey: 1 }));
    world.step(SIM_DT_SEC);

    // Pre-existing drop (lower id) equips into the newly emptied slot 1.
    expect(player.runes).toEqual([
      'hawk-eye',
      'magical-boots',
      'second-wind',
      'ricochet',
    ]);
    expect(player.stats.moveSpeed).toBeCloseTo(364, 6);
    const remaining = onlyRuneDrop(world);
    expect(remaining.id).not.toBe(preExisting.id);
    expect(remaining.runeId).toBe('long-dash');
    expect(remaining.droppedBy).toBe(player.id);
    expect(remaining.x).toBeCloseTo(player.x, 9);
    expect(remaining.y).toBeCloseTo(player.y, 9);
    expect(world.runePool.locationOf('magical-boots')).toEqual({
      kind: 'equipped',
      playerId: player.id,
    });
    expect(world.runePool.locationOf('long-dash')).toEqual({
      kind: 'ground',
      dropId: remaining.id,
    });
  });

  it('full-slots walk-over no-op: walking over a ground rune with all 4 slots full leaves the drop, pool location, runes, and stats unchanged', () => {
    const world = makeWorld();
    const owner = world.addPlayer('owner', { x: 300, y: -800 });
    const player = world.addPlayer('p', { x: 0, y: -800 });
    for (const [slot, runeId] of [
      [0, 'hawk-eye'],
      [1, 'long-dash'],
      [2, 'second-wind'],
      [3, 'ricochet'],
    ] as const) {
      expect(world.grantRune(player.id, runeId, slot)).toBe(true);
    }
    world.grantRune(owner.id, 'magical-boots', 0);
    const drop = world.dropEquippedRune(
      owner,
      'magical-boots',
      { x: player.x, y: player.y },
    );
    expect(drop).not.toBeNull();
    if (drop === null) return;
    expect(drop.droppedBy).toBeNull();
    expect(drop.kind).toBe('rune');
    expect(drop.radius).toBe(12);
    const statsBefore = { ...player.stats };
    const hpBefore = player.hp;
    const staminaBefore = player.stamina;
    const expiresAtBefore = drop.expiresAt;
    const runsBefore = [...player.runes];

    world.step(SIM_DT_SEC);

    expect(world.drops.size).toBe(1);
    expect(world.drops.has(drop.id)).toBe(true);
    expect(drop.runeId).toBe('magical-boots');
    expect(drop.expiresAt).toBe(expiresAtBefore);
    expect(drop.droppedBy).toBeNull();
    expect(world.runePool.locationOf('magical-boots')).toEqual({
      kind: 'ground',
      dropId: drop.id,
    });
    expect(player.runes).toEqual(runsBefore);
    expect(player.stats).toEqual(statsBefore);
    expect(player.stats.moveSpeed).toBe(280);
    expect(player.hp).toBe(hpBefore);
    expect(player.stamina).toBe(staminaBefore);
  });
});

describe('FEAT-015 independent — slotKey validation, overflow merge, neutral frames (RULES §9, D17)', () => {
  const VALID_FRAME: InputFrame = {
    seq: 7,
    heldMask: 0,
    pressedMask: 0,
    moveX: 0,
    moveY: 0,
    aimX: 100,
    aimY: -200,
    slotKey: null,
  };

  it('sanitizer accepts only integer slotKey 0-3 or null and rejects malformed values', () => {
    expect(isValidInputFrame(VALID_FRAME)).toBe(true);
    expect(sanitizeInputFrame(VALID_FRAME, 5000)).toEqual(VALID_FRAME);
    for (const slotKey of [0, 1, 2, 3] as const) {
      const frame: InputFrame = { ...VALID_FRAME, slotKey };
      expect(isValidInputFrame(frame)).toBe(true);
      expect(sanitizeInputFrame(frame, 5000)).toEqual(frame);
    }
    const badValues: unknown[] = [
      -1,
      4,
      5,
      1.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      '2',
      undefined,
      true,
      {},
      [],
    ];
    for (const bad of badValues) {
      const raw: unknown = { ...VALID_FRAME, slotKey: bad };
      expect(isValidInputFrame(raw)).toBe(false);
      expect(sanitizeInputFrame(raw, 5000)).toBeNull();
    }
    const { slotKey: _removed, ...missing } = VALID_FRAME;
    expect(isValidInputFrame(missing)).toBe(false);
    expect(sanitizeInputFrame(missing, 5000)).toBeNull();
  });

  it('applies a drop through a sanitized frame with slotKey unchanged', () => {
    const world = makeWorld();
    const player = world.addPlayer('p', { x: 0, y: -800 });
    world.grantRune(player.id, 'hawk-eye', 0);
    world.grantRune(player.id, 'long-dash', 1);
    world.grantRune(player.id, 'second-wind', 2);
    const sanitized = sanitizeInputFrame(
      { ...VALID_FRAME, seq: 0, slotKey: 2 },
      5000,
    );
    expect(sanitized).not.toBeNull();
    if (sanitized === null) return;
    expect(sanitized.slotKey).toBe(2);

    world.enqueueInput(player.id, sanitized);
    world.step(SIM_DT_SEC);

    expect(player.runes).toEqual(['hawk-eye', 'long-dash', null, null]);
    expect(onlyRuneDrop(world).runeId).toBe('second-wind');
  });

  it('merges overflow frames: incoming non-null slotKey wins, null keeps the existing slotKey', () => {
    const world = makeWorld();
    const player = world.addPlayer('p', { x: 0, y: -800 });
    world.grantRune(player.id, 'hawk-eye', 0);
    world.grantRune(player.id, 'long-dash', 1);
    world.grantRune(player.id, 'second-wind', 2);

    for (const seq of [0, 1, 2]) {
      expect(world.enqueueInput(player.id, input(seq))).toBe(true);
    }
    expect(
      world.enqueueInput(player.id, input(3, { slotKey: 2 })),
    ).toBe(true);
    expect(player.inputQueue).toHaveLength(4);

    // Overflow with null keeps existing slotKey 2.
    expect(
      world.enqueueInput(player.id, input(4, { slotKey: null })),
    ).toBe(true);
    const kept = player.inputQueue[3];
    expect(kept?.seq).toBe(4);
    expect(kept?.slotKey).toBe(2);

    // Overflow with non-null slotKey 1 wins over the existing slotKey.
    expect(
      world.enqueueInput(
        player.id,
        input(5, { slotKey: 1, moveX: 1, aimX: 400 }),
      ),
    ).toBe(true);
    const merged = player.inputQueue[3];
    expect(merged?.seq).toBe(5);
    expect(merged?.slotKey).toBe(1);
    expect(merged?.moveX).toBe(1);
    expect(merged?.aimX).toBe(400);

    stepMany(world, 4);
    expect(player.runes).toEqual(['hawk-eye', null, 'second-wind', null]);
    const drop = onlyRuneDrop(world);
    expect(drop.runeId).toBe('long-dash');
    expect(drop.droppedBy).toBe(player.id);
  });

  it('neutral frame (slotKey null) drops nothing even with all four slots full', () => {
    const world = makeWorld();
    const player = world.addPlayer('p', { x: 0, y: -800 });
    const runes: readonly RuneId[] = [
      'hawk-eye',
      'long-dash',
      'second-wind',
      'ricochet',
    ];
    runes.forEach((runeId, slot) => {
      expect(world.grantRune(player.id, runeId, slot)).toBe(true);
    });
    const statsBefore = { ...player.stats };

    world.enqueueInput(player.id, input(0, { slotKey: null }));
    world.step(SIM_DT_SEC);

    expect(world.drops.size).toBe(0);
    expect(player.runes).toEqual([
      'hawk-eye',
      'long-dash',
      'second-wind',
      'ricochet',
    ]);
    expect(player.stats).toEqual(statsBefore);
  });
});

function scriptedScenario(seed: number): string {
  const world = new World({ seed, mapData: OPEN_MAP });
  const a = world.addPlayer('a', { x: 0, y: -800 });
  const b = world.addPlayer('b', { x: 60, y: -800 });
  const c = world.addPlayer('c', { x: -250, y: -800 });
  expect(world.grantRune(a.id, 'hawk-eye', 0)).toBe(true);
  expect(world.grantRune(a.id, 'second-wind', 1)).toBe(true);
  expect(world.grantRune(b.id, 'long-dash', 0)).toBe(true);
  expect(world.grantRune(b.id, 'ricochet', 2)).toBe(true);
  expect(world.grantRune(c.id, 'magical-boots', 0)).toBe(true);
  const seqs = new Map<number, number>();
  const next = (id: number): number => {
    const seq = seqs.get(id) ?? 0;
    seqs.set(id, seq + 1);
    return seq;
  };

  // Both drop a rune; both guards arm for their own drops.
  world.enqueueInput(a.id, input(next(a.id), { slotKey: 1 }));
  world.enqueueInput(b.id, input(next(b.id), { slotKey: 0 }));
  world.step(SIM_DT_SEC);

  // a walks through b's ground drop and picks it up while b stays put.
  for (let i = 0; i < 12; i += 1) {
    world.enqueueInput(a.id, input(next(a.id), { moveX: 1 }));
    world.step(SIM_DT_SEC);
  }

  // PvE generated drop on c's position; c picks it up.
  world.spawnGeneratedDrop(1, { x: c.x, y: c.y });
  world.enqueueInput(c.id, input(next(c.id)));
  world.step(SIM_DT_SEC);

  // c dies and respawns after the cooldown.
  world.applyDamage(c.id, 1000);
  for (let i = 0; i < 100; i += 1) {
    world.step(SIM_DT_SEC);
  }
  expect(world.revivePlayer(c.id)).toBe(true);
  world.step(SIM_DT_SEC);

  return JSON.stringify({
    now: world.now,
    tick: world.tick,
    rngState: world.rng.getState(),
    players: [...world.players.values()]
      .sort((left, right) => left.id - right.id)
      .map((player) => ({
        id: player.id,
        x: player.x,
        y: player.y,
        hp: player.hp,
        stamina: player.stamina,
        alive: player.alive,
        spawned: player.spawned,
        runes: player.runes,
      })),
    drops: [...world.drops.values()].sort((left, right) => left.id - right.id),
    pool: RUNE_IDS.map((runeId) => [runeId, world.runePool.locationOf(runeId)]),
  });
}

describe('FEAT-015 independent — determinism', () => {
  it('same seed and identical inputs produce identical drop/guard/pool state (no wall-clock or global RNG)', () => {
    const first = scriptedScenario(20261223);
    const second = scriptedScenario(20261223);
    expect(second).toBe(first);
    expect(scriptedScenario(20261224)).not.toBe(first);
    expect(first).toContain('"droppedBy"');
  });
});

function makeLcg(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function pickOne<T>(items: readonly T[], roll: number): T {
  const index = Math.min(
    items.length - 1,
    Math.max(0, Math.floor(roll * items.length)),
  );
  const item = items[index];
  if (item === undefined) {
    throw new Error('pickOne requires a non-empty list');
  }
  return item;
}

function assertConservation(world: World): void {
  const claimed = new Map<RuneId, string>();
  for (const player of world.players.values()) {
    player.runes.forEach((runeId, slot) => {
      if (runeId === null) return;
      expect(
        claimed.has(runeId),
        `rune ${runeId} duplicated at player ${player.id} slot ${slot}`,
      ).toBe(false);
      claimed.set(runeId, `player ${player.id} slot ${slot}`);
      expect(world.runePool.locationOf(runeId)).toEqual({
        kind: 'equipped',
        playerId: player.id,
      });
    });
  }
  for (const drop of world.drops.values()) {
    if (drop.kind !== 'rune') {
      expect(drop.runeId).toBeNull();
      continue;
    }
    expect(drop.runeId).not.toBeNull();
    if (drop.runeId === null) continue;
    expect(
      claimed.has(drop.runeId),
      `rune ${drop.runeId} duplicated at drop ${drop.id}`,
    ).toBe(false);
    claimed.set(drop.runeId, `drop ${drop.id}`);
    expect(world.runePool.locationOf(drop.runeId)).toEqual({
      kind: 'ground',
      dropId: drop.id,
    });
  }
  let available = 0;
  for (const runeId of RUNE_IDS) {
    const location = world.runePool.locationOf(runeId);
    if (location.kind === 'available') {
      available += 1;
      expect(
        claimed.has(runeId),
        `rune ${runeId} is available but also held or dropped`,
      ).toBe(false);
    } else if (location.kind === 'equipped') {
      const holder = world.players.get(location.playerId);
      expect(
        holder,
        `equipped rune ${runeId} refers to missing player ${location.playerId}`,
      ).toBeDefined();
      if (holder !== undefined) {
        expect(holder.runes.filter((rune) => rune === runeId)).toHaveLength(1);
      }
      expect(claimed.has(runeId)).toBe(true);
    } else {
      const drop = world.drops.get(location.dropId);
      expect(drop?.kind).toBe('rune');
      expect(drop?.runeId).toBe(runeId);
      expect(claimed.get(runeId)).toBe(`drop ${location.dropId}`);
    }
  }
  expect(available).toBe(world.runePool.availableCount());
  expect(claimed.size).toBe(RUNE_IDS.length - available);
}

describe('FEAT-015 independent — randomized conservation trace', () => {
  it('conserves all 26 runes across grants, drops, deaths/revives, pickups, PvE drops, and dissolves', () => {
    const world = new World({ seed: 777, mapData: OPEN_MAP });
    const players = [
      world.addPlayer('a', { x: 0, y: -800 }),
      world.addPlayer('b', { x: 80, y: -800 }),
      world.addPlayer('c', { x: -80, y: -800 }),
    ];
    const seqs = new Map<number, number>();
    const nextSeq = (id: number): number => {
      const seq = seqs.get(id) ?? 0;
      seqs.set(id, seq + 1);
      return seq;
    };
    const rng = makeLcg(0x5eed1234);
    let sawVoluntaryDrop = false;
    let sawDeathRuneDrop = false;
    let sawPickup = false;
    let sawGeneratedRuneDrop = false;
    let sawDissolve = false;

    for (let iteration = 0; iteration < 48; iteration += 1) {
      const action = Math.floor(rng() * 6);
      const player = pickOne(players, rng());

      if (action === 0) {
        if (player.alive) {
          const emptySlot = player.runes.findIndex((rune) => rune === null);
          const poolAvailable = RUNE_IDS.filter(
            (runeId) =>
              world.runePool.locationOf(runeId).kind === 'available' &&
              !player.runes.includes(runeId),
          );
          if (emptySlot >= 0 && poolAvailable.length > 0) {
            const runeId = pickOne(poolAvailable, rng());
            expect(world.grantRune(player.id, runeId, emptySlot)).toBe(true);
          }
        }
      } else if (action === 1) {
        if (player.alive) {
          const slot = Math.floor(rng() * 4) as RuneSlotIndex;
          const before = player.runes[slot] ?? null;
          world.enqueueInput(
            player.id,
            input(nextSeq(player.id), {
              slotKey: slot,
              moveX: rng() * 2 - 1,
              moveY: rng() * 2 - 1,
            }),
          );
          world.step(SIM_DT_SEC);
          if (before !== null) {
            expect(player.runes[slot] ?? null).not.toBe(before);
            sawVoluntaryDrop = true;
          }
        }
      } else if (action === 2) {
        const anotherAlive = players.some(
          (other) => other.id !== player.id && other.alive,
        );
        if (player.alive && anotherAlive) {
          const dropsBefore = runeDrops(world).length;
          world.applyDamage(player.id, player.maxHp * 10);
          if (runeDrops(world).length > dropsBefore) {
            sawDeathRuneDrop = true;
          }
          let guard = 0;
          while (
            player.respawnAt !== null &&
            world.now + TIME_EPSILON < player.respawnAt &&
            guard < 4000
          ) {
            world.step(SIM_DT_SEC);
            guard += 1;
          }
          if (!player.alive) {
            expect(world.revivePlayer(player.id)).toBe(true);
          }
        }
      } else if (action === 3) {
        const drops = runeDrops(world);
        const alive = players.filter((candidate) => candidate.alive);
        if (drops.length > 0 && alive.length > 0) {
          const drop = pickOne(drops, rng());
          const picker = pickOne(alive, rng());
          picker.x = drop.x;
          picker.y = drop.y;
          const pickerHasEmptySlot = picker.runes.some(
            (rune) => rune === null,
          );
          const runeId = drop.runeId;
          world.step(SIM_DT_SEC);
          if (runeId !== null) {
            if (!world.drops.has(drop.id)) {
              const location = world.runePool.locationOf(runeId);
              if (location.kind === 'equipped') {
                const holder = world.players.get(location.playerId);
                expect(holder?.runes.includes(runeId)).toBe(true);
                sawPickup = true;
              } else {
                // Only a 45 s dissolve removes the drop without a pickup.
                expect(location).toEqual({ kind: 'available' });
              }
            } else {
              expect(world.runePool.locationOf(runeId)).toEqual({
                kind: 'ground',
                dropId: drop.id,
              });
              if (pickerHasEmptySlot && drop.droppedBy !== picker.id) {
                throw new Error(
                  'unguarded overlapping player with an empty slot did not pick up the rune',
                );
              }
            }
          }
        }
      } else if (action === 4) {
        const position = {
          x: rng() * 1200 - 600,
          y: -800 + (rng() * 800 - 400),
        };
        const tier = pickOne([1, 2, 3] as const, rng());
        const drop = world.spawnGeneratedDrop(tier, position);
        if (drop.kind === 'rune') {
          sawGeneratedRuneDrop = true;
        } else {
          expect(drop.kind).toBe('spark');
        }
      } else if (runeDrops(world).length > 0) {
        const before = runeDrops(world).length;
        stepMany(world, 1365); // 45.5 s
        if (runeDrops(world).length < before) {
          sawDissolve = true;
        }
      }

      assertConservation(world);
    }

    expect(sawVoluntaryDrop).toBe(true);
    expect(sawDeathRuneDrop).toBe(true);
    expect(sawPickup).toBe(true);
    expect(sawGeneratedRuneDrop).toBe(true);
    expect(sawDissolve).toBe(true);
    expect(world.tick).toBeGreaterThan(0);

    // Finish: remove players (returns equipped runes to available), let every
    // remaining drop dissolve, and confirm all 26 runes are back in the pool.
    for (const player of players) {
      if (world.players.has(player.id)) {
        world.removePlayer(player.id);
      }
    }
    assertConservation(world);
    stepMany(world, 1400);
    expect(world.drops.size).toBe(0);
    for (const runeId of RUNE_IDS) {
      expect(world.runePool.locationOf(runeId)).toEqual({ kind: 'available' });
    }
    expect(world.runePool.availableCount()).toBe(26);
  });
});

function hoverDrop(overrides: Partial<HoverableDrop> = {}): HoverableDrop {
  return {
    kind: 'rune',
    x: 0,
    y: 0,
    radius: 12,
    runeId: 'ricochet',
    ...overrides,
  };
}

describe('FEAT-015 independent — client hover, footer hint, and cleanup (ADR-005 §4, §5)', () => {
  it('findHoveredGroundRune is pointer-only: a rune far from the player/origin hovers when the pointer is on it', () => {
    const far = hoverDrop({ x: 5000, y: -3000, radius: 12, runeId: 'hawk-eye' });
    expect(findHoveredGroundRune([far], { x: 5000, y: -3000 })).toBe(far);
    expect(findHoveredGroundRune([far], { x: 5000 + 20, y: -3000 })).toBe(far);
    expect(findHoveredGroundRune([far], { x: 5000 + 20.001, y: -3000 })).toBe(
      null,
    );
    expect(findHoveredGroundRune([], { x: 5000, y: -3000 })).toBeNull();
  });

  it('findHoveredGroundRune uses the max(drop.radius, 20) pointer boundary', () => {
    const small = hoverDrop({ x: 100, y: 0, radius: 8 });
    expect(findHoveredGroundRune([small], { x: 120, y: 0 })).toBe(small);
    expect(findHoveredGroundRune([small], { x: 120.001, y: 0 })).toBeNull();

    const rune = hoverDrop({ x: 100, y: 0, radius: 12 });
    expect(findHoveredGroundRune([rune], { x: 120, y: 0 })).toBe(rune);
    expect(findHoveredGroundRune([rune], { x: 120.001, y: 0 })).toBeNull();

    const large = hoverDrop({ x: 100, y: 0, radius: 35 });
    expect(findHoveredGroundRune([large], { x: 135, y: 0 })).toBe(large);
    expect(findHoveredGroundRune([large], { x: 135.001, y: 0 })).toBeNull();
  });

  it('findHoveredGroundRune ignores non-rune/empty runeId drops and selects the rune nearest the pointer', () => {
    const spark = hoverDrop({ kind: 'spark', radius: 20 });
    const stone = hoverDrop({ kind: 'stone', radius: 20 });
    const empty = hoverDrop({ radius: 20, runeId: '' });
    expect(findHoveredGroundRune([spark, stone, empty], { x: 0, y: 0 })).toBeNull();

    const nearPointer = hoverDrop({
      x: 500,
      y: 0,
      radius: 30,
      runeId: 'hawk-eye',
    });
    const farther = hoverDrop({
      x: 512,
      y: 0,
      radius: 30,
      runeId: 'ricochet',
    });
    expect(
      findHoveredGroundRune([farther, nearPointer], { x: 500, y: 0 }),
    ).toBe(nearPointer);
    expect(
      findHoveredGroundRune([farther, nearPointer], { x: 510, y: 0 }),
    ).toBe(farther);

    const mixed = [
      hoverDrop({ kind: 'spark', x: 500, y: 0, radius: 20 }),
      nearPointer,
    ];
    expect(findHoveredGroundRune(mixed, { x: 500, y: 0 })).toBe(nearPointer);
  });

  it('footer hint reads 1–4 drop rune and legacy swap identifiers are gone from code and scripts', () => {
    const indexHtml = readFileSync(
      new URL('../packages/client/index.html', import.meta.url),
      'utf8',
    );
    expect(indexHtml).toContain('1\u20134 drop rune');
    expect(indexHtml).not.toMatch(/swap rune/i);
    expect(indexHtml).not.toMatch(/1\u20134 swap/i);
    expect('runeSwapRange' in WORLD).toBe(false);

    const files = [
      '../packages/shared/src/protocol.ts',
      '../packages/shared/src/constants.ts',
      '../packages/server/src/sim/World.ts',
      '../packages/server/src/sim/entities.ts',
      '../packages/server/src/room/inputSanitizer.ts',
      '../packages/server/src/room/ArenaRoom.ts',
      '../packages/client/src/main.ts',
      '../packages/client/src/ui/hud.ts',
      '../packages/client/index.html',
    ];
    for (const file of files) {
      const source = readFileSync(new URL(file, import.meta.url), 'utf8');
      expect(source, file).not.toMatch(/swapSlot|runeSwapRange|trySwapRune/);
    }
  });
});
