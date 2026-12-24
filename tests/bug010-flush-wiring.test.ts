import { afterEach, describe, expect, it, vi } from 'vitest';
import { SERVER_MESSAGES } from '@spellrune/shared';
import type { Client } from 'colyseus';
import { ArenaRoom } from '../packages/server/src/room/ArenaRoom.js';
import type { ArenaState } from '../packages/server/src/room/ArenaState.js';

interface FakeClient {
  sessionId: string;
  view: unknown;
  send: ReturnType<typeof vi.fn>;
  leave: ReturnType<typeof vi.fn>;
}

function fakeClient(sessionId: string): FakeClient {
  return { sessionId, view: undefined, send: vi.fn(), leave: vi.fn() };
}

function asClient(client: FakeClient): Client {
  return client as unknown as Client;
}

interface RoomInternals {
  state: ArenaState;
  seats: Map<string, unknown>;
  clients: FakeClient[];
  syncState(): void;
}

function internalsOf(room: ArenaRoom): RoomInternals {
  return room as unknown as RoomInternals;
}

interface DisposableRoom {
  _simulationInterval?: ReturnType<typeof setInterval>;
  clock?: { stop?: () => void };
}

type FixedStepCallback = Parameters<ArenaRoom['setFixedTimestep']>[0];

const STEP_CONTEXT = {
  dt: 1 / 30,
  dtMs: 1000 / 30,
  tick: 0,
  subSteps: 1,
  subDt: 1 / 30,
  subDtMs: 1000 / 30,
};

const rooms: ArenaRoom[] = [];

function track(room: ArenaRoom): ArenaRoom {
  rooms.push(room);
  const raw = room as unknown as DisposableRoom;
  if (raw._simulationInterval !== undefined) {
    clearInterval(raw._simulationInterval);
    raw._simulationInterval = undefined;
  }
  return room;
}

afterEach(() => {
  vi.restoreAllMocks();
  for (const room of rooms.splice(0)) {
    const raw = room as unknown as DisposableRoom;
    if (raw._simulationInterval !== undefined) {
      clearInterval(raw._simulationInterval);
      raw._simulationInterval = undefined;
    }
    raw.clock?.stop?.();
    room.onDispose();
  }
});

async function createRoomWithCapturedStep(): Promise<{
  room: ArenaRoom;
  step: FixedStepCallback;
}> {
  let captured: FixedStepCallback | null = null;
  vi.spyOn(ArenaRoom.prototype, 'setFixedTimestep').mockImplementation(
    (callback) => {
      captured = callback;
    },
  );
  const room = new ArenaRoom();
  await room.onCreate({ mode: 'ffa' });
  track(room);
  if (captured === null) throw new Error('expected fixed timestep callback');
  return { room, step: captured };
}

describe('BUG-010 fixed-timestep welcome flush wiring', () => {
  it('flushes a pending welcome exactly once from the fixed-timestep callback', async () => {
    const { room, step } = await createRoomWithCapturedStep();
    const internals = internalsOf(room);
    const client = fakeClient('wire-1');
    internals.clients.push(client);

    room.onJoin(asClient(client), { username: 'Ada' });
    expect(client.send).not.toHaveBeenCalledWith(
      SERVER_MESSAGES.WELCOME,
      expect.anything(),
    );

    step({ ...STEP_CONTEXT, tick: 0 });
    expect(client.send).toHaveBeenCalledTimes(1);
    expect(client.send).toHaveBeenCalledWith(
      SERVER_MESSAGES.WELCOME,
      expect.objectContaining({ seated: true, mode: 'ffa', teamCount: 0 }),
    );

    step({ ...STEP_CONTEXT, tick: 1 });
    expect(client.send).toHaveBeenCalledTimes(1);
  });

  it('reconnect before the first tick sends exactly one welcome and clears the pending id', async () => {
    const { room, step } = await createRoomWithCapturedStep();
    const internals = internalsOf(room);
    const client = fakeClient('wire-2');
    internals.clients.push(client);

    room.onJoin(asClient(client), { username: 'Bo' });
    room.onReconnect(asClient(client));
    expect(client.send).toHaveBeenCalledTimes(1);
    expect(client.send).toHaveBeenCalledWith(
      SERVER_MESSAGES.WELCOME,
      expect.objectContaining({ seated: true }),
    );

    step({ ...STEP_CONTEXT, tick: 0 });
    expect(client.send).toHaveBeenCalledTimes(1);
  });

  it('a failing welcome send does not starve other pending welcomes', async () => {
    const { room, step } = await createRoomWithCapturedStep();
    const internals = internalsOf(room);
    const broken = fakeClient('wire-broken');
    const healthy = fakeClient('wire-healthy');
    broken.send.mockImplementation((type: unknown) => {
      if (type === SERVER_MESSAGES.WELCOME) throw new Error('socket closed');
    });
    internals.clients.push(broken, healthy);

    room.onJoin(asClient(broken), { username: 'Broken' });
    room.onJoin(asClient(healthy), { username: 'Healthy' });

    expect(() => step({ ...STEP_CONTEXT, tick: 0 })).not.toThrow();
    expect(healthy.send).toHaveBeenCalledWith(
      SERVER_MESSAGES.WELCOME,
      expect.objectContaining({ seated: true }),
    );
  });
});
