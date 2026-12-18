import { describe, expect, it } from 'vitest';
import {
  ASCENSION_DURATION_SEC,
  SIM_DT_SEC,
  STARTER_MAP,
  type MapData,
} from '@spellrune/shared';
import { World } from '../sim/World.js';

const OPEN_MAP: MapData = {
  ...STARTER_MAP,
  colliders: [],
  camps: [],
  sanctums: [],
};

function stepMany(world: World, ticks: number): void {
  for (let i = 0; i < ticks; i += 1) {
    world.step(SIM_DT_SEC);
  }
}

function giveStoneAtPlayer(world: World, playerId: number, sanctumIndex: number, stoneName: string): void {
  const player = world.mustGetPlayer(playerId);
  const drop = world.unsealStone(sanctumIndex, { x: player.x, y: player.y });
  expect(drop?.stoneId).toBe(stoneName);
}

describe('Philosopher’s Stone and Ascension', () => {
  it('picks up all three pieces, applies buffs, and wins after the countdown', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const player = world.addPlayer('p', { x: 0, y: 0 });

    giveStoneAtPlayer(world, player.id, 0, 'sulfur');
    world.step();
    expect(player.stones.has('sulfur')).toBe(true);
    expect(player.stats.lmbDamageMultiplier).toBeCloseTo(1.15, 6);
    expect(player.stats.projectileSizeMultiplier).toBeCloseTo(1.15, 6);

    giveStoneAtPlayer(world, player.id, 1, 'mercury');
    world.step();
    expect(player.stats.staminaRegenPerSec).toBeCloseTo(35, 6);
    expect(player.stats.rmbCooldownMultiplier).toBeCloseTo(0.85, 6);

    giveStoneAtPlayer(world, player.id, 2, 'salt');
    world.step();
    expect(player.maxHp).toBe(125);
    expect(player.hp).toBe(125);
    expect(world.ascension).not.toBeNull();
    if (world.ascension === null) return;
    expect(world.ascension.holderId).toBe(player.id);
    expect(world.ascension.endsAt - world.now).toBeCloseTo(
      ASCENSION_DURATION_SEC,
      4,
    );

    stepMany(world, Math.ceil(ASCENSION_DURATION_SEC * 30) - 10);
    expect(world.matchEnded).toBe(false);

    stepMany(world, 20);
    expect(world.matchEnded).toBe(true);
    expect(world.winnerId).toBe(player.id);
    expect(world.endReason).toBe('ascension');
  });

  it('cancels Ascension and scatters all three pieces on the holder’s death', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const holder = world.addPlayer('holder', { x: 0, y: 0 });
    const killer = world.addPlayer('killer', { x: 1000, y: 0 });
    giveStoneAtPlayer(world, holder.id, 0, 'sulfur');
    world.step();
    giveStoneAtPlayer(world, holder.id, 1, 'mercury');
    world.step();
    giveStoneAtPlayer(world, holder.id, 2, 'salt');
    world.step();
    expect(world.ascension).not.toBeNull();

    world.applyDamage(holder.id, 1000, killer.id);

    expect(holder.alive).toBe(false);
    expect(holder.stones.size).toBe(0);
    expect(world.ascension).toBeNull();
    const stoneDrops = [...world.drops.values()].filter(
      (drop) => drop.kind === 'stone',
    );
    expect(stoneDrops).toHaveLength(3);
    expect(new Set(stoneDrops.map((drop) => drop.stoneId))).toEqual(
      new Set(['sulfur', 'mercury', 'salt']),
    );
    for (const drop of stoneDrops) {
      expect(drop.expiresAt).toBeNull();
    }
    const distances = stoneDrops.map((drop) =>
      Math.hypot(drop.x - holder.x, drop.y - holder.y),
    );
    expect(Math.max(...distances)).toBeGreaterThan(30);

    stepMany(world, 60);
    expect(world.matchEnded).toBe(false);
  });

  it('drops only carried pieces at the death point for a partial carrier', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const carrier = world.addPlayer('carrier', { x: 0, y: 0 });
    giveStoneAtPlayer(world, carrier.id, 0, 'sulfur');
    world.step();
    expect(carrier.stones.size).toBe(1);

    world.applyDamage(carrier.id, 1000);

    const stoneDrops = [...world.drops.values()].filter(
      (drop) => drop.kind === 'stone',
    );
    expect(stoneDrops).toHaveLength(1);
    expect(stoneDrops[0]?.stoneId).toBe('sulfur');
    expect(carrier.stones.size).toBe(0);
    expect(world.ascension).toBeNull();
  });
});

describe('disconnect, reconnect, elimination, and match end', () => {
  it('kills a disconnected player, waits through the reconnect window, and resumes them on reconnect', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const player = world.addPlayer('p', { x: 0, y: 0 });
    const other = world.addPlayer('o', { x: 1500, y: 0 });
    world.grantRune(player.id, 'long-dash');
    giveStoneAtPlayer(world, player.id, 0, 'sulfur');
    world.step();
    expect(player.stones.has('sulfur')).toBe(true);

    world.disconnectPlayer(player.id);
    expect(player.connected).toBe(false);
    expect(player.alive).toBe(false);
    expect(player.stones.size).toBe(0);
    const droppedStone = [...world.drops.values()].find(
      (drop) => drop.kind === 'stone',
    );
    expect(droppedStone?.stoneId).toBe('sulfur');
    const droppedRuneOrSpark = [...world.drops.values()].some(
      (drop) => drop.kind === 'rune' || drop.kind === 'spark',
    );
    expect(droppedRuneOrSpark).toBe(true);

    stepMany(world, 300); // beyond the revive cooldown while still offline
    expect(player.alive).toBe(false);
    expect(world.revivePlayer(player.id)).toBe(false);

    expect(world.reconnectPlayer(player.id)).toBe(true);
    world.step();
    // Reconnect never auto-respawns; the player must submit a revive request.
    expect(player.alive).toBe(false);
    expect(player.connected).toBe(true);
    expect(world.revivePlayer(player.id)).toBe(true);
    expect(player.alive).toBe(true);
    expect(world.isImmune(player)).toBe(true);
    expect(other.alive).toBe(true);
  });

  it('eliminating the last other seat returns runes and ends the match with one winner', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const winner = world.addPlayer('winner', { x: 0, y: 0 });
    const leaver = world.addPlayer('leaver', { x: 1000, y: 0 });
    world.grantRune(leaver.id, 'long-dash');
    world.grantRune(leaver.id, 'hawk-eye');
    world.disconnectPlayer(leaver.id);
    expect(world.runePool.availableCount()).toBe(20);

    world.eliminatePlayer(leaver.id);
    expect(world.players.has(leaver.id)).toBe(false);
    // One rune dropped on disconnect remains on the ground; the other returns.
    expect(world.runePool.availableCount()).toBe(21);
    expect(
      [...world.drops.values()].some((drop) => drop.kind === 'rune'),
    ).toBe(true);

    expect(world.evaluateConnectionEnd()).toBe(true);
    expect(world.matchEnded).toBe(true);
    expect(world.winnerId).toBe(winner.id);
    expect(world.endReason).toBe('last-connected');
    const tickBefore = world.tick;
    world.step();
    expect(world.tick).toBe(tickBefore);
  });

  it('evaluates a no-player match as ended with no winner', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    expect(world.evaluateConnectionEnd()).toBe(true);
    expect(world.winnerId).toBeNull();
    expect(world.endReason).toBe('no-players');
  });
});
