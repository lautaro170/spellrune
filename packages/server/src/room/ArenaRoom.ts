import { randomInt } from 'node:crypto';
import {
  ARENA_CIRCUMRADIUS,
  BASE_AOI_RADIUS,
  CLIENT_MESSAGES,
  DEFAULT_LOADOUT,
  LOBBY_COUNTDOWN_SEC,
  MATCH_STANDARD_PHASE_SEC,
  MAX_PLAYERS,
  RECONNECT_WINDOW_SEC,
  RESULT_HOLD_SEC,
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
  SERVER_MESSAGES,
  SIM_TICK_HZ,
  STARTER_MAP,
  STATE_PATCH_HZ,
  STONE_IDS,
  TEST_ROOM_CONFIG,
  TEST_ROOM_NAME,
  isValidDropStoneMessage,
  isValidRoomMode,
  isValidSelectTeamMessage,
  isValidStartGameMessage,
  isValidTeamCount,
  isValidTestRunesMessage,
  sanitizeRoomOptionsMessage,
  sanitizeUsername,
  type LmbSpellId,
  type RmbSpellId,
  type RoomMode,
  type WelcomeMessage,
} from '@spellrune/shared';
import { StateView } from '@colyseus/schema';
import { Room, ServerError, matchMaker, type Client } from 'colyseus';
import { World } from '../sim/World.js';
import {
  AllySchema,
  ArenaState,
  CinderBlastSchema,
  CinderFieldSchema,
  DropSchema,
  FuseSchema,
  StompPulseSchema,
  HookSchema,
  MobProjectileSchema,
  MobSchema,
  PlayerSchema,
  ProjectileSchema,
  PuddleSchema,
  SeatSchema,
  StoneSchema,
  WallSchema,
} from './ArenaState.js';

interface SchemaMap<S> {
  set(key: string, value: S): unknown;
  delete(key: string): unknown;
}
import { sanitizeInputFrame } from './inputSanitizer.js';
import {
  sanitizeLoadoutPayload,
  sanitizeUsernamePayload,
} from './messageSanitizer.js';
import { nextPatchDeadline } from './patchScheduler.js';
import { allocateUniqueRoomCode } from './roomCodeAllocator.js';

const AIM_LIMIT = ARENA_CIRCUMRADIUS * 1.5;
const STATE_PATCH_INTERVAL_MS = 1000 / STATE_PATCH_HZ;

type RoomPhase = 'waiting' | 'countdown' | 'playing' | 'overtime' | 'ended';

interface SeatBinding {
  playerId: number | null;
  view: StateView;
  dropped: boolean;
  lmbSpellId: LmbSpellId;
  rmbSpellId: RmbSpellId;
  username: string;
  /**
   * Non-sensitive public key for the global `state.seats` lobby roster. It
   * must never be derived from `client.sessionId`: the roster is broadcast to
   * every client, and sessionIds must stay confined to each client's AOI view.
   */
  seatKey: string;
  /** Squads team index (0..teamCount-1); null in FFA (FEAT-017). */
  teamId: number | null;
}

function parseRoomOptions(raw: unknown): { mode: RoomMode; teamCount: number } {
  if (raw === undefined || raw === null) {
    return { mode: 'ffa', teamCount: 0 };
  }
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw new ServerError(400, 'invalid_room_options');
  }
  const options = raw as Record<string, unknown>;
  const mode = options.mode ?? 'ffa';
  if (!isValidRoomMode(mode)) {
    throw new ServerError(400, 'invalid_mode');
  }
  if (options.username !== undefined && typeof options.username !== 'string') {
    throw new ServerError(400, 'invalid_username');
  }
  if (mode === 'squads') {
    if (!isValidTeamCount(options.teamCount)) {
      throw new ServerError(400, 'invalid_team_count');
    }
    return { mode: 'squads', teamCount: options.teamCount };
  }
  if (options.teamCount !== undefined && !isValidTeamCount(options.teamCount)) {
    throw new ServerError(400, 'invalid_team_count');
  }
  return { mode: 'ffa', teamCount: 0 };
}

/**
 * Colyseus transport boundary: seat lifecycle, countdown, reconnect window,
 * fixed 30 Hz World stepping, and per-client AOI projection.
 */
export class ArenaRoom extends Room<{ state: ArenaState }> {
  override maxClients = MAX_PLAYERS;
  override patchRate = STATE_PATCH_INTERVAL_MS;

  private patchTimer: ReturnType<typeof setTimeout> | null = null;
  private nextPatchAt = 0;
  private disposed = false;
  private roomPhase: RoomPhase = 'waiting';
  private world: World | null = null;
  private testMode = false;
  private testDummyId: number | null = null;
  private mode: RoomMode = 'ffa';
  private teamCount = 0;
  private countdownRemaining = 0;
  private resultHoldRemaining = 0;
  private readonly countdownSeconds: number;
  private ownerSessionId: string | null = null;

  private readonly seats = new Map<string, SeatBinding>();
  private readonly seatOrder: string[] = [];
  private readonly pendingWelcome = new Set<string>();
  private nextSeatKey = 0;
  private readonly playerSchemas = new Map<number, PlayerSchema>();
  private readonly projectileSchemas = new Map<number, ProjectileSchema>();
  private readonly mobSchemas = new Map<number, MobSchema>();
  private readonly wallSchemas = new Map<number, WallSchema>();
  private readonly dropSchemas = new Map<number, DropSchema>();
  private readonly puddleSchemas = new Map<number, PuddleSchema>();
  private readonly cinderFieldSchemas = new Map<number, CinderFieldSchema>();
  private readonly cinderBlastSchemas = new Map<number, CinderBlastSchema>();
  private readonly stompPulseSchemas = new Map<number, StompPulseSchema>();
  private readonly fuseSchemas = new Map<number, FuseSchema>();
  private readonly hookSchemas = new Map<number, HookSchema>();
  private readonly mobProjectileSchemas = new Map<number, MobProjectileSchema>();
  private readonly allySchemas = new Map<number, AllySchema>();

  constructor() {
    super();
    this.countdownSeconds = Math.max(
      0,
      Number(process.env.ARENA_COUNTDOWN_SECONDS ?? LOBBY_COUNTDOWN_SEC) || 0,
    );
  }

  override onAuth(_client: Client, options: unknown): boolean {
    if (this.roomName === TEST_ROOM_NAME) {
      return true;
    }
    parseRoomOptions(options);
    return true;
  }

