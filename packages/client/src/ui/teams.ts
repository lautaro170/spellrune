export const MAX_TEAMS = 5;

export const TEAM_LETTERS = ['A', 'B', 'C', 'D', 'E'] as const;

export const TEAM_COLORS = [
  0x3b82f6, 0xef4444, 0x22c55e, 0xeab308, 0xa855f7,
] as const;

export const NO_TEAM = 255;

function isValidTeamIndex(teamId: number): boolean {
  return (
    Number.isInteger(teamId) && teamId >= 0 && teamId < TEAM_LETTERS.length
  );
}

/** Human-facing name ("Team A") for a valid team id, or '' when unassigned. */
export function teamLabel(teamId: number): string {
  if (!isValidTeamIndex(teamId)) return '';
  const letter = TEAM_LETTERS[teamId];
  return letter === undefined ? '' : `Team ${letter}`;
}

/** Numeric colour for a valid team id, or null when unassigned. */
export function teamColor(teamId: number): number | null {
  if (!isValidTeamIndex(teamId)) return null;
  const color = TEAM_COLORS[teamId];
  return color === undefined ? null : color;
}

/** CSS hex colour (`#rrggbb`) for a valid team id, or '' when unassigned. */
export function teamColorCss(teamId: number): string {
  const color = teamColor(teamId);
  return color === null ? '' : `#${color.toString(16).padStart(6, '0')}`;
}
