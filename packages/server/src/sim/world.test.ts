import { describe, expect, it } from 'vitest';
import {
  BASE_STATS,
  INPUT_PRESSED,
  MATCH_STANDARD_PHASE_SEC,
  SIM_DT_SEC,
  STARTER_MAP,
  type InputFrame,
  type MapData,
} from '@spellrune/shared';
import { SeededRng } from './rng.js';
import { World } from './World.js';
import type { PlayerSim } from './entities.js';

const EMPTY_MAP: MapData = { ...STARTER_MAP, colliders: [], camps: [], sanctums: [] };
const DASH_TICKS = Math.ceil(BASE_STATS.dashDurationSec / SIM_DT_SEC);

function input(
  seq: number,
  overrides: Partial<InputFrame> = {},
): InputFrame {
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

function kill(world: World, player: PlayerSim): void {
  const result = world.applyDamage(player.id, player.maxHp * 10);
  expect(result).toBeGreaterThan(0);
  expect(player.alive).toBe(false);
}

describe('World deterministic core', () => {
  it('requires the fixed simulation timestep', () => {
    const world = new World({ seed: 1, mapData: EMPTY_MAP });
    expect(() => world.step(1 / 60)).toThrow(RangeError);
  });

  it('replays identical state for identical seeds and inputs', () => {
    const build = (): World => {
      const world = new World({ seed: 12345, mapData: EMPTY_MAP });
      world.addPlayer('a', { x: 0, y: -800 });
      world.addPlayer('b', { x: 300, y: -800 });
      return world;
    };
    const a = build();
    const b = build();
    const playerA1 = a.players.get(1);
    const playerB1 = b.players.get(1);
    expect(playerA1).toBeDefined();
    expect(playerB1).toBeDefined();
    if (playerA1 === undefined || playerB1 === undefined) return;

    for (let seq = 0; seq < 120; seq += 1) {
      const frame = input(seq, {
        moveX: Math.sin(seq * 0.1),
        moveY: Math.cos(seq * 0.07),
        aimX: 500,
        aimY: seq * 2,
        pressedMask: seq % 30 === 0 ? INPUT_PRESSED.DASH : 0,
      });
      a.enqueueInput(1, frame);
      b.enqueueInput(1, frame);
      a.step();
      b.step();
    }

    expect(a.getSnapshot()).toEqual(b.getSnapshot());
    expect(a.getSnapshot().rngState).toBe(new SeededRng(12345).getState());
  });

  it('ignores duplicate and out-of-order input sequences', () => {
    const world = new World({ seed: 1, mapData: EMPTY_MAP });
    world.addPlayer('a', { x: 0, y: -800 });
    expect(world.enqueueInput(1, input(5))).toBe(true);
    expect(world.enqueueInput(1, input(5))).toBe(false);
    expect(world.enqueueInput(1, input(4))).toBe(false);
    expect(world.enqueueInput(1, input(6))).toBe(true);
    world.step();
    expect(world.mustGetPlayer(1).lastProcessedSeq).toBe(5);
  });

  it('coalesces overflow into the newest queued frame without losing pressed edges', () => {
    const world = new World({ seed: 1, mapData: EMPTY_MAP });
    const player = world.addPlayer('a', { x: 0, y: -800 });
    for (let seq = 0; seq < 5; seq += 1) {
      world.enqueueInput(
        1,
        input(seq, {
          pressedMask:
            seq === 3
              ? INPUT_PRESSED.RMB
              : seq === 4
                ? INPUT_PRESSED.DASH
                : 0,
          heldMask: seq === 3 ? 1 : 0,
          moveX: seq,
          aimX: seq * 100,
          slotKey: seq === 3 ? 1 : null,
        }),
      );
    }

    expect(player.inputQueue).toHaveLength(4);
    // Frames 2 and 3 were merged with incoming frame 4: the held state and
    // movement come from 4, pressed edges are OR-ed, and a null incoming
    // slot key keeps the existing one.
    const newest = player.inputQueue[3];
    expect(newest).toBeDefined();
    if (newest === undefined) return;
    expect(newest.seq).toBe(4);
    expect(newest.heldMask).toBe(0);
    expect(newest.pressedMask).toBe(INPUT_PRESSED.RMB | INPUT_PRESSED.DASH);
    expect(newest.moveX).toBe(4);
    expect(newest.slotKey).toBe(1);

    // A non-null incoming slot key wins over the existing one on overflow.
    // Overflow replaces the queue slot with a new frame object.
    world.enqueueInput(1, input(5, { slotKey: 2, moveX: 5, aimX: 500 }));
    const merged = player.inputQueue[3];
    expect(merged).toBeDefined();
    if (merged === undefined) return;
    expect(merged.seq).toBe(5);
    expect(merged.moveX).toBe(5);
    expect(merged.aimX).toBe(500);
    expect(merged.pressedMask).toBe(
      INPUT_PRESSED.RMB | INPUT_PRESSED.DASH,
    );
    expect(merged.slotKey).toBe(2);
  });
});

describe('stats recomputation', () => {
  it('preserves HP percentage and avoids drift across Stone swaps', () => {
    const world = new World({ seed: 1, mapData: EMPTY_MAP });
    const player = world.addPlayer('a');
    world.applyDamage(player.id, 27); // 73 / 100
    expect(player.hp).toBe(73);

    world.addStone(player.id, 'salt');
    expect(player.maxHp).toBe(125);
    expect(player.hp).toBe(91.25);

    world.recomputeStats(player);
    world.recomputeStats(player);
    expect(player.hp).toBe(91.25);

    world.removeStone(player.id, 'salt');
    expect(player.maxHp).toBe(100);
    expect(player.hp).toBe(73);
  });

  it('applies Sulfur and Mercury derived bonuses', () => {
    const world = new World({ seed: 1, mapData: EMPTY_MAP });
    const player = world.addPlayer('a');
    world.addStone(player.id, 'sulfur');
    world.addStone(player.id, 'mercury');

    expect(player.stats.lmbDamageMultiplier).toBeCloseTo(1.15);
    expect(player.stats.projectileSizeMultiplier).toBeCloseTo(1.15);
    expect(player.stats.staminaRegenPerSec).toBeCloseTo(BASE_STATS.staminaRegenPerSec * 1.25);
    expect(player.stats.rmbCooldownMultiplier).toBeCloseTo(0.85);
  });
});

describe('stamina, Overload, and dash', () => {
  it('dashes at most once per cooldown', () => {
    const world = new World({ seed: 1, mapData: EMPTY_MAP });
    const player = world.addPlayer('a', { x: 0, y: -800 });
    const startY = player.y;

    world.enqueueInput(
      1,
      input(0, { pressedMask: INPUT_PRESSED.DASH, aimX: 0, aimY: -2000 }),
    );
    world.step();
    stepMany(world, DASH_TICKS - 1);
    expect(startY - player.y).toBeCloseTo(BASE_STATS.dashDistance, 3);
    expect(player.stamina).toBe(BASE_STATS.maxStamina - BASE_STATS.dashStaminaCost);

    const afterFirst = player.y;
    world.enqueueInput(
      1,
      input(1, { pressedMask: INPUT_PRESSED.DASH, aimX: 0, aimY: -2000 }),
    );
    world.step();
    expect(player.y).toBe(afterFirst);

    advanceSeconds(world, BASE_STATS.dashCooldownSec + 0.05);
    world.enqueueInput(
      1,
      input(2, { pressedMask: INPUT_PRESSED.DASH, aimX: 0, aimY: -2000 }),
    );
    world.step();
    stepMany(world, DASH_TICKS - 1);
    expect(afterFirst - player.y).toBeCloseTo(BASE_STATS.dashDistance, 3);
  });

  it('does not start a dash from exactly zero stamina while regen is delayed', () => {
    const world = new World({ seed: 1, mapData: EMPTY_MAP });
    const player = world.addPlayer('a', { x: 0, y: -800 });
    player.stamina = 0;
    world.step(); // now > 0, lastStaminaSpendAt = -Infinity -> regen begins
    player.stamina = 0;
    player.lastStaminaSpendAt = world.now;

    const startY = player.y;
    world.enqueueInput(
      1,
      input(0, { pressedMask: INPUT_PRESSED.DASH, aimX: 0, aimY: -2000 }),
    );
    world.step();
    expect(player.y).toBe(startY);
    expect(player.stamina).toBe(0);
    expect(player.overloaded).toBe(false);
  });

  it('enters Overload when a dash overspends stamina and clears at full recovery', () => {
    const world = new World({ seed: 1, mapData: EMPTY_MAP });
    const player = world.addPlayer('a', { x: 0, y: -800 });
    player.stamina = 10;

    world.enqueueInput(
      1,
      input(0, { pressedMask: INPUT_PRESSED.DASH, aimX: 0, aimY: -2000 }),
    );
    world.step();
    stepMany(world, DASH_TICKS - 1);

    expect(player.stamina).toBe(0);
    expect(player.overloaded).toBe(true);

    const overloadedY = player.y;
    // Wait out the dash cooldown while stamina is still recovering.
    advanceSeconds(world, BASE_STATS.dashCooldownSec + 0.3);
    expect(player.stamina).toBeLessThan(player.maxStamina);
    expect(player.overloaded).toBe(true);

    world.enqueueInput(
      1,
      input(1, { pressedMask: INPUT_PRESSED.DASH, aimX: 0, aimY: -2000 }),
    );
    world.step();
    expect(player.y).toBe(overloadedY);
    expect(player.overloaded).toBe(true);

    advanceSeconds(world, 2);
    expect(player.stamina).toBe(player.maxStamina);
    expect(player.overloaded).toBe(false);
  });
});

describe('regeneration, death, respawn, and protection', () => {
  it('regenerates only after the OOC delay', () => {
    const world = new World({ seed: 1, mapData: EMPTY_MAP });
    const player = world.addPlayer('a');
    world.applyDamage(player.id, 40);
    expect(player.hp).toBe(60);

    advanceSeconds(world, BASE_STATS.oocDelaySec - 0.2);
    expect(player.hp).toBe(60);

    advanceSeconds(world, 1.2);
    expect(player.hp).toBeGreaterThan(60);
    expect(player.hp).toBeCloseTo(65.5, 0);
  });

  it('uses 3s to 8s revive cooldown scaling and requires a manual revive', () => {
    const world = new World({ seed: 1, mapData: EMPTY_MAP });
    const player = world.addPlayer('a');
    world.step();
    kill(world, player);
    expect(player.respawnAt).not.toBeNull();
    if (player.respawnAt !== null) {
      const expectedDelay = 3 + 5 * (world.now / MATCH_STANDARD_PHASE_SEC);
      expect(player.respawnAt - world.now).toBeCloseTo(expectedDelay, 4);
    }

    // Before the cooldown elapses a revive request is rejected unchanged.
    advanceSeconds(world, 1);
    const before = {
      x: player.x,
      y: player.y,
      hp: player.hp,
      respawnAt: player.respawnAt,
      protectedUntil: player.protectedUntil,
    };
    expect(world.revivePlayer(player.id)).toBe(false);
    expect(player.alive).toBe(false);
    expect({
      x: player.x,
      y: player.y,
      hp: player.hp,
      respawnAt: player.respawnAt,
      protectedUntil: player.protectedUntil,
    }).toEqual(before);

    // Cooldown elapsed but no automatic respawn; it stays dead until revive.
    advanceSeconds(world, 2.2);
    expect(player.alive).toBe(false);
    expect(player.spawned).toBe(true);
    expect(world.revivePlayer(player.id)).toBe(true);
    expect(player.alive).toBe(true);
    expect(player.respawnAt).toBeNull();

    world.tick = Math.round((MATCH_STANDARD_PHASE_SEC * 30) / 2);
    world.now = world.tick * SIM_DT_SEC;
    kill(world, player);
    expect(player.respawnAt).toBeCloseTo(world.now + 5.5, 5);
  });

  it('escalates per-player revive cooldowns in Overtime and caps at 60s', () => {
    const world = new World({ seed: 1, mapData: EMPTY_MAP });
    const player = world.addPlayer('a');
    world.tick = Math.round((MATCH_STANDARD_PHASE_SEC + 1) * 30);
    world.now = world.tick * SIM_DT_SEC;

    const delays: number[] = [];
    for (let death = 0; death < 12; death += 1) {
      kill(world, player);
      if (player.respawnAt === null) throw new Error('missing respawn timer');
      const delay = player.respawnAt - world.now;
      delays.push(delay);
      advanceSeconds(world, delay - 0.05);
      expect(world.revivePlayer(player.id)).toBe(false);
      expect(player.alive).toBe(false);
      advanceSeconds(world, 0.1);
      expect(player.alive).toBe(false);
      expect(world.revivePlayer(player.id)).toBe(true);
      expect(player.alive).toBe(true);
      expect(world.revivePlayer(player.id)).toBe(false);
      advanceSeconds(world, BASE_STATS.respawnProtectionSec + 0.05);
    }

    expect(delays[0]).toBeCloseTo(8, 4);
    expect(delays[1]).toBeCloseTo(13, 4);
    expect(delays[10]).toBeCloseTo(58, 4);
    expect(delays[11]).toBeCloseTo(60, 4);
  });

  it('blocks damage during respawn protection and drops it on dash', () => {
    const world = new World({ seed: 1, mapData: EMPTY_MAP });
    const player = world.addPlayer('a', { x: 0, y: -800 });
    const enemy = world.addPlayer('b', { x: 300, y: -800 });
    world.step();

    kill(world, player);
    advanceSeconds(world, 3.05);
    expect(player.alive).toBe(false);
    expect(world.revivePlayer(player.id)).toBe(true);
    expect(player.alive).toBe(true);
    expect(world.applyDamage(player.id, 20)).toBe(0);

    world.enqueueInput(
      player.id,
      input(0, { pressedMask: INPUT_PRESSED.DASH, aimX: 0, aimY: -2000 }),
    );
    world.step();
    expect(world.applyDamage(player.id, 20)).toBe(20);

    // Enemy stays alive so this test doesn't depend on respawn selection.
    expect(enemy.alive).toBe(true);
  });

  it('respawns at a safe perimeter anchor far from the living enemy', () => {
    const world = new World({ seed: 1, mapData: EMPTY_MAP });
    const victim = world.addPlayer('a', STARTER_MAP.spawnPoints[1]?.position);
    const enemySpawn = STARTER_MAP.spawnPoints[0]?.position;
    expect(enemySpawn).toBeDefined();
    if (enemySpawn === undefined) return;
    world.addPlayer('b', enemySpawn);
    world.step();

    kill(world, victim);
    advanceSeconds(world, 3.05);
    expect(victim.alive).toBe(false);
    expect(world.revivePlayer(victim.id)).toBe(true);
    expect(victim.alive).toBe(true);

    const chosenDistance = Math.hypot(
      victim.x - enemySpawn.x,
      victim.y - enemySpawn.y,
    );
    const farthestPossible = Math.max(
      ...STARTER_MAP.spawnPoints.map((anchor) =>
        Math.hypot(anchor.position.x - enemySpawn.x, anchor.position.y - enemySpawn.y),
      ),
    );
    expect(chosenDistance).toBeCloseTo(farthestPossible, 4);
  });

  it('keeps unspawned players as live seats without targeting, drops, or cooldowns', () => {
    const world = new World({ seed: 1, mapData: EMPTY_MAP });
    const unspawned = world.addUnspawnedPlayer('a');
    const other = world.addUnspawnedPlayer('b');
    expect(unspawned.alive).toBe(false);
    expect(unspawned.spawned).toBe(false);
    expect(unspawned.respawnAt).toBeNull();
    expect(unspawned.connected).toBe(true);
    expect(world.players.has(unspawned.id)).toBe(true);
    expect(world.evaluateConnectionEnd()).toBe(false);

    // Not damageable, no death drop, and no revive cooldown.
    expect(world.applyDamage(unspawned.id, 50)).toBe(0);
    expect(unspawned.alive).toBe(false);
    expect(unspawned.respawnAt).toBeNull();
    expect(world.drops.size).toBe(0);

    // Disconnect of an unspawned player has no death pipeline.
    world.disconnectPlayer(unspawned.id);
    expect(unspawned.connected).toBe(false);
    expect(world.drops.size).toBe(0);
    expect(world.revivePlayer(unspawned.id)).toBe(false);
    expect(unspawned.spawned).toBe(false);

    // Both seats are still live (one inside its reconnect window).
    expect(world.evaluateConnectionEnd()).toBe(false);
    world.removePlayer(other.id);
    expect(world.evaluateConnectionEnd()).toBe(true);
    expect(world.winnerId).toBe(unspawned.id);
    expect(world.endReason).toBe('last-connected');
  });

  it('first-spawn request uses the normal safe spawn and 2s protection with no cooldown', () => {
    const world = new World({ seed: 1, mapData: EMPTY_MAP });
    const player = world.addUnspawnedPlayer('a');
    const other = world.addPlayer('b', { x: 0, y: -800 });
    world.step();
    const now = world.now;

    expect(world.revivePlayer(player.id)).toBe(true);
    expect(player.spawned).toBe(true);
    expect(player.alive).toBe(true);
    expect(player.respawnAt).toBeNull();
    expect(player.hp).toBe(player.maxHp);
    expect(player.stamina).toBe(player.maxStamina);
    expect(player.protectedUntil).toBeCloseTo(
      now + BASE_STATS.respawnProtectionSec,
      5,
    );
    expect(
      STARTER_MAP.spawnPoints.some(
        (anchor) =>
          Math.hypot(
            anchor.position.x - player.x,
            anchor.position.y - player.y,
          ) < 1e-6,
      ),
    ).toBe(true);
    expect(world.revivePlayer(player.id)).toBe(false);
    expect(other.alive).toBe(true);
  });

  it('rejects first spawn and revive after match end without changing state', () => {
    const world = new World({ seed: 1, mapData: EMPTY_MAP });
    const unspawned = world.addUnspawnedPlayer('a');
    const dead = world.addPlayer('b');
    kill(world, dead);
    world.endMatch(null, 'no-players');

    expect(world.revivePlayer(unspawned.id)).toBe(false);
    expect(unspawned.spawned).toBe(false);
    expect(unspawned.alive).toBe(false);
    expect(world.revivePlayer(dead.id)).toBe(false);
    expect(dead.alive).toBe(false);
  });

  it('locks loadout and username while alive and applies picks made while dead/unspawned', () => {
    const world = new World({ seed: 1, mapData: EMPTY_MAP });
    const player = world.addUnspawnedPlayer('a');

    expect(world.setLoadout(player.id, 'cinder-bomb', 'counter')).toBe(true);
    expect(world.setUsername(player.id, 'Ada')).toBe(true);
    expect(world.revivePlayer(player.id)).toBe(true);
    expect(player.lmbSpellId).toBe('cinder-bomb');
    expect(player.rmbSpellId).toBe('counter');
    expect(player.username).toBe('Ada');

    expect(world.setLoadout(player.id, 'flame-wave', 'astral-hook')).toBe(false);
    expect(world.setUsername(player.id, 'Grace')).toBe(false);
    expect(player.lmbSpellId).toBe('cinder-bomb');
    expect(player.rmbSpellId).toBe('counter');
    expect(player.username).toBe('Ada');

    advanceSeconds(world, BASE_STATS.respawnProtectionSec + 0.05);
    kill(world, player);
    expect(world.setLoadout(player.id, 'star-dust', 'recall-sigil')).toBe(true);
    expect(world.setUsername(player.id, 'Grace')).toBe(true);
    expect(world.revivePlayer(player.id)).toBe(false);
    expect(player.alive).toBe(false);

    advanceSeconds(world, 3.2);
    expect(world.revivePlayer(player.id)).toBe(true);
    expect(player.lmbSpellId).toBe('star-dust');
    expect(player.rmbSpellId).toBe('recall-sigil');
    expect(player.username).toBe('Grace');
  });
});
