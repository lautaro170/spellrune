import { Client } from '@colyseus/sdk';
import {
  CLIENT_MESSAGES,
  INPUT_HELD,
  INPUT_PRESSED,
  SERVER_MESSAGES,
  SIM_DT_SEC,
  TEST_ROOM_CONFIG,
  TEST_ROOM_NAME,
} from '@spellrune/shared';

const endpoint = process.env.SERVER_URL ?? 'ws://127.0.0.1:2567';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function waitFor(predicate, timeoutMs = 5000, label = 'condition') {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return;
    await sleep(20);
  }
  throw new Error(`Timed out waiting for ${label}`);
}

function findLocalPlayer(state, sessionId) {
  if (state === undefined || state.players === undefined) return null;
  let found = null;
  state.players.forEach((player) => {
    if (player.sessionId === sessionId) found = player;
  });
  return found;
}

function findDummyPlayer(state) {
  if (state === undefined || state.players === undefined) return null;
  let found = null;
  state.players.forEach((player) => {
    if (
      player.sessionId === TEST_ROOM_CONFIG.dummySessionId ||
      player.username === TEST_ROOM_CONFIG.dummyName
    ) {
      found = player;
    }
  });
  return found;
}

function welcomePromise(room) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error('client did not receive welcome')),
      5000,
    );
    room.onMessage(SERVER_MESSAGES.WELCOME, (message) => {
      clearTimeout(timer);
      resolve(message);
    });
  });
}

function snapshotRunes(player) {
  return {
    rune0: player.rune0,
    rune1: player.rune1,
    rune2: player.rune2,
    rune3: player.rune3,
    visionMultiplier: player.visionMultiplier,
    maxHp: player.maxHp,
    hp: player.hp,
  };
}

function sameRuneSnapshot(a, b) {
  return (
    a.rune0 === b.rune0 &&
    a.rune1 === b.rune1 &&
    a.rune2 === b.rune2 &&
    a.rune3 === b.rune3 &&
    a.visionMultiplier === b.visionMultiplier &&
    a.maxHp === b.maxHp &&
    a.hp === b.hp
  );
}

function debugPlayer(room) {
  const player = findLocalPlayer(room.state, room.sessionId);
  const dummy = findDummyPlayer(room.state);
  return {
    phase: room.state?.phase,
    simulationTime: room.state?.simulationTime,
    local:
      player === null
        ? null
        : {
            sessionId: player.sessionId,
            x: player.x,
            y: player.y,
            hp: player.hp,
            maxHp: player.maxHp,
            alive: player.alive,
            spawned: player.spawned,
            lmbSpellId: player.lmbSpellId,
            rmbSpellId: player.rmbSpellId,
            lmbCooldownSec: player.lmbCooldownSec,
            lmbReadyAt: player.lmbReadyAt,
            visionMultiplier: player.visionMultiplier,
            runes: [player.rune0, player.rune1, player.rune2, player.rune3],
            lastProcessedSeq: player.lastProcessedSeq,
          },
    dummy:
      dummy === null
        ? null
        : {
            sessionId: dummy.sessionId,
            username: dummy.username,
            x: dummy.x,
            y: dummy.y,
            hp: dummy.hp,
            maxHp: dummy.maxHp,
            alive: dummy.alive,
            spawned: dummy.spawned,
          },
  };
}

const client = new Client(endpoint);
const room = await client.joinOrCreate(TEST_ROOM_NAME, { test: true });
const welcome = welcomePromise(room);

const evidence = {};
let seq = 0;

function sendInput({ aimX, aimY, pressedMask, heldMask }) {
  room.send(CLIENT_MESSAGES.INPUT, {
    seq,
    heldMask,
    pressedMask,
    moveX: 0,
    moveY: 0,
    aimX,
    aimY,
    swapSlot: null,
  });
  seq += 1;
}

