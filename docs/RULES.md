# RULES.md — Binding Rules Addendum

Status: **binding** for M1+ implementation and tests. Revised for the owner rulings of 2026-12-16.

## 0. Authority, precedence, and conventions

- **Precedence:** `plan.md` §2 (architecture contract) and the owner rulings recorded there supersede `Description.md` and `Architecture.md` wherever they conflict. This addendum restates those rules, fills gaps with concrete defaults, and answers every interaction question the plan leaves open. `docs/TUNING.md` holds the numeric baselines.
- **Numbers:** all gameplay values live in typed data tables and are tunable; values quoted here match `docs/TUNING.md` / `packages/shared/src/{constants,spells,runes}.ts`.
- **Proposed defaults:** items the plan delegates to M0/tuning are marked **[DEFAULT Dn]** and registered in §11. They are binding until the owner changes them; changing one is a data/doc edit, not an architecture change.
- **Normative words:** MUST / MUST NOT are hard requirements. "Owner" means the player entity referenced by `ownerId` on a projectile, hazard, sigil, or delayed action. The match is free-for-all (FFA): every other living player and every mob is an enemy; a player's own projectiles, explosions, and hazards never affect that player.
- **Terminology:** *match time* = simulation time since entering `playing` (0 at start, keeps running in Overtime). *Cast snapshot* = immutable `CastSnapshot` stored on each projectile (§2.2). *Spatial origin* = the spawn point captured in the snapshot; "return/origin" effects use it. *Actual damage* = HP actually removed after all negations. *Live seat* = a seated player who has not been eliminated or released (an unspawned player awaiting first spawn and a player inside the 60 s reconnect window still hold a live seat; spectators never hold one).

---

## 1. Match model and phases

| Item | Rule |
| :--- | :--- |
| Players per match | 8 minimum, 10 maximum seated players. |
| Phases | `waiting` → `countdown` → `playing` → `overtime` → `ended` (transport FSM; §8). |
| Standard phase | `0:00` ≤ match time < `10:00` (600 s). |
| Overtime | Starts at match time `10:00` with **no time cap**. OOC regeneration, PvE schedules, respawns, pickups, and all normal rules continue. |
| Sudden Death | **Removed.** No respawn shutdown, no OOC shutdown, no player-reveal pulses, no Overtime-specific global reveal of players or Stone. Normal Stone tracking (§6) is unchanged. |
| Match end | Only two ways: (1) **Ascension** completed (holder alive and holding all 3 Stone pieces for 25 s), reason `ascension`; (2) live seats fall to ≤ 1, evaluated after disconnect-expiry handling in the tick consequences step: exactly one live seat → that player wins (`last-connected`); zero live seats → match ends with no winner (`no-players`). |
| No hard match timer | There is no draw, no time-out, and no other end condition. A match with 2+ live seats and no Ascension runs in Overtime indefinitely. |
| After end | Gameplay freezes, the result is held for 20 s, then rematch resets the room to `waiting` (§8). |

Match time advances only in `playing` and `overtime`. The phase changes to `overtime` on the tick match time reaches 600 s; a death timer computed before that tick uses the standard-phase formula and keeps that value.

---

## 2. Casting, stats, and combat event model

### 2.1 Loadout and casts

- Each player has **one active LMB primary spell** and **one active RMB utility spell** from the catalogs. **[DEFAULT D1, amended 2026-12-17]** Seated players pick a loadout during `waiting`/`countdown`; missing or invalid picks default to `arcane-bolt` + `runic-wall`. The loadout is locked while the player is alive in a match and may be changed only in the pre-match lobby or while dead; a dead player's new loadout applies on revive. Headless tests construct players with explicit spell IDs.
- **LMB cast** is attempted in the control phase when the player is alive, connected, not Overloaded, stamina > 0, the LMB spell cooldown is ready, and the frame carries LMB intent (held bit, or pressed LMB edge). A successful cast spends stamina, starts the spell cooldown, builds the `CastSnapshot` through the ordered modifier bands (§2.4 / TUNING), and spawns the cast's projectile set (`baseCount` modified by runes) at the cast origin (caster centre at cast time; Mirror World replaces the spawn point and spatial origin, §4.4) as time-of-impact-zero events. Holding LMB auto-casts whenever the spell becomes ready again. A failed attempt costs nothing and does not cancel respawn protection.
- **RMB cast** follows `resolveCast(world, player, target, now) -> RmbCastPlan | RmbFailure`, then `execute(world, player, plan)`. Only a valid plan commits cooldown (and any cost). A `RmbFailure`, including rejected Runic Wall placement and rejected Recall reactivation landing, consumes nothing, does not trigger Catalyst Surge, and does not cancel respawn protection.
- **Projectile ownership:** projectiles start at the caster's centre, never collide with their owner or the owner's other projectiles, and are immune to the owner's own explosions and hazards.

### 2.2 Cast snapshot and owner boundary

- Each projectile stores an immutable `CastSnapshot`: final stats, `damage` and expiry-AoE stats, radius, speed, `maxRange`, flags (`spellEater`, `isGhost`, boomerang, ricochet, etc.), active hook IDs, `ownerId`, cast origin, **spatial origin**, base direction, formation data, and for Mirror World the captured spawn point/direction. Flight state is separate and mutable.
- Flight and impact never read live owner state for damage, size, speed, or flags. They read the owner entity by `ownerId` **only** for: ICD checks, kill credit, Lucky Charm death-drop selection, and Vampiric Spark healing (a no-op if the owner is dead). Posthumous projectiles, Ghost copies, hazards, and sigils still carry `ownerId` for kill credit.
- **Ghost copies** store a copy of the final original snapshot plus delayed-spawn data. They never re-run on-cast modifiers or Ghost Shot itself. If the owner dies before the delay, the copy still spawns.

### 2.3 Effect taxonomy (single event model)

| Event kind | Produced by | Damages? | Fires direct-hit hooks (Sticky Fuse)? | Can be absorbed by Counter? | Feeds Vampiric Spark? |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **DirectHit** | A projectile's first physical contact with an enemy player or mob. Applies projectile `damage`, fires direct-hit hooks, then extinguishes the projectile. | Yes (single target) | **Yes**, if the event is not negated by Counter/protection | Yes (it is a direct hit) | Yes, if the target is an enemy player or mob with actual damage > 0 (owner is a player) |
| **Explosion** | Cinder Bomb detonation (impact point, wall, or max range), Sticky Fuse sigil, Volatile Overload shockwave, Counter blast, mob slam/nova. Pure radial area damage; no line-of-sight check; owner immune. | Yes (all enemy players and mobs whose circles overlap the blast circle) | **Never** | Yes | Yes, if the owner is a player |
| **Hazard** | Ground puddle/sigil tick from Arcane Trail and the lingering Cinder Bomb field (and future hazard effects). Periodic damage only. | Yes (all enemies in the hazard circle at tick) | **Never** | **Never** (ignored by the absorb window) | Yes |
| **ProjectileContact** | Projectile-vs-projectile contact. **Only** the Spell Eater rule uses it. | No | No | No | No |
| **DamageTriggered** | A hook that responds to an actual-damage event to an enemy player or mob caused by the owner (direct, explosion, or hazard). Only Vampiric Spark uses it. One heal event per damage event, no ICD. | No (heals owner) | No | No | — |

