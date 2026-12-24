import {
  COMBAT,
  STARTER_MAP,
  type MapData,
  type Vec2,
} from '@spellrune/shared';
import { Application, Container, Graphics } from 'pixi.js';
import { teamColor } from '../ui/teams.js';
import { cameraWorldScale } from './camera.js';
import { blastVisual, fieldVisual } from './cinderVisuals.js';
import {
  FlameEmberCache,
  flameEmberCacheKey,
} from './flameEmberCache.js';
import {
  flameFlicker,
  flamePlumeGeometry,
} from './flameVisuals.js';
import {
  inactivePoolKeys,
  planPooledFrame,
} from './pooledReuse.js';
import {
  projectileGeometry,
  projectileRotation,
  type ProjectileGeometry,
} from './projectileShapes.js';
import {
  stompCameraShake,
  stompDustPuffs,
  stompPulseVisual,
} from './stompVisuals.js';

export interface RenderPlayer {
  readonly sessionId: string;
  readonly x: number;
  readonly y: number;
  readonly hp: number;
  readonly maxHp: number;
  readonly alive: boolean;
  readonly local: boolean;
  /** Team id for squads colouring; 255 or absent renders as FFA. */
  readonly teamId?: number;
}

export interface RenderProjectile {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly spellId: string;
  readonly radius: number;
  /** Flight direction in radians; visual orientation only. */
  readonly angle: number;
}

export interface RenderMob {
  readonly id: string;
  readonly kind: string;
  readonly x: number;
  readonly y: number;
  readonly hp: number;
  readonly maxHp: number;
  readonly radius: number;
  readonly alive: boolean;
  readonly state: string;
  readonly telegraphUntil: number;
}

export interface RenderWall {
  readonly x: number;
  readonly y: number;
  readonly rotation: number;
}

export interface RenderDrop {
  readonly kind: string;
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly runeId: string;
}

export interface RenderPuddle {
  readonly x: number;
  readonly y: number;
  readonly radius: number;
}

export interface RenderCinderField {
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  /** Simulation-time seconds at which the field expires. */
  readonly expiresAt: number;
}

export interface RenderCinderBlast {
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  /** Simulation-time seconds at which the detonation visual started. */
  readonly startedAt: number;
  /** Simulation-time seconds at which the detonation visual ends. */
  readonly expiresAt: number;
}

export interface RenderStompPulse {
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  /** Simulation-time seconds at which the cast pulse started. */
  readonly startedAt: number;
  /** Simulation-time seconds at which the cast pulse visual ends. */
  readonly expiresAt: number;
}

export interface RenderStone {
  readonly stoneId: string;
  readonly x: number;
  readonly y: number;
  readonly state: string;
}

export interface RenderFuse {
  readonly targetId: number;
}

export interface RenderHook {
  readonly x: number;
  readonly y: number;
}

export interface RenderMobProjectile {
  readonly x: number;
  readonly y: number;
  readonly radius: number;
}

export interface RenderExtras {
  readonly mobs: readonly RenderMob[];
  readonly walls: readonly RenderWall[];
  readonly drops: readonly RenderDrop[];
  readonly puddles: readonly RenderPuddle[];
  readonly cinderFields: readonly RenderCinderField[];
  readonly cinderBlasts: readonly RenderCinderBlast[];
  readonly stompPulses: readonly RenderStompPulse[];
  readonly stones: readonly RenderStone[];
  readonly fuses: readonly RenderFuse[];
  readonly hooks: readonly RenderHook[];
  readonly mobProjectiles: readonly RenderMobProjectile[];
}

export interface SceneFrame {
  readonly camera: Vec2;
  readonly players: readonly RenderPlayer[];
  readonly projectiles: readonly RenderProjectile[];
  readonly extras?: RenderExtras;
  readonly visionMultiplier?: number;
  /** Simulation-time seconds driving timed extras (Cinder field/blast fades). */
  readonly simulationTime: number;
}

const PLAYER_RADIUS = 20;

const SPELL_COLORS: Readonly<Record<string, number>> = {
  'arcane-bolt': 0x60a5fa,
  'cinder-bomb': 0xfb923c,
  'flame-wave': 0xf87171,
  'star-dust': 0x67e8f9,
};

