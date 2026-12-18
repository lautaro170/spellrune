import type { Vec2 } from './types.js';

/**
 * Dedicated test room for the client `/test` route. All values in this module
 * are test-only and never used by normal arena matches.
 */
export const TEST_ROOM_NAME = 'arena-test';

export interface TestRoomConfig {
  /** Safe open-floor spawn for joining test players (near the centre). */
  readonly playerSpawn: Vec2;
  /** Safe open-floor spawn for the passive dummy enemy player. */
  readonly dummySpawn: Vec2;
  /** Synthetic session id for the dummy entity (never a real client). */
  readonly dummySessionId: string;
  readonly dummyName: string;
  /** Test-only high HP pool so damage can be observed without killing instantly. */
  readonly dummyMaxHp: number;
}

export const TEST_ROOM_CONFIG: TestRoomConfig = {
  playerSpawn: { x: 0, y: 0 },
  dummySpawn: { x: 220, y: 0 },
  dummySessionId: '__dummy__',
  dummyName: 'Dummy',
  dummyMaxHp: 1000,
};
