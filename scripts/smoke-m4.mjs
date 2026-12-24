import { Client } from '@colyseus/sdk';
import {
  CLIENT_MESSAGES,
  INPUT_HELD,
  INPUT_PRESSED,
  SIM_DT_SEC,
  SIM_TICK_HZ,
} from '@spellrune/shared';

const endpoint = process.env.SERVER_URL ?? 'ws://127.0.0.1:2567';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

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

function snapshotPlayers(state) {
  const entries = [];
  if (state !== undefined && state.players !== undefined) {
    state.players.forEach((player, key) => {
      entries.push({
        key,
        sessionId: player.sessionId,
        x: player.x,
        y: player.y,
        hp: player.hp,
      });
    });
  }
  return entries;
}

function snapshotProjectiles(state) {
  const entries = [];
  if (state !== undefined && state.projectiles !== undefined) {
    state.projectiles.forEach((projectile, key) => {
      entries.push({
        key,
        ownerId: projectile.ownerId,
        spellId: projectile.spellId,
        x: projectile.x,
        y: projectile.y,
      });
    });
  }
  return entries;
}

const clientA = new Client(endpoint);
const clientB = new Client(endpoint);
const roomA = await clientA.create('arena', { mode: 'ffa', username: 'A' });
roomA.onMessage('welcome', () => undefined);
const roomB = await clientB.joinById(roomA.roomId, { username: 'B' });
roomB.onMessage('welcome', () => undefined);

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
  'local player A',
);
await waitFor(
  () => findLocalPlayer(roomB.state, roomB.sessionId) !== null,
  5000,
  'local player B',
);

let seq = 0;
const localA = () => findLocalPlayer(roomA.state, roomA.sessionId);
const localB = () => findLocalPlayer(roomB.state, roomB.sessionId);
const aliveA = () => Boolean(localA()?.alive && localA()?.spawned);
const aliveB = () => Boolean(localB()?.alive && localB()?.spawned);

// Seated players enter `playing` unspawned; pick a loadout then spawn.
roomA.send(CLIENT_MESSAGES.LOADOUT, {
  lmbSpellId: 'flame-wave',
  rmbSpellId: 'counter',
});
await waitFor(
  () =>
    localA()?.lmbSpellId === 'flame-wave' &&
    localA()?.rmbSpellId === 'counter',
  5000,
  'loadout applied to A',
);
roomA.send(CLIENT_MESSAGES.REVIVE, {});
await waitFor(aliveA, 5000, 'spawn A');
roomB.send(CLIENT_MESSAGES.REVIVE, {});
await waitFor(aliveB, 5000, 'spawn B');

const start = { x: localA().x, y: localA().y };

// Send one second of held-move + hold-LMB inputs at 30 Hz.
for (let tick = 0; tick < SIM_TICK_HZ; tick += 1) {
  roomA.send('input', {
    seq,
    heldMask: INPUT_HELD.LMB,
    pressedMask: tick === 0 ? INPUT_PRESSED.LMB : 0,
    moveX: 1,
    moveY: 0,
    aimX: start.x + 1000,
    aimY: start.y,
    slotKey: null,
  });
  seq += 1;
  await sleep(SIM_DT_SEC * 1000);
}
await sleep(200);
await waitFor(() => localA().lastProcessedSeq === seq - 1, 3000, 'input ack');
const afterMove = { x: localA().x, y: localA().y };
if (afterMove.x === start.x && afterMove.y === start.y) {
  throw new Error('Local player did not move');
}

const projectilesSeen = snapshotProjectiles(roomA.state).length;
if (projectilesSeen === 0 && localA().stamina >= localA().maxStamina) {
  throw new Error('LMB cast did not spend stamina or create projectiles');
}

// B spawned far away; AOI must not expose it to client A.
const visibleToA = snapshotPlayers(roomA.state);
const exposedB = visibleToA.some((player) => player.sessionId === roomB.sessionId);
const leakedB = JSON.stringify(roomA.state.toJSON?.() ?? {}).includes(roomB.sessionId);
if (exposedB || leakedB || visibleToA.length !== 1) {
  throw new Error(`AOI leak: client A can see client B: ${JSON.stringify(visibleToA)}`);
}

console.log(
  JSON.stringify(
    {
      roomId: roomA.roomId,
      phase: roomA.state.phase,
      moved: { from: start, to: afterMove },
      lastProcessedSeq: localA().lastProcessedSeq,
      projectilesSeen,
      stamina: localA().stamina,
      playersVisibleToA: visibleToA.length,
      aoiHidClientB: true,
    },
    null,
    2,
  ),
);

await roomA.leave();
await roomB.leave();