function flattenPoints(points: readonly Vec2[]): number[] {
  const flattened: number[] = [];
  for (const point of points) {
    flattened.push(point.x, point.y);
  }
  return flattened;
}

interface PooledEntry {
  readonly graphics: Graphics;
}

interface PlayerVisual {
  readonly graphics: Graphics;
  key: string | null;
}

interface FlameEmberItem {
  readonly x: number;
  readonly y: number;
  readonly scale: number;
  readonly alpha: number;
}

interface StompDustItem {
  readonly x: number;
  readonly y: number;
  readonly rotation: number;
  readonly scale: number;
  readonly alpha: number;
}

/**
 * A container of pooled Graphics keyed by geometry key (not array position).
 * Each distinct key is tessellated once per simultaneous instance; item
 * reordering reuses the same keyed Graphics and only updates transforms.
 * Draw callbacks must derive all geometry from inputs captured by `keyOf`.
 */
class PooledLayer<T> {
  readonly container = new Container();
  private readonly pools = new Map<string, PooledEntry[]>();

  constructor(parent: Container) {
    parent.addChild(this.container);
  }

  sync(
    items: readonly T[],
    keyOf: (item: T) => string,
    draw: (graphics: Graphics, item: T) => void,
    place: (graphics: Graphics, item: T) => void,
  ): void {
    const plan = planPooledFrame(items, keyOf);
    // Rebuild child order in item order; Graphics remain alive in keyed pools.
    this.container.removeChildren();
    for (let index = 0; index < items.length; index += 1) {
      const item = items[index];
      const slot = plan.slots[index];
      if (item === undefined || slot === undefined) continue;
      let pool = this.pools.get(slot.key);
      if (pool === undefined) {
        pool = [];
        this.pools.set(slot.key, pool);
      }
      let entry = pool[slot.poolIndex];
      if (entry === undefined) {
        const graphics = new Graphics();
        draw(graphics, item);
        entry = { graphics };
        pool[slot.poolIndex] = entry;
      }
      entry.graphics.visible = true;
      place(entry.graphics, item);
      this.container.addChild(entry.graphics);
    }
    for (const key of inactivePoolKeys(this.pools.keys(), plan.requiredByKey)) {
      const pool = this.pools.get(key);
      if (pool === undefined) continue;
      for (const entry of pool) {
        entry.graphics.destroy();
      }
      this.pools.delete(key);
    }
    for (const [key, pool] of this.pools) {
      const required = plan.requiredByKey.get(key) ?? 0;
      for (let index = required; index < pool.length; index += 1) {
        const entry = pool[index];
        if (entry !== undefined) {
          entry.graphics.visible = false;
        }
      }
    }
  }

  hideAll(): void {
    for (const pool of this.pools.values()) {
      for (const entry of pool) {
        entry.graphics.visible = false;
      }
    }
  }
}

export class SceneRenderer {
  private readonly playerVisuals = new Map<string, PlayerVisual>();
  private readonly projectileGeometries = new Map<string, ProjectileGeometry>();
  private readonly flameEmberCache = new FlameEmberCache();
  private readonly playerLayer = new Container();
  private readonly projectileLayer = new Container();
  private readonly flameEmberPool = new PooledLayer<FlameEmberItem>(
    this.projectileLayer,
  );
  private readonly projectilesPool = new PooledLayer<RenderProjectile>(
    this.projectileLayer,
  );
  private readonly extrasLayer = new Container();
  // Pooled layers are added to extrasLayer in declaration order: puddles,
  // cinder fields, walls, pickups/entities, then the cinder blast and Star
  // Dust shockwave/dust on top.
  private readonly puddlePool = new PooledLayer<RenderPuddle>(this.extrasLayer);
  private readonly cinderFieldPool = new PooledLayer<RenderCinderField>(
    this.extrasLayer,
  );
  private readonly wallPool = new PooledLayer<RenderWall>(this.extrasLayer);
  private readonly dropPool = new PooledLayer<RenderDrop>(this.extrasLayer);
  private readonly stonePool = new PooledLayer<RenderStone>(this.extrasLayer);
  private readonly mobPool = new PooledLayer<RenderMob>(this.extrasLayer);
  private readonly mobProjectilePool = new PooledLayer<RenderMobProjectile>(
    this.extrasLayer,
  );
  private readonly hookPool = new PooledLayer<RenderHook>(this.extrasLayer);
  private readonly fusePool = new PooledLayer<Vec2>(this.extrasLayer);
  private readonly cinderBlastFlashPool = new PooledLayer<RenderCinderBlast>(
    this.extrasLayer,
  );
  private readonly cinderBlastRingPool = new PooledLayer<RenderCinderBlast>(
    this.extrasLayer,
  );
  private readonly stompDustPool = new PooledLayer<StompDustItem>(
    this.extrasLayer,
  );
  private readonly stompRingPool = new PooledLayer<RenderStompPulse>(
    this.extrasLayer,
  );
  private readonly world = new Container();
  private readonly map: MapData = STARTER_MAP;

