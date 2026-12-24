import { describe, expect, it } from 'vitest';
import {
  INTERPOLATION_DELAY_SEC,
  InterpolationBuffer,
  OWN_PROJECTILE_MAX_EXTRAPOLATION_SEC,
  extractSnapshot,
  findLocalPlayer,
  type ClientCinderBlastState,
  type ClientCinderFieldState,
  type ClientProjectileState,
  type ClientState,
  type ProjectileSample,
  type StateSnapshot,
} from './state.js';

function snapshot(
  simulationTime: number,
  remoteX: number,
  projectileX: number,
  projectileAngle = 0,
): StateSnapshot {
  return {
    tick: Math.round(simulationTime * 30),
    simulationTime,
    players: new Map([
      ['1', { x: 0, y: 0, hp: 100, maxHp: 100, alive: true }],
      ['2', { x: remoteX, y: 50, hp: 80, maxHp: 100, alive: true }],
    ]),
    projectiles: new Map([
      [
        '10',
        {
          x: projectileX,
          y: 0,
          spellId: 'arcane-bolt',
          radius: 10,
          angle: projectileAngle,
        },
      ],
    ]),
  };
}

function projectileSnapshot(
  simulationTime: number,
  projectiles: [string, ProjectileSample][],
): StateSnapshot {
  return {
    tick: Math.round(simulationTime * 30),
    simulationTime,
    players: new Map([['1', { x: 0, y: 0, hp: 100, maxHp: 100, alive: true }]]),
    projectiles: new Map(projectiles),
  };
}

function ownProjectile(
  x: number,
  y: number,
  vx = 500,
  vy = 0,
): [string, ProjectileSample] {
  return [
    '10',
    {
      x,
      y,
      spellId: 'arcane-bolt',
      radius: 10,
      angle: 0,
      ownerId: 1,
      vx,
      vy,
    },
  ];
}

function clientStateWithProjectiles(
  projectiles: ClientProjectileState[],
): ClientState {
  return {
    tick: 1,
    simulationTime: 0,
    phase: 'playing',
    connectedPlayers: 0,
    countdownSecondsLeft: 0,
    winnerId: 0,
    endReason: '',
    ascensionHolderId: 0,
    ascensionEndsAt: 0,
    archonWarning: false,
    players: new Map(),
    projectiles: new Map(
      projectiles.map((projectile, index) => [String(index), projectile]),
    ),
    mobs: new Map(),
    walls: new Map(),
    drops: new Map(),
    puddles: new Map(),
    cinderFields: new Map(),
    cinderBlasts: new Map(),
    fuses: new Map(),
    hooks: new Map(),
    mobProjectiles: new Map(),
    stones: new Map(),
  };
}