Rules that follow from the table:
- A projectile extinguishes on its first physical contact with an enemy player/mob (after the DirectHit event, negation included). A projectile destroyed by Spell Eater contact is destroyed **silently**: no DirectHit, no expiry Explosion, no hooks, no kill credit.
- Counter absorption **negates** the event for the caster: no damage, no hostile displacement, no Sticky Fuse attach, no Vampiric healing. The projectile still counts as having hit and extinguishes; a Cinder Bomb absorbed on its direct hit still detonates as an Explosion at the impact point (see §4).
- An explosion that includes a directly hit target resolves after that DirectHit; the target can be hit by both (e.g., Cinder Bomb: 12 direct + 20 explosion by baseline) unless Counter/protection negates one of them.
- Hazard ticks from different owners stack; overlapping hazards from the **same owner** on the same target in the same tick apply at most one tick of damage. This overlap rule spans Arcane Trail puddles and Cinder Bomb fields.
- A Cinder Bomb detonation (every trigger point, §4.2) leaves a lingering **Hazard** field at the detonation point: radius = `expiryAoeRadius` (120 u), duration 1.0 s, ticks at +0.5 s and +1.0 s (2 × 0.5 s), tick damage = `round(expiryAoeDamage / 2)` (base 10; Ghost 5; Heavy Shot 12). The owner is immune. Respawn protection and post-Counter invulnerability negate field ticks. Field ticks are not absorbed by an open Counter absorb window (the window is neither consumed nor closed and no Counter blast fires) and still deal damage. Field ticks never attach Sticky Fuse; they damage enemy players and mobs and feed kill credit and Vampiric Spark as Hazard damage.
- **DamageTriggered (Vampiric Spark) scope:** every actual damage event caused by a player owner heals that owner for 10% of actual damage (rounded, clamped to Max HP) with **no ICD**: enemy players and mobs, from DirectHit, Explosion, or Hazard. For Explosion and Hazard damage to enemy players, and for all damage to mobs (including direct hits), the heal is gated by the owner's **currently equipped** Vampiric Spark at the time the damage resolves (rune-generated explosions/hazards such as Sticky Fuse, Arcane Trail, Volatile Overload, Counter blast, and Cinder field have no single cast snapshot). DirectHit healing on enemy players remains snapshot-scoped per §2.2. Zero actual damage (Counter absorb, protection, post-Counter invulnerability) → no heal, and the heal is a no-op if the owner is missing or dead.
- Explosion/hazard area tests use circle overlap (`distance(centre, target.centre) <= radius + target.radius`). **[DEFAULT D2]**
- **Kill credit [DEFAULT D3]:** the first damage event in the tick's deterministic resolution order that takes a victim's HP to ≤ 0 credits its owner if that owner is a player. Later events in the same tick do not change credit. Mob-owned and environment damage credit no player. Death consequences (Kill Siphon, Lucky Charm selection) use this credit.

### 2.4 Cast modifier composition

- Rune stat/cast operations are ordered `add`, `mul`, `setFlag` operations applied in fixed band order (Band 1 shape/behavior flags → Band 2 multipliers → Band 3 spatial overrides), then by fixed rune priority (declaration order in `RUNE_IDS`, `packages/shared/src/types.ts`) with Rune ID as final tie-break. Map/insertion order is never used.
- `damageMultiplier` (Heavy Shot, Tri-Fork, Ghost copy, Catalyst Surge, Overcharge, Glass Archmage, Magical Mushrooms, Sulfur) scales the projectile's `damage` **and** its `expiryAoeDamage`; it never scales rune-generated damage (Sticky Fuse, Arcane Trail, Volatile Overload, Counter blast). **[DEFAULT D4]**
- `sizeMultiplier` scales the projectile hitbox `radius` only, never explosion, puddle, or Cinder field radii.
- Cinder Bomb's lingering field tick damage derives from the final cast `expiryAoeDamage / 2` (rounded), so cast `damageMultiplier` modifiers and Ghost's ×0.5 scale the field consistently.
- All multipliers compound multiplicatively (e.g., Glass Archmage × Overcharge × Catalyst Surge). Tri-Fork's 0.6 and Ghost's 0.5 are multipliers on the cast they belong to.
- Rune ICDs are per owner per rune, stored on the owner entity and checked via the central `tryConsumeIcd` helper. A Ghost copy's hooks use the original owner's ICDs. Ghost copies keep every inherited hook flag, including Spell Eater.

### 2.5 Health, stamina, Overload, OOC

- **HP/stamina arithmetic [DEFAULT D5]:** derived stats and HP/stamina changes round to 6 decimal places via `roundGameValue` (clamp to `[0, max]`). When Max HP/Stamina is unchanged, the current value is kept unchanged rather than round-tripped, preventing drift. Tests compare unchanged values exactly and scaled values within 1e-5.
- **Floating-point time:** `world.now` is derived as `tick / 30`, not accumulated with `+= dt`; timer comparisons use a `1e-9` epsilon.
- **Recompute order:** reset to `BASE_STATS` → apply held Stone buffs → apply equipped rune `modifyStats` in fixed rune priority/ID order. On a Max HP change, `currentHp = round6(currentHp × newMaxHp / oldMaxHp)` (preserves HP percentage, clamped to new max); current stamina scales the same way when Max Stamina changes, otherwise stays unchanged. A running cooldown keeps the duration it started with; new cooldowns use current stats. **[DEFAULT D6]** Death/respawn recomputes before spawn.
- **Stamina regen:** +28/s after 0.8 s without spending stamina. Taking damage does not delay stamina regen.
- **Overload [DEFAULT D7]:** a player may start an LMB cast or dash while not Overloaded and stamina > 0, regardless of whether stamina covers the full cost. If the spend would take stamina **below 0**, stamina becomes 0 and the player enters Overload. A spend that lands exactly on 0 is allowed and does not by itself trigger Overload (the player simply has 0 stamina and cannot start another LMB/dash until regen makes it positive). While Overloaded, LMB and dash attempts are rejected (no cost, no cooldown, no protection cancel); RMB and swaps are allowed. Overload ends when stamina reaches `maxStamina`. Entering Overload triggers Volatile Overload if equipped.
- **Dash:** a dash is continuous swept movement over `BASE_STATS.dashDurationSec` at speed `dashDistance / dashDurationSec` (not an instantaneous teleport), including partial final steps. Direction is locked at start from normalized move input, falling back to the aim direction when there is no move input. Walking input is suppressed while the dash is active. Starting a dash commits its stamina cost, cooldown, and respawn-protection cancellation once; later ticks spend no additional stamina and never re-trigger those effects. A second dash attempt during an active dash or cooldown is rejected. Early blockage by solid geometry, or displacement suppression (grapple/pull), clears the active dash; death, disconnect, respawn, removal, and Recall reactivation also clear it. Long Dash raises distance (and therefore speed) with duration unchanged; Efficient Dash halves stamina cost and cooldown without changing distance or duration. Phase Stride applies per dash tick (§4.8).
- **Out-of-combat regen:** +5% Max HP/s (of current Max HP) after 6 s without **actual** HP damage; taking actual damage resets the timer. Negated/absorbed damage does not reset it. OOC regeneration is active in both standard phase and Overtime.
- **Kill Siphon:** when a player earns kill credit on an enemy player, that killer instantly restores 30% Max HP and 100% Stamina (clamped). No effect for mob kills or when the killer is dead.
- **Respawn protection** and **spawn selection** are in §3.

---

## 3. Death, respawn, and protection

### 3.1 Death pipeline (deterministic, consequence phase)

Applies to every death: HP reaching ≤ 0, disconnect (§8), or any future kill effect. A player already dead (awaiting respawn) does not die a second time.

