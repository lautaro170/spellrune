import { Client } from '@colyseus/sdk';
import {
  BASE_STATS,
  CLIENT_MESSAGES,
  DEFAULT_LOADOUT,
  ROOM_NAME,
  SERVER_MESSAGES,
  STARTER_MAP,
  USERNAME_MAX_LENGTH,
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

const clientA = new Client(endpoint);
const clientB = new Client(endpoint);
// Arena rooms are private: A creates the room, B joins with its room code.
// Empty usernames preserve this script's assertion that players start unnamed.
const roomA = await clientA.create(ROOM_NAME, { mode: 'ffa', username: '' });
// Attach immediately after join resolves (same pattern as packages/client/src/main.ts).
const welcomeA = welcomePromise(roomA, 'client A');
const roomB = await clientB.joinById(roomA.roomId, { username: '' });
const welcomeB = welcomePromise(roomB, 'client B');

const evidence = {};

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

  // Seated players enter playing unspawned.
  for (const [label, getLocal] of [
    ['A', localA],
    ['B', localB],
  ]) {
    const p = getLocal();
    assert(
      p.spawned === false && p.alive === false,
      `${label} should enter playing unspawned: spawned=${p.spawned} alive=${p.alive}`,
    );
  }

  // Unspawned players are visible only to themselves.
  const visibleToA = playerEntries(roomA.state);
  const visibleToB = playerEntries(roomB.state);
  assert(
    visibleToA.length === 1 && visibleToA[0].sessionId === roomA.sessionId,
    `client A sees unexpected players while unspawned: ${JSON.stringify(visibleToA)}`,
  );
  assert(
    visibleToB.length === 1 && visibleToB[0].sessionId === roomB.sessionId,
    `client B sees unexpected players while unspawned: ${JSON.stringify(visibleToB)}`,
  );
  assert(
    !JSON.stringify(roomA.state.toJSON?.() ?? {}).includes(roomB.sessionId),
    'client A state JSON leaks unspawned session B',
  );
  assert(
    !JSON.stringify(roomB.state.toJSON?.() ?? {}).includes(roomA.sessionId),
    'client B state JSON leaks unspawned session A',
  );
  evidence.unspawnedHidden = {
    visibleToA: visibleToA.length,
    visibleToB: visibleToB.length,
    initialA: { spawned: localA().spawned, alive: localA().alive },
    initialB: { spawned: localB().spawned, alive: localB().alive },
  };

  // Invalid loadout: invalid slot falls back to default per slot (RULES §2.1).
  roomA.send(CLIENT_MESSAGES.LOADOUT, {
    lmbSpellId: 'not-a-spell',
    rmbSpellId: 'counter',
  });
  await waitFor(
    () =>
      localA().lmbSpellId === DEFAULT_LOADOUT.lmbSpellId &&
      localA().rmbSpellId === 'counter',
    5000,
    'invalid loadout fallback on A',
  );
  evidence.invalidLoadoutFallback = {
    lmbSpellId: localA().lmbSpellId,
    rmbSpellId: localA().rmbSpellId,
  };

  // Malformed username payloads are ignored without crashing or changing state.
  roomA.send(CLIENT_MESSAGES.USERNAME, { username: 42 });
  roomA.send(CLIENT_MESSAGES.USERNAME, null);
  roomA.send(CLIENT_MESSAGES.USERNAME, { username: null });
  await sleep(250);
  assert(
    localA().username === '',
    `malformed username payload changed username to ${JSON.stringify(localA().username)}`,
  );

  // Oversized username is capped at USERNAME_MAX_LENGTH.
  const longName = 'x'.repeat(USERNAME_MAX_LENGTH + 10);
  roomA.send(CLIENT_MESSAGES.USERNAME, { username: longName });
  await waitFor(
    () => localA().username === 'x'.repeat(USERNAME_MAX_LENGTH),
    5000,
    'username cap on A',
  );

  // Valid loadout + username with surrounding whitespace and a control char.
  roomA.send(CLIENT_MESSAGES.LOADOUT, {
    lmbSpellId: 'flame-wave',
    rmbSpellId: 'counter',
  });
  roomA.send(CLIENT_MESSAGES.USERNAME, {
    username: '  Ada\u0000 Lovelace\t ',
  });
  await waitFor(
    () =>
      localA().lmbSpellId === 'flame-wave' &&
      localA().rmbSpellId === 'counter' &&
      localA().username === 'Ada Lovelace',
    5000,
    'loadout/username sync on A',
  );
  evidence.unspawnedEdits = {
    lmbSpellId: localA().lmbSpellId,
    rmbSpellId: localA().rmbSpellId,
    username: localA().username,
  };

  // Unspawned edits remain hidden from the other client.
  const visibleToBBeforeSpawn = playerEntries(roomB.state);
  assert(
    visibleToBBeforeSpawn.length === 1 &&
      visibleToBBeforeSpawn[0].sessionId === roomB.sessionId,
    `client B sees unspawned A after edits: ${JSON.stringify(visibleToBBeforeSpawn)}`,
  );

  // First spawn for A via revive: no cooldown, safe anchor, 2 s protection.
  roomA.send(CLIENT_MESSAGES.REVIVE, {});
  await waitFor(
    () => localA().spawned === true && localA().alive === true,
    5000,
    'first spawn A',
  );
  const spawnedA = localA();
  assert(
    spawnedA.lmbSpellId === 'flame-wave' &&
      spawnedA.rmbSpellId === 'counter',
    `A loadout not applied on spawn: ${spawnedA.lmbSpellId}/${spawnedA.rmbSpellId}`,
  );
  assert(
    spawnedA.username === 'Ada Lovelace',
    `A username not applied on spawn: ${JSON.stringify(spawnedA.username)}`,
  );
  const simulationTime = roomA.state.simulationTime;
  assert(
    spawnedA.protectedUntil > simulationTime &&
      spawnedA.protectedUntil - simulationTime <=
        BASE_STATS.respawnProtectionSec + 0.5,
    `A protection invalid: protectedUntil=${spawnedA.protectedUntil} simulationTime=${simulationTime}`,
  );
  assert(
    spawnedA.hp === spawnedA.maxHp && spawnedA.stamina === spawnedA.maxStamina,
    `A not restored to full HP/stamina: hp=${spawnedA.hp}/${spawnedA.maxHp} stamina=${spawnedA.stamina}/${spawnedA.maxStamina}`,
  );
  const onAnchor = STARTER_MAP.spawnPoints.some(
    (anchor) =>
      Math.hypot(anchor.position.x - spawnedA.x, anchor.position.y - spawnedA.y) <
      1e-3,
  );
  assert(
    onAnchor,
    `A first spawn (${spawnedA.x}, ${spawnedA.y}) is not on a perimeter anchor`,
  );
  evidence.firstSpawnA = {
    x: spawnedA.x,
    y: spawnedA.y,
    lmbSpellId: spawnedA.lmbSpellId,
    rmbSpellId: spawnedA.rmbSpellId,
    username: spawnedA.username,
    protectedForSec: Number(
      (spawnedA.protectedUntil - simulationTime).toFixed(3),
    ),
    onAnchor,
  };
  assert(
    localB().spawned === false && localB().alive === false,
    `B should remain unspawned after A spawns: spawned=${localB().spawned} alive=${localB().alive}`,
  );

  // While alive, loadout and username edits are locked.
  roomA.send(CLIENT_MESSAGES.LOADOUT, {
    lmbSpellId: 'star-dust',
    rmbSpellId: 'astral-hook',
  });
  roomA.send(CLIENT_MESSAGES.USERNAME, { username: 'Grace Hopper' });
  await sleep(300);
  assert(
    localA().lmbSpellId === 'flame-wave' &&
      localA().rmbSpellId === 'counter' &&
      localA().username === 'Ada Lovelace',
    `A loadout/username changed while alive: ${localA().lmbSpellId}/${localA().rmbSpellId} ${JSON.stringify(localA().username)}`,
  );
  evidence.aliveLockA = {
    lmbSpellId: localA().lmbSpellId,
    rmbSpellId: localA().rmbSpellId,
    username: localA().username,
  };

  // Extra revive while alive is ignored without error or state corruption.
  const beforeExtraRevive = {
    x: localA().x,
    y: localA().y,
    hp: localA().hp,
  };
  roomA.send(CLIENT_MESSAGES.REVIVE, {});
  await sleep(300);
  assert(
    localA().spawned === true &&
      localA().alive === true &&
      localA().x === beforeExtraRevive.x &&
      localA().y === beforeExtraRevive.y &&
      localA().lmbSpellId === 'flame-wave' &&
      localA().rmbSpellId === 'counter' &&
      localA().username === 'Ada Lovelace',
    `extra revive while alive corrupted state: ${JSON.stringify({
      spawned: localA().spawned,
      alive: localA().alive,
      x: localA().x,
      y: localA().y,
      lmbSpellId: localA().lmbSpellId,
      rmbSpellId: localA().rmbSpellId,
      username: localA().username,
    })}`,
  );
  evidence.extraReviveWhileAliveIgnored = true;

  // B first spawn uses defaults (no loadout/username sent) and cannot see far A.
  roomB.send(CLIENT_MESSAGES.REVIVE, {});
  await waitFor(
    () => localB().spawned === true && localB().alive === true,
    5000,
    'first spawn B',
  );
  const spawnedB = localB();
  assert(
    spawnedB.lmbSpellId === DEFAULT_LOADOUT.lmbSpellId &&
      spawnedB.rmbSpellId === DEFAULT_LOADOUT.rmbSpellId,
    `B defaults not applied on spawn: ${spawnedB.lmbSpellId}/${spawnedB.rmbSpellId}`,
  );
  assert(
    spawnedB.protectedUntil > roomB.state.simulationTime,
    `B protection invalid: protectedUntil=${spawnedB.protectedUntil} simulationTime=${roomB.state.simulationTime}`,
  );
  assert(
    STARTER_MAP.spawnPoints.some(
      (anchor) =>
        Math.hypot(anchor.position.x - spawnedB.x, anchor.position.y - spawnedB.y) <
        1e-3,
    ),
    `B first spawn (${spawnedB.x}, ${spawnedB.y}) is not on a perimeter anchor`,
  );

  // Spawn points should be far apart; AOI must not expose the other player.
  await sleep(200);
  const distAB = Math.hypot(spawnedA.x - spawnedB.x, spawnedA.y - spawnedB.y);
  const afterSpawnVisibleToA = playerEntries(roomA.state);
  const afterSpawnVisibleToB = playerEntries(roomB.state);
  assert(
    afterSpawnVisibleToA.length === 1 &&
      afterSpawnVisibleToA[0].sessionId === roomA.sessionId,
    `AOI leak: A sees B at distance ${distAB}: ${JSON.stringify(afterSpawnVisibleToA)}`,
  );
  assert(
    afterSpawnVisibleToB.length === 1 &&
      afterSpawnVisibleToB[0].sessionId === roomB.sessionId,
    `AOI leak: B sees A at distance ${distAB}: ${JSON.stringify(afterSpawnVisibleToB)}`,
  );
  assert(
    !JSON.stringify(roomA.state.toJSON?.() ?? {}).includes(roomB.sessionId),
    'client A state JSON leaks spawned session B',
  );
  evidence.secondSpawnAndAoi = {
    bDefaults: {
      lmbSpellId: spawnedB.lmbSpellId,
      rmbSpellId: spawnedB.rmbSpellId,
    },
    bProtectedForSec: Number(
      (spawnedB.protectedUntil - roomB.state.simulationTime).toFixed(3),
    ),
    distanceAB: Number(distAB.toFixed(1)),
    visibleToA: afterSpawnVisibleToA.length,
    visibleToB: afterSpawnVisibleToB.length,
  };

  console.log(JSON.stringify({ ok: true, roomId: roomA.roomId, ...evidence }, null, 2));
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await roomA.leave().catch(() => undefined);
  await roomB.leave().catch(() => undefined);
}
