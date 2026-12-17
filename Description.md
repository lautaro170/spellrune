# Philosopher's Stone Arena — Functional Specification

A top-down, browser-based multiplayer PvP arena game where 8–10 mages collect unique runes, steal runes from defeated players, and fight to claim and hold all 3 pieces of the Philosopher's Stone.

---

## 1. Match Loop & Win Conditions

- **Player Count:** 8–10 players per match.
- **Match Phases:** A 10-minute standard phase followed by **Sudden Death** at `10:00`.
- **Respawns:** Players respawn on the outer map perimeter. The respawn timer starts at 3 seconds and scales linearly to 8 seconds by `10:00`. Respawns are disabled in Sudden Death.
- **Ascension Win:** Holding all 3 Philosopher's Stone pieces starts a 25-second global countdown. Surviving to `0` wins the match. If the holder dies before `0`, the countdown cancels and all 3 pieces scatter outward around their death position.
- **Sudden Death (`10:00`):** Respawns and Out-of-Combat HP regeneration stop. All surviving players are revealed on the minimap via periodic pulses. The first player to complete Ascension or the last player alive wins.

---

## 2. Controls, Stats & Core Rules

| Input | Action |
| :--- | :--- |
| **WASD** | Move |
| **Mouse** | Aim |
| **LMB** | Cast Primary Spell (consumes Stamina; modified by Runes) |
| **RMB** | Cast Utility Spell (cooldown-based; unaffected by LMB projectile mutators) |
| **Space** | Dash (consumes Stamina) |
| **Walk Over** | Auto-pickup Philosopher's Stone pieces, or auto-equip a dropped Rune if a slot is empty |
| **`1`–`4`** | Swap a nearby dropped Rune into the chosen slot when all 4 Rune slots are full |

### Health & Sustain
- **Base Max HP:** 100. Whenever Max HP changes, current HP scales to preserve the player's current HP percentage.
- **Out-of-Combat (OOC) Regeneration:** Restores 5% Max HP/sec after 6 seconds without taking damage. Disabled during Sudden Death.
- **Kill Siphon:** Killing an enemy player instantly restores 30% Max HP and 100% Stamina.

### Stamina & Overload
- LMB casts and Space Dash draw from a shared regenerating Stamina pool.
- Spending Stamina below `0` triggers **Overload**, locking out LMB and Dash until Stamina finishes recovering.

### Unified Combat & Projectile Rules
- Every LMB spell is a discrete cast that spawns moving 2D projectiles positioned by one of two symmetrical formation functions: `fan` (arc around aim angle) or `ring` (evenly spaced 360° circle).
- All projectile stats, modifiers, and rune flags are snapshotted onto each projectile at cast time.
- Every projectile extinguishes on its first hit against a player or mob.
- Trigger runes are rate-limited by fixed Internal Cooldowns (ICDs).
- **Collision & Geometry Rules:**
  - `Counter` triggers on direct projectile hits and explosions only; ground puddles do not trigger it. Blocking `Astral Hook` cancels the pull and fires the standard Counter blast without reversing the tether.
  - `Phase Stride` pushes the player to the far edge of a thin wall if the dash endpoint lands inside it, and clamps to the near edge of thick or map-border walls.
  - `Mirror World` clamps projectile spawn points to the nearest open floor tile when the cursor is inside a solid wall.

---

## 3. Spells (4 Primary + 4 Utility)

| Primary (LMB) | Formation (Base Count) | Behavior |
| :--- | :--- | :--- |
| **Arcane Bolt** | `fan` (1) | Fast single projectile. |
| **Cinder Bomb** | `fan` (1) | Heavy projectile that detonates in an AoE on enemy hit, wall expiry, or max range. |
| **Flame Wave** | `fan` (1) | Fast-cycling, wide, short-range wave projectile. |
| **Star Dust** | `ring` (6) | 360° burst of 6 short-range shards. |

| Utility (RMB) | Behavior |
| :--- | :--- |
| **Runic Wall** | Deploys a temporary solid wall that blocks movement and projectiles and acts as a ricochet surface. |
| **Recall Sigil** | Places a ground anchor on first cast; reactivating teleports the player back to the anchor. |
| **Astral Hook** | Launches a linear hook that pulls an enemy player toward the caster or grapples the caster to a wall. |
| **Counter** | Opens a 0.75-second absorb window; absorbing a direct hit or explosion grants brief invulnerability and fires a counter blast. |

---

## 4. Runes (22 Unique Runes)

- **Inventory & Pool:** Each player has 4 Rune slots. All 22 runes are unique per match—no duplicate rune can exist in play at the same time.
- **Death Drops:** Dying drops 1 random equipped rune onto the ground , and any player can pick it up.
- **Recycling & Fallback:** Unclaimed runes on the ground dissolve and return to the match pool after 45 seconds. If a tier's pool is empty when a drop triggers, a **Vitality Spark** drops instead (instantly restores 35% Max HP and 100% Stamina).