try {
  const welcomeMsg = await welcome;
  assert(
    welcomeMsg.seated === true && welcomeMsg.sessionId === room.sessionId,
    `welcome invalid: ${JSON.stringify(welcomeMsg)}`,
  );
  evidence.welcome = welcomeMsg;

  await waitFor(
    () => room.state !== undefined && room.state.phase === 'playing',
    10_000,
    'test room playing phase',
  );
  await waitFor(
    () => findLocalPlayer(room.state, room.sessionId) !== null,
    5000,
    'local player schema',
  );
  const local = () => findLocalPlayer(room.state, room.sessionId);
  await waitFor(
    () => local().spawned === true && local().alive === true,
    5000,
    'local player spawned/alive',
  );
  evidence.localInitial = {
    spawned: local().spawned,
    alive: local().alive,
    x: local().x,
    y: local().y,
  };

  // Dummy player must be visible, stationary, alive, and at its spawn point.
  await waitFor(
    () => findDummyPlayer(room.state) !== null,
    5000,
    'dummy player visible',
  );
  const dummy = () => findDummyPlayer(room.state);
  assert(
    dummy().username === TEST_ROOM_CONFIG.dummyName,
    `dummy username mismatch: ${JSON.stringify(dummy().username)}`,
  );
  assert(
    dummy().username === 'Dummy',
    `dummy username not Dummy: ${JSON.stringify(dummy().username)}`,
  );
  assert(
    dummy().maxHp === TEST_ROOM_CONFIG.dummyMaxHp,
    `dummy maxHp mismatch: ${dummy().maxHp} vs ${TEST_ROOM_CONFIG.dummyMaxHp}`,
  );
  assert(
    dummy().hp === TEST_ROOM_CONFIG.dummyMaxHp,
    `dummy hp mismatch: ${dummy().hp} vs ${TEST_ROOM_CONFIG.dummyMaxHp}`,
  );
  assert(dummy().alive === true, 'dummy is not alive');
  const dummyStart = { x: dummy().x, y: dummy().y };
  const dummySpawnDist = Math.hypot(
    dummyStart.x - TEST_ROOM_CONFIG.dummySpawn.x,
    dummyStart.y - TEST_ROOM_CONFIG.dummySpawn.y,
  );
  assert(
    dummySpawnDist <= 0.5,
    `dummy not at spawn: (${dummyStart.x}, ${dummyStart.y}) dist=${dummySpawnDist}`,
  );
  await sleep(200);
  const dummyAfterWait = { x: dummy().x, y: dummy().y };
  assert(
    Math.hypot(
      dummyAfterWait.x - dummyStart.x,
      dummyAfterWait.y - dummyStart.y,
    ) === 0,
    `dummy moved while stationary: ${JSON.stringify(dummyStart)} -> ${JSON.stringify(dummyAfterWait)}`,
  );
  evidence.dummy = {
    sessionId: dummy().sessionId,
    username: dummy().username,
    x: dummyStart.x,
    y: dummyStart.y,
    hp: dummy().hp,
    maxHp: dummy().maxHp,
    alive: dummy().alive,
    distanceToSpawn: Number(dummySpawnDist.toFixed(3)),
    stationary: true,
  };

  // --- Step 3: loadout switch + cooldown reset + cinder-bomb hit ---
  // Cast arcane-bolt away from the dummy so LMB is on cooldown before switch.
  const localNow = () => local();
  const boltAimX = localNow().x - 500;
  const boltAimY = localNow().y;
  sendInput({
    aimX: boltAimX,
    aimY: boltAimY,
    pressedMask: INPUT_PRESSED.LMB,
    heldMask: INPUT_HELD.LMB,
  });
  await sleep(SIM_DT_SEC * 1000);
  sendInput({
    aimX: boltAimX,
    aimY: boltAimY,
    pressedMask: 0,
    heldMask: 0,
  });
  await waitFor(
    () => {
      const player = local();
      return (
        player.lmbCooldownSec > 0 &&
        player.lmbReadyAt > room.state.simulationTime
      );
    },
    3000,
    'arcane-bolt cooldown projection',
  );
  const beforeSwitch = {
    lmbSpellId: local().lmbSpellId,
    lmbCooldownSec: local().lmbCooldownSec,
    lmbReadyAt: local().lmbReadyAt,
    simulationTime: room.state.simulationTime,
  };
  evidence.beforeLoadoutSwitch = beforeSwitch;
  assert(
    beforeSwitch.lmbSpellId === 'arcane-bolt',
    `expected default arcane-bolt before switch, got ${beforeSwitch.lmbSpellId}`,
  );
  assert(
    beforeSwitch.lmbCooldownSec > 0 &&
      beforeSwitch.lmbReadyAt > beforeSwitch.simulationTime,
    `arcane-bolt did not put LMB on cooldown: ${JSON.stringify(beforeSwitch)}`,
  );
  const dummyHpBeforeCinder = dummy().hp;
  assert(
    dummyHpBeforeCinder === TEST_ROOM_CONFIG.dummyMaxHp,
    `arcane-bolt unexpectedly hit dummy: hp=${dummyHpBeforeCinder}`,
  );

  room.send(CLIENT_MESSAGES.LOADOUT, {
    lmbSpellId: 'cinder-bomb',
    rmbSpellId: 'counter',
  });
  await waitFor(
    () =>
      local().lmbSpellId === 'cinder-bomb' &&
      local().rmbSpellId === 'counter',
    5000,
    'loadout schema update',
  );
  await waitFor(
    () =>
      local().lmbCooldownSec === 0 &&
      local().lmbReadyAt <= room.state.simulationTime,
    3000,
    'LMB cooldown reset on spell change',
  );
  evidence.loadout = {
    lmbSpellId: local().lmbSpellId,
    rmbSpellId: local().rmbSpellId,
    lmbCooldownSec: local().lmbCooldownSec,
    lmbReadyAt: local().lmbReadyAt,
    simulationTime: room.state.simulationTime,
    cooldownReset: true,
  };

  // Cast cinder-bomb at the dummy and wait for damage + projectile evidence.
  const aim = { x: dummy().x, y: dummy().y };
  let sawCinderProjectile = false;
  sendInput({
    aimX: aim.x,
    aimY: aim.y,
    pressedMask: INPUT_PRESSED.LMB,
    heldMask: INPUT_HELD.LMB,
  });
  await sleep(SIM_DT_SEC * 1000);
  sendInput({
    aimX: aim.x,
    aimY: aim.y,
    pressedMask: 0,
    heldMask: 0,
  });
  const pollProjectiles = () => {
    if (room.state?.projectiles === undefined) return;
    room.state.projectiles.forEach((projectile) => {
      if (projectile.spellId === 'cinder-bomb') sawCinderProjectile = true;
    });
  };
  const hpBeforeHit = dummy().hp;
  await waitFor(
    () => {
      pollProjectiles();
      return dummy().hp < TEST_ROOM_CONFIG.dummyMaxHp;
    },
    8000,
    'dummy damaged by cinder-bomb',
  );
  pollProjectiles();
  const dummyHpAfterHit = dummy().hp;
  assert(
    dummyHpAfterHit < TEST_ROOM_CONFIG.dummyMaxHp,
    `dummy hp did not drop: ${dummyHpAfterHit}`,
  );
  assert(
    sawCinderProjectile,
    'never observed a cinder-bomb projectile in schema',
  );
  evidence.cinderHit = {
    aim,
    hpBefore: hpBeforeHit,
    hpAfter: dummyHpAfterHit,
    damage: hpBeforeHit - dummyHpAfterHit,
    sawCinderProjectile,
    lastProcessedSeq: local().lastProcessedSeq,
    expectedSeqLast: seq - 1,
  };

  // --- Step 4: TEST_RUNES apply, validation, and clear ---
  const expectedVision = 1.25;
  room.send(CLIENT_MESSAGES.TEST_RUNES, {
    runes: ['hawk-eye', 'glass-archmage', null, null],
  });
  await waitFor(
    () =>
      local().rune0 === 'hawk-eye' &&
      local().rune1 === 'glass-archmage' &&
      local().rune2 === '' &&
      local().rune3 === '' &&
      Math.abs(local().visionMultiplier - expectedVision) < 1e-6 &&
      Math.abs(local().maxHp - 50) < 0.01,
    5000,
    'test runes applied',
  );
  const applied = snapshotRunes(local());
  assert(
    applied.rune0 === 'hawk-eye' &&
      applied.rune1 === 'glass-archmage' &&
      applied.rune2 === '' &&
      applied.rune3 === '',
    `rune schema mismatch: ${JSON.stringify(applied)}`,
  );
  assert(
    Math.abs(applied.visionMultiplier - expectedVision) < 1e-6,
    `visionMultiplier mismatch: ${applied.visionMultiplier} vs ${expectedVision}`,
  );
  assert(
    Math.abs(applied.maxHp - 50) < 0.01,
    `maxHp mismatch after Glass Archmage: ${applied.maxHp} vs 50`,
  );
  evidence.runesApplied = applied;

  const invalidPayloads = [
    {
      label: 'duplicate',
      payload: { runes: ['hawk-eye', 'hawk-eye', null, null] },
    },
    {
      label: 'unknown-rune',
      payload: { runes: ['unknown', null, null, null] },
    },
    {
      label: 'wrong-length',
      payload: { runes: ['hawk-eye', null, null] },
    },
  ];
  for (const { label, payload } of invalidPayloads) {
    const before = snapshotRunes(local());
    room.send(CLIENT_MESSAGES.TEST_RUNES, payload);
    await sleep(160);
    const after = snapshotRunes(local());
    assert(
      sameRuneSnapshot(before, after),
      `invalid test-runes payload (${label}) mutated schema: ${JSON.stringify(before)} -> ${JSON.stringify(after)}`,
    );
  }
  evidence.invalidRunesRejected = invalidPayloads.map(({ label }) => label);

  room.send(CLIENT_MESSAGES.TEST_RUNES, {
    runes: [null, null, null, null],
  });
  await waitFor(
    () =>
      local().rune0 === '' &&
      local().rune1 === '' &&
      local().rune2 === '' &&
      local().rune3 === '' &&
      Math.abs(local().maxHp - 100) < 0.01 &&
      Math.abs(local().visionMultiplier - 1) < 1e-6,
    5000,
    'test runes cleared',
  );
  const cleared = snapshotRunes(local());
  assert(
    cleared.rune0 === '' &&
      cleared.rune1 === '' &&
      cleared.rune2 === '' &&
      cleared.rune3 === '',
    `runes not cleared: ${JSON.stringify(cleared)}`,
  );
  assert(
    Math.abs(cleared.maxHp - 100) < 0.01,
    `maxHp not restored to 100: ${cleared.maxHp}`,
  );
  assert(
    Math.abs(cleared.visionMultiplier - 1) < 1e-6,
    `visionMultiplier not restored to 1: ${cleared.visionMultiplier}`,
  );
  evidence.runesCleared = cleared;

  console.log(
    JSON.stringify({ ok: true, roomId: room.roomId, ...evidence }, null, 2),
  );
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  console.error(JSON.stringify({ seq, debug: debugPlayer(room) }, null, 2));
  process.exitCode = 1;
} finally {
  await room.leave().catch(() => undefined);
}