  override async onCreate(options: unknown = {}): Promise<void> {
    this.testMode = this.roomName === TEST_ROOM_NAME;
    if (!this.testMode) {
      const parsed = parseRoomOptions(options);
      this.mode = parsed.mode;
      this.teamCount = parsed.teamCount;
      this.state = new ArenaState();
      this.state.mode = parsed.mode;
      this.state.teamCount = parsed.teamCount;
      const code = await allocateUniqueRoomCode(
        () => {
          let candidate = '';
          for (let i = 0; i < ROOM_CODE_LENGTH; i += 1) {
            candidate += ROOM_CODE_ALPHABET[randomInt(0, ROOM_CODE_ALPHABET.length)];
          }
          return candidate;
        },
        async (candidate) => {
          const existing = await matchMaker.getRoomById(candidate);
          return existing !== undefined && existing !== null;
        },
      );
      if (code === null) throw new ServerError(500, 'room_code_exhausted');
      this.roomId = code;
      try {
        await this.setPrivate(true);
      } catch {
        // Headless tests run without a matchmaker listing.
      }
    } else {
      this.state = new ArenaState();
      this.state.mode = 'ffa';
      this.state.teamCount = 0;
    }
    this.state.phase = 'waiting';
    this.state.connectedPlayers = 0;
    this.state.countdownSecondsLeft = 0;
    this.state.winnerId = -1;
    this.state.winnerTeamId = -1;
    this.state.endReason = '';
    this.state.ascensionHolderId = -1;
    this.state.ascensionEndsAt = 0;
    this.state.archonWarning = false;
    this.state.ownerSeatKey = '';
    this.state.tick = 0;
    this.state.simulationTime = 0;

    STONE_IDS.forEach((stoneId, index) => {
      const stone = new StoneSchema();
      stone.stoneId = stoneId;
      const altar = STARTER_MAP.sanctums[index]?.altar ?? { x: 0, y: 0 };
      stone.x = altar.x;
      stone.y = altar.y;
      stone.state = 'sealed';
      stone.holderId = -1;
      this.state.stones.push(stone);
    });

    this.onMessage(CLIENT_MESSAGES.INPUT, (client, raw: unknown) => {
      this.handleInput(client.sessionId, raw);
    });
    this.onMessage(CLIENT_MESSAGES.LOADOUT, (client, raw: unknown) => {
      this.handleLoadout(client.sessionId, raw);
    });
    this.onMessage(CLIENT_MESSAGES.REVIVE, (client) => {
      this.handleRevive(client.sessionId);
    });
    this.onMessage(CLIENT_MESSAGES.USERNAME, (client, raw: unknown) => {
      this.handleUsername(client.sessionId, raw);
    });
    this.onMessage(CLIENT_MESSAGES.TEST_RUNES, (client, raw: unknown) => {
      this.handleTestRunes(client.sessionId, raw);
    });
    this.onMessage(CLIENT_MESSAGES.ROOM_OPTIONS, (client, raw: unknown) => {
      this.handleRoomOptions(client.sessionId, raw);
    });
    this.onMessage(CLIENT_MESSAGES.SELECT_TEAM, (client, raw: unknown) => {
      this.handleSelectTeam(client.sessionId, raw);
    });
    this.onMessage(CLIENT_MESSAGES.START_GAME, (client, raw: unknown) => {
      if (isValidStartGameMessage(raw)) {
        this.handleStartGame(client.sessionId);
      }
    });
    this.onMessage(CLIENT_MESSAGES.DROP_STONE, (client, raw: unknown) => {
      if (isValidDropStoneMessage(raw)) {
        this.handleDropStone(client.sessionId);
      }
    });

    this.setFixedTimestep((context) => {
      // Welcomes are deferred to the next tick so clients have registered
      // their message handlers after the join handshake completes.
      this.flushPendingWelcomes();
      this.tickRoom(context.dt);
      this.syncState();
    }, SIM_TICK_HZ);
    this.startPatchScheduler();
  }

  /**
   * Colyseus arms patches with a naive `setInterval(broadcastPatch, patchRate)`,
   * which drifts on coarse-timer hosts (Windows ~15.6 ms turns 50 ms into
   * ~62.5 ms, i.e. ~16 Hz). Disable the library interval and drive
   * `broadcastPatch()` from an absolute-deadline timer so the average cadence
   * stays at STATE_PATCH_HZ. Must run after `setFixedTimestep`: with a
   * simulation interval already armed, `patchRate = 0` does not make the room
   * arm its fallback clock-tick interval.
   */
  private startPatchScheduler(): void {
    this.patchRate = 0;
    this.nextPatchAt = Date.now() + STATE_PATCH_INTERVAL_MS;
    this.schedulePatch(STATE_PATCH_INTERVAL_MS);
  }

  private schedulePatch(delayMs: number): void {
    this.patchTimer = setTimeout(() => {
      this.patchTimer = null;
      this.runPatchTimer();
    }, delayMs);
  }

  private runPatchTimer(): void {
    if (this.disposed) {
      return;
    }
    const now = Date.now();
    if (now < this.nextPatchAt) {
      // Timers can fire marginally early; wait out the remainder rather than
      // broadcasting twice in quick succession.
      this.schedulePatch(this.nextPatchAt - now);
      return;
    }
    this.broadcastPatch();
    const next = nextPatchDeadline(now, this.nextPatchAt, STATE_PATCH_INTERVAL_MS);
    this.nextPatchAt = next.nextPatchAt;
    this.schedulePatch(next.delayMs);
  }

  override onJoin(client: Client, options?: unknown): void {
    if (this.testMode) {
      this.joinTestRoom(client);
      return;
    }
    if (this.seats.size >= MAX_PLAYERS) {
      throw new ServerError(400, 'Room is full');
    }
    const view = new StateView();
    client.view = view;
    const rawUsername =
      typeof options === 'object' && options !== null
        ? (options as Record<string, unknown>).username
        : undefined;
    const username = sanitizeUsername(rawUsername);
    const seat: SeatBinding = {
      playerId: null,
      view,
      dropped: false,
      lmbSpellId: DEFAULT_LOADOUT.lmbSpellId,
      rmbSpellId: DEFAULT_LOADOUT.rmbSpellId,
      username,
      seatKey: this.allocateSeatKey(),
      teamId: this.assignTeam(),
    };
    this.seats.set(client.sessionId, seat);
    this.seatOrder.push(client.sessionId);
    this.ensureOwner();
    if (
      (this.roomPhase === 'playing' || this.roomPhase === 'overtime') &&
      this.world !== null &&
      !this.world.matchEnded
    ) {
      // Join-in-progress: new unspawned seat; first-spawn stays button-driven.
      const player = this.world.addUnspawnedPlayer(
        client.sessionId,
        seat.teamId,
      );
      this.world.setLoadout(player.id, seat.lmbSpellId, seat.rmbSpellId);
      this.world.setUsername(player.id, seat.username);
      seat.playerId = player.id;
      seat.dropped = false;
      const schema = new PlayerSchema();
      schema.sessionId = client.sessionId;
      this.playerSchemas.set(player.id, schema);
      this.state.players.set(String(player.id), schema);
    }
    this.syncState();
    this.pendingWelcome.add(client.sessionId);
  }

