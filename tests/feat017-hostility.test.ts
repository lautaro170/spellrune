import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ASCENSION_DURATION_SEC,
  COMBAT,
  INPUT_PRESSED,
  SIM_DT_SEC,
  STARTER_MAP,
  type InputFrame,
  type MapData,
} from '@spellrune/shared';
import type { Client } from 'colyseus';
import { explode } from '../packages/server/src/combat/area.js';
import { ArenaRoom } from '../packages/server/src/room/ArenaRoom.js';
import type { ArenaState } from '../packages/server/src/room/ArenaState.js';
import type { PlayerSim } from '../packages/server/src/sim/entities.js';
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
    slotKey: null,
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

/** Team 0 player added as a spawned squad member. */
function addTeam(
  world: World,
  sessionId: string,
  x: number,
  y: number,
  teamId: 0 | 1,
): PlayerSim {
  return world.addPlayer(sessionId, { x, y }, false, teamId);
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
}

describe('FEAT-017 hostility: projectile direct hits', () => {
  it('passes through a same-team player in the path and still hits the enemy behind', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const shooter = addTeam(world, 'shooter', 0, 0, 0);
    const mate = addTeam(world, 'mate', 150, 0, 0);
    const enemy = addTeam(world, 'enemy', 300, 0, 1);

    castLmb(world, shooter.id, 1000, 0);
    world.step();
    advanceUntil(world, () => enemy.hp < 100, 40);

    expect(mate.hp).toBe(100);
    expect(mate.knockbackTimeLeft).toBe(0);
    expect(enemy.hp).toBe(82);
    expect(world.projectiles.size).toBe(0);
  });

  it('expires at max range without affecting a same-team target and never attaches Sticky Fuse to it', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const shooter = addTeam(world, 'shooter', 0, 0, 0);
    const mate = addTeam(world, 'mate', 150, 0, 0);
    expect(world.grantRune(shooter.id, 'sticky-fuse')).toBe(true);

    castLmb(world, shooter.id, 1000, 0);
    world.step();
    // Arcane Bolt max range 700 at 720 u/s: gone after ~30 ticks.
    stepMany(world, 40);

    expect(mate.hp).toBe(100);
    expect(world.fuses.size).toBe(0);
    expect(world.projectiles.size).toBe(0);
  });

  it('Sticky Fuse attaches to the enemy hit behind a teammate, not the teammate', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const shooter = addTeam(world, 'shooter', 0, 0, 0);
    const mate = addTeam(world, 'mate', 150, 0, 0);
    const enemy = addTeam(world, 'enemy', 300, 0, 1);
    expect(world.grantRune(shooter.id, 'sticky-fuse')).toBe(true);

    castLmb(world, shooter.id, 1000, 0);
    world.step();
    advanceUntil(world, () => enemy.hp < 100, 40);

    expect(mate.hp).toBe(100);
    expect(enemy.hp).toBe(82);
    const fuse = [...world.fuses.values()][0];
    expect(fuse?.targetId).toBe(enemy.id);
    expect(fuse?.ownerTeamId).toBe(0);
  });
});

