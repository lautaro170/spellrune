# ARCHITECTURE.md — Engineering Standards & System Design

Authoritative technical standard for **Philosopher's Stone Arena**. All code, pull requests, and new content (spells, runes, mobs, map features) follow the structure, patterns, and constraints defined here.

---

## 1. Tech Stack & Monorepo Structure

- **Language:** TypeScript (`strict: true`, `noUncheckedIndexedAccess: true`).
- **Server:** Node.js + Colyseus (authoritative simulation & WebSocket transport).
- **Client:** Vite + PixiJS (WebGL 2D rendering) + HTML/CSS HUD overlay.
- **Testing:** Vitest (headless simulation and combo tests).

### Monorepo Layout

    packages/
    ├── shared/                     # Pure TS — ZERO Colyseus or PixiJS imports
    │   ├── constants.ts            # Tick rates, world units, base stats, timers
    │   ├── types.ts                # Core domain types, IDs, bitmask enums
    │   ├── geometry.ts             # Vector math, fan()/ring(), swept collision primitives
    │   ├── mapData.ts              # Static map colliders, Sanctums, spawn/camp anchors
    │   ├── spells.ts               # Immutable LMB configs & RMB metadata
    │   ├── runes.ts                # Immutable rune catalog (id, tier, vfx bit)
    │   └── protocol.ts             # Client input & server event wire contracts
    ├── server/
    │   ├── sim/                    # Pure deterministic World — ZERO Colyseus imports
    │   │   ├── World.ts            # Fixed-timestep loop, entity registries, deferred jobs
    │   │   ├── entities/           # Plain TS classes/structs (*Sim suffix)
    │   │   ├── SpatialHash.ts      # Uniform 2D collision grid
    │   │   └── stats.ts            # Pure recomputeStats() pipeline
    │   ├── combat/                 # LMB cast pipeline, projectile stepper, RMB registry
    │   ├── runes/                  # Rune registry + modular rune hook definitions
    │   ├── pve/                    # Mob state machines, leashing, camp spawners
    │   ├── match/                  # Unique rune pool, Stone state, Sudden Death, Ascension
    │   └── room/                   # Colyseus boundary ONLY (ArenaRoom, *Schema, StateView AOI)
    └── client/
        ├── net/                    # Colyseus connection, input buffer, prediction, interpolation
        ├── render/                 # PixiJS layers, entity renderers, object pools, VFX
        ├── camera/                 # Smooth follow & dynamic zoom controller
        └── ui/                     # HTML/CSS HUD (bars, rune slots, minimap, Stone arrows)

### Dependency Boundaries (Strict)

1. `shared` imports nothing from `server` or `client`, and zero third-party runtime engines.
2. `server/sim`, `server/combat`, `server/runes`, `server/pve`, and `server/match` import only from `shared` and internal simulation modules—**never** from `colyseus` or `server/room`.
3. `server/room` is a thin transport adapter that feeds inputs into `World` and projects `World` state onto Colyseus schemas.
4. `client` imports `shared` for geometry, map colliders, static catalogs, and wire types—**never** from `server`.

---

## 2. Standardization & Coding Conventions

### Units & Coordinates

- **Time:** Seconds (`number`, float) across all simulation logic, cooldowns, and configs. Milliseconds are converted at the network/framework boundary only.
- **Angles:** Radians (`number`).
- **Space:** World units (origin top-left or centered consistently across `mapData.ts` and PixiJS world container).

### Determinism Rules

- Direct calls to `Date.now()`, `performance.now()`, or `Math.random()` are **forbidden** inside `server/sim`, `combat`, `runes`, `pve`, and `match`.
- All time checks read `world.now` (accumulated fixed `dt`). All randomness uses an injected seeded `world.rng`.

### Naming & Separation Conventions

- **Simulation entities:** Suffixed with `Sim` (`PlayerSim`, `ProjectileSim`, `MobSim`). Plain TypeScript objects holding full internal state (ICDs, hooks, leash anchors).
- **Network schemas:** Suffixed with `Schema` (`PlayerSchema`, `ProjectileSchema`). Minimal render-only fields synced over WebSockets.
- **Static configs:** Immutable `as const` / `readonly` data tables in `shared/` keyed by string literal union IDs (`SpellId`, `RuneId`, `MobId`).
- **No magic branches:** Spell-specific `if (spellId === ...)` checks inside runes—or rune-specific checks inside spells—are forbidden. Extend data configs, flags, or hook interfaces instead.
- **No `any`:** Use discriminated unions and explicit interfaces for inputs, events, and entity targets.

