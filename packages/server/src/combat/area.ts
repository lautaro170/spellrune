import { normalize, type Vec2 } from '@spellrune/shared';
import type { World } from '../sim/World.js';

export type DamageKind = 'direct' | 'explosion' | 'hazard';

/**
 * Area damage from an explosion. The owner is immune. Protected targets and
 * dead entities are skipped. No line-of-sight check is applied. Targets with
 * an active Counter window are still offered to applyDamage so they can absorb
 * the event before damage is applied.
 */
export function explode(
  world: World,
  ownerId: number,
  center: Vec2,
  radius: number,
  damage: number,
  knockback = 0,
): void {
  if (radius <= 0 || damage <= 0) {
    return;
  }
  const ordered = [...world.players.values()].sort((a, b) => a.id - b.id);
  for (const target of ordered) {
    if (target.id === ownerId || !target.alive || world.isImmune(target)) {
      continue;
    }
    const offsetX = target.x - center.x;
    const offsetY = target.y - center.y;
    const distance = Math.hypot(offsetX, offsetY);
    if (distance > radius + target.stats.radius + 1e-9) {
      continue;
    }
    world.applyDamage(target.id, damage, ownerId, 'explosion');
    if (knockback > 0 && target.alive) {
      const direction =
        distance > 1e-9
          ? normalize({ x: offsetX, y: offsetY })
          : { x: 0, y: 0 };
      world.applyKnockback(
        target.id,
        direction.x * knockback,
        direction.y * knockback,
      );
    }
  }
}