describe('FEAT-017 hostility: explosions and hazards', () => {
  it('Cinder burst and lingering field skip a teammate and damage enemies', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const shooter = addTeam(world, 'shooter', 0, 0, 0);
    // Direct-hit enemy in the path, side enemy inside the 120 blast radius.
    const directEnemy = addTeam(world, 'direct', 140, 0, 1);
    const sideEnemy = addTeam(world, 'side', 140, 60, 1);
    const mate = addTeam(world, 'mate', 140, -60, 0);
    world.setLmbSpell(shooter.id, 'cinder-bomb');

    castLmb(world, shooter.id, 1000, 0);
    world.step();
    advanceUntil(world, () => sideEnemy.hp < 100, 40);

    expect(sideEnemy.hp).toBe(80); // burst 20, no field ticks yet
    expect(mate.hp).toBe(100);
    expect(world.cinderFields.size).toBe(1);
    expect(directEnemy.alive).toBe(true);

    stepMany(world, 40);
    expect(sideEnemy.hp).toBe(60); // + 2 lingering field ticks of 10
    expect(mate.hp).toBe(100);
  });

  it('Sticky Fuse detonation skips a teammate and damages the enemy', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const shooter = addTeam(world, 'shooter', 0, 0, 0);
    const mate = addTeam(world, 'mate', 150, -60, 0);
    const enemy = addTeam(world, 'enemy', 150, 0, 1);
    expect(world.grantRune(shooter.id, 'sticky-fuse')).toBe(true);

    castLmb(world, shooter.id, 1000, 0);
    world.step();
    advanceUntil(world, () => enemy.hp < 100, 40);
    expect(world.fuses.size).toBe(1);

    stepMany(world, 60);
    expect(world.fuses.size).toBe(0);
    expect(mate.hp).toBe(100);
    expect(enemy.hp).toBe(82 - 25);
  });

  it('Arcane Trail puddles skip a teammate and damage the enemy', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const shooter = addTeam(world, 'shooter', 0, 0, 0);
    const mate = addTeam(world, 'mate', 90, 60, 0);
    const enemy = addTeam(world, 'enemy', 90, -60, 1);
    expect(world.grantRune(shooter.id, 'arcane-trail')).toBe(true);

    castLmb(world, shooter.id, 1000, 0);
    world.step();
    stepMany(world, 80);

    // 4 puddle ticks * 6 damage on the enemy; teammate is immune.
    expect(enemy.hp).toBe(100 - 24);
    expect(mate.hp).toBe(100);
  });

  it('Counter blast skips the defender teammate and damages enemies', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const defender = addTeam(world, 'defender', 0, 0, 0);
    const mate = addTeam(world, 'mate', 70, 0, 0);
    const enemy = addTeam(world, 'enemy', -70, 0, 1);
    world.setRmbSpell(defender.id, 'counter');

    world.enqueueInput(
      defender.id,
      input(0, { pressedMask: INPUT_PRESSED.RMB, aimX: 500, aimY: 0 }),
    );
    world.step();
    expect(defender.counterUntil).toBeGreaterThan(world.now);

    // Enemy explosion triggers the Counter absorb and blast: the blast hits
    // the enemy but skips the defender's teammate.
    explode(world, enemy.id, { x: enemy.x, y: enemy.y }, 80, 30, 0, enemy.teamId);
    expect(defender.hp).toBe(100);
    expect(enemy.hp).toBe(100 - COMBAT.counterBlastDamage);
    expect(mate.hp).toBe(100);
  });

  it('a teammate explosion in radius does not consume a Counter window or fire a blast', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const defender = addTeam(world, 'defender', 0, 0, 0);
    const mate = addTeam(world, 'mate', -70, 0, 0);
    const enemy = addTeam(world, 'enemy', 70, 0, 1);
    world.setRmbSpell(defender.id, 'counter');

    world.enqueueInput(
      defender.id,
      input(0, { pressedMask: INPUT_PRESSED.RMB, aimX: 500, aimY: 0 }),
    );
    world.step();
    expect(defender.counterUntil).toBeGreaterThan(world.now);

    // Teammate explosion covers the defender (dist 70 <= 80 + 20 radius): it is
    // skipped before Counter/damage/knockback.
    explode(world, mate.id, { x: mate.x, y: mate.y }, 80, 30, 40, mate.teamId);
    expect(defender.hp).toBe(100);
    expect(defender.counterUntil).toBeGreaterThan(world.now);
    expect(defender.counterInvulnerableUntil).toBe(0);
    expect(defender.knockbackTimeLeft).toBe(0);
    expect(mate.hp).toBe(100);
    expect(enemy.hp).toBe(100);

    // A later enemy explosion still meets the intact window and is absorbed.
    explode(world, enemy.id, { x: enemy.x, y: enemy.y }, 80, 30, 0, enemy.teamId);
    expect(defender.hp).toBe(100);
    expect(defender.counterUntil).toBe(0);
    expect(defender.counterInvulnerableUntil).toBeGreaterThan(world.now);
    expect(enemy.hp).toBe(100 - COMBAT.counterBlastDamage);
    expect(mate.hp).toBe(100);
  });

  it('a teammate projectile passing through an open Counter window does not consume it', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const defender = addTeam(world, 'defender', 0, 0, 0);
    const shooter = addTeam(world, 'shooter', -150, 0, 0);
    const enemy = addTeam(world, 'enemy', 150, 0, 1);
    world.setRmbSpell(defender.id, 'counter');

    world.enqueueInput(
      defender.id,
      input(0, { pressedMask: INPUT_PRESSED.RMB, aimX: 500, aimY: 0 }),
    );
    castLmb(world, shooter.id, 1000, 0);
    world.step();
    advanceUntil(world, () => enemy.hp < 100, 40);

    expect(defender.hp).toBe(100);
    expect(defender.counterInvulnerableUntil).toBe(0);
    expect(enemy.hp).toBe(82);
  });
});

