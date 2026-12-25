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
  ROOM_CODE_LENGTH,
  ROOM_NAME,
  RUNE_IDS,
  RUNES,
  SERVER_MESSAGES,
  SIM_DT_SEC,
  STARTER_MAP,
  TEST_ROOM_NAME,
  USERNAME_MAX_LENGTH,
  isLmbSpellId,
  isRmbSpellId,
  isRuneId,
  normalizeRoomCode,
  sanitizeUsername,
  sanitizeUsernameInput,
  type DropStoneMessage,
  type InputFrame,
  type LoadoutMessage,
  type LmbSpellId,
  type ReviveMessage,
  type RmbSpellId,
  type RoomOptionsMessage,
  type RuneId,
  type SelectTeamMessage,
  type StartGameMessage,
  type TestRunesMessage,
  type UsernameMessage,
  type WelcomeMessage,
} from '@spellrune/shared';
import {
  LocalPredictor,
  type ServerLocalSnapshot,
} from './net/prediction.js';
import { resolveServerUrl } from './net/serverUrl.js';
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
import {
  estimateServerTime,
  findHoveredGroundRune,
  getCooldownInfo,
  getRuneTooltip,
  getSpellTooltip,
  positionTooltip,
  shouldShowDropStoneButton,
  type CooldownInfo,
  type Point,
  type TooltipInfo,
} from './ui/hud.js';
import {
  INVALID_ROOM_CODE_ERROR,
  formatLobbySeats,
  groupLobbyTeams,
  isRoomOwner,
  lobbyStatusText,
  mapJoinError,
  type LobbySeatEntry,
  type LobbyTeamBox,
} from './ui/lobby.js';
import { parseClientRoute } from './ui/route.js';
import { teamColorCss, teamLabel } from './ui/teams.js';
import {
  applyRuneSelection,
  normalizeRuneSelection,
  resolveTestRuneSync,
  type RuneSelection,
} from './ui/testRoom.js';
import {
  IntervalThrottle,
  PointerOverHudState,
  advanceFixedStep,
  isGroundTooltipEligible,
  spellBoxCooldownState,
} from './ui/perf.js';
import './style.css';

const explicitServerUrl: string | undefined = import.meta.env.VITE_SERVER_URL;
const SERVER_URL = resolveServerUrl(window.location, explicitServerUrl);
const USERNAME_STORAGE_KEY = 'spellrune.username';
const PLACEHOLDER_GLYPH = '✦';
const INTERACTIVE_HUD_SELECTOR =
  '.hud--left, .hud--right, .overlay, #test-panel, button, input';
const TEXT_INPUT_SELECTOR = 'input, textarea, select, [contenteditable]';

function isInteractiveHudTarget(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    target.closest(INTERACTIVE_HUD_SELECTOR) !== null
  );
}

function isTextInputTarget(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    target.closest(TEXT_INPUT_SELECTOR) !== null
  );
}

function preventPointerFocus(element: HTMLElement): void {
  const prevent = (event: Event): void => {
    event.preventDefault();
  };
  element.addEventListener('mousedown', prevent);
  element.addEventListener('pointerdown', prevent);
}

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
  input.slotKey = null;
}

interface InputState {
  readonly keys: Set<string>;
  mouseDown: boolean;
  pointerX: number;
  pointerY: number;
  lmbPressed: boolean;
  rmbPressed: boolean;
  dashPressed: boolean;
  slotKey: number | null;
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
  mode: string;
  ownerSeatKey: string;
  seatEntries: LobbySeatEntry[];
  winnerTeamId: number;
  teamCount: number;
  allies: {
    key: string;
    teamId: number;
    x: number;
    y: number;
    alive: boolean;
  }[];
}

function requireElement<T extends Element>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (element === null) {
    throw new Error(`Missing element ${selector}`);
  }
  return element;
}

