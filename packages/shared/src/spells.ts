import type { LmbSpellId, RmbSpellId, Vec2 } from './types.js';

export interface LmbSpellConfig {
  readonly id: LmbSpellId;
  readonly name: string;
  readonly description: string;
  readonly formation: 'fan' | 'ring';
  readonly baseCount: number;
  readonly spreadRadians: number;
  readonly damage: number;
  readonly speed: number;
  readonly radius: number;
  readonly maxRange: number;
  readonly cooldownSec: number;
  readonly staminaCost: number;
  readonly knockback: number;
  readonly expiryAoeRadius: number;
  readonly expiryAoeDamage: number;
  readonly detonatesAtMaxRange: boolean;
}

export const LMB_SPELLS = {
  'arcane-bolt': {
    id: 'arcane-bolt',
    name: 'Arcane Bolt',
    description: 'Fast single projectile fired in a straight line.',
    formation: 'fan',
    baseCount: 1,
    spreadRadians: 0,
    damage: 18,
    speed: 720,
    radius: 12,
    maxRange: 700,
    cooldownSec: 0.35,
    staminaCost: 8,
    knockback: 60,
    expiryAoeRadius: 0,
    expiryAoeDamage: 0,
    detonatesAtMaxRange: false,
  },
  'cinder-bomb': {
    id: 'cinder-bomb',
    name: 'Cinder Bomb',
    description:
      'Heavy projectile that detonates in an area on enemy hit, wall expiry, or at max range.',
    formation: 'fan',
    baseCount: 1,
    spreadRadians: 0,
    damage: 12,
    speed: 480,
    radius: 14,
    maxRange: 560,
    cooldownSec: 1.2,
    staminaCost: 20,
    knockback: 90,
    expiryAoeRadius: 120,
    expiryAoeDamage: 20,
    detonatesAtMaxRange: true,
  },
  'flame-wave': {
    id: 'flame-wave',
    name: 'Flame Wave',
    description: 'Fast-cycling, wide projectile with short range.',
    formation: 'fan',
    baseCount: 1,
    spreadRadians: 0,
    damage: 12,
    speed: 800,
    radius: 36.4,
    maxRange: 368,
    cooldownSec: 0.2,
    staminaCost: 5,
    knockback: 40,
    expiryAoeRadius: 0,
    expiryAoeDamage: 0,
    detonatesAtMaxRange: false,
  },
  'star-dust': {
    id: 'star-dust',
    name: 'Star Dust',
    description: '360° burst of six short-range shards.',
    formation: 'ring',
    baseCount: 6,
    spreadRadians: Math.PI * 2,
    damage: 20,
    speed: 620,
    radius: 24,
    maxRange: 300,
    cooldownSec: 0.7,
    staminaCost: 18,
    knockback: 70,
    expiryAoeRadius: 0,
    expiryAoeDamage: 0,
    detonatesAtMaxRange: false,
  },
} as const satisfies Record<LmbSpellId, LmbSpellConfig>;

export interface RmbSpellConfig {
  readonly id: RmbSpellId;
  readonly name: string;
  readonly description: string;
  readonly cooldownSec: number;
}

export const RMB_SPELLS = {
  'runic-wall': {
    id: 'runic-wall',
    name: 'Runic Wall',
    description:
      'Deploys a temporary solid wall that blocks movement and projectiles and acts as a ricochet surface.',
    cooldownSec: 12,
  },
  'recall-sigil': {
    id: 'recall-sigil',
    name: 'Recall Sigil',
    description:
      'Places a ground anchor on first cast; reactivating teleports you back to the anchor.',
    cooldownSec: 10,
  },
  'astral-hook': {
    id: 'astral-hook',
    name: 'Astral Hook',
    description:
      'Launches a hook that pulls an enemy toward you or grapples you to a wall.',
    cooldownSec: 9,
  },
  counter: {
    id: 'counter',
    name: 'Counter',
    description:
      'Opens a 0.75-second absorb window; absorbing a direct hit or explosion grants brief invulnerability and fires a counter blast.',
    cooldownSec: 8,
  },
} as const satisfies Record<RmbSpellId, RmbSpellConfig>;

export interface CastFrame {
  readonly origin: Vec2;
  readonly baseAngle: number;
  readonly scale: number;
}
