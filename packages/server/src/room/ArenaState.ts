import { schema, t, type SchemaType } from '@colyseus/schema';

/**
 * Per-entity fields are marked `.view()`. ArenaRoom adds a schema instance to
 * a client's StateView only while the entity is inside that client's AOI, so
 * filtered entities are never serialized to that client.
 */
export const PlayerSchema = schema(
  {
    sessionId: t.string().view(),
    x: t.number().view(),
    y: t.number().view(),
    aimAngle: t.number().view(),
    hp: t.number().view(),
    maxHp: t.number().view(),
    stamina: t.number().view(),
    maxStamina: t.number().view(),
    alive: t.boolean().view(),
    overloaded: t.boolean().view(),
    lmbSpellId: t.string().view(),
    respawnAt: t.number().view(),
    protectedUntil: t.number().view(),
    lastProcessedSeq: t.int32().view(),
    stonesMask: t.uint8().view(),
  },
  'PlayerSchema',
);
export type PlayerSchema = SchemaType<typeof PlayerSchema>;

export const ProjectileSchema = schema(
  {
    ownerId: t.int32().view(),
    spellId: t.string().view(),
    x: t.number().view(),
    y: t.number().view(),
    vx: t.number().view(),
    vy: t.number().view(),
    damage: t.number().view(),
    radius: t.number().view(),
    distanceTraveled: t.number().view(),
  },
  'ProjectileSchema',
);
export type ProjectileSchema = SchemaType<typeof ProjectileSchema>;

/**
 * Transport-only projection of the arena. Global fields are shared with every
 * client; entity maps are filtered per client through StateView.
 */
export const ArenaState = schema(
  {
    tick: t.uint32(),
    simulationTime: t.number(),
    phase: t.string(),
    connectedPlayers: t.uint8(),
    countdownSecondsLeft: t.number(),
    winnerId: t.int32(),
    endReason: t.string(),
    players: t.map(PlayerSchema).view(),
    projectiles: t.map(ProjectileSchema).view(),
  },
  'ArenaState',
);

export type ArenaState = SchemaType<typeof ArenaState>;
