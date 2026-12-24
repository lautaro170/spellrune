import { describe, expect, it } from 'vitest';
import {
  MAX_TEAMS,
  NO_TEAM,
  TEAM_COLORS,
  TEAM_LETTERS,
  teamColor,
  teamColorCss,
  teamLabel,
} from './teams.js';

describe('team helpers', () => {
  it('maps valid team ids 0-4 to labels, colours, and hex strings', () => {
    expect(MAX_TEAMS).toBe(5);
    expect(TEAM_LETTERS).toEqual(['A', 'B', 'C', 'D', 'E']);
    expect(TEAM_COLORS).toHaveLength(MAX_TEAMS);
    expect(NO_TEAM).toBe(255);

    expect(TEAM_LETTERS.map((_, index) => teamLabel(index))).toEqual([
      'Team A',
      'Team B',
      'Team C',
      'Team D',
      'Team E',
    ]);
    expect(TEAM_COLORS.map((_, index) => teamColor(index))).toEqual([
      ...TEAM_COLORS,
    ]);
    expect(teamColorCss(0)).toBe('#3b82f6');
    expect(teamColorCss(1)).toBe('#ef4444');
    expect(teamColorCss(2)).toBe('#22c55e');
    expect(teamColorCss(3)).toBe('#eab308');
    expect(teamColorCss(4)).toBe('#a855f7');
  });

  it('treats NO_TEAM, out-of-range, negative, and non-integer ids as unassigned', () => {
    const invalid = [NO_TEAM, -1, 5, 42, 1.5, Number.NaN, Number.POSITIVE_INFINITY];
    for (const teamId of invalid) {
      expect(teamLabel(teamId)).toBe('');
      expect(teamColor(teamId)).toBeNull();
      expect(teamColorCss(teamId)).toBe('');
    }
  });

  it('keeps label and colour agreement for every valid id', () => {
    for (let teamId = 0; teamId < MAX_TEAMS; teamId += 1) {
      expect(teamLabel(teamId)).toBe(`Team ${TEAM_LETTERS[teamId]}`);
      expect(teamColor(teamId)).toBe(TEAM_COLORS[teamId]);
      expect(teamColorCss(teamId)).toBe(
        `#${(TEAM_COLORS[teamId] ?? 0).toString(16).padStart(6, '0')}`,
      );
    }
  });
});