1. Mark dead; cancel the victim's Counter absorb window and invulnerability, clear their Recall anchor, clear their Overload state, and expire Sticky Fuse sigils attached to them; an Astral Hook whose owner just died expires silently. Existing projectiles, Ghost copies, hazards, sigils, and Runic Walls of the victim persist to their normal end.
2. If the victim was credited to a player killer, apply Kill Siphon to that killer.
3. **Stone:** drop every carried Stone piece. If the victim held all 3, cancel Ascension and scatter all 3 around the death point (§6).
4. **Rune drop:** if the victim has ≥ 1 equipped rune, drop exactly **one** rune, selected as: **(a)** if the victim has a credited player killer and that killer has Lucky Charm equipped, the victim's equipped rune of highest tier (ties broken by seeded RNG, §5); **(b)** otherwise a uniformly random equipped rune via seeded RNG. Ties/selection order is deterministic (lower slot index listed first before the RNG draw). If the victim has no equipped runes, drop one Vitality Spark instead. Remaining equipped runes stay on the victim through respawn.
5. Schedule the respawn timer (§3.2). Cooldown and ICD timers keep ticking through death; respawn resets Overload and the OOC and Overcharge-idle timers.

### 3.2 Respawn timer

- **Manual revive (amended 2026-12-17):** the respawn timer is a **cooldown**, not an automatic respawn. A dead connected player is shown the death overlay with a disabled Revive button and the remaining cooldown; once `world.now >= respawnAt` the button enables and the player respawns only when they submit a revive request. Revive requests before the cooldown elapses are rejected and consume nothing. Reconnecting while dead never auto-respawns; it shows the same overlay/button.
- **Standard phase** (death time `t` in `[0, 600)` s): `respawn = 3 + 5 × (t / 600)` seconds → 3 s at 0:00, 8 s at 10:00. The timer is computed at the moment of death and frozen.
- **Overtime** (death time ≥ 600 s): each player has a personal Overtime death count starting at 0 at 10:00. On a death during Overtime, `respawn = min(60, 8 + 5 × overtimeDeaths)` and then `overtimeDeaths += 1`. First Overtime death is 8 s, second 13 s, … 58 s at the 11th, 60 s from the 12th onward. The count persists across respawns and reconnects; it never resets.
- A disconnect death while in Overtime counts as that player's own Overtime death for this rule.
- No respawn timer is disabled in Overtime. Eliminated players (disconnect expiry) never respawn.

### 3.3 Safe perimeter spawn [DEFAULT D8]

- Candidate anchors: 9 validated open-floor anchors with 3-fold symmetry — 3 corner anchors at `0.78R` along the vertex axes and 6 edge anchors at 22% and 78% along each side, scaled 88% toward the centroid; each fits a player circle.
- At respawn, for each candidate `c` free of solid geometry (static colliders, boundary, active Runic Walls):
  `spawnScore(c) = minEnemyDist(c) − reusePenalty(c)`
  where `minEnemyDist(c)` is the distance from `c` to the nearest living enemy player (any other alive connected player, protected or not) and `reusePenalty(c) = 300` if `c` was used as a respawn point less than 20 s ago, else `0`.
- Pick the highest `spawnScore`; tie-break by oldest `lastUsedAt` (never used counts as oldest), then lowest anchor index. Record `lastUsedAt = now`.
- If no candidate is free (pathological wall stacking), land at the nearest open-floor point to the best-scoring static anchor, still respecting the general anti-trap rule (§4.7).
- The spawn point is chosen and the player placed in the consequence phase; the player never ends a step overlapping solid geometry.

### 3.4 Respawn execution and protection

- A dead connected player respawns only on a valid revive request submitted after the respawn cooldown elapses (§3.2): restored at the chosen anchor with full HP and Stamina (recomputed from remaining equipped runes and held Stone pieces — Stone was dropped, so none), Overload cleared, the loadout selected while dead applied, and **2.0 s of respawn protection** (visible shield + remaining duration).
- While protected the player is untouchable: projectiles pass through without colliding or being consumed, explosions and hazard ticks deal 0 damage, hostile displacement (knockback, Astral Hook pull) is ignored, Sticky Fuse cannot attach, and the player is not a Magnetic Pull target. They can move, pick up drops, swap runes, and cast.
- Protection ends immediately on the first **successful** LMB cast, successful RMB plan execution (including Recall reactivation), or executed dash. Failed/rejected attempts do not end it. Walking and `1`–`4` swaps do not end it.

### 3.5 First spawn and entering the match [amended 2026-12-17]

- Each seated player enters `playing` **unspawned**: the character holds a live seat but is not yet active in the arena, is not targetable by attacks, PvE, or spawn scoring, and has no death drop, death cooldown, or elimination death pipeline. The player sees the reusable pre-match/death overlay.
- During `waiting`/`countdown` the spawn button is disabled. Once the match is `playing`, the button enables and a **first-spawn request** (the same action as revive, with no cooldown) spawns the character using the §3.3 safe-perimeter rule and §3.4 2.0 s protection, with the loadout selected on the overlay.
- While unspawned the player may still change username/loadout; loadout selection is locked once the player is alive. A disconnected unspawned player keeps the reserved seat for 60 s (§8.2).

---

## 4. Spell rulings

### 4.1 Shared projectile rules

- `maxRange` is measured as **path length travelled since spawn** (odometer), not straight-line displacement. **[DEFAULT D9]**
- On wall contact (static walls, boundary, Runic Walls): with Ricochet bounces remaining, reflect across the wall normal, consume one bounce, and continue with the remaining movement budget; otherwise the projectile expires at the contact point (wall expiry). Cinder Bomb detonates on wall expiry; other projectiles vanish silently.
- On reaching `maxRange`: if `detonatesAtMaxRange`, detonate as an Explosion; otherwise vanish silently. Non-detonating expiry is always silent.
- DirectHit, wall expiry/detonation, and Spell Eater contact compete in the single chronological collision queue; the earliest event wins. **[DEFAULT D18]** At equal time-of-impact the fixed priority order is: scheduled instant effects/explosions (0), projectile-wall (1), projectile-projectile (2), projectile-entity (3); remaining ties are broken by ascending stable event ID, then entity ID.
- **Knockback** is a displacement (world units) applied over `knockbackDurationSec = 0.12 s` along the hit direction through the shared movement resolver (blocked by walls, never ending inside solid geometry).

### 4.2 Cinder Bomb + Boomerang Arc

Outbound flight ends at `maxRange`; the bomb turns around and returns straight toward the snapshot's **spatial origin**. It detonates as an Explosion at the spatial origin on arrival, or earlier on its first DirectHit or wall contact during the return. It does **not** detonate at outbound max range. A returning bomb extinguishes on its first DirectHit as usual (the explosion then occurs at that hit point). Cancelling or eating the projectile prevents detonation.

- **Lingering Cinder field:** every Cinder Bomb detonation — direct hit on an enemy player or mob, wall/boundary expiry, max-range expiry, and Boomerang return arrival/hit/wall — resolves one Explosion and then spawns exactly one lingering Hazard field at the detonation point. Field radius = `expiryAoeRadius` (120 u), duration 1.0 s, ticks at +0.5 s and +1.0 s (2 ticks), per-tick damage = `round(expiryAoeDamage / 2)` (10 base; 5 for a Ghost copy; 12 with Heavy Shot). The field follows Hazard semantics (§2.3): owner immune, protection and post-Counter invulnerability negate ticks, an open Counter absorb window is neither consumed nor closed and fires no blast (field ticks are not absorbed and still deal damage), no Sticky Fuse attach, hits players and mobs, and same-owner overlap with other hazards applies at most one tick per target per tick. Only Cinder Bomb spawns a field; non-Cinder spells and eaten/cancelled Cinder projectiles never do.
- **Explosion visual:** every Cinder detonation (including Ghost copies and Boomerang return paths) records a transient synced blast effect at the detonation point (expanding ring + flash, lifetime ≈ 0.4 s) projected with the same AOI filtering as other world entities.

