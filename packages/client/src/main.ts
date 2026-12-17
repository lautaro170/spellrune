import { Client, type Room } from '@colyseus/sdk';
import {
  CLIENT_MESSAGES,
  INPUT_HELD,
  INPUT_PRESSED,
  ROOM_NAME,
  RUNES,
  SERVER_MESSAGES,
  SIM_DT_SEC,
  STARTER_MAP,
  type InputFrame,
  type RuneId,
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

  bindInput(input);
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
    console.info(
      `Connected to room ${message.roomId} at ${message.simulationTickHz} Hz`,
    );
  });
  room.onMessage('*', () => undefined);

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
      : 'Respawning…';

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
      const snapshot: ServerLocalSnapshot = {
        x: local.player.x,
        y: local.player.y,
        aimAngle: local.player.aimAngle,
        stamina: local.player.stamina,
        overloaded: local.player.overloaded,
        alive: local.player.alive,
        lastProcessedSeq: local.player.lastProcessedSeq,
      };
      localKey = local.key;
      latestLocal = local.player;
      if (predictor === null) {
        predictor = new LocalPredictor(snapshot, state.simulationTime);
      } else {
        predictor.reconcile(snapshot, state.simulationTime);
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
  }

  room.onStateChange((rawState) => {
    handleState(rawState as unknown as ClientState);
  });

  room.onLeave(() => {
    connected = false;
    statusElement.textContent = 'Disconnected';
  });

  function fixedTick(): void {
    if (!connected) {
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
    if (local !== null && latestLocal !== null) {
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

function bindInput(input: InputState): void {
  window.addEventListener('keydown', (event) => {
    if (event.repeat) {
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
    input.keys.clear();
    input.mouseDown = false;
  });
  window.addEventListener('pointermove', (event) => {
    input.pointerX = event.clientX;
    input.pointerY = event.clientY;
  });
  window.addEventListener('pointerdown', (event) => {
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