  private camera: Vec2 = { x: 0, y: 0 };
  private shakeX = 0;
  private shakeY = 0;
  private scale = 1;
  private canvasLeft = 0;
  private canvasTop = 0;

  private constructor(readonly app: Application) {
    this.app.stage.addChild(this.world);
    this.drawStaticMap();
    this.world.addChild(this.playerLayer);
    this.world.addChild(this.projectileLayer);
    this.world.addChild(this.extrasLayer);
  }

  static async create(host: HTMLElement): Promise<SceneRenderer> {
    const app = new Application();
    await app.init({
      background: '#070b14',
      antialias: true,
      resizeTo: window,
    });
    host.appendChild(app.canvas);
    const renderer = new SceneRenderer(app);
    renderer.refreshCanvasRect();
    window.addEventListener('resize', () => renderer.refreshCanvasRect());
    window.addEventListener('scroll', () => renderer.refreshCanvasRect(), true);
    return renderer;
  }

  /** Cached canvas offset; call after layout changes to avoid per-frame reflow. */
  refreshCanvasRect(): void {
    const rect = this.app.canvas.getBoundingClientRect();
    this.canvasLeft = rect.left;
    this.canvasTop = rect.top;
  }

  update(frame: SceneFrame): void {
    this.camera = frame.camera;
    this.scale = cameraWorldScale(
      this.app.screen.width,
      this.app.screen.height,
      frame.visionMultiplier,
    );
    // Client-only Star Dust camera shake: a bounded world offset that never
    // mutates the authoritative frame camera.
    const shake = stompCameraShake(
      frame.extras?.stompPulses ?? [],
      frame.camera,
      frame.simulationTime,
    );
    this.shakeX = shake.x;
    this.shakeY = shake.y;
    this.world.scale.set(this.scale);
    this.world.position.set(
      this.app.screen.width / 2 - (this.camera.x + this.shakeX) * this.scale,
      this.app.screen.height / 2 - (this.camera.y + this.shakeY) * this.scale,
    );

    this.updatePlayers(frame.players);
    this.updateProjectiles(frame.projectiles, frame.simulationTime);
    this.drawExtras(frame.extras, frame.players, frame.simulationTime);
  }

