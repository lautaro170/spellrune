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
    visionMultiplier: t.number().view(),
    alive: t.boolean().view(),
    spawned: t.boolean().view(),
    username: t.string().view(),
    overloaded: t.boolean().view(),
    lmbSpellId: t.string().view(),
    rmbSpellId: t.string().view(),
    lmbReadyAt: t.number().view(),
    rmbReadyAt: t.number().view(),
    lmbCooldownSec: t.number().view(),
    rmbCooldownSec: t.number().view(),
    rune0: t.string().view(),
    rune1: t.string().view(),
    rune2: t.string().view(),
    rune3: t.string().view(),
    respawnAt: t.number().view(),
    protectedUntil: t.number().view(),
    dashRemaining: t.number().view(),
    dashDirX: t.number().view(),
    dashDirY: t.number().view(),
    lastProcessedSeq: t.int32().view(),
    stonesMask: t.uint8().view(),
    teamId: t.uint8().view(),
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

export const MobSchema = schema(
  {
    kind: t.string().view(),
    x: t.number().view(),
    y: t.number().view(),
    hp: t.number().view(),
    maxHp: t.number().view(),
    radius: t.number().view(),
    alive: t.boolean().view(),
    state: t.string().view(),
    telegraphKind: t.string().view(),
    telegraphUntil: t.number().view(),
    targetId: t.int32().view(),
  },
  'MobSchema',
);
export type MobSchema = SchemaType<typeof MobSchema>;

export const WallSchema = schema(
  {
    ownerId: t.int32().view(),
    x: t.number().view(),
    y: t.number().view(),
    rotation: t.number().view(),
    expiresAt: t.number().view(),
  },
  'WallSchema',
);
export type WallSchema = SchemaType<typeof WallSchema>;

export const DropSchema = schema(
  {
    kind: t.string().view(),
    x: t.number().view(),
    y: t.number().view(),
    radius: t.number().view(),
    runeId: t.string().view(),
    stoneId: t.string().view(),
    expiresAt: t.number().view(),
  },
  'DropSchema',
);
export type DropSchema = SchemaType<typeof DropSchema>;

export const PuddleSchema = schema(
  {
    ownerId: t.int32().view(),
    x: t.number().view(),
    y: t.number().view(),
    radius: t.number().view(),
    ticksDone: t.uint8().view(),
    maxTicks: t.uint8().view(),
  },
  'PuddleSchema',
);
export type PuddleSchema = SchemaType<typeof PuddleSchema>;

export const CinderFieldSchema = schema(
  {
    ownerId: t.int32().view(),
    x: t.number().view(),
    y: t.number().view(),
    radius: t.number().view(),
    ticksDone: t.uint8().view(),
    maxTicks: t.uint8().view(),
    expiresAt: t.number().view(),
  },
  'CinderFieldSchema',
);
export type CinderFieldSchema = SchemaType<typeof CinderFieldSchema>;

export const CinderBlastSchema = schema(
  {
    x: t.number().view(),
    y: t.number().view(),
    radius: t.number().view(),
    startedAt: t.number().view(),
    expiresAt: t.number().view(),
  },
  'CinderBlastSchema',
);
export type CinderBlastSchema = SchemaType<typeof CinderBlastSchema>;

export const StompPulseSchema = schema(
  {
    x: t.number().view(),
    y: t.number().view(),
    radius: t.number().view(),
    startedAt: t.number().view(),
    expiresAt: t.number().view(),
  },
  'StompPulseSchema',
);
export type StompPulseSchema = SchemaType<typeof StompPulseSchema>;

export const FuseSchema = schema(
  {
    ownerId: t.int32().view(),
    targetId: t.int32().view(),
    detonateAt: t.number().view(),
  },
  'FuseSchema',
);
export type FuseSchema = SchemaType<typeof FuseSchema>;

export const HookSchema = schema(
  {
    ownerId: t.int32().view(),
    x: t.number().view(),
    y: t.number().view(),
  },
  'HookSchema',
);
export type HookSchema = SchemaType<typeof HookSchema>;

export const MobProjectileSchema = schema(
  {
    ownerMobId: t.int32().view(),
    x: t.number().view(),
    y: t.number().view(),
    radius: t.number().view(),
  },
  'MobProjectileSchema',
);
export type MobProjectileSchema = SchemaType<typeof MobProjectileSchema>;

/** Globally tracked Stone pieces (always synced, never AOI-filtered). */
export const StoneSchema = schema(
  {
    stoneId: t.string(),
    x: t.number(),
    y: t.number(),
    state: t.string(),
    holderId: t.int32(),
  },
  'StoneSchema',
);
export type StoneSchema = SchemaType<typeof StoneSchema>;

/**
 * Squad ally marker (FEAT-017). Synced to seats on the same team regardless
 * of AOI; never exposed to enemy teams or FFA seats.
 */
export const AllySchema = schema(
  {
    teamId: t.uint8().view(),
    x: t.number().view(),
    y: t.number().view(),
    alive: t.boolean().view(),
  },
  'AllySchema',
);
export type AllySchema = SchemaType<typeof AllySchema>;

/**
 * Lobby seat keyed by client sessionId. `teamId` of 255 means "no team".
 * Always synced so every client can render the lobby roster.
 */
export const SeatSchema = schema(
  {
    username: t.string(),
    teamId: t.uint8(),
  },
  'SeatSchema',
);
export type SeatSchema = SchemaType<typeof SeatSchema>;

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
    ascensionHolderId: t.int32(),
    ascensionEndsAt: t.number(),
    archonWarning: t.boolean(),
    mode: t.string(),
    teamCount: t.uint8(),
    ownerSeatKey: t.string(),
    winnerTeamId: t.int32(),
    seats: t.map(SeatSchema),
    players: t.map(PlayerSchema).view(),
    allies: t.map(AllySchema).view(),
    projectiles: t.map(ProjectileSchema).view(),
    mobs: t.map(MobSchema).view(),
    walls: t.map(WallSchema).view(),
    drops: t.map(DropSchema).view(),
    puddles: t.map(PuddleSchema).view(),
    cinderFields: t.map(CinderFieldSchema).view(),
    cinderBlasts: t.map(CinderBlastSchema).view(),
    stompPulses: t.map(StompPulseSchema).view(),
    fuses: t.map(FuseSchema).view(),
    hooks: t.map(HookSchema).view(),
    mobProjectiles: t.map(MobProjectileSchema).view(),
    stones: t.array(StoneSchema),
  },
  'ArenaState',
);

export type ArenaState = SchemaType<typeof ArenaState>;
