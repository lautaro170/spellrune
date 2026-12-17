import { randomInt } from 'node:crypto';
import {
  ARENA_CIRCUMRADIUS,
  BASE_AOI_RADIUS,
  CLIENT_MESSAGES,
  LOBBY_COUNTDOWN_SEC,
  MATCH_STANDARD_PHASE_SEC,
  MAX_PLAYERS,
  MIN_PLAYERS,
  RECONNECT_WINDOW_SEC,
  RESULT_HOLD_SEC,
  SERVER_MESSAGES,
  SIM_TICK_HZ,
  STATE_PATCH_HZ,
  STONE_IDS,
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
const SPECTATOR_CAPACITY = 32;

type RoomPhase = 'waiting' | 'countdown' | 'playing' | 'overtime' | 'ended';

interface SeatBinding {
  playerId: number | null;
  view: StateView;
  dropped: boolean;
}

function clampInteger(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.round(value)));
}

/**
 * Colyseus transport boundary: seat lifecycle, countdown, reconnect window,
 * fixed 30 Hz World stepping, and per-client AOI projection.
 */
export class ArenaRoom extends Room<{ state: ArenaState }> {
  override maxClients = MAX_PLAYERS + SPECTATOR_CAPACITY;
  override patchRate = 1000 / STATE_PATCH_HZ;

  private roomPhase: RoomPhase = 'waiting';
  private world: World | null = null;
  private countdownRemaining = 0;
  private resultHoldRemaining = 0;
  private readonly minPlayers: number;
  private readonly countdownSeconds: number;

  private readonly seats = new Map<string, SeatBinding>();
  private readonly seatOrder: string[] = [];
  private readonly spectators = new Map<string, StateView>();
  private readonly playerSchemas = new Map<number, PlayerSchema>();
  private readonly projectileSchemas = new Map<number, ProjectileSchema>();

  constructor() {
    super();
    const devDefaultMin = process.env.NODE_ENV === 'production' ? MIN_PLAYERS : 2;
    this.minPlayers = clampInteger(
      Number(process.env.ARENA_MIN_PLAYERS ?? devDefaultMin),
      1,
      MAX_PLAYERS,
      devDefaultMin,
    );
    this.countdownSeconds = Math.max(
      0,
      Number(process.env.ARENA_COUNTDOWN_SECONDS ?? LOBBY_COUNTDOWN_SEC) || 0,
    );
  }

  override onCreate(): void {
    this.state = new ArenaState();
    this.state.phase = 'waiting';
    this.state.connectedPlayers = 0;
    this.state.countdownSecondsLeft = 0;
    this.state.winnerId = -1;
    this.state.endReason = '';
    this.state.tick = 0;
    this.state.simulationTime = 0;

    this.onMessage(CLIENT_MESSAGES.INPUT, (client, raw: unknown) => {
      this.handleInput(client.sessionId, raw);
    });

    this.setFixedTimestep((context) => {
      this.tickRoom(context.dt);
      this.syncState();
    }, SIM_TICK_HZ);
  }

  override onJoin(client: Client): void {
    const canSeat =
      (this.roomPhase === 'waiting' || this.roomPhase === 'countdown') &&
      this.seats.size < MAX_PLAYERS;
    if (canSeat) {
      const view = new StateView();
      client.view = view;
      this.seats.set(client.sessionId, {
        playerId: null,
        view,
        dropped: false,
      });
      this.seatOrder.push(client.sessionId);
    } else {
      const view = new StateView();
      client.view = view;
      this.spectators.set(client.sessionId, view);
    }
    this.syncState();
    this.sendWelcome(client);
  }

  override onReconnect(client: Client): void {
    const seat = this.seats.get(client.sessionId);
    if (seat === undefined) {
      void client.leave();
      return;
    }
    seat.dropped = false;
    client.view = seat.view;
    if (this.world !== null && seat.playerId !== null) {
      this.world.reconnectPlayer(seat.playerId);
    }
    this.sendWelcome(client);
    this.syncState();
  }

