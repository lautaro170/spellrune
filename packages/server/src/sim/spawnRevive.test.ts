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
import { World } from './World.js';
import type { PlayerSim } from './entities.js';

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

function stepMany(world: World, ticks: number): void {
  for (let i = 0; i < ticks; i += 1) {
    world.step(SIM_DT_SEC);
  }
}

function advanceSeconds(world: World, seconds: number): void {
  stepMany(world, Math.ceil(seconds * 30));
}

function kill(world: World, player: PlayerSim): void {
  const removed = world.applyDamage(player.id, player.maxHp * 10);
  expect(removed).toBeGreaterThan(0);
  expect(player.alive).toBe(false);
}

function setMatchTime(world: World, seconds: number): void {
  world.tick = Math.round(seconds / SIM_DT_SEC);
  world.now = world.tick * SIM_DT_SEC;
}

function respawnAt(player: PlayerSim): number {
  if (player.respawnAt === null) {
    throw new Error('expected a respawn cooldown timestamp');
  }
  return player.respawnAt;
}

describe('FEAT-001 manual revive and cooldown gate', () => {
  it('rejects early revive, accepts at the cooldown boundary, and never auto-respawns', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const player = world.addPlayer('a');
    // Death at match time 0: standard-phase cooldown is exactly 3 s.
    kill(world, player);
    expect(player.respawnAt).toBeCloseTo(3, 6);

    // One tick before the cooldown elapses: rejected with no state change.
    stepMany(world, 89);
    expect(world.now).toBeLessThan(3);
    const before = {
      alive: player.alive,
      spawned: player.spawned,
      x: player.x,
      y: player.y,
      hp: player.hp,
      stamina: player.stamina,
      respawnAt: player.respawnAt,
      protectedUntil: player.protectedUntil,
      lmbReadyAt: player.lmbReadyAt,
      rmbReadyAt: player.rmbReadyAt,
    };
    expect(world.revivePlayer(player.id)).toBe(false);
    expect({
      alive: player.alive,
      spawned: player.spawned,
      x: player.x,
      y: player.y,
      hp: player.hp,
      stamina: player.stamina,
      respawnAt: player.respawnAt,
      protectedUntil: player.protectedUntil,
      lmbReadyAt: player.lmbReadyAt,
      rmbReadyAt: player.rmbReadyAt,
    }).toEqual(before);

    // Boundary tick: cooldown has elapsed, but the player is still dead
    // until a revive request is submitted.
    world.step();
    expect(world.now).toBeGreaterThanOrEqual(3 - 1e-9);
    expect(player.alive).toBe(false);
    expect(world.revivePlayer(player.id)).toBe(true);
    expect(player.alive).toBe(true);
    expect(player.spawned).toBe(true);
    expect(player.respawnAt).toBeNull();
    expect(player.hp).toBe(player.maxHp);
    expect(player.stamina).toBe(player.maxStamina);
    expect(player.protectedUntil).toBeCloseTo(
      world.now + BASE_STATS.respawnProtectionSec,
      5,
    );

    // A second revive while alive is rejected.
    const aliveState = {
      hp: player.hp,
      stamina: player.stamina,
      protectedUntil: player.protectedUntil,
      x: player.x,
      y: player.y,
    };
    expect(world.revivePlayer(player.id)).toBe(false);
    expect({
      hp: player.hp,
      stamina: player.stamina,
      protectedUntil: player.protectedUntil,
      x: player.x,
      y: player.y,
    }).toEqual(aliveState);

    // After protection ends, die again and leave the cooldown to fully
    // elapse across many steps without a revive request.
    advanceSeconds(world, BASE_STATS.respawnProtectionSec + 0.1);
    kill(world, player);
    const secondRespawnAt = respawnAt(player);
    advanceSeconds(world, (secondRespawnAt - world.now) + 1);
    expect(world.now).toBeGreaterThan(secondRespawnAt);
    expect(player.alive).toBe(false);
    expect(player.spawned).toBe(true);
    expect(player.respawnAt).toBe(secondRespawnAt);
    expect(world.revivePlayer(player.id)).toBe(true);
    expect(player.alive).toBe(true);
  });

  it('uses the 8,13,...,58,60,60 s Overtime sequence and requires a revive for each death', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    setMatchTime(world, MATCH_STANDARD_PHASE_SEC);
    const player = world.addPlayer('a');
    const expected = [8, 13, 18, 23, 28, 33, 38, 43, 48, 53, 58, 60, 60];

    for (const expectedDelay of expected) {
      const deathTime = world.now;
      kill(world, player);
      const cooldown = respawnAt(player) - deathTime;
      expect(cooldown).toBeCloseTo(expectedDelay, 4);

      // Just before expiry: rejected, still dead.
      advanceSeconds(world, expectedDelay - 0.1);
      expect(world.now).toBeLessThan(respawnAt(player));
      expect(world.revivePlayer(player.id)).toBe(false);
      expect(player.alive).toBe(false);

      // Past expiry: still dead without a request, then revives once.
      advanceSeconds(world, 0.2);
      expect(world.now).toBeGreaterThanOrEqual(respawnAt(player));
      expect(player.alive).toBe(false);
      expect(world.revivePlayer(player.id)).toBe(true);
      expect(player.alive).toBe(true);
      expect(world.revivePlayer(player.id)).toBe(false);

      // Let protection expire before the next death.
      advanceSeconds(world, BASE_STATS.respawnProtectionSec + 0.05);
    }

    expect(player.overtimeDeaths).toBe(expected.length);
  });

  it('keeps a disconnected dead player dead after cooldown until reconnect + revive', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const player = world.addPlayer('a');
    kill(world, player); // now = 0, respawnAt = 3
    const deadline = respawnAt(player);

    advanceSeconds(world, 1);
    world.disconnectPlayer(player.id);
    expect(player.connected).toBe(false);
    expect(player.alive).toBe(false);
    expect(player.respawnAt).toBe(deadline);

    // Cooldown continues while absent and expires.
    advanceSeconds(world, 3);
    expect(world.now).toBeGreaterThan(deadline);
    expect(player.alive).toBe(false);

    // No revive while disconnected; state unchanged.
    const before = {
      alive: player.alive,
      spawned: player.spawned,
      hp: player.hp,
      respawnAt: player.respawnAt,
      protectedUntil: player.protectedUntil,
    };
    expect(world.revivePlayer(player.id)).toBe(false);
    expect({
      alive: player.alive,
      spawned: player.spawned,
      hp: player.hp,
      respawnAt: player.respawnAt,
      protectedUntil: player.protectedUntil,
    }).toEqual(before);

    // Reconnect never auto-respawns; the player remains dead until revive.
    expect(world.reconnectPlayer(player.id)).toBe(true);
    world.step();
    expect(player.alive).toBe(false);
    expect(player.spawned).toBe(true);
    expect(player.respawnAt).toBe(deadline);
    expect(world.revivePlayer(player.id)).toBe(true);
    expect(player.alive).toBe(true);
    expect(player.respawnAt).toBeNull();
  });

  it('keeps an unspawned player unspawned across disconnect/reconnect with no drop or cooldown', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const player = world.addUnspawnedPlayer('a');
    expect(world.grantRune(player.id, 'ricochet')).toBe(true);
    expect(world.setLoadout(player.id, 'flame-wave', 'counter')).toBe(true);
    expect(world.setUsername(player.id, 'Ada')).toBe(true);

    world.step();
    world.disconnectPlayer(player.id);
    expect(player.connected).toBe(false);
    expect(player.spawned).toBe(false);
    expect(player.alive).toBe(false);
    expect(player.respawnAt).toBeNull();
    expect(world.drops.size).toBe(0);
    expect(player.runes).toContain('ricochet');
    expect(player.lmbSpellId).toBe('flame-wave');
    expect(player.rmbSpellId).toBe('counter');
    expect(player.username).toBe('Ada');
    expect(world.revivePlayer(player.id)).toBe(false);

    expect(world.reconnectPlayer(player.id)).toBe(true);
    expect(player.connected).toBe(true);
    expect(player.spawned).toBe(false);
    expect(player.alive).toBe(false);
    expect(player.respawnAt).toBeNull();
    expect(world.drops.size).toBe(0);

    // First spawn still has no cooldown and keeps loadout/username/runes.
    expect(world.revivePlayer(player.id)).toBe(true);
    expect(player.spawned).toBe(true);
    expect(player.alive).toBe(true);
    expect(player.respawnAt).toBeNull();
    expect(player.lmbSpellId).toBe('flame-wave');
    expect(player.rmbSpellId).toBe('counter');
    expect(player.username).toBe('Ada');
    expect(player.runes).toContain('ricochet');
  });

  it('preserves the Overtime death count across disconnect and reconnect', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    setMatchTime(world, MATCH_STANDARD_PHASE_SEC);
    const victim = world.addPlayer('a');
    world.addPlayer('b');

    // First Overtime death (by damage): 8 s.
    let deathTime = world.now;
    kill(world, victim);
    expect(respawnAt(victim) - deathTime).toBeCloseTo(8, 4);
    advanceSeconds(world, 8.1);
    expect(world.revivePlayer(victim.id)).toBe(true);
    advanceSeconds(world, BASE_STATS.respawnProtectionSec + 0.05);

    // Second Overtime death (disconnect while alive): 13 s.
    deathTime = world.now;
    world.disconnectPlayer(victim.id);
    expect(victim.alive).toBe(false);
    expect(respawnAt(victim) - deathTime).toBeCloseTo(13, 4);

    // Reconnect mid-cooldown; the remaining timer continues and count persists.
    advanceSeconds(world, 4);
    expect(world.reconnectPlayer(victim.id)).toBe(true);
    expect(victim.alive).toBe(false);
    expect(world.revivePlayer(victim.id)).toBe(false);
    advanceSeconds(world, 9.2);
    expect(victim.alive).toBe(false);
    expect(world.revivePlayer(victim.id)).toBe(true);
    advanceSeconds(world, BASE_STATS.respawnProtectionSec + 0.05);

    // Third Overtime death (disconnect while alive): 18 s, not reset to 8.
    deathTime = world.now;
    world.disconnectPlayer(victim.id);
    expect(respawnAt(victim) - deathTime).toBeCloseTo(18, 4);
  });

  it('ignores unspawned players for projectiles, damage, spawn scoring, and drops', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const shooter = world.addPlayer('shooter', { x: 0, y: -800 });
    const unspawned = world.addPlayer('ghost', { x: 300, y: -800 }, true);
    expect(unspawned.spawned).toBe(false);

    world.enqueueInput(
      shooter.id,
      input(0, {
        pressedMask: INPUT_PRESSED.LMB,
        aimX: 1000,
        aimY: -800,
      }),
    );
    world.step();
    advanceSeconds(world, 0.5);

    expect(unspawned.alive).toBe(false);
    expect(unspawned.spawned).toBe(false);
    expect(unspawned.hp).toBe(unspawned.maxHp);
    expect(unspawned.respawnAt).toBeNull();
    expect(world.drops.size).toBe(0);
    // The projectile passed through the unspawned seat without colliding.
    expect([...world.projectiles.values()].some((p) => p.alive)).toBe(true);

    expect(world.applyDamage(unspawned.id, 50)).toBe(0);
    expect(unspawned.hp).toBe(unspawned.maxHp);
    expect(unspawned.alive).toBe(false);
    expect(unspawned.respawnAt).toBeNull();
    expect(world.drops.size).toBe(0);
  });

  it('ignores unspawned players when choosing a respawn anchor', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const enemySpawn = STARTER_MAP.spawnPoints[0]?.position;
    const victimSpawn = STARTER_MAP.spawnPoints[1]?.position;
    expect(enemySpawn).toBeDefined();
    expect(victimSpawn).toBeDefined();
    if (enemySpawn === undefined || victimSpawn === undefined) return;

    const victim = world.addPlayer('v', victimSpawn);
    world.addPlayer('e', enemySpawn);

    const distances = STARTER_MAP.spawnPoints.map((anchor) =>
      Math.hypot(anchor.position.x - enemySpawn.x, anchor.position.y - enemySpawn.y),
    );
    const farthestIndex = distances.reduce(
      (best, value, index) => (value > distances[best]! ? index : best),
      0,
    );
    const farthest = STARTER_MAP.spawnPoints[farthestIndex];
    expect(farthest).toBeDefined();
    if (farthest === undefined) return;

    // Put unspawned seats on every anchor. If spawn scoring treated them as
    // enemies, every anchor would score 0 and anchor 0 would win.
    for (let index = 0; index < STARTER_MAP.spawnPoints.length; index += 1) {
      const anchor = STARTER_MAP.spawnPoints[index];
      if (anchor === undefined) continue;
      const unspawned = world.addPlayer(`u${index}`, anchor.position, true);
      expect(unspawned.alive).toBe(false);
    }

    world.step();
    kill(world, victim);
    advanceSeconds(world, 3.2);
    expect(world.revivePlayer(victim.id)).toBe(true);

    const chosenDistance = Math.hypot(
      victim.x - enemySpawn.x,
      victim.y - enemySpawn.y,
    );
    expect(chosenDistance).toBeCloseTo(distances[farthestIndex]!, 4);
  });
});