### Tier 1 — Modifiers (11)
- **Boomerang Arc:** Projectiles slow to a stop at max range and return toward their original cast position.
- **Ricochet:** Projectiles bounce off walls and Runic Walls up to 2 times, gaining +20% damage per bounce.
- **Phase Stride:** Space Dash passes through thin walls and Runic Walls.
- **Vampiric Spark:** Damaging an enemy player heals the caster.
- **Lucky Charm:** Killing a player guarantees their highest-tier equipped rune drops.
- **Long Dash:** Increases Space Dash travel distance.
- **Efficient Dash:** Halves Space Dash stamina cost and halves its cooldown.
- **Sniper's Lens:** Increases projectile speed and range by 40% and reduces hitbox size by 25%.
- **Heavy Shot:** Reduces projectile speed by 25% and grants +20% damage and bonus knockback.
- **Second Wind:** Halves the delay before Stamina and health regeneration starts.
- **Hawk Eye:** Zooms out the player's camera and expands their server-side Area of Interest (AOI) vision radius proportionally.

### Tier 2 — Catalysts (8)
- **Tri-Fork:** Adds `+2` projectiles per LMB cast; each projectile deals 60% damage.
- **Ghost Shot:** Fires a delayed spectral copy of the cast from the original cast position and aim angle at 50% damage (`isGhost = true`; does not re-trigger on-cast effects).
- **Volatile Overload:** Entering Overload triggers a shockwave around the caster that knockback nearby projectiles and damage enemies.
- **Magnetic Pull:** Projectiles curve mid-flight toward the nearest enemy player.
- **Sticky Fuse:** Hits attach a glowing sigil to the target that detonates in an AoE after a short delay (ICD).
- **Arcane Trail:** Projectiles drop lingering burning puddles along their flight path (ICD).
- **Catalyst Surge:** Casting RMB restores 50% Stamina and empowers the next LMB cast.
- **Overcharge:** Not casting LMB for 1.5 seconds empowers the next LMB cast to 1.5× size and damage.

### Tier 3 — Forbidden (3)
- **Glass Archmage:** Doubles LMB projectile size and damage; halves Max HP.
- **Mirror World:** LMB projectiles spawn at the cursor and travel backward toward the caster.
- **Spell Eater:** LMB projectiles devour any enemy LMB projectile they touch, growing in size and damage. Colliding Spell Eater projectiles cancel each other out. Devoured projectiles are destroyed silently without triggering expiry explosions. Ignores `Astral Hook` and `Runic Wall`.

---

## 5. Map, Sanctums & PvE

### Map Structure
- **Dimensions & Layout:** 6×6 screens arranged in 3-way triangular symmetry.
- **Outer Perimeter:** Player respawn zones and Mana Wisp camps.
- **3 Sanctums (~65% radius from center):** Sulfur, Mercury, and Salt altars, each with 2–3 open entrances.
- **Central Arena:** Pillar- and cover-dense center arena housing timed boss spawns.

### PvE System
- Mobs use the same projectile and collision engine as players.
- Camp drops trigger when the last mob in a camp is killed.
- Mobs reset to their spawn point and heal if pulled past their leash radius.

| Mob | Location | Behavior | Drops & Respawn |
| :--- | :--- | :--- | :--- |
| **Mana Wisps** *(pack of 3)* | Outer perimeter | Low-HP mobs firing telegraphed single bolts. | Last wisp drops **1× Tier 1 Rune**. Respawns after 45s. |
| **Sanctum Warden** *(mini-boss)* | Inside each Sanctum | Alternates between a radial shard ring and a telegraphed dash-slam. | First kill unseals that Sanctum's **Stone piece** and drops **1× Tier 2 Rune**. Respawns every 2.5 minutes on cleared altars, dropping **1× Tier 2 Rune** (with a low chance to upgrade to Tier 3). |
| **Central Archon** *(timed boss)* | Central Arena | Spawns at `2:30`, `5:30`, and `8:00` with a 15-second global map warning. | Drops **1× Tier 3 Rune** and **1× Tier 2 Rune** with no killer pickup lock. |

---

## 6. Philosopher's Stone Pieces

- **Global Tracking:** Every piece broadcasts its live position to all players via minimap icons and edge-of-screen directional arrows at all times (sealed, on the ground, or held). Stone pieces never dissolve.
- **Piece Buffs:**
  - **Piece of Sulfur:** +15% LMB damage and increased projectile size.
  - **Piece of Mercury:** +25% Stamina regeneration rate and -15% RMB cooldown.
  - **Piece of Salt:** +25% Max HP (preserves current HP%).