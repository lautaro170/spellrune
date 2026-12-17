import { Client, type Room } from '@colyseus/sdk';
import {
  CLIENT_MESSAGES,
  INPUT_HELD,
  INPUT_PRESSED,
  ROOM_NAME,
  SERVER_MESSAGES,
  SIM_DT_SEC,
  type InputFrame,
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
import { SceneRenderer, type RenderPlayer } from './render/scene.js';
import './style.css';

const SERVER_URL =
  import.meta.env.VITE_SERVER_URL ?? 'ws://localhost:2567';

interface InputState {
  readonly keys: Set<string>;
  mouseDown: boolean;
  pointerX: number;
  pointerY: number;
  lmbPressed: boolean;
  dashPressed: boolean;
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

  const renderer = await SceneRenderer.create(host);
  const interpolation = new InterpolationBuffer();
  const input: InputState = {
    keys: new Set<string>(),
    mouseDown: false,
    pointerX: window.innerWidth / 2,
    pointerY: window.innerHeight / 2,
    lmbPressed: false,
    dashPressed: false,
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
  let latestPhase = 'playing';
  let latestTick = 0;
  let connectedPlayers = 0;
  let inputSeq = 0;
  let accumulator = 0;

  room.onMessage(SERVER_MESSAGES.WELCOME, (message: WelcomeMessage) => {
    console.info(
      `Connected to room ${message.roomId} at ${message.simulationTickHz} Hz`,
    );
  });
  // Registering a listener suppresses the SDK's unhandled-message warning.
  room.onMessage('*', () => undefined);

  function updateHud(player: ClientPlayerState | null): void {
    statusElement.textContent = connected
      ? `${latestPhase} · tick ${latestTick} · ${connectedPlayers} connected`
      : 'Disconnected';

    if (player === null) {
      hpFill.style.width = '0%';
      staminaFill.style.width = '0%';
      hpText.textContent = '—';
      staminaText.textContent = '—';
      spellLabel.textContent = 'Waiting for spawn';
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
      ? `${formatSpell(player.lmbSpellId)}${player.overloaded ? ' · OVERLOADED' : ''}`
      : 'Respawning…';
  }

  function handleState(state: ClientState): void {
    latestTick = state.tick;
    latestPhase = state.phase;
    connectedPlayers = state.connectedPlayers;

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
    }

    interpolation.push(extractSnapshot(state));
    updateHud(latestLocal);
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
      (input.dashPressed ? INPUT_PRESSED.DASH : 0);

    const frame: InputFrame = {
      seq: inputSeq,
      heldMask,
      pressedMask,
      moveX: forward,
      moveY: strafe,
      aimX: aim.x,
      aimY: aim.y,
      swapSlot: null,
    };
    inputSeq += 1;
    input.lmbPressed = false;
    input.dashPressed = false;

    room.send(CLIENT_MESSAGES.INPUT, frame);
    if (predictor !== null && localKey !== null) {
      predictor.addInput(frame);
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
    });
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
