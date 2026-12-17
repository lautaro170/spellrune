# Philosopher's Stone Arena — Implementation Plan

Status: active implementation plan, revised after the owner rulings of 2026-12-16. The stack, module boundaries, and data-driven design in `Architecture.md` are accepted. Section 2 is the architecture contract that replaces the inconsistent parts. All blocking product decisions are resolved.

## 1. Baseline kept from the architecture

- TypeScript with `strict` and `noUncheckedIndexedAccess`; npm workspaces with `shared`, `server`, and `client` (npm is the package manager available in this environment).
- Pure deterministic simulation modules with no Colyseus or PixiJS imports; Colyseus is a transport/projection boundary.
- Node.js + Colyseus authoritative server; Vite + PixiJS client with HTML/CSS HUD; Vitest for headless tests.
- Fixed `30 Hz` simulation, `20 Hz` state patches, seeded `world.rng`, `world.now` as the only simulation clock, no wall-clock or global-RNG calls in simulation code.
- Data-driven primary spells, one cast snapshot per projectile, modular rune hooks, derived-stat recomputation, centralized ICDs, spatial broadphase, swept collision queries, pooled rendering, and StateView AOI.
- Schema classes hold no game rules; they only receive projected `World` state.

## 2. Architecture contract (proposals replacing the inconsistent sections)

### 2.1 Map, world units, and geometry

- The arena is an **equilateral-triangle playable region** centred on the world origin, with 3-fold (120°) rotational symmetry. The triangle circumradius is `R`; the three Sanctums sit at `0.65R` on the three radial axes (0°, 120°, 240°). The central arena is around the centroid; respawn zones and camps sit along the perimeter band.
- A 5×5-screen square is the **area/size guide only**, not the boundary. Starting scale guess: nominal base viewport `1600×900` world units, tile `64` units, triangle area approximately 25 base viewports; M0 derives the final `R`, side length, movement speeds, and pacing targets from that and validates them in a paced test.
- Players, mobs, and projectiles are circles. Static walls, the Sanctum shells, the triangular boundary segments, and Runic Walls are convex polygons/OBBs. AABBs are only broadphase bounds. Do not restrict collision to AABBs; rotated 3-fold geometry and rotated Runic Walls require convex/OBB queries.
- `shared/geometry.ts` and a shared movement resolver own fan/ring generation, swept segment-vs-circle and segment-vs-convex/OBB tests, circle push-out, dash sweeps, and nearest-open-floor queries. Server simulation and client prediction call the same resolver.

### 2.2 Tick order, continuous collisions, and fresh spatial index

Replace the phase list in Architecture §4 with:

1. **Clock and schedule:** advance `world.now`, advance cooldown/ICD/timer state, enqueue scheduled actions (Ghost Shot spawns, Sticky Fuse explosions, camp/boss respawns, overtime respawn ticks). Scheduled damage is enqueued, never resolved here.
2. **Control and movement:** drain at most one buffered input per player; update stamina/Overload/OOC; execute LMB/RMB intents; integrate walking, dash, and knockback with swept collision; insert/remove Runic Walls.
3. **Index:** rebuild the spatial hash from the final positions and walls. All on-cast spatial effects (Overload shockwave, placement validation, area queries) resolve after this rebuild, as time-of-impact-zero events.
4. **Collision events:** collect all collision candidates for projectiles and queued instant effects, sort by `(timeOfImpact, priority, stable event/entity IDs)`, and process chronologically. Projectile/projectile, wall, entity, and explosion events compete in one queue, so “first hit” is the earliest event, not the earliest phase. New projectiles spawn at the start of the next tick.
5. **Hazards and mobs:** tick puddles and sigils; run mob AI, movement, leashing, and projectile launches; refresh the index after any movement that later queries can observe. Mob projectiles become active next tick.
6. **Consequences:** resolve deaths in deterministic order, kill credit, drops, Stone drops/scatter, pickups, respawn scheduling, camp-clear state, overtime timers, and win checks. One documented order applies to all of them.
7. **Transport:** `ArenaRoom` runs projection and StateView updates after `World.step`. `World.step` never touches schemas.

Use stable entity/drop/event IDs and sorted iteration for any collection whose order can affect results; seeded RNG alone is not sufficient for determinism.