  override onDrop(client: Client): void {
    const sessionId = client.sessionId;
    if (this.spectators.has(sessionId)) {
      this.removeSpectator(sessionId);
      return;
    }
    const seat = this.seats.get(sessionId);
    if (seat === undefined) {
      return;
    }
    const active =
      this.world !== null &&
      (this.roomPhase === 'playing' || this.roomPhase === 'overtime') &&
      !this.world.matchEnded &&
      seat.playerId !== null;
    if (!active) {
      this.removeSeat(sessionId, false);
      return;
    }

    seat.dropped = true;
    const playerId = seat.playerId;
    if (playerId !== null) {
      this.world?.disconnectPlayer(playerId);
    }
    this.allowReconnection(client, RECONNECT_WINDOW_SEC).catch(() => {
      this.expireSeat(sessionId);
    });
    this.syncState();
  }

  override onLeave(client: Client): void {
    const sessionId = client.sessionId;
    if (this.spectators.has(sessionId)) {
      this.removeSpectator(sessionId);
      return;
    }
    const seat = this.seats.get(sessionId);
    if (seat === undefined) {
      return;
    }
    if (seat.dropped) {
      this.expireSeat(sessionId);
      return;
    }
    const active =
      this.world !== null &&
      (this.roomPhase === 'playing' || this.roomPhase === 'overtime') &&
      !this.world.matchEnded &&
      seat.playerId !== null;
    this.removeSeat(sessionId, active);
  }

  override onDispose(): void {
    for (const seat of this.seats.values()) {
      seat.view.dispose();
    }
    for (const view of this.spectators.values()) {
      view.dispose();
    }
    this.seats.clear();
    this.seatOrder.length = 0;
    this.spectators.clear();
    this.playerSchemas.clear();
    this.projectileSchemas.clear();
    this.world = null;
  }

  private sendWelcome(client: Client): void {
    const welcome: WelcomeMessage = {
      sessionId: client.sessionId,
      roomId: this.roomId,
      simulationTickHz: SIM_TICK_HZ,
    };
    client.send(SERVER_MESSAGES.WELCOME, welcome);
  }

  private handleInput(sessionId: string, raw: unknown): void {
    const seat = this.seats.get(sessionId);
    if (
      seat === undefined ||
      seat.playerId === null ||
      seat.dropped ||
      this.world === null ||
      this.world.matchEnded ||
      (this.roomPhase !== 'playing' && this.roomPhase !== 'overtime')
    ) {
      return;
    }
    const frame = sanitizeInputFrame(raw, AIM_LIMIT);
    if (frame === null) {
      return;
    }
    this.world.enqueueInput(seat.playerId, frame);
  }

  private tickRoom(dt: number): void {
    if (this.roomPhase === 'waiting') {
      if (this.seats.size >= this.minPlayers) {
        this.startCountdown();
      }
      return;
    }

    if (this.roomPhase === 'countdown') {
      if (this.seats.size < this.minPlayers) {
        this.roomPhase = 'waiting';
        this.countdownRemaining = 0;
        return;
      }
      this.countdownRemaining -= dt;
      if (
        this.seats.size >= MAX_PLAYERS ||
        this.countdownRemaining <= 1e-9
      ) {
        this.startMatch();
      }
      return;
    }

    if (this.roomPhase === 'ended') {
      this.resultHoldRemaining -= dt;
      if (this.resultHoldRemaining <= 1e-9) {
        this.resetToLobby();
      }
      return;
    }

    const world = this.world;
    if (world === null) {
      return;
    }
    world.step(dt);
    if (world.matchEnded) {
      this.finishMatch();
      return;
    }
    this.roomPhase =
      world.now >= MATCH_STANDARD_PHASE_SEC ? 'overtime' : 'playing';
    world.evaluateConnectionEnd();
    if (world.matchEnded) {
      this.finishMatch();
    }
  }

