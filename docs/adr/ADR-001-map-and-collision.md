# ADR-001 — Triangular map and convex collision geometry

- **Status:** Accepted (M0 gate)
- **Date:** 2026-12-16
- **Owners:** Architecture / gameplay
- **Related:** `plan.md` §2.1, §2.2; `docs/RULES.md` §4.7; `docs/TUNING.md` §2; supersedes `Architecture.md` §3.7 (AABB swept queries) and `Description.md` §5 (6×6 screens) where they conflict.

## Context

The arena must support 8–10 players fighting over three Sanctums arranged with 3-fold symmetry while keeping collision deterministic and identical on server and client.

Two older statements are stale:

- `Description.md` describes a "6×6 screens" map in 3-way triangular symmetry; `Architecture.md` §3.7 describes swept segment-vs-AABB queries and `plan.md` notes that AABBs are insufficient once the map is rotated 3-fold and Runic Walls can be placed at arbitrary angles.
- `plan.md` §2.1 replaces both: the playable region is an **equilateral triangle** with 3-fold (120°) rotational symmetry; a 5×5-screen square is only an area guide; dynamic entities are circles; walls and shells are convex polygons/OBBs.

The map scale also feeds movement pacing, spell ranges, AOI/camera sizing, and PvE placement, so M0 must fix a concrete baseline radius and derivation.

## Decision

1. **Arena shape and coordinates.** The playable region is an equilateral triangle centred on the world origin with circumradius `R`, 3-fold rotational symmetry, and vertices at -90°, 30°, and 150° in world space (recorded in `mapData.ts`). The triangle boundary consists of three boundary segments (solid for movement, projectiles, and Ricochet bounces).
2. **Scale baseline.** The triangle area is ≈ 25 base viewports of `1600 × 900 u` = `36,000,000 u²`, giving:
   - raw `R = √(4A / (3√3)) ≈ 5264.30 u`, rounded in M1 to 82 tiles: `R = 5248 u`
   - side `= √3·R ≈ 9089.80 u`, altitude `= 1.5R = 7872 u`, inradius `= R/2 = 2624 u`
   - These values are recorded in `docs/TUNING.md`; M1–M8 may adjust `R` and pacing in data after a paced test, without changing this architecture. `tileSize = 64 u` and `designViewport = 1600 × 900 u` remain the scale units.
3. **Landmarks.** Three Sanctums sit at `0.65R` toward the three vertex axes (-90°, 30°, 150°), each with open entrances, a Stone altar anchor, and a Warden. Respawn anchors and Mana Wisp camps occupy the perimeter band; the Archon arena is the centroid region. Final layout and cover are M8 content, authored with 3-fold symmetry and lint-enforced.
4. **Colliders.**
   - Players, mobs, and projectiles are circles (radius from TUNING).
   - Static walls, pillars/cover, Sanctum shells, the triangular boundary segments, and Runic Walls are convex polygons / OBBs.
   - AABBs (or grid cells) are used **only** as broadphase bounds (uniform `SpatialHash`, cell size 160 u). Collision tests and response never treat an AABB as the collider.
5. **Shared geometry kernel.** `packages/shared/src/geometry.ts` and the shared movement resolver own:
   - vector math, `fan()` and `ring()` formation generation (including 3-fold map lint helpers),
   - circle and convex/OBB representations, circle push-out, circle-vs-convex overlap/clearance,
   - swept segment-vs-circle and segment-vs-convex/OBB time-of-impact queries (first contact parameter `t` in `[0, 1]`),
   - dash sweeps, knockback/pull displacement resolution, wall reflection normals,
   - nearest-open-floor and placement-validity queries used by Mirror World, Recall, Stone scatter, spawn selection, and Runic Wall placement.
   - **Server simulation and client prediction call the same resolver.** Server geometry functions are pure and take no Colyseus, PixiJS, or wall-clock dependency.
6. **Universal anti-trap rule.** No player may end any movement, dash, knockback, teleport, or wall placement overlapping solid geometry. Runic Walls are inserted into the same collider set as static walls and therefore participate in every movement/dash/teleport/placement query. There is no bespoke Recall-vs-Runic-Wall rule; Recall only uses the nearest-open-point query.
7. **Placement helpers.** Runic Wall placement is validated against static solids, boundary, all players, and other Runic Walls (rejected as `RmbFailure`, no cooldown). Special movement runes (Phase Stride) are expressed against collider thickness (thin ≤ 32 u, or any Runic Wall), not against spell IDs.
8. **Map data milestones.** M1 ships `shared/mapData.ts`: equilateral skeleton with 3-fold symmetry lint, Sanctums at 0.65R, collider list, perimeter spawn/camp anchors, and valid-open-floor queries. M8 delivers the final authored layout (Sanctum entrances/altars, pillars/cover, validated scatter points) without changing the primitives or the kernel.

## Consequences

- **Positive:** one collision/resolution implementation for server and client prevents prediction/authority divergence; rotated walls and Runic Walls work without special cases; open-floor/placement queries are reusable by several features; symmetry is machine-checkable.
- **Negative / costs:** convex/OBB TOI and push-out code is more involved than AABB-only tests; map content must be authored and tested for 3-fold symmetry; `mapData.ts` and pacing tests carry the map scale guesses.
- **Follow-ups:** M1 geometry property tests and map lint; M3 anti-tunnel tests at maximum projectile speed; M5 Runic Wall/Recall/Phase Stride anti-trap tests; M8 final collider data; M11 load/soak validation of `R` and pacing. The 5×5-screen guide is never used as a boundary or collision limit.
