import { Client, type Room } from '@colyseus/sdk';
import {
  CLIENT_MESSAGES,
  DEFAULT_LOADOUT,
  INPUT_HELD,
  INPUT_PRESSED,
  LMB_SPELL_IDS,
  LMB_SPELLS,
  RMB_SPELL_IDS,
  RMB_SPELLS,
  ROOM_NAME,
  RUNES,
  SERVER_MESSAGES,
  SIM_DT_SEC,
  STARTER_MAP,
  USERNAME_MAX_LENGTH,
  isLmbSpellId,
  isRmbSpellId,
  sanitizeUsername,
  sanitizeUsernameInput,
  type InputFrame,
  type LoadoutMessage,
  type LmbSpellId,
  type ReviveMessage,
  type RmbSpellId,
  type RuneId,
  type UsernameMessage,
  type WelcomeMessage,
} from '@spellrune/shared';
import {
  LocalPredictor,
  type ServerLocalSnapshot,
} from './net/prediction.js';
import {
  InterpolationBuffer,
  extractSnapshot,
  findLocalPlayer,
  type ClientPlayerState,
  type ClientState,
} from './net/state.js';
import {
  SceneRenderer,
  type RenderExtras,
  type RenderPlayer,
} from './render/scene.js';
import './style.css';

const SERVER_URL =
  import.meta.env.VITE_SERVER_URL ?? 'ws://localhost:2567';
const USERNAME_STORAGE_KEY = 'spellrune.username';

function readStoredUsername(): string {
  try {
    return sanitizeUsername(window.localStorage.getItem(USERNAME_STORAGE_KEY));
  } catch {
    return '';
  }
}

function storeUsername(value: string): void {
  try {
    window.localStorage.setItem(USERNAME_STORAGE_KEY, value);
  } catch {
    // Storage may be unavailable (private mode); keep the in-memory value.
  }
}

function clearGameplayInput(input: InputState): void {
  input.keys.clear();
  input.mouseDown = false;
  input.lmbPressed = false;
  input.rmbPressed = false;
  input.dashPressed = false;
  input.swapSlot = null;
}

interface InputState {
  readonly keys: Set<string>;
  mouseDown: boolean;
  pointerX: number;
  pointerY: number;
  lmbPressed: boolean;
  rmbPressed: boolean;
  dashPressed: boolean;
  swapSlot: number | null;
}

interface UiState {
  phase: string;
  connectedPlayers: number;
  countdownSecondsLeft: number;
  winnerId: number;
  endReason: string;
  simulationTime: number;
  ascensionHolderId: number;
  ascensionEndsAt: number;
  archonWarning: boolean;
}

function requireElement<T extends Element>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (element === null) {
    throw new Error(`Missing element ${selector}`);
  }
  return element;
}