---

## 3. Core Architectural Patterns

### 1. Simulation-to-Schema Projection

Game rules never execute inside Colyseus `Schema` classes. `ArenaRoom` steps `World.step(dt)` and runs a one-way projection pass (`syncState()`) copying only changed render properties into `ArenaState`.

### 2. Data-Driven Blueprint & Cast Snapshot (Primary Spells)

Primary (LMB) spells are pure data entries in `shared/spells.ts`. Casting constructs a mutable `CastBlueprint`, passes it through equipped runes, generates spawn vectors via `shared/geometry.ts` (`fan` or `ring`), and **snapshots** all final stats, flags, and active projectile-hook IDs onto each `ProjectileSim`. Live player state is never read during projectile flight or impact.

### 3. Strategy Registry (Utility Spells)

Utility (RMB) spells register bespoke handlers against a single interface:

    export interface RmbHandler {
      readonly id: RmbSpellId;
      readonly cooldown: number;
      canCast(world: World, player: PlayerSim): boolean;
      execute(world: World, player: PlayerSim, targetX: number, targetY: number): void;
    }

### 4. Ordered Lifecycle Hook Pipeline (Runes)

Every rune is registered once in `server/runes/registry.ts` implementing only the hooks it needs (`modifyStats`, `onBuildCast`, `onAfterCast`, `onProjectileTick`, `onProjectileWallBounce`, `onProjectileHit`, `onRmbCast`, `onOverload`, `onKillPlayer`).

`onBuildCast` executes in **3 deterministic priority bands**:

1. **Band 1 — Shape & Behavior Flags:** Additive projectile counts, speed/range/hitbox tweaks, bounce/boomerang/homing/eater flags.
2. **Band 2 — Multipliers:** Size and damage multipliers (buffs, Stones, Tier 3 scalers).
3. **Band 3 — Spatial Overrides:** Spawn/direction inversion and wall-clamping (`Mirror World`).

### 5. Derived Stat Recomputation

Base player stats are never mutated incrementally. On any rune or Stone inventory change, `recomputeStats(player)` resets derived fields to `BASE_STATS`, applies Stone bonuses, executes all equipped runes' `modifyStats`, and rescales `currentHp` to preserve `currentHp / maxHp`.

### 6. Centralized ICD Registry

Trigger runes use per-player Internal Cooldowns stored in `player.icds: Map<RuneId, number>` and gated through a single helper:

    tryConsumeIcd(player: PlayerSim, runeId: RuneId, durationSec: number, now: number): boolean

Hidden proc coefficients are not used.

### 7. Uniform Spatial Hash + Swept Collisions

`SpatialHash` (`cellSize = 160`) is cleared and rebuilt once per tick from active entities and walls. Fast projectile movement uses swept segment-vs-circle and segment-vs-AABB queries from `shared/geometry.ts` to prevent wall or entity tunneling.

### 8. Compact Bitmask Visual Encoding

Projectiles sync a numeric `vfxMask` bitfield (`VfxFlag` in `shared/types.ts`) instead of rune ID arrays. The client derives trails, scaling, tint, and shader cues purely from `spellId`, `radius`, and `vfxMask`.

---

## 4. Fixed-Timestep Simulation Contract

`World.step(dt)` runs at a fixed **`30 Hz`** (`dt = 1 / 30`) and executes phases in strict order every tick:

1. **Timers & Deferred Jobs:** Advance `world.now`, match phase timers, Ascension countdown, scheduled delayed casts (`Ghost Shot`), delayed detonations (`Sticky Fuse`), idle charge timers (`Overcharge`), and ground-drop locks/despawns.
2. **Inputs & Player Movement:** Drain buffered player inputs, update stamina/Overload/OOC regen, resolve Dash (`Phase Stride` nudge/clamp), execute LMB/RMB casts and rune swaps, and resolve player-vs-wall collisions.
3. **Spatial Hash Rebuild:** Index all active players, mobs, projectiles, and `Runic Walls`.
4. **Projectiles & Swept Collisions:**
   - Step `onProjectileTick` hooks (homing, boomerang turnaround, trail spawns).
   - Advance positions with swept checks.
   - Resolve **projectile-vs-projectile** (`Spell Eater`) first; eaten projectiles terminate via `destroySilent()` (no expiry AoE).
   - Resolve **wall collisions** (reflect if `bouncesLeft > 0`, else expire and run expiry AoE).
   - Resolve **entity hits** (check `Counter` first for direct hits/explosions; apply damage, `onProjectileHit`, expiry AoE, and extinguish).
