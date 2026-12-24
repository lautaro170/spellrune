import {
  BASE_AOI_RADIUS,
  BASE_STATS,
  RUNE_TUNING,
  STARTER_MAP,
  type MapData,
} from '@spellrune/shared';
import { Encoder, StateView } from '@colyseus/schema';
import { describe, expect, it } from 'vitest';
import { ArenaRoom } from '../packages/server/src/room/ArenaRoom.js';
import {
  ArenaState,
  PlayerSchema,
} from '../packages/server/src/room/ArenaState.js';
import { World } from '../packages/server/src/sim/World.js';

const OPEN_MAP: MapData = {
  ...STARTER_MAP,
  colliders: [],
  camps: [],
  sanctums: [],
};

interface SeatInternals {
  playerId: number | null;
  view: StateView;
  dropped: boolean;
  lmbSpellId: string;
  rmbSpellId: string;
  username: string;
  seatKey: string;
  teamId: number | null;
}

interface RoomInternals {
  state: ArenaState;
  world: World | null;
  seats: Map<string, SeatInternals>;
  syncState(): void;
}

function seatFor(playerId: number): SeatInternals {
  return {
    playerId,
    view: new StateView(),
    dropped: false,
    lmbSpellId: 'arcane-bolt',
    rmbSpellId: 'runic-wall',
    username: '',
    seatKey: `synthetic-${playerId}`,
    teamId: null,
  };
}

describe('BUG-004 visionMultiplier schema projection', () => {
  it('exposes visionMultiplier on PlayerSchema', () => {
    const schema = new PlayerSchema();
    schema.visionMultiplier = 1.25;
    expect(schema.visionMultiplier).toBeCloseTo(1.25, 9);
  });

  it('projects the authoritative visionMultiplier and keeps it in sync with stats', () => {
    const room = new ArenaRoom();
    const internals = room as unknown as RoomInternals;
    internals.state = new ArenaState();
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    internals.world = world;
    const player = world.addPlayer('p', { x: 0, y: 0 });

    internals.syncState();
    const schema = internals.state.players.get(String(player.id));
    expect(schema?.visionMultiplier).toBeCloseTo(1, 9);

    expect(world.grantRune(player.id, 'hawk-eye')).toBe(true);
    expect(player.stats.visionMultiplier).toBeCloseTo(1.25, 6);
    internals.syncState();
    expect(schema?.visionMultiplier).toBeCloseTo(1.25, 6);

    world.returnEquippedRunes(player);
    internals.syncState();
    expect(schema?.visionMultiplier).toBeCloseTo(1, 9);
  });

  it('scales AOI visibility for the Hawk Eye seat and isolates other StateViews', () => {
    const room = new ArenaRoom();
    const internals = room as unknown as RoomInternals;
    internals.state = new ArenaState();
    // Attach the state root as Colyseus does so StateView visibility bits bind.
    expect(new Encoder(internals.state)).toBeDefined();
    const world = new World({ seed: 1, mapData: OPEN_MAP });
    internals.world = world;

    const viewer = world.addPlayer('viewer', { x: 0, y: 0 });
    const other = world.addPlayer('other', { x: 1200, y: 0 });
    const plainViewer = world.addPlayer('plain', { x: 0, y: 100 });
    const viewerSeat = seatFor(viewer.id);
    const plainSeat = seatFor(plainViewer.id);
    internals.seats.set('viewer', viewerSeat);
    internals.seats.set('plain', plainSeat);

    const otherDistance = Math.hypot(other.x - viewer.x, other.y - viewer.y);
    const baseVisionRadius = BASE_AOI_RADIUS + BASE_STATS.radius * 0.5;
    const hawkEyeVisionRadius =
      BASE_AOI_RADIUS * RUNE_TUNING.hawkEye.visionMultiplier +
      BASE_STATS.radius * 0.5;
    expect(baseVisionRadius).toBeLessThan(otherDistance);
    expect(hawkEyeVisionRadius).toBeGreaterThan(otherDistance);

    const schemaOf = (playerId: number): PlayerSchema => {
      const schema = internals.state.players.get(String(playerId));
      if (schema === undefined) {
        throw new Error(`Missing projected schema for player ${playerId}`);
      }
      return schema;
    };

    internals.syncState();
    const viewerSchema = schemaOf(viewer.id);
    const otherSchema = schemaOf(other.id);
    expect(viewerSeat.view.has(viewerSchema)).toBe(true);
    expect(viewerSeat.view.has(otherSchema)).toBe(false);
    expect(plainSeat.view.has(otherSchema)).toBe(false);

    expect(world.grantRune(viewer.id, 'hawk-eye')).toBe(true);
    internals.syncState();
    expect(viewerSeat.view.has(viewerSchema)).toBe(true);
    expect(viewerSeat.view.has(otherSchema)).toBe(true);
    expect(plainSeat.view.has(otherSchema)).toBe(false);
  });
});