  private drawExtras(
    extras: RenderExtras | undefined,
    players: readonly RenderPlayer[],
    simulationTime: number,
  ): void {
    if (extras === undefined) {
      this.puddlePool.hideAll();
      this.cinderFieldPool.hideAll();
      this.wallPool.hideAll();
      this.dropPool.hideAll();
      this.stonePool.hideAll();
      this.mobPool.hideAll();
      this.mobProjectilePool.hideAll();
      this.hookPool.hideAll();
      this.fusePool.hideAll();
      this.cinderBlastFlashPool.hideAll();
      this.cinderBlastRingPool.hideAll();
      this.stompDustPool.hideAll();
      this.stompRingPool.hideAll();
      return;
    }

    this.puddlePool.sync(
      extras.puddles,
      (puddle) => String(puddle.radius),
      (g, puddle) => {
        g.circle(0, 0, puddle.radius)
          .fill({ color: 0xfb923c, alpha: 0.22 })
          .stroke({ color: 0xf97316, width: 1, alpha: 0.5 });
      },
      (g, puddle) => {
        g.position.set(puddle.x, puddle.y);
        g.visible = true;
      },
    );

    this.cinderFieldPool.sync(
      extras.cinderFields,
      (field) => String(Math.max(8, field.radius)),
      (g, field) => {
        g.circle(0, 0, Math.max(8, field.radius))
          .fill({ color: 0xf97316, alpha: 0.35 })
          .stroke({ color: 0xfde68a, width: 2, alpha: 0.85 });
      },
      (g, field) => {
        const visual = fieldVisual(field.expiresAt, simulationTime);
        g.position.set(field.x, field.y);
        g.alpha = visual.alpha;
        g.visible = visual.visible;
      },
    );

    this.wallPool.sync(
      extras.walls,
      () => 'wall',
      (g) => {
        const halfLength = COMBAT.runicWallLength / 2;
        const halfThickness = COMBAT.runicWallThickness / 2;
        g.poly([
          -halfLength, -halfThickness,
          halfLength, -halfThickness,
          halfLength, halfThickness,
          -halfLength, halfThickness,
        ])
          .fill({ color: 0x334155, alpha: 0.95 })
          .stroke({ color: 0x53d6ff, width: 2, alpha: 0.8 });
      },
      (g, wall) => {
        g.position.set(wall.x, wall.y);
        g.rotation = wall.rotation;
        g.visible = true;
      },
    );

    this.dropPool.sync(
      extras.drops,
      (drop) => `${drop.kind}:${Math.max(6, drop.radius)}`,
      (g, drop) => {
        const color =
          drop.kind === 'stone'
            ? 0xfacc15
            : drop.kind === 'spark'
              ? 0xa3e635
              : 0x38bdf8;
        g.circle(0, 0, Math.max(6, drop.radius))
          .fill({ color, alpha: 0.9 })
          .stroke({ color: 0xffffff, width: 1, alpha: 0.5 });
      },
      (g, drop) => {
        g.position.set(drop.x, drop.y);
        g.visible = true;
      },
    );

    this.stonePool.sync(
      extras.stones,
      (stone) => stone.state,
      (g, stone) => {
        const alpha = stone.state === 'sealed' ? 0.35 : 0.95;
        const r = stone.state === 'held' ? 6 : 10;
        g.poly([0, -r, r, 0, 0, r, -r, 0])
          .fill({ color: 0xfacc15, alpha })
          .stroke({ color: 0xfff7cc, width: 1.5, alpha });
      },
      (g, stone) => {
        g.position.set(stone.x, stone.y);
        g.visible = true;
      },
    );

    this.mobPool.sync(
      extras.mobs,
      (mob) =>
        `${mob.kind}:${mob.radius}:${mob.hp}:${mob.maxHp}:${mob.telegraphUntil > 0 ? 1 : 0}`,
      (g, mob) => {
        const color =
          mob.kind === 'archon'
            ? 0xc084fc
            : mob.kind === 'warden'
              ? 0xf43f5e
              : 0x2dd4bf;
        if (mob.telegraphUntil > 0) {
          g.circle(0, 0, mob.radius + 16)
            .stroke({ color: 0xfbbf24, width: 2, alpha: 0.85 });
        }
        g.circle(0, 0, mob.radius)
          .fill({ color, alpha: 0.9 })
          .stroke({ color: 0x0f172a, width: 2 });
        const ratio = Math.max(0, Math.min(1, mob.hp / mob.maxHp));
        g.rect(-mob.radius, -mob.radius - 12, mob.radius * 2, 4)
          .fill({ color: 0x0f172a, alpha: 0.9 });
        g.rect(-mob.radius, -mob.radius - 12, mob.radius * 2 * ratio, 4)
          .fill({ color: 0xef4444 });
      },
      (g, mob) => {
        g.position.set(mob.x, mob.y);
        g.visible = mob.alive;
      },
    );

    this.mobProjectilePool.sync(
      extras.mobProjectiles,
      (projectile) => String(Math.max(5, projectile.radius)),
      (g, projectile) => {
        g.circle(0, 0, Math.max(5, projectile.radius))
          .fill({ color: 0xe879f9, alpha: 0.95 });
      },
      (g, projectile) => {
        g.position.set(projectile.x, projectile.y);
        g.visible = true;
      },
    );

    this.hookPool.sync(
      extras.hooks,
      () => 'hook',
      (g) => {
        g.circle(0, 0, 7)
          .fill({ color: 0x93c5fd, alpha: 0.95 })
          .stroke({ color: 0xffffff, width: 1.5 });
      },
      (g, hook) => {
        g.position.set(hook.x, hook.y);
        g.visible = true;
      },
    );

    const fuseTargets: Vec2[] = [];
    for (const fuse of extras.fuses) {
      const target = players.find(
        (player) => player.sessionId === String(fuse.targetId),
      );
      if (target !== undefined) {
        fuseTargets.push({ x: target.x, y: target.y });
      }
    }
    this.fusePool.sync(
      fuseTargets,
      () => 'fuse',
      (g) => {
        g.circle(0, 0, 28).stroke({ color: 0xf97316, width: 3, alpha: 0.9 });
      },
      (g, target) => {
        g.position.set(target.x, target.y);
        g.visible = true;
      },
    );

    this.cinderBlastFlashPool.sync(
      extras.cinderBlasts,
      (blast) => String(Math.max(8, blast.radius)),
      (g, blast) => {
        g.circle(0, 0, Math.max(8, blast.radius) * 0.65).fill({
          color: 0xfde68a,
        });
      },
      (g, blast) => {
        const visual = blastVisual(
          blast.startedAt,
          blast.expiresAt,
          simulationTime,
        );
        g.position.set(blast.x, blast.y);
        g.scale.set(visual.scale);
        g.alpha = visual.flashAlpha;
        g.visible = visual.visible;
      },
    );

    this.cinderBlastRingPool.sync(
      extras.cinderBlasts,
      (blast) => String(Math.max(8, blast.radius)),
      (g, blast) => {
        const radius = Math.max(8, blast.radius);
        g.circle(0, 0, radius)
          .stroke({ color: 0xfb923c, width: 6 })
          .circle(0, 0, radius * 0.7)
          .stroke({ color: 0xfde68a, width: 2 });
      },
      (g, blast) => {
        const visual = blastVisual(
          blast.startedAt,
          blast.expiresAt,
          simulationTime,
        );
        g.position.set(blast.x, blast.y);
        g.scale.set(visual.scale);
        g.alpha = visual.alpha;
        g.visible = visual.visible;
      },
    );

    const dustItems: StompDustItem[] = [];
    for (const pulse of extras.stompPulses) {
      const visual = stompPulseVisual(
        pulse.startedAt,
        pulse.expiresAt,
        simulationTime,
      );
      const radius =
        Number.isFinite(pulse.radius) && pulse.radius > 0 ? pulse.radius : 0;
      if (!visual.visible || !(radius > 0)) continue;
      for (const puff of stompDustPuffs(radius)) {
        const distance = puff.distance * (0.55 + 0.45 * visual.scale);
        dustItems.push({
          x: pulse.x + Math.cos(puff.angle) * distance,
          y: pulse.y + Math.sin(puff.angle) * distance,
          rotation: puff.angle,
          scale: puff.scale * (0.7 + 0.5 * visual.progress),
          alpha: visual.alpha * puff.alpha,
        });
      }
    }
    this.stompDustPool.sync(
      dustItems,
      () => 'stomp-dust',
      (g) => {
        // Pre-drawn unit ragged puff; per-frame only transform/alpha change.
        g.poly([1, 0, 0.55, 0.78, -0.5, 0.72, -1, 0, -0.48, -0.74, 0.52, -0.8])
          .fill({ color: 0xcbd5e1 });
      },
      (g, item) => {
        g.position.set(item.x, item.y);
        g.rotation = item.rotation;
        g.scale.set(item.scale);
        g.alpha = item.alpha;
        g.visible = true;
      },
    );

    this.stompRingPool.sync(
      extras.stompPulses,
      () => 'stomp-ring',
      (g) => {
        // Unit ring tessellated once; scaled to the cast max range each frame.
        g.circle(0, 0, 1)
          .stroke({ color: 0x67e8f9, width: 0.018 })
          .circle(0, 0, 0.82)
          .stroke({ color: 0xe0f2fe, width: 0.008, alpha: 0.85 });
      },
      (g, pulse) => {
        const visual = stompPulseVisual(
          pulse.startedAt,
          pulse.expiresAt,
          simulationTime,
        );
        const radius =
          Number.isFinite(pulse.radius) && pulse.radius > 0 ? pulse.radius : 0;
        if (!visual.visible || !(radius > 0)) {
          g.visible = false;
          return;
        }
        g.position.set(pulse.x, pulse.y);
        g.scale.set(radius * visual.scale);
        g.alpha = visual.alpha;
        g.visible = true;
      },
    );
  }

