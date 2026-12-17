# ADR-002 — Fixed 30 Hz tick pipeline, chronological collision queue, and cast snapshots

- **Status:** Accepted (M0 gate)
- **Date:** 2026-12-16
- **Owners:** Architecture / simulation
- **Related:** `plan.md` §1, §2.2, §2.3, §2.4, §2.9; `docs/RULES.md` §2, §4, §10; supersedes `Architecture.md` §4 (phase list) and the "live player state is never read" wording of `Architecture.md` §3.2 where `plan.md` §2.3 defines explicit owner reads.

## Context

The original phase list in `Architecture.md` §4 resolved projectile-vs-projectile (Spell Eater) first, then walls, then entities. That makes the outcome depend on phase order rather than on which collision happened first in time: an eater projectile that reaches a wall one tick before it would touch an enemy Cinder Bomb could still be phase-resolved inconsistently, and competing wall/direct-hit/Spell-Eater events at the same tick were ambiguous. `plan.md` §2.2 replaces the list with a seven-step tick that resolves all continuous collisions through one chronological queue, rebuilds spatial state at deterministic points, and keeps transport out of `World.step`.

Separately, cast-time snapshotting needed a precise owner boundary: `plan.md` §2.3 allows a small, explicit list of owner-dependent runtime reads while keeping flight/impact statistics immutable.

## Decision

### 1. Tick order (`World.step(dt)` at fixed `dt = 1/30 s`)

1. **Clock and schedule.** Advance `world.now`; advance cooldowns, ICDs, timers, match clock, and phase deadlines; enqueue scheduled actions (Ghost Shot spawns, Sticky Fuse detonations, camp/boss respawns, Overtime respawn ticks, drop dissolves, disconnect-expiry deadlines). Scheduled damage is only **enqueued** here, never resolved. A scheduled projectile spawn becomes an active projectile at the start of the next tick.
2. **Control and movement.** Drain at most one buffered input frame per player (FIFO; see RULES §9); update stamina/Overload/OOC; execute LMB/RMB/swap intents; integrate walking, dash, knockback, and hook pulls with swept collision against the collider set; insert/remove Runic Walls. Casts build the `CastSnapshot` and spawn projectiles at the cast origin (TOI-0 events). Enemy-damage/area queries that belong to on-cast effects (e.g., Overload shockwave, placement validation, area queries) are queued for step 4 and resolved after the index rebuild.
3. **Index.** Rebuild the uniform `SpatialHash` from final entity positions and active walls. Every on-cast spatial effect resolves in step 4 as a time-of-impact-zero event against this fresh index.
4. **Collision events.** Collect candidates for all projectiles and queued instant effects (due explosions, on-cast effects, Counter blasts), sort by `(timeOfImpact, priority, stable event ID, stable entity IDs)`, and process chronologically. Projectile/projectile (Spell Eater), projectile/wall, projectile/entity, and explosion events compete in **one queue**: "first hit" is the earliest event. New projectiles created by collision events become active at the start of the next tick. DirectHit → hooks → extinguish; spell-eater contact → silent destroy; Counter absorption negates the event for the caster and enqueues its blast.
5. **Hazards and mobs.** Tick puddles and sigils (Hazard events only); run mob AI, movement, leashing, and projectile launches; refresh the index after any movement that later queries observe. Mob projectiles become active next tick. Hazard ticks that reduce HP are resolved in step 6.
6. **Consequences.** In one documented order: resolve deaths in deterministic player-ID order, kill credit, rune/Spark drops, Stone drops and scatter, pickups, respawn scheduling and due respawns, camp-clear state, Overtime timers, disconnect-expiry eliminations, then win checks (Ascension completion and live-seat ≤ 1). Deaths, drops, and eliminations resolve before win checks; Stone scatter cancels Ascension before the check.
7. **Transport.** After `World.step`, `ArenaRoom` runs the projection pass and per-client `StateView` updates. `World.step` never touches Colyseus schemas, sockets, or wall-clock time.