### 4.3 Ricochet with Boomerang [DEFAULT D10]

Bounces apply on outbound flight only. During Boomerang return flight the projectile does not bounce: any wall contact terminates it (Cinder detonates, others vanish). Bounce damage bonus applies to the projectile's direct `damage` only (`1 + 0.20 × bouncesUsed`, additive), never to explosion or rune damage.

### 4.4 Mirror World

1. Let `d` be the distance from caster centre to the aim cursor, `dir` = unit vector caster→cursor, and `maxRange` the spell's final effective range after all rune/Stone modifiers. Clamp distance to `min(d, maxRange)`.
2. Spawn point = caster + `dir × clampedDistance`. If that point is not open floor for the projectile radius (overlaps solid geometry: static colliders, boundary, active Runic Walls), replace it with the nearest open-floor point within 300 units; if none exists, use the caster's centre.
3. If `d < 4` units (epsilon): spawn point = caster's centre and direction = normal aim direction (no inversion). Otherwise the **base direction** points from the spawn point toward the caster.
4. The spawn point becomes the cast's **spatial origin**. All "return/origin" effects (Boomerang, Ghost spawns) use it. Formations are generated around the base direction from that origin. Projectiles fly toward and through the caster (owner immune) and continue to `maxRange` path length.
5. Mirror World projectiles can immediately hit an enemy standing between the spawn point and the caster. Cast cooldown/stamina are spent even in the fallback case.

### 4.5 Ghost Shot

At cast completion, schedule a delayed copy of the **final** original projectile set (all projectiles including Tri-Fork extras) for `castTime + 0.5 s`. At the due time it materialises at the same spawn point(s), with the same base direction, speed, and trajectory frame, `damage` and `expiryAoeDamage` × 0.5, and `isGhost = true`. It does not re-run on-cast modifiers, does not consume Overcharge/Catalyst Surge (already consumed by the original cast), does not trigger Ghost Shot again, and still spawns if the owner is dead or the original projectiles were destroyed. Mirror World copies use the Mirror origin and direction captured in the snapshot. A due scheduled spawn enqueues in the clock phase and becomes an active projectile at the start of the next tick.

### 4.6 Counter

- RMB opens a 0.75 s absorb window. While it is open, the **first** DirectHit or Explosion event that would affect the caster is absorbed: it is negated for the caster (no damage, displacement, or Sticky Fuse attach), the window closes, the caster gains 1.0 s of invulnerability (immune to all incoming damage, including hazards, and to all hostile displacement), and one Counter blast fires immediately as an Explosion centred on the caster.
- Hazards never interact with the absorb window (they neither get absorbed nor close it). During the post-absorb invulnerability window, all damage and hostile displacement against the caster is negated (the window cannot absorb again).
- If the 0.75 s window expires without absorbing, there is no invulnerability and no blast. Cooldown (8 s) starts when the RMB executes.
- **Counter blast:** Explosion, radius 160, damage 35, knockback 120, owner immune, hits enemy players and mobs. It can be absorbed by another Counter (which then fires its own blast), never triggers Sticky Fuse, and feeds the blasting player's Vampiric Spark when it actually damages an enemy player or mob.
- **Astral Hook into Counter:** the hook hit is absorbed, the pull is cancelled (no displacement, no reversal of the tether), the absorber's blast fires, and the hook expires.
- **Cinder Bomb into Counter:** the DirectHit is absorbed, the bomb extinguishes and still resolves its Explosion at the impact point; the caster's new invulnerability negates that blast's damage to them; only one blast fires.

### 4.7 Recall Sigil, Runic Wall, and the universal anti-trap rule

- **Universal safety rule:** no player may end any movement, dash, knockback, teleport, or wall placement overlapping solid geometry (static colliders, triangular boundary, active Runic Walls). The shared movement resolver enforces this for all movement sources.
- **No bespoke Recall-vs-Runic-Wall interaction.** Recall obeys only the rules below and the universal safety rule; the explicit Recall-vs-Runic-Wall regression case from the old test matrix is removed.
- **Runic Wall [DEFAULT D11]:** successful RMB places a convex OBB wall centred at the cursor target clamped to 260 units from the caster, oriented perpendicular to the caster→target direction, length 180, thickness 24, lasting 6 s, cooldown 12 s from placement. Placement is **rejected** (`RmbFailure`, no cooldown) if the OBB overlaps solid geometry (static colliders/boundary), any player (including the caster), or another Runic Wall. Mobs are not a placement rejection condition. The wall blocks movement of players and mobs, blocks projectiles (Ricochet surface; Cinder detonates on it), counts as a wall for Astral Hook grapple, and is a thin wall for Phase Stride. It is removed on expiry or match end. Spell Eater confers no wall immunity.
- **Recall Sigil [DEFAULT D12]:** first RMB places an anchor at the caster's centre (validated open floor) and commits the 10 s cooldown; the anchor stays active for 8 s. While the anchor is active, RMB again (allowed even during the placement cooldown) attempts reactivation: the caster teleports to the anchor if it is valid open floor (player circle) and not inside a Runic Wall; otherwise to the nearest valid open point within 200 units of the anchor. On a successful reactivation the anchor is consumed and the 10 s cooldown restarts. If no valid landing point exists, the reactivation fails without consuming the reactivation cost (cooldown is not restarted) and the anchor remains until it expires. Death clears the anchor. Landing must satisfy the universal safety rule; other players do not invalidate a landing point.
- **Phase Stride:** the dash sweep passes through thin walls and Runic Walls (wall thickness ≤ 32 units, or any Runic Wall). If the dash endpoint would lie inside a thin wall, the player is pushed to that wall's far edge; thick walls and the triangular boundary clamp the dash to the near edge. The endpoint never overlaps solid geometry.

### 4.8 Astral Hook [DEFAULT D13]

- RMB launches a linear hook projectile along the aim direction: range 520, speed 900, radius 12. It is a hostile projectile entity owned by the caster.
- **Vs enemy player:** on contact, the target is pulled straight toward the caster at 800 units/s until it is 48 units from the caster (caster radius + target radius + 8) or 0.6 s have elapsed, using swept movement, stopping early at walls. The hook deals no damage. Once grabbed, the tether is not reversed by any effect. Counter on the target cancels the pull and triggers the blast (§4.6). Respawn-protected players are ignored (the hook passes through them). An already active pull from the same caster is replaced by the new grab.
- **Vs wall (static, boundary, Runic Wall):** grapples the caster: the caster is pulled over simulation ticks with swept movement at `COMBAT.astralHookGrappleSpeed` (800 u/s baseline) toward the nearest open point 28 units from the wall face at the hook contact, offset along the contact normal into free space, within the remaining hook range; the pull starts on the control tick after hook impact and never teleports. It stops early at walls or other obstacles (the caster stops at the nearest safe point). Movement and dash input are suppressed while grappled; casts and swaps remain allowed, as for an enemy target pull. The grapple ends on arrival, blockage, death, disconnect, Recall reactivation, or respawn.
- **Vs mob:** the hook terminates with no effect. **Vs projectile:** interacts only through Spell Eater: an enemy eater projectile destroys the hook silently. Hooks pass through non-eater projectiles and other hooks.
- If the owner dies before impact the hook expires silently; at max range with no contact it expires. Hitting a protected player is not a contact event.

---

## 5. Unique runes, drops, and swapping