describe('FEAT-017 hostility: Volatile Overload', () => {
  it('skips a teammate, damages an enemy, and only redirects enemy-owned projectiles', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const caster = addTeam(world, 'caster', 0, 0, 0);
    const mate = addTeam(world, 'mate', 100, 0, 0);
    const enemy = addTeam(world, 'enemy', -100, 0, 1);
    expect(world.grantRune(caster.id, 'volatile-overload')).toBe(true);

    // Enemy and teammate both fire at the caster from opposite sides.
    castLmb(world, enemy.id, 0, 0, 0);
    castLmb(world, mate.id, 0, 0, 0);
    world.step();
    expect(world.projectiles.size).toBe(2);

    // Dash with insufficient stamina enters Overload without moving.
    caster.stamina = 10;
    world.enqueueInput(
      caster.id,
      input(0, { pressedMask: INPUT_PRESSED.DASH, aimX: 1000, aimY: 0 }),
    );
    world.step();

    expect(caster.overloaded).toBe(true);
    expect(caster.hp).toBe(100);
    expect(mate.hp).toBe(100);
    expect(enemy.hp).toBe(100 - 25);

    const projectiles = [...world.projectiles.values()];
    const enemyProjectile = projectiles.find((p) => p.ownerId === enemy.id);
    const mateProjectile = projectiles.find((p) => p.ownerId === mate.id);
    expect(enemyProjectile).toBeDefined();
    expect(mateProjectile).toBeDefined();
    // Enemy projectile (moving +x toward the caster) is redirected outward (-x).
    expect(enemyProjectile?.vx).toBeLessThan(-700);
    // Teammate projectile (moving -x toward the caster) is left untouched.
    expect(mateProjectile?.vx).toBeLessThan(0);
    expect(mateProjectile?.vx).toBeGreaterThan(-800);
  });
});

describe('FEAT-017 hostility: Astral Hook', () => {
  it('passes through a teammate (no pull, no Counter, hook keeps flying) and pulls an enemy behind', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const caster = addTeam(world, 'caster', 0, 0, 0);
    const mate = addTeam(world, 'mate', 150, 0, 0);
    const enemy = addTeam(world, 'enemy', 300, 0, 1);
    world.setRmbSpell(caster.id, 'astral-hook');
    world.setRmbSpell(mate.id, 'counter');

    world.enqueueInput(
      mate.id,
      input(0, { pressedMask: INPUT_PRESSED.RMB, aimX: 500, aimY: 0 }),
    );
    world.enqueueInput(
      caster.id,
      input(0, { pressedMask: INPUT_PRESSED.RMB, aimX: 300, aimY: 0 }),
    );
    world.step();
    expect(mate.counterUntil).toBeGreaterThan(world.now);
    stepMany(world, 35);

    expect(mate.hp).toBe(100);
    expect(mate.pullSourceId).toBeNull();
    expect(mate.x).toBe(150);
    expect(mate.counterInvulnerableUntil).toBe(0);

    expect(enemy.hp).toBe(100);
    expect(
      Math.hypot(enemy.x - caster.x, enemy.y - caster.y),
    ).toBeCloseTo(COMBAT.astralHookPullStopDistance, 1);
    expect(world.hooks.size).toBe(0);
  });
});

