import { describe, expect, it } from 'vitest';
import {
  INVALID_ROOM_CODE_ERROR,
  formatLobbySeats,
  formatSquadSeats,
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

describe('lobbyStatusText', () => {
  it('describes waiting, countdown, and ended phases', () => {
    expect(lobbyStatusText('waiting', 3, 0)).toBe(
      'Waiting for players (3/10)',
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