  private joinTestRoom(client: Client): void {
    if (this.seats.size >= MAX_PLAYERS) {
      throw new ServerError(400, 'Room is full');
    }
    const view = new StateView();
    client.view = view;
    const seat: SeatBinding = {
      playerId: null,
      view,
      dropped: false,
      lmbSpellId: DEFAULT_LOADOUT.lmbSpellId,
      rmbSpellId: DEFAULT_LOADOUT.rmbSpellId,
      username: '',
      seatKey: this.allocateSeatKey(),
      teamId: null,
    };
    this.seats.set(client.sessionId, seat);
    this.seatOrder.push(client.sessionId);

    const world = this.ensureTestWorld();
    const player = world.addPlayer(client.sessionId, TEST_ROOM_CONFIG.playerSpawn);
    world.setLmbSpell(player.id, seat.lmbSpellId);
    world.setRmbSpell(player.id, seat.rmbSpellId);
    player.username = seat.username;
    seat.playerId = player.id;
    this.roomPhase = 'playing';
    this.countdownRemaining = 0;
    this.resultHoldRemaining = 0;
    this.syncState();
    this.pendingWelcome.add(client.sessionId);
  }

  private ensureTestWorld(): World {
    if (this.world === null) {
      this.world = new World({
        seed: randomInt(0, 0xffffffff),
        mapData: {
          ...STARTER_MAP,
          camps: [],
          sanctums: [],
        },
      });
      this.clearEntitySchemas();
      this.testDummyId = null;
    }
    this.ensureTestDummy(this.world);
    return this.world;
  }

  private ensureTestDummy(world: World): void {
    if (this.testDummyId !== null) {
      if (world.players.has(this.testDummyId)) {
        return;
      }
      this.testDummyId = null;
    }
    const dummy = world.addPlayer(
      TEST_ROOM_CONFIG.dummySessionId,
      TEST_ROOM_CONFIG.dummySpawn,
    );
    dummy.username = TEST_ROOM_CONFIG.dummyName;
    dummy.connected = false;
    dummy.maxHp = TEST_ROOM_CONFIG.dummyMaxHp;
    dummy.stats.maxHp = TEST_ROOM_CONFIG.dummyMaxHp;
    dummy.hp = TEST_ROOM_CONFIG.dummyMaxHp;
    dummy.alive = true;
    dummy.spawned = true;
    this.testDummyId = dummy.id;
  }

  override onReconnect(client: Client): void {
    const seat = this.seats.get(client.sessionId);
    if (seat === undefined) {
      void client.leave();
      return;
    }
    seat.dropped = false;
    this.ensureOwner();
    client.view = seat.view;
    if (this.world !== null && seat.playerId !== null) {
      this.world.reconnectPlayer(seat.playerId);
    }
    // Welcome is sent immediately on reconnect (handlers are already
    // registered); drop any pending next-tick welcome to avoid a duplicate.
    this.pendingWelcome.delete(client.sessionId);
    this.sendWelcome(client);
    this.syncState();
  }