describe('FEAT-017 hostility: Magnetic Pull', () => {
  it('steers toward the enemy even when a teammate is closer to the projectile', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const shooter = addTeam(world, 'shooter', 0, 0, 0);
    addTeam(world, 'mate', 150, -100, 0);
    addTeam(world, 'enemy', 300, 300, 1);
    expect(world.grantRune(shooter.id, 'magnetic-pull')).toBe(true);

    castLmb(world, shooter.id, 1000, 0);
    world.step();
    stepMany(world, 10);

    const projectile = [...world.projectiles.values()][0];
    expect(projectile).toBeDefined();
    // Steers downward (+y) toward the enemy, never upward toward the teammate.
    expect(projectile?.vy).toBeGreaterThan(0);
    expect(projectile?.y).toBeGreaterThan(0);
  });
});

describe('FEAT-017 hostility: Spell Eater', () => {
  it('passes through a teammate projectile (both survive and cross)', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const eater = addTeam(world, 'eater', 0, 0, 0);
    const mate = addTeam(world, 'mate', 400, 0, 0);
    expect(world.grantRune(eater.id, 'spell-eater')).toBe(true);

    castLmb(world, eater.id, 1000, 0);
    castLmb(world, mate.id, -1000, 0);
    world.step();
    stepMany(world, 11);

    const projectiles = [...world.projectiles.values()];
    const eaterProjectile = projectiles.find((p) => p.ownerId === eater.id);
    const mateProjectile = projectiles.find((p) => p.ownerId === mate.id);
    expect(eaterProjectile?.alive).toBe(true);
    expect(mateProjectile?.alive).toBe(true);
    expect(eaterProjectile?.x).toBeGreaterThan(mateProjectile?.x ?? Infinity);
    expect(eater.hp).toBe(100);
    expect(mate.hp).toBe(100);
  });

  it('silently destroys an enemy-owned Cinder Bomb without detonating it', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const eater = addTeam(world, 'eater', 0, 0, 0);
    const cinder = addTeam(world, 'cinder', 400, 0, 1);
    expect(world.grantRune(eater.id, 'spell-eater')).toBe(true);
    world.setLmbSpell(cinder.id, 'cinder-bomb');

    castLmb(world, eater.id, 1000, 0);
    castLmb(world, cinder.id, -1000, 0);
    world.step();
    advanceUntil(world, () => cinder.hp < 100, 40);

    // Eater projectile hit the enemy directly (18); the Cinder Bomb vanished
    // silently: no blast, no field, no explosion damage to either player.
    expect(cinder.hp).toBe(82);
    expect(eater.hp).toBe(100);
    expect(world.cinderFields.size).toBe(0);
    expect(world.cinderBlasts.size).toBe(0);
  });

  it('destroys both projectiles when two enemy-owned eaters meet', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const redEater = addTeam(world, 'red', 0, 0, 0);
    const blueEater = addTeam(world, 'blue', 400, 0, 1);
    // The rune pool is unique, so the second eater is equipped directly.
    expect(world.grantRune(redEater.id, 'spell-eater')).toBe(true);
    blueEater.runes[0] = 'spell-eater';

    castLmb(world, redEater.id, 1000, 0);
    castLmb(world, blueEater.id, -1000, 0);
    world.step();
    stepMany(world, 12);

    expect(world.projectiles.size).toBe(0);
    expect(redEater.hp).toBe(100);
    expect(blueEater.hp).toBe(100);
  });
});