  private startCountdown(): void {
    if (this.countdownSeconds <= 0) {
      this.startMatch();
      return;
    }
    this.roomPhase = 'countdown';
    this.countdownRemaining = this.countdownSeconds;
  }

  private startMatch(): void {
    this.world = new World({ seed: randomInt(0, 0xffffffff) });
    this.playerSchemas.clear();
    this.projectileSchemas.clear();
    this.state.players.clear();
    this.state.projectiles.clear();
    this.state.winnerId = -1;
    this.state.endReason = '';
    this.roomPhase = 'playing';
    this.countdownRemaining = 0;
    this.resultHoldRemaining = 0;

    for (const sessionId of this.seatOrder) {
      const seat = this.seats.get(sessionId);
      if (seat === undefined) continue;
      const player = this.world.addPlayer(sessionId);
      seat.playerId = player.id;
      seat.dropped = false;
      const schema = new PlayerSchema();
      schema.sessionId = sessionId;
      this.playerSchemas.set(player.id, schema);
      this.state.players.set(String(player.id), schema);
    }
  }

  private finishMatch(): void {
    this.roomPhase = 'ended';
    this.resultHoldRemaining = RESULT_HOLD_SEC;
  }

  private resetToLobby(): void {
    this.world = null;
    this.playerSchemas.clear();
    this.projectileSchemas.clear();
    this.state.players.clear();
    this.state.projectiles.clear();
    this.state.winnerId = -1;
    this.state.endReason = '';
    this.roomPhase = 'waiting';
    this.countdownRemaining = 0;
    this.resultHoldRemaining = 0;

    for (const seat of this.seats.values()) {
      seat.playerId = null;
      seat.dropped = false;
    }
    for (const client of this.clients) {
      const fresh = new StateView();
      client.view = fresh;
      const seat = this.seats.get(client.sessionId);
      if (seat !== undefined) {
        seat.view = fresh;
      } else if (this.spectators.has(client.sessionId)) {
        this.spectators.set(client.sessionId, fresh);
      }
    }
  }

  private expireSeat(sessionId: string): void {
    const seat = this.seats.get(sessionId);
    if (seat === undefined) {
      return;
    }
    if (this.world !== null && seat.playerId !== null) {
      this.world.eliminatePlayer(seat.playerId);
      const schema = this.playerSchemas.get(seat.playerId);
      if (schema !== undefined) {
        this.removeSchemaFromAllViews(schema);
        this.playerSchemas.delete(seat.playerId);
        this.state.players.delete(String(seat.playerId));
      }
    }
    this.seats.delete(sessionId);
    const orderIndex = this.seatOrder.indexOf(sessionId);
    if (orderIndex >= 0) {
      this.seatOrder.splice(orderIndex, 1);
    }
    seat.view.dispose();
    this.evaluateEndAfterRemoval();
    this.syncState();
  }

  /** Removes a seat on consented leave or lobby drop. */
  private removeSeat(sessionId: string, eliminatePlayer: boolean): void {
    const seat = this.seats.get(sessionId);
    if (seat === undefined) {
      return;
    }
    if (this.world !== null && seat.playerId !== null && eliminatePlayer) {
      this.world.disconnectPlayer(seat.playerId);
      this.world.eliminatePlayer(seat.playerId);
      const schema = this.playerSchemas.get(seat.playerId);
      if (schema !== undefined) {
        this.removeSchemaFromAllViews(schema);
        this.playerSchemas.delete(seat.playerId);
        this.state.players.delete(String(seat.playerId));
      }
    }
    this.seats.delete(sessionId);
    const orderIndex = this.seatOrder.indexOf(sessionId);
    if (orderIndex >= 0) {
      this.seatOrder.splice(orderIndex, 1);
    }
    seat.view.dispose();
    this.evaluateEndAfterRemoval();
    this.syncState();
  }