async function bootstrap(): Promise<void> {
  const pathname = window.location.pathname;
  const route = parseClientRoute(pathname);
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
  const lobbyInfo = requireElement<HTMLElement>('#lobby-info');
  const lobbyRoomCode = requireElement<HTMLElement>('#lobby-room-code');
  const copyRoomCodeButton = requireElement<HTMLButtonElement>(
    '#copy-room-code-button',
  );
  const lobbyStatus = requireElement<HTMLElement>('#lobby-status');
  const lobbyPlayers = requireElement<HTMLElement>('#lobby-players');
  const lobbyOwnerControls = requireElement<HTMLElement>(
    '#lobby-owner-controls',
  );
  const lobbyMode = requireElement<HTMLSelectElement>('#lobby-mode');
  const lobbyTeamCountLabel = requireElement<HTMLElement>(
    '#lobby-team-count-label',
  );
  const lobbyTeamCount =
    requireElement<HTMLSelectElement>('#lobby-team-count');
  const startGameButton =
    requireElement<HTMLButtonElement>('#start-game-button');
  const lobbyTeamBoxes = requireElement<HTMLElement>('#lobby-team-boxes');
  const dropStoneButton =
    requireElement<HTMLButtonElement>('#drop-stone-button');
  const leaveRoomButton =
    requireElement<HTMLButtonElement>('#leave-room-button');
  const usernameInput = requireElement<HTMLInputElement>('#username-input');
  const tooltipElement = requireElement<HTMLDivElement>('#tooltip');
  const tooltipTitleElement = requireElement<HTMLSpanElement>('#tooltip-title');
  const tooltipDescriptionElement = requireElement<HTMLSpanElement>(
    '#tooltip-description',
  );
  const lmbBox = requireElement<HTMLDivElement>('#lmb-box');
  const lmbGlyph = requireElement<HTMLSpanElement>('#lmb-glyph');
  const lmbName = requireElement<HTMLSpanElement>('#lmb-name');
  const lmbChargeFill = requireElement<HTMLDivElement>('#lmb-charge-fill');
  const lmbTimer = requireElement<HTMLSpanElement>('#lmb-timer');
  const rmbBox = requireElement<HTMLDivElement>('#rmb-box');
  const rmbGlyph = requireElement<HTMLSpanElement>('#rmb-glyph');
  const rmbName = requireElement<HTMLSpanElement>('#rmb-name');
  const rmbChargeFill = requireElement<HTMLDivElement>('#rmb-charge-fill');
  const rmbTimer = requireElement<HTMLSpanElement>('#rmb-timer');
  const testPanel = requireElement<HTMLElement>('#test-panel');
  const testLmbSelect = requireElement<HTMLSelectElement>('#test-lmb-select');
  const testRmbSelect = requireElement<HTMLSelectElement>('#test-rmb-select');
  const testRuneSelects: HTMLSelectElement[] = [];
  for (let index = 0; index < 4; index += 1) {
    testRuneSelects.push(
      requireElement<HTMLSelectElement>(`#test-rune-${index}`),
    );
  }

  type TooltipSource = 'ui' | 'ground';
  let tooltipSource: TooltipSource | null = null;
  let tooltipContentKey = '';
  let tooltipSize: { width: number; height: number } = { width: 0, height: 0 };
  let activeUiTooltip: {
    getInfo: () => TooltipInfo | null;
    pointer: Point;
  } | null = null;

  function placeTooltip(pointer: Point): void {
    const position = positionTooltip(pointer, tooltipSize, {
      width: window.innerWidth,
      height: window.innerHeight,
    });
    tooltipElement.style.left = `${position.x}px`;
    tooltipElement.style.top = `${position.y}px`;
  }

  function renderTooltip(
    info: TooltipInfo,
    pointer: Point,
    source: TooltipSource,
  ): void {
    const contentKey = `${source}\u0000${info.title}\u0000${info.description}`;
    if (tooltipSource !== source || tooltipContentKey !== contentKey) {
      tooltipSource = source;
      tooltipContentKey = contentKey;
      tooltipTitleElement.textContent = info.title;
      tooltipDescriptionElement.textContent = info.description;
      tooltipElement.hidden = false;
      tooltipSize = {
        width: tooltipElement.offsetWidth,
        height: tooltipElement.offsetHeight,
      };
    }
    placeTooltip(pointer);
  }

  function hideTooltip(source?: TooltipSource): void {
    if (source === undefined || source === 'ui') {
      activeUiTooltip = null;
    }
    if (source !== undefined && tooltipSource !== source) {
      return;
    }
    tooltipSource = null;
    tooltipContentKey = '';
    tooltipElement.hidden = true;
  }

  function showUiTooltip(info: TooltipInfo | null, pointer: Point): void {
    if (info === null) {
      hideTooltip('ui');
      return;
    }
    renderTooltip(info, pointer, 'ui');
  }

  function refreshUiTooltip(): void {
    const active = activeUiTooltip;
    if (tooltipSource !== 'ui' || active === null) {
      return;
    }
    const info = active.getInfo();
    if (info === null) {
      hideTooltip('ui');
      return;
    }
    renderTooltip(info, active.pointer, 'ui');
  }

  function showGroundTooltip(info: TooltipInfo | null, pointer: Point): void {
    if (tooltipSource === 'ui') {
      return;
    }
    if (info === null) {
      hideTooltip('ground');
      return;
    }
    renderTooltip(info, pointer, 'ground');
  }

  function bindTooltipTarget(
    element: HTMLElement,
    getInfo: () => TooltipInfo | null,
  ): void {
    const showAt = (pointer: Point): void => {
      activeUiTooltip = { getInfo, pointer };
      showUiTooltip(getInfo(), pointer);
    };
    element.addEventListener('mouseenter', (event) => {
      showAt({ x: event.clientX, y: event.clientY });
    });
    element.addEventListener('mousemove', (event) => {
      showAt({ x: event.clientX, y: event.clientY });
    });
    element.addEventListener('mouseleave', () => hideTooltip('ui'));
    element.addEventListener('focus', () => {
      const rect = element.getBoundingClientRect();
      showAt({ x: rect.left + rect.width / 2, y: rect.top });
    });
    element.addEventListener('blur', () => hideTooltip('ui'));
  }

  interface RuneBoxView {
    readonly box: HTMLDivElement;
    readonly glyph: HTMLSpanElement;
    readonly name: HTMLSpanElement;
  }

  const hudRuneBoxes: RuneBoxView[] = [];
  for (let index = 0; index < 4; index += 1) {
    const box = document.createElement('div');
    box.className = 'rune-box rune-box--empty';
    box.tabIndex = 0;
    box.dataset.slot = String(index);
    box.setAttribute('aria-label', `Rune slot ${index + 1}: empty`);
    const badge = document.createElement('span');
    badge.className = 'rune-box__badge';
    badge.textContent = String(index + 1);
    const glyph = document.createElement('span');
    glyph.className = 'rune-box__glyph';
    glyph.setAttribute('aria-hidden', 'true');
    glyph.textContent = '—';
    const name = document.createElement('span');
    name.className = 'rune-box__name';
    name.textContent = '—';
    box.append(badge, glyph, name);
    runesElement.appendChild(box);
    hudRuneBoxes.push({ box, glyph, name });
    preventPointerFocus(box);
    bindTooltipTarget(box, () => getRuneTooltip(box.dataset.runeId ?? ''));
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
    slot.tabIndex = 0;
    slot.dataset.runeId = '';
    overlayRunesElement.appendChild(slot);
    overlayRuneSlots.push(slot);
    bindTooltipTarget(slot, () => getRuneTooltip(slot.dataset.runeId ?? ''));
  }

  preventPointerFocus(lmbBox);
  preventPointerFocus(rmbBox);
  preventPointerFocus(dropStoneButton);
  bindTooltipTarget(lmbBox, () => {
    const spellId = lmbBox.dataset.spellId;
    return spellId === undefined ? null : getSpellTooltip(spellId);
  });
  bindTooltipTarget(rmbBox, () => {
    const spellId = rmbBox.dataset.spellId;
    return spellId === undefined ? null : getSpellTooltip(spellId);
  });

  let isSeated = false;
  let overlayVisible = false;
  let overlaySyncedPlayer: string | null = null;
  let username = readStoredUsername();
  let selectedLmb: LmbSpellId = DEFAULT_LOADOUT.lmbSpellId;
  let selectedRmb: RmbSpellId = DEFAULT_LOADOUT.rmbSpellId;
  let selectedTestRunes: RuneSelection = normalizeRuneSelection([]);
  let pendingTestRunes: RuneSelection | null = null;
  usernameInput.maxLength = USERNAME_MAX_LENGTH;
  usernameInput.value = username;

  function addTestOption(
    select: HTMLSelectElement,
    value: string,
    label: string,
  ): void {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = label;
    select.appendChild(option);
  }

  function populateTestPanel(): void {
    testLmbSelect.replaceChildren();
    for (const spellId of LMB_SPELL_IDS) {
      addTestOption(testLmbSelect, spellId, LMB_SPELLS[spellId].name);
    }
    testRmbSelect.replaceChildren();
    for (const spellId of RMB_SPELL_IDS) {
      addTestOption(testRmbSelect, spellId, RMB_SPELLS[spellId].name);
    }
    for (const select of testRuneSelects) {
      select.replaceChildren();
      addTestOption(select, '', 'Empty');
      for (const runeId of RUNE_IDS) {
        addTestOption(select, runeId, RUNES[runeId].name);
      }
    }
  }

  function writeTestRuneSelects(skipFocused = false): void {
    testRuneSelects.forEach((select, index) => {
      if (skipFocused && document.activeElement === select) return;
      const value = selectedTestRunes[index] ?? '';
      if (select.value !== value) {
        select.value = value;
      }
    });
  }

  function syncTestPanelSelects(): void {
    if (
      document.activeElement !== testLmbSelect &&
      testLmbSelect.value !== selectedLmb
    ) {
      testLmbSelect.value = selectedLmb;
    }
    if (
      document.activeElement !== testRmbSelect &&
      testRmbSelect.value !== selectedRmb
    ) {
      testRmbSelect.value = selectedRmb;
    }
    writeTestRuneSelects(true);
  }

  let localTeamId: number | null = null;
  async function enterRoom(
    room: Room,
    testMode: boolean,
    renderer: SceneRenderer,
  ): Promise<void> {
  localTeamId = null;
  // FEAT-016 removed spectators: every successfully joined client holds a seat
  // (unseated joins are rejected), so inputs and overlay are usable immediately
  // even if the `welcome` message is missed.
  isSeated = true;
  let lastLobbySignature: string | null = null;
  let leaving = false;
  const lmbButtons = new Map<LmbSpellId, HTMLButtonElement>();
  for (const spellId of LMB_SPELL_IDS) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'spell-option';
    button.textContent = LMB_SPELLS[spellId].name;
    button.dataset.spellId = spellId;
    button.addEventListener('click', () => selectLoadout(spellId, selectedRmb));
    bindTooltipTarget(button, () =>
      getSpellTooltip(button.dataset.spellId ?? ''),
    );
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
    bindTooltipTarget(button, () =>
      getSpellTooltip(button.dataset.spellId ?? ''),
    );
    rmbSelector.appendChild(button);
    rmbButtons.set(spellId, button);
  }

  function syncTestPanelFromPlayer(player: ClientPlayerState | null): void {
    if (!testMode) return;
    if (player !== null) {
      if (
        document.activeElement !== testLmbSelect &&
        isLmbSpellId(player.lmbSpellId)
      ) {
        selectedLmb = player.lmbSpellId;
      }
      if (
        document.activeElement !== testRmbSelect &&
        isRmbSpellId(player.rmbSpellId)
      ) {
        selectedRmb = player.rmbSpellId;
      }
      const runeState = resolveTestRuneSync(
        [player.rune0, player.rune1, player.rune2, player.rune3],
        { selected: selectedTestRunes, pending: pendingTestRunes },
      );
      selectedTestRunes = runeState.selected;
      pendingTestRunes = runeState.pending;
    }
    syncTestPanelSelects();
  }

  if (testMode) {
    populateTestPanel();
    testPanel.hidden = false;
    testLmbSelect.value = selectedLmb;
    testRmbSelect.value = selectedRmb;
    writeTestRuneSelects();
  }

  const interpolation = new InterpolationBuffer();
  const minimapThrottle = new IntervalThrottle(100);
  const pointerOverHud = new PointerOverHudState();
  const input: InputState = {
    keys: new Set<string>(),
    mouseDown: false,
    pointerX: window.innerWidth / 2,
    pointerY: window.innerHeight / 2,
    lmbPressed: false,
    rmbPressed: false,
    dashPressed: false,
    slotKey: null,
  };
  const refreshPointerOverHud = (): void => {
    pointerOverHud.update(
      isInteractiveHudTarget(
        document.elementFromPoint(input.pointerX, input.pointerY),
      ),
    );
  };
  window.addEventListener('resize', refreshPointerOverHud);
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
    mode: 'ffa',
    ownerSeatKey: '',
    seatEntries: [],
    winnerTeamId: -1,
    teamCount: 0,
    allies: [],
  };

  bindInput(input, () => overlayVisible, pointerOverHud);
  statusElement.textContent = 'Connecting…';

  let connected = true;
  let predictor: LocalPredictor | null = null;
  let localKey: string | null = null;
  let ownSeatKey: string | null = null;
  let latestLocal: ClientPlayerState | null = null;
  let lastStateWallMs = performance.now();
  let inputSeq = 0;
  let accumulator = 0;

  interface SpellBoxView {
    readonly box: HTMLDivElement;
    readonly glyph: HTMLSpanElement;
    readonly name: HTMLSpanElement;
    readonly chargeFill: HTMLDivElement;
    readonly timer: HTMLSpanElement;
  }
  const lmbView: SpellBoxView = {
    box: lmbBox,
    glyph: lmbGlyph,
    name: lmbName,
    chargeFill: lmbChargeFill,
    timer: lmbTimer,
  };
  const rmbView: SpellBoxView = {
    box: rmbBox,
    glyph: rmbGlyph,
    name: rmbName,
    chargeFill: rmbChargeFill,
    timer: rmbTimer,
  };

  interface SpellBoxDomCache {
    empty: boolean | null;
    spellId: string | null;
    overloaded: boolean | null;
    cooldownActive: boolean | null;
    heightPercent: number | null;
    timerHidden: boolean | null;
    timerText: string | null;
    glyph: string | null;
    name: string | null;
  }
  function createSpellBoxDomCache(): SpellBoxDomCache {
    return {
      empty: null,
      spellId: null,
      overloaded: null,
      cooldownActive: null,
      heightPercent: null,
      timerHidden: null,
      timerText: null,
      glyph: null,
      name: null,
    };
  }
  const lmbCache = createSpellBoxDomCache();
  const rmbCache = createSpellBoxDomCache();

  function writeCachedText(
    element: HTMLElement,
    cached: string | null,
    value: string,
  ): string {
    if (cached === value) {
      return cached;
    }
    element.textContent = value;
    return value;
  }

  function setSpellBoxCooldown(
    view: SpellBoxView,
    cache: SpellBoxDomCache,
    cooldown: CooldownInfo | null,
  ): void {
    const state = spellBoxCooldownState(cooldown);
    if (cache.cooldownActive !== state.active) {
      view.box.classList.toggle('spell-box--cooldown', state.active);
      cache.cooldownActive = state.active;
    }
    if (cache.heightPercent !== state.heightPercent) {
      view.chargeFill.style.height = `${state.heightPercent}%`;
      cache.heightPercent = state.heightPercent;
    }
    if (cache.timerHidden !== state.timerHidden) {
      view.timer.hidden = state.timerHidden;
      cache.timerHidden = state.timerHidden;
    }
    cache.timerText = writeCachedText(
      view.timer,
      cache.timerText,
      state.timerText,
    );
  }

  function updateSpellBox(
    view: SpellBoxView,
    cache: SpellBoxDomCache,
    player: ClientPlayerState | null,
    spellId: string,
    readyAt: number,
    cooldownSec: number,
    now: number,
    overloaded: boolean,
  ): void {
    if (player === null) {
      if (cache.empty !== true) {
        view.box.classList.add('spell-box--empty');
        cache.empty = true;
      }
      if (cache.overloaded !== false) {
        view.box.classList.remove('spell-box--overloaded');
        cache.overloaded = false;
      }
      if (cache.spellId !== null) {
        view.box.removeAttribute('data-spell-id');
        cache.spellId = null;
      }
      cache.glyph = writeCachedText(view.glyph, cache.glyph, '—');
      cache.name = writeCachedText(view.name, cache.name, '—');
      setSpellBoxCooldown(view, cache, null);
      return;
    }
    if (cache.spellId !== spellId) {
      const tooltip = getSpellTooltip(spellId);
      const name = tooltip === null ? formatSpell(spellId) : tooltip.title;
      view.box.dataset.spellId = spellId;
      cache.spellId = spellId;
      if (cache.empty !== false) {
        view.box.classList.remove('spell-box--empty');
        cache.empty = false;
      }
      cache.glyph = writeCachedText(view.glyph, cache.glyph, PLACEHOLDER_GLYPH);
      cache.name = writeCachedText(view.name, cache.name, name);
    }
    if (cache.overloaded !== overloaded) {
      view.box.classList.toggle('spell-box--overloaded', overloaded);
      cache.overloaded = overloaded;
    }
    setSpellBoxCooldown(
      view,
      cache,
      getCooldownInfo(readyAt, cooldownSec, now),
    );
  }

  function estimatedServerTime(): number {
    const running = uiState.phase === 'playing' || uiState.phase === 'overtime';
    return estimateServerTime(
      uiState.simulationTime,
      performance.now() - lastStateWallMs,
      running,
    );
  }

  function updateSpellBoxes(): void {
    const player = latestLocal;
    if (player === null) {
      updateSpellBox(lmbView, lmbCache, null, '', 0, 0, 0, false);
      updateSpellBox(rmbView, rmbCache, null, '', 0, 0, 0, false);
      return;
    }
    const now = estimatedServerTime();
    updateSpellBox(
      lmbView,
      lmbCache,
      player,
      player.lmbSpellId,
      player.lmbReadyAt,
      player.lmbCooldownSec,
      now,
      player.overloaded,
    );
    updateSpellBox(
      rmbView,
      rmbCache,
      player,
      player.rmbSpellId,
      player.rmbReadyAt,
      player.rmbCooldownSec,
      now,
      false,
    );
  }

  room.onMessage(SERVER_MESSAGES.WELCOME, (message: WelcomeMessage) => {
    isSeated = message.seated;
    const seatKey = message.seatKey;
    ownSeatKey = typeof seatKey === 'string' && seatKey !== '' ? seatKey : null;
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

  function sendRoomOptions(mode: 'ffa' | 'squads', teamCount?: number): void {
    if (!connected || testMode) return;
    if (uiState.phase !== 'waiting') return;
    if (!isRoomOwner(ownSeatKey, uiState.ownerSeatKey)) return;
    const message: RoomOptionsMessage =
      mode === 'squads'
        ? { mode: 'squads', teamCount: teamCount ?? 2 }
        : { mode: 'ffa' };
    room.send(CLIENT_MESSAGES.ROOM_OPTIONS, message);
  }

  function sendSelectTeam(teamId: number): void {
    if (!connected || testMode) return;
    const message: SelectTeamMessage = { teamId };
    room.send(CLIENT_MESSAGES.SELECT_TEAM, message);
  }

  function sendStartGame(): void {
    if (!connected || testMode) return;
    const message: StartGameMessage = {};
    room.send(CLIENT_MESSAGES.START_GAME, message);
  }

  function sendDropStone(): void {
    if (!connected || testMode) return;
    const message: DropStoneMessage = {};
    room.send(CLIENT_MESSAGES.DROP_STONE, message);
  }

  lobbyMode.addEventListener('change', () => {
    const value = lobbyMode.value;
    if (value === 'squads') {
      const current =
        uiState.teamCount >= 2 && uiState.teamCount <= 5
          ? uiState.teamCount
          : 2;
      sendRoomOptions('squads', current);
    } else if (value === 'ffa') {
      sendRoomOptions('ffa');
    } else {
      lobbyMode.value = uiState.mode === 'squads' ? 'squads' : 'ffa';
    }
  });

  lobbyTeamCount.addEventListener('change', () => {
    const teamCount = Number(lobbyTeamCount.value);
    if (Number.isInteger(teamCount) && teamCount >= 2 && teamCount <= 5) {
      sendRoomOptions('squads', teamCount);
    } else {
      const fallback =
        uiState.teamCount >= 2 && uiState.teamCount <= 5
          ? uiState.teamCount
          : 2;
      lobbyTeamCount.value = String(fallback);
    }
  });

  startGameButton.addEventListener('click', () => {
    if (startGameButton.disabled) return;
    startGameButton.disabled = true;
    sendStartGame();
  });

  dropStoneButton.addEventListener('click', () => {
    if (dropStoneButton.hidden || dropStoneButton.disabled) return;
    sendDropStone();
  });
  // The server defers `welcome` to the next fixed tick, but the handshake may
  // complete before these handlers are registered; prime identity and loadout
  // directly so seating never depends on that message (duplicate sends are
  // idempotent).
  sendUsername();
  sendLoadout();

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

  function sendTestRunes(): void {
    if (!connected) return;
    pendingTestRunes = selectedTestRunes;
    const message: TestRunesMessage = {
      runes: [
        selectedTestRunes[0] ?? null,
        selectedTestRunes[1] ?? null,
        selectedTestRunes[2] ?? null,
        selectedTestRunes[3] ?? null,
      ],
    };
    room.send(CLIENT_MESSAGES.TEST_RUNES, message);
  }

  function selectLoadout(lmb: LmbSpellId, rmb: RmbSpellId): void {
    if (!isSeated) return;
    selectedLmb = lmb;
    selectedRmb = rmb;
    updateSpellButtons();
    if (testMode) {
      syncTestPanelSelects();
    }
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

  function updateRuneBox(
    view: RuneBoxView,
    index: number,
    runeId: string,
  ): void {
    if (runeId === '') {
      view.box.classList.add('rune-box--empty');
      view.box.removeAttribute('data-rune-id');
      view.glyph.textContent = '—';
      view.name.textContent = '—';
      view.box.setAttribute('aria-label', `Rune slot ${index + 1}: empty`);
      return;
    }
    const name = RUNES[runeId as RuneId]?.name ?? runeId;
    view.box.classList.remove('rune-box--empty');
    view.box.dataset.runeId = runeId;
    view.glyph.textContent = PLACEHOLDER_GLYPH;
    view.name.textContent = name;
    view.box.setAttribute('aria-label', `Rune slot ${index + 1}: ${name}`);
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
            : 'Waiting to spawn';
      hudRuneBoxes.forEach((view, index) => {
        updateRuneBox(view, index, '');
      });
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
    hudRuneBoxes.forEach((view, index) => {
      updateRuneBox(view, index, runeIds[index] ?? '');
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
      if (uiState.winnerTeamId >= 0) {
        const name =
          teamLabel(uiState.winnerTeamId) || `Team ${uiState.winnerTeamId}`;
        if (localTeamId !== null) {
          text =
            localTeamId === uiState.winnerTeamId
              ? `VICTORY — ${name} wins`
              : `DEFEAT — ${name} wins`;
        } else {
          text = `${name} wins`;
        }
      } else if (uiState.winnerId === -1) {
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
        slot.dataset.runeId = '';
      } else {
        slot.textContent = RUNES[runeId as RuneId]?.name ?? runeId;
        slot.className = 'rune-slot';
        slot.dataset.runeId = runeId;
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

  function renderLobbyTeamBoxes(boxes: readonly LobbyTeamBox[]): void {
    lobbyTeamBoxes.replaceChildren(
      ...boxes.map((box) => {
        const boxElement = document.createElement('div');
        boxElement.className = 'team-box';
        boxElement.dataset.teamId = String(box.teamId);
        const color = teamColorCss(box.teamId);
        if (color !== '') {
          boxElement.style.setProperty('--team-color', color);
        }
        const own = box.members.some((member) => member.isOwn);
        boxElement.classList.toggle('team-box--own', own);
        const heading = document.createElement('div');
        heading.className = 'team-box__heading';
        const title = document.createElement('span');
        title.className = 'team-box__title';
        title.textContent = box.label;
        heading.appendChild(title);
        boxElement.appendChild(heading);
        const list = document.createElement('ul');
        list.className = 'team-box__players';
        if (box.members.length === 0) {
          const empty = document.createElement('li');
          empty.className = 'team-box__empty';
          empty.textContent = 'No players';
          list.appendChild(empty);
        } else {
          for (const member of box.members) {
            const item = document.createElement('li');
            item.className = 'team-box__player';
            item.textContent = member.isOwner
              ? `${member.name} (Owner)`
              : member.name;
            list.appendChild(item);
          }
        }
        boxElement.appendChild(list);
        const joinButton = document.createElement('button');
        joinButton.type = 'button';
        joinButton.className =
          'lobby-button lobby-button--small team-box__join';
        joinButton.dataset.teamId = String(box.teamId);
        if (own) {
          joinButton.disabled = true;
          joinButton.textContent = 'Your team';
        } else {
          joinButton.textContent = 'Join';
        }
        joinButton.addEventListener('click', () => {
          if (joinButton.disabled) return;
          sendSelectTeam(box.teamId);
        });
        boxElement.appendChild(joinButton);
        return boxElement;
      }),
    );
  }

  function updateLobbyInfo(): void {
    const show =
      !testMode && (uiState.phase === 'waiting' || uiState.phase === 'countdown');
    lobbyInfo.hidden = !show;
    if (!show) {
      lobbyOwnerControls.hidden = true;
      return;
    }
    const code = room.roomId;
    if (lobbyRoomCode.textContent !== code) lobbyRoomCode.textContent = code;
    const owner = isRoomOwner(ownSeatKey, uiState.ownerSeatKey);
    const canControl = owner && uiState.phase === 'waiting';
    lobbyOwnerControls.hidden = !canControl;
    if (canControl) {
      const modeValue = uiState.mode === 'squads' ? 'squads' : 'ffa';
      if (
        document.activeElement !== lobbyMode &&
        lobbyMode.value !== modeValue
      ) {
        lobbyMode.value = modeValue;
      }
      const squadsControls = uiState.mode === 'squads';
      lobbyTeamCountLabel.hidden = !squadsControls;
      const teamCountValue =
        uiState.teamCount >= 2 && uiState.teamCount <= 5
          ? String(uiState.teamCount)
          : '2';
      if (
        document.activeElement !== lobbyTeamCount &&
        lobbyTeamCount.value !== teamCountValue
      ) {
        lobbyTeamCount.value = teamCountValue;
      }
      startGameButton.disabled = false;
    }
    const squads = uiState.mode === 'squads' && uiState.teamCount >= 2;
    lobbyPlayers.hidden = squads;
    lobbyTeamBoxes.hidden = !squads;
    const modeLabel = squads
      ? `Squads · ${uiState.teamCount} teams`
      : 'Free-for-all';
    const status = `${modeLabel} · ${lobbyStatusText(uiState.phase, uiState.connectedPlayers, uiState.countdownSecondsLeft)}`;
    if (lobbyStatus.textContent !== status) lobbyStatus.textContent = status;
    if (squads) {
      const boxes = groupLobbyTeams(
        uiState.seatEntries,
        uiState.teamCount,
        uiState.ownerSeatKey,
        ownSeatKey,
      );
      const signature = `squads:${uiState.teamCount}:${uiState.ownerSeatKey}:${boxes
        .map(
          (box) =>
            `${box.teamId}[${box.members
              .map(
                (member) =>
                  `${member.key}:${member.name}:${member.isOwner ? 'o' : ''}:${member.isOwn ? 's' : ''}`,
              )
              .join(',')}]`,
        )
        .join('|')}`;
      if (signature !== lastLobbySignature) {
        lastLobbySignature = signature;
        renderLobbyTeamBoxes(boxes);
      }
      return;
    }
    const labels = formatLobbySeats(uiState.seatEntries, uiState.ownerSeatKey);
    const signature = `ffa:${uiState.ownerSeatKey}:${labels.join('\u0000')}`;
    if (signature !== lastLobbySignature) {
      lastLobbySignature = signature;
      lobbyPlayers.replaceChildren(
        ...labels.map((label) => {
          const item = document.createElement('li');
          item.className = 'lobby-info__players-item';
          item.textContent = label;
          return item;
        }),
      );
    }
  }

  function updateDropStoneButton(player: ClientPlayerState | null): void {
    dropStoneButton.hidden = !shouldShowDropStoneButton(
      testMode,
      uiState.phase,
      player,
    );
  }

  function updateOverlay(player: ClientPlayerState | null): void {
    updateDropStoneButton(player);
    updateLobbyInfo();
    let visible = false;
    if (isSeated) {
      if (uiState.phase === 'waiting' || uiState.phase === 'countdown') {
        visible = true;
      } else if (uiState.phase === 'ended') {
        visible = true;
      } else if (
        uiState.phase === 'playing' ||
        uiState.phase === 'overtime'
      ) {
        visible = player !== null && (!player.spawned || !player.alive);
      }
    }

    const becameVisible = visible && !overlayVisible;
    const visibilityChanged = visible !== overlayVisible;
    if (becameVisible) {
      clearGameplayInput(input);
    }
    overlayVisible = visible;
    if (visibilityChanged) {
      hideTooltip();
      refreshPointerOverHud();
    }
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
    if (uiState.phase === 'ended') {
      reviveButton.disabled = true;
      reviveButton.textContent = 'Match ended';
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
    lastStateWallMs = performance.now();
    const previousPhase = uiState.phase;
    uiState.phase = state.phase;
    uiState.connectedPlayers = state.connectedPlayers;
    uiState.countdownSecondsLeft = state.countdownSecondsLeft;
    uiState.winnerId = state.winnerId;
    uiState.endReason = state.endReason;
    uiState.simulationTime = state.simulationTime;
    uiState.ascensionHolderId = state.ascensionHolderId;
    uiState.ascensionEndsAt = state.ascensionEndsAt;
    uiState.archonWarning = state.archonWarning;
    uiState.mode = state.mode ?? 'ffa';
    uiState.ownerSeatKey = state.ownerSeatKey ?? '';
    uiState.winnerTeamId = state.winnerTeamId ?? -1;
    uiState.teamCount = state.teamCount ?? 0;
    const seatEntries: LobbySeatEntry[] = [];
    state.seats?.forEach((seat, key) => {
      seatEntries.push({
        key,
        username: seat.username ?? '',
        teamId: seat.teamId ?? 255,
      });
    });
    uiState.seatEntries = seatEntries;
    const allies: UiState['allies'] = [];
    state.allies?.forEach((ally, key) => {
      if (ally === undefined) return;
      allies.push({
        key,
        teamId: ally.teamId,
        x: ally.x,
        y: ally.y,
        alive: ally.alive,
      });
    });
    uiState.allies = allies;

    if (
      (state.phase === 'ended' &&
        (previousPhase === 'playing' || previousPhase === 'overtime')) ||
      (state.phase === 'waiting' && previousPhase === 'ended')
    ) {
      interpolation.clear();
    }

    const local = findLocalPlayer(state, room.sessionId);
    if (local !== null) {
      localKey = local.key;
      latestLocal = local.player;
      const teamId = local.player.teamId;
      if (teamId !== undefined && teamColorCss(teamId) !== '') {
        localTeamId = teamId;
      }
      if (local.player.spawned) {
        const snapshot: ServerLocalSnapshot = {
          x: local.player.x,
          y: local.player.y,
          aimAngle: local.player.aimAngle,
          stamina: local.player.stamina,
          overloaded: local.player.overloaded,
          alive: local.player.alive,
          lastProcessedSeq: local.player.lastProcessedSeq,
          dashRemaining: local.player.dashRemaining,
          dashDirX: local.player.dashDirX,
          dashDirY: local.player.dashDirY,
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

    syncTestPanelFromPlayer(latestLocal);
    updateHud(latestLocal);
    updateBanner();
    updateOverlay(latestLocal);
    refreshUiTooltip();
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

  copyRoomCodeButton.addEventListener('click', () => {
    const clipboard = navigator.clipboard;
    if (clipboard?.writeText === undefined) {
      return;
    }
    void clipboard
      .writeText(room.roomId)
      .then(() => {
        copyRoomCodeButton.textContent = 'Copied';
        window.setTimeout(() => {
          copyRoomCodeButton.textContent = 'Copy';
        }, 1200);
      })
      .catch(() => {
        // Clipboard failures (permissions, insecure context) are non-fatal.
      });
  });

  leaveRoomButton.addEventListener('click', () => {
    if (leaving) {
      return;
    }
    leaving = true;
    leaveRoomButton.disabled = true;
    void (async () => {
      try {
        await room.leave(true);
      } catch {
        // Navigate home even if the consented leave fails.
      }
      window.location.assign('/');
    })();
  });

  if (testMode) {
    testLmbSelect.addEventListener('change', () => {
      const value = testLmbSelect.value;
      if (!isLmbSpellId(value)) {
        testLmbSelect.value = selectedLmb;
        return;
      }
      if (!isSeated) {
        testLmbSelect.value = selectedLmb;
        return;
      }
      selectLoadout(value, selectedRmb);
    });
    testRmbSelect.addEventListener('change', () => {
      const value = testRmbSelect.value;
      if (!isRmbSpellId(value)) {
        testRmbSelect.value = selectedRmb;
        return;
      }
      if (!isSeated) {
        testRmbSelect.value = selectedRmb;
        return;
      }
      selectLoadout(selectedLmb, value);
    });
    testRuneSelects.forEach((select, slotIndex) => {
      select.addEventListener('change', () => {
        const runeId = isRuneId(select.value) ? select.value : null;
        selectedTestRunes = applyRuneSelection(
          selectedTestRunes,
          slotIndex,
          runeId,
        );
        writeTestRuneSelects();
        sendTestRunes();
      });
    });
  }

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
      slotKey: input.slotKey as 0 | 1 | 2 | 3 | null,
    };
    inputSeq += 1;
    input.lmbPressed = false;
    input.rmbPressed = false;
    input.dashPressed = false;
    input.slotKey = null;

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
    // Scale stays pinned to the legacy 5600 extent so the minimap framing is
    // unchanged for the current (smaller) arena bounds.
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
      const squadColor = teamColorCss(player.teamId ?? 255);
      if (squadColor !== '') {
        minimapContext.fillStyle = squadColor;
        minimapContext.beginPath();
        minimapContext.arc(
          toX(player.x),
          toY(player.y),
          player.local ? 4 : 3,
          0,
          Math.PI * 2,
        );
        minimapContext.fill();
        if (player.local) {
          minimapContext.strokeStyle = '#ffffff';
          minimapContext.lineWidth = 1.5;
          minimapContext.stroke();
        }
      } else {
        minimapContext.fillStyle = player.local ? '#53d6ff' : '#f97316';
        minimapContext.beginPath();
        minimapContext.arc(toX(player.x), toY(player.y), 3, 0, Math.PI * 2);
        minimapContext.fill();
      }
    }
    if (uiState.mode === 'squads') {
      for (const ally of uiState.allies) {
        if (!ally.alive) continue;
        if (ally.key === localKey) continue;
        if (!Number.isFinite(ally.x) || !Number.isFinite(ally.y)) continue;
        const color = teamColorCss(ally.teamId);
        if (color === '') continue;
        minimapContext.fillStyle = color;
        minimapContext.beginPath();
        minimapContext.arc(toX(ally.x), toY(ally.y), 3, 0, Math.PI * 2);
        minimapContext.fill();
      }
    }
  }

  function renderFrame(): void {
    const local = predictor?.state ?? null;
    const camera = local === null ? { x: 0, y: 0 } : { x: local.x, y: local.y };

    const simulationTime = estimatedServerTime();
    const sampled = interpolation.sample(localKey, simulationTime);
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
        teamId: latestLocal.teamId ?? 255,
      });
    }
    players.push(...sampled.players);

    renderer.update({
      camera,
      players,
      projectiles: sampled.projectiles,
      extras: sampled.extras,
      simulationTime,
      visionMultiplier: latestLocal?.visionMultiplier ?? 1,
    });
    if (minimapThrottle.shouldRun(performance.now())) {
      drawMinimap(players, sampled.extras);
    }
    updateSpellBoxes();

    const groundTarget = latestLocal;
    const groundEligible =
      groundTarget !== null &&
      isGroundTooltipEligible({
        overlayVisible,
        targetSpawned: groundTarget.spawned,
        targetAlive: groundTarget.alive,
        pointerOverInteractiveHud: pointerOverHud.isOver,
      });
    if (groundEligible && groundTarget !== null) {
      const pointerWorld = renderer.screenToWorld(input.pointerX, input.pointerY);
      const drop = findHoveredGroundRune(sampled.extras.drops, pointerWorld);
      const info = drop === null ? null : getRuneTooltip(drop.runeId);
      if (info === null) {
        hideTooltip('ground');
      } else {
        showGroundTooltip(info, { x: input.pointerX, y: input.pointerY });
      }
    } else {
      hideTooltip('ground');
    }
  }

  renderer.app.ticker.add((ticker) => {
    const deltaSeconds = Math.min(ticker.deltaMS / 1000, 0.25);
    const step = advanceFixedStep(accumulator, deltaSeconds, SIM_DT_SEC);
    accumulator = step.accumulator;
    for (let tickIndex = 0; tickIndex < step.ticks; tickIndex += 1) {
      fixedTick();
    }
    renderFrame();
  });
  }

  const client = new Client(SERVER_URL);

  // Create the renderer BEFORE sending the join request so enterRoom can bind
  // every room.on* handler synchronously when the join promise resolves; the
  // server flushes `welcome` on its next 30 Hz tick, which must not race the
  // (multi-frame) Pixi init. Memoized so a failed join retry reuses it.
  let rendererPromise: Promise<SceneRenderer> | null = null;
  const getRenderer = async (): Promise<SceneRenderer> => {
    if (rendererPromise === null) {
      rendererPromise = SceneRenderer.create(host);
    }
    try {
      return await rendererPromise;
    } catch (error) {
      rendererPromise = null;
      throw error;
    }
  };

  if (route.kind === 'test') {
    statusElement.textContent = 'Connecting…';
    try {
      const renderer = await getRenderer();
      const room = await client.joinOrCreate(TEST_ROOM_NAME, {});
      await enterRoom(room, true, renderer);
    } catch (error) {
      console.error(error);
      statusElement.textContent = 'Connection failed — is the server running?';
    }
    return;
  }

  // Home route: show the menu and only connect once the player chooses.
  const homeScreen = requireElement<HTMLElement>('#home-screen');
  const homeUsernameInput =
    requireElement<HTMLInputElement>('#home-username-input');
  const homeCreateButton =
    requireElement<HTMLButtonElement>('#home-create-button');
  const homeJoinCode = requireElement<HTMLInputElement>('#home-join-code');
  const homeJoinButton =
    requireElement<HTMLButtonElement>('#home-join-button');
  const homeError = requireElement<HTMLParagraphElement>('#home-error');

  homeScreen.hidden = false;
  statusElement.textContent = 'Choose create or join a room';
  homeUsernameInput.maxLength = USERNAME_MAX_LENGTH;
  homeUsernameInput.value = username;

  homeUsernameInput.addEventListener('input', () => {
    const fieldValue = sanitizeUsernameInput(homeUsernameInput.value);
    if (homeUsernameInput.value !== fieldValue) {
      homeUsernameInput.value = fieldValue;
    }
    const normalized = sanitizeUsername(fieldValue);
    if (normalized === username) {
      return;
    }
    username = normalized;
    storeUsername(username);
  });

  homeJoinCode.addEventListener('input', () => {
    const cleaned = homeJoinCode.value
      .toUpperCase()
      .replace(/[^ABCDEFGHJKMNPQRSTUVWXYZ23456789]/g, '')
      .slice(0, ROOM_CODE_LENGTH);
    if (homeJoinCode.value !== cleaned) {
      homeJoinCode.value = cleaned;
    }
  });

  const showHomeError = (message: string): void => {
    homeError.textContent = message;
    homeError.hidden = false;
  };

  async function attemptJoin(create: boolean): Promise<void> {
    if (homeJoinButton.disabled) {
      return;
    }
    homeError.textContent = '';
    homeError.hidden = true;
    const normalizedUsername = sanitizeUsername(homeUsernameInput.value);
    username = normalizedUsername;
    storeUsername(username);
    usernameInput.value = username;
    let joinCode: string | null = null;
    if (!create) {
      joinCode = normalizeRoomCode(homeJoinCode.value);
      if (joinCode === null) {
        showHomeError(INVALID_ROOM_CODE_ERROR);
        homeJoinCode.focus();
        return;
      }
    }
    homeCreateButton.disabled = true;
    homeJoinButton.disabled = true;
    statusElement.textContent = 'Connecting…';
    try {
      const createOptions = { username: normalizedUsername };
      const renderer = await getRenderer();
      const room =
        joinCode === null
          ? await client.create(ROOM_NAME, createOptions)
          : await client.joinById(joinCode, {
              username: normalizedUsername,
            });
      homeScreen.hidden = true;
      await enterRoom(room, false, renderer);
    } catch (error) {
      console.error(error);
      homeScreen.hidden = false;
      statusElement.textContent = 'Choose create or join a room';
      showHomeError(mapJoinError(error));
    } finally {
      homeCreateButton.disabled = false;
      homeJoinButton.disabled = false;
    }
  }

  homeCreateButton.addEventListener('click', () => {
    void attemptJoin(true);
  });

  homeJoinButton.addEventListener('click', () => {
    void attemptJoin(false);
  });

  homeJoinCode.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      void attemptJoin(false);
    }
  });

  if (route.joinCode !== null) {
    homeJoinCode.value = route.joinCode;
    void attemptJoin(false);
  }
}

function bindInput(
  input: InputState,
  isBlocked: () => boolean,
  pointerOverHud: PointerOverHudState,
): void {
  window.addEventListener('keydown', (event) => {
    if (isBlocked() || event.repeat || isTextInputTarget(event.target)) {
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
        input.slotKey = digit - 1;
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
    input.pointerX = event.clientX;
    input.pointerY = event.clientY;
    pointerOverHud.update(isInteractiveHudTarget(event.target));
  });
  window.addEventListener('pointerdown', (event) => {
    if (isBlocked() || isInteractiveHudTarget(event.target)) return;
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