- **`RunePool`** owns exactly the 26 runes of `RUNE_IDS` (14 Tier 1, 9 Tier 2, 3 Tier 3). Each rune is in exactly one location: `available`, `equipped(player, slot)`, or `ground(drop)`. No two players/drops can hold the same rune ID at once. **Vitality Spark** is a separate consumable entity and never occupies the rune pool. Pool conservation is an invariant: every transition is accounted for, and a rematch builds a fresh pool with all 26 runes available.
- **No pickup locks exist anywhere.** Every ground drop (rune, Spark, Stone) is free-for-all immediately, including mob/boss drops. There is no killer lock, no spawn lock, and no grace period.
- **Ground drops:** radius = 12 (rune), 10 (Spark), 16 (Stone). A living connected player auto-picks up any drop whose circle overlaps theirs (centre distance ≤ `player.radius + drop.radius`). Pickups in a tick resolve in ascending stable drop ID order.
  - Rune: equips into the lowest-index empty slot; recomputes stats. If all four slots are full, walking over a rune does nothing.
  - Vitality Spark: consumed instantly, restoring 35% Max HP (clamped) and 100% Stamina; it is consumed even at full HP/stamina and is not equippable.
  - Stone: always picked up, never uses a slot; picking up the third piece starts Ascension (§6).
- **Player-death drop selection** is §3.1 step 4. Lucky Charm applies only when the credited killer is a player who has Lucky Charm equipped at the death tick; it never applies to disconnect deaths without a player killer, mob kills, or PvE drops.
- **PvE generated drops:** a drop request for tier T claims a uniformly random **available** rune of tier T (seeded RNG; if several, sorted by `RUNE_IDS` order before the draw); if no rune of tier T is available, the drop is a Vitality Spark instead. Archon's Tier-3 and Tier-2 drops resolve independently as two requests. Lucky Charm never affects mob drops, and the credited killer has no priority.
- **Ground lifecycle:** runes dissolve after 45 s on the ground and return to `available`. Vitality Sparks dissolve after 45 s and are removed. Stone pieces never dissolve (they persist until picked up or match end). Dissolve is checked in the clock/schedule phase; the drop is not pickable on or after its `expiresAt`.
- **Swap input:** a `1`–`4` request (slot index 0–3) executes only if the player is alive, all four slots are full, and at least one ground rune is within 96 units of the player's centre. Choose the nearest such rune; ties go to the lowest stable drop ID. The chosen rune equips into the chosen slot and the slot's previous rune drops at the player's feet (player's centre; §anti-trap fallback if needed). Stats recompute once. Swaps have no cooldown, ignore locks, do not end respawn protection, and cannot target Sparks or Stone. Empty slots are filled only by walking over a rune.
- **Return to pool:** on elimination (disconnect-window expiry), all remaining equipped runes return to `available`. On normal death the remaining runes stay equipped through respawn. On match end/rematch the pool is discarded and recreated. Ground drops are never owned by a player; they follow only the 45 s dissolve rule for their whole lifetime.
- **Rune parameters** (all values are tuning data, see `docs/TUNING.md`): Boomerang Arc, Ricochet, Phase Stride, Vampiric Spark, Lucky Charm, Long Dash, Efficient Dash, Sniper's Lens, Heavy Shot, Second Wind, Hawk Eye, Vitality Stone, Magical Mushrooms, Magical Boots, Tri-Fork, Ghost Shot, Volatile Overload, Magnetic Pull, Sticky Fuse, Arcane Trail, Catalyst Surge, Overcharge, Maniac Wizard, Glass Archmage, Mirror World, Spell Eater. Behavioral rules for each are fixed by the interaction matrix (§10).

---

## 6. Philosopher's Stone and Ascension

- Three unique pieces: Sulfur, Mercury, Salt. Each is `sealed` at its Sanctum altar until that Sanctum's Warden dies for the first time; the first Warden death unseals the piece permanently and places it on the ground at the Sanctum altar anchor (open floor). After unsealing it behaves as a normal free-for-all drop except that it never dissolves.
- **Tracking:** sealed, ground, and carried Stone pieces are globally tracked for all players via minimap icons and edge-of-screen direction arrows (carried pieces follow the holder). This normal tracking is unaffected by Overtime; Overtime adds no extra player or Stone reveal.
- **Buffs while carried** (applied through recompute; HP% preserved):
  - Sulfur: +15% LMB damage (direct and expiry AoE) and +15% projectile size (radius).
  - Mercury: +25% Stamina regeneration rate and ×0.85 RMB cooldown durations.
  - Salt: +25% Max HP.
- **Drops:** every death drops every carried piece. A partial carrier drops each piece at the death point (if that spot is not open floor, the nearest open floor point). A player holding all three: Ascension is cancelled immediately and all three scatter around the death point:
  - Nominal positions: `deathPoint + 140 × unit(baseAngle + k × 120°)` for k = 0, 1, 2, where `baseAngle` is drawn from seeded `world.rng` in `[0, 2π)` (one draw per scatter, applied in Sulfur→Mercury→Salt order).
  - Each nominal point is replaced by its nearest open-floor point within 240 units (fallback: 220 units out along the same ray; then the death point). Scattered pieces are free-for-all immediately and never dissolve. **[DEFAULT D14]**
- **Ascension:** when a living player holds all three pieces, a 25 s global countdown starts (shown to everyone; `ascension.holderId`, `endsAt`). The holder must keep all three pieces until the countdown expires.
  - If the holder dies (any cause, including disconnect), Ascension cancels that tick and all three pieces scatter.
  - **Ordering:** in the consequences phase, deaths, Stone drops, and pickups resolve before win checks. If the holder dies on the same tick the countdown reaches 0, the holder loses and does not win. A pickup that completes the set starts the countdown at that tick; it expires no earlier than 25 s later. Ascension completes only when the countdown has reached 0 and the holder is alive and still holds all three after death/drop resolution.
  - Completion ends the match with reason `ascension` and the holder as winner.

---

## 7. PvE

- Mobs use the shared projectile, hazard, movement, and collision engine. Mob projectiles become active at the start of the tick after launch; mob attacks are **unaffected by Spell Eater** (never eaten, never eat). Mobs never collide with each other's projectiles. Mob attacks resolve through the shared event model and are owned by the mob: mob bolts produce **DirectHit** events and telegraphed slam/nova attacks produce **Explosion** events. Counter may absorb either; mob events never attach Sticky Fuse and never feed a player's Vampiric Spark. Mob damage uses the same death pipeline; credit goes to the player `ownerId` of the damaging mob projectile/hazard. A player killed by a mob has no player killer (no Kill Siphon, no Lucky Charm selection).
- Mobs target the nearest eligible living, non-protected player within their aggro area; if none, they return to their anchor. If a mob moves beyond its leash radius from its anchor it leashes: it returns to its anchor, ignores players while returning, and heals to full HP on arrival. A camp's partially killed members stay dead; a camp is "cleared" only when every wisp in it dies.
- Mobs never respawn after match end; nothing despawns at Overtime.

| Source | Rules and timers |
| :--- | :--- |
| **Mana Wisp camp** | 3 wisps alive at match start. Last living wisp's death drops one Tier-1 rune (or Spark fallback) and starts a 45 s camp timer. Timer expiry respawns all three wisps at full HP at their camp anchors. Partial kills never respawn individually; if survivors leash/reset the camp simply stays partial. Drop spawns at the last wisp's death point (nearest open floor). |
| **Sanctum Warden** (3, one per Sanctum) | Alive at match start inside its Sanctum. First death unseals that Sanctum's Stone piece and drops one Tier-2 rune (or Spark). Respawn timer is **150 s from death**, independent of whether the Stone was picked up. Respawned Wardens drop one Tier-2 rune with a 15% roll to upgrade the request to Tier 3 (first kill never upgrades). Requested tier empty → Spark. |
| **Central Archon** | First spawn at match time **2:30** (150 s) with the global warning emitted at 2:15 (15 s before spawn). After each Archon death the next spawn is scheduled at `deathTime + 180 s`, warning 15 s before. Never stacks a second live Archon. Continues through Overtime until match end. Drops one Tier-3 request and one Tier-2 request, resolved independently (each: claim available rune of that tier, else Spark). No pickup lock. |