  screenToWorld(clientX: number, clientY: number): Vec2 {
    const localX = clientX - this.canvasLeft;
    const localY = clientY - this.canvasTop;
    return {
      x:
        this.camera.x +
        this.shakeX +
        (localX - this.app.screen.width / 2) / this.scale,
      y:
        this.camera.y +
        this.shakeY +
        (localY - this.app.screen.height / 2) / this.scale,
    };
  }

  private drawStaticMap(): void {
    const arena = new Graphics()
      .poly(flattenPoints(this.map.bounds))
      .fill({ color: 0x0b1730, alpha: 0.96 })
      .stroke({ color: 0x3b82f6, width: 3, alpha: 0.7 });
    this.world.addChild(arena);

    const colliders = new Graphics();
    for (const collider of this.map.colliders) {
      colliders
        .poly(flattenPoints(collider.vertices))
        .fill({ color: 0x1e293b })
        .stroke({ color: 0x475569, width: 2 });
    }
    this.world.addChild(colliders);

    const sanctums = new Graphics();
    for (const sanctum of this.map.sanctums) {
      sanctums
        .circle(sanctum.center.x, sanctum.center.y, 42)
        .fill({ color: 0x172554, alpha: 0.85 })
        .stroke({ color: 0x60a5fa, width: 2, alpha: 0.7 });
    }
    this.world.addChild(sanctums);
  }

