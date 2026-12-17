# ADR-003 — Unique rune pool, no-lock drops, and death/PvE drop rules

- **Status:** Accepted (M0 gate)
- **Date:** 2026-12-16
- **Owners:** Gameplay / simulation
- **Related:** `plan.md` §2.5; `docs/RULES.md` §3.1, §5, §6, §10; `docs/TUNING.md` §9; supersedes `Architecture.md` "ground-drop locks" phase and "killer pickup lock" wording, and `Description.md` §4 drop/recycling wording where they conflict.

## Context

The earlier documents disagreed with the owner rulings:

- `Architecture.md` and `Description.md` implied pickup locks ("killer pickup lock", "ground-drop locks"); the rulings say **no pickup locks exist anywhere**.
- `Description.md` said a dying player drops one random equipped rune and that an empty tier pool produces a Vitality Spark; the rulings instead define a killer-aware selection (Lucky Charm) and a Spark only when the victim has **no equipped runes**.
- Warden/Archon drops had special-case wording ("no killer pickup lock"); the rulings make generated drops uniform: claim an available rune of the requested tier, else fall back to a Spark.
- Runes must be unique for the whole match (22 runes, 4 slots per player), so ownership has to be tracked centrally as a pool rather than as per-player item copies.

## Decision

1. **`RunePool` is the single owner of all 22 runes** (`RUNE_IDS`, 11/8/3 by tier). Each rune has exactly one location: `available`, `equipped(player, slot)` (slots 0–3), or `ground(drop)`. No two players or drops can reference the same rune at once.
2. **Vitality Spark is not a rune.** It is a separate consumable ground-drop entity with no pool entry, restoring 35% Max HP (clamped) and 100% Stamina on pickup and dissolving after 45 s.
3. **No pickup locks.** Every ground drop (rune, Spark, Stone) is free-for-all immediately. No killer lock, no spawn lock, no grace period, no per-drop owner. The "killer pickup lock" concept and any related special cases are removed from the architecture and tests.
4. **Player death drops** (run in the death pipeline, RULES §3.1):
   - Drop **all** carried Stone pieces (scatter if the victim held all three; see RULES §6).
   - If the victim has ≥ 1 equipped rune, drop **exactly one** rune:
     - if the victim has a credited player killer and that killer has **Lucky Charm** equipped, select the victim's equipped rune of highest tier; ties are broken uniformly by seeded `world.rng` over tied runes in ascending slot order;
     - otherwise select a uniformly random equipped rune via seeded `world.rng` over slots 0–3.
   - If the victim has no equipped runes, drop one Vitality Spark instead.
   - Remaining equipped runes **stay with the player through respawn** (their stats stay active).
5. **Definitive removal of runes:** on elimination (60 s disconnect-window expiry), all remaining equipped runes return to `available`. On match end / rematch the pool is discarded and rebuilt fresh with all 22 runes available. Ground drops are not tied to an owner and remain until picked up or dissolved.
6. **PvE generated drops.** A drop request for tier T claims a uniformly random `available` rune of tier T (candidates sorted by `RUNE_IDS` order before the seeded draw); if no rune of tier T is available, the drop is a Vitality Spark. Requests for different tiers resolve independently (Archon's Tier 3 and Tier 2 are two requests). Lucky Charm never applies to mob drops. Drop position is the mob's death point snapped to the nearest open floor.
7. **Ground lifecycle.** Runes dissolve after 45 s and return to `available`; Sparks dissolve after 45 s and are removed. Stone pieces never dissolve. Dissolve is evaluated in the clock/schedule phase; a drop is no longer pickable at or after `expiresAt`.
8. **Pickup.** A living connected player auto-picks up any overlapping ground drop (circle test using drop radii 12/10/16 u + player radius 20 u), resolved in ascending stable drop ID order. A rune with empty slots equips into the lowest-index empty slot and triggers `recomputeStats`; with all four slots full, walk-over does nothing. Sparks are consumed on contact; Stone always equips as a carried piece (and starts Ascension when it completes the set).
9. **Swap.** A `1`–`4` intent works only while alive with **all four slots full** and at least one ground rune within **96 u** of the player's centre. Pick the nearest ground rune, ties by lowest stable drop ID. The chosen rune equips into the chosen slot; the replaced rune drops at the player's feet. Swaps have no cooldown, ignore locks, do not end respawn protection, and never target Sparks or Stone. Empty slots are filled only by walk-over pickup.
10. **Determinism and invariants.** Drop creation, dissolve, pickup, equip, swap, death drop, and return-to-pool are the only pool transitions. Each rune's location is updated atomically in the consequences phase. Randomized death-drop selections and PvE tier claims draw from `world.rng` in a documented deterministic order (sorted players → sorted drop requests). Conservation tests must show no rune duplication or loss across randomized death/pickup/swap/despawn traces.

## Alternatives considered

- **Keep "tier pool empty → Spark" for player deaths** (old Description wording). Rejected: the victim's own equipped runes are still in play and one must be dropped; the Spark fallback is only for victims with no runes equipped.
- **Killer-only pickup lock / spawn lock.** Rejected by owner ruling; also adds lock timers to sync and removes counter-play around contested drops.
- **Per-player copies of runes.** Rejected: uniqueness of the 22 runes is a core economy rule.
- **Let ground drops persist until match end.** Rejected: unclaimed drops must recycle so exhausted rune pools recover.

## Consequences

- **Positive:** rune conservation is a simple testable invariant; the economy is self-recovering through dissipation and elimination returns; no lock state exists to replicate or desync; Lucky Charm has a clear, deterministic effect; PvE and PvP drops share one generated-drop mechanism (with different request triggers).
- **Negative / costs:** a player who dies with no runes generates a Spark (consumable) rather than a rune; a swapped-out rune can be immediately grabbed by any nearby player; drops are public immediately, so kill credit gives no pickup advantage.
- **Follow-ups:** M6 `RunePool` + no-lock + 45 s dissolve + 96 u swap tests and conservation traces; M7 Lucky Charm tie-break tests; M8 generated-drop fallback tests for every mob; M9 elimination return-to-pool and rematch reset tests.