### 2.3 Snapshots and the owner boundary

- Each projectile stores an immutable `CastSnapshot`: final stats, flags, hook IDs, `ownerId`, cast origin, spatial origin, and formation data. Mutable flight state is separate.
- Snapshotting never reads live owner state for damage, size, speed, or flags. Owner-dependent runtime facts explicitly read the owner entity by `ownerId`: ICD checks, kill credit, Lucky Charm selection, and Vampiric Spark healing. Healing is a no-op when the owner is dead; posthumous projectiles still carry the owner ID for credit.
- Ghost copies store a copy of the final original snapshot and delayed spawn data. They do not re-run on-cast modifiers or Ghost Shot itself. If the owner dies before the delay, the copy still spawns.

### 2.4 Effect taxonomy and rune rulings

Use one event model so Sticky Fuse, Arcane Trail, Counter, Spell Eater, and Vampiric Spark have consistent interactions:

- **Direct hit:** a projectile first physically hits an enemy player/mob. It applies projectile damage, fires direct-hit hooks (Sticky Fuse, instant on-hit effects), then extinguishes.
- **Explosion:** area damage from Cinder Bomb, Sticky Fuse, Volatile Overload, or Counter blast. It is not a direct hit. Counter may absorb an explosion; explosions never trigger Sticky Fuse.
- **Hazard:** ground puddle/sigil tick from Arcane Trail or similar. It deals periodic damage only. It never triggers Counter, Sticky Fuse, or any on-hit hook. Counter is bypassed as specified.
- **Projectile contact:** projectile-vs-projectile interaction. Only the Spell Eater rule uses it.
- **Damage-triggered hook:** Vampiric Spark may respond to any actual damage to an enemy player caused by the owner (direct, explosion, or hazard), using one heal event per damage event and the same ICD rules as other trigger runes.

Specific rulings:
- **Boomerang + Cinder Bomb:** outbound travel ends at max range, the bomb returns to the cast origin, and detonates there (or on the first hit/wall along the return). It does not detonate at outbound max range.
- **Mirror World:** clamp the spawn point to `min(cursor distance, spell max range)` from the caster, then to the nearest open floor point if needed. The cast’s spatial origin becomes that spawn point; projectiles travel toward the caster and all “return/origin” effects use that origin. If cursor distance is below epsilon, use the normal cast direction from the caster. Formations are generated around the cast’s base direction from that origin.
- **Ghost Shot:** at cast time, schedule a delayed copy of the original projectile set at the same spawn point(s), with the same direction/speed/trajectory frame and 50% damage, `isGhost = true`. The copy materialises after the delay and does not retrigger Ghost Shot or any on-cast effect. The original fires immediately. Mirror World Ghost copies use the Mirror origin captured in the snapshot.
- **Spell Eater:** an owner’s LMB projectiles carry the `spellEater` flag and destroy other spells’ projectiles on contact. If only the eater projectile has the flag, the enemy projectile is destroyed silently (no expiry explosion) and the eater continues; if both colliding projectiles have the flag, both are destroyed silently. There is no growth and no wall immunity. This is only a projectile-vs-projectile rule: Runic Walls, explosions, hazards, and mob attacks are unaffected. It applies to all hostile projectile entities, including Astral Hook while in flight.
- **Counter:** absorbs the first direct hit or explosion affecting the caster during the absorb window; it negates that event for the caster, grants the defined brief invulnerability, and fires one blast. It does not absorb hazards. Astral Hook hitting a Counter window cancels the pull and triggers the blast without reversing the tether. The counter blast is an explosion and can itself be absorbed by another Counter.
- **Sticky Fuse + Arcane Trail:** both may be active on the same projectile independently. Sticky Fuse can attach only from direct projectile hits, subject to its ICD; the sigil follows its target and detonates after the delay (if the target dies first, the sigil expires harmlessly). Arcane Trail drops puddles at its interval along the flight path. Puddle ticks never apply Sticky Fuse. Overlapping hazards from the same owner do not stack on the same target in one tick. Puddle damage still gives the owner kill credit and can feed Vampiric Spark.
- **Recall Sigil + Runic Wall:** no bespoke interaction. Enforce one general safety rule: no player may end any movement, dash, knockback, teleport, or wall placement overlapping solid geometry. Runic Wall placement is rejected if it would overlap a player or another wall; a Recall whose anchor is obstructed lands at the nearest valid open point, or fails without consuming the reactivation cost if none exists. Remove the explicit Recall-vs-Runic-Wall regression case from the test matrix.

