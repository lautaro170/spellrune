export interface Vec2 {
  readonly x: number;
  readonly y: number;
}

export const LMB_SPELL_IDS = [
  'arcane-bolt',
  'cinder-bomb',
  'flame-wave',
  'star-dust',
] as const;
export type LmbSpellId = (typeof LMB_SPELL_IDS)[number];

export const RMB_SPELL_IDS = [
  'runic-wall',
  'recall-sigil',
  'astral-hook',
  'counter',
] as const;
export type RmbSpellId = (typeof RMB_SPELL_IDS)[number];

export type SpellId = LmbSpellId | RmbSpellId;

export const RUNE_IDS = [
  'boomerang-arc',
  'ricochet',
  'phase-stride',
  'vampiric-spark',
  'lucky-charm',
  'long-dash',
  'efficient-dash',
  'snipers-lens',
  'heavy-shot',
  'second-wind',
  'hawk-eye',
  'vitality-stone',
  'magical-mushrooms',
  'magical-boots',
  'tri-fork',
  'ghost-shot',
  'volatile-overload',
  'magnetic-pull',
  'sticky-fuse',
  'arcane-trail',
  'catalyst-surge',
  'overcharge',
  'maniac-wizard',
  'glass-archmage',
  'mirror-world',
  'spell-eater',
] as const;
export type RuneId = (typeof RUNE_IDS)[number];
export type RuneTier = 1 | 2 | 3;

export const MOB_IDS = [
  'mana-wisp',
  'sanctum-warden',
  'central-archon',
] as const;
export type MobId = (typeof MOB_IDS)[number];

export const STONE_IDS = ['sulfur', 'mercury', 'salt'] as const;
export type StoneId = (typeof STONE_IDS)[number];

export type MatchPhase =
  | 'waiting'
  | 'countdown'
  | 'playing'
  | 'overtime'
  | 'ended';

export type RuneSlotIndex = 0 | 1 | 2 | 3;

export interface RuneSlot {
  readonly index: RuneSlotIndex;
  readonly runeId: RuneId | null;
}

export type MatchEndReason =
  | 'ascension'
  | 'last-connected'
  | 'last-team'
  | 'no-players';
