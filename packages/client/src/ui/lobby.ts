import { MAX_PLAYERS } from '@spellrune/shared';
import { MAX_TEAMS, teamLabel } from './teams.js';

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

export interface LobbyTeamMember {
  readonly key: string;
  readonly name: string;
  readonly isOwner: boolean;
  readonly isOwn: boolean;
}

export interface LobbyTeamBox {
  readonly teamId: number;
  readonly label: string;
  readonly members: LobbyTeamMember[];
}

const NUMERIC_KEY = /^\d+$/;

function compareSeatKeys(a: string, b: string): number {
  if (NUMERIC_KEY.test(a) && NUMERIC_KEY.test(b)) {
    const diff = Number(a) - Number(b);
    if (diff !== 0) return diff;
  }
  return a < b ? -1 : a > b ? 1 : 0;
}

function displayName(username: string): string {
  const trimmed = username.trim();
  return trimmed === '' ? 'Player' : trimmed;
}

/**
 * Compares the local client's own seat key (from `welcome`) with the room's
 * synced `ownerSeatKey`. `ownSeatKey` is null until a non-empty key arrives.
 */
export function isRoomOwner(
  ownSeatKey: string | null,
  ownerSeatKey: string,
): boolean {
  return ownSeatKey !== null && ownerSeatKey === ownSeatKey;
}

/** Orders seats by their key and substitutes a fallback for blank names. */
export function formatLobbySeats(
  entries: readonly LobbySeatEntry[],
  ownerSeatKey = '',
): string[] {
  return [...entries]
    .sort((a, b) => compareSeatKeys(a.key, b.key))
    .map((entry) => {
      const name = displayName(entry.username);
      const isOwner = ownerSeatKey !== '' && entry.key === ownerSeatKey;
      return isOwner ? `${name} (Owner)` : name;
    });
}

/**
 * Orders seats like formatLobbySeats but prefixes each player with their team
 * label when the seat carries a valid team id.
 */
export function formatSquadSeats(
  entries: readonly LobbySeatEntry[],
  ownerSeatKey = '',
): string[] {
  return [...entries]
    .sort((a, b) => compareSeatKeys(a.key, b.key))
    .map((entry) => {
      const name = displayName(entry.username);
      const label = entry.teamId === undefined ? '' : teamLabel(entry.teamId);
      const isOwner = ownerSeatKey !== '' && entry.key === ownerSeatKey;
      const marked = isOwner ? `${name} (Owner)` : name;
      return label === '' ? marked : `${label} · ${marked}`;
    });
}

/**
 * Groups seated players into `teamCount` Squads team boxes (Team A–E). Members
 * are ordered deterministically by seat key; seats with an invalid/missing
 * team id are omitted. Empty boxes are still returned.
 */
export function groupLobbyTeams(
  entries: readonly LobbySeatEntry[],
  teamCount: number,
  ownerSeatKey: string,
  ownSeatKey: string | null,
): LobbyTeamBox[] {
  const count = Number.isInteger(teamCount)
    ? Math.max(0, Math.min(MAX_TEAMS, teamCount))
    : 0;
  const boxes: LobbyTeamBox[] = [];
  for (let teamId = 0; teamId < count; teamId += 1) {
    boxes.push({ teamId, label: teamLabel(teamId), members: [] });
  }
  const sorted = [...entries].sort((a, b) => compareSeatKeys(a.key, b.key));
  for (const entry of sorted) {
    const teamId = entry.teamId;
    if (teamId === undefined || !Number.isInteger(teamId)) {
      continue;
    }
    const box = boxes[teamId];
    if (box === undefined) {
      continue;
    }
    box.members.push({
      key: entry.key,
      name: displayName(entry.username),
      isOwner: ownerSeatKey !== '' && entry.key === ownerSeatKey,
      isOwn: ownSeatKey !== null && entry.key === ownSeatKey,
    });
  }
  return boxes;
}

export function lobbyStatusText(
  phase: string,
  seatedCount: number,
  countdownSecondsLeft: number,
): string {
  if (phase === 'waiting') {
    return `Waiting for owner to start (${seatedCount}/${MAX_PLAYERS})`;
  }
  if (phase === 'countdown') {
    return `Starting in ${Math.max(0, Math.ceil(countdownSecondsLeft))}s (${seatedCount}/${MAX_PLAYERS})`;
  }
  if (phase === 'ended') {
    return 'Match ended';
  }
  return '';
}