### 2.5 Unique runes, drops, and swapping

- `RunePool` owns all 22 runes with location `available`, `equipped(player, slot)`, or `ground(drop)`. Reserve `Vitality Spark` as a separate consumable entity, not a rune ID.
- **No pickup locks exist anywhere.** Every ground drop is free-for-all immediately. Remove the architecture’s “killer pickup lock” wording and the Archon’s “no killer pickup lock” special case.
- **Player death:** drop all carried Stone pieces. If the victim has at least one equipped rune, drop exactly one rune: with Lucky Charm, the killer’s selection is the victim’s highest-tier equipped rune (ties chosen by seeded RNG); without Lucky Charm, a seeded random equipped rune. If the victim has no equipped runes, drop one Vitality Spark instead. Remaining equipped runes stay with the player through respawn. On elimination, disconnect-window expiry, or match exit, all remaining equipped runes return to the pool.
- **PvE generated drops:** claim an available rune of the requested tier; if that tier is empty, generate a Vitality Spark for that drop instead. Archon’s Tier 3 and Tier 2 drops resolve independently. Lucky Charm does not apply to mob drops.
- **Ground lifecycle:** runes and Vitality Sparks dissolve after 45 seconds and return to their pool/removal; Stone pieces never dissolve.
- **Swap input:** `1`–`4` works only with all four slots full and a ground rune within a 96-unit radius of the player (educated tuning guess); choose the nearest, break ties by lowest stable drop ID. The chosen slot’s rune drops at the player’s feet. No locks. Empty slots are filled only by walking over a rune.
- **Vitality Spark:** instant pickup effect, restoring 35% Max HP and 100% Stamina; it is not equippable and uses the normal ground-dissolve timer.

### 2.6 Overtime, deaths, Stone, and match end

- **Sudden Death is removed.** At and after `10:00`, the match enters an open-ended **Overtime** phase: OOC regeneration, PvE schedules, and all normal rules continue. Stone pieces are not globally revealed.
- **Respawn timers:** before `10:00`, `3s + 5s × (matchTime / 600)` (3→8 s). In Overtime, each player starts at 8 s and adds 5 s for each of their own deaths during Overtime, capped at 60 s. M0/tuning may adjust the step, but the per-player escalation and 60 s cap are fixed.
- **Match end:** there is no time cap and no hard match timer. Overtime continues until Ascension is completed as originally specified or until the number of connected players falls to 1 or fewer. With one connected player remaining, that player wins; with zero, the match ends with no winner. Connected players exclude spectators and expired/released seats, evaluated after disconnect-expiry handling in the tick.
- **Stone:** every death drops every carried piece. If the victim held all three, Ascension cancels and all three scatter around the death point to validated open-floor positions. Partial carriers drop their pieces at the death point. All drops are free-for-all.
- **Ascension ordering:** deaths and Stone drops in a tick resolve before win checks. If the all-three holder dies in the same tick the countdown expires, the holder loses and does not win.
- **Disconnect:** immediately run the normal death pipeline for that player (drop one rune or Spark, drop all Stone pieces, cancel Ascension if applicable). Keep the seat reserved for 60 seconds. A reconnect within the window restores control of the same character (with remaining equipped runes) and it respawns under the normal respawn/protection rules. If the window expires, eliminate the player, return remaining equipped runes to the pool, and free the seat.
- **Respawn protection:** respawns use a validated perimeter point chosen to maximise distance from living enemies and avoid repeatedly reusing a contested point. The player gets 2.0 s of invulnerability; it ends immediately when they successfully cast LMB/RMB or dash. While protected, they take no damage or hostile displacement. Show a visible shield and remaining duration. M0 records the exact spawn-scoring formula.

### 2.7 PvE timers

