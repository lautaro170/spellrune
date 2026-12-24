import { describe, expect, it } from 'vitest';
import {
  INVALID_ROOM_CODE_ERROR,
  formatLobbySeats,
  formatSquadSeats,
  groupLobbyTeams,
  isRoomOwner,
  lobbyStatusText,
  mapJoinError,
} from './lobby.js';

describe('mapJoinError', () => {
  it('maps known join failures to friendly messages', () => {
    expect(mapJoinError(new Error('Room is FULL'))).toBe('Room is full');
    expect(mapJoinError(new Error('room "ABC123" is locked'))).toBe('Room is full');
    expect(mapJoinError(new Error('Room not found'))).toBe('Room not found');
    expect(mapJoinError(new Error('room was disposed'))).toBe('Room not found');
    expect(mapJoinError({ code: 404 })).toBe('Room not found');
    expect(mapJoinError({ code: 522 })).toBe('Room not found');
  });

  it('falls back for unknown or non-object errors', () => {
    expect(mapJoinError(new Error('boom'))).toBe(
      'Connection failed — is the server running?',
    );
    expect(mapJoinError('oops')).toBe(
      'Connection failed — is the server running?',
    );
    expect(mapJoinError(null)).toBe(
      'Connection failed — is the server running?',
    );
    expect(mapJoinError(undefined)).toBe(
      'Connection failed — is the server running?',
    );
    expect(mapJoinError({ message: 42, code: '404' })).toBe(
      'Connection failed — is the server running?',
    );
  });

  it('exposes a stable invalid-code message', () => {
    expect(INVALID_ROOM_CODE_ERROR).toBe('Enter a valid 6-character room code');
  });
});

describe('formatLobbySeats', () => {
  it('sorts by key without mutating the input', () => {
    const entries = [
      { key: 'seat-2', username: 'Zed' },
      { key: 'seat-0', username: 'Ada' },
      { key: 'seat-1', username: 'Bo' },
    ];
    expect(formatLobbySeats(entries)).toEqual(['Ada', 'Bo', 'Zed']);
    expect(entries.map((entry) => entry.key)).toEqual([
      'seat-2',
      'seat-0',
      'seat-1',
    ]);
  });

  it('orders numeric seat keys numerically across digit-width boundaries', () => {
    const entries = [
      { key: '10', username: 'Ten' },
      { key: '2', username: 'Two' },
      { key: '1', username: 'One' },
    ];
    expect(formatLobbySeats(entries)).toEqual(['One', 'Two', 'Ten']);
  });

  it('uses "Player" for blank or whitespace-only names and trims names', () => {
    expect(
      formatLobbySeats([
        { key: '2', username: '   ' },
        { key: '1', username: '  Ada  ' },
        { key: '3', username: '' },
      ]),
    ).toEqual(['Ada', 'Player', 'Player']);
    expect(formatLobbySeats([])).toEqual([]);
  });

  it('marks the owner seat when an owner seat key is supplied', () => {
    const entries = [
      { key: '2', username: 'Zed' },
      { key: '1', username: 'Ada' },
    ];
    expect(formatLobbySeats(entries, '2')).toEqual(['Ada', 'Zed (Owner)']);
    expect(formatLobbySeats(entries, '')).toEqual(['Ada', 'Zed']);
    expect(formatLobbySeats(entries, 'missing')).toEqual(['Ada', 'Zed']);
  });
});

