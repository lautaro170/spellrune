# TUNING.md — Baseline Tuning Tables

Status: M0 baseline. **Every number in this file is tunable gameplay data**, owned by typed data tables (`packages/shared/src/constants.ts`, `spells.ts`, `runes.ts`, and the typed tables added in M1). Behaviour is in `docs/RULES.md`; this file only fixes magnitudes.

Source tags:

- **[CODE]** — already present in `packages/shared/src/*.ts` (the file's own header marks its values as M0/M1 calibration guesses).
- **[PLAN]** — fixed by `plan.md` §2 (measurable protocol/content target), not yet in a typed table.
- **[GUESS]** — missing baseline value supplied by M0 as an explicit sensitive guess; requires owner sign-off and may be changed without touching RULES.

Units: seconds (s), world units (u), radians (rad), fractions of the relevant maximum unless stated. All values apply to the current build; update the typed table and this file in the same change.

---

## 1. Simulation, session, and network

| Key | Baseline | Source | Notes |
| :--- | ---: | :--- | :--- |
| `SIM_TICK_HZ` | 30 | [CODE] `constants.ts` | Fixed simulation step; `dt = 1/30 s`. |
| `SIM_DT_SEC` | 1/30 | [CODE] | 33.333 ms. |
| `STATE_PATCH_HZ` | 20 | [CODE] | 50 ms Colyseus patch interval. |
| `CLIENT_INPUT_HZ` | 30 | [PLAN] | One `InputFrame` per client per tick. |
| `INPUT_QUEUE_MAX_FRAMES` | 4 | [GUESS] | Per-player queue; overflow merges into newest frame (RULES D17). |
| `INTERPOLATION_BUFFER_SEC` | 0.10 | [PLAN] | Remote entities/projectiles, tick-stamped snapshots. |
| `MIN_PLAYERS` | — (removed) | ADR-006, RULES §8.1 | No seat minimum gates the match; the owner starts it. `ARENA_MIN_PLAYERS` is no longer read. |
| `MAX_PLAYERS` | 10 | [CODE] | Seated cap; auto-locks the room, no auto-start at capacity. |
| `MAX_SPECTATORS` | — (removed) | ADR-005 | Spectators removed; every client is a seat. |
| `LOBBY_COUNTDOWN_SEC` | 5 | [CODE] | Owner-started countdown (`start-game`); runs to expiry regardless of seats/teams; env `ARENA_COUNTDOWN_SECONDS` override for tests. |
| `RECONNECT_WINDOW_SEC` | 60 | [CODE] | Reserved seat; expiry eliminates. |
| `RESULT_HOLD_SEC` | 20 | [CODE] | Ended phase before rematch resets to `waiting`. |
| `MATCH_STANDARD_PHASE_SEC` | 600 | [CODE] | 10:00; Overtime starts at match time ≥ 600. |
| `MATCH_TIME_CAP_SEC` | none (∞) | [PLAN] | Overtime has no time cap. |
| `SUDDEN_DEATH` | removed | [PLAN] | No respawn/OOC shutdown, no reveal pulses. |
| `ASCENSION_DURATION_SEC` | 25 | [CODE] | Hold all 3 Stone pieces. |
| `RESPAWN_PROTECTION_SEC` | 2.0 | [CODE] `BASE_STATS.respawnProtectionSec` | Cancelled by successful LMB/RMB cast or dash. |
| `RESPAWN_TIMER_MODE` | manual revive after cooldown | RULES §3.2/§3.4 | `respawnAt` is a cooldown gate; the player respawns only on a revive request submitted once it has elapsed. |
| `FIRST_SPAWN_COOLDOWN_SEC` | 0 | RULES §3.5 | First-spawn button enables once the match is `playing`; uses the normal safe spawn + protection. |
| `USERNAME_MAX_LENGTH` | 20 | [GUESS] | Bounded printable username input; synced for future display only (no gameplay effect yet). |

---

## 2. Map, camera, and spawn scale

| Key | Baseline | Source | Notes |
| :--- | ---: | :--- | :--- |
| `WORLD.tileSize` | 64 | [CODE] | Reference tile. |
| `WORLD.designViewportWidth` × `Height` | 1600 × 900 | [CODE] | Fixed design viewport; half-diagonal 917.88 u. |
| `WORLD.designMapScreens` | 5 | [CODE] | 5×5-screen **area guide only**, not a boundary; scaled by `ARENA_LINEAR_SCALE`. |
| `ARENA_LINEAR_SCALE` | 0.75 | [CODE] | Linear scale on the baseline triangle and structure dimensions (sides ×0.75, area ×0.5625). |
| Viewport area / triangle target area | 1,440,000 / 20,250,000 u² | [PLAN] | Triangle target area = 25 base viewports × 0.75² = 14.0625 viewports (56.25% of the baseline 36,000,000 u²). |
| `WORLD.sanctumRadiusFactor` | 0.65 | [CODE] | Sanctums at 0.65 R toward the vertex axes (-90°, 30°, 150°). |
| `WORLD.spatialHashCellSize` | 160 | [CODE] | Uniform broadphase grid. |
| **Triangle circumradius `R`** | **3936.00 u** | [CODE, derived] | Baseline raw `√(4A / (3√3)) = 5264.30` rounded to 82 tiles (5248 u), then scaled ×0.75 → 3936.00 u (61.5 tiles). |
| Triangle side length | 6817.35 u | [CODE, derived] | `√3 · R` (106.52 tiles); 75% of the previous 9089.80 u. |
| Triangle altitude | 5904.00 u | [CODE, derived] | `1.5 R`. |
| Triangle inradius | 1968.00 u | [CODE, derived] | `R / 2` (centre to side midpoint). |
| Sanctum radial distance | 2558.40 u | [CODE, derived] | `0.65 R`. |
| Triangle bounding box | 6817.35 × 5904.00 u | [CODE, derived] | Does not need to equal the 5×5 guide. |
| Skeleton colliders | 6 pillars + 9 sanctum wall segments | [CODE] | Central pillars on a radius-315 ring (8-gon radius 27); each Sanctum (anchor radius 195) has 3 wall OBBs at radius 142.5, half-width 72, half-thickness 10.5, leaving 3 entrances; all linear dimensions scaled ×0.75 with the map. |
| `AOI_BUFFER` | 160 u | [GUESS] | One spatial-hash cell. |
| Base AOI radius | 1077.88 u | [PLAN + GUESS] | 917.88 (viewport half-diagonal) + 160. |
| Hawk Eye camera × AOI multiplier | 1.25 | [GUESS] | Camera rect 2000 × 1125; AOI radius 1347.35 u. |
| `THIN_WALL_MAX_THICKNESS` | 32 u | [GUESS] | Phase Stride pass-through threshold; Runic Wall thickness 24 u is always thin. |
| Perimeter spawn anchors | 9 | [CODE] | 3 corner anchors at 0.78R plus 6 edge anchors at 22%/78% of each side, scaled 0.88 toward the centroid; 3-fold symmetric, validated open floor. |
| Wisp camp anchors | 3 | [CODE] | One per side-midpoint axis (opposite each vertex, 120° apart) at 0.86 × inradius (1692.48 u, inward from the side midpoint), with 3 mob spawns 31.5 u from camp centre. |
| `SPAWN_REUSE_WINDOW_SEC` | 20 | [GUESS] | Reuse penalty window. |
| `SPAWN_REUSE_PENALTY` | 300 u | [GUESS] | Subtracted from nearest-enemy distance in `spawnScore`. |

**Spawn scoring (RULES D8):** `spawnScore(c) = minEnemyDist(c) − (used < 20 s ago ? 300 : 0)`; highest score wins; tie → oldest `lastUsedAt`, then lowest anchor index. Candidates must be free of static solids, boundary, and active Runic Walls.

---

## 3. Player base stats

All [CODE] from `BASE_STATS` unless marked.

| Key | Baseline | Notes |
| :--- | ---: | :--- |
| `maxHp` | 100 | Base Max HP. |
| `maxStamina` | 100 | Base Stamina pool. |
| `staminaRegenPerSec` | 28 | After `staminaRegenDelaySec` without spending stamina. |
| `staminaRegenDelaySec` | 0.8 | Second Wind halves it to 0.4. |
| `moveSpeed` | 280 u/s | Walking. |
| `radius` | 20 u | Player/projectile-target circle. |
| `dashDistance` | 220 u | Long Dash ×1.4 → 308 u. |
| `dashDurationSec` | 0.12 | Dash speed 1833.33 u/s (Long Dash 2566.67 u/s). |
| `dashCooldownSec` | 2.2 | Efficient Dash ×0.5 → 1.1. |
| `dashStaminaCost` | 25 | Efficient Dash ×0.5 → 12.5. |
| `oocDelaySec` | 6 | No **actual** HP damage taken; Second Wind halves it to 3. |
| `oocRegenFractionPerSec` | 0.05 | 5% Max HP/s; active in standard phase and Overtime. |
| `killSiphonHpFraction` | 0.30 | Credited player killer only. |
| `killSiphonStaminaFraction` | 1.0 | Refill stamina to max. |
| `respawnStartSec` | 3 | Standard-phase revive cooldown at match time 0 (manual revive). |
| `respawnAtOvertimeSec` | 8 | Standard-phase revive cooldown at 10:00 and Overtime base. |
| `overtimeRespawnStepSec` | 5 | Added per prior own Overtime death. |
| `respawnCapSec` | 60 | Overtime cap. |
| `respawnProtectionSec` | 2.0 | Ends on successful LMB/RMB cast or dash. |
| `OVERLOAD_LOCKOUT_THRESHOLD` | 1.0 × `maxStamina` | Overload clears when stamina reaches max (RULES D7). |

**Derived baselines:** stamina 0→100 = 3.571 s of regen (+0.8 s delay = 4.371 s); OOC full heal 100 HP = 20 s after 6 s delay; dash speed 1833.33 u/s; standard revive cooldown `3 + 5 × (t / 600)` s → 3.00 s at 0:00, 4.25 at 2:30, 5.5 at 5:00, 6.75 at 7:30, 8.00 at 10:00. Overtime revive cooldown by prior own Overtime deaths: 0→8 s, 1→13, 2→18, 3→23, 4→28, 5→33, 6→38, 7→43, 8→48, 9→53, 10→58, 11+→60 s.

---

## 4. Primary (LMB) spells

Verbatim from `packages/shared/src/spells.ts` (`LMB_SPELLS`) [CODE]. Knockback is displacement in world units applied over `KNOCKBACK_DURATION_SEC` (below).

| Spell | Formation (base count) | Spread (rad) | Damage | Speed (u/s) | Radius (u) | Max range (u) | Cooldown (s) | Stamina | Knockback (u) | Expiry AoE radius / damage | Detonates at max range |
| :--- | :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :--- | :--- |
| `arcane-bolt` Arcane Bolt | fan (1) | 0 | 18 | 720 | 12 | 700 | 0.35 | 8 | 60 | 0 / 0 | no |
| `cinder-bomb` Cinder Bomb | fan (1) | 0 | 12 | 480 | 14 | 560 | 1.20 | 20 | 90 | 120 / 20 | yes |
| `flame-wave` Flame Wave | fan (1) | 0 | 12 | 800 | 36.4 | 368 | 0.20 | 5 | 40 | 0 / 0 | no |
| `star-dust` Star Dust | ring (6) | 2π | 20 | 620 | 24 | 300 | 0.70 | 18 | 70 | 0 / 0 | no |

Common LMB rules and defaults:

| Key | Baseline | Source |
| :--- | ---: | :--- |
| `KNOCKBACK_DURATION_SEC` | 0.12 | [GUESS] |
| `PROJECTILE_OWNER_IMMUNITY` | true (whole lifetime) | [PLAN] |
| `PROJECTILE_PIERCING` | none (extinguish on first enemy player/mob hit) | [PLAN] |
| `MAX_RANGE_MEASURE` | path length travelled | RULES D9 |
| `EXPIRY_AOE_KIND` | Explosion | RULES §2.3 |
| `cinderFieldDurationSec` | 1.0 | [GUESS] RULES §4.2 | Lingering Cinder Hazard field lifetime after every detonation. |
| `cinderFieldTickIntervalSec` | 0.5 | [GUESS] RULES §4.2 | Field ticks at +0.5 s and +1.0 s from spawn. |
| `cinderFieldMaxTicks` | 2 | [GUESS] RULES §4.2 | Total field ticks. |
| `cinderFieldDamageDivisor` | 2 | [GUESS] RULES §4.2 | Tick damage = `roundGameValue(expiryAoeDamage / 2)`: 10 base, 5 Ghost copy, 12 Heavy Shot. |
| `cinderBlastVisualSec` | 0.4 | [GUESS] FEAT-008 | Synced transient explosion visual lifetime (expanding ring + flash). |
| `stompPulseVisualSec` | 0.35 | [GUESS] FEAT-014 | Synced Star Dust cast shockwave visual lifetime (expanding ring + dust puffs + camera shake). Radius = cast `maxRange` (300 base; Sniper's Lens 420). |
| `CINDER_DIRECT_PLUS_EXPLOSION` | 12 + 20 on a centred direct hit (32) | derived |
| `SPELL_SHARED_COOLDOWN_GROUP` | one cooldown per player (single LMB spell) | RULES §2.1 |

---

## 5. Utility (RMB) spells

Cooldowns are [CODE] (`spells.ts` `RMB_SPELLS` and `constants.ts` `COMBAT`); all other values are [GUESS] except where noted. All RMB spells have zero stamina cost.

| Key | Baseline | Source | Notes |
| :--- | ---: | :--- | :--- |
| **Runic Wall** `runic-wall` | | | |
| `runicWallCooldownSec` | 12 | [CODE] | Committed on valid placement only. |
| `runicWallDurationSec` | 6 | [CODE] | Removed on expiry or match end. |
| `runicWallCastRange` | 260 u | [GUESS] | Cursor target clamped to this distance from caster. |
| `runicWallLength` | 180 u | [GUESS] | OBB long side. |
| `runicWallThickness` | 24 u | [GUESS] | OBB short side; thin for Phase Stride. |
| Orientation | perpendicular to caster→target | [GUESS] | Centred at clamped target. |
| Placement rejection | overlaps static solid/boundary, any player, or any Runic Wall | [PLAN] | Mobs are not a rejection condition. |
| **Recall Sigil** `recall-sigil` | | | |
| `recallSigilCooldownSec` | 10 | [CODE] | Committed on placement and again on successful reactivation. |
| `recallAnchorDurationSec` | 8 | [GUESS] | Anchor active window from placement. |
| `recallRelocationSearchRadius` | 200 u | [GUESS] | Nearest valid open point to an obstructed anchor. |
| Reactivation during placement cooldown | allowed | RULES D12 | Cooldown only blocks new placements. |
| Failed reactivation | no cooldown/cost, anchor kept | RULES D12 | — |
| **Astral Hook** `astral-hook` | | | |
| `astralHookCooldownSec` | 9 | [CODE] | Committed on launch. |
| `astralHookRange` | 520 u | [GUESS] | — |
| `astralHookSpeed` | 900 u/s | [GUESS] | — |
| `astralHookRadius` | 12 u | [GUESS] | — |
| `astralHookPullSpeed` | 800 u/s | [GUESS] | Target pulled toward caster. |
| `astralHookPullStopDistance` | 48 u | [GUESS] | Caster radius + target radius + 8. |
| `astralHookPullMaxDurationSec` | 0.6 | [GUESS] | — |
| `astralHookGrappleClearance` | 28 u | [GUESS] | Caster stop distance from wall face. |
| `astralHookGrappleSpeed` | 800 u/s | [GUESS] | Caster wall-grapple pull speed (same baseline as target pull); replaces instant teleport. |
| `astralHookDamage` | 0 | RULES §4.8 | Displacement only. |
| **Counter** `counter` | | | |
| `counterCooldownSec` | 8 | [CODE] | Starts at RMB execution. |
| `counterWindowSec` | 0.75 | [CODE] | First DirectHit/Explosion absorbed during it. |
| `counterInvulnerabilitySec` | 1.0 | [CODE] | Granted on absorb; all damage + hostile displacement negated. |
| `counterBlastRadius` | 160 u | [GUESS] | Explosion. |
| `counterBlastDamage` | 35 | [GUESS] | Fixed rune-equivalent damage, not scaled by LMB modifiers. |
| `counterBlastKnockback` | 120 u | [GUESS] | — |

---

## 6. Rune tuning (26 unique runes)

Tier and existence come from `packages/shared/src/runes.ts` / `RUNE_IDS` [CODE]: Tier 1 = 14, Tier 2 = 9, Tier 3 = 3. All numeric parameters below are [GUESS] unless tagged. Rune priority for modifier ordering = declaration order in `RUNE_IDS`.

| Rune | Tier | Parameters (baseline) |
| :--- | :---: | :--- |
| Boomerang Arc | 1 | `returnSpeedMultiplier = 1.0` (final projectile speed); turnaround at outbound path length = final `maxRange`; return homes on `spatialOrigin`; no bounces during return. |
| Ricochet | 1 | `maxBounces = 2`; `bounceDamageBonusPerBounce = 0.20` (additive on projectile `damage` only: 1.20×, 1.40×). |
| Phase Stride | 1 | `thinWallMaxThickness = 32 u` (plus any Runic Wall); no dash distance change. |
| Vampiric Spark | 1 | `healFraction = 0.10` of actual damage (players and mobs); no ICD. |
| Lucky Charm | 1 | No numbers. Killer-side selection of victim's highest-tier equipped rune; ties seeded RNG; excludes PvE drops. |
| Long Dash | 1 | `dashDistanceMultiplier = 1.4` (220 → 308 u); duration unchanged. |
| Efficient Dash | 1 | `dashStaminaCostMultiplier = 0.5` (25 → 12.5); `dashCooldownMultiplier = 0.5` (2.2 → 1.1 s). |
| Sniper's Lens | 1 | `projectileSpeedMultiplier = 1.4`; `maxRangeMultiplier = 1.4`; `projectileRadiusMultiplier = 0.75`. |
| Heavy Shot | 1 | `projectileSpeedMultiplier = 0.75`; `damageMultiplier = 1.2`; `knockbackMultiplier = 1.5`. |
| Second Wind | 1 | `staminaRegenDelayMultiplier = 0.5` (0.8 → 0.4 s); `oocDelayMultiplier = 0.5` (6 → 3 s). |
| Hawk Eye | 1 | `cameraAndVisionMultiplier = 1.25` (camera 2000×1125; AOI radius 1347.35 u). |
| Vitality Stone | 1 | `maxHpMultiplier = 2.0` (100 → 200 HP); current HP% preserved on equip/remove. |
| Magical Mushrooms | 1 | `lmbDamageMultiplier = 1.2` (direct + expiry AoE); `maxHpMultiplier = 1.2` (100 → 120 HP); `lmbCooldownMultiplier = 0.8`; `rmbCooldownMultiplier = 0.8` (all spells 20% faster; dash cooldown unchanged). |
| Magical Boots | 1 | `moveSpeedMultiplier = 1.3` (280 → 364 u/s). |
| Tri-Fork | 2 | `extraProjectiles = 2`; `damageMultiplier = 0.6` (direct + expiry AoE); `minFanSpreadRadians = 0.35`. |
| Ghost Shot | 2 | `delaySec = 0.5`; `damageMultiplier = 0.5` (direct + expiry AoE); `isGhost = true`; copies the full final projectile set. |
| Volatile Overload | 2 | `radius = 160 u`; `damage = 25` (Explosion); projectile redirection: radial outward from caster, speed preserved; trigger: entering Overload; no self-damage. |
| Magnetic Pull | 2 | `turnRateRadPerSec = 2.0`; target = nearest eligible enemy player; speed magnitude unchanged; off during Boomerang return. |
| Sticky Fuse | 2 | `icdSec = 3.0`; `fuseDelaySec = 1.2`; `explosionRadius = 100 u`; `explosionDamage = 25` (Explosion, fixed damage). |
| Arcane Trail | 2 | `dropSpacingUnits = 90 u`; `puddleRadius = 45 u`; `puddleDurationSec = 2.0`; `tickIntervalSec = 0.5`; `tickDamage = 6` (Hazard, fixed); `maxTicksPerPuddle = 4`; `sameOwnerStackPerTick = 1`. |
| Catalyst Surge | 2 | `staminaRestoreFraction = 0.5` of Max Stamina; `nextLmbDamageMultiplier = 1.3`; `nextLmbSizeMultiplier = 1.2`; consumed by the next executed LMB cast. |
| Overcharge | 2 | `idleSec = 1.5`; `nextLmbDamageMultiplier = 1.5`; `nextLmbSizeMultiplier = 1.5`; consumed by the next executed LMB cast; idle timer resets on respawn. |
| Maniac Wizard | 2 | `lmbCooldownMultiplier = 0.5`; `rmbCooldownMultiplier = 0.5`; `dashCooldownMultiplier = 0.5` (2.2 → 1.1 s); excludes rune ICDs (Sticky Fuse only; Vampiric Spark has no ICD) and Overload. |
| Glass Archmage | 3 | `maxHpMultiplier = 0.5`; `lmbDamageMultiplier = 2.0` (direct + expiry AoE); `lmbSizeMultiplier = 2.0` (hitbox radius only). |
| Mirror World | 3 | `openFloorSearchRadius = 300 u`; `cursorEpsilonUnits = 4 u`; spawn clamp = final `maxRange`; fallback origin = caster centre; cursor inside epsilon → normal aim direction from caster. |
| Spell Eater | 3 | Flags only: `spellEater = true` on owner LMB projectiles; `growthPerEat = 0` (none); `wallImmunity = false`; affects hostile player-owned projectile entities (LMB projectiles, Astral Hook in flight); mob attacks unaffected. |

---

## 7. PvE

### 7.1 Shared mob defaults

| Key | Baseline | Source |
| :--- | ---: | :--- |
| `leashReturnSpeedMultiplier` | 1.5 | [GUESS] |
| `leashHealOnArrivalFraction` | 1.0 | [GUESS] |
| `mobProjectilesActive` | start of next tick | [PLAN] |
| `mobProjectileSpellEaterInteraction` | none | [PLAN] |
| `mobAttackVsCounter` | mob bolts = DirectHit; mob slam/nova = Explosion; both absorbable by Counter, neither attaches Sticky Fuse, neither feeds player Vampiric Spark | RULES §7 |
| `mobDropPosition` | death point, nearest open floor | [GUESS] |
| `mobDespawn` | match end only (not Overtime) | [PLAN] |

### 7.2 Mana Wisp (camp of 3)

| Key | Baseline | Source |
| :--- | ---: | :--- |
| `maxHp` | 60 | [GUESS] |
| `radius` | 14 u | [GUESS] |
| `moveSpeed` | 150 u/s | [GUESS] |
| `aggroRadius` | 420 u | [GUESS] |
| `leashRadius` | 380 u | [GUESS] |
| `boltDamage` | 10 | [GUESS] |
| `boltSpeed` | 420 u/s | [GUESS] |
| `boltRadius` | 8 u | [GUESS] |
| `boltMaxRange` | 460 u | [GUESS] |
| `attackCooldownSec` | 1.8 | [GUESS] |
| `telegraphSec` | 0.45 | [GUESS] |
| `wispPackSize` | 3 | [CODE] `PVE.wispPackSize` |
| `wispCampRespawnSec` | 45 | [CODE] `PVE.wispCampRespawnSec` |
| Drop | 1 × Tier-1 request on last living wisp's death (empty tier → Spark) | [PLAN] |

### 7.3 Sanctum Warden (one per Sanctum)

| Key | Baseline | Source |
| :--- | ---: | :--- |
| `maxHp` | 400 | [GUESS] |
| `radius` | 34 u | [GUESS] |
| `moveSpeed` | 170 u/s | [GUESS] |
| `aggroRadius` / `leashRadius` | 520 u / 520 u | [GUESS] |
| `firstAttackDelaySec` | 1.0 | [GUESS] |
| Ring attack: `count` / `damage` / `speed` / `radius` / `maxRange` | 10 / 12 / 360 u/s / 10 u / 420 u | [GUESS] |
| `ringCooldownSec` | 3.5 | [GUESS] |
| Dash-slam: `telegraphSec` / `dashDistance` / `dashSpeed` | 0.8 / 300 u / 900 u/s | [GUESS] |
| Dash-slam: `slamRadius` / `slamDamage` (Explosion) | 110 u / 22 | [GUESS] |
| `dashSlamCooldownSec` | 5.0 | [GUESS] |
| Attack pattern | alternate ring → dash-slam | [GUESS] |
| `wardenRespawnSec` | 150 | [CODE] `PVE.wardenRespawnSec` |
| First-death drop | 1 × Tier-2 request, never upgrades | [PLAN] |
| Respawn drop | 1 × Tier-2 request; `wardenUpgradeToTier3Chance = 0.15` upgrades the request to Tier 3 | [CODE] `PVE.wardenUpgradeToTier3Chance` |
| First-death unseal | unseals this Sanctum's Stone piece, placed at the Sanctum altar anchor | [PLAN] |

### 7.4 Central Archon

| Key | Baseline | Source |
| :--- | ---: | :--- |
| `maxHp` | 900 | [GUESS] |
| `radius` | 44 u | [GUESS] |
| `moveSpeed` | 140 u/s | [GUESS] |
| `aggroRadius` / `leashRadius` | 700 u / 700 u | [GUESS] |
| `firstAttackDelaySec` | 1.0 | [GUESS] |
| Bolt volley: `count` / `spreadRad` / `damage` / `speed` / `radius` / `maxRange` | 5 / 0.6 / 14 / 420 u/s / 10 u / 560 u | [GUESS] |
| `boltVolleyCooldownSec` | 2.5 | [GUESS] |
| Nova: `telegraphSec` / `radius` / `damage` (Explosion) | 1.0 / 160 u / 24 | [GUESS] |
| `novaCooldownSec` | 6.0 | [GUESS] |
| `archonFirstSpawnSec` | 150 (2:30) | [CODE] `PVE.archonFirstSpawnSec` |
| `archonRespawnIntervalSec` | 180 after death | [CODE] `PVE.archonRespawnIntervalSec` |
| `archonWarningSec` | 15 | [CODE] `PVE.archonWarningSec` |
| `maxAlive` | 1 (no stacking) | [PLAN] |
| Drops | 1 × Tier-3 request + 1 × Tier-2 request, resolved independently; empty tier → Spark | [PLAN] |
| Schedule in Overtime | continues (no despawn at 10:00) | [PLAN] |

Archon warning times: first spawn 150 s with warning at 135 s (2:15); after death at `d`, next spawn `d + 180 s` with warning at `d + 165 s`.

---

## 8. Philosopher's Stone

| Key | Baseline | Source | Notes |
| :--- | ---: | :--- | :--- |
| `STONE_BUFFS.sulfurDamageMultiplier` | 1.15 | [CODE] | LMB `damage` + `expiryAoeDamage` ×1.15. |
| `STONE_BUFFS.sulfurSizeMultiplier` | 1.15 | [CODE] | LMB projectile hitbox radius ×1.15. |
| `STONE_BUFFS.mercuryStaminaRegenMultiplier` | 1.25 | [CODE] | Stamina regen/s ×1.25. |
| `STONE_BUFFS.mercuryRmbCooldownMultiplier` | 0.85 | [CODE] | RMB cooldown durations ×0.85. |
| `STONE_BUFFS.saltMaxHpMultiplier` | 1.25 | [CODE] | Max HP ×1.25; HP% preserved. |
| `ASCENSION_DURATION_SEC` | 25 | [CODE] | Countdown while holding all 3. |
| `STONE_SCATTER_RADIUS` | 140 u | [GUESS] | Three pieces at `baseAngle + k × 120°`; `baseAngle` from seeded RNG. |
| `STONE_SCATTER_SEARCH_RADIUS` | 240 u | [GUESS] | Nearest open-floor search per nominal point. |
| `STONE_SCATTER_FALLBACK_RADIUS` | 220 u | [GUESS] | Second attempt along same ray; then death point. |
| `STONE_DROP_DISSOLVE_SEC` | never | [PLAN] | Stone never dissolves. |

---

## 9. Rune pool, drops, pickup, and rune drop input

| Key | Baseline | Source | Notes |
| :--- | ---: | :--- | :--- |
| Rune pool size | 26 (14 / 9 / 3 by tier) | [CODE] `RUNE_IDS`, `runes.ts` | Unique per match; fresh pool on rematch. |
| Rune slots per player | 4 | [PLAN] | Slots 0–3. |
| **Pickup locks** | **none** | [PLAN] | Free-for-all immediately for every drop; `pickupLockSec = 0`, no killer lock, no spawn lock. |
| `VITALITY_SPARK.hpFraction` | 0.35 | [CODE] | Clamped to Max HP. |
| `VITALITY_SPARK.staminaFraction` | 1.0 | [CODE] | Refill stamina. |
| `VITALITY_SPARK.despawnSec` | 45 | [CODE] | Consumable; not a rune ID. |
| `WORLD.groundDropDespawnSec` | 45 | [CODE] | Runes dissolve → return to pool. |
| `WORLD.runeSwapRange` | **removed** | ADR-005 | Former 96-unit swap rule removed; `1`–`4` now drops the slot's rune (RULES §5). |
| Rune drop cooldown | 0 | RULES §5 | `1`–`4` rune drop has no cooldown; not a cast. |
| Rune drop self-pickup guard | geometric: leave pickup radius | [RULE] RULES §5 / D24 | Dropper cannot re-pick until `distance > player.radius + drop.radius` (32 u baseline); clears permanently; no timer; other players pick up immediately. |
| Drop radius: rune / Spark / Stone | 12 / 10 / 16 u | [GUESS] | Pickup when distance ≤ player radius (20) + drop radius → 32 / 30 / 36 u. |
| `DEATH_DROP_RUNES` | 1 rune, or 1 Spark if no runes equipped | [PLAN] | Remaining runes stay through respawn. |
| `LUCKY_CHARM_TIE_BREAK` | seeded RNG | [PLAN] | Uniform over tied highest-tier equipped runes. |
| `RUNE_RETURN_ON` | elimination (disconnect expiry) and match exit/rematch | [PLAN] | Not on normal death for remaining runes. |
| `PVE_DROP_EMPTY_TIER` | Vitality Spark | [PLAN] | Archon T3 and T2 requests resolve independently. |

---

## 10. Values deliberately ruled out (do not re-add)

| Item | Value |
| :--- | :--- |
| Sudden Death timers/rules | none — removed |
| Hard match timer / time cap | none — Overtime open-ended |
| Respawn disable or respawn lock | none |
| OOC regen disable | none |
| Pickup locks / killer pickup lock / spawn lock | none (0 s) |
| 1–4 rune swap (96 u) | removed — replaced by rune drop + walk-over (ADR-005) |
| Spectator mode / spectator view | removed — every client is a seat; join-in-progress (ADR-005) |
| Rune drop re-pickup timer | none — geometric leave-radius guard only (D24) |
| Spell Eater growth per eaten projectile | 0 (size and damage unchanged) |
| Spell Eater wall immunity | false (Runic Walls/static walls behave normally) |
| Spell Eater vs mob attacks, explosions, hazards, Runic Walls | none (only PC vs hostile player-owned projectiles and Astral Hook in flight) |
| Sticky Fuse attach from explosions, hazards, or projectile contact | none (DirectHit only) |
| Arcane Trail puddle triggers (Counter / Sticky Fuse / on-hit hooks) | none |
| Recall-vs-Runic-Wall bespoke interaction | none (universal safety rule only) |
| Ricochet bounces during Boomerang return | none |
| Cinder Bomb detonation at outbound max range with Boomerang | none |

---

## 11. Pacing targets (measurable checks)

Derived from the baseline above; recompute if an input value changes. These are M0 validation targets, not new rules.

| Target | Baseline value |
| :--- | :--- |
| Player cross-time: centre → side midpoint (inradius) | 1968.00 / 280 = 7.03 s |
| Player cross-time: centre → Sanctum | 2558.40 / 280 = 9.14 s |
| Player cross-time: centre → vertex (`R`) | 3936.00 / 280 = 14.06 s |
| Player cross-time: full side length | 6817.35 / 280 = 24.35 s |
| Side length in reference tiles | 6817.35 / 64 = 106.52 tiles |
| Arcane Bolt full-range flight | 700 / 720 = 0.97 s |
| Cinder Bomb full-range flight | 560 / 480 = 1.17 s |
| Flame Wave full-range flight | 368 / 800 = 0.46 s |
| Star Dust full-range flight | 300 / 620 = 0.48 s |
| Sustained LMB stamina draw (all four spells) | Arcane 22.86/s, Cinder 16.67/s, Flame 25.00/s, Star Dust 25.71/s — all below 28/s regen; only bursts cause Overload |
| Base HP TTK, Arcane Bolt only (all hits) | 6 hits; 5 × 0.35 = 1.75 s between first and last hit |
| Base HP TTK, Flame Wave only | 9 hits; 8 × 0.20 = 1.60 s |
| Burst, Star Dust all 6 shards hit | 120 damage |
| Burst, Cinder Bomb centred direct hit | 12 + 20 = 32 damage (then 120 u explosion falloff-free radius) |
| Dash: speed / distance / cooldown / cost | 1833.33 u/s; 220 u; 2.2 s; 25 stamina |
| Overtime respawn sequence | 8, 13, 18, …, 58, 60 s (per prior own Overtime deaths) |
| Archon cadence | first 2:30 (warn 2:15); thereafter death + 3:00 (warn death + 2:45) |
| Warden cadence | death + 2:30; camp respawn = 45 s after last wisp dies |
| Base camera world area | 1600 × 900 = 1,440,000 u² (7.1% of triangle target area); Hawk Eye 2000 × 1125 = 2,250,000 u² (11.1%) |
| Base AOI coverage | radius 1077.88 u (diameter 2155.75 u ≈ 55% of `R`) |
| Network cadence | sim 30 Hz, patches 20 Hz, input 30 Hz, interpolation 100 ms |
