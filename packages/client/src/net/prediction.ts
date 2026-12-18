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
const DASH_SPEED = BASE_STATS.dashDistance / BASE_STATS.dashDurationSec;

export interface ServerLocalSnapshot {
  readonly x: number;
  readonly y: number;
  readonly aimAngle: number;
  readonly stamina: number;
  readonly overloaded: boolean;
  readonly alive: boolean;
  readonly lastProcessedSeq: number;
  readonly dashRemaining: number;
  readonly dashDirX: number;
  readonly dashDirY: number;
}

export interface PredictedLocalState extends ServerLocalSnapshot {
  readonly x: number;
  readonly y: number;
  readonly aimAngle: number;
  readonly stamina: number;
  readonly overloaded: boolean;
  readonly alive: boolean;
  readonly lastProcessedSeq: number;
  readonly dashRemaining: number;
  readonly dashDirX: number;
  readonly dashDirY: number;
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
  /**
   * Seq of the local frame that started the current predicted dash. Replaying
   * that frame after a stale snapshot must not be blocked by the cooldown the
   * original prediction set.
   */
  private dashTriggerSeq: number | null = null;

  constructor(
    initial: ServerLocalSnapshot,
    serverTime: number,
    private readonly map: MovementMap = STARTER_MAP,
  ) {
    this.state = { ...initial };
    this.localTime = serverTime;
    this.adoptServerDashCooldown(initial.dashRemaining, serverTime);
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

    if (
      this.dashTriggerSeq !== null &&
      server.lastProcessedSeq >= this.dashTriggerSeq
    ) {
      this.dashTriggerSeq = null;
    }

    if (server.dashRemaining > EPSILON) {
      this.adoptServerDashCooldown(server.dashRemaining, serverTime);
      // The active dash belongs to the server; pending frames are not its
      // trigger and must not bypass the cooldown guard.
      this.dashTriggerSeq = null;
    }

    this.state = {
      x: server.x,
      y: server.y,
      aimAngle: server.aimAngle,
      stamina: server.stamina,
      overloaded: server.overloaded,
      alive: server.alive,
      lastProcessedSeq: server.lastProcessedSeq,
      dashRemaining: server.dashRemaining,
      dashDirX: server.dashDirX,
      dashDirY: server.dashDirY,
    };

    for (const frame of this.pending) {
      this.simulate(frame);
    }
  }

  /**
   * A server snapshot taken mid-dash carries the remaining dashed distance but
   * not the cooldown stamp. The server started the dash on the tick whose
   * `now` is one tick before the snapshot time plus the distance already
   * covered, so reconstruct that start time to keep the local cooldown and
   * stamina regen delay aligned with the server.
   */
  private adoptServerDashCooldown(
    dashRemaining: number,
    serverTime: number,
  ): void {
    if (dashRemaining <= EPSILON) {
      return;
    }
    const elapsed = (BASE_STATS.dashDistance - dashRemaining) / DASH_SPEED;
    const startedAt = Math.min(
      serverTime,
      serverTime - elapsed + SIM_DT_SEC,
    );
    this.dashReadyAt = Math.max(
      this.dashReadyAt,
      startedAt + BASE_STATS.dashCooldownSec,
    );
    this.lastStaminaSpendAt = Math.max(this.lastStaminaSpendAt, startedAt);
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
    let dashDirectionInput: Vec2 | null = null;
    if (moveLength > EPSILON) {
      const factor = moveLength > 1 ? 1 / moveLength : 1;
      direction = { x: frame.moveX * factor, y: frame.moveY * factor };
      // Dashing uses the full unit direction even for fractional analog input.
      dashDirectionInput = {
        x: frame.moveX / moveLength,
        y: frame.moveY / moveLength,
      };
    }

    const wantsDash =
      (frame.pressedMask & INPUT_PRESSED.DASH) !== 0 ||
      (frame.heldMask & INPUT_HELD.DASH) !== 0;
    const cooldownSatisfied =
      this.localTime + EPSILON >= this.dashReadyAt ||
      frame.seq === this.dashTriggerSeq;
    const canStartDash =
      wantsDash &&
      this.state.dashRemaining <= EPSILON &&
      !this.state.overloaded &&
      this.state.stamina > EPSILON &&
      cooldownSatisfied;

    const from: Vec2 = { x: this.state.x, y: this.state.y };
    let position: Vec2 = from;
    let stamina = this.state.stamina;
    let overloaded = this.state.overloaded;
    let dashRemaining = this.state.dashRemaining;
    let dashDirX = this.state.dashDirX;
    let dashDirY = this.state.dashDirY;

    if (canStartDash) {
      const dashDirection = dashDirectionInput ?? fromAngle(aimAngle);
      this.lastStaminaSpendAt = this.localTime;
      this.dashTriggerSeq = frame.seq;
      stamina = round6(stamina - BASE_STATS.dashStaminaCost);
      if (stamina < 0) {
        stamina = 0;
        overloaded = true;
      }
      this.dashReadyAt = this.localTime + BASE_STATS.dashCooldownSec;
      dashDirX = dashDirection.x;
      dashDirY = dashDirection.y;
      dashRemaining = BASE_STATS.dashDistance;
    }

    // Swept dash movement mirrors the server: one locked-direction step per
    // tick until the remaining distance is spent or movement is blocked.
    if (dashRemaining > EPSILON) {
      const intended = Math.min(DASH_SPEED * SIM_DT_SEC, dashRemaining);
      const moved = moveCircle(
        this.map,
        from,
        {
          x: dashDirX * intended,
          y: dashDirY * intended,
        },
        BASE_STATS.radius,
      );
      position = moved.position;
      const movedDistance = Math.hypot(
        position.x - from.x,
        position.y - from.y,
      );
      if (movedDistance < intended - 1e-4) {
        dashRemaining = 0;
        dashDirX = 0;
        dashDirY = 0;
      } else {
        dashRemaining -= intended;
        if (dashRemaining <= EPSILON) {
          dashRemaining = 0;
          dashDirX = 0;
          dashDirY = 0;
        }
      }
    } else if (direction !== null) {
      const moved = moveCircle(
        this.map,
        from,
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
      dashRemaining,
      dashDirX,
      dashDirY,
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
