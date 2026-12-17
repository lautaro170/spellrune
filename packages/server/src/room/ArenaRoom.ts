import {
  MAX_PLAYERS,
  SERVER_MESSAGES,
  SIM_TICK_HZ,
  STATE_PATCH_HZ,
  isValidInputFrame,
  type WelcomeMessage,
} from '@spellrune/shared';
import { Room, type Client } from 'colyseus';
import { CLIENT_MESSAGES } from '@spellrune/shared';
import { ArenaState } from './ArenaState.js';

/**
 * Colyseus transport boundary. This scaffold owns only the room lifecycle
 * and a clock projection; the deterministic World is wired in a later
 * milestone and never imports Colyseus.
 */
export class ArenaRoom extends Room<{ state: ArenaState }> {
  override maxClients = MAX_PLAYERS;
  override patchRate = 1000 / STATE_PATCH_HZ;

  private accumulatedSimulationTime = 0;

  override onCreate(): void {
    this.state = new ArenaState();
    this.state.phase = 'waiting';
    this.state.connectedPlayers = 0;
    this.state.tick = 0;
    this.state.simulationTime = 0;

    this.onMessage(CLIENT_MESSAGES.INPUT, (_client, frame: unknown) => {
      if (!isValidInputFrame(frame)) {
        return;
      }
      // M4 queues validated frames for the simulation loop.
    });

    this.setFixedTimestep((context) => {
      this.accumulatedSimulationTime += context.dt;
      this.state.tick = (this.state.tick + 1) >>> 0;
      this.state.simulationTime = this.accumulatedSimulationTime;
    }, SIM_TICK_HZ);
  }

  override onJoin(client: Client): void {
    this.state.connectedPlayers = this.clients.length;
    const welcome: WelcomeMessage = {
      sessionId: client.sessionId,
      roomId: this.roomId,
      simulationTickHz: SIM_TICK_HZ,
    };
    client.send(SERVER_MESSAGES.WELCOME, welcome);
  }

  override onLeave(): void {
    this.state.connectedPlayers = this.clients.length;
  }
}