async function bootstrap(): Promise<void> {
  const host = requireElement<HTMLDivElement>('#app');
  const statusElement = requireElement<HTMLParagraphElement>('#status');
  const hpFill = requireElement<HTMLDivElement>('#hp-fill');
  const hpText = requireElement<HTMLSpanElement>('#hp-text');
  const staminaFill = requireElement<HTMLDivElement>('#stamina-fill');
  const staminaText = requireElement<HTMLSpanElement>('#stamina-text');
  const spellLabel = requireElement<HTMLParagraphElement>('#spell-label');
  const runesElement = requireElement<HTMLDivElement>('#runes');
  const stonesElement = requireElement<HTMLDivElement>('#stones');
  const bannerElement = requireElement<HTMLDivElement>('#banner');
  const minimap = requireElement<HTMLCanvasElement>('#minimap');
  const minimapContext = minimap.getContext('2d');
  const overlayElement = requireElement<HTMLElement>('#overlay');
  const lmbSelector = requireElement<HTMLDivElement>('#lmb-selector');
  const rmbSelector = requireElement<HTMLDivElement>('#rmb-selector');
  const overlayRunesElement = requireElement<HTMLDivElement>('#overlay-runes');
  const reviveButton = requireElement<HTMLButtonElement>('#revive-button');
  const usernameInput = requireElement<HTMLInputElement>('#username-input');

  const runeSlots: HTMLDivElement[] = [];
  for (let index = 0; index < 4; index += 1) {
    const slot = document.createElement('div');
    slot.className = 'rune-slot rune-slot--empty';
    slot.textContent = '—';
    runesElement.appendChild(slot);
    runeSlots.push(slot);
  }
  const stonePips: HTMLSpanElement[] = [];
  for (const name of ['Sulfur', 'Mercury', 'Salt']) {
    const pip = document.createElement('span');
    pip.className = 'stone-pip';
    pip.textContent = name;
    stonesElement.appendChild(pip);
    stonePips.push(pip);
  }

  const overlayRuneSlots: HTMLDivElement[] = [];
  for (let index = 0; index < 4; index += 1) {
    const slot = document.createElement('div');
    slot.className = 'rune-slot rune-slot--empty';
    slot.textContent = '—';
    overlayRunesElement.appendChild(slot);
    overlayRuneSlots.push(slot);
  }

  let isSeated = false;
  let overlayVisible = false;
  let overlaySyncedPlayer: string | null = null;
  let username = readStoredUsername();
  let selectedLmb: LmbSpellId = DEFAULT_LOADOUT.lmbSpellId;
  let selectedRmb: RmbSpellId = DEFAULT_LOADOUT.rmbSpellId;
  usernameInput.maxLength = USERNAME_MAX_LENGTH;
  usernameInput.value = username;

  const lmbButtons = new Map<LmbSpellId, HTMLButtonElement>();
  for (const spellId of LMB_SPELL_IDS) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'spell-option';
    button.textContent = LMB_SPELLS[spellId].name;
    button.dataset.spellId = spellId;
    button.addEventListener('click', () => selectLoadout(spellId, selectedRmb));
    lmbSelector.appendChild(button);
    lmbButtons.set(spellId, button);
  }
  const rmbButtons = new Map<RmbSpellId, HTMLButtonElement>();
  for (const spellId of RMB_SPELL_IDS) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'spell-option';
    button.textContent = RMB_SPELLS[spellId].name;
    button.dataset.spellId = spellId;
    button.addEventListener('click', () => selectLoadout(selectedLmb, spellId));
    rmbSelector.appendChild(button);
    rmbButtons.set(spellId, button);
  }

  const renderer = await SceneRenderer.create(host);
  const interpolation = new InterpolationBuffer();
  const input: InputState = {
    keys: new Set<string>(),
    mouseDown: false,
    pointerX: window.innerWidth / 2,
    pointerY: window.innerHeight / 2,
    lmbPressed: false,
    rmbPressed: false,
    dashPressed: false,
    swapSlot: null,
  };
  const uiState: UiState = {
    phase: 'waiting',
    connectedPlayers: 0,
    countdownSecondsLeft: 0,
    winnerId: -1,
    endReason: '',
    simulationTime: 0,
    ascensionHolderId: -1,
    ascensionEndsAt: 0,
    archonWarning: false,
  };

  bindInput(input, () => overlayVisible);
  statusElement.textContent = 'Connecting…';

  let room: Room;
  try {
    const client = new Client(SERVER_URL);
    room = await client.joinOrCreate(ROOM_NAME, {});
  } catch (error) {
    console.error(error);
    statusElement.textContent = 'Connection failed — is the server running?';
    return;
  }

  let connected = true;
  let predictor: LocalPredictor | null = null;
  let localKey: string | null = null;
  let latestLocal: ClientPlayerState | null = null;
  let inputSeq = 0;
  let accumulator = 0;

  room.onMessage(SERVER_MESSAGES.WELCOME, (message: WelcomeMessage) => {
    isSeated = message.seated;
    console.info(
      `Connected to room ${message.roomId} at ${message.simulationTickHz} Hz`,
    );
    if (message.seated) {
      sendUsername();
      sendLoadout();
    }
    updateOverlay(latestLocal);
  });
  room.onMessage('*', () => undefined);

  function sendUsername(): void {
    if (!connected) return;
    const message: UsernameMessage = { username };
    room.send(CLIENT_MESSAGES.USERNAME, message);
  }

  function sendLoadout(): void {
    if (!connected) return;
    const message: LoadoutMessage = {
      lmbSpellId: selectedLmb,
      rmbSpellId: selectedRmb,
    };
    room.send(CLIENT_MESSAGES.LOADOUT, message);
  }

  function selectLoadout(lmb: LmbSpellId, rmb: RmbSpellId): void {
    if (!isSeated) return;
    selectedLmb = lmb;
    selectedRmb = rmb;
    updateSpellButtons();
    sendLoadout();
  }

  function updateSpellButtons(): void {
    for (const [spellId, button] of lmbButtons) {
      const selected = spellId === selectedLmb;
      button.classList.toggle('spell-option--selected', selected);
      button.setAttribute('aria-pressed', selected ? 'true' : 'false');
    }
    for (const [spellId, button] of rmbButtons) {
      const selected = spellId === selectedRmb;
      button.classList.toggle('spell-option--selected', selected);
      button.setAttribute('aria-pressed', selected ? 'true' : 'false');
    }
  }

  function updateHud(player: ClientPlayerState | null): void {
    statusElement.textContent = connected
      ? `${uiState.phase} · tick ${Math.floor(uiState.simulationTime * 30)} · ${uiState.connectedPlayers} seats`
      : 'Disconnected';

    if (player === null) {
      hpFill.style.width = '0%';
      staminaFill.style.width = '0%';
      hpText.textContent = '—';
      staminaText.textContent = '—';
      spellLabel.textContent =
        uiState.phase === 'waiting' || uiState.phase === 'countdown'
          ? 'Waiting for players…'
          : uiState.phase === 'ended'
            ? 'Match ended'
            : 'Spectating';
      for (const slot of runeSlots) {
        slot.textContent = '—';
        slot.className = 'rune-slot rune-slot--empty';
      }
      for (const pip of stonePips) {
        pip.className = 'stone-pip';
      }
      return;
    }

    const hpRatio = Math.max(0, Math.min(1, player.hp / player.maxHp));
    const staminaRatio = Math.max(
      0,
      Math.min(1, player.stamina / player.maxStamina),
    );
    hpFill.style.width = `${hpRatio * 100}%`;
    staminaFill.style.width = `${staminaRatio * 100}%`;
    hpFill.classList.toggle('bar__fill--low', hpRatio < 0.3);
    staminaFill.classList.toggle('bar__fill--overload', player.overloaded);
    hpText.textContent = `${Math.ceil(player.hp)} / ${Math.ceil(player.maxHp)}`;
    staminaText.textContent = `${Math.floor(player.stamina)} / ${Math.ceil(player.maxStamina)}`;
    spellLabel.textContent = player.alive
      ? `${formatSpell(player.lmbSpellId)} / ${formatSpell(player.rmbSpellId)}${player.overloaded ? ' · OVERLOADED' : ''}`
      : player.spawned
        ? 'Awaiting revive'
        : 'Waiting to spawn';

    const runeIds = [player.rune0, player.rune1, player.rune2, player.rune3];
    runeSlots.forEach((slot, index) => {
      const runeId = runeIds[index] ?? '';
      if (runeId === '') {
        slot.textContent = '—';
        slot.className = 'rune-slot rune-slot--empty';
      } else {
        slot.textContent = RUNES[runeId as RuneId]?.name ?? runeId;
        slot.className = 'rune-slot';
      }
    });
    stonePips.forEach((pip, index) => {
      pip.classList.toggle('stone-pip--held', (player.stonesMask & (1 << index)) !== 0);
    });
  }

  function updateBanner(): void {
    let text = '';
    if (uiState.phase === 'waiting') {
      text = `Waiting for players… (${uiState.connectedPlayers})`;
    } else if (uiState.phase === 'countdown') {
      text = `Match starts in ${Math.max(1, Math.ceil(uiState.countdownSecondsLeft))}s`;
    } else if (uiState.phase === 'ended') {
      if (uiState.winnerId === -1) {
        text = 'DRAW';
      } else if (localKey !== null && Number(localKey) === uiState.winnerId) {
        text = `VICTORY — ${uiState.endReason}`;
      } else {
        text = `DEFEAT — ${uiState.endReason}`;
      }
    } else if (uiState.ascensionHolderId !== -1) {
      const remaining = Math.max(
        0,
        Math.ceil(uiState.ascensionEndsAt - uiState.simulationTime),
      );
      const holding =
        localKey !== null && Number(localKey) === uiState.ascensionHolderId;
      text = `ASCENSION ${remaining}s${holding ? ' — HOLD THE STONE!' : ''}`;
    } else if (uiState.phase === 'overtime') {
      text = 'OVERTIME';
    }
    if (uiState.archonWarning) {
      text = text === '' ? 'ARCHON INCOMING' : `${text} · ARCHON INCOMING`;
    }
    bannerElement.textContent = text;
    bannerElement.classList.toggle('banner--visible', text !== '');
  }

  function updateOverlayRunes(player: ClientPlayerState | null): void {
    const runeIds =
      player === null
        ? ['', '', '', '']
        : [player.rune0, player.rune1, player.rune2, player.rune3];
    overlayRuneSlots.forEach((slot, index) => {
      const runeId = runeIds[index] ?? '';
      if (runeId === '') {
        slot.textContent = '—';
        slot.className = 'rune-slot rune-slot--empty';
      } else {
        slot.textContent = RUNES[runeId as RuneId]?.name ?? runeId;
        slot.className = 'rune-slot';
      }
    });
  }

  function syncOverlayFromPlayer(player: ClientPlayerState): void {
    if (isLmbSpellId(player.lmbSpellId)) selectedLmb = player.lmbSpellId;
    if (isRmbSpellId(player.rmbSpellId)) selectedRmb = player.rmbSpellId;
    const authoritativeName = sanitizeUsername(player.username);
    if (authoritativeName !== '') {
      if (authoritativeName !== username) {
        username = authoritativeName;
        storeUsername(username);
        usernameInput.value = username;
      }
    } else if (username !== '') {
      // Server has no name yet: keep the stored client name and send it once.
      sendUsername();
    }
    if (
      document.activeElement !== usernameInput &&
      usernameInput.value !== username
    ) {
      usernameInput.value = username;
    }
  }

  function updateOverlay(player: ClientPlayerState | null): void {
    let visible = false;
    if (isSeated) {
      if (uiState.phase === 'waiting' || uiState.phase === 'countdown') {
        visible = true;
      } else if (
        uiState.phase === 'playing' ||
        uiState.phase === 'overtime'
      ) {
        visible = player !== null && (!player.spawned || !player.alive);
      }
    }

    const becameVisible = visible && !overlayVisible;
    if (becameVisible) {
      clearGameplayInput(input);
    }
    overlayVisible = visible;
    overlayElement.classList.toggle('overlay--visible', visible);
    overlayElement.setAttribute('aria-hidden', visible ? 'false' : 'true');
    if (!visible) {
      overlaySyncedPlayer = null;
      return;
    }

    if (player === null) {
      overlaySyncedPlayer = null;
    } else {
      const playerIdentity = `${localKey ?? ''}:${player.sessionId}`;
      if (overlaySyncedPlayer !== playerIdentity) {
        syncOverlayFromPlayer(player);
        overlaySyncedPlayer = playerIdentity;
      }
    }
    updateSpellButtons();
    updateOverlayRunes(player);

    if (uiState.phase === 'waiting' || uiState.phase === 'countdown') {
      reviveButton.disabled = true;
      reviveButton.textContent = 'Waiting for match to start';
      return;
    }
    if (player === null) {
      reviveButton.disabled = true;
      reviveButton.textContent = 'Spawn';
      return;
    }
    if (!player.spawned) {
      reviveButton.disabled = false;
      reviveButton.textContent = 'Spawn';
      return;
    }
    if (!player.alive) {
      const remaining = player.respawnAt - uiState.simulationTime;
      if (remaining > 1e-9) {
        reviveButton.disabled = true;
        const rounded = Math.ceil(remaining * 10) / 10;
        reviveButton.textContent = `Revive (${rounded.toFixed(1)}s)`;
      } else {
        reviveButton.disabled = false;
        reviveButton.textContent = 'Revive';
      }
    }
  }

  function handleState(state: ClientState): void {
    uiState.phase = state.phase;
    uiState.connectedPlayers = state.connectedPlayers;
    uiState.countdownSecondsLeft = state.countdownSecondsLeft;
    uiState.winnerId = state.winnerId;
    uiState.endReason = state.endReason;
    uiState.simulationTime = state.simulationTime;
    uiState.ascensionHolderId = state.ascensionHolderId;
    uiState.ascensionEndsAt = state.ascensionEndsAt;
    uiState.archonWarning = state.archonWarning;

    const local = findLocalPlayer(state, room.sessionId);
    if (local !== null) {
      localKey = local.key;
      latestLocal = local.player;
      if (local.player.spawned) {
        const snapshot: ServerLocalSnapshot = {
          x: local.player.x,
          y: local.player.y,
          aimAngle: local.player.aimAngle,
          stamina: local.player.stamina,
          overloaded: local.player.overloaded,
          alive: local.player.alive,
          lastProcessedSeq: local.player.lastProcessedSeq,
        };
        if (predictor === null) {
          predictor = new LocalPredictor(snapshot, state.simulationTime);
        } else {
          predictor.reconcile(snapshot, state.simulationTime);
        }
      } else {
        // Unspawned players have no arena presence or predictor yet.
        predictor = null;
      }
      interpolation.push(extractSnapshot(state));
    } else {
      predictor = null;
      localKey = null;
      latestLocal = null;
      interpolation.clear();
    }

    updateHud(latestLocal);
    updateBanner();
    updateOverlay(latestLocal);
  }

  room.onStateChange((rawState) => {
    handleState(rawState as unknown as ClientState);
  });

  room.onLeave(() => {
    connected = false;
    statusElement.textContent = 'Disconnected';
  });

  usernameInput.addEventListener('input', () => {
    // Preserve spaces while typing; only rewrite the field when control
    // characters or excess length were actually removed.
    const fieldValue = sanitizeUsernameInput(usernameInput.value);
    if (usernameInput.value !== fieldValue) {
      usernameInput.value = fieldValue;
    }
    const normalized = sanitizeUsername(fieldValue);
    if (normalized === username) {
      return;
    }
    username = normalized;
    storeUsername(username);
    sendUsername();
  });

  usernameInput.addEventListener('blur', () => {
    const normalized = sanitizeUsername(usernameInput.value);
    if (usernameInput.value !== normalized) {
      usernameInput.value = normalized;
    }
    if (normalized === username) {
      return;
    }
    username = normalized;
    storeUsername(username);
    sendUsername();
  });

  reviveButton.addEventListener('click', () => {
    if (reviveButton.disabled || !connected) {
      return;
    }
    const message: ReviveMessage = {};
    room.send(CLIENT_MESSAGES.REVIVE, message);
  });

  function fixedTick(): void {
    if (!connected) {
      return;
    }
    if (overlayVisible) {
      // Overlay owns input while visible; never send gameplay frames.
      clearGameplayInput(input);
      return;
    }

    const aim = renderer.screenToWorld(input.pointerX, input.pointerY);
    const forward = (input.keys.has('KeyD') ? 1 : 0) - (input.keys.has('KeyA') ? 1 : 0);
    const strafe = (input.keys.has('KeyS') ? 1 : 0) - (input.keys.has('KeyW') ? 1 : 0);
    const heldMask =
      (input.mouseDown ? INPUT_HELD.LMB : 0) |
      (input.keys.has('Space') ? INPUT_HELD.DASH : 0);
    const pressedMask =
      (input.lmbPressed ? INPUT_PRESSED.LMB : 0) |
      (input.rmbPressed ? INPUT_PRESSED.RMB : 0) |
      (input.dashPressed ? INPUT_PRESSED.DASH : 0);

    const frame: InputFrame = {
      seq: inputSeq,
      heldMask,
      pressedMask,
      moveX: forward,
      moveY: strafe,
      aimX: aim.x,
      aimY: aim.y,
      swapSlot: input.swapSlot as 0 | 1 | 2 | 3 | null,
    };
    inputSeq += 1;
    input.lmbPressed = false;
    input.rmbPressed = false;
    input.dashPressed = false;
    input.swapSlot = null;

    room.send(CLIENT_MESSAGES.INPUT, frame);
    if (predictor !== null && localKey !== null) {
      predictor.addInput(frame);
    }
  }

  function drawMinimap(
    players: readonly RenderPlayer[],
    extras: RenderExtras,
  ): void {
    if (minimapContext === null) return;
    const width = minimap.width;
    const height = minimap.height;
    minimapContext.clearRect(0, 0, width, height);
    const scale = Math.min(width, height) / (2 * 5600);
    const toX = (x: number) => width / 2 + x * scale;
    const toY = (y: number) => height / 2 + y * scale;

    minimapContext.beginPath();
    STARTER_MAP.bounds.forEach((point, index) => {
      const px = toX(point.x);
      const py = toY(point.y);
      if (index === 0) minimapContext.moveTo(px, py);
      else minimapContext.lineTo(px, py);
    });
    minimapContext.closePath();
    minimapContext.fillStyle = 'rgba(11, 23, 48, 0.9)';
    minimapContext.fill();
    minimapContext.strokeStyle = 'rgba(59, 130, 246, 0.7)';
    minimapContext.lineWidth = 1.5;
    minimapContext.stroke();

    for (const mob of extras.mobs) {
      if (!mob.alive) continue;
      minimapContext.fillStyle =
        mob.kind === 'archon'
          ? '#c084fc'
          : mob.kind === 'warden'
            ? '#f43f5e'
            : '#2dd4bf';
      minimapContext.beginPath();
      minimapContext.arc(toX(mob.x), toY(mob.y), 2, 0, Math.PI * 2);
      minimapContext.fill();
    }
    for (const stone of extras.stones) {
      minimapContext.fillStyle =
        stone.state === 'sealed' ? 'rgba(250, 204, 21, 0.4)' : '#facc15';
      minimapContext.beginPath();
      minimapContext.arc(toX(stone.x), toY(stone.y), 4, 0, Math.PI * 2);
      minimapContext.fill();
    }
    for (const player of players) {
      minimapContext.fillStyle = player.local ? '#53d6ff' : '#f97316';
      minimapContext.beginPath();
      minimapContext.arc(toX(player.x), toY(player.y), 3, 0, Math.PI * 2);
      minimapContext.fill();
    }
  }

  function renderFrame(): void {
    const local = predictor?.state ?? null;
    const camera = local === null ? { x: 0, y: 0 } : { x: local.x, y: local.y };

    const sampled = interpolation.sample(localKey);
    const players: RenderPlayer[] = [];
    if (local !== null && latestLocal !== null && latestLocal.spawned) {
      players.push({
        sessionId: 'local',
        x: local.x,
        y: local.y,
        hp: latestLocal.hp,
        maxHp: latestLocal.maxHp,
        alive: local.alive,
        local: true,
      });
    }
    players.push(...sampled.players);

    renderer.update({
      camera,
      players,
      projectiles: sampled.projectiles,
      extras: sampled.extras,
    });
    drawMinimap(players, sampled.extras);
  }

  renderer.app.ticker.add((ticker) => {
    const deltaSeconds = Math.min(ticker.deltaMS / 1000, 0.25);
    accumulator += deltaSeconds;
    while (accumulator >= SIM_DT_SEC) {
      accumulator -= SIM_DT_SEC;
      fixedTick();
    }
    renderFrame();
  });
}

