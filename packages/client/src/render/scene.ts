import {
  STARTER_MAP,
  WORLD,
  type MapData,
  type Vec2,
} from '@spellrune/shared';
import { Application, Container, Graphics } from 'pixi.js';

export interface RenderPlayer {
  readonly sessionId: string;
  readonly x: number;
  readonly y: number;
  readonly hp: number;
  readonly maxHp: number;
  readonly alive: boolean;
  readonly local: boolean;
}

export interface RenderProjectile {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly spellId: string;
  readonly radius: number;
}

export interface SceneFrame {
  readonly camera: Vec2;
  readonly players: readonly RenderPlayer[];
  readonly projectiles: readonly RenderProjectile[];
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

export class SceneRenderer {
  private readonly playerGraphics = new Map<string, Graphics>();
  private readonly projectilePool: Graphics[] = [];
  private readonly projectileLayer = new Container();
  private readonly playerLayer = new Container();
  private readonly world = new Container();
  private readonly map: MapData = STARTER_MAP;

  private camera: Vec2 = { x: 0, y: 0 };
  private scale = 1;

  private constructor(readonly app: Application) {
    this.app.stage.addChild(this.world);
    this.drawStaticMap();
    this.world.addChild(this.playerLayer);
    this.world.addChild(this.projectileLayer);
  }

  static async create(host: HTMLElement): Promise<SceneRenderer> {
    const app = new Application();
    await app.init({
      background: '#070b14',
      antialias: true,
      resizeTo: window,
    });
    host.appendChild(app.canvas);
    return new SceneRenderer(app);
  }

  update(frame: SceneFrame): void {
    this.camera = frame.camera;
    this.scale = Math.min(
      this.app.screen.width / WORLD.designViewportWidth,
      this.app.screen.height / WORLD.designViewportHeight,
    );
    this.world.scale.set(this.scale);
    this.world.position.set(
      this.app.screen.width / 2 - this.camera.x * this.scale,
      this.app.screen.height / 2 - this.camera.y * this.scale,
    );

    this.updatePlayers(frame.players);
    this.updateProjectiles(frame.projectiles);
  }

  screenToWorld(clientX: number, clientY: number): Vec2 {
    const rect = this.app.canvas.getBoundingClientRect();
    const localX = clientX - rect.left;
    const localY = clientY - rect.top;
    return {
      x: this.camera.x + (localX - this.app.screen.width / 2) / this.scale,
      y: this.camera.y + (localY - this.app.screen.height / 2) / this.scale,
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

  private updatePlayers(players: readonly RenderPlayer[]): void {
    const active = new Set<string>();
    for (const player of players) {
      active.add(player.sessionId);
      let graphics = this.playerGraphics.get(player.sessionId);
      if (graphics === undefined) {
        graphics = new Graphics();
        this.playerGraphics.set(player.sessionId, graphics);
        this.playerLayer.addChild(graphics);
      }

      graphics.clear();
      graphics
        .circle(0, 0, PLAYER_RADIUS)
        .fill({
          color: player.local ? 0x53d6ff : 0xf97316,
          alpha: player.alive ? 1 : 0.25,
        })
        .stroke({ color: 0xe0f2fe, width: 2, alpha: 0.85 });

      if (player.maxHp > 0) {
        const ratio = Math.max(0, Math.min(1, player.hp / player.maxHp));
        graphics
          .rect(-PLAYER_RADIUS, -PLAYER_RADIUS - 14, PLAYER_RADIUS * 2, 5)
          .fill({ color: 0x0f172a, alpha: 0.9 });
        graphics
          .rect(-PLAYER_RADIUS, -PLAYER_RADIUS - 14, PLAYER_RADIUS * 2 * ratio, 5)
          .fill({ color: player.local ? 0x22c55e : 0xef4444 });
      }

      graphics.position.set(player.x, player.y);
      graphics.visible = true;
    }

    for (const [sessionId, graphics] of this.playerGraphics) {
      if (!active.has(sessionId)) {
        this.playerLayer.removeChild(graphics);
        graphics.destroy();
        this.playerGraphics.delete(sessionId);
      }
    }
  }

  private updateProjectiles(projectiles: readonly RenderProjectile[]): void {
    for (let index = 0; index < projectiles.length; index += 1) {
      const projectile = projectiles[index];
      if (projectile === undefined) continue;

      let graphics = this.projectilePool[index];
      if (graphics === undefined) {
        graphics = new Graphics();
        this.projectilePool.push(graphics);
        this.projectileLayer.addChild(graphics);
      }

      graphics.visible = true;
      graphics.clear();
      graphics
        .circle(0, 0, Math.max(4, projectile.radius))
        .fill({ color: SPELL_COLORS[projectile.spellId] ?? 0xe2e8f0 })
        .stroke({ color: 0xffffff, width: 1, alpha: 0.35 });
      graphics.position.set(projectile.x, projectile.y);
    }

    for (let index = projectiles.length; index < this.projectilePool.length; index += 1) {
      const graphics = this.projectilePool[index];
      if (graphics !== undefined) {
        graphics.visible = false;
      }
    }
  }
}
