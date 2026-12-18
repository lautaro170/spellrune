import { describe, expect, it } from 'vitest';
import {
  BASE_STATS,
  COMBAT,
  INPUT_PRESSED,
  LMB_SPELLS,
  SIM_DT_SEC,
  STARTER_MAP,
  type InputFrame,
  type LmbSpellId,
  type MapData,
  type RmbSpellId,
} from '@spellrune/shared';
import { World } from '../packages/server/src/sim/World.js';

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

function pressLmb(seq: number, aimX: number, aimY: number): InputFrame {
  return input(seq, { pressedMask: INPUT_PRESSED.LMB, aimX, aimY });
}

function pressRmb(seq: number, aimX: number, aimY: number): InputFrame {
  return input(seq, { pressedMask: INPUT_PRESSED.RMB, aimX, aimY });
}

function advanceSeconds(world: World, seconds: number): void {
  const ticks = Math.ceil(seconds / SIM_DT_SEC);
  for (let index = 0; index < ticks; index += 1) {
    world.step(SIM_DT_SEC);
  }
}

function makeWorld(seed = 1): World {
  return new World({ seed, mapData: OPEN_MAP });
}

describe('FEAT-002 server-authoritative cooldown projection', () => {
  it.each<{ spellId: LmbSpellId; cooldownSec: number }>([
    { spellId: 'arcane-bolt', cooldownSec: 0.35 },
    { spellId: 'cinder-bomb', cooldownSec: 0.9 },
  ])(
    'projects LMB cooldown for $spellId',
    ({ spellId, cooldownSec }) => {
      const world = makeWorld();
      const player = world.addPlayer('a', { x: 0, y: 0 });
      world.setLmbSpell(player.id, spellId);
      expect(player.lmbCooldownSec).toBe(0);
      expect(player.lmbReadyAt).toBe(0);

      world.enqueueInput(player.id, pressLmb(0, 1000, 0));
      world.step();

      expect(player.lmbSpellId).toBe(spellId);
      expect(player.lmbCooldownSec).toBeCloseTo(cooldownSec, 6);
      expect(player.lmbReadyAt).toBeCloseTo(world.now + cooldownSec, 6);
      expect(cooldownSec).toBe(LMB_SPELLS[spellId].cooldownSec);
    },
  );

  it('projects RMB cooldown for every successful cast branch', () => {
    const cases: Array<{
      spellId: RmbSpellId;
      expectedSec: number;
      playerPos: { x: number; y: number };
      aim: { x: number; y: number };
    }> = [
      {
        spellId: 'runic-wall',
        expectedSec: COMBAT.runicWallCooldownSec,
        playerPos: { x: 0, y: 0 },
        aim: { x: 0, y: 100 },
      },
      {
        spellId: 'recall-sigil',
        expectedSec: COMBAT.recallSigilCooldownSec,
        playerPos: { x: 0, y: 0 },
        aim: { x: 300, y: 0 },
      },
      {
        spellId: 'astral-hook',
        expectedSec: COMBAT.astralHookCooldownSec,
        playerPos: { x: 0, y: 0 },
        aim: { x: 300, y: 0 },
      },
      {
        spellId: 'counter',
        expectedSec: COMBAT.counterCooldownSec,
        playerPos: { x: 0, y: 0 },
        aim: { x: 300, y: 0 },
      },
    ];

    for (const testCase of cases) {
      const world = makeWorld();
      const player = world.addPlayer('a', testCase.playerPos);
      world.setRmbSpell(player.id, testCase.spellId);

      world.enqueueInput(
        player.id,
        pressRmb(0, testCase.aim.x, testCase.aim.y),
      );
      world.step();

      expect(player.rmbSpellId, testCase.spellId).toBe(testCase.spellId);
      expect(player.rmbCooldownSec, testCase.spellId).toBeCloseTo(
        testCase.expectedSec * 1,
        6,
      );
      expect(player.rmbReadyAt, testCase.spellId).toBeCloseTo(
        world.now + testCase.expectedSec,
        6,
      );
    }
  });

  it('restarts and extends the recall cooldown on the teleport reactivation branch', () => {
    const world = makeWorld();
    const player = world.addPlayer('a', { x: 0, y: 0 });
    world.setRmbSpell(player.id, 'recall-sigil');

    world.enqueueInput(player.id, pressRmb(0, 300, 0));
    world.step();
    expect(player.recallAnchor).not.toBeNull();
    expect(player.rmbCooldownSec).toBeCloseTo(COMBAT.recallSigilCooldownSec, 6);
    expect(player.rmbReadyAt).toBeCloseTo(
      world.now + COMBAT.recallSigilCooldownSec,
      6,
    );
    const firstReadyAt = player.rmbReadyAt;

    // Move off the anchor position, then advance a short time within the
    // initial cooldown and reactivate the recall to teleport back.
    advanceSeconds(world, 0.5);
    player.x = 80;
    player.y = 0;
    world.enqueueInput(player.id, pressRmb(1, 300, 0));
    world.step();

    expect(player.recallAnchor).toBeNull();
    expect(player.x).toBeCloseTo(0, 6);
    expect(player.y).toBeCloseTo(0, 6);
    expect(player.rmbCooldownSec).toBeCloseTo(COMBAT.recallSigilCooldownSec, 6);
    expect(player.rmbReadyAt).toBeCloseTo(
      world.now + COMBAT.recallSigilCooldownSec,
      6,
    );
    // The teleport refresh restarts the timer from the reactivation time, so
    // the ready timestamp moves forward relative to the placement cast.
    expect(player.rmbReadyAt).toBeGreaterThan(firstReadyAt);
  });

  it('leaves readyAt and cooldownSec unchanged when RMB placement fails', () => {
    const world = makeWorld();
    const player = world.addPlayer('a', { x: 0, y: 0 });
    // A second player overlapping the intended wall placement makes the
    // runic-wall placement invalid.
    world.addPlayer('b', { x: 0, y: 100 });
    world.setRmbSpell(player.id, 'runic-wall');

    world.enqueueInput(player.id, pressRmb(0, 0, 0));
    world.step();

    expect(player.rmbReadyAt).toBe(0);
    expect(player.rmbCooldownSec).toBe(0);
    expect(world.runicWalls.size).toBe(0);

    // Also verify a later failed placement does not overwrite the previously
    // projected cooldown projection.
    const world2 = makeWorld();
    const caster = world2.addPlayer('a', { x: 0, y: 0 });
    const blocker = world2.addPlayer('b', { x: 0, y: -100 });
    world2.setRmbSpell(caster.id, 'runic-wall');

    world2.enqueueInput(caster.id, pressRmb(0, 0, 100));
    world2.step();
    const previousReadyAt = caster.rmbReadyAt;
    const previousCooldownSec = caster.rmbCooldownSec;
    expect(previousCooldownSec).toBeCloseTo(COMBAT.runicWallCooldownSec, 6);

    advanceSeconds(world2, COMBAT.runicWallCooldownSec + 1);
    expect(caster.rmbReadyAt).toBeLessThan(world2.now);
    expect(blocker.alive).toBe(true);

    world2.enqueueInput(caster.id, pressRmb(1, 0, -100));
    world2.step();
    expect(caster.rmbCooldownSec).toBe(previousCooldownSec);
    expect(caster.rmbReadyAt).toBe(previousReadyAt);
  });

  it('scales RMB cooldown projection with Mercury while leaving LMB unchanged', () => {
    const mercuryMultiplier = 0.85;
    const wallWorld = makeWorld();
    const wallPlayer = wallWorld.addPlayer('a', { x: 0, y: 0 });
    wallWorld.setRmbSpell(wallPlayer.id, 'runic-wall');
    wallWorld.addStone(wallPlayer.id, 'mercury');
    wallWorld.recomputeStats(wallPlayer);
    expect(wallPlayer.stats.rmbCooldownMultiplier).toBeCloseTo(
      mercuryMultiplier,
      6,
    );

    wallWorld.enqueueInput(wallPlayer.id, pressRmb(0, 0, 100));
    wallWorld.step();
    const expectedWallCooldown = COMBAT.runicWallCooldownSec * mercuryMultiplier;
    expect(wallPlayer.rmbCooldownSec).toBeCloseTo(expectedWallCooldown, 6);
    expect(wallPlayer.rmbReadyAt).toBeCloseTo(
      wallWorld.now + expectedWallCooldown,
      6,
    );

    const counterWorld = makeWorld();
    const counterPlayer = counterWorld.addPlayer('a', { x: 0, y: 0 });
    counterWorld.setRmbSpell(counterPlayer.id, 'counter');
    counterWorld.addStone(counterPlayer.id, 'mercury');
    counterWorld.recomputeStats(counterPlayer);

    counterWorld.enqueueInput(counterPlayer.id, pressRmb(0, 300, 0));
    counterWorld.step();
    const expectedCounterCooldown = COMBAT.counterCooldownSec * mercuryMultiplier;
    expect(counterPlayer.rmbCooldownSec).toBeCloseTo(expectedCounterCooldown, 6);
    expect(counterPlayer.rmbReadyAt).toBeCloseTo(
      counterWorld.now + expectedCounterCooldown,
      6,
    );

    const lmbWorld = makeWorld();
    const lmbPlayer = lmbWorld.addPlayer('a', { x: 0, y: 0 });
    lmbWorld.addStone(lmbPlayer.id, 'mercury');
    lmbWorld.recomputeStats(lmbPlayer);
    lmbWorld.enqueueInput(lmbPlayer.id, pressLmb(0, 1000, 0));
    lmbWorld.step();
    expect(lmbPlayer.lmbCooldownSec).toBeCloseTo(
      LMB_SPELLS['arcane-bolt'].cooldownSec,
      6,
    );
    expect(lmbPlayer.lmbReadyAt).toBeCloseTo(
      lmbWorld.now + LMB_SPELLS['arcane-bolt'].cooldownSec,
      6,
    );
  });

  it('keeps running cooldowns and durations through death and respawn', () => {
    const world = makeWorld();
    const player = world.addPlayer('a', { x: 0, y: 0 });
    world.setRmbSpell(player.id, 'runic-wall');

    world.enqueueInput(player.id, pressLmb(0, 1000, 0));
    world.step();
    world.enqueueInput(player.id, pressRmb(1, 0, 100));
    world.step();
    expect(player.lmbCooldownSec).toBeGreaterThan(0);
    expect(player.rmbCooldownSec).toBeGreaterThan(0);
    expect(player.rmbReadyAt).toBeGreaterThan(world.now);
    const lmbReadyAt = player.lmbReadyAt;
    const rmbReadyAt = player.rmbReadyAt;
    const lmbCooldownSec = player.lmbCooldownSec;
    const rmbCooldownSec = player.rmbCooldownSec;

    expect(world.applyDamage(player.id, 1000)).toBeGreaterThan(0);
    expect(player.alive).toBe(false);

    advanceSeconds(world, BASE_STATS.respawnStartSec + 0.1);
    expect(world.revivePlayer(player.id)).toBe(true);
    expect(player.alive).toBe(true);

    expect(player.lmbCooldownSec).toBe(lmbCooldownSec);
    expect(player.rmbCooldownSec).toBe(rmbCooldownSec);
    expect(player.lmbReadyAt).toBe(lmbReadyAt);
    expect(player.rmbReadyAt).toBe(rmbReadyAt);
    // LMB elapsed while dead; the RMB runic-wall cooldown is still running.
    expect(player.lmbReadyAt).toBeLessThanOrEqual(world.now);
    expect(player.rmbReadyAt).toBeGreaterThan(world.now);
  });
});