describe('InterpolationBuffer', () => {
  it('samples remote entities in the past using a 100 ms delay', () => {
    const buffer = new InterpolationBuffer();
    buffer.push(snapshot(1.0, 0, 0));
    buffer.push(snapshot(1.1, 100, 200));
    buffer.push(snapshot(1.2, 200, 400));

    const sampled = buffer.sample('1');
    // renderTime = 1.1 s; local player key "1" is excluded.
    expect(sampled.players).toHaveLength(1);
    const remote = sampled.players[0];
    expect(remote?.sessionId).toBe('2');
    expect(remote?.x).toBeCloseTo(100, 6);
    expect(remote?.y).toBeCloseTo(50, 6);
    expect(sampled.projectiles[0]?.x).toBeCloseTo(200, 6);
    expect(INTERPOLATION_DELAY_SEC).toBe(0.1);
  });

  it('keeps the newer sample angle while interpolating projectile position', () => {
    const buffer = new InterpolationBuffer();
    buffer.push(snapshot(1.0, 0, 0, 0));
    buffer.push(snapshot(1.1, 100, 200, Math.PI / 2));
    buffer.push(snapshot(1.2, 200, 400, Math.PI));

    const sampled = buffer.sample('1');
    expect(sampled.projectiles[0]?.x).toBeCloseTo(200, 6);
    expect(sampled.projectiles[0]?.angle).toBeCloseTo(Math.PI / 2, 9);
  });

  it('interpolates between snapshots around the render time', () => {
    const buffer = new InterpolationBuffer();
    buffer.push(snapshot(1.0, 0, 0));
    buffer.push(snapshot(1.1, 100, 200));
    buffer.push(snapshot(1.2, 200, 400));

    const middle = buffer.latest;
    expect(middle?.simulationTime).toBe(1.2);

    // With latest = 1.3 s, renderTime = 1.2 s, so the pair 1.1 -> 1.2
    // interpolates at alpha 1? Append a later snapshot to exercise half-way.
    buffer.push(snapshot(1.3, 300, 600));
    buffer.push(snapshot(1.4, 400, 800));
    // renderTime = 1.3 s -> exact snapshot 1.3
    const sampled = buffer.sample(null);
    expect(sampled.players.find((player) => player.sessionId === '2')?.x).toBeCloseTo(300, 6);
    // renderTime = 1.35 would require latest 1.45; add one more snapshot.
    buffer.push(snapshot(1.5, 500, 1000));
    const sampledMid = buffer.sample(null);
    // latest 1.5 -> renderTime 1.4 -> exact snapshot at 1.4 (x=400). Push 1.45 to interpolate.
    expect(sampledMid.players.find((player) => player.sessionId === '2')?.x).toBeCloseTo(400, 6);
  });

  it('derives projectile angle from schema velocity', () => {
    const snapshotState = extractSnapshot(
      clientStateWithProjectiles([
        { ownerId: 1, spellId: 'flame-wave', x: 0, y: 0, vx: 0, vy: 10, radius: 28 },
        { ownerId: 1, spellId: 'star-dust', x: 0, y: 0, vx: -10, vy: 0, radius: 8 },
        { ownerId: 1, spellId: 'arcane-bolt', x: 0, y: 0, vx: 0, vy: 0, radius: 10 },
      ]),
    );

    expect(snapshotState.projectiles.get('0')?.angle).toBeCloseTo(Math.PI / 2, 9);
    expect(snapshotState.projectiles.get('1')?.angle).toBeCloseTo(Math.PI, 9);
    expect(snapshotState.projectiles.get('2')?.angle).toBe(0);
  });

  it('projects Cinder fields and blasts into extras from the latest snapshot', () => {
    const fields: ClientCinderFieldState[] = [
      {
        ownerId: 1,
        x: 560,
        y: 0,
        radius: 120,
        ticksDone: 1,
        maxTicks: 2,
        expiresAt: 2.0,
      },
    ];
    const blasts: ClientCinderBlastState[] = [
      { x: 560, y: 0, radius: 120, startedAt: 1.0, expiresAt: 1.4 },
    ];
    const state: ClientState = {
      ...clientStateWithProjectiles([]),
      simulationTime: 1.1,
      cinderFields: new Map(
        fields.map((field, index) => [String(index), field]),
      ),
      cinderBlasts: new Map(
        blasts.map((blast, index) => [String(index), blast]),
      ),
    };

    const snapshot = extractSnapshot(state);
    expect(snapshot.extras?.cinderFields).toEqual([
      { x: 560, y: 0, radius: 120, expiresAt: 2.0 },
    ]);
    expect(snapshot.extras?.cinderBlasts).toEqual([
      { x: 560, y: 0, radius: 120, startedAt: 1.0, expiresAt: 1.4 },
    ]);

    const buffer = new InterpolationBuffer();
    buffer.push({
      ...extractSnapshot(clientStateWithProjectiles([])),
      simulationTime: 1.0,
    });
    buffer.push(snapshot);
    const sampled = buffer.sample(null);
    expect(sampled.extras.cinderFields).toHaveLength(1);
    expect(sampled.extras.cinderBlasts).toHaveLength(1);
  });

  it('renders own projectiles from the latest snapshot with bounded velocity extrapolation', () => {
    const buffer = new InterpolationBuffer();
    buffer.push(projectileSnapshot(1.0, [ownProjectile(100, 200, 500, -200)]));
    buffer.push(projectileSnapshot(1.1, [ownProjectile(300, 200, 500, -200)]));
    buffer.push(projectileSnapshot(1.2, [ownProjectile(500, 200, 500, -200)]));

    // Latest is 1.2 s; render time 1.23 s extrapolates 0.03 s from latest,
    // not the 1.1 s interpolated position the legacy path would produce.
    const sampled = buffer.sample('1', 1.23);
    expect(sampled.projectiles).toHaveLength(1);
    expect(sampled.projectiles[0]?.x).toBeCloseTo(515, 6);
    expect(sampled.projectiles[0]?.y).toBeCloseTo(194, 6);
    expect(OWN_PROJECTILE_MAX_EXTRAPOLATION_SEC).toBe(0.06);
  });

  it('clamps own projectile extrapolation to [0, OWN_PROJECTILE_MAX_EXTRAPOLATION_SEC]', () => {
    const buffer = new InterpolationBuffer();
    buffer.push(projectileSnapshot(1.0, [ownProjectile(100, 0)]));
    buffer.push(projectileSnapshot(1.2, [ownProjectile(500, 0)]));

    const farAhead = buffer.sample('1', 5.0);
    expect(farAhead.projectiles[0]?.x).toBeCloseTo(500 + 500 * 0.06, 6);
    expect(buffer.sample('1', 1.2).projectiles[0]?.x).toBeCloseTo(500, 6);
    expect(buffer.sample('1', 1.0).projectiles[0]?.x).toBeCloseTo(500, 6);
    expect(buffer.sample('1').projectiles[0]?.x).toBeCloseTo(500, 6);
    expect(buffer.sample('1', Number.NaN).projectiles[0]?.x).toBeCloseTo(500, 6);
  });

  it('renders own projectiles only from the latest snapshot without duplicates', () => {
    const buffer = new InterpolationBuffer();
    buffer.push(projectileSnapshot(1.0, [ownProjectile(100, 0)]));
    buffer.push(projectileSnapshot(1.1, []));
    // Own projectile absent from latest is not rendered, even while an older
    // snapshot still contains it.
    expect(buffer.sample('1', 1.11).projectiles).toHaveLength(0);

    // Own projectile present only in the latest snapshot renders immediately
    // and is not duplicated by the delayed interpolation path.
    buffer.push(projectileSnapshot(1.2, [ownProjectile(900, 0)]));
    const sampled = buffer.sample('1', 1.2);
    expect(sampled.projectiles.map((projectile) => projectile.id)).toEqual(['10']);
    expect(sampled.projectiles[0]?.x).toBeCloseTo(900, 6);
  });

  it('keeps remote and legacy projectiles on the 100 ms interpolation path', () => {
    const remote = (x: number): [string, ProjectileSample] => [
      '20',
      {
        x,
        y: 0,
        spellId: 'arcane-bolt',
        radius: 10,
        angle: 0,
        ownerId: 2,
        vx: 100,
        vy: 0,
      },
    ];
    const legacy = (x: number): [string, ProjectileSample] => [
      '30',
      { x, y: 0, spellId: 'arcane-bolt', radius: 10, angle: 0 },
    ];
    const buffer = new InterpolationBuffer();
    buffer.push(projectileSnapshot(1.0, [remote(0), legacy(0)]));
    buffer.push(projectileSnapshot(1.1, [remote(100), legacy(100)]));
    buffer.push(projectileSnapshot(1.2, [remote(200), legacy(200)]));

    const sampled = buffer.sample('1', 1.23);
    expect(sampled.projectiles.map((projectile) => projectile.id).sort()).toEqual([
      '20',
      '30',
    ]);
    expect(
      sampled.projectiles.find((projectile) => projectile.id === '20')?.x,
    ).toBeCloseTo(100, 6);
    expect(
      sampled.projectiles.find((projectile) => projectile.id === '30')?.x,
    ).toBeCloseTo(100, 6);
  });

  it('drops entities absent from the newest snapshot', () => {
    const buffer = new InterpolationBuffer();
    buffer.push(snapshot(1.0, 0, 0));
    const withoutRemote: StateSnapshot = {
      ...snapshot(1.1, 0, 0),
      players: new Map([
        ['1', { x: 0, y: 0, hp: 100, maxHp: 100, alive: true }],
      ]),
      projectiles: new Map(),
    };
    buffer.push(withoutRemote);
    const sampled = buffer.sample('1');
    expect(sampled.players).toHaveLength(0);
    expect(sampled.projectiles).toHaveLength(0);
  });
});

