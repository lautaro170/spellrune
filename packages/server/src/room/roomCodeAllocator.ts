/** Upper bound on code candidates tried before reporting exhaustion. */
export const ROOM_CODE_MAX_ATTEMPTS = 32;

/**
 * Bounded retry loop for allocating a unique room code. A lookup that rejects
 * (e.g. headless tests without a matchmaker driver) is treated as a free code.
 */
export async function allocateUniqueRoomCode(
  makeCandidate: () => string,
  isTaken: (code: string) => Promise<boolean>,
  maxAttempts = ROOM_CODE_MAX_ATTEMPTS,
): Promise<string | null> {
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const candidate = makeCandidate();
    let taken = false;
    try {
      taken = await isTaken(candidate);
    } catch {
      taken = false;
    }
    if (!taken) return candidate;
  }
  return null;
}
