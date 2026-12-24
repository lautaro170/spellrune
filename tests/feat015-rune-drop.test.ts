import { describe, expect, it } from 'vitest';
import {
  RUNE_IDS,
  RUNE_TUNING,
  SIM_DT_SEC,
  STARTER_MAP,
  WORLD,
  type InputFrame,
  type MapData,
  type RuneId,
} from '@spellrune/shared';
import { World } from '../packages/server/src/sim/World.js';
import { sanitizeInputFrame } from '../packages/server/src/room/inputSanitizer.js';

const OPEN_MAP: MapData = {
  ...STARTER_MAP,
  colliders: [],
  camps: [],
  sanctums: [],
};
const TIME_MARGIN = 1e-9;

function input(seq: number, overrides: Partial<InputFrame> = {}): InputFrame {
  return {
    seq,
    heldMask: 0,
    pressedMask: 0,
    moveX: 0,
    moveY: 0,
    aimX: 0,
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

function advanceSeconds(world: World, seconds: number): void {
  stepMany(world, Math.ceil(seconds * 30));
}

function makeWorld(): World {
  return new World({ seed: 11, mapData: OPEN_MAP });
}

function runeDropsOf(world: World) {
  return [...world.drops.values()].filter((drop) => drop.kind === 'rune');
}

function equippedCount(world: World): number {
  let count = 0;
  for (const runeId of RUNE_IDS) {
    if (world.runePool.locationOf(runeId).kind === 'equipped') {
      count += 1;
    }
  }
  return count;
}

describe('FEAT-015 rune drop success', () => {
  it('moves the addressed slot rune equipped -> ground at the player centre with radius 12 and 45 s expiry', () => {
    const world = makeWorld();
    const player = world.addPlayer('p', { x: 40, y: -60 });
    world.grantRune(player.id, 'hawk-eye', 0);
    world.grantRune(player.id, 'second-wind', 2);

    world.enqueueInput(player.id, input(0, { slotKey: 2 }));
    world.step(SIM_DT_SEC);

    expect(player.runes).toEqual(['hawk-eye', null, null, null]);
    const drops = [...world.drops.values()];
    expect(drops).toHaveLength(1);
    const drop = drops[0];
    if (drop === undefined) throw new Error('expected a rune drop');
    expect(drop).toMatchObject({
      kind: 'rune',
      runeId: 'second-wind',
      x: 40,
      y: -60,
      radius: 12,
      droppedBy: player.id,
    });
    expect(drop.expiresAt).toBeCloseTo(
      world.now + WORLD.groundDropDespawnSec,
      9,
    );
    expect(world.runePool.locationOf('second-wind')).toEqual({
      kind: 'ground',
      dropId: drop.id,
    });
    expect(world.runePool.locationOf('hawk-eye')).toEqual({
      kind: 'equipped',
      playerId: player.id,
    });
  });

  it('recomputes stats once and preserves HP% when Max HP changes', () => {
    const world = makeWorld();
    const player = world.addPlayer('p', { x: 0, y: -800 });
    world.grantRune(player.id, 'vitality-stone', 0);
    world.grantRune(player.id, 'magical-boots', 1);
    expect(player.maxHp).toBe(200);
    expect(player.stats.moveSpeed).toBeCloseTo(364, 6);
    world.applyDamage(player.id, 100);
    expect(player.hp).toBe(100);

    // Drop Magical Boots: movement speed reverts, Max HP / HP% unchanged.
    world.enqueueInput(player.id, input(0, { slotKey: 1 }));
    world.step(SIM_DT_SEC);
    expect(player.stats.moveSpeed).toBe(280);
    expect(player.maxHp).toBe(200);
    expect(player.hp).toBe(100);
    expect(world.runePool.locationOf('magical-boots').kind).toBe('ground');

    // Drop Vitality Stone: Max HP returns to baseline at the same HP%.
    world.enqueueInput(player.id, input(1, { slotKey: 0 }));
    world.step(SIM_DT_SEC);
    expect(player.maxHp).toBe(100);
    expect(player.hp).toBe(50);
    expect(world.runePool.locationOf('vitality-stone').kind).toBe('ground');
  });

  it('reverts Glass Archmage Max HP penalty at the same HP%', () => {
    const world = makeWorld();
    const player = world.addPlayer('p', { x: 0, y: -800 });
    world.grantRune(player.id, 'glass-archmage', 0);
    expect(player.maxHp).toBe(50);
    world.applyDamage(player.id, 25);
    expect(player.hp).toBe(25);

    world.enqueueInput(player.id, input(0, { slotKey: 0 }));
    world.step(SIM_DT_SEC);

    expect(player.maxHp).toBe(100);
    expect(player.hp).toBe(50);
    expect(player.runes).toEqual([null, null, null, null]);
  });
});

describe('FEAT-015 rune drop no-ops', () => {
  it('is a no-op for an empty slot', () => {
    const world = makeWorld();
    const player = world.addPlayer('p', { x: 10, y: 20 });
    world.grantRune(player.id, 'hawk-eye', 1);
    const statsBefore = { ...player.stats };
    const hpBefore = player.hp;

    world.enqueueInput(player.id, input(0, { slotKey: 0 }));
    world.step(SIM_DT_SEC);

    expect(world.drops.size).toBe(0);
    expect(player.runes).toEqual([null, 'hawk-eye', null, null]);
    expect(player.stats).toEqual(statsBefore);
    expect(player.hp).toBe(hpBefore);
  });

  it('is a no-op for a dead player', () => {
    const world = makeWorld();
    const player = world.addPlayer('p', { x: 0, y: -800 });
    world.addPlayer('o', { x: 400, y: -800 });
    world.grantRune(player.id, 'hawk-eye', 0);
    world.grantRune(player.id, 'second-wind', 1);

    world.applyDamage(player.id, player.maxHp * 10);
    expect(player.alive).toBe(false);
    const dropsAfterDeath = world.drops.size;
    expect(dropsAfterDeath).toBe(1);
    const remainingSlot = player.runes.findIndex((runeId) => runeId !== null);
    expect(remainingSlot).toBeGreaterThanOrEqual(0);
    const remainingRune = player.runes[remainingSlot];
    expect(remainingRune).not.toBeNull();

    world.enqueueInput(player.id, input(0, { slotKey: remainingSlot }));
    world.step(SIM_DT_SEC);

    expect(world.drops.size).toBe(dropsAfterDeath);
    expect(player.runes[remainingSlot]).toBe(remainingRune);
  });

  it('is a no-op for an unspawned player', () => {
    const world = makeWorld();
    const player = world.addUnspawnedPlayer('p');
    world.addPlayer('o', { x: 400, y: -800 });
    expect(player.alive).toBe(false);
    expect(player.spawned).toBe(false);
    expect(world.grantRune(player.id, 'hawk-eye', 0)).toBe(true);

    world.enqueueInput(player.id, input(0, { slotKey: 0 }));
    world.step(SIM_DT_SEC);

    expect(world.drops.size).toBe(0);
    expect(player.runes).toEqual(['hawk-eye', null, null, null]);
    expect(world.runePool.locationOf('hawk-eye')).toEqual({
      kind: 'equipped',
      playerId: player.id,
    });
  });
});

describe('FEAT-015 rune drop in suppressed states', () => {
  it('is allowed while respawn-protected and does not cancel protection', () => {
    const world = makeWorld();
    const player = world.addPlayer('p', { x: 0, y: -800 });
    const enemy = world.addPlayer('e', { x: 400, y: -800 });
    world.step(SIM_DT_SEC);

    world.applyDamage(player.id, player.maxHp * 10);
    advanceSeconds(world, 3.2);
    expect(world.revivePlayer(player.id)).toBe(true);
    expect(player.alive).toBe(true);
    expect(player.protectedUntil).toBeGreaterThan(world.now);
    const protectedUntil = player.protectedUntil;
    expect(world.grantRune(player.id, 'magical-boots', 0)).toBe(true);

    world.enqueueInput(player.id, input(0, { slotKey: 0 }));
    world.step(SIM_DT_SEC);

    expect(player.runes[0]).toBeNull();
    const runeDrop = runeDropsOf(world)[0];
    expect(runeDrop?.runeId).toBe('magical-boots');
    expect(runeDrop?.droppedBy).toBe(player.id);
    expect(player.protectedUntil).toBe(protectedUntil);
    expect(world.isImmune(player)).toBe(true);
    expect(enemy.alive).toBe(true);
  });

  it('is allowed while Overloaded and leaves Overload state unchanged', () => {
    const world = makeWorld();
    const player = world.addPlayer('p', { x: 0, y: -800 });
    world.grantRune(player.id, 'long-dash', 0);
    world.step(SIM_DT_SEC);
    player.stamina = 0;
    player.overloaded = true;
    player.lastStaminaSpendAt = world.now;

    world.enqueueInput(player.id, input(0, { slotKey: 0 }));
    world.step(SIM_DT_SEC);

    expect(runeDropsOf(world)[0]?.runeId).toBe('long-dash');
    expect(player.runes[0]).toBeNull();
    expect(player.overloaded).toBe(true);
    expect(player.stamina).toBe(0);
  });

  it('is allowed while grappled and drops at the post-grapple player centre', () => {
    const world = makeWorld();
    const player = world.addPlayer('p', { x: 0, y: -800 });
    world.grantRune(player.id, 'hawk-eye', 0);
    world.startGrapple(player.id, { x: 300, y: -800 });

    // Movement input is suppressed while grappled.
    world.enqueueInput(player.id, input(0, { slotKey: 0, moveX: -1 }));
    world.step(SIM_DT_SEC);

    expect(player.grappleTarget).not.toBeNull();
    expect(player.x).toBeGreaterThan(0);
    const drop = runeDropsOf(world)[0];
    expect(drop?.runeId).toBe('hawk-eye');
    expect(drop?.x).toBeCloseTo(player.x, 9);
    expect(drop?.y).toBeCloseTo(player.y, 9);
  });

  it('is allowed while pulled by Astral Hook and drops at the pulled player centre', () => {
    const world = makeWorld();
    const player = world.addPlayer('p', { x: 0, y: -800 });
    const puller = world.addPlayer('q', { x: 300, y: -800 });
    world.grantRune(player.id, 'hawk-eye', 0);
    player.pullSourceId = puller.id;
    player.pullTimeLeft = 0.6;

    world.enqueueInput(player.id, input(0, { slotKey: 0, moveX: -1 }));
    world.step(SIM_DT_SEC);

    expect(player.x).toBeGreaterThan(0);
    expect(player.pullSourceId).toBe(puller.id);
    const drop = runeDropsOf(world)[0];
    expect(drop?.runeId).toBe('hawk-eye');
    expect(drop?.x).toBeCloseTo(player.x, 9);
    expect(drop?.y).toBeCloseTo(player.y, 9);
  });

  it('does not reset the Overcharge idle timer, trigger/consume Catalyst Surge, or start cooldowns', () => {
    const world = makeWorld();
    const player = world.addPlayer('p', { x: 0, y: -800 });
    world.grantRune(player.id, 'catalyst-surge', 0);
    world.grantRune(player.id, 'long-dash', 1);
    world.grantRune(player.id, 'overcharge', 2);
    world.step(SIM_DT_SEC);

    player.lastLmbCastAt = 0.125;
    player.stamina = 40;
    player.lastStaminaSpendAt = world.now;
    const cooldowns = {
      lmbReadyAt: player.lmbReadyAt,
      lmbCooldownSec: player.lmbCooldownSec,
      rmbReadyAt: player.rmbReadyAt,
      rmbCooldownSec: player.rmbCooldownSec,
      dashReadyAt: player.dashReadyAt,
    };

    // Dropping another rune neither triggers Catalyst Surge nor resets Overcharge.
    world.enqueueInput(player.id, input(0, { slotKey: 1 }));
    world.step(SIM_DT_SEC);
    expect(player.runes[1]).toBeNull();
    expect(player.catalystEmpowered).toBe(false);
    expect(player.stamina).toBe(40);
    expect(player.lastLmbCastAt).toBe(0.125);
    expect({
      lmbReadyAt: player.lmbReadyAt,
      lmbCooldownSec: player.lmbCooldownSec,
      rmbReadyAt: player.rmbReadyAt,
      rmbCooldownSec: player.rmbCooldownSec,
      dashReadyAt: player.dashReadyAt,
    }).toEqual(cooldowns);

    // An already primed Catalyst Surge is not consumed by dropping Catalyst Surge itself.
    player.catalystEmpowered = true;
    player.empowerDamageMultiplier =
      RUNE_TUNING.catalystSurge.damageMultiplier;
    player.empowerSizeMultiplier = RUNE_TUNING.catalystSurge.sizeMultiplier;
    world.enqueueInput(player.id, input(1, { slotKey: 0 }));
    world.step(SIM_DT_SEC);
    expect(player.runes[0]).toBeNull();
    expect(player.catalystEmpowered).toBe(true);
    expect(player.empowerDamageMultiplier).toBe(
      RUNE_TUNING.catalystSurge.damageMultiplier,
    );
    expect(player.empowerSizeMultiplier).toBe(
      RUNE_TUNING.catalystSurge.sizeMultiplier,
    );
    expect(player.lastLmbCastAt).toBe(0.125);
    expect(player.stamina).toBe(40);
  });
});

describe('FEAT-015 self-pickup guard (D24)', () => {
  it('prevents the dropper from picking up their own drop across ticks', () => {
    const world = makeWorld();
    const player = world.addPlayer('p', { x: 0, y: -800 });
    world.grantRune(player.id, 'long-dash', 0);
    world.enqueueInput(player.id, input(0, { slotKey: 0 }));
    world.step(SIM_DT_SEC);

    const drop = runeDropsOf(world)[0];
    if (drop === undefined) throw new Error('expected a rune drop');
    expect(drop.droppedBy).toBe(player.id);

    stepMany(world, 30);
    expect(world.drops.has(drop.id)).toBe(true);
    expect(drop.droppedBy).toBe(player.id);
    expect(player.runes[0]).toBeNull();
    expect(world.runePool.locationOf('long-dash')).toEqual({
      kind: 'ground',
      dropId: drop.id,
    });
  });

  it('lets another player pick the drop up immediately in the same consequences phase', () => {
    const world = makeWorld();
    const dropper = world.addPlayer('dropper', { x: 0, y: -800 });
    const ally = world.addPlayer('ally', { x: 0, y: -800 });
    world.grantRune(dropper.id, 'long-dash', 0);

    world.enqueueInput(dropper.id, input(0, { slotKey: 0 }));
    world.step(SIM_DT_SEC);

    expect(world.drops.size).toBe(0);
    expect(dropper.runes[0]).toBeNull();
    expect(ally.runes[0]).toBe('long-dash');
    expect(world.runePool.locationOf('long-dash')).toEqual({
      kind: 'equipped',
      playerId: ally.id,
    });
  });

  it('holds the guard exactly while overlapping player.radius + drop.radius and clears permanently beyond', () => {
    const world = makeWorld();
    const player = world.addPlayer('p', { x: 0, y: -800 });
    world.grantRune(player.id, 'hawk-eye', 0);
    world.grantRune(player.id, 'second-wind', 3);
    world.enqueueInput(player.id, input(0, { slotKey: 3 }));
    world.step(SIM_DT_SEC);

    const drop = runeDropsOf(world)[0];
    if (drop === undefined) throw new Error('expected a rune drop');
    const boundary = player.stats.radius + drop.radius;
    expect(boundary).toBe(32);

    // Exactly on the boundary the dropper still overlaps: guard holds.
    player.x = drop.x + boundary;
    world.step(SIM_DT_SEC);
    expect(world.drops.has(drop.id)).toBe(true);
    expect(drop.droppedBy).toBe(player.id);

    // One tick beyond the boundary clears the guard permanently; the drop
    // remains on the ground because the dropper is out of pickup range.
    player.x = drop.x + boundary + 1e-6;
    world.step(SIM_DT_SEC);
    expect(drop.droppedBy).toBeNull();
    expect(world.drops.has(drop.id)).toBe(true);
    expect(player.runes).toEqual(['hawk-eye', null, null, null]);

    // Returning onto the drop equips into the lowest-index empty slot.
    player.x = drop.x;
    world.step(SIM_DT_SEC);
    expect(world.drops.has(drop.id)).toBe(false);
    expect(player.runes).toEqual(['hawk-eye', 'second-wind', null, null]);
    expect(world.runePool.locationOf('second-wind')).toEqual({
      kind: 'equipped',
      playerId: player.id,
    });
  });

  it('clears the guard by walking out of the pickup radius and re-equips on walking back', () => {
    const world = makeWorld();
    const player = world.addPlayer('p', { x: 0, y: -800 });
    world.grantRune(player.id, 'hawk-eye', 0);
    world.grantRune(player.id, 'second-wind', 2);
    world.enqueueInput(player.id, input(0, { slotKey: 2 }));
    world.step(SIM_DT_SEC);

    const drop = runeDropsOf(world)[0];
    if (drop === undefined) throw new Error('expected a rune drop');
    let seq = 1;

    // Walk right for 5 ticks (5 * 280/30 ≈ 46.7 u > 32 u pickup radius).
    for (let i = 0; i < 5; i += 1) {
      world.enqueueInput(player.id, input(seq, { moveX: 1 }));
      seq += 1;
      world.step(SIM_DT_SEC);
    }
    expect(player.x - drop.x).toBeGreaterThan(
      player.stats.radius + drop.radius,
    );
    expect(drop.droppedBy).toBeNull();
    expect(world.drops.has(drop.id)).toBe(true);

    // Walk back until overlap: the guard is gone, so pickup succeeds.
    for (let i = 0; i < 10 && world.drops.has(drop.id); i += 1) {
      world.enqueueInput(player.id, input(seq, { moveX: -1 }));
      seq += 1;
      world.step(SIM_DT_SEC);
    }
    expect(world.drops.has(drop.id)).toBe(false);
    expect(player.runes).toEqual(['hawk-eye', 'second-wind', null, null]);
    expect(world.runePool.locationOf('second-wind')).toEqual({
      kind: 'equipped',
      playerId: player.id,
    });
  });

  it('applies no guard to death drops or PvE generated drops', () => {
    const world = makeWorld();
    const victim = world.addPlayer('victim', { x: 0, y: -800 });
    const bystander = world.addPlayer('bystander', { x: 0, y: -800 });
    world.grantRune(victim.id, 'long-dash', 0);

    world.applyDamage(victim.id, victim.maxHp * 10);
    const deathDrop = runeDropsOf(world)[0];
    expect(deathDrop?.droppedBy).toBeNull();

    // The bystander is not the dropper and picks the death drop up at once.
    world.step(SIM_DT_SEC);
    expect(world.drops.has(deathDrop?.id ?? -1)).toBe(false);
    expect(bystander.runes[0]).toBe('long-dash');

    const generated = world.spawnGeneratedDrop(1, { x: 200, y: -800 });
    expect(generated.kind).toBe('rune');
    expect(generated.droppedBy).toBeNull();
  });
});

describe('FEAT-015 rune drop dissolve', () => {
  it('dissolves at 45 s back to available and is not pickable on or after expiry', () => {
    const world = makeWorld();
    const dropper = world.addPlayer('dropper', { x: 0, y: -800 });
    const picker = world.addPlayer('picker', { x: 300, y: -800 });
    world.grantRune(dropper.id, 'long-dash', 0);
    world.enqueueInput(dropper.id, input(0, { slotKey: 0 }));
    world.step(SIM_DT_SEC);

    const drop = runeDropsOf(world)[0];
    if (drop === undefined || drop.expiresAt === null) {
      throw new Error('expected a rune drop with an expiry');
    }
    expect(drop.expiresAt).toBeCloseTo(
      world.now + WORLD.groundDropDespawnSec,
      9,
    );

    // Advance to the tick immediately before expiry.
    stepMany(world, Math.round(WORLD.groundDropDespawnSec * 30) - 1);
    expect(world.drops.has(drop.id)).toBe(true);
    expect(world.runePool.locationOf('long-dash')).toEqual({
      kind: 'ground',
      dropId: drop.id,
    });
    expect(world.now + TIME_MARGIN).toBeLessThan(drop.expiresAt);

    // A player overlapping the drop on the expiry tick still cannot pick it up:
    // the clock-phase dissolve runs before the consequences pickup loop.
    picker.x = drop.x;
    picker.y = drop.y;
    world.step(SIM_DT_SEC);

    expect(world.now + TIME_MARGIN).toBeGreaterThanOrEqual(drop.expiresAt);
    expect(world.drops.has(drop.id)).toBe(false);
    expect(world.runePool.locationOf('long-dash')).toEqual({
      kind: 'available',
    });
    expect(picker.runes).toEqual([null, null, null, null]);
  });
});

describe('FEAT-015 same-tick drop and pickup ordering', () => {
  it('picks up a different pre-existing ground rune in the same tick while the dropped rune stays guarded', () => {
    const world = makeWorld();
    const owner = world.addPlayer('owner', { x: 200, y: -800 });
    const player = world.addPlayer('p', { x: 0, y: -800 });
    world.grantRune(player.id, 'hawk-eye', 0);
    world.grantRune(player.id, 'long-dash', 1);
    world.grantRune(owner.id, 'ricochet', 0);
    // Pre-existing drop: no dropper guard and a lower drop ID.
    world.dropEquippedRune(owner, 'ricochet', { x: player.x, y: player.y });

    world.enqueueInput(player.id, input(0, { slotKey: 1 }));
    world.step(SIM_DT_SEC);

    expect(player.runes).toEqual(['hawk-eye', 'ricochet', null, null]);
    const drops = runeDropsOf(world);
    expect(drops).toHaveLength(1);
    const remaining = drops[0];
    expect(remaining).toMatchObject({
      runeId: 'long-dash',
      droppedBy: player.id,
    });
    expect(world.runePool.locationOf('ricochet')).toEqual({
      kind: 'equipped',
      playerId: player.id,
    });
    expect(world.runePool.locationOf('long-dash')).toEqual({
      kind: 'ground',
      dropId: remaining?.id,
    });
  });
});

describe('FEAT-015 slotKey validation, overflow merge, and neutral frames', () => {
  it('accepts slotKey 0-3 integers or null and rejects everything else', () => {
    const neutral = input(1);
    expect(sanitizeInputFrame(neutral, 5000)).toEqual(neutral);
    for (const slotKey of [0, 1, 2, 3] as const) {
      const frame = input(1, { slotKey });
      expect(sanitizeInputFrame(frame, 5000)).toEqual(frame);
    }
    for (const bad of [-1, 4, 1.5, Number.NaN, '2', undefined, true]) {
      const raw: unknown = { ...input(1), slotKey: bad };
      expect(sanitizeInputFrame(raw, 5000)).toBeNull();
    }
  });

  it('merges overflow slotKey (incoming non-null wins, null keeps existing) and neutral frames drop nothing', () => {
    const world = makeWorld();
    const player = world.addPlayer('p', { x: 0, y: -800 });
    world.grantRune(player.id, 'long-dash', 0);
    world.grantRune(player.id, 'second-wind', 2);

    // Neutral frame (slotKey null) is a no-op.
    world.enqueueInput(player.id, input(0));
    world.step(SIM_DT_SEC);
    expect(player.runes).toEqual(['long-dash', null, 'second-wind', null]);
    expect(world.drops.size).toBe(0);

    // Fill the 4-frame queue; frame 4 carries slotKey 1.
    world.enqueueInput(player.id, input(1));
    world.enqueueInput(player.id, input(2));
    world.enqueueInput(player.id, input(3));
    world.enqueueInput(player.id, input(4, { slotKey: 1 }));
    expect(player.inputQueue).toHaveLength(4);

    // Overflow with a null slotKey keeps the existing one.
    world.enqueueInput(player.id, input(5));
    const kept = player.inputQueue[3];
    expect(kept?.seq).toBe(5);
    expect(kept?.slotKey).toBe(1);

    // Overflow with a non-null slotKey wins.
    world.enqueueInput(player.id, input(6, { slotKey: 2 }));
    const won = player.inputQueue[3];
    expect(won?.seq).toBe(6);
    expect(won?.slotKey).toBe(2);

    // Drain frames 1-3, then the merged frame drops slot 2.
    stepMany(world, 4);
    expect(player.runes).toEqual(['long-dash', null, null, null]);
    expect(runeDropsOf(world)[0]).toMatchObject({
      runeId: 'second-wind',
      droppedBy: player.id,
    });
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

function assertRuneConservation(world: World): void {
  const claimed = new Map<RuneId, string>();
  const claim = (runeId: RuneId, where: string): void => {
    expect(
      claimed.has(runeId),
      `rune ${runeId} duplicated at ${where}`,
    ).toBe(false);
    claimed.set(runeId, where);
  };

  for (const player of world.players.values()) {
    for (const runeId of player.runes) {
      if (runeId === null) continue;
      claim(runeId, `player ${player.id}`);
      expect(world.runePool.locationOf(runeId)).toEqual({
        kind: 'equipped',
        playerId: player.id,
      });
    }
  }

  for (const drop of world.drops.values()) {
    if (drop.kind !== 'rune') continue;
    expect(drop.runeId).not.toBeNull();
    if (drop.runeId === null) continue;
    claim(drop.runeId, `drop ${drop.id}`);
    expect(world.runePool.locationOf(drop.runeId)).toEqual({
      kind: 'ground',
      dropId: drop.id,
    });
  }

  for (const runeId of RUNE_IDS) {
    const location = world.runePool.locationOf(runeId);
    if (location.kind === 'equipped') {
      const holder = world.mustGetPlayer(location.playerId);
      expect(holder.runes.filter((rune) => rune === runeId)).toHaveLength(1);
    } else if (location.kind === 'ground') {
      const drop = world.drops.get(location.dropId);
      expect(drop?.kind).toBe('rune');
      expect(drop?.runeId).toBe(runeId);
    }
  }

  expect(claimed.size).toBe(equippedCount(world) + runeDropsOf(world).length);
}

describe('FEAT-015 randomized rune conservation trace', () => {
  it('never duplicates or loses a rune across drops, pickups, deaths, generated drops, and dissolves', () => {
    const world = new World({ seed: 4242, mapData: OPEN_MAP });
    const players = [
      world.addPlayer('a', { x: 0, y: -800 }),
      world.addPlayer('b', { x: 140, y: -800 }),
      world.addPlayer('c', { x: -140, y: -800 }),
    ];
    const seqs = new Map<number, number>();
    const nextSeq = (playerId: number): number => {
      const seq = seqs.get(playerId) ?? 0;
      seqs.set(playerId, seq + 1);
      return seq;
    };
    const rng = makeLcg(9917);

    let sawVoluntaryDrop = false;
    let sawDeathRuneDrop = false;
    let sawPickup = false;
    let sawGeneratedRuneDrop = false;

    for (let iteration = 0; iteration < 50; iteration += 1) {
      const action = Math.floor(rng() * 5);
      const player = pickOne(players, rng());

      if (action === 0) {
        if (player.alive) {
          const emptySlot = player.runes.findIndex((rune) => rune === null);
          const available = RUNE_IDS.filter(
            (runeId) =>
              world.runePool.locationOf(runeId).kind === 'available' &&
              !player.runes.includes(runeId),
          );
          if (emptySlot >= 0 && available.length > 0) {
            const runeId = pickOne(available, rng());
            expect(world.grantRune(player.id, runeId, emptySlot)).toBe(true);
          }
        }
      } else if (action === 1) {
        if (player.alive) {
          const slot = Math.floor(rng() * 4);
          const before = player.runes[slot] ?? null;
          world.enqueueInput(
            player.id,
            input(nextSeq(player.id), {
              slotKey: slot as 0 | 1 | 2 | 3,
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
        if (player.alive) {
          const runeDropsBefore = runeDropsOf(world).length;
          world.applyDamage(player.id, player.maxHp * 10);
          if (runeDropsOf(world).length > runeDropsBefore) {
            sawDeathRuneDrop = true;
          }
          advanceSeconds(world, 8.2);
          if (!player.alive) {
            world.revivePlayer(player.id);
          }
        }
      } else if (action === 3) {
        if (player.alive) {
          const equippedBefore = equippedCount(world);
          world.enqueueInput(
            player.id,
            input(nextSeq(player.id), {
              moveX: rng() * 2 - 1,
              moveY: rng() * 2 - 1,
              aimX: 100,
              aimY: 0,
            }),
          );
          stepMany(world, 3);
          if (equippedCount(world) > equippedBefore) {
            sawPickup = true;
          }
        }
      } else {
        const equippedBefore = equippedCount(world);
        const tier = (1 + Math.floor(rng() * 3)) as 1 | 2 | 3;
        const drop = world.spawnGeneratedDrop(tier, {
          x: player.x + (rng() * 80 - 40),
          y: player.y + (rng() * 80 - 40),
        });
        if (drop.kind === 'rune') {
          sawGeneratedRuneDrop = true;
        }
        stepMany(world, 2);
        if (equippedCount(world) > equippedBefore) {
          sawPickup = true;
        }
      }

      assertRuneConservation(world);
    }

    // Park every player far from the arena so remaining ground rune drops
    // cannot be picked up and must dissolve.
    for (const player of world.players.values()) {
      player.x = 1_000_000 + player.id * 100;
      player.y = 1_000_000 + player.id * 100;
    }
    if (runeDropsOf(world).length === 0) {
      const donor = players.find(
        (player) =>
          player.alive && player.runes.some((runeId) => runeId !== null),
      );
      if (donor === undefined) throw new Error('expected a donor with a rune');
      const slot = donor.runes.findIndex((runeId) => runeId !== null);
      world.enqueueInput(donor.id, input(nextSeq(donor.id), { slotKey: slot as 0 | 1 | 2 | 3 }));
      world.step(SIM_DT_SEC);
    }
    expect(runeDropsOf(world).length).toBeGreaterThan(0);
    assertRuneConservation(world);

    advanceSeconds(world, WORLD.groundDropDespawnSec + 1);
    expect(runeDropsOf(world)).toHaveLength(0);
    assertRuneConservation(world);

    // Every remaining rune is either available or equipped; none are lost.
    const available = RUNE_IDS.filter(
      (runeId) => world.runePool.locationOf(runeId).kind === 'available',
    ).length;
    expect(available + equippedCount(world)).toBe(RUNE_IDS.length);

    expect(sawVoluntaryDrop).toBe(true);
    expect(sawDeathRuneDrop).toBe(true);
    expect(sawPickup).toBe(true);
    expect(sawGeneratedRuneDrop).toBe(true);
  });
});