describe('formatSquadSeats', () => {
  it('sorts numeric seat keys and prefixes valid team labels without mutating input', () => {
    const entries = [
      { key: '10', username: 'Ten', teamId: 1 },
      { key: '2', username: 'Ada', teamId: 0 },
      { key: '1', username: 'One', teamId: 1 },
    ];
    expect(formatSquadSeats(entries)).toEqual([
      'Team B · One',
      'Team A · Ada',
      'Team B · Ten',
    ]);
    expect(entries.map((entry) => entry.key)).toEqual(['10', '2', '1']);
  });

  it('falls back to "Player" for blank names and omits prefixes for missing or invalid teams', () => {
    expect(
      formatSquadSeats([
        { key: '3', username: '   ', teamId: 1 },
        { key: '1', username: '  Ada  ', teamId: 0 },
        { key: '2', username: 'Bo' },
        { key: '4', username: 'Cy', teamId: 255 },
      ]),
    ).toEqual(['Team A · Ada', 'Bo', 'Team B · Player', 'Cy']);
    expect(formatSquadSeats([])).toEqual([]);
  });
});

describe('isRoomOwner', () => {
  it('is true only when the local seat key matches the owner seat key', () => {
    expect(isRoomOwner('seat-1', 'seat-1')).toBe(true);
    expect(isRoomOwner('seat-1', 'seat-2')).toBe(false);
    expect(isRoomOwner(null, 'seat-1')).toBe(false);
    expect(isRoomOwner(null, '')).toBe(false);
  });
});

describe('groupLobbyTeams', () => {
  it('returns every team box in order, including empty teams', () => {
    const boxes = groupLobbyTeams(
      [
        { key: '3', username: 'Cy', teamId: 1 },
        { key: '1', username: 'Ada', teamId: 0 },
        { key: '2', username: 'Bo', teamId: 0 },
      ],
      3,
      '1',
      '2',
    );
    expect(boxes.map((box) => ({ id: box.teamId, label: box.label }))).toEqual([
      { id: 0, label: 'Team A' },
      { id: 1, label: 'Team B' },
      { id: 2, label: 'Team C' },
    ]);
    expect(
      boxes.map((box) => box.members.map((member) => member.name)),
    ).toEqual([['Ada', 'Bo'], ['Cy'], []]);
  });

  it('orders members by seat key, falls back to Player, and sets owner/own flags', () => {
    const boxes = groupLobbyTeams(
      [
        { key: '10', username: 'Ten', teamId: 1 },
        { key: '2', username: '  Ada  ', teamId: 1 },
        { key: '1', username: '   ', teamId: 1 },
        { key: '3', username: 'Solo', teamId: 255 },
        { key: '4', username: 'NoTeam' },
      ],
      2,
      '2',
      '10',
    );
    expect(boxes[1]?.members).toEqual([
      { key: '1', name: 'Player', isOwner: false, isOwn: false },
      { key: '2', name: 'Ada', isOwner: true, isOwn: false },
      { key: '10', name: 'Ten', isOwner: false, isOwn: true },
    ]);
    expect(boxes[0]?.members).toEqual([]);
  });

  it('clamps invalid team counts and ignores out-of-range team ids', () => {
    expect(groupLobbyTeams([{ key: '1', username: 'Ada', teamId: 0 }], 0, '', null)).toEqual([]);
    expect(groupLobbyTeams([], 2.5, '', null)).toEqual([]);
    const boxes = groupLobbyTeams(
      [{ key: '1', username: 'Ada', teamId: 5 }],
      2,
      '',
      null,
    );
    expect(boxes).toHaveLength(2);
    expect(boxes[1]?.members).toEqual([]);
  });
});

describe('lobbyStatusText', () => {
  it('describes waiting, countdown, and ended phases', () => {
    expect(lobbyStatusText('waiting', 3, 0)).toBe(
      'Waiting for owner to start (3/10)',
    );
    expect(lobbyStatusText('countdown', 4, 2.2)).toBe(
      'Starting in 3s (4/10)',
    );
    expect(lobbyStatusText('countdown', 4, -1)).toBe('Starting in 0s (4/10)');
    expect(lobbyStatusText('ended', 10, 0)).toBe('Match ended');
  });

  it('returns an empty string for other phases', () => {
    expect(lobbyStatusText('playing', 10, 0)).toBe('');
    expect(lobbyStatusText('', 0, 0)).toBe('');
  });
});
