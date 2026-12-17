import { Client } from '@colyseus/sdk';
import {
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
const roomA = await clientA.joinOrCreate('arena');
roomA.onMessage('welcome', () => undefined);
await waitFor(
  () => roomA.state !== undefined && roomA.state.tick > 0,
  5000,
  'room A state',
);
await waitFor(
  () => findLocalPlayer(roomA.state, roomA.sessionId) !== null,
  5000,
  'local player A',
);

let seq = 0;
const localA = () => findLocalPlayer(roomA.state, roomA.sessionId);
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
    swapSlot: null,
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

// A second client spawns far away; AOI must not expose it to client A.
const clientB = new Client(endpoint);
const roomB = await clientB.joinOrCreate('arena');
roomB.onMessage('welcome', () => undefined);
await waitFor(
  () => roomB.state !== undefined && findLocalPlayer(roomB.state, roomB.sessionId) !== null,
  5000,
  'local player B',
);
await sleep(250);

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
