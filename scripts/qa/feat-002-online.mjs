import { Client } from '@colyseus/sdk';
import {
  CLIENT_MESSAGES,
  INPUT_HELD,
  INPUT_PRESSED,
  LMB_SPELLS,
  RMB_SPELLS,
  ROOM_NAME,
  SERVER_MESSAGES,
  SIM_DT_SEC,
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
    await sleep(25);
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

function playerEntries(state) {
  const entries = [];
  if (state !== undefined && state.players !== undefined) {
    state.players.forEach((player, key) => {
      entries.push({ key, sessionId: player.sessionId });
    });
  }
  return entries;
}

function welcomePromise(room, label) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`${label} did not receive welcome`)),
      5000,
    );
    room.onMessage(SERVER_MESSAGES.WELCOME, (message) => {
      clearTimeout(timer);
      resolve(message);
    });
  });
}

const COOLDOWN_FIELDS = [
  'lmbReadyAt',
  'rmbReadyAt',
  'lmbCooldownSec',
  'rmbCooldownSec',
];

function assertCooldownSchema(player, label) {
  for (const field of COOLDOWN_FIELDS) {
    const value = player[field];
    assert(
      typeof value === 'number' && Number.isFinite(value),
      `${label} missing/invalid schema field ${field}: ${JSON.stringify(value)}`,
    );
  }
}

function jsonOf(state) {
  return JSON.stringify(state.toJSON?.() ?? {});
}

const lmbSpellId = 'arcane-bolt';
const rmbSpellId = 'counter';
const expectedLmbCooldown = LMB_SPELLS[lmbSpellId].cooldownSec;
const expectedRmbCooldown = RMB_SPELLS[rmbSpellId].cooldownSec;

const clientA = new Client(endpoint);
const clientB = new Client(endpoint);
// Arena rooms are private: A creates the room, B joins with its room code.
const roomA = await clientA.create(ROOM_NAME, { mode: 'ffa', username: 'A' });
const welcomeA = welcomePromise(roomA, 'client A');
const roomB = await clientB.joinById(roomA.roomId, { username: 'B' });
const welcomeB = welcomePromise(roomB, 'client B');

const evidence = {};
let seq = 0;

function debugLocal(room, label) {
  const player = findLocalPlayer(room.state, room.sessionId);
  if (player === null) return { label, player: null };
  return {
    label,
    phase: room.state?.phase,
    simulationTime: room.state?.simulationTime,
    x: player.x,
    y: player.y,
    alive: player.alive,
    spawned: player.spawned,
    overloaded: player.overloaded,
    stamina: player.stamina,
    lmbSpellId: player.lmbSpellId,
    rmbSpellId: player.rmbSpellId,
    lmbCooldownSec: player.lmbCooldownSec,
    lmbReadyAt: player.lmbReadyAt,
    rmbCooldownSec: player.rmbCooldownSec,
    rmbReadyAt: player.rmbReadyAt,
    lastProcessedSeq: player.lastProcessedSeq,
  };
}

