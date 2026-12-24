import type {
  RenderCinderBlast,
  RenderCinderField,
  RenderDrop,
  RenderExtras,
  RenderFuse,
  RenderHook,
  RenderMob,
  RenderMobProjectile,
  RenderPlayer,
  RenderProjectile,
  RenderPuddle,
  RenderStompPulse,
  RenderStone,
  RenderWall,
} from '../render/scene.js';
import { velocityAngle } from '../render/projectileShapes.js';

export const INTERPOLATION_DELAY_SEC = 0.1;
// Own projectiles render from the latest snapshot and extrapolate forward by at
// most roughly one 20 Hz patch interval, so they never overshoot a wall/expiry
// by more than ~0.06 s of travel before the next authoritative patch arrives.
export const OWN_PROJECTILE_MAX_EXTRAPOLATION_SEC = 0.06;

export interface ClientMap<T> {
  forEach(callback: (value: T, key: string) => void): void;
}

export interface ClientPlayerState {
  readonly sessionId: string;
  readonly x: number;
  readonly y: number;
  readonly aimAngle: number;
  readonly hp: number;
  readonly maxHp: number;
  readonly stamina: number;
  readonly maxStamina: number;
  readonly visionMultiplier: number;
  readonly alive: boolean;
  readonly spawned: boolean;
  readonly username: string;
  readonly overloaded: boolean;
  readonly lmbSpellId: string;
  readonly rmbSpellId: string;
  readonly lmbReadyAt: number;
  readonly rmbReadyAt: number;
  readonly lmbCooldownSec: number;
  readonly rmbCooldownSec: number;
  readonly rune0: string;
  readonly rune1: string;
  readonly rune2: string;
  readonly rune3: string;
  readonly respawnAt: number;
  readonly protectedUntil: number;
  readonly lastProcessedSeq: number;
  readonly stonesMask: number;
  readonly dashRemaining: number;
  readonly dashDirX: number;
  readonly dashDirY: number;
  // Optional so legacy fixtures still type-check; absent maps to team 255.
  readonly teamId?: number;
}

export interface ClientProjectileState {
  readonly ownerId: number;
  readonly spellId: string;
  readonly x: number;
  readonly y: number;
  readonly vx: number;
  readonly vy: number;
  readonly radius: number;
}

export interface ClientMobState {
  readonly kind: string;
  readonly x: number;
  readonly y: number;
  readonly hp: number;
  readonly maxHp: number;
  readonly radius: number;
  readonly alive: boolean;
  readonly state: string;
  readonly telegraphUntil: number;
}

export interface ClientWallState {
  readonly x: number;
  readonly y: number;
  readonly rotation: number;
}

export interface ClientDropState {
  readonly kind: string;
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly runeId: string;
}

export interface ClientPuddleState {
  readonly x: number;
  readonly y: number;
  readonly radius: number;
}

export interface ClientCinderFieldState {
  readonly ownerId: number;
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly ticksDone: number;
  readonly maxTicks: number;
  readonly expiresAt: number;
}

export interface ClientCinderBlastState {
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly startedAt: number;
  readonly expiresAt: number;
}

export interface ClientStompPulseState {
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly startedAt: number;
  readonly expiresAt: number;
}

export interface ClientFuseState {
  readonly targetId: number;
}

export interface ClientHookState {
  readonly x: number;
  readonly y: number;
}

export interface ClientMobProjectileState {
  readonly x: number;
  readonly y: number;
  readonly radius: number;
}

export interface ClientStoneState {
  readonly stoneId: string;
  readonly x: number;
  readonly y: number;
  readonly state: string;
  readonly holderId: number;
}

export interface ClientSeatState {
  readonly username: string;
  readonly teamId: number;
}

export interface ClientAllyState {
  readonly teamId: number;
  readonly x: number;
  readonly y: number;
  readonly alive: boolean;
}