describe('FEAT-017 hostility: Vampiric Spark', () => {
  it('heals only for actual enemy damage in a mixed explosion', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const owner = addTeam(world, 'owner', 1000, 0, 0);
    owner.hp = 50;
    owner.lastDamageAt = world.now;
    expect(world.grantRune(owner.id, 'vampiric-spark')).toBe(true);
    const mate = addTeam(world, 'mate', 0, 0, 0);
    const enemy = addTeam(world, 'enemy', 20, 0, 1);

    explode(world, owner.id, { x: 0, y: 0 }, 200, 20, 0, owner.teamId);

    expect(mate.hp).toBe(100);
    expect(enemy.hp).toBe(80);
    expect(owner.hp).toBeCloseTo(50 + 20 * 0.1, 6);
  });

  it('heals nothing from a teammate-only explosion', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const owner = addTeam(world, 'owner', 1000, 0, 0);
    owner.hp = 50;
    owner.lastDamageAt = world.now;
    expect(world.grantRune(owner.id, 'vampiric-spark')).toBe(true);
    const mate = addTeam(world, 'mate', 0, 0, 0);

    explode(world, owner.id, { x: 0, y: 0 }, 200, 20, 0, owner.teamId);

    expect(mate.hp).toBe(100);
    expect(owner.hp).toBe(50);
  });
});

describe('FEAT-017 hostility: spawn scoring', () => {
  it('prefers an anchor near a living teammate but far from the enemy', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const points = STARTER_MAP.spawnPoints;
    const enemyAnchor = points[0];
    const victimAnchor = points[1];
    expect(enemyAnchor).toBeDefined();
    expect(victimAnchor).toBeDefined();
    if (enemyAnchor === undefined || victimAnchor === undefined) return;

    addTeam(world, 'enemy', enemyAnchor.position.x, enemyAnchor.position.y, 1);
    const victim = addTeam(
      world,
      'victim',
      victimAnchor.position.x,
      victimAnchor.position.y,
      0,
    );

    const distances = points.map((anchor) =>
      Math.hypot(
        anchor.position.x - enemyAnchor.position.x,
        anchor.position.y - enemyAnchor.position.y,
      ),
    );
    // Mirror the simulation's epsilon tie-break (earliest anchor wins ties).
    const tieEpsilon = 1e-6;
    const farthestIndex = distances.reduce(
      (best, value, index) =>
        value > (distances[best] ?? -Infinity) + tieEpsilon ? index : best,
      0,
    );
    const farthest = points[farthestIndex];
    expect(farthest).toBeDefined();
    if (farthest === undefined) return;

    // A living teammate sits on the anchor farthest from the enemy. If spawn
    // scoring treated the teammate as an enemy, that anchor would score 0.
    const mate = addTeam(
      world,
      'mate',
      farthest.position.x,
      farthest.position.y,
      0,
    );

    world.step();
    expect(world.applyDamage(victim.id, victim.maxHp * 10)).toBeGreaterThan(0);
    expect(victim.alive).toBe(false);
    stepMany(world, 97);
    expect(world.revivePlayer(victim.id)).toBe(true);

    const chosenDistance = Math.hypot(
      victim.x - enemyAnchor.position.x,
      victim.y - enemyAnchor.position.y,
    );
    expect(chosenDistance).toBeCloseTo(distances[farthestIndex] ?? NaN, 4);
    expect(Math.hypot(victim.x - mate.x, victim.y - mate.y)).toBeCloseTo(0, 4);
  });
});

describe('FEAT-017 hostility: PvE', () => {
  it('mobs still target and damage players regardless of team', () => {
    const world = new World({ seed: 1, mapData: wispMap() });
    const victim = addTeam(world, 'victim', 600, 80, 0);
    addTeam(world, 'mate', 600, 140, 0);

    let targeted = false;
    for (let i = 0; i < 240 && victim.hp === 100; i += 1) {
      world.step(SIM_DT_SEC);
      if (
        [...world.mobs.values()].some((mob) => mob.targetId === victim.id)
      ) {
        targeted = true;
      }
    }

    expect(targeted).toBe(true);
    expect(victim.hp).toBeLessThan(100);
  });
});