  private drawPlayer(graphics: Graphics, player: RenderPlayer): void {
    const squadColor = teamColor(player.teamId ?? 255);
    graphics
      .circle(0, 0, PLAYER_RADIUS)
      .fill({
        color: squadColor ?? (player.local ? 0x53d6ff : 0xf97316),
        alpha: player.alive ? 1 : 0.25,
      })
      .stroke({ color: 0xe0f2fe, width: 2, alpha: 0.85 });
    if (squadColor !== null && player.local) {
      // Distinct ring so the local player stays identifiable among allies.
      graphics.circle(0, 0, PLAYER_RADIUS + 5).stroke({
        color: 0xffffff,
        width: 3,
        alpha: player.alive ? 0.95 : 0.25,
      });
    }

    if (player.maxHp > 0) {
      const ratio = Math.max(0, Math.min(1, player.hp / player.maxHp));
      graphics
        .rect(-PLAYER_RADIUS, -PLAYER_RADIUS - 14, PLAYER_RADIUS * 2, 5)
        .fill({ color: 0x0f172a, alpha: 0.9 });
      graphics
        .rect(-PLAYER_RADIUS, -PLAYER_RADIUS - 14, PLAYER_RADIUS * 2 * ratio, 5)
        .fill({ color: player.local ? 0x22c55e : 0xef4444 });
    }
  }

  private updatePlayers(players: readonly RenderPlayer[]): void {
    const active = new Set<string>();
    for (const player of players) {
      active.add(player.sessionId);
      let visual = this.playerVisuals.get(player.sessionId);
      if (visual === undefined) {
        const graphics = new Graphics();
        visual = { graphics, key: null };
        this.playerVisuals.set(player.sessionId, visual);
        this.playerLayer.addChild(graphics);
      }

      const key = `${player.local ? 1 : 0}:${player.alive ? 1 : 0}:${player.hp}:${player.maxHp}:${player.teamId ?? 255}`;
      if (visual.key !== key) {
        visual.graphics.clear();
        this.drawPlayer(visual.graphics, player);
        visual.key = key;
      }
      visual.graphics.position.set(player.x, player.y);
      visual.graphics.visible = true;
    }

    for (const [sessionId, visual] of this.playerVisuals) {
      if (!active.has(sessionId)) {
        this.playerLayer.removeChild(visual.graphics);
        visual.graphics.destroy();
        this.playerVisuals.delete(sessionId);
      }
    }
  }