export interface ClientState {
  readonly tick: number;
  readonly simulationTime: number;
  readonly phase: string;
  readonly connectedPlayers: number;
  readonly countdownSecondsLeft: number;
  readonly winnerId: number;
  readonly endReason: string;
  readonly ascensionHolderId: number;
  readonly ascensionEndsAt: number;
  readonly archonWarning: boolean;
  // Colyseus schema v5 omits `.view()`-filtered maps from the decoded state
  // until an entity becomes view-visible; in the lobby every entity map is
  // absent. Global fields (seats, stones, scalars) are always present.
  readonly players?: ClientMap<ClientPlayerState>;
  readonly projectiles?: ClientMap<ClientProjectileState>;
  readonly mobs?: ClientMap<ClientMobState>;
  readonly walls?: ClientMap<ClientWallState>;
  readonly drops?: ClientMap<ClientDropState>;
  readonly puddles?: ClientMap<ClientPuddleState>;
  readonly cinderFields?: ClientMap<ClientCinderFieldState>;
  readonly cinderBlasts?: ClientMap<ClientCinderBlastState>;
  readonly stompPulses?: ClientMap<ClientStompPulseState>;
  readonly fuses?: ClientMap<ClientFuseState>;
  readonly hooks?: ClientMap<ClientHookState>;
  readonly mobProjectiles?: ClientMap<ClientMobProjectileState>;
  readonly stones: { forEach(callback: (value: ClientStoneState) => void): void };
  // Optional so legacy fixtures still type-check; absent until the lobby
  // schema is synced.
  readonly seats?: ClientMap<ClientSeatState>;
  // Allies are a server-filtered view of own-team players; optional for legacy
  // fixtures.
  readonly allies?: ClientMap<ClientAllyState>;
  readonly mode?: string;
  readonly teamCount?: number;
  readonly winnerTeamId?: number;
  // Non-sensitive seat key of the current room owner ('' when none); optional
  // so legacy fixtures still type-check.
  readonly ownerSeatKey?: string;
}

export interface PlayerSample {
  readonly x: number;
  readonly y: number;
  readonly hp: number;
  readonly maxHp: number;
  readonly alive: boolean;
  /** Absent maps to team 255 (no team), which renders as FFA. */
  readonly teamId?: number;
}

export interface ProjectileSample {
  readonly x: number;
  readonly y: number;
  readonly spellId: string;
  readonly radius: number;
  readonly angle: number;
  // Optional so legacy fixtures still type-check; a missing ownerId means the
  // projectile is never treated as the local player's own.
  readonly ownerId?: number;
  readonly vx?: number;
  readonly vy?: number;
}

export interface StateSnapshot {
  readonly tick: number;
  readonly simulationTime: number;
  readonly players: ReadonlyMap<string, PlayerSample>;
  readonly projectiles: ReadonlyMap<string, ProjectileSample>;
  readonly extras?: RenderExtras;
}

const EMPTY_EXTRAS: RenderExtras = {
  mobs: [],
  walls: [],
  drops: [],
  puddles: [],
  cinderFields: [],
  cinderBlasts: [],
  stompPulses: [],
  stones: [],
  fuses: [],
  hooks: [],
  mobProjectiles: [],
};

export function findLocalPlayer(
  state: ClientState,
  sessionId: string,
): { key: string; player: ClientPlayerState } | null {
  let result: { key: string; player: ClientPlayerState } | null = null;
  state.players?.forEach((player, key) => {
    if (player.sessionId === sessionId) {
      result = { key, player };
    }
  });
  return result;
}

