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
    swapSlot: null,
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
          swapSlot: seq === 3 ? 1 : null,
        }),
      );
    }

    expect(player.inputQueue).toHaveLength(4);
    // Frames 2 and 3 were merged with incoming frame 4: the held state and
    // movement come from 4, pressed edges are OR-ed, swap slot is kept.
    const newest = player.inputQueue[3];
    expect(newest).toBeDefined();
    if (newest === undefined) return;
    expect(newest.seq).toBe(4);
    expect(newest.heldMask).toBe(0);
    expect(newest.pressedMask).toBe(INPUT_PRESSED.RMB | INPUT_PRESSED.DASH);
    expect(newest.moveX).toBe(4);
    expect(newest.swapSlot).toBe(1);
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

  it('uses 3s to 8s respawn scaling during the standard phase', () => {
    const world = new World({ seed: 1, mapData: EMPTY_MAP });
    const player = world.addPlayer('a');
    world.step();
    kill(world, player);
    expect(player.respawnAt).not.toBeNull();
    if (player.respawnAt !== null) {
      const expectedDelay = 3 + 5 * (world.now / MATCH_STANDARD_PHASE_SEC);
      expect(player.respawnAt - world.now).toBeCloseTo(expectedDelay, 4);
    }

    advanceSeconds(world, 3.2);
    expect(player.alive).toBe(true);

    world.tick = Math.round(MATCH_STANDARD_PHASE_SEC * 30 / 2);
    world.now = world.tick * SIM_DT_SEC;
    kill(world, player);
    expect(player.respawnAt).toBeCloseTo(world.now + 5.5, 5);
  });

  it('escalates per-player respawn timers in Overtime and caps at 60s', () => {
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
      advanceSeconds(world, delay + 0.05);
      expect(player.alive).toBe(true);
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
});