  private projectileShape(spellId: string, radius: number): ProjectileGeometry {
    const key = `${spellId}:${radius}`;
    let geometry = this.projectileGeometries.get(key);
    if (geometry === undefined) {
      geometry = projectileGeometry(spellId, radius);
      this.projectileGeometries.set(key, geometry);
    }
    return geometry;
  }

  private drawFlamePlume(graphics: Graphics, radius: number): void {
    const geometry = flamePlumeGeometry(radius);
    if (!(Number.isFinite(radius) && radius > 0)) {
      graphics.circle(0, 0, 4).fill({ color: 0xf97316 });
      return;
    }
    graphics
      .poly(geometry.outerPolygon)
      .fill({ color: 0xf97316, alpha: 0.82 })
      .stroke({ color: 0xfdba74, width: 1.5, alpha: 0.6 });
    graphics.poly(geometry.innerPolygon).fill({ color: 0xfde68a, alpha: 0.95 });
    graphics.circle(geometry.nozzleX, geometry.nozzleY, geometry.nozzleRadius)
      .fill({ color: 0xfff7cc, alpha: 0.98 })
      .stroke({ color: 0xfdba74, width: 1, alpha: 0.75 });
  }

  private updateProjectiles(
    projectiles: readonly RenderProjectile[],
    simulationTime: number,
  ): void {
    const embers: FlameEmberItem[] = [];
    const activeEmberKeys = new Set<string>();
    this.projectilesPool.sync(
      projectiles,
      (projectile) => `${projectile.spellId}:${projectile.radius}`,
      (graphics, projectile) => {
        if (projectile.spellId === 'flame-wave') {
          this.drawFlamePlume(graphics, projectile.radius);
          return;
        }
        const shape = this.projectileShape(
          projectile.spellId,
          projectile.radius,
        );
        const color = SPELL_COLORS[projectile.spellId] ?? 0xe2e8f0;
        if (shape.kind === 'circle') {
          graphics
            .circle(0, 0, Math.max(4, shape.radius))
            .fill({ color })
            .stroke({ color: 0xffffff, width: 1, alpha: 0.35 });
        } else {
          graphics
            .poly(shape.polygon)
            .fill({ color })
            .stroke({ color: 0xffffff, width: 1, alpha: 0.35 });
        }
      },
      (graphics, projectile) => {
        const shape = this.projectileShape(
          projectile.spellId,
          projectile.radius,
        );
        if (projectile.spellId === 'flame-wave') {
          const flicker = flameFlicker(projectile.id, simulationTime);
          graphics.rotation =
            projectileRotation(shape.kind, projectile.angle) + flicker.wobble;
          graphics.position.set(projectile.x, projectile.y);
          graphics.scale.set(flicker.scale, flicker.scale);
          graphics.alpha = flicker.alpha;
          graphics.visible = true;

          const angle = Number.isFinite(projectile.angle)
            ? projectile.angle
            : 0;
          const cos = Math.cos(angle);
          const sin = Math.sin(angle);
          activeEmberKeys.add(
            flameEmberCacheKey(projectile.id, projectile.radius),
          );
          const emberSpecs = this.flameEmberCache.get(
            projectile.id,
            projectile.radius,
          );
          for (const ember of emberSpecs) {
            embers.push({
              x: projectile.x + ember.offsetX * cos - ember.offsetY * sin,
              y: projectile.y + ember.offsetX * sin + ember.offsetY * cos,
              scale: ember.scale,
              alpha: ember.alpha * flicker.alpha,
            });
          }
          return;
        }
        graphics.rotation = projectileRotation(shape.kind, projectile.angle);
        graphics.position.set(projectile.x, projectile.y);
        graphics.scale.set(1, 1);
        graphics.alpha = 1;
        graphics.visible = true;
      },
    );
    this.flameEmberCache.retain(activeEmberKeys);

    this.flameEmberPool.sync(
      embers,
      () => 'flame-ember',
      (g) => {
        // Pre-drawn unit ember; placement/scale/alpha update per frame.
        g.circle(0, 0, 1).fill({ color: 0xfb923c });
      },
      (g, ember) => {
        g.position.set(ember.x, ember.y);
        g.scale.set(ember.scale);
        g.alpha = ember.alpha;
        g.visible = true;
      },
    );
  }
}
