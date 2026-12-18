import { describe, expect, it } from 'vitest';
import {
  BASE_STATS,
  INPUT_PRESSED,
  RUNE_TUNING,
  SIM_DT_SEC,
  STARTER_MAP,
  circleIntersectsConvex,
  createCollider,
  isOpenFloor,
  makeObbVertices,
  vec,
  type InputFrame,
  type MapData,
} from '@spellrune/shared';
import { LocalPredictor } from '../packages/client/src/net/prediction.js';
import { ArenaRoom } from '../packages/server/src/room/ArenaRoom.js';
import {
  ArenaState,
  PlayerSchema,
} from '../packages/server/src/room/ArenaState.js';
import type { PlayerSim } from '../packages/server/src/sim/entities.js';
import { World } from '../packages/server/src/sim/World.js';

const OPEN_MAP: MapData = {
  ...STARTER_MAP,
  colliders: [],
  camps: [],
  sanctums: [],
};

const DASH_SPEED = BASE_STATS.dashDistance / BASE_STATS.dashDurationSec;
const DASH_STEP = DASH_SPEED * SIM_DT_SEC;
const DASH_TICKS = Math.ceil(BASE_STATS.dashDurationSec / SIM_DT_SEC);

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
  for (let index = 0; index < ticks; index += 1) {
    world.step(SIM_DT_SEC);
  }
}

function serverSnapshot(player: PlayerSim) {
  return {
    x: player.x,
    y: player.y,
    aimAngle: player.aimAngle,
    stamina: player.stamina,
    overloaded: player.overloaded,
    alive: player.alive,
    lastProcessedSeq: player.lastProcessedSeq,
    dashRemaining: player.dashRemaining,
    dashDirX: player.dashDirX,
    dashDirY: player.dashDirY,
  };
}

function expectClearedDash(player: PlayerSim): void {
  expect(player.dashRemaining).toBeCloseTo(0, 6);
  expect(player.dashDirX).toBeCloseTo(0, 6);
  expect(player.dashDirY).toBeCloseTo(0, 6);
}

