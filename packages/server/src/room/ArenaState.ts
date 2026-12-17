import { schema, t, type SchemaType } from '@colyseus/schema';

/**
 * Transport-only projection of the arena. Game rules live in the pure
 * simulation; this schema only carries fields that clients render.
 */
export const ArenaState = schema(
  {
    tick: t.uint32(),
    simulationTime: t.number(),
    phase: t.string(),
    connectedPlayers: t.uint8(),
  },
  'ArenaState',
);

export type ArenaState = SchemaType<typeof ArenaState>;
