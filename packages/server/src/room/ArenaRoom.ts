import { randomInt } from 'node:crypto';
import {
  ARENA_CIRCUMRADIUS,
  BASE_AOI_RADIUS,
  CLIENT_MESSAGES,
  MAX_PLAYERS,
  SERVER_MESSAGES,
  SIM_TICK_HZ,
  STATE_PATCH_HZ,
  type WelcomeMessage,
} from '@spellrune/shared';
import { StateView } from '@colyseus/schema';
import { Room, type Client } from 'colyseus';
import { World } from '../sim/World.js';
import {
  ArenaState,
  PlayerSchema,
  ProjectileSchema,
} from './ArenaState.js';
import { sanitizeInputFrame } from './inputSanitizer.js';

const AIM_LIMIT = ARENA_CIRCUMRADIUS * 1.5;

interface SessionBinding {
  readonly playerId: number;
  readonly view: StateView;
}

/**
 * Colyseus transport boundary: accepts validated input frames, steps the pure
 * World at a fixed 30 Hz, and projects only render fields into schemas.
 */
export class ArenaRoom extends Room<{ state: ArenaState }> {
  override maxClients = MAX_PLAYERS;
  override patchRate = 1000 / STATE_PATCH_HZ;

  private world: World | null = null;
  private readonly sessions = new Map<string, SessionBinding>();
  private readonly playerSchemas = new Map<number, PlayerSchema>();
  private readonly projectileSchemas = new Map<number, ProjectileSchema>();

  override onCreate(): void {
    this.state = new ArenaState();
    this.state.phase = 'playing';
    this.state.connectedPlayers = 0;
    this.state.tick = 0;
    this.state.simulationTime = 0;

    const world = new World({ seed: randomInt(0, 0xffffffff) });
    this.world = world;

    this.onMessage(CLIENT_MESSAGES.INPUT, (client, raw: unknown) => {
      const binding = this.sessions.get(client.sessionId);
      if (binding === undefined || this.world === null) {
        return;
      }
      const frame = sanitizeInputFrame(raw, AIM_LIMIT);
      if (frame === null) {
        return;
      }
      this.world.enqueueInput(binding.playerId, frame);
    });

    this.setFixedTimestep((context) => {
      if (this.world === null) {
        return;
      }
      this.world.step(context.dt);
      this.syncState();
    }, SIM_TICK_HZ);
  }

  override onJoin(client: Client): void {
    const world = this.requireWorld();
    const view = new StateView();
    client.view = view;

    const player = world.addPlayer(client.sessionId);
    const schema = new PlayerSchema();
    schema.sessionId = client.sessionId;
    this.state.players.set(String(player.id), schema);
    this.playerSchemas.set(player.id, schema);
    this.sessions.set(client.sessionId, { playerId: player.id, view });

    this.syncState();

    const welcome: WelcomeMessage = {
      sessionId: client.sessionId,
      roomId: this.roomId,
      simulationTickHz: SIM_TICK_HZ,
    };
    client.send(SERVER_MESSAGES.WELCOME, welcome);
  }

  override onLeave(client: Client): void {
    const binding = this.sessions.get(client.sessionId);
    if (binding !== undefined) {
      this.sessions.delete(client.sessionId);
      this.playerSchemas.delete(binding.playerId);
      this.state.players.delete(String(binding.playerId));
      this.requireWorld().removePlayer(binding.playerId);
      binding.view.dispose();
    }
    this.syncState();
  }

  override onDispose(): void {
    for (const binding of this.sessions.values()) {
      binding.view.dispose();
    }
    this.sessions.clear();
    this.playerSchemas.clear();
    this.projectileSchemas.clear();
    this.world = null;
  }

  private requireWorld(): World {
    if (this.world === null) {
      throw new Error('World is not initialized');
    }
    return this.world;
  }