PvE drops are ground drops like any other (free-for-all, 45 s dissolve for runes/Sparks). Warnings are global match events delivered to all clients, including spectators.

---

## 8. Session lifecycle, disconnects, and spectators

### 8.1 Room state machine

| State | Entry / exit and rules |
| :--- | :--- |
| `waiting` | Lobby, 0–10 seated players. Spectators may join freely. Entering `countdown` when seated players reach 8. |
| `countdown` | 10 s countdown. Late seated joins allowed up to 10 seats. Reaching 10 seats starts the match **immediately**. When the countdown expires with 8–9 seats, start the match. If a seated player leaves and seated players drop below 8, cancel back to `waiting`. Leaving during countdown frees the seat immediately (no death pipeline). |
| `playing` | Match simulation from match time 0. Seated players begin unspawned and enter the arena through the first-spawn button (§3.5). No new seated players (seat reconnection excepted). Seats are fixed. Invitation-only spectators may join. Transitions to `overtime` when match time reaches 600 s. |
| `overtime` | Same simulation; no time cap. Ends on Ascension completion or live seats ≤ 1. |
| `ended` | Entered from `playing`/`overtime` with `winnerId` (nullable) and `reason` (`ascension` / `last-connected` / `no-players`). Gameplay frozen, result held 20 s. Matchmaking spectators may join and view the result. After 20 s, rematch resets to `waiting`: seats cleared, pool and map state recreated, connected clients return to the unseated lobby (they must seat again; countdown logic applies normally). |

### 8.2 Disconnect, reconnect, and elimination

- **Disconnect during `playing`/`overtime`:** for a living player, immediately run the normal death pipeline (§3.1) — one rune or Spark drop, all Stone pieces dropped, Ascension cancelled if they held all three. The character is removed from the world (not respawned while absent). An unspawned player has no death pipeline. The seat stays reserved for **60 s** from disconnect. The seat remains a live seat during that window for the live-seat count, match-end check, and spawn scoring.
- **Disconnect while already dead:** no second death pipeline runs. The character stays absent, the seat is reserved for 60 s, and the existing respawn timer continues.
- **Reconnect within 60 s** (to the same reserved seat): control of the same character returns with its remaining equipped runes and Overtime death count. No automatic respawn occurs: an unspawned player still awaits the first-spawn action; a dead player sees the revive overlay and may revive only after the cooldown elapses and they submit the revive request (§3.2/§3.4). Runic Walls, projectiles, and ground drops placed before disconnection continue normally.
- **Expiry of the 60 s window:** the player is **eliminated**: the seat is released, all remaining equipped runes return to the pool, runes/Stone they had already dropped stay where they are, and the seat stops counting as live. Evaluated in the consequence phase before the win check (§1). Elimination never resurrects a character and never refunds dropped runes.
- A client that leaves during `waiting`/`countdown` or after `ended` simply frees its seat/spectator slot; no death pipeline runs outside a live match.
- **Reconnection identity [DEFAULT D15]:** seat reservation is keyed by the transport's reconnect credential (Colyseus reconnection token / session identity); the transport admits a matching reconnecting client to its reserved seat without consuming a new seat. Headless tests use the seat/player ID directly.

### 8.3 Match-end evaluation

- Evaluated once per tick in the consequences phase, after deaths, eliminations, drops, pickups, and disconnect-expiry handling.
- `liveSeats` = players who started the match, are not eliminated/released, and are not spectators. A player inside a live 60 s reconnect window counts. Spectators never count.
- If Ascension completes this tick → winner = holder, reason `ascension`.
- Else if `liveSeats == 1` → that player wins, reason `last-connected`; if `liveSeats == 0` → no winner, reason `no-players`. This check applies in both `playing` and `overtime`.
- All other cases continue the match.

### 8.4 Spectators

- Spectators hold no seat, receive no player entity, cannot cast, move, pick up, swap, or affect spawn scoring or win/respawn logic, and their input messages are ignored. Spectating never counts toward the 8–10 player limits.
- Admission: public/matchmaking spectators may join in `waiting`, `countdown`, and `ended`; during `playing`/`overtime` only invitation-only spectators (valid spectator invite) may join. Spectators present at match start remain spectators for the whole match and after rematch.
- **[DEFAULT D16] Spectator view:** a dedicated `SpectatorView` separate from the players' AOI `StateView`: full global state (clock, phase, Ascension, Stone positions/holders, warnings, results) plus all world entities (players, mobs, projectiles, drops, walls, hazards) with no AOI filtering, and a free-panning camera on the fixed design viewport. It never uses player inputs and is not used for hit decisions.
- Matchmaking spectators who join in `ended` see the held result and may follow the rematch into the new lobby as spectators.

### 8.5 Transport capacity note

