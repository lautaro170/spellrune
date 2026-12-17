import { describe, expect, it } from 'vitest';
import {
  PVE,
  RUNES,
  SIM_DT_SEC,
  STARTER_MAP,
  type InputFrame,
  type RuneId,
} from '@spellrune/shared';
import { World } from '../sim/World.js';

function stepMany(world: World, ticks: number): void {
  for (let i = 0; i < ticks; i += 1) {
    world.step(SIM_DT_SEC);
  }
}

function jumpTo(world: World, seconds: number): void {
  world.tick = Math.max(1, Math.floor(seconds * 30) - 1);
  world.now = world.tick * SIM_DT_SEC;
}

function mobsOfKind(world: World, kind: 'wisp' | 'warden' | 'archon') {
  return [...world.mobs.values()].filter((mob) => mob.kind === kind);
}

describe('PvE spawning and camps', () => {
  it('spawns nine wisps and three wardens at match start with no Archon yet', () => {
    const world = new World({ seed: 1, mapData: STARTER_MAP });
    expect(mobsOfKind(world, 'wisp')).toHaveLength(9);
    expect(mobsOfKind(world, 'warden')).toHaveLength(3);
    expect(mobsOfKind(world, 'archon')).toHaveLength(0);
    expect(world.pve.camps).toHaveLength(3);
    expect(world.pve.archonNextSpawnAt).toBe(PVE.archonFirstSpawnSec);
  });

  it('drops once and respawns the whole camp 45 s after the last wisp dies', () => {
    const world = new World({ seed: 1, mapData: STARTER_MAP });
    const camp = STARTER_MAP.camps[0];
    expect(camp).toBeDefined();
    if (camp === undefined) return;
    const wisps = mobsOfKind(world, 'wisp').filter(
      (mob) => mob.campId === camp.id,
    );
    expect(wisps).toHaveLength(3);

    world.applyDamageToMob(wisps[0]?.id ?? 0, 1000);
    world.applyDamageToMob(wisps[1]?.id ?? 0, 1000);
    expect(world.drops.size).toBe(0);
    expect(world.pve.camps.find((state) => state.id === camp.id)?.respawnAt).toBeNull();

    world.applyDamageToMob(wisps[2]?.id ?? 0, 1000);
    expect(world.drops.size).toBe(1);
    const drop = [...world.drops.values()][0];
    expect(drop?.kind).toBe('rune');
    if (drop?.runeId !== null && drop?.runeId !== undefined) {
      expect(RUNES[drop.runeId].tier).toBe(1);
    }
    const campState = world.pve.camps.find((state) => state.id === camp.id);
    expect(campState?.respawnAt).toBeCloseTo(world.now + PVE.wispCampRespawnSec, 4);

    stepMany(world, Math.ceil(PVE.wispCampRespawnSec * 30) + 2);
    for (const wisp of wisps) {
      expect(wisp.alive).toBe(true);
      expect(wisp.hp).toBe(wisp.maxHp);
      expect(wisp.x).toBe(wisp.homeX);
      expect(wisp.y).toBe(wisp.homeY);
    }
    expect(world.pve.camps.find((state) => state.id === camp.id)?.respawnAt).toBeNull();
  });

  it('does not respawn a partially cleared camp', () => {
    const world = new World({ seed: 1, mapData: STARTER_MAP });
    const camp = STARTER_MAP.camps[1];
    if (camp === undefined) return;
    const wisps = mobsOfKind(world, 'wisp').filter(
      (mob) => mob.campId === camp.id,
    );
    world.applyDamageToMob(wisps[0]?.id ?? 0, 1000);
    expect(world.drops.size).toBe(0);

    stepMany(world, Math.ceil(PVE.wispCampRespawnSec * 30) + 5);
    expect(wisps[0]?.alive).toBe(false);
    expect(wisps[1]?.alive).toBe(true);
  });
});