describe('FEAT-001 first spawn, loadout, and username locks', () => {
  it('counts unspawned players as live seats, including inside the reconnect window', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const first = world.addUnspawnedPlayer('a');
    const second = world.addUnspawnedPlayer('b');
    expect(first.alive).toBe(false);
    expect(second.alive).toBe(false);

    // Two unspawned live seats: the match must not end.
    expect(world.evaluateConnectionEnd()).toBe(false);

    // Disconnecting an unspawned seat keeps the reserved seat live.
    world.disconnectPlayer(first.id);
    expect(first.spawned).toBe(false);
    expect(first.respawnAt).toBeNull();
    expect(world.evaluateConnectionEnd()).toBe(false);

    // Releasing the other seat leaves the reserved unspawned seat as the
    // sole live seat, which wins as last-connected.
    world.eliminatePlayer(second.id);
    expect(world.evaluateConnectionEnd()).toBe(true);
    expect(world.endReason).toBe('last-connected');
    expect(world.winnerId).toBe(first.id);
  });

  it('first-spawns immediately with no cooldown, safe anchor, 2 s protection, and preserved picks', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const enemySpawn = STARTER_MAP.spawnPoints[0]?.position;
    expect(enemySpawn).toBeDefined();
    if (enemySpawn === undefined) return;
    world.addPlayer('e', enemySpawn);
    const player = world.addUnspawnedPlayer('a');
    expect(world.setLoadout(player.id, 'star-dust', 'astral-hook')).toBe(true);
    expect(world.setUsername(player.id, 'Ada')).toBe(true);
    world.step();
    const now = world.now;

    expect(player.spawned).toBe(false);
    expect(player.alive).toBe(false);
    expect(player.respawnAt).toBeNull();

    // First spawn has no cooldown gate.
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
    expect(player.lmbSpellId).toBe('star-dust');
    expect(player.rmbSpellId).toBe('astral-hook');
    expect(player.username).toBe('Ada');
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
  });

  it('locks loadout and username while alive, accepts edits while dead, and applies them on revive', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const player = world.addPlayer('a');
    expect(player.lmbSpellId).toBe('arcane-bolt');
    expect(player.rmbSpellId).toBe('runic-wall');
    expect(player.alive).toBe(true);

    expect(world.setLoadout(player.id, 'cinder-bomb', 'counter')).toBe(false);
    expect(player.lmbSpellId).toBe('arcane-bolt');
    expect(player.rmbSpellId).toBe('runic-wall');
    expect(world.setUsername(player.id, 'Ada')).toBe(false);
    expect(player.username).toBe('');

    kill(world, player);
    expect(world.setLoadout(player.id, 'flame-wave', 'recall-sigil')).toBe(true);
    expect(world.setUsername(player.id, 'Ada')).toBe(true);
    expect(world.revivePlayer(player.id)).toBe(false);

    advanceSeconds(world, 3.1);
    expect(world.revivePlayer(player.id)).toBe(true);
    expect(player.alive).toBe(true);
    expect(player.lmbSpellId).toBe('flame-wave');
    expect(player.rmbSpellId).toBe('recall-sigil');
    expect(player.username).toBe('Ada');

    // Locked again while alive.
    expect(world.setLoadout(player.id, 'arcane-bolt', 'runic-wall')).toBe(false);
    expect(world.setUsername(player.id, 'Grace')).toBe(false);
    expect(player.lmbSpellId).toBe('flame-wave');
    expect(player.rmbSpellId).toBe('recall-sigil');
    expect(player.username).toBe('Ada');
  });

  it('rejects revive, loadout, and username changes after match end without changing state', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const unspawned = world.addUnspawnedPlayer('a');
    expect(world.setLoadout(unspawned.id, 'cinder-bomb', 'counter')).toBe(true);
    expect(world.setUsername(unspawned.id, 'Ada')).toBe(true);
    const dead = world.addPlayer('b');
    kill(world, dead);
    const unspawnedLoadout = {
      lmb: unspawned.lmbSpellId,
      rmb: unspawned.rmbSpellId,
      username: unspawned.username,
    };
    const deadState = {
      alive: dead.alive,
      spawned: dead.spawned,
      respawnAt: dead.respawnAt,
    };

    world.endMatch(null, 'no-players');

    expect(world.revivePlayer(unspawned.id)).toBe(false);
    expect(unspawned.spawned).toBe(false);
    expect(unspawned.alive).toBe(false);
    expect(world.setLoadout(unspawned.id, 'flame-wave', 'astral-hook')).toBe(false);
    expect(world.setUsername(unspawned.id, 'Grace')).toBe(false);
    expect({
      lmb: unspawned.lmbSpellId,
      rmb: unspawned.rmbSpellId,
      username: unspawned.username,
    }).toEqual(unspawnedLoadout);

    expect(world.revivePlayer(dead.id)).toBe(false);
    expect(world.setLoadout(dead.id, 'star-dust', 'recall-sigil')).toBe(false);
    expect(world.setUsername(dead.id, 'Grace')).toBe(false);
    expect({
      alive: dead.alive,
      spawned: dead.spawned,
      respawnAt: dead.respawnAt,
    }).toEqual(deadState);
  });
});