Seats are capped at 10; spectators do not consume seats. The Colyseus room must therefore admit unseated spectator clients beyond the 10-seat matchmaking cap (the M0 scaffold's `ArenaRoom.maxClients = MAX_PLAYERS` is a placeholder to revisit in M4).

---

## 9. Input and network contract (binding summary)

- Client sends fixed 30 Hz `InputFrame` frames from `shared/protocol.ts`: `{seq, heldMask, pressedMask, moveX, moveY, aimX, aimY, swapSlot}`. Held bits: LMB, DASH. Pressed bits: LMB, RMB, DASH. `swapSlot` is present only on the frame where a 1–4 key was pressed.
- Intent derivation: LMB intent = held LMB or pressed LMB; RMB intent = pressed RMB; dash intent = one attempt per tick when pressed DASH or on the rising edge of held DASH (a single press never produces two dash attempts); swap intent = non-null `swapSlot`. The LMB/DASH bits in `pressedMask` are treated as confirming edges of the same actions, not separate actions.
- Validation: frames failing `isValidInputFrame` are dropped; `moveX/moveY` are clamped to `[-1, 1]` and normalized if longer than 1; `aimX/aimY` are clamped to the map bounds and non-finite values rejected; `seq` must be monotonic per client (stale/duplicate `seq` dropped).
- Queueing: the server drains at most one queued frame per player per tick in FIFO order and echoes `lastProcessedSeq`. Queue capacity is 4 frames **[DEFAULT D17]**; on overflow, the incoming frame merges into the newest queued frame (`heldMask`, move, aim from incoming; `pressedMask` OR-ed; `swapSlot` from incoming if non-null else kept). When starved, the server synthesises a neutral frame (`heldMask 0`, `pressedMask 0`, move 0, aim = last aim, `swapSlot null`) that does **not** advance `lastProcessedSeq`.
- Time/interpolation: global state carries tick and simulation time; remote entities/projectiles interpolate from tick-stamped snapshots with a 100 ms buffer; newly visible AOI entities arrive with immediate full state and despawn on AOI exit; interpolation never drives hit decisions.
- Prediction: client predicts walking and dash only, using `shared/geometry.ts` and the latest known static + Runic Wall state; no damage, pickups, casts, or unknown wall events are predicted. Reconcile at the acknowledged tick by replaying unacknowledged inputs; snap if error exceeds the reconciliation threshold.
- Out-of-band client messages (server-validated): `loadout` (LMB/RMB spell IDs; accepted in `waiting`/`countdown` or while dead, defaults on missing/invalid), `revive` (first-spawn or post-cooldown revive request), and `username` (bounded printable string, synced for future display, no gameplay effect yet).
- Test-room only: `test-runes` carries a validated 4-slot array of unique rune IDs or null and applies immediately in the dedicated test room. Normal matches ignore it, and normal match loadout/lifecycle rules are unchanged.
- Camera/AOI: fixed design viewport 1600×900 fitted to the canvas; AOI radius = viewport half-diagonal + 160 units; Hawk Eye multiplies both the camera rectangle and the AOI radius by 1.25. No hit decision reads client state.

---

## 10. Interaction matrix

Legend: DH = DirectHit, EX = Explosion, HZ = Hazard, PC = ProjectileContact, DT = DamageTriggered. Rows cover every rune; outcomes are the expected test assertions. Baseline numbers are in `docs/TUNING.md`.

| Rune(s) | DirectHit / trigger | Explosion & Counter | Walls, hazards, projectile contact | Pool / death / Ghost & composition |
| :--- | :--- | :--- | :--- | :--- |
| **Boomerang Arc** | DH still extinguishes the projectile (only one DH per projectile). Outbound ends at `maxRange`; return homes on `spatialOrigin`. | Returning Cinder detonates as EX at `spatialOrigin`, or on first DH/wall during return; never at outbound max range, and leaves its lingering field at that detonation point. Both explosion and DH are absorbable. | During return any wall hit terminates it (no bounce even with Ricochet); Cinder detonates there and leaves its field there. Return-mode Magnetic Pull is disabled. PC rule unchanged. | Origin is the snapshot `spatialOrigin` (Mirror origin when combined). Ghost copies repeat the same outbound+return path from the same spawn point at ×0.5 damage. |
| **Ricochet** | DH unchanged; bounces never re-trigger on-hit hooks. | Bounce bonus (+20% each, additive) applies to projectile direct `damage` only, not to EX or rune damage. | Up to 2 bounces off static walls, boundary, Runic Walls; each bounce −1 and continues the tick's remaining movement. At 0 bounces the wall hit terminates (Cinder detonates, others vanish). No wall immunity for enemies. | Outbound only; no bounces during Boomerang return. Ghost copies inherit remaining bounces and final damage. |
| **Phase Stride** | No combat-event effect. | None. | Dash only: passes through thin walls (≤ 32 units) and Runic Walls; endpoint inside a thin wall is pushed to its far edge; thick walls/boundary clamp to near edge. Teleports/knockback unaffected. | Executed dash ends respawn protection as usual. No Ghost interaction. |
| **Vampiric Spark** | DT: actual damage to an enemy player or mob caused by the owner from DH, EX, or HZ heals the owner 10% of actual damage, with **no ICD** (one heal per damage event). Direct hits on enemy players use the cast snapshot; all other damage (EX, HZ, and any direct hit or direct damage to mobs) uses the owner's currently equipped Vampiric Spark. Zero actual damage (Counter, protection) → no heal. | Owner's EX (Cinder, Sticky Fuse, Volatile Overload, Counter blast) and HZ ticks feed it; the heal itself is not damage and cannot be absorbed. | Puddle and Cinder field ticks feed it via the DamageTriggered (explosion/hazard) path (one heal per damage event; same-owner overlap still one tick). Ghost copies carry `ownerId`: posthumous hits deal damage but healing is a no-op when the owner is dead. | No effect on drops/pool. Heal is clamped to Max HP and applied immediately as part of the damage event. |
| **Lucky Charm** | Only death-drop selection: if the credited player killer has it equipped, the victim drops its highest-tier equipped rune (ties seeded RNG). | Applies to kills by any source with a player killer (DH, EX, HZ). No player killer (mob, disconnect death without credit) → random selection. | No on-hit/wall/interaction effect. | Never applies to PvE drops; never changes the no-runes → Spark rule; does not prevent the 45 s dissolve after the drop lands. |
| **Long Dash**, **Efficient Dash**, **Second Wind**, **Hawk Eye** (stat-only group) | No DH/EX/HZ/PC hook. | None. | Long Dash: dash distance ×1.4, duration unchanged. Efficient Dash: dash stamina cost ×0.5, dash cooldown ×0.5. Second Wind: stamina regen delay ×0.5 and OOC delay ×0.5 (OOC regen still active in Overtime). Hawk Eye: camera rectangle and AOI radius ×1.25; gameplay unchanged. | Executed dash still ends respawn protection. Hawk Eye does not change any hit or drop rule. |
| **Vitality Stone**, **Magical Mushrooms**, **Magical Boots**, **Maniac Wizard** (stat-only group) | No DH/EX/HZ/PC hook. | None. | Vitality Stone: Max HP ×2.0. Magical Mushrooms: LMB `damage`/`expiryAoeDamage` ×1.2 (D4), Max HP ×1.2, LMB and RMB cooldowns ×0.8 (dash cooldown unchanged). Magical Boots: move speed ×1.3. Maniac Wizard: LMB, RMB, and dash cooldowns ×0.5; rune ICDs (Sticky Fuse) and Overload are unchanged (Vampiric Spark has no ICD). | Max HP changes preserve current HP% via recompute. Cooldowns already running keep their started duration when equipping/removing. Multipliers compound with Stones and other runes (e.g. Maniac × Mercury = 0.425 RMB cooldown). No Ghost interaction. |
| **Sniper's Lens** | DH unchanged. | EX radius/damage unchanged. | Projectile speed ×1.4, maxRange ×1.4, hitbox radius ×0.75. Longer final maxRange is what Mirror World clamps against. Walls/PC unchanged. | Arcane Trail spacing is per distance travelled, so longer flight can leave proportionally more puddles. Ghost copies inherit final stats. |
| **Heavy Shot** | DH damage ×1.2, speed ×0.75, knockback ×1.5. | Explosion damage of the cast ×1.2 (D4); radius unchanged; absorbable as usual. | Sticky Fuse / Arcane Trail / Volatile Overload / Counter blast damage not scaled. Walls/PC unchanged. | Multipliers compound with other Band-2 modifiers. |
| **Tri-Fork** | +2 projectiles per LMB cast; each projectile's `damage` and `expiryAoeDamage` ×0.6. Fan spells use spread `max(spell spread, 0.35 rad)`; ring stays a ring (+2 shards). Each projectile rolls DH hooks separately (shared owner ICDs). | EX radius unchanged, damage ×0.6; each projectile can be absorbed independently. | PC/eater applies per projectile. Walls unchanged. | Ghost copies the full final set (3 or 8 projectiles) at ×0.5, never +2 again. Multiplies multiplicatively with Overcharge/Catalyst/Glass Archmage; Mirror formations are generated around the base direction. |
| **Ghost Shot** | Schedules final original projectile set at +0.5 s, same spawn/direction/speed/frame, `damage` and `expiryAoeDamage` ×0.5, `isGhost`. Copy's DH fires inherited hooks (Sticky Fuse attach, etc.) using owner ICDs. | Copy's Cinder EX is absorbable normally and spawns its own lingering field with halved tick damage (expiryAoeDamage x0.5 → 5/tick). Spawns even if owner dead; kill credit still owner; Vampiric heal no-op if owner dead. | Copy keeps Spell Eater flag (PC applies), boomerang, ricochet, pull, trail flags; Mirror copy uses captured Mirror origin/direction. Never re-triggers Ghost Shot or any on-cast effect. | Fixed rune damage (fuse sigil, puddle) is not halved. Does not consume Overcharge/Catalyst again. |
| **Volatile Overload** | Trigger: owner enters Overload (stamina spend below 0). Enqueued at cast/spend time; resolves as EX at TOI 0 after index rebuild. | EX at caster: radius 160, damage 25 to enemies in radius; owner immune. Absorbable by enemy Counter (fires its blast); never triggers Sticky Fuse. | Hostile non-owner projectile entities within radius (enemy LMB projectiles, Astral Hooks in flight, mob projectiles) are redirected radially outward at their current speed; no size/damage change. Puddles/sigils unaffected; walls unaffected. | Can feed owner's Vampiric Spark via its EX damage. No ICD needed (once per Overload entry). Ghost copies unaffected. |
| **Magnetic Pull** | Per tick steers velocity direction toward nearest eligible enemy player (alive, not protected, not owner; ties lowest entity ID) by at most 2.0 rad/s; speed magnitude unchanged. | EX/Counter unchanged; steering never moves projectiles through walls (collision as normal). | Disabled while Boomerang projectile is in return mode. Steering continues for eater projectiles (can be lured into PC contact). Hazards/walls unaffected. | Ghost copies inherit steering and target independently. Protected players are never targets. |
| **Sticky Fuse** | DH only, on enemy players or mobs, ICD 3.0 s per owner: attach sigil; detonates after 1.2 s at the target's current position. | Sigil detonation is EX: radius 100, damage 25 (fixed rune damage, not scaled by cast multipliers/Ghost). Absorbable by Counter (negates for target, fires blast). EX never attaches Fuse. | HZ ticks (Arcane Trail) never apply Sticky Fuse; no attach on wall hits, PC, or explosion damage. No on-hit effect on a hit absorbed by Counter or on a protected target. | Target dies before detonation → sigil expires harmlessly. Owner dies → sigil still detonates, credit to owner. Ghost copy's DH can attach (shared owner ICD). At most one active sigil per (owner, target) because ICD > delay. |
| **Arcane Trail** | DH: the projectile that drops puddles still applies DH normally. | Puddle ticks are HZ: never absorbed by Counter (Counter window stays open), never trigger Sticky Fuse or any on-hit hook; they ignore walls (no LOS test). | Drops a puddle every 90 units travelled (radius 45, duration 2.0 s, tick 0.5 s, 6 damage, max 4 ticks). Puddles don't block movement or projectiles. Same-owner overlapping hazards (puddles and Cinder fields) share the hazard tick pass and apply at most one tick per target per tick; different owners stack. | Puddle damage gives owner kill credit and can feed Vampiric Spark. Ghost copies drop puddles at fixed rune damage. Counter's post-absorb invulnerability negates puddle damage while it lasts. |
| **Catalyst Surge** | No DH hook. Trigger: any successfully executed RMB plan (placement, Counter, Hook, Recall placement or reactivation) restores 50% Max Stamina and primes the next executed LMB cast: `damage`/`expiryAoeDamage` ×1.3, hitbox radius ×1.2. | Does not affect EX radii; primed cast's EX damage scaled per D4; absorbs/negations unchanged. | A failed/rejected RMB (RmbFailure) gives no stamina, no empower, no cooldown. The next executed LMB consumes the empower even if it hits nothing. | Stacks multiplicatively with Overcharge (Band 2). Ghost copy repeats the primed snapshot's result; copying does not consume or re-trigger the empower. |
| **Overcharge** | Idle ≥ 1.5 s since last executed LMB (idle timer resets at match start and on respawn) primes the next executed LMB: `damage`/`expiryAoeDamage` ×1.5, hitbox radius ×1.5. | Primed EX damage scaled per D4; radius unchanged. | RMB casts, swaps, and movement neither reset nor trigger the timer; a failed LMB attempt does not consume the charge; the next executed LMB consumes it. | Stacks multiplicatively with Catalyst Surge. Ghost copies inherit the empowered snapshot and do not consume/retrigger. |
| **Glass Archmage** | Stat: Max HP ×0.5 on equip/respawn (HP% preserved via recompute; restoring removes the penalty at the same HP%). LMB `damage`/`expiryAoeDamage` ×2, hitbox radius ×2. | EX radius unchanged, EX damage ×2; rune damage (fuse/puddle/shockwave) not scaled; absorbable as usual. | Walls/PC unchanged. | Multipliers compound with other Band-2 modifiers. Being dropped on death triggers recompute on the victim. |
| **Mirror World** | Band 3: spawn at cursor clamped to final `maxRange` from caster → nearest open floor (300-unit search; else caster centre). Spatial origin = spawn point. Base direction: toward caster (through caster, owner immune), or normal aim if cursor < 4 units away. Formations around base direction from that origin. | EX/Counter unchanged; Cinder detonates at impact/wall/max range as usual. | Spawn never overlaps solid geometry (static, boundary, active Runic Walls). Walls/PC/wall expiry behave normally along the reverse flight. | Boomerang returns to the Mirror origin; Ghost copies spawn at the captured Mirror origin with the same direction at ×0.5. The final maxRange (after Sniper's Lens etc.) is the clamp. |
| **Spell Eater** | No DH hook of its own. Owner's LMB projectiles carry `spellEater`. | Eaten projectiles never explode or fire hooks; explosions never eat and are unaffected. | PC only, vs hostile player-owned projectile entities (LMB projectiles and Astral Hook in flight): only eater flagged → other destroyed silently and eater continues unchanged (no growth, no damage/size change); both flagged → both destroyed silently. No wall immunity: Runic Walls/boundary/static walls still bounce/expire the eater. Puddles, hazards, mob projectiles, and mobs unaffected. | Two opposing eater projectiles (including Ghost copies inheriting the flag) cancel. Same-owner projectiles never contact. A Cinder Bomb eaten silently does not detonate. |

---

## 11. Register of proposed defaults

These are M0 decisions where the plan left tuning/implementation open. They are concrete and binding until changed.

| ID | Default | Section |
| :--- | :--- | :--- |
| D1 | Lobby loadout selection (one LMB + one RMB); defaults `arcane-bolt` + `runic-wall` | §2.1 |
| D2 | Explosion/hazard area test = circle overlap; explosions ignore walls | §2.3 |
| D3 | Kill credit = first damage event in deterministic order taking HP to ≤ 0 | §2.3 |
| D4 | Cast `damageMultiplier` scales projectile `damage` and `expiryAoeDamage` only; rune damage fixed | §2.4 |
| D5 | HP/stamina round to 1e-6; unchanged max keeps values untouched | §2.5 |
| D6 | Recompute order; running cooldowns keep their start-time duration | §2.5 |
| D7 | Overload on spend below 0; exact-zero spend allowed without Overload; lockout until stamina = max | §2.5 |
| D8 | Spawn anchors and spawn-scoring formula | §3.3 |
| D9 | `maxRange` measured as path length traveled | §4.1 |
| D10 | Ricochet bounces do not apply during Boomerang return | §4.3 |
| D11 | Runic Wall geometry, placement range, rejection list | §4.7 |
| D12 | Recall anchor duration, cooldown handling, relocation radius | §4.7 |
| D13 | Astral Hook numbers, pull/grapple behaviour, protection/protected-target handling | §4.8 |
| D14 | Stone scatter geometry and fallback | §6 |
| D15 | Reconnect credential keying | §8.2 |
| D16 | Spectator view = full global state, panning camera, no AOI | §8.4 |
| D17 | Input queue capacity 4 and overflow/neutral-frame handling | §9 |
| D18 | Collision-event priority order at equal time-of-impact | §4.1 |

Any item not listed here is fixed by `plan.md` §2, the owner rulings, or `docs/TUNING.md`.
