import {
  SIM_TICK_HZ,
  STATE_PATCH_HZ,
  WORLD,
  ring,
  type Vec2,
} from '@spellrune/shared';
import { Application, Container, Graphics, Text, TextStyle } from 'pixi.js';
import './style.css';

function trianglePoints(radius: number): number[] {
  const directions: Vec2[] = ring(-Math.PI / 2, 3);
  const points: number[] = [];
  for (const direction of directions) {
    points.push(direction.x * radius, direction.y * radius);
  }
  return points;
}

async function bootstrap(): Promise<void> {
  const host = document.querySelector<HTMLDivElement>('#app');
  if (host === null) {
    throw new Error('Missing #app host element');
  }

  const app = new Application();
  await app.init({
    background: '#070b14',
    antialias: true,
    resizeTo: window,
  });
  host.appendChild(app.canvas);

  const world = new Container();
  world.position.set(app.screen.width / 2, app.screen.height / 2);
  world.scale.set(1.15);
  app.stage.addChild(world);

  const arena = new Graphics()
    .poly(trianglePoints(300))
    .fill({ color: 0x0b1730, alpha: 0.95 })
    .stroke({ color: 0x3b82f6, width: 2, alpha: 0.65 });
  world.addChild(arena);

  const innerRing = new Graphics()
    .circle(0, 0, 86)
    .fill({ color: 0x0f2444, alpha: 0.9 })
    .stroke({ color: 0x53d6ff, width: 1.5, alpha: 0.6 });
  world.addChild(innerRing);

  const stars = new Graphics();
  for (const direction of ring(-Math.PI / 2, 6)) {
    stars
      .circle(direction.x * 62, direction.y * 62, 5)
      .fill({ color: 0x9fe6ff, alpha: 0.95 });
  }
  world.addChild(stars);

  const label = new Text({
    text: 'TRIANGULAR ARENA\nSCAFFOLD READY',
    style: new TextStyle({
      align: 'center',
      fill: '#cfe8ff',
      fontFamily: 'Segoe UI, system-ui, sans-serif',
      fontSize: 14,
      letterSpacing: 3,
      lineHeight: 22,
    }),
  });
  label.anchor.set(0.5);
  world.addChild(label);

  const status = document.querySelector<HTMLParagraphElement>('#status');
  if (status !== null) {
    status.textContent = `${SIM_TICK_HZ} Hz sim · ${STATE_PATCH_HZ} Hz state · ${WORLD.designViewportWidth}×${WORLD.designViewportHeight} design viewport`;
  }
}

void bootstrap();
