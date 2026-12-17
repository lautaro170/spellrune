import type { RenderPlayer, RenderProjectile } from '../render/scene.js';

export const INTERPOLATION_DELAY_SEC = 0.1;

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
  readonly alive: boolean;
  readonly overloaded: boolean;
  readonly lmbSpellId: string;
  readonly respawnAt: number;
  readonly protectedUntil: number;
  readonly lastProcessedSeq: number;
}

export interface ClientProjectileState {
  readonly ownerId: number;
  readonly spellId: string;
  readonly x: number;
  readonly y: number;
  readonly radius: number;
}

export interface ClientState {
  readonly tick: number;
  readonly simulationTime: number;
  readonly phase: string;
  readonly connectedPlayers: number;
  readonly players: ClientMap<ClientPlayerState>;
  readonly projectiles: ClientMap<ClientProjectileState>;
}

export interface PlayerSample {
  readonly x: number;
  readonly y: number;
  readonly hp: number;
  readonly maxHp: number;
  readonly alive: boolean;
}

export interface ProjectileSample {
  readonly x: number;
  readonly y: number;
  readonly spellId: string;
  readonly radius: number;
}

export interface StateSnapshot {
  readonly tick: number;
  readonly simulationTime: number;
  readonly players: ReadonlyMap<string, PlayerSample>;
  readonly projectiles: ReadonlyMap<string, ProjectileSample>;
}

export function findLocalPlayer(
  state: ClientState,
  sessionId: string,
): { key: string; player: ClientPlayerState } | null {
  let result: { key: string; player: ClientPlayerState } | null = null;
  state.players.forEach((player, key) => {
    if (player.sessionId === sessionId) {
      result = { key, player };
    }
  });
  return result;
}

export function extractSnapshot(state: ClientState): StateSnapshot {
  const players = new Map<string, PlayerSample>();
  state.players.forEach((player, key) => {
    players.set(key, {
      x: player.x,
      y: player.y,
      hp: player.hp,
      maxHp: player.maxHp,
      alive: player.alive,
    });
  });

  const projectiles = new Map<string, ProjectileSample>();
  state.projectiles.forEach((projectile, key) => {
    projectiles.set(key, {
      x: projectile.x,
      y: projectile.y,
      spellId: projectile.spellId,
      radius: projectile.radius,
    });
  });

  return {
    tick: state.tick,
    simulationTime: state.simulationTime,
    players,
    projectiles,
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

  sample(
    localPlayerKey: string | null,
  ): { players: RenderPlayer[]; projectiles: RenderProjectile[] } {
    const latest = this.latest;
    if (latest === null) {
      return { players: [], projectiles: [] };
    }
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
      });
    }

    const projectiles: RenderProjectile[] = [];
    for (const [key, newerSample] of newer.projectiles) {
      if (newerSample === undefined) continue;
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
      });
    }

    return { players, projectiles };
  }
}
