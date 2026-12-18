import {
  COMBAT,
  STARTER_MAP,
  type MapData,
  type Vec2,
} from '@spellrune/shared';
import { Application, Container, Graphics } from 'pixi.js';
import { cameraWorldScale } from './camera.js';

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
  private readonly extrasLayer = new Graphics();
  private readonly world = new Container();
  private readonly map: MapData = STARTER_MAP;

  private camera: Vec2 = { x: 0, y: 0 };
  private scale = 1;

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
    return new SceneRenderer(app);
  }

  update(frame: SceneFrame): void {
    this.camera = frame.camera;
    this.scale = cameraWorldScale(
      this.app.screen.width,
      this.app.screen.height,
      frame.visionMultiplier,
    );
    this.world.scale.set(this.scale);
    this.world.position.set(
      this.app.screen.width / 2 - this.camera.x * this.scale,
      this.app.screen.height / 2 - this.camera.y * this.scale,
    );

    this.updatePlayers(frame.players);
    this.updateProjectiles(frame.projectiles);
    this.drawExtras(frame);
  }

  private drawExtras(frame: SceneFrame): void {
    const g = this.extrasLayer;
    g.clear();
    const extras = frame.extras;
    if (extras === undefined) {
      return;
    }

    for (const puddle of extras.puddles) {
      g.circle(puddle.x, puddle.y, puddle.radius)
        .fill({ color: 0xfb923c, alpha: 0.22 })
        .stroke({ color: 0xf97316, width: 1, alpha: 0.5 });
    }

    for (const wall of extras.walls) {
      const cos = Math.cos(wall.rotation);
      const sin = Math.sin(wall.rotation);
      const halfLength = COMBAT.runicWallLength / 2;
      const halfThickness = COMBAT.runicWallThickness / 2;
      const corners: Vec2[] = [
        { x: -halfLength, y: -halfThickness },
        { x: halfLength, y: -halfThickness },
        { x: halfLength, y: halfThickness },
        { x: -halfLength, y: halfThickness },
      ].map((point) => ({
        x: wall.x + point.x * cos - point.y * sin,
        y: wall.y + point.x * sin + point.y * cos,
      }));
      g.poly(flattenPoints(corners))
        .fill({ color: 0x334155, alpha: 0.95 })
        .stroke({ color: 0x53d6ff, width: 2, alpha: 0.8 });
    }

    for (const drop of extras.drops) {
      const color =
        drop.kind === 'stone'
          ? 0xfacc15
          : drop.kind === 'spark'
            ? 0xa3e635
            : 0x38bdf8;
      g.circle(drop.x, drop.y, Math.max(6, drop.radius))
        .fill({ color, alpha: 0.9 })
        .stroke({ color: 0xffffff, width: 1, alpha: 0.5 });
    }

    for (const stone of extras.stones) {
      const alpha = stone.state === 'sealed' ? 0.35 : 0.95;
      const r = stone.state === 'held' ? 6 : 10;
      g.poly([
        stone.x, stone.y - r,
        stone.x + r, stone.y,
        stone.x, stone.y + r,
        stone.x - r, stone.y,
      ])
        .fill({ color: 0xfacc15, alpha })
        .stroke({ color: 0xfff7cc, width: 1.5, alpha });
    }

    for (const mob of extras.mobs) {
      if (!mob.alive) continue;
      const color =
        mob.kind === 'archon'
          ? 0xc084fc
          : mob.kind === 'warden'
            ? 0xf43f5e
            : 0x2dd4bf;
      if (mob.telegraphUntil > 0) {
        g.circle(mob.x, mob.y, mob.radius + 16)
          .stroke({ color: 0xfbbf24, width: 2, alpha: 0.85 });
      }
      g.circle(mob.x, mob.y, mob.radius)
        .fill({ color, alpha: 0.9 })
        .stroke({ color: 0x0f172a, width: 2 });
      const ratio = Math.max(0, Math.min(1, mob.hp / mob.maxHp));
      g.rect(mob.x - mob.radius, mob.y - mob.radius - 12, mob.radius * 2, 4)
        .fill({ color: 0x0f172a, alpha: 0.9 });
      g.rect(mob.x - mob.radius, mob.y - mob.radius - 12, mob.radius * 2 * ratio, 4)
        .fill({ color: 0xef4444 });
    }

    for (const projectile of extras.mobProjectiles) {
      g.circle(projectile.x, projectile.y, Math.max(5, projectile.radius))
        .fill({ color: 0xe879f9, alpha: 0.95 });
    }

    for (const hook of extras.hooks) {
      g.circle(hook.x, hook.y, 7)
        .fill({ color: 0x93c5fd, alpha: 0.95 })
        .stroke({ color: 0xffffff, width: 1.5 });
    }

    for (const fuse of extras.fuses) {
      const target = frame.players.find(
        (player) => player.sessionId === String(fuse.targetId),
      );
      if (target !== undefined) {
        g.circle(target.x, target.y, 28)
          .stroke({ color: 0xf97316, width: 3, alpha: 0.9 });
      }
    }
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