  private syncState(): void {
    const world = this.world;
    if (world === null) {
      return;
    }

    this.state.tick = world.tick;
    this.state.simulationTime = world.now;
    this.state.connectedPlayers = world.players.size;
    this.state.phase = world.now >= 600 ? 'overtime' : 'playing';

    const orderedPlayers = [...world.players.values()].sort(
      (a, b) => a.id - b.id,
    );
    const activePlayerIds = new Set<number>();

    for (const player of orderedPlayers) {
      activePlayerIds.add(player.id);
      let schema = this.playerSchemas.get(player.id);
      if (schema === undefined) {
        schema = new PlayerSchema();
        this.playerSchemas.set(player.id, schema);
        this.state.players.set(String(player.id), schema);
      }
      schema.sessionId = player.sessionId;
      schema.x = player.x;
      schema.y = player.y;
      schema.aimAngle = player.aimAngle;
      schema.hp = player.hp;
      schema.maxHp = player.maxHp;
      schema.stamina = player.stamina;
      schema.maxStamina = player.maxStamina;
      schema.alive = player.alive;
      schema.overloaded = player.overloaded;
      schema.lmbSpellId = player.lmbSpellId;
      schema.respawnAt = player.respawnAt ?? 0;
      schema.protectedUntil = player.protectedUntil;
      schema.lastProcessedSeq = player.lastProcessedSeq;
    }
    for (const playerId of this.playerSchemas.keys()) {
      if (!activePlayerIds.has(playerId)) {
        this.playerSchemas.delete(playerId);
        this.state.players.delete(String(playerId));
      }
    }

    const orderedProjectiles = [...world.projectiles.values()].sort(
      (a, b) => a.id - b.id,
    );
    const activeProjectileIds = new Set<number>();
    for (const projectile of orderedProjectiles) {
      activeProjectileIds.add(projectile.id);
      let schema = this.projectileSchemas.get(projectile.id);
      if (schema === undefined) {
        schema = new ProjectileSchema();
        this.projectileSchemas.set(projectile.id, schema);
        this.state.projectiles.set(String(projectile.id), schema);
      }
      schema.ownerId = projectile.ownerId;
      schema.spellId = projectile.snapshot.spellId;
      schema.x = projectile.x;
      schema.y = projectile.y;
      schema.vx = projectile.vx;
      schema.vy = projectile.vy;
      schema.damage = projectile.damage;
      schema.radius = projectile.radius;
      schema.distanceTraveled = projectile.distanceTraveled;
    }
    for (const projectileId of this.projectileSchemas.keys()) {
      if (!activeProjectileIds.has(projectileId)) {
        this.projectileSchemas.delete(projectileId);
        this.state.projectiles.delete(String(projectileId));
      }
    }

    this.updateClientViews(world);
  }

  private updateClientViews(world: World): void {
    for (const binding of this.sessions.values()) {
      const viewer = world.players.get(binding.playerId);
      if (viewer === undefined) {
        continue;
      }
      const visionRadius =
        BASE_AOI_RADIUS * viewer.stats.visionMultiplier +
        viewer.stats.radius * 0.5;

      for (const [playerId, schema] of this.playerSchemas) {
        let visible = playerId === viewer.id;
        if (!visible) {
          const other = world.players.get(playerId);
          if (other !== undefined) {
            visible =
              Math.hypot(other.x - viewer.x, other.y - viewer.y) <=
              visionRadius;
          }
        }
        this.setSchemaVisible(binding.view, schema, visible);
      }

      for (const [projectileId, schema] of this.projectileSchemas) {
        const projectile = world.projectiles.get(projectileId);
        const visible =
          projectile !== undefined &&
          Math.hypot(projectile.x - viewer.x, projectile.y - viewer.y) <=
            visionRadius + projectile.radius;
        this.setSchemaVisible(binding.view, schema, visible);
      }
    }
  }

  private setSchemaVisible(
    view: StateView,
    schema: PlayerSchema | ProjectileSchema,
    visible: boolean,
  ): void {
    if (visible) {
      if (!view.has(schema)) {
        view.add(schema);
      }
    } else if (view.has(schema)) {
      view.remove(schema);
    }
  }
}