describe('lobby-shaped state (view-filtered maps omitted)', () => {
  // Colyseus schema v5 omits every `.view()`-filtered map from the decoded
  // state until at least one entity is view-visible, so the first lobby state
  // carries only scalars plus the global `seats` and `stones` maps.
  function lobbyWireState(): ClientState {
    return {
      tick: 0,
      simulationTime: 0,
      phase: 'waiting',
      connectedPlayers: 1,
      countdownSecondsLeft: 0,
      winnerId: -1,
      endReason: '',
      ascensionHolderId: -1,
      ascensionEndsAt: 0,
      archonWarning: false,
      mode: 'ffa',
      teamCount: 0,
      winnerTeamId: -1,
      seats: new Map([['seat-0', { username: 'Ada', teamId: 255 }]]),
      stones: new Map(),
    } as unknown as ClientState;
  }

  it('findLocalPlayer returns null without throwing when players is undefined', () => {
    const state = lobbyWireState();
    expect(state.players).toBeUndefined();
    expect(findLocalPlayer(state, 'sess-0')).toBeNull();
  });

  it('extractSnapshot yields empty players, projectiles and extras without throwing', () => {
    const state = lobbyWireState();
    expect(state.projectiles).toBeUndefined();
    const snapshot = extractSnapshot(state);
    expect(snapshot.tick).toBe(0);
    expect(snapshot.simulationTime).toBe(0);
    expect(snapshot.players.size).toBe(0);
    expect(snapshot.projectiles.size).toBe(0);
    expect(snapshot.extras).toEqual({
      mobs: [],
      walls: [],
      drops: [],
      puddles: [],
      cinderFields: [],
      cinderBlasts: [],
      stompPulses: [],
      stones: [],
      fuses: [],
      hooks: [],
      mobProjectiles: [],
    });
  });
});
