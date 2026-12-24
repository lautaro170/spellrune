/**
 * BUG-008 baseline: live server/network measurement against a locally running
 * built server.
 *
 * Usage:
 *   node scripts/qa/bug008-baseline.mjs --room test --clients 2 --casts 20
 *   node scripts/qa/bug008-baseline.mjs --room arena --clients 8 --casts 20
 *
 * Env: SERVER_URL (default ws://127.0.0.1:2567)
 * For --room arena the first client creates the room (owner) and sends
 * START_GAME once all --clients are seated; ARENA_MIN_PLAYERS is no longer
 * used. ARENA_COUNTDOWN_SECONDS=0.5 keeps runs quick.
 */
import { Client } from '@colyseus/sdk';
import {
  CLIENT_MESSAGES,
  INPUT_PRESSED,
  SERVER_MESSAGES,
  SIM_DT_SEC,
  TEST_ROOM_NAME,
} from '@spellrune/shared';

const args = process.argv.slice(2);
function arg(name, fallback) {
  const idx = args.indexOf(`--${name}`);
  return idx >= 0 && args[idx + 1] !== undefined ? args[idx + 1] : fallback;
}
const ROOM = arg('room', 'test');
const CLIENTS = Number(arg('clients', ROOM === 'test' ? 2 : 8));
const CASTS = Number(arg('casts', 20));
const SETTLE_MS = Number(arg('settle', 1200));
const ENDPOINT = process.env.SERVER_URL ?? 'ws://127.0.0.1:2567';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const now = () => performance.now();

function quantile(sorted, q) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1));
  return sorted[idx];
}

function stats(values) {
  const clean = values.filter((v) => typeof v === 'number' && Number.isFinite(v));
  if (clean.length === 0) return { n: 0 };
  const sorted = [...clean].sort((a, b) => a - b);
  const mean = sorted.reduce((a, v) => a + v, 0) / sorted.length;
  return {
    n: sorted.length,
    mean: Number(mean.toFixed(2)),
    p50: Number(quantile(sorted, 0.5).toFixed(2)),
    p95: Number(quantile(sorted, 0.95).toFixed(2)),
    min: Number(sorted[0].toFixed(2)),
    max: Number(sorted[sorted.length - 1].toFixed(2)),
  };
}

