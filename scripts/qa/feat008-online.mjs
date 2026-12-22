import { Client } from '@colyseus/sdk';
import {
  CLIENT_MESSAGES,
  INPUT_HELD,
  INPUT_PRESSED,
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

function mapValues(map) {
  const values = [];
  if (map === undefined) return values;
  map.forEach((value) => values.push(value));
  return values;
}

const client = new Client(endpoint);
const room = await client.joinOrCreate(TEST_ROOM_NAME, { test: true });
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

  // Cast cinder-bomb at the stationary Dummy (220, 0). Direct hit detonates
  // immediately and must sync a blast + lingering field.
  const aim = { x: TEST_ROOM_CONFIG.dummySpawn.x, y: TEST_ROOM_CONFIG.dummySpawn.y };
  sendInput({
    aimX: aim.x,
    aimY: aim.y,
    pressedMask: INPUT_PRESSED.LMB,
    heldMask: INPUT_HELD.LMB,
  });
  await sleep(SIM_DT_SEC * 1000);
  sendInput({ aimX: aim.x, aimY: aim.y, pressedMask: 0, heldMask: 0 });

  const observations = {
    fieldFirstSeenSim: null,
    fieldGoneSim: null,
    blastFirstSeenSim: null,
    blastGoneSim: null,
    fieldSample: null,
    blastSample: null,
    maxFieldTicksDone: 0,
    sawFieldAndBlastTogether: false,
  };

  const pollStart = Date.now();
  while (Date.now() - pollStart < 5000) {
    const simTime = room.state.simulationTime;
    const fields = mapValues(room.state.cinderFields);
    const blasts = mapValues(room.state.cinderBlasts);
    if (fields.length > 0) {
      if (observations.fieldFirstSeenSim === null) {
        observations.fieldFirstSeenSim = simTime;
      }
      observations.fieldGoneSim = null;
      const field = fields[0];
      observations.fieldSample = {
        ownerId: field.ownerId,
        x: field.x,
        y: field.y,
        radius: field.radius,
        ticksDone: field.ticksDone,
        maxTicks: field.maxTicks,
        expiresAt: field.expiresAt,
      };
      observations.maxFieldTicksDone = Math.max(
        observations.maxFieldTicksDone,
        field.ticksDone,
      );
    } else if (
      observations.fieldFirstSeenSim !== null &&
      observations.fieldGoneSim === null
    ) {
      observations.fieldGoneSim = simTime;
    }
    if (blasts.length > 0) {
      if (observations.blastFirstSeenSim === null) {
        observations.blastFirstSeenSim = simTime;
      }
      observations.blastGoneSim = null;
      const blast = blasts[0];
      observations.blastSample = {
        x: blast.x,
        y: blast.y,
        radius: blast.radius,
        startedAt: blast.startedAt,
        expiresAt: blast.expiresAt,
      };
    } else if (
      observations.blastFirstSeenSim !== null &&
      observations.blastGoneSim === null
    ) {
      observations.blastGoneSim = simTime;
    }
    if (fields.length > 0 && blasts.length > 0) {
      observations.sawFieldAndBlastTogether = true;
    }
    if (
      observations.fieldFirstSeenSim !== null &&
      observations.blastFirstSeenSim !== null &&
      observations.fieldGoneSim !== null &&
      observations.blastGoneSim !== null
    ) {
      break;
    }
    await sleep(10);
  }

  assert(
    observations.fieldFirstSeenSim !== null &&
      observations.fieldSample !== null,
    `never observed cinderFields in state: ${JSON.stringify(room.state?.cinderFields)}`,
  );
  assert(
    observations.blastFirstSeenSim !== null &&
      observations.blastSample !== null,
    `never observed cinderBlasts in state: ${JSON.stringify(room.state?.cinderBlasts)}`,
  );
  assert(
    observations.sawFieldAndBlastTogether,
    'cinder field and blast were never observed together',
  );
  assert(
    observations.fieldGoneSim !== null && observations.blastGoneSim !== null,
    `cinder field/blast did not disappear: ${JSON.stringify(observations)}`,
  );
  assert(
    observations.fieldSample.radius === 120 &&
      observations.fieldSample.maxTicks === 2,
    `unexpected field schema: ${JSON.stringify(observations.fieldSample)}`,
  );
  assert(
    observations.blastSample.radius === 120,
    `unexpected blast schema: ${JSON.stringify(observations.blastSample)}`,
  );

  const blastLifetime =
    observations.blastSample.expiresAt - observations.blastSample.startedAt;
  const fieldLifetime =
    observations.fieldSample.expiresAt - observations.blastSample.startedAt;
  assert(
    Math.abs(blastLifetime - 0.4) < 1e-4,
    `blast lifetime not ~0.4 s: ${blastLifetime}`,
  );
  assert(
    Math.abs(fieldLifetime - 1.0) < 1e-4,
    `field lifetime not 1.0 s from detonation: ${fieldLifetime}`,
  );
  const observedBlastSec =
    observations.blastGoneSim - observations.blastFirstSeenSim;
  const observedFieldSec =
    observations.fieldGoneSim - observations.fieldFirstSeenSim;
  assert(
    observedBlastSec >= 0.25 && observedBlastSec <= 0.7,
    `observed blast disappearance window unexpected: ${observedBlastSec}s`,
  );
  assert(
    observedFieldSec >= 0.8 && observedFieldSec <= 1.2,
    `observed field disappearance window unexpected: ${observedFieldSec}s`,
  );

  evidence.cast = { aim, detected: true };
  evidence.blast = {
    ...observations.blastSample,
    lifetimeSec: Number(blastLifetime.toFixed(4)),
    observedVisibleSec: Number(observedBlastSec.toFixed(3)),
  };
  evidence.field = {
    ...observations.fieldSample,
    lifetimeSecFromDetonation: Number(fieldLifetime.toFixed(4)),
    observedVisibleSec: Number(observedFieldSec.toFixed(3)),
    maxTicksDoneObserved: observations.maxFieldTicksDone,
  };
  evidence.cleanup = {
    cinderFieldsAfterExpiry: mapValues(room.state.cinderFields).length,
    cinderBlastsAfterExpiry: mapValues(room.state.cinderBlasts).length,
  };
  assert(
    evidence.cleanup.cinderFieldsAfterExpiry === 0 &&
      evidence.cleanup.cinderBlastsAfterExpiry === 0,
    `state not cleaned up: ${JSON.stringify(evidence.cleanup)}`,
  );

  console.log(
    JSON.stringify({ ok: true, roomId: room.roomId, ...evidence }, null, 2),
  );
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  console.error(JSON.stringify({ seq, roomId: room.roomId }, null, 2));
  process.exitCode = 1;
} finally {
  await room.leave().catch(() => undefined);
}
