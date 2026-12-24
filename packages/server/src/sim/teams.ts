/**
 * Team id for a Squads seat (0..teamCount-1), or null in FFA. Teams never
 * change during a match, so effects may capture the owner's team at creation
 * time (FEAT-017).
 */
export type TeamId = number | null;

/**
 * Single hostility predicate (RULES §0, §8.5): two players are friendly only
 * when both carry the same non-null team id. `null` means FFA (or an
 * environment/mob source), which is never same-team, leaving all FFA
 * behaviour unchanged.
 */
export function isSameTeam(a: TeamId, b: TeamId): boolean {
  return a !== null && b !== null && a === b;
}