  override onDrop(client: Client): void {
    const sessionId = client.sessionId;
    if (this.testMode) {
      this.removeTestSeat(sessionId);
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
    this.ensureOwner();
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
    if (this.testMode) {
      this.removeTestSeat(sessionId);
      return;
    }
    const seat = this.seats.get(sessionId);
    if (seat === undefined) {
      return;
    }
    if (seat.dropped) {
      // Transport-drop reservations are owned by onDrop's allowReconnection catch.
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
    this.disposed = true;
    if (this.patchTimer !== null) {
      clearTimeout(this.patchTimer);
      this.patchTimer = null;
    }
    for (const seat of this.seats.values()) {
      seat.view.dispose();
    }
    this.seats.clear();
    this.seatOrder.length = 0;
    this.pendingWelcome.clear();
    this.playerSchemas.clear();
    this.projectileSchemas.clear();
    this.mobSchemas.clear();
    this.wallSchemas.clear();
    this.dropSchemas.clear();
    this.puddleSchemas.clear();
    this.cinderFieldSchemas.clear();
    this.cinderBlastSchemas.clear();
    this.stompPulseSchemas.clear();
    this.fuseSchemas.clear();
    this.hookSchemas.clear();
    this.mobProjectileSchemas.clear();
    this.allySchemas.clear();
    this.world = null;
    this.testDummyId = null;
  }

  private flushPendingWelcomes(): void {
    if (this.pendingWelcome.size === 0) return;
    const ids = [...this.pendingWelcome];
    this.pendingWelcome.clear();
    for (const client of this.clients) {
      if (!ids.includes(client.sessionId)) continue;
      try {
        this.sendWelcome(client);
      } catch {
        // A closed socket must not starve other pending welcomes or escape
        // the fixed-timestep callback.
      }
    }
  }

  private sendWelcome(client: Client): void {
    const seat = this.seats.get(client.sessionId);
    const welcome: WelcomeMessage = {
      sessionId: client.sessionId,
      roomId: this.roomId,
      simulationTickHz: SIM_TICK_HZ,
      seated: seat !== undefined,
      mode: this.mode,
      teamCount: this.teamCount,
      seatKey: seat?.seatKey ?? '',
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

  private handleLoadout(sessionId: string, raw: unknown): void {
    const seat = this.seats.get(sessionId);
    if (seat === undefined || seat.dropped) {
      return;
    }
    if (this.testMode) {
      this.applyTestLoadout(seat, raw);
      return;
    }
    if (this.roomPhase === 'waiting' || this.roomPhase === 'countdown') {
      const loadout = sanitizeLoadoutPayload(raw);
      seat.lmbSpellId = loadout.lmbSpellId;
      seat.rmbSpellId = loadout.rmbSpellId;
      return;
    }
    const world = this.world;
    if (
      world === null ||
      seat.playerId === null ||
      (this.roomPhase !== 'playing' && this.roomPhase !== 'overtime')
    ) {
      return;
    }
    const player = world.players.get(seat.playerId);
    if (player === undefined || !player.connected || player.alive) {
      return;
    }
    const loadout = sanitizeLoadoutPayload(raw);
    if (
      !world.setLoadout(player.id, loadout.lmbSpellId, loadout.rmbSpellId)
    ) {
      return;
    }
    seat.lmbSpellId = loadout.lmbSpellId;
    seat.rmbSpellId = loadout.rmbSpellId;
  }

  private handleUsername(sessionId: string, raw: unknown): void {
    const seat = this.seats.get(sessionId);
    if (seat === undefined || seat.dropped) {
      return;
    }
    const username = sanitizeUsernamePayload(raw);
    if (username === null) {
      return;
    }
    if (this.testMode) {
      seat.username = username;
      const world = this.world;
      if (world !== null && seat.playerId !== null) {
        const player = world.players.get(seat.playerId);
        if (player !== undefined) {
          player.username = username;
        }
      }
      this.syncLobbySeats();
      return;
    }
    if (this.roomPhase === 'waiting' || this.roomPhase === 'countdown') {
      seat.username = username;
      this.syncLobbySeats();
      return;
    }
    const world = this.world;
    if (
      world === null ||
      seat.playerId === null ||
      (this.roomPhase !== 'playing' && this.roomPhase !== 'overtime')
    ) {
      return;
    }
    const player = world.players.get(seat.playerId);
    if (player === undefined || !player.connected || player.alive) {
      return;
    }
    if (!world.setUsername(player.id, username)) {
      return;
    }
    seat.username = username;
    this.syncLobbySeats();
  }

  private applyTestLoadout(seat: SeatBinding, raw: unknown): void {
    const loadout = sanitizeLoadoutPayload(raw);
    seat.lmbSpellId = loadout.lmbSpellId;
    seat.rmbSpellId = loadout.rmbSpellId;
    const world = this.world;
    if (world === null || seat.playerId === null) {
      return;
    }
    const player = world.players.get(seat.playerId);
    if (player === undefined) {
      return;
    }
    if (player.lmbSpellId !== loadout.lmbSpellId) {
      player.lmbSpellId = loadout.lmbSpellId;
      player.lmbReadyAt = 0;
      player.lmbCooldownSec = 0;
    }
    if (player.rmbSpellId !== loadout.rmbSpellId) {
      player.rmbSpellId = loadout.rmbSpellId;
      player.rmbReadyAt = 0;
      player.rmbCooldownSec = 0;
    }
  }

  private handleTestRunes(sessionId: string, raw: unknown): void {
    if (!this.testMode) {
      return;
    }
    const seat = this.seats.get(sessionId);
    if (seat === undefined || seat.dropped || seat.playerId === null) {
      return;
    }
    const world = this.world;
    if (world === null) {
      return;
    }
    const player = world.players.get(seat.playerId);
    if (player === undefined || !isValidTestRunesMessage(raw)) {
      return;
    }
    world.setTestRunes(player.id, raw.runes);
  }

  private handleRevive(sessionId: string): void {
    const seat = this.seats.get(sessionId);
    if (seat === undefined || seat.dropped || seat.playerId === null) {
      return;
    }
    if (this.roomPhase !== 'playing' && this.roomPhase !== 'overtime') {
      return;
    }
    const world = this.world;
    if (world === null || world.matchEnded) {
      return;
    }
    const player = world.players.get(seat.playerId);
    if (player === undefined || !player.connected || player.alive) {
      return;
    }
    // Apply the seat's selected loadout/username before entering the arena.
    world.setLoadout(player.id, seat.lmbSpellId, seat.rmbSpellId);
    world.setUsername(player.id, seat.username);
    world.revivePlayer(player.id);
  }

  /** Owner-only lobby settings; applies mode/teamCount and reconciles teams. */
  private handleRoomOptions(sessionId: string, raw: unknown): void {
    if (this.testMode) {
      return;
    }
    if (sessionId !== this.ownerSessionId) {
      return;
    }
    if (this.roomPhase !== 'waiting') {
      return;
    }
    const options = sanitizeRoomOptionsMessage(raw);
    if (options === null) {
      return;
    }
    this.mode = options.mode;
    this.teamCount = options.teamCount;
    this.state.mode = options.mode;
    this.state.teamCount = options.teamCount;
    this.reconcileTeams();
    this.syncState();
  }

  /** Any seated connected player may switch Squads teams in lobby/countdown. */
  private handleSelectTeam(sessionId: string, raw: unknown): void {
    if (this.testMode) {
      return;
    }
    const seat = this.seats.get(sessionId);
    if (seat === undefined || seat.dropped) {
      return;
    }
    if (this.mode !== 'squads' || this.teamCount < 2) {
      return;
    }
    if (this.roomPhase !== 'waiting' && this.roomPhase !== 'countdown') {
      return;
    }
    if (!isValidSelectTeamMessage(raw)) {
      return;
    }
    const teamId = raw.teamId;
    if (teamId >= this.teamCount) {
      return;
    }
    if (seat.teamId === teamId) {
      return;
    }
    seat.teamId = teamId;
    this.syncState();
  }

  /** Owner-only lobby start: enters the countdown (or starts immediately). */
  private handleStartGame(sessionId: string): void {
    if (this.testMode) {
      return;
    }
    if (sessionId !== this.ownerSessionId) {
      return;
    }
    const seat = this.seats.get(sessionId);
    if (seat === undefined || seat.dropped) {
      return;
    }
    if (this.roomPhase !== 'waiting') {
      return;
    }
    this.startCountdown();
  }

  /** Voluntary drop of all carried Stone pieces during a live match. */
  private handleDropStone(sessionId: string): void {
    if (this.testMode) {
      return;
    }
    const seat = this.seats.get(sessionId);
    if (seat === undefined || seat.dropped || seat.playerId === null) {
      return;
    }
    if (this.roomPhase !== 'playing' && this.roomPhase !== 'overtime') {
      return;
    }
    const world = this.world;
    if (world === null || world.matchEnded) {
      return;
    }
    const player = world.players.get(seat.playerId);
    if (
      player === undefined ||
      !player.connected ||
      !player.alive ||
      !player.spawned
    ) {
      return;
    }
    world.dropCarriedStonesVoluntary(player.id);
  }

  /** Test room: steps the world, keeps the dummy passive and resets it on death. */
  private tickTestRoom(dt: number): void {
    const world = this.world;
    if (world === null) {
      return;
    }
    const existingDropIds = new Set(world.drops.keys());
    world.step(dt);
    if (this.testDummyId !== null) {
      const dummy = world.players.get(this.testDummyId);
      if (dummy !== undefined && !dummy.alive) {
        const spawn = TEST_ROOM_CONFIG.dummySpawn;
        dummy.x = spawn.x;
        dummy.y = spawn.y;
        dummy.alive = true;
        dummy.spawned = true;
        dummy.hp = dummy.maxHp;
        dummy.stamina = dummy.maxStamina;
        dummy.overloaded = false;
        dummy.recallAnchor = null;
        dummy.counterUntil = 0;
        dummy.counterInvulnerableUntil = 0;
        dummy.pullSourceId = null;
        dummy.pullTimeLeft = 0;
        dummy.grappleTarget = null;
        dummy.knockbackX = 0;
        dummy.knockbackY = 0;
        dummy.knockbackTimeLeft = 0;
        dummy.dashRemaining = 0;
        dummy.dashDirX = 0;
        dummy.dashDirY = 0;
        dummy.dashSpeed = 0;
        dummy.respawnAt = null;
        dummy.protectedUntil = 0;
        dummy.inputQueue = [];
        dummy.lastDamageAt = world.now;
        dummy.connected = false;
        for (const [dropId, drop] of world.drops) {
          if (!existingDropIds.has(dropId) && drop.kind === 'spark') {
            world.drops.delete(dropId);
          }
        }
      }
    }
    this.roomPhase = 'playing';
    this.countdownRemaining = 0;
    this.resultHoldRemaining = 0;
  }

  private tickRoom(dt: number): void {
    if (this.testMode) {
      this.tickTestRoom(dt);
      return;
    }
    if (this.roomPhase === 'waiting') {
      return;
    }

    if (this.roomPhase === 'countdown') {
      this.countdownRemaining -= dt;
      if (this.countdownRemaining <= 1e-9) {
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
    this.world.squadsMode = this.mode === 'squads';
    this.clearEntitySchemas();
    this.state.winnerId = -1;
    this.state.winnerTeamId = -1;
    this.state.endReason = '';
    this.roomPhase = 'playing';
    this.countdownRemaining = 0;
    this.resultHoldRemaining = 0;

    for (const sessionId of this.seatOrder) {
      const seat = this.seats.get(sessionId);
      if (seat === undefined) continue;
      const player = this.world.addUnspawnedPlayer(sessionId, seat.teamId);
      this.world.setLoadout(player.id, seat.lmbSpellId, seat.rmbSpellId);
      this.world.setUsername(player.id, seat.username);
      seat.playerId = player.id;
      seat.dropped = false;
      const schema = new PlayerSchema();
      schema.sessionId = sessionId;
      this.playerSchemas.set(player.id, schema);
      this.state.players.set(String(player.id), schema);
    }
  }

  private finishMatch(): void {
    if (this.world !== null) {
      this.world.clearTransientEntities();
    }
    this.roomPhase = 'ended';
    this.resultHoldRemaining = RESULT_HOLD_SEC;
  }

  private clearEntitySchemas(): void {
    for (const schema of this.playerSchemas.values()) {
      this.removeSchemaFromAllViews(schema);
    }
    for (const schema of this.projectileSchemas.values()) {
      this.removeSchemaFromAllViews(schema);
    }
    for (const schema of this.mobSchemas.values()) {
      this.removeSchemaFromAllViews(schema);
    }
    for (const schema of this.wallSchemas.values()) {
      this.removeSchemaFromAllViews(schema);
    }
    for (const schema of this.dropSchemas.values()) {
      this.removeSchemaFromAllViews(schema);
    }
    for (const schema of this.puddleSchemas.values()) {
      this.removeSchemaFromAllViews(schema);
    }
    for (const schema of this.cinderFieldSchemas.values()) {
      this.removeSchemaFromAllViews(schema);
    }
    for (const schema of this.cinderBlastSchemas.values()) {
      this.removeSchemaFromAllViews(schema);
    }
    for (const schema of this.stompPulseSchemas.values()) {
      this.removeSchemaFromAllViews(schema);
    }
    for (const schema of this.fuseSchemas.values()) {
      this.removeSchemaFromAllViews(schema);
    }
    for (const schema of this.hookSchemas.values()) {
      this.removeSchemaFromAllViews(schema);
    }
    for (const schema of this.mobProjectileSchemas.values()) {
      this.removeSchemaFromAllViews(schema);
    }
    for (const schema of this.allySchemas.values()) {
      this.removeSchemaFromAllViews(schema);
    }
    this.playerSchemas.clear();
    this.projectileSchemas.clear();
    this.mobSchemas.clear();
    this.wallSchemas.clear();
    this.dropSchemas.clear();
    this.puddleSchemas.clear();
    this.cinderFieldSchemas.clear();
    this.cinderBlastSchemas.clear();
    this.stompPulseSchemas.clear();
    this.fuseSchemas.clear();
    this.hookSchemas.clear();
    this.mobProjectileSchemas.clear();
    this.allySchemas.clear();
    this.state.players.clear();
    this.state.allies.clear();
    this.state.projectiles.clear();
    this.state.mobs.clear();
    this.state.walls.clear();
    this.state.drops.clear();
    this.state.puddles.clear();
    this.state.cinderFields.clear();
    this.state.cinderBlasts.clear();
    this.state.stompPulses.clear();
    this.state.fuses.clear();
    this.state.hooks.clear();
    this.state.mobProjectiles.clear();
  }

  private resetToLobby(): void {
    this.world = null;
    this.clearEntitySchemas();
    this.state.winnerId = -1;
    this.state.winnerTeamId = -1;
    this.state.endReason = '';
    this.roomPhase = 'waiting';
    this.countdownRemaining = 0;
    this.resultHoldRemaining = 0;

    for (const [sessionId, seat] of [...this.seats]) {
      if (seat.dropped) {
        this.seats.delete(sessionId);
        const orderIndex = this.seatOrder.indexOf(sessionId);
        if (orderIndex >= 0) {
          this.seatOrder.splice(orderIndex, 1);
        }
        seat.view.dispose();
        continue;
      }
      seat.playerId = null;
      seat.dropped = false;
    }
    this.ensureOwner();
    this.syncState();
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
    this.ensureOwner();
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
    this.ensureOwner();
    this.evaluateEndAfterRemoval();
    this.syncState();
  }

  /**
   * Removes a test-room seat without the normal death/reconnect/match-end
   * pipeline; the test room never ends and has no elimination rules.
   */
  private removeTestSeat(sessionId: string): void {
    const seat = this.seats.get(sessionId);
    if (seat === undefined) {
      return;
    }
    if (this.world !== null && seat.playerId !== null) {
      const playerId = seat.playerId;
      this.world.clearTestRunes(playerId);
      this.world.removePlayer(playerId);
      const schema = this.playerSchemas.get(playerId);
      if (schema !== undefined) {
        this.removeSchemaFromAllViews(schema);
        this.playerSchemas.delete(playerId);
        this.state.players.delete(String(playerId));
      }
    }
    this.seats.delete(sessionId);
    const orderIndex = this.seatOrder.indexOf(sessionId);
    if (orderIndex >= 0) {
      this.seatOrder.splice(orderIndex, 1);
    }
    seat.view.dispose();
    this.syncState();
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
    schema:
      | PlayerSchema
      | ProjectileSchema
      | MobSchema
      | WallSchema
      | DropSchema
      | PuddleSchema
      | CinderFieldSchema
      | CinderBlastSchema
      | StompPulseSchema
      | FuseSchema
      | HookSchema
      | MobProjectileSchema
      | AllySchema,
  ): void {
    for (const seat of this.seats.values()) {
      if (seat.view.has(schema)) {
        seat.view.remove(schema);
      }
    }
  }

  private syncMap<T, S extends object>(
    source: readonly T[],
    getId: (value: T) => number,
    schemas: Map<number, S>,
    target: SchemaMap<S>,
    create: () => S,
    update: (schema: S, value: T) => void,
  ): void {
    const activeIds = new Set<number>();
    for (const value of source) {
      const id = getId(value);
      activeIds.add(id);
      let schema = schemas.get(id);
      if (schema === undefined) {
        schema = create();
        schemas.set(id, schema);
        target.set(String(id), schema);
      }
      update(schema, value);
    }
    for (const id of [...schemas.keys()]) {
      if (activeIds.has(id)) continue;
      const schema = schemas.get(id);
      if (schema !== undefined) {
        this.removeSchemaFromAllViews(schema as never);
        target.delete(String(id));
      }
      schemas.delete(id);
    }
  }

  private resetStoneSchemas(): void {
    this.state.ascensionHolderId = -1;
    this.state.ascensionEndsAt = 0;
    STONE_IDS.forEach((stoneId, index) => {
      const schema = this.state.stones[index];
      if (schema === undefined) return;
      const altar = STARTER_MAP.sanctums[index]?.altar ?? { x: 0, y: 0 };
      schema.stoneId = stoneId;
      schema.x = altar.x;
      schema.y = altar.y;
      schema.state = 'sealed';
      schema.holderId = -1;
    });
  }

  private allocateSeatKey(): string {
    const key = String(this.nextSeatKey);
    this.nextSeatKey += 1;
    return key;
  }

  /**
   * Auto-balances a new Squads seat onto the team with the fewest seated
   * players (reserved dropped seats included); ties go to the lowest index.
   * FFA seats never belong to a team.
   */
  private assignTeam(): number | null {
    if (this.mode !== 'squads' || this.teamCount < 2) {
      return null;
    }
    const counts = new Array<number>(this.teamCount).fill(0);
    for (const seat of this.seats.values()) {
      if (
        seat.teamId !== null &&
        seat.teamId >= 0 &&
        seat.teamId < this.teamCount
      ) {
        counts[seat.teamId] = (counts[seat.teamId] ?? 0) + 1;
      }
    }
    let best = 0;
    for (let team = 1; team < counts.length; team += 1) {
      if ((counts[team] ?? 0) < (counts[best] ?? 0)) {
        best = team;
      }
    }
    return best;
  }

  /**
   * Keeps the current owner while their seat exists and is not dropped;
   * otherwise transfers ownership to the earliest still-connected seat in
   * `seatOrder`, or clears it when no connected seat remains.
   */
  private ensureOwner(): void {
    const current = this.ownerSessionId;
    if (current !== null) {
      const currentSeat = this.seats.get(current);
      if (currentSeat !== undefined && !currentSeat.dropped) {
        return;
      }
    }
    this.ownerSessionId = null;
    for (const sessionId of this.seatOrder) {
      const seat = this.seats.get(sessionId);
      if (seat !== undefined && !seat.dropped) {
        this.ownerSessionId = sessionId;
        return;
      }
    }
  }

  /**
   * Reconcilies seat teams after an owner mode/teamCount change (waiting
   * phase): FFA clears all teams; Squads keeps still-valid teams and
   * auto-balances the rest to the fewest-populated team (ties lowest index)
   * in deterministic seatOrder order.
   */
  private reconcileTeams(): void {
    if (this.mode !== 'squads' || this.teamCount < 2) {
      for (const seat of this.seats.values()) {
        seat.teamId = null;
      }
      return;
    }
    const counts = new Array<number>(this.teamCount).fill(0);
    const unassigned: SeatBinding[] = [];
    for (const sessionId of this.seatOrder) {
      const seat = this.seats.get(sessionId);
      if (seat === undefined) {
        continue;
      }
      if (
        seat.teamId !== null &&
        seat.teamId >= 0 &&
        seat.teamId < this.teamCount
      ) {
        counts[seat.teamId] = (counts[seat.teamId] ?? 0) + 1;
      } else {
        unassigned.push(seat);
      }
    }
    for (const seat of unassigned) {
      let best = 0;
      for (let team = 1; team < this.teamCount; team += 1) {
        if ((counts[team] ?? 0) < (counts[best] ?? 0)) {
          best = team;
        }
      }
      seat.teamId = best;
      counts[best] = (counts[best] ?? 0) + 1;
    }
  }

  private syncLobbySeats(): void {
    // ADR-005 §1 / RULES §8.4: the lobby roster is lobby-only.
    if (this.roomPhase === 'playing' || this.roomPhase === 'overtime') {
      this.state.seats.clear();
      return;
    }
    const active = new Set<string>();
    for (const seat of this.seats.values()) {
      active.add(seat.seatKey);
      let entry = this.state.seats.get(seat.seatKey);
      const teamId = seat.teamId ?? 255;
      if (entry === undefined) {
        entry = new SeatSchema();
        entry.teamId = teamId;
        entry.username = seat.username;
        this.state.seats.set(seat.seatKey, entry);
      } else {
        if (entry.teamId !== teamId) {
          entry.teamId = teamId;
        }
        if (entry.username !== seat.username) {
          entry.username = seat.username;
        }
      }
    }
    for (const key of [...this.state.seats.keys()]) {
      if (!active.has(key)) {
        this.state.seats.delete(key);
      }
    }
  }

  private syncState(): void {
    this.state.connectedPlayers = this.seats.size;
    this.syncLobbySeats();
    const ownerSeat =
      this.ownerSessionId !== null
        ? this.seats.get(this.ownerSessionId)
        : undefined;
    this.state.ownerSeatKey = ownerSeat?.seatKey ?? '';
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
      this.state.winnerTeamId = -1;
      this.state.endReason = '';
      this.state.archonWarning = false;
      this.resetStoneSchemas();
      return;
    }

    this.state.tick = world.tick;
    this.state.simulationTime = world.now;
    this.state.phase = this.roomPhase;
    this.state.countdownSecondsLeft = 0;
    this.state.winnerId =
      world.matchEnded && world.winnerId !== null ? world.winnerId : -1;
    this.state.winnerTeamId =
      world.matchEnded && world.winnerTeamId !== null ? world.winnerTeamId : -1;
    this.state.endReason = world.endReason ?? '';
    this.state.ascensionHolderId = world.ascension?.holderId ?? -1;
    this.state.ascensionEndsAt = world.ascension?.endsAt ?? 0;
    this.state.archonWarning = world.pve.archonWarned;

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
      schema.visionMultiplier = player.stats.visionMultiplier;
      schema.alive = player.alive;
      schema.spawned = player.spawned;
      schema.username = player.username;
      schema.overloaded = player.overloaded;
      schema.lmbSpellId = player.lmbSpellId;
      schema.rmbSpellId = player.rmbSpellId;
      schema.lmbReadyAt = player.lmbReadyAt;
      schema.rmbReadyAt = player.rmbReadyAt;
      schema.lmbCooldownSec = player.lmbCooldownSec;
      schema.rmbCooldownSec = player.rmbCooldownSec;
      schema.rune0 = player.runes[0] ?? '';
      schema.rune1 = player.runes[1] ?? '';
      schema.rune2 = player.runes[2] ?? '';
      schema.rune3 = player.runes[3] ?? '';
      schema.respawnAt = player.respawnAt ?? 0;
      schema.protectedUntil = player.protectedUntil;
      schema.dashRemaining = player.dashRemaining;
      schema.dashDirX = player.dashDirX;
      schema.dashDirY = player.dashDirY;
      schema.lastProcessedSeq = player.lastProcessedSeq;
      let mask = 0;
      STONE_IDS.forEach((stoneId, index) => {
        if (player.stones.has(stoneId)) {
          mask |= 1 << index;
        }
      });
      schema.stonesMask = mask;
      schema.teamId = player.teamId ?? 255;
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
    // FEAT-017: team-visible ally markers exist only for Squads players.
    this.syncMap(
      orderedPlayers.filter((player) => player.teamId !== null),
      (player) => player.id,
      this.allySchemas,
      this.state.allies,
      () => new AllySchema(),
      (schema, player) => {
        schema.teamId = player.teamId ?? 255;
        schema.x = player.x;
        schema.y = player.y;
        schema.alive = player.alive;
      },
    );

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

    this.syncMap(
      [...world.mobs.values()].sort((a, b) => a.id - b.id),
      (mob) => mob.id,
      this.mobSchemas,
      this.state.mobs,
      () => new MobSchema(),
      (schema, mob) => {
        schema.kind = mob.kind;
        schema.x = mob.x;
        schema.y = mob.y;
        schema.hp = mob.hp;
        schema.maxHp = mob.maxHp;
        schema.radius = mob.radius;
        schema.alive = mob.alive;
        schema.state = mob.state;
        schema.telegraphKind = mob.telegraphKind ?? '';
        schema.telegraphUntil = mob.telegraphUntil ?? 0;
        schema.targetId = mob.targetId ?? -1;
      },
    );
    this.syncMap(
      [...world.runicWalls.values()].sort((a, b) => a.id - b.id),
      (wall) => wall.id,
      this.wallSchemas,
      this.state.walls,
      () => new WallSchema(),
      (schema, wall) => {
        schema.ownerId = wall.ownerId;
        schema.x = wall.center.x;
        schema.y = wall.center.y;
        schema.rotation = wall.rotation;
        schema.expiresAt = wall.expiresAt;
      },
    );
    this.syncMap(
      [...world.drops.values()].sort((a, b) => a.id - b.id),
      (drop) => drop.id,
      this.dropSchemas,
      this.state.drops,
      () => new DropSchema(),
      (schema, drop) => {
        schema.kind = drop.kind;
        schema.x = drop.x;
        schema.y = drop.y;
        schema.radius = drop.radius;
        schema.runeId = drop.runeId ?? '';
        schema.stoneId = drop.stoneId ?? '';
        schema.expiresAt = drop.expiresAt ?? 0;
      },
    );
    this.syncMap(
      [...world.puddles.values()].sort((a, b) => a.id - b.id),
      (puddle) => puddle.id,
      this.puddleSchemas,
      this.state.puddles,
      () => new PuddleSchema(),
      (schema, puddle) => {
        schema.ownerId = puddle.ownerId;
        schema.x = puddle.x;
        schema.y = puddle.y;
        schema.radius = puddle.radius;
        schema.ticksDone = puddle.ticksDone;
        schema.maxTicks = puddle.maxTicks;
      },
    );
    this.syncMap(
      [...world.cinderFields.values()].sort((a, b) => a.id - b.id),
      (field) => field.id,
      this.cinderFieldSchemas,
      this.state.cinderFields,
      () => new CinderFieldSchema(),
      (schema, field) => {
        schema.ownerId = field.ownerId;
        schema.x = field.x;
        schema.y = field.y;
        schema.radius = field.radius;
        schema.ticksDone = field.ticksDone;
        schema.maxTicks = field.maxTicks;
        schema.expiresAt = field.expiresAt;
      },
    );
    this.syncMap(
      [...world.cinderBlasts.values()].sort((a, b) => a.id - b.id),
      (blast) => blast.id,
      this.cinderBlastSchemas,
      this.state.cinderBlasts,
      () => new CinderBlastSchema(),
      (schema, blast) => {
        schema.x = blast.x;
        schema.y = blast.y;
        schema.radius = blast.radius;
        schema.startedAt = blast.startedAt;
        schema.expiresAt = blast.expiresAt;
      },
    );
    this.syncMap(
      [...world.stompPulses.values()].sort((a, b) => a.id - b.id),
      (pulse) => pulse.id,
      this.stompPulseSchemas,
      this.state.stompPulses,
      () => new StompPulseSchema(),
      (schema, pulse) => {
        schema.x = pulse.x;
        schema.y = pulse.y;
        schema.radius = pulse.radius;
        schema.startedAt = pulse.startedAt;
        schema.expiresAt = pulse.expiresAt;
      },
    );
    this.syncMap(
      [...world.fuses.values()].sort((a, b) => a.id - b.id),
      (fuse) => fuse.id,
      this.fuseSchemas,
      this.state.fuses,
      () => new FuseSchema(),
      (schema, fuse) => {
        schema.ownerId = fuse.ownerId;
        schema.targetId = fuse.targetId;
        schema.detonateAt = fuse.detonateAt;
      },
    );
    this.syncMap(
      [...world.hooks.values()].sort((a, b) => a.id - b.id),
      (hook) => hook.id,
      this.hookSchemas,
      this.state.hooks,
      () => new HookSchema(),
      (schema, hook) => {
        schema.ownerId = hook.ownerId;
        schema.x = hook.x;
        schema.y = hook.y;
      },
    );
    this.syncMap(
      [...world.mobProjectiles.values()].sort((a, b) => a.id - b.id),
      (projectile) => projectile.id,
      this.mobProjectileSchemas,
      this.state.mobProjectiles,
      () => new MobProjectileSchema(),
      (schema, projectile) => {
        schema.ownerMobId = projectile.ownerMobId;
        schema.x = projectile.x;
        schema.y = projectile.y;
        schema.radius = projectile.radius;
      },
    );

    this.syncStones(world);
    this.updateClientViews(world);
  }

  private syncStones(world: World): void {
    STONE_IDS.forEach((stoneId, index) => {
      const schema = this.state.stones[index];
      if (schema === undefined) return;
      let holder: { x: number; y: number; id: number } | null = null;
      const holderPlayer = [...world.players.values()].find(
        (player) => player.alive && player.stones.has(stoneId),
      );
      if (holderPlayer !== undefined) {
        holder = { x: holderPlayer.x, y: holderPlayer.y, id: holderPlayer.id };
      }
      const ground = [...world.drops.values()].find(
        (drop) => drop.kind === 'stone' && drop.stoneId === stoneId,
      );
      const altar = STARTER_MAP.sanctums[index]?.altar ?? { x: 0, y: 0 };
      schema.stoneId = stoneId;
      if (holder !== null) {
        schema.x = holder.x;
        schema.y = holder.y;
        schema.state = 'held';
        schema.holderId = holder.id;
      } else if (ground !== undefined) {
        schema.x = ground.x;
        schema.y = ground.y;
        schema.state = 'ground';
        schema.holderId = -1;
      } else {
        schema.x = altar.x;
        schema.y = altar.y;
        schema.state = world.unsealedSanctums.has(index)
          ? 'ground'
          : 'sealed';
        schema.holderId = -1;
      }
    });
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
            // Unspawned players are hidden from everyone else (RULES §3.5).
            visible =
              other.spawned &&
              Math.hypot(other.x - viewer.x, other.y - viewer.y) <=
                visionRadius;
          }
        }
        this.setSchemaVisible(seat.view, schema, visible);
      }

      for (const [playerId, schema] of this.allySchemas) {
        const allyPlayer = world.players.get(playerId);
        // Unspawned teammates stay hidden until first spawn; own entry remains.
        const visible =
          allyPlayer !== undefined &&
          seat.teamId !== null &&
          allyPlayer.teamId === seat.teamId &&
          (allyPlayer.spawned || playerId === seat.playerId);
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
      for (const [mobId, schema] of this.mobSchemas) {
        const mob = world.mobs.get(mobId);
        const visible =
          mob !== undefined &&
          Math.hypot(mob.x - viewer.x, mob.y - viewer.y) <=
            visionRadius + mob.radius + 40;
        this.setSchemaVisible(seat.view, schema, visible);
      }
      for (const [wallId, schema] of this.wallSchemas) {
        const wall = world.runicWalls.get(wallId);
        const visible =
          wall !== undefined &&
          Math.hypot(wall.center.x - viewer.x, wall.center.y - viewer.y) <=
            visionRadius + 140;
        this.setSchemaVisible(seat.view, schema, visible);
      }
      for (const [dropId, schema] of this.dropSchemas) {
        const drop = world.drops.get(dropId);
        const visible =
          drop !== undefined &&
          Math.hypot(drop.x - viewer.x, drop.y - viewer.y) <=
            visionRadius + drop.radius + 20;
        this.setSchemaVisible(seat.view, schema, visible);
      }
      for (const [puddleId, schema] of this.puddleSchemas) {
        const puddle = world.puddles.get(puddleId);
        const visible =
          puddle !== undefined &&
          Math.hypot(puddle.x - viewer.x, puddle.y - viewer.y) <=
            visionRadius + puddle.radius + 40;
        this.setSchemaVisible(seat.view, schema, visible);
      }
      for (const [fieldId, schema] of this.cinderFieldSchemas) {
        const field = world.cinderFields.get(fieldId);
        const visible =
          field !== undefined &&
          Math.hypot(field.x - viewer.x, field.y - viewer.y) <=
            visionRadius + field.radius + 40;
        this.setSchemaVisible(seat.view, schema, visible);
      }
      for (const [blastId, schema] of this.cinderBlastSchemas) {
        const blast = world.cinderBlasts.get(blastId);
        const visible =
          blast !== undefined &&
          Math.hypot(blast.x - viewer.x, blast.y - viewer.y) <=
            visionRadius + blast.radius + 40;
        this.setSchemaVisible(seat.view, schema, visible);
      }
      for (const [pulseId, schema] of this.stompPulseSchemas) {
        const pulse = world.stompPulses.get(pulseId);
        const visible =
          pulse !== undefined &&
          Math.hypot(pulse.x - viewer.x, pulse.y - viewer.y) <=
            visionRadius + pulse.radius + 40;
        this.setSchemaVisible(seat.view, schema, visible);
      }
      for (const [fuseId, schema] of this.fuseSchemas) {
        const fuse = world.fuses.get(fuseId);
        const target =
          fuse === undefined ? undefined : world.players.get(fuse.targetId);
        const visible =
          target !== undefined &&
          target.alive &&
          Math.hypot(target.x - viewer.x, target.y - viewer.y) <=
            visionRadius + 40;
        this.setSchemaVisible(seat.view, schema, visible);
      }
      for (const [hookId, schema] of this.hookSchemas) {
        const hook = world.hooks.get(hookId);
        const visible =
          hook !== undefined &&
          Math.hypot(hook.x - viewer.x, hook.y - viewer.y) <=
            visionRadius + 40;
        this.setSchemaVisible(seat.view, schema, visible);
      }
      for (const [projectileId, schema] of this.mobProjectileSchemas) {
        const projectile = world.mobProjectiles.get(projectileId);
        const visible =
          projectile !== undefined &&
          Math.hypot(projectile.x - viewer.x, projectile.y - viewer.y) <=
            visionRadius + projectile.radius + 40;
        this.setSchemaVisible(seat.view, schema, visible);
      }
    }
  }

  private setSchemaVisible(
    view: StateView,
    schema:
      | PlayerSchema
      | ProjectileSchema
      | MobSchema
      | WallSchema
      | DropSchema
      | PuddleSchema
      | CinderFieldSchema
      | CinderBlastSchema
      | StompPulseSchema
      | FuseSchema
      | HookSchema
      | MobProjectileSchema
      | AllySchema,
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