  private removeSpectator(sessionId: string): void {
    const view = this.spectators.get(sessionId);
    if (view !== undefined) {
      view.dispose();
      this.spectators.delete(sessionId);
    }
  }

  private evaluateEndAfterRemoval(): void {
    const world = this.world;
    if (
      world === null ||
      world.matchEnded ||
      (this.roomPhase !== 'playing' && this.roomPhase !== 'overtime')
    ) {
      return;
    }
    world.evaluateConnectionEnd();
    if (world.matchEnded) {
      this.finishMatch();
    }
  }

  private removeSchemaFromAllViews(
    schema: PlayerSchema | ProjectileSchema,
  ): void {
    for (const seat of this.seats.values()) {
      if (seat.view.has(schema)) {
        seat.view.remove(schema);
      }
    }
    for (const view of this.spectators.values()) {
      if (view.has(schema)) {
        view.remove(schema);
      }
    }
  }

  private syncState(): void {
    this.state.connectedPlayers = this.seats.size;
    const world = this.world;

    if (world === null) {
      this.state.tick = 0;
      this.state.simulationTime = 0;
      this.state.phase = this.roomPhase;
      this.state.countdownSecondsLeft =
        this.roomPhase === 'countdown'
          ? Math.max(0, this.countdownRemaining)
          : 0;
      this.state.winnerId = -1;
      this.state.endReason = '';
      this.refreshSpectatorViews();
      return;
    }

    this.state.tick = world.tick;
    this.state.simulationTime = world.now;
    this.state.phase = this.roomPhase;
    this.state.countdownSecondsLeft = 0;
    this.state.winnerId =
      world.matchEnded && world.winnerId !== null ? world.winnerId : -1;
    this.state.endReason = world.endReason ?? '';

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
      let mask = 0;
      STONE_IDS.forEach((stoneId, index) => {
        if (player.stones.has(stoneId)) {
          mask |= 1 << index;
        }
      });
      schema.stonesMask = mask;
    }
    for (const playerId of this.playerSchemas.keys()) {
      if (!activePlayerIds.has(playerId)) {
        const schema = this.playerSchemas.get(playerId);
        if (schema !== undefined) {
          this.removeSchemaFromAllViews(schema);
          this.state.players.delete(String(playerId));
        }
        this.playerSchemas.delete(playerId);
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
        const schema = this.projectileSchemas.get(projectileId);
        if (schema !== undefined) {
          this.removeSchemaFromAllViews(schema);
          this.state.projectiles.delete(String(projectileId));
        }
        this.projectileSchemas.delete(projectileId);
      }
    }

    this.updateClientViews(world);
  }

  private refreshSpectatorViews(): void {
    for (const view of this.spectators.values()) {
      for (const schema of this.playerSchemas.values()) {
        if (view.has(schema)) view.remove(schema);
      }
      for (const schema of this.projectileSchemas.values()) {
        if (view.has(schema)) view.remove(schema);
      }
    }
  }

  private updateClientViews(world: World): void {
    for (const seat of this.seats.values()) {
      if (seat.playerId === null) continue;
      const viewer = world.players.get(seat.playerId);
      if (viewer === undefined) continue;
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
        this.setSchemaVisible(seat.view, schema, visible);
      }

      for (const [projectileId, schema] of this.projectileSchemas) {
        const projectile = world.projectiles.get(projectileId);
        const visible =
          projectile !== undefined &&
          Math.hypot(projectile.x - viewer.x, projectile.y - viewer.y) <=
            visionRadius + projectile.radius;
        this.setSchemaVisible(seat.view, schema, visible);
      }
    }

    for (const view of this.spectators.values()) {
      for (const schema of this.playerSchemas.values()) {
        this.setSchemaVisible(view, schema, true);
      }
      for (const schema of this.projectileSchemas.values()) {
        this.setSchemaVisible(view, schema, true);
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