export function extractSnapshot(state: ClientState): StateSnapshot {
  const players = new Map<string, PlayerSample>();
  state.players?.forEach((player, key) => {
    players.set(key, {
      x: player.x,
      y: player.y,
      hp: player.hp,
      maxHp: player.maxHp,
      alive: player.alive,
      teamId: player.teamId ?? 255,
    });
  });

  const projectiles = new Map<string, ProjectileSample>();
  state.projectiles?.forEach((projectile, key) => {
    projectiles.set(key, {
      x: projectile.x,
      y: projectile.y,
      spellId: projectile.spellId,
      radius: projectile.radius,
      angle: velocityAngle(projectile.vx, projectile.vy),
      ownerId: projectile.ownerId,
      vx: projectile.vx,
      vy: projectile.vy,
    });
  });

  const mobs: RenderMob[] = [];
  state.mobs?.forEach((mob, key) => {
    mobs.push({
      id: key,
      kind: mob.kind,
      x: mob.x,
      y: mob.y,
      hp: mob.hp,
      maxHp: mob.maxHp,
      radius: mob.radius,
      alive: mob.alive,
      state: mob.state,
      telegraphUntil: mob.telegraphUntil,
    });
  });
  const walls: RenderWall[] = [];
  state.walls?.forEach((wall) => {
    walls.push({ x: wall.x, y: wall.y, rotation: wall.rotation });
  });
  const drops: RenderDrop[] = [];
  state.drops?.forEach((drop) => {
    drops.push({
      kind: drop.kind,
      x: drop.x,
      y: drop.y,
      radius: drop.radius,
      runeId: drop.runeId ?? '',
    });
  });
  const puddles: RenderPuddle[] = [];
  state.puddles?.forEach((puddle) => {
    puddles.push({ x: puddle.x, y: puddle.y, radius: puddle.radius });
  });
  const cinderFields: RenderCinderField[] = [];
  state.cinderFields?.forEach((field) => {
    cinderFields.push({
      x: field.x,
      y: field.y,
      radius: field.radius,
      expiresAt: field.expiresAt,
    });
  });
  const cinderBlasts: RenderCinderBlast[] = [];
  state.cinderBlasts?.forEach((blast) => {
    cinderBlasts.push({
      x: blast.x,
      y: blast.y,
      radius: blast.radius,
      startedAt: blast.startedAt,
      expiresAt: blast.expiresAt,
    });
  });
  const stompPulses: RenderStompPulse[] = [];
  state.stompPulses?.forEach((pulse) => {
    stompPulses.push({
      x: pulse.x,
      y: pulse.y,
      radius: pulse.radius,
      startedAt: pulse.startedAt,
      expiresAt: pulse.expiresAt,
    });
  });
  const stones: RenderStone[] = [];
  state.stones?.forEach((stone) => {
    stones.push({
      stoneId: stone.stoneId,
      x: stone.x,
      y: stone.y,
      state: stone.state,
    });
  });
  const fuses: RenderFuse[] = [];
  state.fuses?.forEach((fuse) => {
    fuses.push({ targetId: fuse.targetId });
  });
  const hooks: RenderHook[] = [];
  state.hooks?.forEach((hook) => {
    hooks.push({ x: hook.x, y: hook.y });
  });
  const mobProjectiles: RenderMobProjectile[] = [];
  state.mobProjectiles?.forEach((projectile) => {
    mobProjectiles.push({
      x: projectile.x,
      y: projectile.y,
      radius: projectile.radius,
    });
  });

  return {
    tick: state.tick,
    simulationTime: state.simulationTime,
    players,
    projectiles,
    extras: {
      mobs,
      walls,
      drops,
      puddles,
      cinderFields,
      cinderBlasts,
      stompPulses,
      stones,
      fuses,
      hooks,
      mobProjectiles,
    },
  };
}

/**
 * Tick-stamped snapshot buffer for remote entities. Rendering samples this
 * buffer at latestTime - INTERPOLATION_DELAY_SEC; the local player is never
 * sampled from here.
 */
export class InterpolationBuffer {
  private readonly snapshots: StateSnapshot[] = [];

  constructor(private readonly maxSnapshots = 20) {}

  push(snapshot: StateSnapshot): void {
    this.snapshots.push(snapshot);
    while (this.snapshots.length > this.maxSnapshots) {
      this.snapshots.shift();
    }
  }

  get latest(): StateSnapshot | null {
    return this.snapshots[this.snapshots.length - 1] ?? null;
  }

  clear(): void {
    this.snapshots.length = 0;
  }

