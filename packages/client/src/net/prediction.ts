import {
  BASE_STATS,
  INPUT_HELD,
  INPUT_PRESSED,
  SIM_DT_SEC,
  STARTER_MAP,
  fromAngle,
  moveCircle,
  type InputFrame,
  type MapData,
  type Vec2,
} from '@spellrune/shared';

const EPSILON = 1e-9;

export interface ServerLocalSnapshot {
  readonly x: number;
  readonly y: number;
  readonly aimAngle: number;
  readonly stamina: number;
  readonly overloaded: boolean;
  readonly alive: boolean;
  readonly lastProcessedSeq: number;
}

export interface PredictedLocalState extends ServerLocalSnapshot {
  readonly x: number;
  readonly y: number;
  readonly aimAngle: number;
  readonly stamina: number;
  readonly overloaded: boolean;
  readonly alive: boolean;
  readonly lastProcessedSeq: number;
}

type MovementMap = Pick<MapData, 'bounds' | 'colliders'>;

function round6(value: number): number {
  return Math.round(value * 1e6) / 1e6;
}

/**
 * Client-side walking/dash prediction using the same shared movement resolver
 * as the server. Unacknowledged inputs are retained and replayed after each
 * authoritative reconciliation.
 */
export class LocalPredictor {
  state: PredictedLocalState;
  private readonly pending: InputFrame[] = [];
  private localTime: number;
  private dashReadyAt = 0;
  private lastStaminaSpendAt = -Infinity;

  constructor(
    initial: ServerLocalSnapshot,
    serverTime: number,
    private readonly map: MovementMap = STARTER_MAP,
  ) {
    this.state = { ...initial };
    this.localTime = serverTime;
  }

  get pendingCount(): number {
    return this.pending.length;
  }

  addInput(frame: InputFrame): void {
    this.pending.push(frame);
    while (this.pending.length > 64) {
      this.pending.shift();
    }
    this.simulate(frame);
  }

  reconcile(server: ServerLocalSnapshot, serverTime: number): void {
    this.localTime = serverTime;

    while (this.pending.length > 0) {
      const first = this.pending[0];
      if (first === undefined || first.seq > server.lastProcessedSeq) {
        break;
      }
      this.pending.shift();
    }

    this.state = {
      x: server.x,
      y: server.y,
      aimAngle: server.aimAngle,
      stamina: server.stamina,
      overloaded: server.overloaded,
      alive: server.alive,
      lastProcessedSeq: server.lastProcessedSeq,
    };

    for (const frame of this.pending) {
      this.simulate(frame);
    }
  }

  private simulate(frame: InputFrame): void {
    this.localTime += SIM_DT_SEC;
    this.state = {
      ...this.state,
      lastProcessedSeq: frame.seq,
    };
    if (!this.state.alive) {
      return;
    }

    this.updateStamina();

    const aimDx = frame.aimX - this.state.x;
    const aimDy = frame.aimY - this.state.y;
    let aimAngle = this.state.aimAngle;
    if (Math.hypot(aimDx, aimDy) > 1e-6) {
      aimAngle = Math.atan2(aimDy, aimDx);
    }

    const moveLength = Math.hypot(frame.moveX, frame.moveY);
    let direction: Vec2 | null = null;
    if (moveLength > EPSILON) {
      const factor = moveLength > 1 ? 1 / moveLength : 1;
      direction = { x: frame.moveX * factor, y: frame.moveY * factor };
    }

    const wantsDash =
      (frame.pressedMask & INPUT_PRESSED.DASH) !== 0 ||
      (frame.heldMask & INPUT_HELD.DASH) !== 0;
    const canDash =
      wantsDash &&
      !this.state.overloaded &&
      this.state.stamina > EPSILON &&
      this.localTime + EPSILON >= this.dashReadyAt;

    let position: Vec2 = { x: this.state.x, y: this.state.y };
    let stamina = this.state.stamina;
    let overloaded = this.state.overloaded;

    if (canDash) {
      const dashDirection = direction ?? fromAngle(aimAngle);
      this.lastStaminaSpendAt = this.localTime;
      stamina = round6(stamina - BASE_STATS.dashStaminaCost);
      if (stamina < 0) {
        stamina = 0;
        overloaded = true;
      }
      this.dashReadyAt = this.localTime + BASE_STATS.dashCooldownSec;
      const moved = moveCircle(
        this.map,
        position,
        {
          x: dashDirection.x * BASE_STATS.dashDistance,
          y: dashDirection.y * BASE_STATS.dashDistance,
        },
        BASE_STATS.radius,
      );
      position = moved.position;
    } else if (direction !== null) {
      const moved = moveCircle(
        this.map,
        position,
        {
          x: direction.x * BASE_STATS.moveSpeed * SIM_DT_SEC,
          y: direction.y * BASE_STATS.moveSpeed * SIM_DT_SEC,
        },
        BASE_STATS.radius,
      );
      position = moved.position;
    }

    this.state = {
      ...this.state,
      x: position.x,
      y: position.y,
      aimAngle,
      stamina,
      overloaded,
    };
  }

  private updateStamina(): void {
    let stamina = this.state.stamina;
    let overloaded = this.state.overloaded;
    if (
      stamina < BASE_STATS.maxStamina &&
      this.localTime - this.lastStaminaSpendAt + EPSILON >=
        BASE_STATS.staminaRegenDelaySec
    ) {
      stamina = Math.min(
        BASE_STATS.maxStamina,
        round6(stamina + BASE_STATS.staminaRegenPerSec * SIM_DT_SEC),
      );
    }
    if (overloaded && stamina >= BASE_STATS.maxStamina - EPSILON) {
      stamina = BASE_STATS.maxStamina;
      overloaded = false;
    }
    this.state = { ...this.state, stamina, overloaded };
  }
}