function bindInput(input: InputState, isBlocked: () => boolean): void {
  window.addEventListener('keydown', (event) => {
    if (isBlocked() || event.repeat) {
      return;
    }
    input.keys.add(event.code);
    if (event.code === 'Space') {
      input.dashPressed = true;
      event.preventDefault();
    }
    if (event.code.startsWith('Digit')) {
      const digit = Number(event.code.slice(5));
      if (digit >= 1 && digit <= 4) {
        input.swapSlot = digit - 1;
      }
    }
  });
  window.addEventListener('keyup', (event) => {
    input.keys.delete(event.code);
  });
  window.addEventListener('blur', () => {
    clearGameplayInput(input);
  });
  window.addEventListener('pointermove', (event) => {
    if (isBlocked()) return;
    input.pointerX = event.clientX;
    input.pointerY = event.clientY;
  });
  window.addEventListener('pointerdown', (event) => {
    if (isBlocked()) return;
    if (event.button === 0) {
      input.mouseDown = true;
      input.lmbPressed = true;
    } else if (event.button === 2) {
      input.rmbPressed = true;
    }
  });
  window.addEventListener('pointerup', (event) => {
    if (event.button === 0) {
      input.mouseDown = false;
    }
  });
  window.addEventListener('contextmenu', (event) => {
    event.preventDefault();
  });
}

function formatSpell(spellId: string): string {
  return spellId
    .split('-')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

void bootstrap();