describe('BUG-006 dash integration (TUNING §3, RULES §2.5)', () => {
  it('locks normalized move direction, suppresses walking, and commits start costs once', () => {
    expect(DASH_TICKS).toBe(4);
    expect(DASH_SPEED).toBeCloseTo(1833.333333, 3);

    const world = new World({ seed: 11, mapData: OPEN_MAP });
    const player = world.addPlayer('dasher', { x: 0, y: -800 });
    player.protectedUntil = world.now + BASE_STATS.respawnProtectionSec;
    const startX = player.x;
    const startY = player.y;
    const direction = { x: 0.6, y: 0.8 };
    const staminaAfterStart =
      BASE_STATS.maxStamina - BASE_STATS.dashStaminaCost;
    let dashReadyAt = 0;
    let protectedUntil = 0;
    let seq = 0;

    for (let tick = 1; tick <= DASH_TICKS; tick += 1) {
      world.enqueueInput(
        player.id,
        input(seq, {
          // Tick 1 starts the dash; a second dash press on tick 2 while the
          // dash is active must be rejected.
          pressedMask:
            tick === 1 || tick === 2 ? INPUT_PRESSED.DASH : 0,
          // Raw move (3, 4) normalizes to (0.6, 0.8); later ticks change
          // movement intent and aim and must not bend or add to the dash.
          moveX: tick === 1 ? 3 : tick % 2 === 0 ? -1 : 0,
          moveY: tick === 1 ? 4 : tick % 2 === 0 ? -2 : 1,
          aimX: 1000,
          aimY: 900,
        }),
      );
      seq += 1;
      world.step(SIM_DT_SEC);

      const traveled = Math.min(
        BASE_STATS.dashDistance,
        DASH_STEP * tick,
      );
      expect(
        Math.hypot(player.x - startX, player.y - startY),
      ).toBeCloseTo(traveled, 3);
      expect(player.x - startX).toBeCloseTo(direction.x * traveled, 3);
      expect(player.y - startY).toBeCloseTo(direction.y * traveled, 3);
      expect(player.stamina).toBeCloseTo(staminaAfterStart, 6);

      if (tick === 1) {
        dashReadyAt = world.now + BASE_STATS.dashCooldownSec;
        expect(player.dashReadyAt).toBeCloseTo(dashReadyAt, 6);
        expect(player.protectedUntil).toBeCloseTo(world.now, 6);
        protectedUntil = player.protectedUntil;
      } else {
        expect(player.dashReadyAt).toBeCloseTo(dashReadyAt, 6);
        expect(player.protectedUntil).toBe(protectedUntil);
      }
    }
    expect(player.dashReadyAt).toBeCloseTo(
      SIM_DT_SEC + BASE_STATS.dashCooldownSec,
      6,
    );
    expect(player.x - startX).toBeCloseTo(
      direction.x * BASE_STATS.dashDistance,
      3,
    );
    expect(player.y - startY).toBeCloseTo(
      direction.y * BASE_STATS.dashDistance,
      3,
    );
    expectClearedDash(player);

    // Walking is suppressed on the final dash tick and only resumes on the
    // next tick.
    const beforeWalkX = player.x;
    world.enqueueInput(player.id, input(seq, { moveX: -1, moveY: 0 }));
    seq += 1;
    world.step(SIM_DT_SEC);
    expect(player.x - beforeWalkX).toBeCloseTo(
      -BASE_STATS.moveSpeed * SIM_DT_SEC,
      3,
    );
    expect(player.y - startY).toBeCloseTo(
      direction.y * BASE_STATS.dashDistance,
      3,
    );

    // A second dash during the cooldown is rejected with no cost or movement.
    const beforeCooldownX = player.x;
    const staminaBeforeCooldownAttempt = player.stamina;
    world.enqueueInput(
      player.id,
      input(seq, { pressedMask: INPUT_PRESSED.DASH, aimX: 0, aimY: 1000 }),
    );
    world.step(SIM_DT_SEC);
    expect(player.x).toBeCloseTo(beforeCooldownX, 6);
    expect(player.y).toBeCloseTo(
      startY + direction.y * BASE_STATS.dashDistance,
      3,
    );
    expect(player.stamina).toBeCloseTo(staminaBeforeCooldownAttempt, 6);
  });

  it('clears the active dash early when solid geometry blocks the sweep', () => {
    const wall = createCollider(
      'blocking-wall',
      'pillar',
      makeObbVertices(vec(120, 0), 12, 100, 0),
    );
    const map: MapData = {
      ...STARTER_MAP,
      colliders: [wall],
      camps: [],
      sanctums: [],
    };
    const world = new World({ seed: 3, mapData: map });
    const player = world.addPlayer('blocked', { x: 0, y: 0 });
    const stopX = 120 - 12 - BASE_STATS.radius;

    world.enqueueInput(
      player.id,
      input(0, { pressedMask: INPUT_PRESSED.DASH, moveX: 1, moveY: 0 }),
    );
    world.step(SIM_DT_SEC);
    expect(player.x).toBeCloseTo(DASH_STEP, 3);
    expect(player.dashRemaining).toBeCloseTo(
      BASE_STATS.dashDistance - DASH_STEP,
      3,
    );
    expect(player.dashDirX).toBeCloseTo(1, 6);
    expect(player.dashDirY).toBeCloseTo(0, 6);

    // The remaining sweep would cross the wall on the second tick: movement
    // is clamped to the near edge and the dash is cleared immediately.
    world.enqueueInput(player.id, input(1, { moveX: 1, moveY: 0 }));
    world.step(SIM_DT_SEC);
    expect(player.x).toBeCloseTo(stopX, 3);
    expectClearedDash(player);
    expect(
      circleIntersectsConvex(
        { x: player.x, y: player.y },
        player.stats.radius,
        wall.vertices,
      ),
    ).toBe(false);

    const blockedX = player.x;
    world.enqueueInput(player.id, input(2, { moveX: 1, moveY: 0 }));
    world.step(SIM_DT_SEC);
    expect(player.x).toBeCloseTo(blockedX, 6);

    // Walking away is possible again after the dash was cleared.
    world.enqueueInput(player.id, input(3, { moveX: -1, moveY: 0 }));
    world.step(SIM_DT_SEC);
    expect(player.x).toBeCloseTo(
      blockedX - BASE_STATS.moveSpeed * SIM_DT_SEC,
      3,
    );
  });

  it('clears an active dash on death, disconnect, removal, and Recall reactivation', () => {
    // Death and respawn.
    const deathWorld = new World({ seed: 5, mapData: OPEN_MAP });
    const victim = deathWorld.addPlayer('victim', { x: 0, y: -800 });
    deathWorld.enqueueInput(
      victim.id,
      input(0, { pressedMask: INPUT_PRESSED.DASH, aimX: 0, aimY: -2000 }),
    );
    deathWorld.step(SIM_DT_SEC);
    expect(victim.dashRemaining).toBeGreaterThan(0);
    expect(deathWorld.applyDamage(victim.id, 1000)).toBeGreaterThan(0);
    expect(victim.alive).toBe(false);
    expectClearedDash(victim);
    stepMany(
      deathWorld,
      Math.ceil((BASE_STATS.respawnStartSec + 0.1) / SIM_DT_SEC),
    );
    expect(deathWorld.revivePlayer(victim.id)).toBe(true);
    expect(victim.alive).toBe(true);
    expectClearedDash(victim);

    // Disconnect.
    const disconnectWorld = new World({ seed: 6, mapData: OPEN_MAP });
    const leaver = disconnectWorld.addPlayer('leaver', { x: 0, y: -800 });
    disconnectWorld.enqueueInput(
      leaver.id,
      input(0, { pressedMask: INPUT_PRESSED.DASH, aimX: 0, aimY: -2000 }),
    );
    disconnectWorld.step(SIM_DT_SEC);
    expect(leaver.dashRemaining).toBeGreaterThan(0);
    disconnectWorld.disconnectPlayer(leaver.id);
    expect(leaver.connected).toBe(false);
    expectClearedDash(leaver);

    // Removal.
    const removeWorld = new World({ seed: 7, mapData: OPEN_MAP });
    const removed = removeWorld.addPlayer('removed', { x: 0, y: -800 });
    removeWorld.enqueueInput(
      removed.id,
      input(0, { pressedMask: INPUT_PRESSED.DASH, aimX: 0, aimY: -2000 }),
    );
    removeWorld.step(SIM_DT_SEC);
    expect(removed.dashRemaining).toBeGreaterThan(0);
    removeWorld.removePlayer(removed.id);
    expect(removeWorld.players.has(removed.id)).toBe(false);
    expectClearedDash(removed);

    // Recall reactivation during the same tick as the dash start.
    const recallWorld = new World({ seed: 8, mapData: OPEN_MAP });
    const recaller = recallWorld.addPlayer('recaller', { x: 0, y: 0 });
    recallWorld.setRmbSpell(recaller.id, 'recall-sigil');
    recallWorld.enqueueInput(
      recaller.id,
      input(0, {
        pressedMask: INPUT_PRESSED.RMB,
        aimX: 300,
        aimY: 0,
      }),
    );
    recallWorld.step(SIM_DT_SEC);
    expect(recaller.recallAnchor).not.toBeNull();

    recaller.x = 300;
    recaller.y = 100;
    recallWorld.enqueueInput(
      recaller.id,
      input(1, {
        pressedMask: INPUT_PRESSED.DASH | INPUT_PRESSED.RMB,
        moveX: 0,
        moveY: 1,
        aimX: 1000,
        aimY: 100,
      }),
    );
    recallWorld.step(SIM_DT_SEC);
    expect(recaller.recallAnchor).toBeNull();
    expect(recaller.x).toBeCloseTo(0, 6);
    expect(recaller.y).toBeCloseTo(0, 6);
    // The dash did start before Recall cleared it.
    expect(recaller.stamina).toBeCloseTo(
      BASE_STATS.maxStamina - BASE_STATS.dashStaminaCost,
      6,
    );
    expect(recaller.dashReadyAt).toBeGreaterThan(
      recallWorld.now + BASE_STATS.dashCooldownSec - SIM_DT_SEC,
    );
    expectClearedDash(recaller);
  });

  it('scales Long Dash speed over four ticks and Efficient Dash cost/cooldown', () => {
    const world = new World({ seed: 4, mapData: OPEN_MAP });
    const runner = world.addPlayer('runner', { x: 0, y: -800 });
    expect(world.grantRune(runner.id, 'long-dash')).toBe(true);
    expect(world.grantRune(runner.id, 'efficient-dash')).toBe(true);

    const longDistance =
      BASE_STATS.dashDistance * RUNE_TUNING.longDash.dashDistanceMultiplier;
    const longStep =
      (longDistance / BASE_STATS.dashDurationSec) * SIM_DT_SEC;
    const expectedCost =
      BASE_STATS.dashStaminaCost *
      RUNE_TUNING.efficientDash.dashStaminaCostMultiplier;
    const expectedCooldown =
      BASE_STATS.dashCooldownSec *
      RUNE_TUNING.efficientDash.dashCooldownMultiplier;
    const startY = runner.y;
    let previousY = runner.y;
    let dashReadyAt = 0;

    for (let tick = 1; tick <= DASH_TICKS; tick += 1) {
      const expectedStep =
        tick < DASH_TICKS ? longStep : longDistance - longStep * (DASH_TICKS - 1);
      world.enqueueInput(
        runner.id,
        input(tick === 1 ? 0 : tick, {
          pressedMask: tick === 1 ? INPUT_PRESSED.DASH : 0,
          aimX: 0,
          aimY: -2000,
        }),
      );
      world.step(SIM_DT_SEC);
      const moved = previousY - runner.y;
      expect(moved).toBeCloseTo(expectedStep, 3);
      expect(moved).toBeLessThanOrEqual(longStep + 1e-4);
      expect(runner.stamina).toBeCloseTo(
        BASE_STATS.maxStamina - expectedCost,
        6,
      );
      if (tick === 1) {
        dashReadyAt = world.now + expectedCooldown;
        expect(runner.dashReadyAt).toBeCloseTo(dashReadyAt, 6);
      } else {
        expect(runner.dashReadyAt).toBeCloseTo(dashReadyAt, 6);
      }
      previousY = runner.y;
    }
    expect(startY - runner.y).toBeCloseTo(longDistance, 3);
    expect(longStep).toBeGreaterThan(DASH_STEP);
    expectClearedDash(runner);

    // Duration is unchanged: no movement on the next tick even with DASH
    // input still under cooldown.
    const restedY = runner.y;
    world.enqueueInput(
      runner.id,
      input(99, { pressedMask: INPUT_PRESSED.DASH, aimX: 0, aimY: -2000 }),
    );
    world.step(SIM_DT_SEC);
    expect(runner.y).toBeCloseTo(restedY, 6);
  });

  it('Phase Stride passes through a Runic Wall without trapping the player', () => {
    const world = new World({ seed: 12, mapData: OPEN_MAP });
    const strider = world.addPlayer('strider', { x: 0, y: 0 });
    world.grantRune(strider.id, 'phase-stride');
    world.setRmbSpell(strider.id, 'runic-wall');
    world.enqueueInput(
      strider.id,
      input(0, { pressedMask: INPUT_PRESSED.RMB, aimX: 200, aimY: 0 }),
    );
    world.step(SIM_DT_SEC);
    const wall = [...world.runicWalls.values()][0];
    expect(wall).toBeDefined();
    expect(wall?.center.x).toBeCloseTo(200, 6);

    world.enqueueInput(
      strider.id,
      input(1, { pressedMask: INPUT_PRESSED.DASH, aimX: 1000, aimY: 0 }),
    );
    stepMany(world, DASH_TICKS);
    expect(strider.x).toBeGreaterThanOrEqual(
      200 + 12 + BASE_STATS.radius - 0.01,
    );
    expect(strider.dashRemaining).toBeCloseTo(0, 6);
    expect(
      isOpenFloor(
        world.mapData,
        { x: strider.x, y: strider.y },
        strider.stats.radius,
        world.dynamicColliders(),
      ),
    ).toBe(true);
    if (wall !== undefined) {
      expect(
        circleIntersectsConvex(
          { x: strider.x, y: strider.y },
          strider.stats.radius,
          wall.collider.vertices,
        ),
      ).toBe(false);
    }
  });

  it('client predictor stays synced per tick and replays pending inputs from 20 Hz mid-dash patches', () => {
    const world = new World({ seed: 7, mapData: OPEN_MAP });
    const player = world.addPlayer('local', { x: 0, y: -500 });
    const predictor = new LocalPredictor(
      serverSnapshot(player),
      0,
      OPEN_MAP,
    );
    const history: Array<{ time: number; snapshot: ReturnType<typeof serverSnapshot> }> = [
      { time: 0, snapshot: serverSnapshot(player) },
    ];
    const assertSynced = (tick: number): void => {
      expect(predictor.state.x, `tick ${tick} x`).toBeCloseTo(player.x, 6);
      expect(predictor.state.y, `tick ${tick} y`).toBeCloseTo(player.y, 6);
      expect(predictor.state.stamina, `tick ${tick} stamina`).toBeCloseTo(
        player.stamina,
        5,
      );
      expect(
        predictor.state.dashRemaining,
        `tick ${tick} dashRemaining`,
      ).toBeCloseTo(player.dashRemaining, 6);
      expect(
        predictor.state.dashDirX,
        `tick ${tick} dashDirX`,
      ).toBeCloseTo(player.dashDirX, 6);
      expect(
        predictor.state.dashDirY,
        `tick ${tick} dashDirY`,
      ).toBeCloseTo(player.dashDirY, 6);
    };

    const dashStartTick = 2;
    for (let tick = 0; tick < 12; tick += 1) {
      const frame = input(tick, {
        pressedMask: tick === dashStartTick ? INPUT_PRESSED.DASH : 0,
        moveX: tick === dashStartTick ? 1 : tick % 2 === 0 ? 1 : -1,
        moveY: tick === dashStartTick ? -1 : 0,
        aimX: 0,
        aimY: -2000,
      });
      predictor.addInput(frame);
      world.enqueueInput(player.id, frame);
      world.step(SIM_DT_SEC);
      const serverTick = tick + 1;
      history.push({ time: world.now, snapshot: serverSnapshot(player) });

      // 20 Hz patches over 30 Hz simulation: patches after server ticks
      // n=2,3,5,6,8,9,11,12. n=5 uses a one-tick-old mid-dash snapshot so a
      // pending dash frame is replayed from authoritative dash state.
      if (serverTick % 3 !== 1) {
        const delayed = serverTick === 5 || serverTick === 8;
        const entry =
          delayed && serverTick > 0
            ? history[serverTick - 1]
            : history[serverTick];
        if (entry !== undefined) {
          predictor.reconcile(entry.snapshot, entry.time);
        }
        if (serverTick === 3) {
          // Mid-dash snapshot after the first swept tick.
          expect(predictor.state.dashRemaining).toBeGreaterThan(0);
          expect(predictor.state.dashRemaining).toBeCloseTo(
            BASE_STATS.dashDistance - DASH_STEP,
            3,
          );
          expect(predictor.state.dashDirX).toBeCloseTo(Math.SQRT1_2, 6);
          expect(predictor.state.dashDirY).toBeCloseTo(-Math.SQRT1_2, 6);
        }
        if (serverTick === 5) {
          // Delayed mid-dash snapshot after tick 2, before replaying frame 4.
          expect(entry).toBeDefined();
          expect(entry?.snapshot.dashRemaining).toBeCloseTo(
            BASE_STATS.dashDistance - 2 * DASH_STEP,
            3,
          );
        }
      }
      assertSynced(serverTick);
    }

    predictor.reconcile(serverSnapshot(player), world.now);
    expect(predictor.pendingCount).toBe(0);
    assertSynced(99);
    expect(player.stamina).toBeCloseTo(
      BASE_STATS.maxStamina - BASE_STATS.dashStaminaCost,
      5,
    );
  });

  it('PlayerSchema projects dashRemaining and dash direction', () => {
    const schema = new PlayerSchema();
    schema.dashRemaining = 123.5;
    schema.dashDirX = 0.6;
    schema.dashDirY = -0.8;
    expect(schema.dashRemaining).toBeCloseTo(123.5, 9);
    expect(schema.dashDirX).toBeCloseTo(0.6, 9);
    expect(schema.dashDirY).toBeCloseTo(-0.8, 9);

    interface RoomInternals {
      state: ArenaState;
      world: World | null;
      syncState(): void;
    }

    const room = new ArenaRoom();
    const internals = room as unknown as RoomInternals;
    internals.state = new ArenaState();
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    internals.world = world;
    const player = world.addPlayer('p', { x: 0, y: -800 });

    internals.syncState();
    let projected = internals.state.players.get(String(player.id));
    expect(projected?.dashRemaining).toBeCloseTo(0, 6);
    expect(projected?.dashDirX).toBeCloseTo(0, 6);
    expect(projected?.dashDirY).toBeCloseTo(0, 6);

    world.enqueueInput(
      player.id,
      input(0, { pressedMask: INPUT_PRESSED.DASH, moveX: 1, moveY: -1 }),
    );
    world.step(SIM_DT_SEC);
    internals.syncState();
    projected = internals.state.players.get(String(player.id));
    expect(projected?.dashRemaining).toBeGreaterThan(0);
    expect(projected?.dashRemaining).toBeCloseTo(player.dashRemaining, 6);
    expect(projected?.dashDirX).toBeCloseTo(player.dashDirX, 6);
    expect(projected?.dashDirY).toBeCloseTo(player.dashDirY, 6);
    expect(projected?.dashDirX).toBeCloseTo(Math.SQRT1_2, 6);
    expect(projected?.dashDirY).toBeCloseTo(-Math.SQRT1_2, 6);

    stepMany(world, DASH_TICKS - 1);
    internals.syncState();
    projected = internals.state.players.get(String(player.id));
    expect(projected?.dashRemaining).toBeCloseTo(0, 6);
    expect(projected?.dashDirX).toBeCloseTo(0, 6);
    expect(projected?.dashDirY).toBeCloseTo(0, 6);
  });
});