describe('FEAT-017 squads match end', () => {
  it('Squads Ascension sets winnerId, winnerTeamId, and ascension', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const holder = addTeam(world, 'holder', 0, 0, 0);
    addTeam(world, 'enemy', 900, 0, 1);

    const stones = [
      [0, 'sulfur'],
      [1, 'mercury'],
      [2, 'salt'],
    ] as const;
    for (const [sanctumIndex, stoneId] of stones) {
      const drop = world.unsealStone(sanctumIndex, {
        x: holder.x,
        y: holder.y,
      });
      expect(drop?.stoneId).toBe(stoneId);
      world.step();
    }
    expect(world.ascension).not.toBeNull();

    stepMany(world, Math.ceil(ASCENSION_DURATION_SEC * 30) + 5);
    expect(world.matchEnded).toBe(true);
    expect(world.endReason).toBe('ascension');
    expect(world.winnerId).toBe(holder.id);
    expect(world.winnerTeamId).toBe(0);
  });

  it('last team standing ends with last-team, winnerTeamId set, winnerId null', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    addTeam(world, 'a0', 0, 0, 0);
    world.addUnspawnedPlayer('a1', 0);
    const b0 = addTeam(world, 'b0', 400, 0, 1);
    const b1 = addTeam(world, 'b1', 500, 0, 1);

    expect(world.evaluateConnectionEnd()).toBe(false);

    // A reserved reconnect seat still counts as a live seat for its team.
    world.disconnectPlayer(b1.id);
    expect(world.evaluateConnectionEnd()).toBe(false);
    world.eliminatePlayer(b1.id);
    expect(world.evaluateConnectionEnd()).toBe(false);

    world.eliminatePlayer(b0.id);
    expect(world.evaluateConnectionEnd()).toBe(true);
    expect(world.endReason).toBe('last-team');
    expect(world.winnerTeamId).toBe(0);
    expect(world.winnerId).toBeNull();
  });

  it('no live seats in Squads ends with no-players and both winners null', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const a0 = addTeam(world, 'a0', 0, 0, 0);
    const b0 = addTeam(world, 'b0', 400, 0, 1);

    world.eliminatePlayer(a0.id);
    world.eliminatePlayer(b0.id);
    expect(world.evaluateConnectionEnd()).toBe(true);
    expect(world.endReason).toBe('no-players');
    expect(world.winnerId).toBeNull();
    expect(world.winnerTeamId).toBeNull();
  });

  it('squadsMode ignores null-team leftovers: surviving team still wins last-team', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    world.squadsMode = true;
    addTeam(world, 'sq-a0', 0, 0, 0);
    world.addPlayer('sq-null', { x: 300, y: 0 });

    expect(world.evaluateConnectionEnd()).toBe(true);
    expect(world.endReason).toBe('last-team');
    expect(world.winnerTeamId).toBe(0);
    expect(world.winnerId).toBeNull();
  });

  it('squadsMode with only a null-team player ends no-players, never last-connected', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    world.squadsMode = true;
    world.addPlayer('sq-null', { x: 0, y: 0 });

    expect(world.evaluateConnectionEnd()).toBe(true);
    expect(world.endReason).toBe('no-players');
    expect(world.winnerId).toBeNull();
    expect(world.winnerTeamId).toBeNull();
  });

  it('keeps FFA last-connected and no-players semantics with winnerTeamId null', () => {
    const lastConnected = new World({ seed: 1, mapData: OPEN_MAP });
    const survivor = lastConnected.addPlayer('p1', { x: 0, y: 0 });
    const dropped = lastConnected.addPlayer('p2', { x: 400, y: 0 });
    lastConnected.eliminatePlayer(dropped.id);
    expect(lastConnected.evaluateConnectionEnd()).toBe(true);
    expect(lastConnected.endReason).toBe('last-connected');
    expect(lastConnected.winnerId).toBe(survivor.id);
    expect(lastConnected.winnerTeamId).toBeNull();

    const empty = new World({ seed: 1, mapData: OPEN_MAP });
    const only = empty.addPlayer('p1', { x: 0, y: 0 });
    empty.eliminatePlayer(only.id);
    expect(empty.evaluateConnectionEnd()).toBe(true);
    expect(empty.endReason).toBe('no-players');
    expect(empty.winnerId).toBeNull();
    expect(empty.winnerTeamId).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// ArenaRoom state projection (matches the FEAT-017 teams room test harness)
// ---------------------------------------------------------------------------

interface FakeClient {
  sessionId: string;
  view: unknown;
  send: ReturnType<typeof vi.fn>;
  leave: ReturnType<typeof vi.fn>;
}

function fakeClient(sessionId: string): FakeClient {
  return { sessionId, view: undefined, send: vi.fn(), leave: vi.fn() };
}

function asClient(client: FakeClient): Client {
  return client as unknown as Client;
}

interface RoomInternals {
  state: ArenaState;
  roomPhase: 'waiting' | 'countdown' | 'playing' | 'overtime' | 'ended';
  world: World | null;
  startMatch(): void;
  syncState(): void;
}

interface DisposableRoom {
  _simulationInterval?: ReturnType<typeof setInterval>;
  clock?: { stop?: () => void };
}

const rooms: ArenaRoom[] = [];

function track(room: ArenaRoom): ArenaRoom {
  rooms.push(room);
  const raw = room as unknown as DisposableRoom;
  if (raw._simulationInterval !== undefined) {
    clearInterval(raw._simulationInterval);
    raw._simulationInterval = undefined;
  }
  return room;
}

async function createRoom(options: unknown): Promise<ArenaRoom> {
  const room = new ArenaRoom();
  await room.onCreate(options);
  return track(room);
}

function internalsOf(room: ArenaRoom): RoomInternals {
  return room as unknown as RoomInternals;
}

function join(room: ArenaRoom, sessionId: string): FakeClient {
  const client = fakeClient(sessionId);
  room.onJoin(asClient(client), { username: sessionId });
  return client;
}

afterEach(() => {
  for (const room of rooms.splice(0)) {
    const raw = room as unknown as DisposableRoom;
    if (raw._simulationInterval !== undefined) {
      clearInterval(raw._simulationInterval);
      raw._simulationInterval = undefined;
    }
    raw.clock?.stop?.();
    room.onDispose();
  }
});

describe('FEAT-017 hostility: ArenaRoom winnerTeamId projection', () => {
  it('syncState projects -1 before end and the winning team id after last-team', async () => {
    const room = await createRoom({ mode: 'squads', teamCount: 2 });
    const internals = internalsOf(room);
    join(room, 'wt-a'); // team 0
    join(room, 'wt-b'); // team 1
    internals.startMatch();
    internals.syncState();

    const world = internals.world;
    expect(world).not.toBeNull();
    if (world === null) return;
    expect(internals.state.winnerTeamId).toBe(-1);

    const teamOne = [...world.players.values()].find(
      (player) => player.teamId === 1,
    );
    expect(teamOne).toBeDefined();
    if (teamOne === undefined) return;
    world.eliminatePlayer(teamOne.id);
    expect(world.evaluateConnectionEnd()).toBe(true);
    expect(world.endReason).toBe('last-team');
    expect(world.winnerTeamId).toBe(0);
    expect(world.winnerId).toBeNull();

    internals.syncState();
    expect(internals.state.winnerTeamId).toBe(0);
    expect(internals.state.winnerId).toBe(-1);
    expect(internals.state.endReason).toBe('last-team');
  });

  it('squads startMatch marks the world squadsMode; FFA keeps it false', async () => {
    const squadsRoom = await createRoom({ mode: 'squads', teamCount: 2 });
    join(squadsRoom, 'sm-a');
    internalsOf(squadsRoom).startMatch();
    expect(internalsOf(squadsRoom).world?.squadsMode).toBe(true);

    const ffaRoom = await createRoom({ mode: 'ffa' });
    join(ffaRoom, 'sm-b');
    internalsOf(ffaRoom).startMatch();
    expect(internalsOf(ffaRoom).world?.squadsMode).toBe(false);
  });
});