### 2. Event priority at equal time-of-impact (RULES D18)

| Priority | Event kind |
| :---: | :--- |
| 0 | Scheduled instant effects and explosions (due Sticky Fuse, Volatile Overload shockwave, Counter blast, detonation events) |
| 1 | Projectile-wall contact |
| 2 | Projectile-projectile contact (Spell Eater) |
| 3 | Projectile-entity contact (DirectHit) |

Remaining ties are broken by ascending stable event ID, then entity/drop IDs. All collections whose iteration order can affect results use stable IDs and sorted iteration.

### 3. Cast snapshots and the owner boundary

- Each projectile holds an immutable `CastSnapshot`: final `damage`, `expiryAoeDamage`, radius, speed, `maxRange`, flags (`spellEater`, `isGhost`, boomerang, ricochet, …), active hook IDs, `ownerId`, cast origin, **spatial origin**, base direction, formation data, and Mirror World's captured spawn data. Mutable flight state is stored separately.
- Flight and impact read the snapshot for damage/size/speed/flags. Live owner state is read **only** by `ownerId` for: ICD checks via the central registry, kill credit, Lucky Charm death-drop selection, and Vampiric Spark healing (no-op when the owner is dead). Posthumous projectiles keep `ownerId` for credit.
- Ghost copies store a copy of the final original snapshot plus delayed-spawn data; they never re-run on-cast modifiers or Ghost Shot itself and still spawn if the owner dies.
- Cast modifiers are ordered operations (`add`, `mul`, `setFlag`) applied in bands 1→3, then fixed rune priority (order in `RUNE_IDS`) and ID. Cast `damageMultiplier` scales `damage` and `expiryAoeDamage`; `sizeMultiplier` scales projectile radius only (RULES D4).

### 4. Determinism

- `world.now` is the only simulation clock; all time checks read it. `world.rng` is the only randomness source. Direct `Date.now()`, `performance.now()`, and `Math.random()` calls are forbidden in simulation modules.
- Stable entity/drop/event IDs plus sorted iteration are required wherever order can affect results; seeded RNG alone is not sufficient.
- The same seed and input trace must produce identical `World` hashes at every tick.

## Alternatives considered

- **Keep `Architecture.md` §4's fixed sub-phase order** (projectile-vs-projectile, then walls, then entities). Rejected: "first hit" would be the earliest phase, not the earliest time; Spell Eater vs wall vs direct hit on the same tick would be ambiguous.
- **Resolve scheduled damage during the clock phase.** Rejected: it would bypass the chronological queue and make Counter absorption / death ordering depend on phase rather than TOI.
- **Reuse the previous tick's spatial index.** Rejected: movement and wall insertion would be invisible to collisions.
- **Read live owner stats during flight/impact.** Rejected in favour of immutable snapshots with the explicit four-item owner runtime read list.
- **Let transport code drive rule timing.** Rejected: `World.step` stays pure; patch rate (20 Hz) is independent of tick rate (30 Hz).

## Consequences

- **Positive:** earliest-in-time collisions always win regardless of iteration order; the same event model drives Sticky Fuse, Arcane Trail, Counter, Spell Eater, and Vampiric Spark; deterministic replay and headless tests are practical; scheduled effects and on-cast shockwaves are testable as events.
- **Negative / costs:** the collision queue needs a stable priority/ID tie-break and careful handling of bounces continuing within a tick's remaining movement budget; new projectiles from events have a one-tick activation delay; hazard ticks in step 5 and death resolution in step 6 need a documented intra-phase order.
- **Follow-ups / exit checks:** M2 determinism and hash tests; M3 "earliest TOI wins regardless of iteration order" and no-tunneling tests at maximum projectile speed; M7 interaction-matrix coverage; M9 lifecycle edges (deaths before win checks, disconnect expiry ordering).
