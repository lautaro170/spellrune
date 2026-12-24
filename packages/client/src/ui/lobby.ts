import { MAX_PLAYERS } from '@spellrune/shared';
import { teamLabel } from './teams.js';

export const INVALID_ROOM_CODE_ERROR = 'Enter a valid 6-character room code';

/**
 * Maps a join-room failure (Colyseus error or generic thrown value) onto a
 * short user-facing message. Unknown shapes fall through to a connection hint.
 */
export function mapJoinError(error: unknown): string {
  const record =
    typeof error === 'object' && error !== null
      ? (error as { message?: unknown; code?: unknown })
      : {};
  const message =
    typeof record.message === 'string' ? record.message.toLowerCase() : '';
  const code = record.code;
  if (message.includes('full')) {
    return 'Room is full';
  }
  if (
    message.includes('not found') ||
    message.includes('disposed') ||
    code === 404 ||
    code === 522
  ) {
    return 'Room not found';
  }
  if (message.includes('locked')) {
    return 'Room is full';
  }
  return 'Connection failed — is the server running?';
}

export interface LobbySeatEntry {
  readonly key: string;
  readonly username: string;
  readonly teamId?: number;
}

const NUMERIC_KEY = /^\d+$/;

function compareSeatKeys(a: string, b: string): number {
  if (NUMERIC_KEY.test(a) && NUMERIC_KEY.test(b)) {
    const diff = Number(a) - Number(b);
    if (diff !== 0) return diff;
  }
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Orders seats by their key and substitutes a fallback for blank names. */
export function formatLobbySeats(entries: readonly LobbySeatEntry[]): string[] {
  return [...entries]
    .sort((a, b) => compareSeatKeys(a.key, b.key))
    .map((entry) => {
      const trimmed = entry.username.trim();
      return trimmed === '' ? 'Player' : trimmed;
    });
}

/**
 * Orders seats like formatLobbySeats but prefixes each player with their team
 * label when the seat carries a valid team id.
 */
export function formatSquadSeats(entries: readonly LobbySeatEntry[]): string[] {
  return [...entries]
    .sort((a, b) => compareSeatKeys(a.key, b.key))
    .map((entry) => {
      const trimmed = entry.username.trim();
      const name = trimmed === '' ? 'Player' : trimmed;
      const label = entry.teamId === undefined ? '' : teamLabel(entry.teamId);
      return label === '' ? name : `${label} · ${name}`;
    });
}

export function lobbyStatusText(
  phase: string,
  seatedCount: number,
  countdownSecondsLeft: number,
): string {
  if (phase === 'waiting') {
    return `Waiting for players (${seatedCount}/${MAX_PLAYERS})`;
  }
  if (phase === 'countdown') {
    return `Starting in ${Math.max(0, Math.ceil(countdownSecondsLeft))}s (${seatedCount}/${MAX_PLAYERS})`;
  }
  if (phase === 'ended') {
    return 'Match ended';
  }
  return '';
}