- **Mana Wisp camp:** three wisps. Partially killed camps do not respawn members; if the survivors leash and reset, the camp remains partially cleared. When the last living wisp is defeated, the camp drops one Tier 1 rune (or Spark fallback) and starts a 45 s respawn timer. When it expires, all three wisps respawn at full HP.
- **Sanctum Warden:** first death unseals the Sanctum’s Stone piece permanently and drops a Tier 2 rune (or Spark). Its respawn timer is 150 s from death, regardless of whether the Stone piece has been picked up. Respawned Wardens drop one Tier 2 rune with the tuned chance to upgrade to Tier 3 (empty tier → Spark per generated drop).
- **Central Archon:** first spawn at `2:30` with the 15 s global warning. After each Archon death, the next spawn is scheduled at `death + 180 s` with the same warning; a live Archon never stacks another copy. It continues through Overtime until the match ends.
- PvE mobs despawn only at match end (not at Overtime). Mob damage and player kill credit follow the shared event/death pipeline.

### 2.8 Session lifecycle and networking contract

- **Room state machine:** `waiting` (lobby; 0–10 seats; spectators may join), `countdown` (starts when 8 players are seated; 10 s; late sitters allowed until start; cancels below 8), `playing` (no new players; seats fixed; spectators use a spectator view), `ended` (result held for 20 s, then rematch resets to `waiting`). A room auto-starts at 10 players or when it reaches 8 and the countdown expires. M0 fixes exact timers.
- **Spectators:** no seat, no inputs, never counted in win/respawn logic. They receive a documented spectator view (proposed: global state, or a selected-player follow view); spectator capability is separate from the AOI StateView used by players. Allow invitation-only spectators during `playing`; matchmaking spectators join only after the match ends.
- **Input frames:** fixed client rate (30 Hz): `{seq, heldMask, pressedMask, moveX, moveY, aimX, aimY, swapSlot}`. Held covers LMB auto-cast and dash; pressed edges cover RMB, slot swaps, and other discrete presses. The server consumes at most one queued frame per player per tick, acknowledges `lastProcessedSeq` in synced state, coalesces held state and ORs pressed edges only when the queue overflows, and synthesizes neutral/no-press frames when starved. All values are finite-checked and clamped; aim coordinates and cast placements are clamped to legal ranges.
- **Time and interpolation:** global state carries server tick and simulation time. Remote entities/projectiles interpolate from tick-stamped snapshots with a 100 ms buffer. Newly visible AOI entities spawn with an immediate full state; AOI exit despawns them. Interpolation never drives hit decisions.
- **Prediction:** predict walking and dash only, using the shared movement resolver and the latest known static and Runic Wall state. Predict no damage, pickups, casts, or unknown wall events; show immediate local cast VFX but let the server own projectile/hit confirmation. Reconcile by restoring server position at the acknowledged tick and replaying unacknowledged inputs; snap if the error exceeds a threshold.
- **Camera and AOI:** render a fixed design world rectangle (proposed 1600×900 units) fitted inside the canvas, so all players see the same world area regardless of resolution/aspect ratio. AOI radius = half-diagonal of that rectangle + buffer. Hawk Eye multiplies both the camera rectangle and AOI radius by the same factor. UI stays full-canvas HTML/CSS overlay.

### 2.9 Utility API and rune composition

- Replace the RMB interface with `resolveCast(world, player, target, now) -> RmbCastPlan | RmbFailure`, then `execute(world, player, plan)`. Spatial validation happens in `resolveCast`; cooldown and resource cost commit only after a valid plan executes.
- Rune modifications are ordered operations, not ad hoc arithmetic: each stat/cast modifier is an `add`, `mul`, or `setFlag` operation applied in fixed band order, then fixed rune priority/ID order. Encoded configs and tests define the result; never depend on map/insertion order.
- `vfxMask` is a documented unsigned 32-bit bit allocation with a compile/test-time count check; every client visual is derivable from `spellId`, `radius`, `vfxMask`, and normally synced entity fields.
- Every missing tuning value gets an explicit baseline “sensitive guess” in typed data tables and a note that it is tunable. No feature is complete with an undefined gameplay value.

## 3. Milestones

Each milestone ends with exit criteria met in CI. Combat/rules milestones require headless tests.

### M0 — Rules, tuning, and decisions (gate)

