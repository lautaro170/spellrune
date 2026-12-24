import { afterEach, describe, expect, it, vi } from 'vitest';
import { TEST_ROOM_NAME } from '@spellrune/shared';
import { ServerError, type Client } from 'colyseus';
import { ArenaRoom } from '../packages/server/src/room/ArenaRoom.js';
import {
  ROOM_CODE_MAX_ATTEMPTS,
  allocateUniqueRoomCode,
} from '../packages/server/src/room/roomCodeAllocator.js';

interface DisposableRoom {
  _simulationInterval?: ReturnType<typeof setInterval>;
  clock?: { stop?: () => void };
}

const rooms: ArenaRoom[] = [];
const NO_AUTH_CLIENT = {} as Client;

function track(room: ArenaRoom): ArenaRoom {
  rooms.push(room);
  const raw = room as unknown as DisposableRoom;
  if (raw._simulationInterval !== undefined) {
    clearInterval(raw._simulationInterval);
    raw._simulationInterval = undefined;
  }
  return room;
}

/** Runs `onAuth` and returns the thrown `ServerError`, asserting its type. */
function authError(options: unknown): ServerError {
  const room = new ArenaRoom();
  try {
    room.onAuth(NO_AUTH_CLIENT, options);
  } catch (error) {
    expect(error).toBeInstanceOf(ServerError);
    return error as ServerError;
  }
  throw new Error(`expected onAuth to throw for ${JSON.stringify(options)}`);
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

describe('FEAT-016 room options', () => {
  it('onAuth accepts valid ffa options and missing options', () => {
    const room = new ArenaRoom();
    expect(room.onAuth(NO_AUTH_CLIENT, { mode: 'ffa' })).toBe(true);
    expect(room.onAuth(NO_AUTH_CLIENT, undefined)).toBe(true);
    expect(room.onAuth(NO_AUTH_CLIENT, {})).toBe(true);
    expect(room.onAuth(NO_AUTH_CLIENT, { mode: 'squads', teamCount: 2 })).toBe(
      true,
    );
  });

  it('onAuth rejects invalid mode, teamCount, username, and non-object options', () => {
    expect(authError({ mode: 'x' }).message).toContain('invalid_mode');
    for (const teamCount of [1, 6, 2.5]) {
      expect(authError({ mode: 'ffa', teamCount }).message).toContain(
        'invalid_team_count',
      );
    }
    for (const options of [
      { mode: 'squads' },
      { mode: 'squads', teamCount: 0 },
      { mode: 'squads', teamCount: 6 },
      { mode: 'squads', teamCount: 2.5 },
      { mode: 'squads', teamCount: '2' },
    ]) {
      expect(authError(options).message).toContain('invalid_team_count');
    }
    expect(authError({ mode: 'ffa', username: 42 }).message).toContain(
      'invalid_username',
    );
    expect(authError([]).message).toContain('invalid_room_options');
    expect(authError('ffa').message).toContain('invalid_room_options');
  });

  it('onAuth accepts any options for the test-room name', () => {
    const room = new ArenaRoom();
    room.roomName = TEST_ROOM_NAME;
    expect(room.onAuth(NO_AUTH_CLIENT, { mode: 'bogus' })).toBe(true);
    expect(room.onAuth(NO_AUTH_CLIENT, [])).toBe(true);
  });
});

describe('FEAT-016 room code allocation', () => {
  const ROOM_CODE_PATTERN = /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6}$/;

  it('onCreate assigns a valid six-character room code as the roomId', async () => {
    const room = track(new ArenaRoom());
    await room.onCreate({ mode: 'ffa' });
    expect(room.roomId).toMatch(ROOM_CODE_PATTERN);
  });

  it('retries past taken candidates and returns the first free code', async () => {
    const candidates = ['AAAAAA', 'BBBBBB', 'CCCCCC'];
    const makeCandidate = vi.fn(() => candidates.shift() ?? 'ZZZZZZ');
    const isTaken = vi.fn(async (code: string) => code === 'AAAAAA');

    const code = await allocateUniqueRoomCode(makeCandidate, isTaken);

    expect(code).toBe('BBBBBB');
    expect(makeCandidate).toHaveBeenCalledTimes(2);
    expect(isTaken).toHaveBeenCalledTimes(2);
  });

  it('returns null after exhausting the attempt budget', async () => {
    const makeCandidate = vi.fn(() => 'AAAAAA');
    const isTaken = vi.fn(async () => true);

    const code = await allocateUniqueRoomCode(makeCandidate, isTaken);

    expect(code).toBeNull();
    expect(makeCandidate).toHaveBeenCalledTimes(ROOM_CODE_MAX_ATTEMPTS);
    expect(isTaken).toHaveBeenCalledTimes(ROOM_CODE_MAX_ATTEMPTS);
  });

  it('treats a lookup failure as a free code', async () => {
    const isTaken = vi.fn(async () => {
      throw new Error('listing unavailable');
    });

    const code = await allocateUniqueRoomCode(() => 'AAAAAA', isTaken);

    expect(code).toBe('AAAAAA');
    expect(isTaken).toHaveBeenCalledTimes(1);
  });
});