try {
  const [welcomeMsgA, welcomeMsgB] = await Promise.all([welcomeA, welcomeB]);
  assert(
    welcomeMsgA.seated === true && welcomeMsgA.sessionId === roomA.sessionId,
    `welcome A invalid: ${JSON.stringify(welcomeMsgA)}`,
  );
  assert(
    welcomeMsgB.seated === true && welcomeMsgB.sessionId === roomB.sessionId,
    `welcome B invalid: ${JSON.stringify(welcomeMsgB)}`,
  );
  evidence.welcomeSeated = [welcomeMsgA.seated, welcomeMsgB.seated];

  // Arena has no auto-countdown: the creator (roomA) is the owner and must start
  // the match once every expected client is seated.
  await waitFor(
    () => roomA.state !== undefined && roomA.state.connectedPlayers >= 2,
    10_000,
    'both seats connected',
  );
  roomA.send(CLIENT_MESSAGES.START_GAME, {});
  await waitFor(
    () => roomA.state !== undefined && roomA.state.phase === 'playing',
    20_000,
    'match start',
  );
  await waitFor(
    () => findLocalPlayer(roomA.state, roomA.sessionId) !== null,
    5000,
    'local player A schema',
  );
  await waitFor(
    () => findLocalPlayer(roomB.state, roomB.sessionId) !== null,
    5000,
    'local player B schema',
  );

  const localA = () => findLocalPlayer(roomA.state, roomA.sessionId);
  const localB = () => findLocalPlayer(roomB.state, roomB.sessionId);

  // Pick A's loadout while unspawned.
  roomA.send(CLIENT_MESSAGES.LOADOUT, {
    lmbSpellId,
    rmbSpellId,
  });
  await waitFor(
    () =>
      localA().lmbSpellId === lmbSpellId &&
      localA().rmbSpellId === rmbSpellId,
    5000,
    'loadout applied to A',
  );
  assertCooldownSchema(localA(), 'A (unspawned)');

  // Spawn both players (far perimeter anchors -> AOI separation).
  roomA.send(CLIENT_MESSAGES.REVIVE, {});
  await waitFor(
    () => localA().spawned === true && localA().alive === true,
    5000,
    'spawn A',
  );
  roomB.send(CLIENT_MESSAGES.REVIVE, {});
  await waitFor(
    () => localB().spawned === true && localB().alive === true,
    5000,
    'spawn B',
  );
  assertCooldownSchema(localA(), 'A (spawned)');
  assertCooldownSchema(localB(), 'B (spawned)');
  assert(
    localA().lmbSpellId === lmbSpellId &&
      localA().rmbSpellId === rmbSpellId,
    `A loadout lost on spawn: ${localA().lmbSpellId}/${localA().rmbSpellId}`,
  );

  // Let snapshots settle so both clients see their own AOI view.
  await sleep(200);
  const distAB = Math.hypot(localA().x - localB().x, localA().y - localB().y);
  const visibleBeforeToA = playerEntries(roomA.state);
  const visibleBeforeToB = playerEntries(roomB.state);
  assert(
    visibleBeforeToA.length === 1 &&
      visibleBeforeToA[0].sessionId === roomA.sessionId,
    `AOI leak before cast: A sees ${JSON.stringify(visibleBeforeToA)} (distAB=${distAB})`,
  );
  assert(
    visibleBeforeToB.length === 1 &&
      visibleBeforeToB[0].sessionId === roomB.sessionId,
    `AOI leak before cast: B sees ${JSON.stringify(visibleBeforeToB)} (distAB=${distAB})`,
  );
  assert(
    !jsonOf(roomB.state).includes(roomA.sessionId),
    'B state JSON leaks A sessionId before cast',
  );
  assert(
    !jsonOf(roomB.state).includes(rmbSpellId),
    `B state JSON leaks A's ${rmbSpellId} loadout before cast`,
  );

  const lmbAim = { x: localA().x + 1000, y: localA().y };
  const burstFrames = 3;
  for (let tick = 0; tick < burstFrames; tick += 1) {
    roomA.send(CLIENT_MESSAGES.INPUT, {
      seq,
      heldMask: INPUT_HELD.LMB,
      pressedMask: tick === 0 ? INPUT_PRESSED.LMB : 0,
      moveX: 0,
      moveY: 0,
      aimX: lmbAim.x,
      aimY: lmbAim.y,
      slotKey: null,
    });
    seq += 1;
    await sleep(SIM_DT_SEC * 1000);
  }

  // LMB cooldown projection immediately after cast.
  await waitFor(
    () => {
      const player = localA();
      return (
        Math.abs(player.lmbCooldownSec - expectedLmbCooldown) < 1e-5 &&
        player.lmbReadyAt > roomA.state.simulationTime
      );
    },
    3000,
    'LMB cooldown projection after cast',
  );
  const lmbCast = {
    cooldownSec: localA().lmbCooldownSec,
    readyAt: localA().lmbReadyAt,
    simulationTime: roomA.state.simulationTime,
    expectedCooldownSec: expectedLmbCooldown,
  };
  assert(
    Math.abs(lmbCast.cooldownSec - expectedLmbCooldown) < 1e-5,
    `lmbCooldownSec mismatch: expected ${expectedLmbCooldown}, got ${lmbCast.cooldownSec}`,
  );
  assert(
    lmbCast.readyAt > lmbCast.simulationTime,
    `lmbReadyAt not in the future right after cast: readyAt=${lmbCast.readyAt} simulationTime=${lmbCast.simulationTime}`,
  );
  await waitFor(
    () => localA().lastProcessedSeq === seq - 1,
    3000,
    'LMB input ack',
  );
  lmbCast.lastProcessedSeq = localA().lastProcessedSeq;
  evidence.lmbAfterCast = lmbCast;

  // Wait for authoritative simulation time to reach the LMB ready time.
  await waitFor(
    () => roomA.state.simulationTime >= lmbCast.readyAt,
    5000,
    'LMB cooldown expiry',
  );
  const lmbReady = {
    readyAt: localA().lmbReadyAt,
    simulationTime: roomA.state.simulationTime,
  };
  assert(
    lmbReady.readyAt <= lmbReady.simulationTime,
    `lmbReadyAt still ahead of simulationTime after waiting: readyAt=${lmbReady.readyAt} simulationTime=${lmbReady.simulationTime}`,
  );
  assert(
    lmbReady.readyAt === lmbCast.readyAt,
    `lmbReadyAt changed without another cast: ${lmbCast.readyAt} -> ${lmbReady.readyAt}`,
  );
  evidence.lmbAfterReady = lmbReady;

  // RMB Counter press (no placement required) -> immediate 8 s cooldown.
  const rmbAim = { x: localA().x + 500, y: localA().y };
  roomA.send(CLIENT_MESSAGES.INPUT, {
    seq,
    heldMask: 0,
    pressedMask: INPUT_PRESSED.RMB,
    moveX: 0,
    moveY: 0,
    aimX: rmbAim.x,
    aimY: rmbAim.y,
    slotKey: null,
  });
  seq += 1;
  await waitFor(
    () => {
      const player = localA();
      return (
        Math.abs(player.rmbCooldownSec - expectedRmbCooldown) < 1e-5 &&
        player.rmbReadyAt > roomA.state.simulationTime
      );
    },
    3000,
    'RMB cooldown projection after cast',
  );
  const rmbCast = {
    cooldownSec: localA().rmbCooldownSec,
    readyAt: localA().rmbReadyAt,
    simulationTime: roomA.state.simulationTime,
    lastProcessedSeq: localA().lastProcessedSeq,
    expectedCooldownSec: expectedRmbCooldown,
    expectedSeq: seq - 1,
  };
  assert(
    Math.abs(rmbCast.cooldownSec - expectedRmbCooldown) < 1e-5,
    `rmbCooldownSec mismatch: expected ${expectedRmbCooldown}, got ${rmbCast.cooldownSec}`,
  );
  assert(
    rmbCast.readyAt > rmbCast.simulationTime,
    `rmbReadyAt not in the future right after cast: readyAt=${rmbCast.readyAt} simulationTime=${rmbCast.simulationTime}`,
  );
  assert(
    rmbCast.lastProcessedSeq === seq - 1,
    `RMB input not processed: lastProcessedSeq=${rmbCast.lastProcessedSeq}, expected ${seq - 1}`,
  );
  const rmbRemaining = rmbCast.readyAt - rmbCast.simulationTime;
  assert(
    rmbRemaining > expectedRmbCooldown - 0.5 &&
      rmbRemaining <= expectedRmbCooldown + 1e-6,
    `rmbReadyAt not in line with ${expectedRmbCooldown}s cooldown: remaining=${rmbRemaining}`,
  );
  evidence.rmbAfterCast = { ...rmbCast, remainingSec: rmbRemaining };
  evidence.serverLmbSpellCooldownSec = LMB_SPELLS[lmbSpellId].cooldownSec;
  evidence.serverRmbSpellCooldownSec = RMB_SPELLS[rmbSpellId].cooldownSec;

  // Schema fields must still be present for both locally synced players.
  assertCooldownSchema(localA(), 'A (after casts)');
  assertCooldownSchema(localB(), 'B (after casts)');
  const localAJsonKeys = Object.keys(roomA.state.toJSON?.()?.players ?? {});
  evidence.localASchemaJsonPlayerKeys = localAJsonKeys;

  // Far client must not observe A or A's cooldown projection updates.
  await sleep(150);
  const visibleAfterToA = playerEntries(roomA.state);
  const visibleAfterToB = playerEntries(roomB.state);
  assert(
    visibleAfterToA.length === 1 &&
      visibleAfterToA[0].sessionId === roomA.sessionId,
    `AOI leak after cast: A sees ${JSON.stringify(visibleAfterToA)}`,
  );
  assert(
    visibleAfterToB.length === 1 &&
      visibleAfterToB[0].sessionId === roomB.sessionId,
    `AOI leak after cast: B sees ${JSON.stringify(visibleAfterToB)}`,
  );
  assert(
    !jsonOf(roomA.state).includes(roomB.sessionId),
    'A state JSON leaks B sessionId after cast',
  );
  assert(
    !jsonOf(roomB.state).includes(roomA.sessionId),
    'B state JSON leaks A sessionId after cast',
  );
  assert(
    !jsonOf(roomB.state).includes(rmbSpellId),
    `B state JSON leaks A's ${rmbSpellId} cooldown/loadout data after cast`,
  );
  evidence.aoi = {
    distanceAB: Number(distAB.toFixed(1)),
    visibleToA: visibleAfterToA.length,
    visibleToB: visibleAfterToB.length,
    bLeaksASession: false,
  };

  console.log(
    JSON.stringify({ ok: true, roomId: roomA.roomId, ...evidence }, null, 2),
  );
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  console.error(
    JSON.stringify(
      {
        seq,
        A: debugLocal(roomA, 'A'),
        B: debugLocal(roomB, 'B'),
      },
      null,
      2,
    ),
  );
  process.exitCode = 1;
} finally {
  await roomA.leave().catch(() => undefined);
  await roomB.leave().catch(() => undefined);
}