  sample(
    localPlayerKey: string | null,
    renderSimulationTime?: number,
  ): {
    players: RenderPlayer[];
    projectiles: RenderProjectile[];
    extras: RenderExtras;
  } {
    const latest = this.latest;
    if (latest === null) {
      return { players: [], projectiles: [], extras: EMPTY_EXTRAS };
    }
    const localOwnerId =
      localPlayerKey !== null && /^\d+$/.test(localPlayerKey)
        ? Number(localPlayerKey)
        : null;
    const extrapolation =
      localOwnerId !== null &&
      renderSimulationTime !== undefined &&
      Number.isFinite(renderSimulationTime)
        ? Math.min(
            OWN_PROJECTILE_MAX_EXTRAPOLATION_SEC,
            Math.max(0, renderSimulationTime - latest.simulationTime),
          )
        : 0;
    const renderTime = latest.simulationTime - INTERPOLATION_DELAY_SEC;
    let older = this.snapshots[0] ?? latest;
    let newer = latest;
    for (let index = 0; index < this.snapshots.length - 1; index += 1) {
      const a = this.snapshots[index];
      const b = this.snapshots[index + 1];
      if (a === undefined || b === undefined) continue;
      if (a.simulationTime <= renderTime && renderTime <= b.simulationTime) {
        older = a;
        newer = b;
        break;
      }
    }
    if (renderTime < (this.snapshots[0]?.simulationTime ?? renderTime) - 1e-9) {
      older = this.snapshots[0] ?? latest;
      newer = older;
    }

    const span = newer.simulationTime - older.simulationTime;
    const alpha = span > 1e-9 ? (renderTime - older.simulationTime) / span : 1;
    const clampedAlpha = Math.max(0, Math.min(1, alpha));

    const players: RenderPlayer[] = [];
    for (const [key, newerSample] of newer.players) {
      if (key === localPlayerKey || newerSample === undefined) continue;
      const olderSample = older.players.get(key);
      const x =
        olderSample === undefined
          ? newerSample.x
          : olderSample.x + (newerSample.x - olderSample.x) * clampedAlpha;
      const y =
        olderSample === undefined
          ? newerSample.y
          : olderSample.y + (newerSample.y - olderSample.y) * clampedAlpha;
      players.push({
        sessionId:
          // The visible session id is filled by the caller map; using the map
          // key keeps interpolation independent of schema visibility.
          key,
        x,
        y,
        hp: newerSample.hp,
        maxHp: newerSample.maxHp,
        alive: newerSample.alive,
        local: false,
        teamId: newerSample.teamId ?? 255,
      });
    }

    const projectiles: RenderProjectile[] = [];
    for (const [key, latestSample] of latest.projectiles) {
      if (latestSample === undefined) continue;
      if (localOwnerId === null || latestSample.ownerId !== localOwnerId) {
        continue;
      }
      projectiles.push({
        id: key,
        x: latestSample.x + (latestSample.vx ?? 0) * extrapolation,
        y: latestSample.y + (latestSample.vy ?? 0) * extrapolation,
        spellId: latestSample.spellId,
        radius: latestSample.radius,
        angle: latestSample.angle,
      });
    }
    for (const [key, newerSample] of newer.projectiles) {
      if (newerSample === undefined) continue;
      if (localOwnerId !== null && newerSample.ownerId === localOwnerId) {
        continue;
      }
      const olderSample = older.projectiles.get(key);
      const x =
        olderSample === undefined
          ? newerSample.x
          : olderSample.x + (newerSample.x - olderSample.x) * clampedAlpha;
      const y =
        olderSample === undefined
          ? newerSample.y
          : olderSample.y + (newerSample.y - olderSample.y) * clampedAlpha;
      projectiles.push({
        id: key,
        x,
        y,
        spellId: newerSample.spellId,
        radius: newerSample.radius,
        angle: newerSample.angle,
      });
    }

    return {
      players,
      projectiles,
      extras: latest.extras ?? EMPTY_EXTRAS,
    };
  }
}
