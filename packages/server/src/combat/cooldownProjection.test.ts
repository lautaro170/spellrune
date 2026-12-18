import { describe, expect, it } from 'vitest';
import {
  BASE_STATS,
  COMBAT,
  INPUT_PRESSED,
  LMB_SPELLS,
  SIM_DT_SEC,
  STARTER_MAP,
  type InputFrame,
  type MapData,
  type RmbSpellId,
} from '@spellrune/shared';
import { World } from '../sim/World.js';
import type { PlayerSim } from '../sim/entities.js';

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

function kill(world: World, player: PlayerSim): void {
  expect(world.applyDamage(player.id, player.maxHp * 10)).toBeGreaterThan(0);
  expect(player.alive).toBe(false);
}

describe('cooldown projection', () => {
  it('projects the LMB cast cooldown duration alongside its ready timestamp', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const player = world.addPlayer('a', { x: 0, y: 0 });
    expect(player.lmbCooldownSec).toBe(0);

    world.enqueueInput(player.id, pressLmb(0, 1000, 0));
    world.step();

    const cooldownSec = LMB_SPELLS['arcane-bolt'].cooldownSec;
    expect(player.lmbCooldownSec).toBeCloseTo(cooldownSec, 6);
    expect(player.lmbReadyAt).toBeCloseTo(world.now + cooldownSec, 6);
  });

  it('projects the RMB cooldown duration for every cast branch', () => {
    const cases: Array<{
      spellId: RmbSpellId;
      baseSec: number;
      x: number;
      y: number;
      aimX: number;
      aimY: number;
    }> = [
      {
        spellId: 'runic-wall',
        baseSec: COMBAT.runicWallCooldownSec,
        x: 0,
        y: 200,
        aimX: 0,
        aimY: 0,
      },
      {
        spellId: 'recall-sigil',
        baseSec: COMBAT.recallSigilCooldownSec,
        x: 0,
        y: 0,
        aimX: 300,
        aimY: 0,
      },
      {
        spellId: 'astral-hook',
        baseSec: COMBAT.astralHookCooldownSec,
        x: 0,
        y: 0,
        aimX: 300,
        aimY: 0,
      },
      {
        spellId: 'counter',
        baseSec: COMBAT.counterCooldownSec,
        x: 0,
        y: 0,
        aimX: 300,
        aimY: 0,
      },
    ];

    for (const testCase of cases) {
      const world = new World({ seed: 1, mapData: OPEN_MAP });
      const player = world.addPlayer('a', {
        x: testCase.x,
        y: testCase.y,
      });
      world.setRmbSpell(player.id, testCase.spellId);

      world.enqueueInput(
        player.id,
        pressRmb(0, testCase.aimX, testCase.aimY),
      );
      world.step();

      expect(player.rmbCooldownSec, testCase.spellId).toBeCloseTo(
        testCase.baseSec,
        6,
      );
      expect(player.rmbReadyAt, testCase.spellId).toBeCloseTo(
        world.now + testCase.baseSec,
        6,
      );
    }
  });

  it('refreshes the projected cooldown on the recall teleport branch', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const player = world.addPlayer('a', { x: 0, y: 0 });
    world.setRmbSpell(player.id, 'recall-sigil');

    world.enqueueInput(player.id, pressRmb(0, 300, 0));
    world.step();
    expect(player.recallAnchor).not.toBeNull();
    expect(player.rmbCooldownSec).toBeCloseTo(COMBAT.recallSigilCooldownSec, 6);

    world.step();
    world.enqueueInput(player.id, pressRmb(1, 300, 0));
    world.step();

    expect(player.recallAnchor).toBeNull();
    expect(player.rmbCooldownSec).toBeCloseTo(COMBAT.recallSigilCooldownSec, 6);
    expect(player.rmbReadyAt).toBeCloseTo(
      world.now + COMBAT.recallSigilCooldownSec,
      6,
    );
  });

  it('scales the projected RMB cooldown with Mercury while leaving LMB unchanged', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const player = world.addPlayer('a', { x: 0, y: 200 });
    world.addStone(player.id, 'mercury');
    world.setLmbSpell(player.id, 'arcane-bolt');
    world.setRmbSpell(player.id, 'runic-wall');

    world.enqueueInput(player.id, pressLmb(0, 1000, 0));
    world.step();
    expect(player.lmbCooldownSec).toBeCloseTo(
      LMB_SPELLS['arcane-bolt'].cooldownSec,
      6,
    );

    world.enqueueInput(player.id, pressRmb(1, 0, 0));
    world.step();
    expect(player.rmbCooldownSec).toBeCloseTo(10.2, 6);
    expect(player.lmbCooldownSec).toBeCloseTo(
      LMB_SPELLS['arcane-bolt'].cooldownSec,
      6,
    );
  });

  it('keeps projected cooldowns and ready timestamps running through death and respawn', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const player = world.addPlayer('a', { x: 0, y: 200 });
    world.setRmbSpell(player.id, 'runic-wall');

    world.enqueueInput(player.id, pressLmb(0, 1000, 0));
    world.step();
    world.enqueueInput(player.id, pressRmb(1, 0, 0));
    world.step();
    expect(player.lmbCooldownSec).toBeGreaterThan(0);
    expect(player.rmbCooldownSec).toBeGreaterThan(0);
    const lmbReadyAt = player.lmbReadyAt;
    const rmbReadyAt = player.rmbReadyAt;
    const lmbCooldownSec = player.lmbCooldownSec;
    const rmbCooldownSec = player.rmbCooldownSec;
    expect(rmbReadyAt).toBeGreaterThan(world.now);

    kill(world, player);
    advanceSeconds(world, BASE_STATS.respawnStartSec + 0.1);
    expect(player.alive).toBe(false);
    expect(world.revivePlayer(player.id)).toBe(true);

    expect(player.alive).toBe(true);
    expect(player.lmbCooldownSec).toBe(lmbCooldownSec);
    expect(player.rmbCooldownSec).toBe(rmbCooldownSec);
    expect(player.lmbReadyAt).toBe(lmbReadyAt);
    expect(player.rmbReadyAt).toBe(rmbReadyAt);
    // The short LMB cooldown elapsed while dead; the long RMB cooldown is
    // still running from its original cast time.
    expect(player.lmbReadyAt).toBeLessThanOrEqual(world.now);
    expect(player.rmbReadyAt).toBeGreaterThan(world.now);
  });

  it('leaves a cooldown that elapsed during death ready after respawn', () => {
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    const player = world.addPlayer('a', { x: 0, y: 200 });
    world.setRmbSpell(player.id, 'runic-wall');

    world.enqueueInput(player.id, pressRmb(0, 0, 0));
    world.step();
    const rmbReadyAt = player.rmbReadyAt;
    const rmbCooldownSec = player.rmbCooldownSec;
    advanceSeconds(world, 10);
    expect(world.now).toBeLessThan(rmbReadyAt);

    kill(world, player);
    advanceSeconds(world, BASE_STATS.respawnStartSec + 0.1);
    expect(world.revivePlayer(player.id)).toBe(true);

    expect(player.rmbCooldownSec).toBe(rmbCooldownSec);
    expect(player.rmbReadyAt).toBe(rmbReadyAt);
    expect(player.rmbReadyAt).toBeLessThanOrEqual(world.now);
  });
});