- Write `docs/RULES.md` (binding addendum, event taxonomy, full interaction matrix, session lifecycle, disconnect/spectator rules) and `docs/TUNING.md`/typed tuning tables with baseline values and pacing targets.
- Record ADRs for triangular map and scale, convex collision/TOI pipeline, owner snapshots, effect taxonomy, no-lock rune pool, overtime, respawn protection, and network contract.
- Obtain owner sign-off on any values marked sensitive; the match-end rule (Ascension or at most one connected player) and Archon schedule are already approved.

Exit: no reachable rule ambiguity without an owner; every interaction-matrix row has an expected outcome; map/pacing/protocol targets are measurable.

### M1 — Workspace and shared kernel

- npm workspaces, strict TS references, lint/format, Vitest, CI, dependency-boundary checks.
- Shared IDs/types, constants, typed tuning tables, immutable spell/rune/mob catalogs, protocol contracts.
- `shared/geometry.ts`: vectors, fan/ring symmetry, circle/convex/OBB colliders, swept TOI primitives, floor/placement helpers, shared movement resolver.
- `shared/mapData.ts`: equilateral-triangle map skeleton with 3-fold symmetry lint, Sanctums at 0.65R, colliders, perimeter spawn/camp anchors, valid open-floor queries.

Exit: geometry property tests pass; map lint validates symmetry, connectivity, and anchors; boundary check rejects forbidden imports.

### M2 — Deterministic simulation core

- `World` with fixed-step clock, seeded RNG, stable IDs, deferred jobs/action queue, spatial hash and versioning.
- Player entities, stats recompute with exact HP-percentage/rounding policy, movement/collision, stamina, Overload, OOC, dash, damage, death/respawn scheduling, respawn protection, and input buffering for headless traces.

Exit: same seed + inputs produce identical hashes; HP drift, dash anti-tunnel, Overload/OOC/respawn/protection boundary tests pass; no banned clock/RNG APIs.

### M3 — Combat core and continuous collision engine

- Cast blueprint/snapshot pipeline; four LMB spells with baseline tuning; fan/ring; event-driven TOI collision over projectiles, walls, and entities; silent destroy; explosions/hazards; knockback; kill credit/death ordering.

Exit: earliest TOI wins regardless of iteration order; no tunneling at maximum projectile speed; Cinder Bomb/Boomerang and silent-destroy behavior follows M0; a headless duel and randomized soak are clean and deterministic.

### M4 — Online vertical slice (de-risk early)

- Pinned Colyseus room: fixed-step accumulator, projection outside `World.step`, input queue/ack, server tick/time, StateView AOI.
- Minimal Vite + PixiJS client: 30 Hz input frames, fixed design viewport camera, one arena, one LMB spell, shared walk/dash prediction with reconciliation, 100 ms tick-stamped interpolation, pooled projectile rendering.
- Test harness for latency, jitter, reconnect/loss, duplicate/out-of-order and malformed input, AOI leakage.

Exit: two browser clients join, move, and hit each other under simulated 150 ms RTT; corrections converge within tolerance; hidden entities/projectiles never enter client state; pinned StateView behavior is verified.

### M5 — Utility spells and dynamic physics

- Revised RMB plan/execute API; Runic Wall (dynamic convex collider, placement/lifetime/interactions), Recall Sigil, Astral Hook, Counter.
- Counter absorb/invulnerability/blast, hook cancel on Counter, puddle exemption, Recall nearest-open-point safety, wall placement overlap rejection, Dash/anti-trap resolver; client prediction support for known walls.

Exit: utility matrix passes; no failed cast consumes cooldown; no player can end a tick overlapping a wall; explicit Recall-vs-Runic-Wall case is absent and the general anti-trap tests pass.

### M6 — Rune framework, pool, and Tier 1

- Rune registry with deterministic ordered modifiers, bands, hooks, ICDs, `vfxMask`, recompute; effect taxonomy runtime (`DirectHit`, `Explosion`, `Hazard`, `ProjectileContact`).
- Unique `RunePool`, no-lock drops, death-drop/Spark rules, 45 s dissolve, 96-unit swap, return on elimination/exit.
- All 11 Tier 1 runes, including Phase Stride, Hawk Eye stat/vision fields, and Vitality fallback rules.

