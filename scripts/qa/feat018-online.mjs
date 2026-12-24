import { Client } from '@colyseus/sdk';
import { CLIENT_MESSAGES, ROOM_NAME, SERVER_MESSAGES } from '@spellrune/shared';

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

function seatTeamIds(state) {
  const ids = [];
  if (state === undefined || state.seats === undefined) return ids;
  state.seats.forEach((seat) => ids.push(seat.teamId));
  return ids;
}

function seatFor(state, seatKey) {
  if (state === undefined || state.seats === undefined) return undefined;
  return state.seats.get(seatKey);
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

let roomA = null;
let roomB = null;
let roomC = null;
let failed = false;

try {
  const clientA = new Client(endpoint);
  const clientB = new Client(endpoint);
  const clientC = new Client(endpoint);
  roomA = await clientA.create(ROOM_NAME, { username: 'Owner' });
  const welcomeA = welcomePromise(roomA, 'client A');
  roomB = await clientB.joinById(roomA.roomId, { username: 'Guest' });
  const welcomeB = welcomePromise(roomB, 'client B');
  roomC = await clientC.joinById(roomA.roomId, { username: 'Third' });
  const welcomeC = welcomePromise(roomC, 'client C');

  const [welcomeMsgA, welcomeMsgB, welcomeMsgC] = await Promise.all([
    welcomeA,
    welcomeB,
    welcomeC,
  ]);
  const seatKeyA = welcomeMsgA.seatKey;
  const seatKeyB = welcomeMsgB.seatKey;
  const seatKeyC = welcomeMsgC.seatKey;
  for (const [label, message, room] of [
    ['A', welcomeMsgA, roomA],
    ['B', welcomeMsgB, roomB],
    ['C', welcomeMsgC, roomC],
  ]) {
    assert(
      typeof message.seatKey === 'string' && message.seatKey.length > 0,
      `welcome ${label} seatKey empty: ${JSON.stringify(message)}`,
    );
    assert(
      message.seatKey !== message.sessionId && message.seatKey !== room.sessionId,
      `welcome ${label} seatKey matches a sessionId: ${message.seatKey}`,
    );
  }
  const seatKeys = new Set([seatKeyA, seatKeyB, seatKeyC]);
  assert(
    seatKeys.size === 3,
    `welcome seatKeys not distinct: ${seatKeyA} vs ${seatKeyB} vs ${seatKeyC}`,
  );

  await waitFor(
    () =>
      roomA.state !== undefined &&
      roomA.state.connectedPlayers === 3 &&
      roomA.state.mode === 'ffa' &&
      roomA.state.teamCount === 0 &&
      roomA.state.ownerSeatKey === seatKeyA &&
      seatTeamIds(roomA.state).length === 3,
    10_000,
    'three connected players with A as owner in ffa',
  );

  // Non-owner room-options must be rejected.
  roomB.send(CLIENT_MESSAGES.ROOM_OPTIONS, { mode: 'squads', teamCount: 3 });
  await sleep(250);
  assert(
    roomA.state.mode === 'ffa' && roomA.state.teamCount === 0,
    `non-owner changed room options: mode=${roomA.state.mode} teamCount=${roomA.state.teamCount}`,
  );

  // Owner room-options must apply and sync to B.
  roomA.send(CLIENT_MESSAGES.ROOM_OPTIONS, { mode: 'squads', teamCount: 3 });
  await waitFor(
    () =>
      roomB.state !== undefined &&
      roomB.state.mode === 'squads' &&
      roomB.state.teamCount === 3,
    5000,
    'B seeing squads/teamCount 3',
  );

  // Switching to Squads auto-balances the three seats to A=0, B=1, C=2.
  await waitFor(
    () =>
      seatFor(roomB.state, seatKeyA)?.teamId === 0 &&
      seatFor(roomB.state, seatKeyB)?.teamId === 1 &&
      seatFor(roomB.state, seatKeyC)?.teamId === 2,
    5000,
    'auto-balanced seats A=0 B=1 C=2',
  );

  // A and B stack on team 0, C moves to team 1; team 2 is left empty.
  roomA.send(CLIENT_MESSAGES.SELECT_TEAM, { teamId: 0 });
  roomB.send(CLIENT_MESSAGES.SELECT_TEAM, { teamId: 0 });
  roomC.send(CLIENT_MESSAGES.SELECT_TEAM, { teamId: 1 });
  await waitFor(
    () =>
      seatTeamIds(roomB.state).length === 3 &&
      seatFor(roomB.state, seatKeyA)?.teamId === 0 &&
      seatFor(roomB.state, seatKeyB)?.teamId === 0 &&
      seatFor(roomB.state, seatKeyC)?.teamId === 1,
    5000,
    'roster seats A=0 B=0 C=1',
  );

  const teamIdsAfterSelect = seatTeamIds(roomB.state);
  const sortedAfterSelect = [...teamIdsAfterSelect].sort((a, b) => a - b);
  assert(
    sortedAfterSelect.length === 3 &&
      sortedAfterSelect[0] === 0 &&
      sortedAfterSelect[1] === 0 &&
      sortedAfterSelect[2] === 1,
    `expected seats on teams [0,0,1]: ${JSON.stringify(teamIdsAfterSelect)}`,
  );

  // Non-owner start-game must be rejected.
  roomB.send(CLIENT_MESSAGES.START_GAME, {});
  await sleep(300);
  assert(
    roomA.state.phase === 'waiting' && roomB.state.phase === 'waiting',
    `non-owner start-game changed phase: A=${roomA.state.phase} B=${roomB.state.phase}`,
  );

  // Owner leaves; ownership transfers to B and B keeps team 0.
  const roomId = roomB.roomId;
  await roomA.leave();
  roomA = null;
  await waitFor(
    () =>
      roomB.state.ownerSeatKey === seatKeyB &&
      roomB.state.connectedPlayers === 2,
    10_000,
    'B becoming owner with two connected players after A left',
  );
  const seatsAfterLeave = seatTeamIds(roomB.state);
  const sortedSeatsAfterLeave = [...seatsAfterLeave].sort((a, b) => a - b);
  assert(
    sortedSeatsAfterLeave.length === 2 &&
      sortedSeatsAfterLeave[0] === 0 &&
      sortedSeatsAfterLeave[1] === 1 &&
      seatFor(roomB.state, seatKeyB)?.teamId === 0 &&
      seatFor(roomB.state, seatKeyC)?.teamId === 1,
    `expected B team 0 and C team 1 after A left: ${JSON.stringify(seatsAfterLeave)}`,
  );

  // New owner starts with two live teams (team 0 and team 1); team 2 is empty.
  roomB.send(CLIENT_MESSAGES.START_GAME, {});
  await waitFor(
    () =>
      roomB.state.phase === 'playing' &&
      findLocalPlayer(roomB.state, roomB.sessionId) !== null,
    10_000,
    'B starting with two live teams and a local player schema',
  );
  const localPlayer = findLocalPlayer(roomB.state, roomB.sessionId);
  const localTeam = localPlayer.teamId;
  assert(
    localTeam === 0,
    `B local player teamId expected 0, got ${localTeam}`,
  );

  // Two live teams keep the match running even though team 2 is empty.
  await sleep(300);
  assert(
    roomB.state.phase === 'playing',
    `match did not stay playing with two live teams: phase=${roomB.state.phase}`,
  );

  // Drop-stone is a safe no-op when unspawned / no Stone held.
  roomB.send(CLIENT_MESSAGES.DROP_STONE, {});
  await sleep(150);

  console.log(
    JSON.stringify({
      ok: true,
      roomId,
      seats: seatsAfterLeave.map((teamId) => ({ teamId })),
      emptyTeam: 2,
      twoLiveTeamsRemainPlaying: true,
      localTeam,
    }),
  );
} catch (error) {
  failed = true;
  console.error(error instanceof Error ? error.message : error);
} finally {
  if (roomA !== null) await roomA.leave().catch(() => undefined);
  if (roomB !== null) await roomB.leave().catch(() => undefined);
  if (roomC !== null) await roomC.leave().catch(() => undefined);
}

process.exit(failed ? 1 : 0);
