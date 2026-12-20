import { describe, expect, it } from 'vitest';
import {
  INPUT_HELD,
  INPUT_PRESSED,
  SIM_DT_SEC,
  STARTER_MAP,
  type InputFrame,
} from '@spellrune/shared';
import { World } from '../packages/server/src/sim/World.js';

function frame(seq: number, tick: number, mode: 'a' | 'b'): InputFrame {
  const angle = tick * 0.07 + (mode === 'a' ? 0 : Math.PI);
  const cast = tick % (mode === 'a' ? 11 : 13) === 0;
  const rmb = tick % (mode === 'a' ? 47 : 53) === 0;
  const dash = tick % 97 === 0;
  return {
    seq,
    heldMask: cast ? INPUT_HELD.LMB : 0,
    pressedMask:
      (cast ? INPUT_PRESSED.LMB : 0) |
      (rmb ? INPUT_PRESSED.RMB : 0) |
      (dash ? INPUT_PRESSED.DASH : 0),
    moveX: Math.round(Math.cos(angle) * 100) / 100,
    moveY: Math.round(Math.sin(angle * 1.3) * 100) / 100,
    aimX: 500 * Math.cos(angle * 1.7),
    aimY: 500 * Math.sin(angle * 1.7),
    swapSlot: null,
  };
}

function summary(world: World): unknown {
  return {
    snapshot: world.getSnapshot(),
    drops: [...world.drops.values()],
    puddles: [...world.puddles.values()],
    fuses: [...world.fuses.values()],
    walls: [...world.runicWalls.values()].map((wall) => ({
      id: wall.id,
      ownerId: wall.ownerId,
      x: wall.center.x,
      y: wall.center.y,
      expiresAt: wall.expiresAt,
    })),
    mobs: [...world.mobs.values()].map((mob) => ({
      id: mob.id,
      kind: mob.kind,
      x: mob.x,
      y: mob.y,
      hp: mob.hp,
      alive: mob.alive,
      state: mob.state,
    })),
    pve: {
      archonNextSpawnAt: world.pve.archonNextSpawnAt,
      archonWarned: world.pve.archonWarned,
      archonAliveId: world.pve.archonAliveId,
    },
    ascension: world.ascension,
    matchEnded: world.matchEnded,
  };
}

function createWorld(): World {
  const world = new World({ seed: 424242, mapData: STARTER_MAP });
  const a = world.addPlayer('a', { x: 0, y: -800 });
  const b = world.addPlayer('b', { x: 300, y: -800 });
  for (const runeId of [
    'tri-fork',
    'ricochet',
    'vampiric-spark',
    'ghost-shot',
  ] as const) {
    expect(world.grantRune(a.id, runeId)).toBe(true);
  }
  for (const runeId of [
    'spell-eater',
    'mirror-world',
    'arcane-trail',
    'overcharge',
  ] as const) {
    expect(world.grantRune(b.id, runeId)).toBe(true);
  }
  return world;
}

describe('cross-system deterministic soak', () => {
  it(
    'produces identical state for two worlds with full rune, PvE and utility loadouts',
    () => {
      const worldA = createWorld();
      const worldB = createWorld();

      for (let tick = 0; tick < 600; tick += 1) {
        worldA.enqueueInput(1, frame(tick, tick, 'a'));
        worldB.enqueueInput(1, frame(tick, tick, 'a'));
        worldA.enqueueInput(2, frame(tick, tick, 'b'));
        worldB.enqueueInput(2, frame(tick, tick, 'b'));
        worldA.step(SIM_DT_SEC);
        worldB.step(SIM_DT_SEC);
      }

      expect(summary(worldA)).toEqual(summary(worldB));
      expect(Number.isFinite(worldA.rng.getState())).toBe(true);
    },
    15_000,
  );
});