5. **Hazards & PvE:** Tick ground puddles (`triggersCounter = false`), update mob AI state machines, enforce leash resets, and process camp-clear drops.
6. **Deaths, Drops & Win Evaluation:** Process deaths (Kill Siphon, rune drop selection, Stone scatter), auto-pickups, and Ascension / Sudden Death win checks.
7. **Schema Projection:** Diff simulation state into `ArenaState` and update per-client `StateView`.

---

## 5. Networking & Synchronization Practices

- **Rates:** `30 Hz` simulation tick; `20 Hz` (`50 ms`) Colyseus state patch rate.
- **Input Protocol:** Clients send raw inputs only (`seq`, `moveX`, `moveY`, `aimX`, `aimY`, `lmb`, `rmb`, `dash`, `swapSlot`). Server validates all cooldowns, stamina, and line-of-action constraints.
- **Two-Tier State Sync:**
  - **Global State (Always Synced):** Match clock, phase, Ascension state, `stones[3]` coordinates/holders, and timed global map pings.
  - **AOI-Filtered State (`StateView`):** Players, projectiles, mobs, ground drops, `Runic Walls`, and hazards filtered per client using `player.visionRadius + buffer` (dynamically expanded by `Hawk Eye`).
- **Client Netcode:**
  - **Local Player:** Client-side movement prediction using `shared/geometry.ts` + `shared/mapData.ts`, storing unacknowledged inputs by `seq` and reconciling on server ack.
  - **Remote Entities & Projectiles:** Rendered from a `100 ms` snapshot interpolation buffer.
  - **Cast Responsiveness:** Immediate local muzzle/cast VFX on click; authoritative server projectile owns trajectory and hit confirmation.

---

## 6. Client Rendering & Performance Standards

- **Separation of Concerns:** PixiJS renders the world canvas exclusively. Menus, bars, 4-slot rune bar, minimap, edge arrows, and match banners live in a lightweight HTML/CSS overlay subscribed to throttled UI state updates.
- **Explicit PixiJS Layer Order (Bottom → Top):**
  1. Static Floor & Walls
  2. Ground Hazards & Anchors (`Arcane Trail`, `Recall Sigil`, `Sticky Fuse`)
  3. Ground Drops & Stones
  4. Mobs & Players
  5. `Runic Walls`
  6. Projectiles
  7. Particles & Hit Flashes
  8. World-Space Bars & Telegraphs
- **Object Pooling:** Projectiles, particles, and hit-flash graphics are acquired from and returned to pre-allocated pools. Avoid allocating Pixi display objects or temporary vectors inside the `requestAnimationFrame` render loop.

---

## 7. Testing & Verification Practices

- **Headless Simulation Tests (Mandatory for Combat/Runes):** Every spell, rune, and edge-case rule is tested directly against `new World({ rng, mapData })` in Vitest by feeding synthetic inputs and stepping `world.step(1 / 30)` deterministically.
- **Required Test Categories:**
  - **Geometry:** `fan`/`ring` symmetry for odd/even counts, swept collision anti-tunneling, wall clamping.
  - **Stat Integrity:** Equipping/swapping/dropping Max HP and stat runes preserves `hp / maxHp` with zero drift.
  - **Interaction Matrix:** Regression tests for high-risk combos (`Mirror World` + `Boomerang`, `Spell Eater` vs. `Cinder Bomb`, `Counter` vs. `Astral Hook` and `Arcane Trail`, `Ghost Shot` non-recursion, `Recall Sigil` vs. `Runic Wall`).
  - **Match Lifecycle:** Unique rune pool exhaustion (`Vitality Spark` fallback), Stone scatter on death, Ascension timer cancellation, Sudden Death rules.