describe('Sanctum Warden', () => {
  it('unseals on first kill, drops Tier 2, and respawns 150 s after death', () => {
    const world = new World({ seed: 1, mapData: STARTER_MAP });
    const warden = mobsOfKind(world, 'warden').find(
      (mob) => mob.sanctumIndex === 0,
    );
    expect(warden).toBeDefined();
    if (warden === undefined) return;

    world.applyDamageToMob(warden.id, 10_000);
    expect(warden.alive).toBe(false);
    expect(world.unsealedSanctums.has(0)).toBe(true);
    expect(world.pve.wardens[0]?.firstKillDone).toBe(true);
    expect(world.pve.wardens[0]?.respawnAt).toBeCloseTo(
      world.now + PVE.wardenRespawnSec,
      4,
    );
    const stoneDrop = [...world.drops.values()].find(
      (drop) => drop.kind === 'stone',
    );
    expect(stoneDrop?.stoneId).toBe('sulfur');
    const firstDrop = [...world.drops.values()].find(
      (drop) => drop.kind === 'rune',
    );
    expect(firstDrop?.kind).toBe('rune');
    if (firstDrop?.runeId !== null && firstDrop?.runeId !== undefined) {
      expect(RUNES[firstDrop.runeId].tier).toBe(2);
    }

    stepMany(world, Math.ceil(PVE.wardenRespawnSec * 30) + 2);
    const revived = mobsOfKind(world, 'warden').find(
      (mob) => mob.sanctumIndex === 0,
    );
    expect(revived?.alive).toBe(true);
    expect(revived?.hp).toBe(revived?.maxHp);
    expect(world.pve.wardens[0]?.respawnAt).toBeNull();

    world.drops.clear();
    world.applyDamageToMob(warden.id, 10_000);
    const laterDrop = [...world.drops.values()].find(
      (drop) => drop.kind === 'rune',
    );
    expect(laterDrop?.kind).toBe('rune');
    if (laterDrop?.runeId !== null && laterDrop?.runeId !== undefined) {
      expect([2, 3]).toContain(RUNES[laterDrop.runeId].tier);
    }
    expect(world.unsealedSanctums.size).toBe(1);
  });

  it('attacks a nearby player with its radial shard ring', () => {
    const world = new World({ seed: 1, mapData: STARTER_MAP });
    const sanctum = STARTER_MAP.sanctums[0];
    expect(sanctum).toBeDefined();
    if (sanctum === undefined) return;
    const player = world.addPlayer('p', {
      x: sanctum.center.x + 150,
      y: sanctum.center.y,
    });

    stepMany(world, 50);
    expect(player.hp).toBeLessThan(player.maxHp);
  });
});

describe('Central Archon', () => {
  it('warns 15 s before spawning, drops Tier 3 + Tier 2, and reschedules from death', () => {
    const world = new World({ seed: 1, mapData: STARTER_MAP });
    jumpTo(world, PVE.archonFirstSpawnSec - PVE.archonWarningSec);
    world.step(SIM_DT_SEC);
    world.step(SIM_DT_SEC);
    expect(world.pve.archonWarned).toBe(true);
    expect(world.pve.archonAliveId).toBeNull();
    expect(world.pings.some((ping) => ping.type === 'archon-warning')).toBe(true);

    jumpTo(world, PVE.archonFirstSpawnSec);
    world.step(SIM_DT_SEC);
    world.step(SIM_DT_SEC);
    const archon = mobsOfKind(world, 'archon')[0];
    expect(archon).toBeDefined();
    expect(world.pve.archonAliveId).toBe(archon?.id);
    expect(world.pve.archonNextSpawnAt).toBeNull();

    if (archon === undefined) return;
    const beforeDeath = world.now;
    world.applyDamageToMob(archon.id, 100_000);
    expect(archon.alive).toBe(false);
    expect(world.pve.archonAliveId).toBeNull();
    expect(world.pve.archonNextSpawnAt).toBeCloseTo(
      beforeDeath + PVE.archonRespawnIntervalSec,
      4,
    );
    expect(world.pve.archonWarned).toBe(false);

    const tiers = [...world.drops.values()]
      .map((drop) => drop.runeId)
      .filter((runeId): runeId is RuneId => runeId !== null)
      .map((runeId) => RUNES[runeId].tier)
      .sort();
    expect(tiers).toEqual([2, 3]);
  });
});

describe('mob collisions and leashing', () => {
  it('lets player projectiles damage mobs', () => {
    const world = new World({ seed: 1, mapData: STARTER_MAP });
    const wisp = mobsOfKind(world, 'wisp')[0];
    expect(wisp).toBeDefined();
    if (wisp === undefined) return;
    const player = world.addPlayer('p', { x: wisp.x + 150, y: wisp.y });
    const frame: InputFrame = {
      seq: 0,
      heldMask: 0,
      pressedMask: 1,
      moveX: 0,
      moveY: 0,
      aimX: wisp.x,
      aimY: wisp.y,
      swapSlot: null,
    };
    world.enqueueInput(player.id, frame);
    stepMany(world, 10);
    expect(wisp.hp).toBeLessThan(wisp.maxHp);
  });

  it('leashes a mob back to its spawn and heals it on arrival', () => {
    const world = new World({ seed: 1, mapData: STARTER_MAP });
    const wisp = mobsOfKind(world, 'wisp')[0];
    expect(wisp).toBeDefined();
    if (wisp === undefined) return;
    wisp.x = wisp.homeX + wisp.leashRadius + 100;
    wisp.y = wisp.homeY;
    wisp.hp = 15;

    stepMany(world, 90);
    expect(wisp.alive).toBe(true);
    expect(wisp.x).toBe(wisp.homeX);
    expect(wisp.y).toBe(wisp.homeY);
    expect(wisp.hp).toBe(wisp.maxHp);
    expect(wisp.state).toBe('idle');
  });
});
