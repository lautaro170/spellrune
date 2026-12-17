import { describe, expect, it } from 'vitest';
import {
  RUNES,
  SIM_DT_SEC,
  STARTER_MAP,
  WORLD,
  type InputFrame,
  type MapData,
  type RuneId,
} from '@spellrune/shared';
import { World } from '../sim/World.js';

const OPEN_MAP: MapData = { ...STARTER_MAP, colliders: [], camps: [], sanctums: [] };

function input(seq: number, overrides: Partial<InputFrame> = {}): InputFrame {
  return {
    seq,
    heldMask: 0,
    pressedMask: 0,
    moveX: 0,
    moveY: 0,
    aimX: 500,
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

describe('unique rune pool and generated drops', () => {
  it('claims unique Tier 3 runes then falls back to Vitality Sparks', () => {
    const world = new World({ seed: 7, mapData: OPEN_MAP });
    const position = { x: 100, y: 100 };
    const drops = [
      world.spawnGeneratedDrop(3, position),
      world.spawnGeneratedDrop(3, position),
      world.spawnGeneratedDrop(3, position),
      world.spawnGeneratedDrop(3, position),
    ];

    const runeIds = drops
      .slice(0, 3)
      .map((drop) => drop.runeId)
      .filter((runeId): runeId is RuneId => runeId !== null);
    expect(runeIds).toHaveLength(3);
    expect(new Set(runeIds).size).toBe(3);
    for (const runeId of runeIds) {
      expect(RUNES[runeId].tier).toBe(3);
      expect(world.runePool.locationOf(runeId)).toEqual({
        kind: 'ground',
        dropId: drops.find((drop) => drop.runeId === runeId)?.id,
      });
    }
    expect(drops[3]?.kind).toBe('spark');
    expect(world.runePool.availableOfTier(3)).toHaveLength(0);
    expect(world.runePool.availableCount()).toBe(19);
  });

  it('grants and returns runes through the pool without duplicates', () => {
    const world = new World({ seed: 7, mapData: OPEN_MAP });
    const player = world.addPlayer('p', { x: 0, y: 0 });
    expect(world.grantRune(player.id, 'long-dash')).toBe(true);
    expect(world.grantRune(player.id, 'long-dash')).toBe(false);
    expect(world.runePool.availableCount()).toBe(21);

    world.removePlayer(player.id);
    expect(world.runePool.availableCount()).toBe(22);
    expect(world.runePool.locationOf('long-dash')).toEqual({ kind: 'available' });
  });
});

describe('death drops', () => {
  it('Lucky Charm drops the victim’s highest-tier rune and leaves the rest equipped', () => {
    const world = new World({ seed: 7, mapData: OPEN_MAP });
    const victim = world.addPlayer('victim', { x: 0, y: 0 });
    const killer = world.addPlayer('killer', { x: 300, y: 0 });
    world.grantRune(victim.id, 'long-dash');
    world.grantRune(victim.id, 'glass-archmage');
    world.grantRune(killer.id, 'lucky-charm');

    world.applyDamage(victim.id, 1000, killer.id);

    expect(victim.alive).toBe(false);
    expect(world.drops.size).toBe(1);
    const drop = [...world.drops.values()][0];
    expect(drop?.kind).toBe('rune');
    expect(drop?.runeId).toBe('glass-archmage');
    expect(victim.runes).toContain('long-dash');
    expect(victim.runes).not.toContain('glass-archmage');
    expect(world.runePool.locationOf('glass-archmage')).toEqual({
      kind: 'ground',
      dropId: drop?.id,
    });
  });

  it('drops exactly one random equipped rune and keeps the others', () => {
    const world = new World({ seed: 7, mapData: OPEN_MAP });
    const victim = world.addPlayer('victim', { x: 0, y: 0 });
    for (const runeId of ['long-dash', 'efficient-dash', 'second-wind'] as const) {
      world.grantRune(victim.id, runeId);
    }

    world.applyDamage(victim.id, 1000);

    expect(world.drops.size).toBe(1);
    const drop = [...world.drops.values()][0];
    expect(drop?.kind).toBe('rune');
    const dropped = drop?.runeId;
    expect(dropped).not.toBeNull();
    expect(dropped).not.toBeUndefined();
    if (dropped === null || dropped === undefined) return;
    expect(victim.runes).not.toContain(dropped);
    expect(victim.runes.filter((runeId) => runeId !== null)).toHaveLength(2);
    expect(world.runePool.availableCount()).toBe(22 - 2 - 1);
  });

  it('drops a Vitality Spark when the victim has no runes', () => {
    const world = new World({ seed: 7, mapData: OPEN_MAP });
    const victim = world.addPlayer('victim', { x: 0, y: 0 });
    world.applyDamage(victim.id, 1000);
    expect(world.drops.size).toBe(1);
    expect([...world.drops.values()][0]?.kind).toBe('spark');
  });

  it('dissolves an unclaimed rune after 45 seconds and returns it to the pool', () => {
    const world = new World({ seed: 7, mapData: OPEN_MAP });
    const victim = world.addPlayer('victim', { x: 0, y: 0 });
    world.grantRune(victim.id, 'long-dash');
    world.applyDamage(victim.id, 1000);
    expect(world.drops.size).toBe(1);

    stepMany(world, Math.ceil(WORLD.groundDropDespawnSec * 30) + 2);
    expect(world.drops.size).toBe(0);
    expect(world.runePool.locationOf('long-dash')).toEqual({ kind: 'available' });
  });
});

describe('pickup and swap', () => {
  it('auto-equips a dropped rune into an empty slot on walk-over', () => {
    const world = new World({ seed: 7, mapData: OPEN_MAP });
    const owner = world.addPlayer('owner', { x: 0, y: 0 });
    const picker = world.addPlayer('picker', { x: 0, y: 200 });
    world.grantRune(owner.id, 'long-dash');
    world.dropEquippedRune(owner, 'long-dash', { x: picker.x, y: picker.y });

    world.step(SIM_DT_SEC);

    expect(picker.runes[0]).toBe('long-dash');
    expect(world.drops.size).toBe(0);
    expect(world.runePool.locationOf('long-dash')).toEqual({
      kind: 'equipped',
      playerId: picker.id,
    });
  });

  it('swaps the nearest ground rune into a chosen slot when all four slots are full', () => {
    const world = new World({ seed: 7, mapData: OPEN_MAP });
    const dropper = world.addPlayer('dropper', { x: 0, y: 0 });
    const swapper = world.addPlayer('swapper', { x: 0, y: 200 });
    for (const runeId of [
      'long-dash',
      'efficient-dash',
      'second-wind',
      'hawk-eye',
    ] as const) {
      world.grantRune(swapper.id, runeId);
    }
    world.grantRune(dropper.id, 'ricochet');
    world.dropEquippedRune(dropper, 'ricochet', {
      x: swapper.x,
      y: swapper.y,
    });

    world.enqueueInput(swapper.id, input(0, { swapSlot: 1 }));
    world.step(SIM_DT_SEC);

    expect(swapper.runes[1]).toBe('ricochet');
    expect(world.runePool.locationOf('ricochet')).toEqual({
      kind: 'equipped',
      playerId: swapper.id,
    });
    const droppedOld = [...world.drops.values()].find(
      (drop) => drop.runeId === 'efficient-dash',
    );
    expect(droppedOld).toBeDefined();
    expect(world.runePool.locationOf('efficient-dash')).toEqual({
      kind: 'ground',
      dropId: droppedOld?.id,
    });
  });
});
