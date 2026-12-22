import type { RuneId, RuneTier } from './types.js';

export interface RuneConfig {
  readonly id: RuneId;
  readonly name: string;
  readonly tier: RuneTier;
  readonly description: string;
}

export const RUNES = {
  'boomerang-arc': {
    id: 'boomerang-arc',
    name: 'Boomerang Arc',
    tier: 1,
    description:
      'Projectiles return to their cast origin at max range; Cinder Bombs detonate on return.',
  },
  ricochet: {
    id: 'ricochet',
    name: 'Ricochet',
    tier: 1,
    description: 'Projectiles bounce off walls up to twice, gaining damage per bounce.',
  },
  'phase-stride': {
    id: 'phase-stride',
    name: 'Phase Stride',
    tier: 1,
    description: 'Dash can pass through thin walls and Runic Walls.',
  },
  'vampiric-spark': {
    id: 'vampiric-spark',
    name: 'Vampiric Spark',
    tier: 1,
    description: 'Heals the owner for 10% of all damage dealt.',
  },
  'lucky-charm': {
    id: 'lucky-charm',
    name: 'Lucky Charm',
    tier: 1,
    description: 'Killing a player guarantees their highest-tier equipped rune drops.',
  },
  'long-dash': {
    id: 'long-dash',
    name: 'Long Dash',
    tier: 1,
    description: 'Increases dash travel distance.',
  },
  'efficient-dash': {
    id: 'efficient-dash',
    name: 'Efficient Dash',
    tier: 1,
    description: 'Halves dash stamina cost and cooldown.',
  },
  'snipers-lens': {
    id: 'snipers-lens',
    name: "Sniper's Lens",
    tier: 1,
    description: 'Projectiles gain speed and range but have a smaller hitbox.',
  },
  'heavy-shot': {
    id: 'heavy-shot',
    name: 'Heavy Shot',
    tier: 1,
    description: 'Slower projectiles with more damage and knockback.',
  },
  'second-wind': {
    id: 'second-wind',
    name: 'Second Wind',
    tier: 1,
    description: 'Halves delays before stamina and health regeneration start.',
  },
  'hawk-eye': {
    id: 'hawk-eye',
    name: 'Hawk Eye',
    tier: 1,
    description: 'Zooms out the camera and expands matching server-side vision.',
  },
  'vitality-stone': {
    id: 'vitality-stone',
    name: 'Vitality Stone',
    tier: 1,
    description: 'Doubles Max HP.',
  },
  'magical-mushrooms': {
    id: 'magical-mushrooms',
    name: 'Magical Mushrooms',
    tier: 1,
    description:
      'Increases LMB damage and Max HP by 20% and shortens LMB and RMB cooldowns by 20%.',
  },
  'magical-boots': {
    id: 'magical-boots',
    name: 'Magical Boots',
    tier: 1,
    description: 'Increases movement speed.',
  },
  'tri-fork': {
    id: 'tri-fork',
    name: 'Tri-Fork',
    tier: 2,
    description: 'Adds two projectiles per cast at reduced damage per projectile.',
  },
  'ghost-shot': {
    id: 'ghost-shot',
    name: 'Ghost Shot',
    tier: 2,
    description: 'A delayed spectral copy repeats the cast at reduced damage.',
  },
  'volatile-overload': {
    id: 'volatile-overload',
    name: 'Volatile Overload',
    tier: 2,
    description: 'Entering Overload emits a shockwave that pushes projectiles and damages enemies.',
  },
  'magnetic-pull': {
    id: 'magnetic-pull',
    name: 'Magnetic Pull',
    tier: 2,
    description: 'Projectiles curve toward the nearest enemy player.',
  },
  'sticky-fuse': {
    id: 'sticky-fuse',
    name: 'Sticky Fuse',
    tier: 2,
    description: 'Direct hits attach a delayed explosive sigil.',
  },
  'arcane-trail': {
    id: 'arcane-trail',
    name: 'Arcane Trail',
    tier: 2,
    description: 'Projectiles leave lingering damaging puddles along their flight path.',
  },
  'catalyst-surge': {
    id: 'catalyst-surge',
    name: 'Catalyst Surge',
    tier: 2,
    description: 'Casting RMB restores stamina and empowers the next LMB cast.',
  },
  overcharge: {
    id: 'overcharge',
    name: 'Overcharge',
    tier: 2,
    description: 'Staying idle from LMB empowers the next LMB cast.',
  },
  'maniac-wizard': {
    id: 'maniac-wizard',
    name: 'Maniac Wizard',
    tier: 2,
    description: 'Halves LMB, RMB, and dash cooldowns.',
  },
  'glass-archmage': {
    id: 'glass-archmage',
    name: 'Glass Archmage',
    tier: 3,
    description: 'Doubles LMB projectile size and damage; halves Max HP.',
  },
  'mirror-world': {
    id: 'mirror-world',
    name: 'Mirror World',
    tier: 3,
    description: 'LMB projectiles spawn at the cursor (within spell range) and travel toward the caster.',
  },
  'spell-eater': {
    id: 'spell-eater',
    name: 'Spell Eater',
    tier: 3,
    description: 'LMB projectiles destroy other projectiles on contact; eater projectiles cancel each other.',
  },
} as const satisfies Record<RuneId, RuneConfig>;

export const RUNE_LIST: readonly RuneConfig[] = Object.values(RUNES);