Exit: each Tier 1 rune has direct and boundary tests; randomized death/pickup/swap/despawn traces conserve runes and never duplicate them; no-pickup-lock tests pass; HP/stat drift and ICD tests pass.

### M7 — Tier 2, Tier 3, and interaction matrix

- All 8 Tier 2 and 3 Tier 3 runes: Ghost Shot delayed copies, Overcharge/Catalyst, Sticky Fuse, Arcane Trail, Magnetic Pull, Volatile Overload, Glass Archmage, Mirror World, Spell Eater.
- Complete M0 matrix coverage: Boomerang/Cinder, Mirror World origin/Boomerang/Ghost, Spell Eater projectile contacts (LMB and hook; explosions, hazards, and walls unaffected), Sticky Fuse vs Arcane Trail/Counter, Ghost non-recursion, Overload triggers.

Exit: every matrix row passes or has a documented non-applicable ruling; no spell-specific checks in runes or rune-specific checks in spells outside approved config/hook infrastructure.

### M8 — Full map and PvE

- Final equilateral-triangle map: three Sanctums with entrances/altars, central arena, perimeter spawn/camp zones, pillars/cover, validated scatter points.
- Shared-engine mob projectiles/AI: Mana Wisp camps, partial-clear persistence, leash reset, Warden ring/dash-slam and respawn timers, Archon first spawn/death-based reschedule/warnings, generated drop fallbacks.

Exit: deterministic AI/leash/camp-clear tests pass; camp timer starts only after the last wisp dies; Warden respawns 150 s after death; Archon reschedules from death; no duplicate drops or rune loss in a full headless PvE run.

### M9 — Match lifecycle, Stone, and sessions

- Lobby/countdown/playing/ended FSM, 8–10 seat matchmaking, spectators, disconnect-as-death, 60 s reconnect reservation, elimination/pool return, rematch.
- Warden unsealing, all-Stone-drop rule, scatter/global tracking, Stone buffs through recomputeStats, Ascension/cancellation, overtime escalation with no time cap, match end at Ascension or at most one connected player, respawn protection and safe perimeter spawn selection.

Exit: lifecycle tests cover partial Stone carriers, holder death on expiry tick, disconnect while carrying Stone, reconnect before/after window, partial respawns, no-cap overtime, one/zero connected players, all-players-dead edges (no Sudden Death path exists), and rematch resets.

### M10 — Feature-complete client

- Full PixiJS world layers/order with pools; all spells/runes/mobs/hazards/drops/walls driven by configs, fields, and `vfxMask`; ground-drop timers; telegraphs; world-space bars.
- HUD: HP/stamina/Overload, cooldowns, four rune slots, swap prompt, Stone, Ascension, Overtime, minimap, Stone arrows, boss warnings, lobby/results/spectator/reconnect UI.
- Camera follow/zoom with Hawk Eye matched to AOI; fixed world viewport; throttled HTML/CSS UI.

Exit: Playwright flows cover lobby → match → result and spectator/reconnect; every spell/rune/mob has a visible state; no per-frame display allocation growth in soak; camera visibility never exceeds AOI.

### M11 — Hardening, balance, and release

- 10-client bot load/soak, tick/patch/memory budgets, adversarial input, reconnect chaos, AOI leak and determinism replay tests.
- Playtest-driven tuning updates only in data; browser support; deploy config, metrics/logging, runbook, release checklist.

Exit: all tests green; 10-player soak meets tick/bandwidth/memory budgets; no blocking defects; a full 8–10 player browser match is playable from lobby to result; docs and tuning match the build.

## 4. Sequencing and definition of done

- M0 gates feature work. M4 proves networking/AOI/prediction before feature growth. M5–M9 can run in parallel only across disjoint modules; M10 can start its render/HUD shell after M4.
- A feature is done only with: a data/tuning entry, headless tests, defined network projection where needed, client rendering/HUD wiring, and clean boundary checks.
- Overall done: a complete 8–10 player browser match using four LMB spells, four RMB spells, 22 unique runes, three mob types, three Stone pieces, Ascension, Overtime without Sudden Death, respawn protection/escalation, no-lock drops/recycling, disconnect/reconnect/spectator lifecycle, and a deterministic headless suite.