async function waitFor(predicate, timeoutMs = 10000, label = 'condition') {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return true;
    await sleep(10);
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

function localProjectileKeys(state, localId) {
  const keys = new Set();
  if (state?.projectiles === undefined) return keys;
  state.projectiles.forEach((projectile, key) => {
    if (projectile.ownerId === localId) keys.add(key);
  });
  return keys;
}

const roomName = ROOM === 'test' ? TEST_ROOM_NAME : 'arena';
// Arena rooms are private: the first client creates the room and later clients
// join with its room code. The shared test room still uses joinOrCreate.
const clients = [];
let arenaCode = null;
for (let i = 0; i < CLIENTS; i += 1) {
  const c = new Client(ENDPOINT);
  const username = `P${i + 1}`;
  let r;
  if (ROOM === 'test') {
    r = await c.joinOrCreate(TEST_ROOM_NAME, {});
  } else if (arenaCode === null) {
    r = await c.create('arena', { mode: 'ffa', username });
    arenaCode = r.roomId;
  } else {
    r = await c.joinById(arenaCode, { username });
  }
  r.onMessage(SERVER_MESSAGES.WELCOME, () => undefined);
  clients.push(r);
}
const room = clients[0];

try {
  if (ROOM === 'test') {
    await waitFor(
      () => room.state?.phase === 'playing' && findLocalPlayer(room.state, room.sessionId)?.alive === true,
      10000,
      'test room player active',
    );
    // All test-room clients spawn at (0,0). Walk the measured client off the
    // spawn point so casts aimed along -X do not spawn overlapping another
    // player (which would destroy the projectile on its first tick).
    for (let i = 0; i < 20; i += 1) {
      room.send(CLIENT_MESSAGES.INPUT, {
        seq: i,
        heldMask: 0,
        pressedMask: 0,
        moveX: 0,
        moveY: 1,
        aimX: 0,
        aimY: 0,
        slotKey: null,
      });
      await sleep(33);
    }
    room.send(CLIENT_MESSAGES.INPUT, {
      seq: 20,
      heldMask: 0,
      pressedMask: 0,
      moveX: 0,
      moveY: 0,
      aimX: 0,
      aimY: 0,
      slotKey: null,
    });
    await sleep(100);
  } else {
    // Arena has no auto-countdown: the creator (clients[0]) is the owner and
    // starts the match once every expected client is seated.
    await waitFor(
      () => room.state !== undefined && room.state.connectedPlayers >= CLIENTS,
      10000,
      'all arena seats connected',
    );
    room.send(CLIENT_MESSAGES.START_GAME, {});
    // Wait for the match to start, then spawn every client.
    await waitFor(() => room.state?.phase === 'playing', 15000, 'arena playing phase');
    for (const r of clients) {
      await waitFor(() => findLocalPlayer(r.state, r.sessionId) !== null, 5000, 'seat schema');
    }
    for (const r of clients) {
      r.send(CLIENT_MESSAGES.REVIVE, {});
    }
    await waitFor(
      () => findLocalPlayer(room.state, room.sessionId)?.alive === true && findLocalPlayer(room.state, room.sessionId)?.spawned === true,
      10000,
      'measured client spawned',
    );
    await waitFor(
      () => clients.every((r) => findLocalPlayer(r.state, r.sessionId)?.alive === true),
      10000,
      'all clients spawned',
    );
  }
  await sleep(SETTLE_MS);

  // Instrument raw WS frames for patch size/cadence and onStateChange timing.
  const ws = room.connection?.transport?.ws;
  let wsPrev = null;
  const rawFrames = [];
  let wsWrapped = false;
  if (ws && typeof ws.onmessage === 'function') {
    wsPrev = ws.onmessage;
    ws.onmessage = (event) => {
      const data = event.data;
      const len = typeof data?.byteLength === 'number' ? data.byteLength : typeof data?.length === 'number' ? data.length : -1;
      let code = -1;
      if (data instanceof ArrayBuffer && data.byteLength > 0) code = new Uint8Array(data)[0] & 0x1f;
      else if (ArrayBuffer.isView(data) && data.byteLength > 0) code = data[0] & 0x1f;
      const t = now();
      if (code === 15) rawFrames.push({ t, bytes: len });
      if (wsPrev) wsPrev.call(ws, event);
    };
    wsWrapped = true;
  }

  const stateChanges = [];
  const pendingProjectile = new Map(); // seq -> { localId, existing, sentAt, resolve }
  let pendingAck = new Map(); // seq -> { sentAt, resolve }
  room.onStateChange((state) => {
    const t = now();
    stateChanges.push({ t, tick: state.tick, simulationTime: state.simulationTime });
    const local = findLocalPlayer(state, room.sessionId);
    if (local === null) return;
    for (const [seq, p] of pendingProjectile) {
      let found = false;
      if (state.projectiles !== undefined) {
        state.projectiles.forEach((projectile, key) => {
          if (projectile.ownerId === p.localId && !p.existing.has(key)) found = true;
        });
      }
      if (found) {
        pendingProjectile.delete(seq);
        p.resolve({ latencyMs: t - p.sentAt, stateTick: state.tick, simulationTime: state.simulationTime });
      }
    }
    for (const [seq, a] of pendingAck) {
      if (local.lastProcessedSeq >= seq) {
        pendingAck.delete(seq);
        a.resolve({ ackMs: t - a.sentAt });
      }
    }
  });

  const pingSamples = [];
  for (let i = 0; i < 10; i += 1) {
    const rtt = await new Promise((resolve) => {
      const timer = setTimeout(() => resolve(null), 1000);
      room.ping((ms) => {
        clearTimeout(timer);
        resolve(ms);
      });
    });
    if (rtt !== null) pingSamples.push(rtt);
    await sleep(60);
  }

  const castResults = [];
  const ackResults = [];
  let seq = ROOM === 'test' ? 21 : 0;
  const measuredLocalId = () => {
    const local = findLocalPlayer(room.state, room.sessionId);
    return local === null ? null : Number(room.state.players !== undefined ? (() => {
      let id = null;
      room.state.players.forEach((p, key) => {
        if (p.sessionId === room.sessionId) id = Number(key);
      });
      return id;
    })() : null);
  };
  for (let i = 0; i < CASTS; i += 1) {
    // Wait until local player is ready and has no live projectile.
    await waitFor(() => {
      const local = findLocalPlayer(room.state, room.sessionId);
      if (local === null || !local.alive || !local.spawned) return false;
      // lmbCooldownSec is the fixed duration in schema; lmbReadyAt is the gate.
      if (local.lmbReadyAt > room.state.simulationTime + 1e-9) return false;
      // Avoid Overload/stamina-empty rejected casts while sampling.
      if (local.overloaded || local.stamina < 30) return false;
      const id = measuredLocalId();
      return localProjectileKeys(room.state, id).size === 0;
    }, 6000, `cast readiness #${i + 1}`);
    await sleep(40);

    const stateBefore = room.state;
    const local = findLocalPlayer(stateBefore, room.sessionId);
    const localId = measuredLocalId();
    const existing = localProjectileKeys(stateBefore, localId);
    const aim =
      ROOM === 'test'
        ? { x: local.x - 500, y: local.y }
        : { x: 0, y: 0 };
    const frame = {
      seq,
      heldMask: 0,
      pressedMask: INPUT_PRESSED.LMB,
      moveX: 0,
      moveY: 0,
      aimX: aim.x,
      aimY: aim.y,
      slotKey: null,
    };
    const mySeq = seq;
    seq += 1;

    const projectilePromise = new Promise((resolve) => {
      const timer = setTimeout(() => {
        pendingProjectile.delete(mySeq);
        resolve({ timeout: true, latencyMs: null });
      }, 2000);
      pendingProjectile.set(mySeq, {
        localId,
        existing,
        sentAt: 0,
        resolve: (v) => {
          clearTimeout(timer);
          resolve(v);
        },
      });
    });
    const ackPromise = new Promise((resolve) => {
      const timer = setTimeout(() => {
        pendingAck.delete(mySeq);
        resolve({ ackMs: null });
      }, 2000);
      pendingAck.set(mySeq, { resolve: (v) => { clearTimeout(timer); resolve(v); } });
    });
    const p = pendingProjectile.get(mySeq);
    p.sentAt = now();
    pendingAck.get(mySeq).sentAt = p.sentAt;
    room.send(CLIENT_MESSAGES.INPUT, frame);
    const result = await projectilePromise;
    if (result.timeout) {
      castResults.push({ timeout: true });
    } else {
      castResults.push({ latencyMs: result.latencyMs, stateTick: result.stateTick });
    }
    const ack = await ackPromise;
    ackResults.push(ack.ackMs);
    // Let the projectile clear / cooldown settle before the next sample.
    await sleep(60);
  }

  const endT = now();
  if (wsWrapped && ws && wsPrev) ws.onmessage = wsPrev;

  const windowFrames = rawFrames.filter((f) => f.t >= stateChanges[0]?.t);
  const patchIntervals = [];
  for (let i = 1; i < windowFrames.length; i += 1) {
    patchIntervals.push(windowFrames[i].t - windowFrames[i - 1].t);
  }
  const bytes = windowFrames.map((f) => f.bytes).filter((b) => b >= 0);
  const changeIntervals = [];
  for (let i = 1; i < stateChanges.length; i += 1) {
    changeIntervals.push(stateChanges[i].t - stateChanges[i - 1].t);
  }
  const firstChange = stateChanges[0];
  const lastChange = stateChanges[stateChanges.length - 1];
  const wallSpanSec = firstChange && lastChange ? (lastChange.t - firstChange.t) / 1000 : 0;
  const simSpanSec = firstChange && lastChange ? lastChange.simulationTime - firstChange.simulationTime : 0;
  const ticksDelta = firstChange && lastChange ? lastChange.tick - firstChange.tick : 0;
  const patchHz = stateChanges.length > 1 ? ((stateChanges.length - 1) / wallSpanSec) : 0;
  const simTickHz = wallSpanSec > 0 ? ticksDelta / wallSpanSec : 0;

  const latencies = castResults.filter((r) => r.latencyMs !== null).map((r) => r.latencyMs);
  const report = {
    room: roomName,
    clients: CLIENTS,
    endpoint: ENDPOINT,
    wsInstrumented: wsWrapped,
    durationSec: Number(((endT - (firstChange?.t ?? endT)) / 1000).toFixed(2)),
    patchCadence: {
      stateChangeCount: stateChanges.length,
      patchesPerSec: Number(patchHz.toFixed(2)),
      intervalMsOnStateChange: stats(changeIntervals),
      intervalMsRawWsPatch: stats(patchIntervals),
      rawPatchFrameCount: windowFrames.length,
      tickDelta: ticksDelta,
      simTimeDeltaSec: Number(simSpanSec.toFixed(3)),
      simTickRateHz: Number(simTickHz.toFixed(2)),
      expectedPatchHz: 20,
      expectedSimTickHz: 30,
    },
    patchBytesRawWs: {
      ...stats(bytes),
      note: 'includes 1-byte protocol code (+ timed prefix if present)',
    },
    pingRttMs: stats(pingSamples),
    inputToProjectileVisibleMs: {
      ...stats(latencies),
      attempted: CASTS,
      timeouts: castResults.filter((r) => r.timeout).length,
      note: 'performance.now() before room.send(input, pressedMask=LMB) to first onStateChange with new local-owned projectile',
    },
    inputAckVisibleMs: {
      ...stats(ackResults.filter((v) => v !== null)),
      timeouts: ackResults.filter((v) => v === null).length,
      note: 'send to state.lastProcessedSeq >= seq observed in onStateChange',
    },
    simDtMs: Number((SIM_DT_SEC * 1000).toFixed(2)),
  };
  console.log(JSON.stringify(report, null, 2));
} catch (error) {
  console.error(error instanceof Error ? error.stack : error);
  process.exitCode = 1;
} finally {
  await Promise.all(clients.map((r) => r.leave().catch(() => undefined)));
}
