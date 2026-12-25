# Production QA Task Ledger

Single source of truth for active defects and production verification. The orchestrator updates it at intake, after each handoff, and at close. Do not use chat history as the only record of a bug.

## Team and workflow

- **Orchestrator:** triage, routing, delegation, verification gate, commits.
- **Implementer:** scoped production/test edits; no commits or delegation.
- **Verifier:** independent reproduction, regression tests, measurements, PASS/FAIL evidence; edits test files only.
- **Reviewer:** read-only risk review for high-risk/shared-core changes.
- **Skills:** `bug-triage`, `game-verification`, `release-gate` under `.opencode/skills/`.

Workflow statuses: `triage` → `reproducing` → `ready` → `in-progress` → `verifying` → `review` → `verified` → `done`; side states `blocked`, `needs-decision`.

Rules: reproduce before fixing; one writer per shared file; regression test for every fixed bug; no test weakening; two failed worker attempts trigger re-triage; two verify/review cycles trigger escalation; commit only through the release gate.

## Active tickets

| ID | Status | Severity | Area | Title | Owner | Evidence / next step |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| BUG-001 | done | Medium | Client/render + netcode latency | Projectile display feels slightly laggy in multiplayer playtest | orchestrator | Closed as duplicate/covered by BUG-008 (`ec68382`): measured root causes fixed (patch cadence 16→20 Hz, input→visible p50 63→47 ms, client render/Graphics rework); p95 ~95 ms residual and browser frame-time A/B tracked in BUG-008. |
| FEAT-001 | done | High | Client UI + protocol + session/respawn | Pre-match loadout screen reused as death/revive screen | orchestrator | Committed `5f7ba42`. Headless PASS (155 tests), online smoke + SDK QA PASS, reviewer APPROVE after username-input fix; full gate (test/lint/typecheck/build/smoke/QA) green. |
| FEAT-002 | done | Medium | Client HUD + shared catalogs + schema projection | HUD layout with rune stack, bottom-left vitals, bottom-right spell boxes with cooldowns, and hover tooltips | orchestrator | Committed `832927b`. 212 tests, lint, typecheck, build, smoke:m4 + feat-001/feat-002 online QA PASS; reviewer APPROVE after 5 fixes + tooltip edge fix; manual browser check residual risk. |
| BUG-002 | done | Medium | Match/session rematch lifecycle | `resetToLobby` keeps seats/seatOrder instead of clearing seats for rematch | orchestrator | Closed in `741eb41` (FEAT-016). Per owner ruling 2026-12-23 (ADR-005): connected players keep seats/teams across rematch; reserved disconnected seats dropped; RULES §8.1 amended. Verified by `tests/feat016-lifecycle.test.ts` + `tests/feat016-verifier.test.ts`. |
| BUG-003 | done | Medium | Match/session disconnect lifecycle | Graceful `onLeave` during live match eliminates immediately instead of 60 s reconnect reservation | orchestrator | Closed in `741eb41` (FEAT-016). Per owner ruling 2026-12-23 (ADR-005): deliberate leave = death pipeline + immediate elimination (no reservation); unexpected transport drop = 60 s reservation (follow-up `onLeave` no-op); RULES §8.2 amended. Verified by `tests/feat016-lifecycle.test.ts` + `tests/feat016-verifier.test.ts`. |
| BUG-004 | done | Medium | Client/render + schema projection | Hawk Eye rune does not zoom out the local player's camera | orchestrator | Committed `c205ec1`. Camera scale uses authoritative `visionMultiplier` (5 camera tests + 3 projection/AOI tests); reviewer APPROVE; full gate 29 files/226 tests + lint/typecheck/build + online smoke/QA PASS. |
| BUG-005 | done | Medium | Simulation/combat utility + tuning | Astral Hook vs wall teleports the caster instantly instead of pulling them quickly toward the wall | orchestrator | Committed `f20ed56`. Tick pull at 800 u/s toward clearance, boundary/Runic Wall edge tests (6 tests), no teleport; reviewer APPROVE after boundary-normal fix; full gate + smoke/QA PASS. |
| FEAT-003 | done | Medium | Client routing/UI + protocol + test room | `/test` test room with free rune/spell editing and a dummy enemy | orchestrator | Committed `d5d3a0a`. Headless 20 tests + lint/typecheck/build + full suite 267 tests + online `scripts/qa/feat-003-online.mjs` `ok:true` + `smoke:m4` PASS; reviewer APPROVE after fixes. |
| BUG-006 | done | Medium | Simulation core + client prediction + schema projection | Dash feels clunky / instant teleport instead of a fluid dash | orchestrator | Committed `d5d3a0a`. 4-tick swept dash (61.111×3 + 36.667), locked normalized direction/speed, client predictor mid-dash reconcile; reviewer findings fixed (bounded Phase Stride exit, fractional input, locked dashSpeed); full gate 34 files/267 tests + lint/typecheck/build + smoke/QA PASS. |
| FEAT-004 | done | Medium | Map geometry / tuning | Make the map 25% smaller | orchestrator | Committed `68db1fd`. Owner ruling recorded (side ×0.75, area ×0.5625; proportional sanctums/pillars; wisp camps on side-midpoint axes at 0.86 inradius); `tests/feat004-map-scale.test.ts` 6 tests + map/bug005 tests 18 passed; full gate 267 tests + smoke/QA PASS; reviewer provisional APPROVE with low cosmetic notes accepted. |
| BUG-007 | done | Low | Test infrastructure | Cross-system soak test exceeds default 5 s timeout under full parallel Vitest load | orchestrator | Committed `8b94c90`. Explicit 15 s per-test timeout; assertions/workload unchanged; verifier PASS (2 full runs all tests PASS, solo PASS). |
| FEAT-005 | done | Medium | Deployment scripts / client net URL / docs | Add npm command to deploy the game playable on the local network via the host's local IP | orchestrator | Committed `eae4bbc` (slim: 7 files, +192/−6). Reviewer APPROVE, verifier PASS (live `npm run deploy`: LAN HTTP `/`, `/test`, assets, WS two clients playing 592 ms; EADDRINUSE exits 1; cleanup clean), release gate 35 files/275 tests + lint/typecheck/build + smoke:m4 PASS. |
| BUG-008 | done | Medium | Client render perf + netcode presentation | Playtest 1: game feels unresponsive, "like it is at 23 FPS" | orchestrator | Committed `ec68382`.  Verifier PASS (A client, B server; re-verified after review fixes): 17 independent client-perf + 6 scheduler tests + 65 targeted tests; live 60-cast re-measure: patches/sec 19.93/19.98 (was 16.08/16.16), interval mean 50.2/50.0 ms p50 47.2, input→visible p50 48.0/46.9 ms (was 63.3/63.8), mean 50.2/49.2, p95 ~95 ms (bimodal 20 Hz patch/30 Hz sim beat, worst case unchanged vs baseline), sim 30 Hz. Scope A pooled Graphics, 10 Hz minimap, cached HUD DOM, event-driven hover + cached rect, no backdrop blur; bounded 2-tick/frame catch-up preserves 30 Hz input down to 15 fps; Scope B `patchRate=0` + drift-compensated deadline scheduler. Reviewer follow-ups resolved (bounded catch-up, shared field-lifetime const, RULES Vampiric DT wording). Residual: browser frame-time/manual A/B, p95 ~95 ms. Gate 47 files/407 tests, lint/typecheck/build, smoke:m4 + feat008/feat003 online exit 0. |
| FEAT-006 | done | Medium | Rules/tuning data | Playtest 1 spell balance pass: Flame Wave, Star Dust, Cinder Bomb, Arcane Bolt | orchestrator | Committed `ec68382`.  Verifier PASS: values match rulings (FW 0.20 s/5/368 u, SD 20/shard, CB 1.20 s, AB radius 12), TUNING §4/§11 consistent, assertion updates re-derived only; `tests/feat006-spell-tuning.test.ts` 5 tests + 55 targeted pass. Gate 47 files/407 tests green. |
| FEAT-007 | done | Low | Client render | Wave-shaped projectile visuals for Flame Wave and Star Dust | orchestrator | Committed `ec68382`.  Verifier PASS: 55 targeted tests (incl. 8 independent), eslint/typecheck clean, visual-only diff; residual: manual browser visual check, Star Dust shard silhouette ~1.25× collision radius (cosmetic). Gate 47 files/407 tests green. |
| FEAT-008 | done | Medium | Combat/area + schema projection + client render | Cinder Bomb: visible explosion animation + 1 s lingering AoE field at every detonation | orchestrator | Committed `ec68382`.  Verifier PASS: 18 feat008 tests + 7 independent schema/AOI/client tests + 51 targeted; full suite 47 files/407 tests; lint/typecheck/build pass; live `scripts/qa/feat008-online.mjs` exit 0 (`cinderBlasts` 0.4 s, `cinderFields` 1.0 s/2 ticks, both expire and clear). Rule-drift audit clean (hazard ticks damage through open Counter window; no `step:4` workaround). Reviewer interim: no critical sim/schema defect; follow-ups fixed. Residual: manual browser visual check of ring/flash/field. |
| BUG-009 | triage | Medium | Simulation/combat hooks | DirectHit hooks not fired for mob hits; Sticky Fuse cannot attach/resolve on mobs | orchestrator | Found in FEAT-008 review (out of scope): `applyProjectileHitToMob` skips `runProjectileHitHooks`; `processFuses` only resolves player targets, contrary to RULES §2.3/§10 (Sticky Fuse targets players or mobs). Needs reproduction + owner confirmation of scope/priority. |
| FEAT-009 | done | Medium | Runes/economy + simulation stats | Four new stat runes: Vitality Stone (T1), Magical Mushrooms (T1), Magical Boots (T1), Maniac Wizard (T2) | orchestrator | Committed `ec68382`.  Verifier PASS: `tests/feat009-new-runes.test.ts` 26 tests + 30 targeted (56 total); rune order/tuning, each effect + reversal, stacking (Maniac×Mercury 0.425, Mushrooms×Sulfur, Vitality×Glass 100 HP HP% preserved), cooldown rounding across all spells, running cooldowns unchanged, Maniac leaves rune ICDs untouched, pool 26/14/9/3 conservation, test-room acceptance; RULES/TUNING match code. Stale counts in `plan.md`/`Description.md` remain (permission-blocked, non-authoritative). Gate 47 files/407 tests green. |
| FEAT-010 | done | Medium | Runes/tuning + simulation combat hooks | Vampiric Spark: remove ICD and heal 10% of all damage dealt | orchestrator | Committed `9c9ea7a`. Verifier PASS: 10 independent tests (`tests/feat010-vampiric-spark.test.ts`) + 63 targeted; config `{ healFraction: 0.1 }` no `icdSec`; 10% of actual DH/EX/HZ damage to players and mobs; two hits <0.5 s both heal, no `owner.icds` entry; snapshot direct-hit vs live-equipped explosion/hazard; zero-damage/dead-owner/clamp/rounding guards; Counter blast heal; stale verifier tests updated. Full gate 48 files/418 tests + lint/typecheck/build pass (no schema/net/client change → online smoke not required). |
| FEAT-011 | done | Medium | Client/net presentation (interpolation) | Render own projectiles from latest snapshot with bounded extrapolation (remove 100 ms cast display delay) | orchestrator | Committed `cbe42be`. Verifier PASS: 9 independent tests (`tests/feat011-own-projectile-render.test.ts`) + 72 targeted; own projectiles from latest + clamped [0, 0.06] s vx/vy extrapolation, no duplicate/delayed copy, latest-only appears, absent-from-latest dropped; remote + legacy stay on 100 ms interpolation; `INTERPOLATION_DELAY_SEC = 0.1` unchanged; client-only visual diff. Full gate 49 files/431 tests + lint/typecheck/build + smoke:m4 exit 0. Residual: ≤0.06 s visual overshoot at wall/expiry/despawn; manual browser check pending. |
| FEAT-012 | done | Medium | Rules/tuning data | Playtest 2: Star Dust projectile size ×3 (radius 24); Flame Wave radius +30% (36.4) | orchestrator | Committed `ed7ac9c`. Verifier PASS: 5 independent tests (`tests/feat012-playtest2-sizes.test.ts`) + 37 targeted; exact config values + all other fields unchanged, cast radii propagated, size multipliers (Glass ×2 → 48/72.8, Sniper ×0.75 → 18/27.3), Arcane/Cinder unchanged, FEAT-007 geometry valid at new radii; stale verifier test assertions updated. Full gate 50 files/436 tests + lint/typecheck/build pass. Residual: manual browser size/readability check, balance watch. |
| FEAT-013 | done | Medium | Rules/tuning data + combat | Cinder Bomb option A: lower instant burst (direct 12, explosion 20), keep field at 10/tick (divisor 2) | orchestrator | Committed `257dcab`. Verifier PASS: 9 independent tests (`tests/feat013-cinder-option-a.test.ts`) + 73 targeted; config 12/20/divisor 2, field tick unchanged (10/5/12/20), burst 32, two unbuffed 64<100, Glass×Overcharge×3=96, triggers/timing/radius unchanged, docs drift clean. Full gate 51 files/445 tests + lint/typecheck/build PASS. |
| FEAT-014 | done | Medium | Client render + schema projection + tuning | Star Dust stomp feel (cast shockwave VFX + dust + camera shake + knockback 70) and Flame Wave flamethrower visuals (flickering flame cone + ember trail + nozzle glow) | orchestrator | Committed `840041e`. Verifier PASS: 17 independent tests (`tests/feat014-stomp-flame-presentation.test.ts`) + implementer/helper tests; pulse success-only origin/maxRange/lifetime/expiry/Ghost, schema+AOI+spectator parity, client projection, ring/dust/shake/flame helpers, FEAT-007 green. Reviewer APPROVE after keyed PooledLayer reuse + ember cache fix. Full gate 57 files/492 tests + lint/typecheck/build + smoke:m4 + feat008-online PASS. |
| FEAT-015 | done | Medium | Shared sim/economy + protocol + client HUD | `1`–`4` rune drop replacing the 96-unit swap, with dropper self-pickup guard | orchestrator | Committed `698dfd5`. Verifier PASS: 39 independent tests (`tests/feat015-verifier.test.ts`) + implementer 21 (`tests/feat015-rune-drop.test.ts`); full suite 59 files/550 tests; reviewer APPROVE (minor findings dispositioned); full gate + live `smoke:m4` (port 2568) PASS. Residuals: rune-slot drop cue deferred; manual browser check; `/test` 1–4 no-op documented RULES §9. |
| FEAT-016 | done | High | Room lifecycle/netcode + client home/lobby | Home screen with create/join by 6-char room code (`/join/<CODE>`), private rooms, remove spectator mode, join-in-progress, close BUG-002/BUG-003 | orchestrator | Committed `741eb41`. Verified 2026-12-24: `npm test` 66 files/613 tests, lint, typecheck, build PASS; verifier PASS (`tests/feat016-verifier.test.ts` 26 tests) + reviewer APPROVE-after-fixes (locked→Room is full, options/code tests, lobby-only roster, seat sort, MAX_PLAYERS); live on port 2569: `smoke:m4` exit 0 (`aoiHidClientB: true`), SDK probe (6-char code `UDNS36`, joinById seated, no other sessionId in lobby JSON, joinOrCreate different room, squads rejected, bad code rejected, 11th join `room "UDNS36" is locked` → mapped to "Room is full"). Committing; accepted deviations: no Squads picker on Home until FEAT-017; Leave bound in `/test`; manual browser check residual. |
| BUG-010 | done | Critical | Client state projection + net/welcome timing | Creating/joining a room crashes the client on the first lobby state change (`state.players` undefined) and the `welcome` message is dropped before handlers register (`isSeated` stays false → empty UI) | orchestrator | Committed `7c4886d`. Verified 2026-12-24: `ClientState` view-filtered maps optional + guards in `findLocalPlayer`/`extractSnapshot`; server defers `welcome` to next fixed tick (`pendingWelcome`/`flushPendingWelcomes` with reconnect dedupe + per-client try/catch) and client registers handlers synchronously (renderer created before join) with `isSeated = true` + immediate username/loadout send. `npm test` 72 files/711 tests, lint, typecheck, build PASS; verifier `tests/bug010-verifier.test.ts` 10 tests + `tests/bug010-flush-wiring.test.ts`; live: `smoke:m4` exit 0, welcome received with handler registered after `create()` and no SDK warning, lobby state (`players` undefined, `seats` 1) handled. Committing. |
| FEAT-017 | done | High | Sim teams + schema + client minimap/lobby | Squads mode: `teamCount` 2–5 chosen at creation, auto-balance, ally minimap positions, no friendly damage, team win / `last-team` end | orchestrator | Committed `656fd04`. Verified 2026-12-24: `npm test` 70 files/696 tests, lint, typecheck, build PASS; `tests/feat017-verifier.test.ts` 35 independent tests PASS; reviewer CHANGES_REQUIRED → all fixed (squads `squadsMode` end logic, unspawned ally visibility, client hygiene, stale error mapping); live on port 2569: `smoke:m4` exit 0 + squads SDK probe (4 clients, teams 0/1/0/1, own-team-only allies, `invalid_team_count`). Committing; residual: manual browser check of squad UI visuals. |
| FEAT-018 | done | High | Room lifecycle/netcode + lobby UI | Lobby owner (creator, transfers on disconnect), owner-only in-lobby mode/teamCount settings, owner Start Game button with 5 s countdown; remove auto-start/min-player rules; Home create defaults to FFA | orchestrator | Committed `0006f3a`. Verified 2026-12-24: `npm test` 73 files/748 tests, lint, typecheck, build PASS; verifier 100 targeted tests across `tests/feat018-020-verifier.test.ts` + updated bug010/feat016/feat017 verifier files PASS; reviewer no blocking findings (solo-owner reconnect nuance clarified in ADR/RULES); live port 2571 `smoke:m4` exit 0, `feat-001/002/003/feat008` ok, `bug008-baseline` arena/test exit 0, new `scripts/qa/feat018-online.mjs` ok (3 clients: seatKey privacy, owner-only options/start, team select A/B→0 C→1 with team 2 empty, ownership transfer, start stays playing). Residual: README permission-blocked, manual browser check. |
| FEAT-019 | done | High | Client lobby + room teams | Squads lobby 2–5 colour-coded team boxes with nametags and per-box Join button; manual team selection (`select-team`) in waiting/countdown; no team size cap, empty teams allowed; join auto-balance unchanged | orchestrator | Committed `0006f3a`. Verified 2026-12-24: same full gate + verifier/client tests; `select-team` server/roster/UI wired; live probe moved A/B to team 0 and C to team 1 leaving team 2 empty (start stays playing with 2 live teams). Residuals: manual browser visual check of team boxes/colours; single-occupied-team Squads start immediately ends as `last-team` per RULES §8.3 (existing win condition; two-live-team start validated live). |
| FEAT-020 | done | Medium | Sim stone drops + client HUD | Drop Philosopher's Stone pieces button (`drop-stone`) for teammates to consolidate; drops all carried pieces with self-pickup guard, cancels Ascension, win condition unchanged | orchestrator | Committed `0006f3a`. Verified 2026-12-24: same full gate; verifier independent World/room/HUD/guard/ascension/not-a-cast tests PASS; reviewer no blocking findings on `World.dropCarriedStonesVoluntary`; live probe sends `drop-stone` no-op safely. Residual: manual browser click/visibility check. |
| FEAT-021 | done | Medium | Deployment config / client net URL / docs | Configure Cloudflare Pages static client deployment and verify WebSocket URL env override | orchestrator | Committed `ade0c2b`. Client already reads `import.meta.env.VITE_SERVER_URL` (`main.ts:96`) via `resolveServerUrl`; added `_redirects`, `.node-version` (`22.12.0`), `.env.example`, README Pages runbook, `ImportMetaEnv` typing. Verifier PASS: 73 files/748 tests, lint/typecheck/build, env build embeds `wss://example.test` (gone on clean rebuild), `dist/_redirects` present, preview `/`, `/test`, `/join/ABC123` 200. Residual: actual Pages deploy + live WSS server host external. |
| BUG-011 | done | High | Cloudflare deployment config | Cloudflare Workers deploy fails: `_redirects` `/* /index.html 200` rejected as infinite loop (error 100324) | orchestrator | Committed `52008ee`. Removed `packages/client/public/_redirects`; `wrangler.jsonc` `assets.not_found_handling: "single-page-application"`; `.node-version` 22.15.1; README Workers Static Assets runbook. Verifier PASS: 73 files/748 tests, lint/typecheck/build, dist has no `_redirects`, `wrangler deploy --dry-run` exit 0 (24 assets, no 100324). Residual: actual deploy external. |
| BUG-012 | done | Medium | Room/match lifecycle + schema projection + client render | Leftover in-flight objects (projectiles, trail, fields, runes/drops, walls, etc.) stay rendered as static objects after a round ends and across consecutive matches in the same room | orchestrator | Committed `1feeb8f`. Reported 2026-12-24 by user (`next-changes.txt`). REPRODUCED: `tests/bug012-verifier.test.ts` 2/2 failing on baseline. Fix: per-view schema removal for all 13 schema maps in `clearEntitySchemas`, keep existing views in `resetToLobby`, `World.clearTransientEntities()` called from `finishMatch` (all transient sim types + archon warning/pings; `unsealedSanctums` retained), client interpolation clear on `playing/overtime→ended` and `ended→waiting`; two FEAT-016 view-swap expectations + two BUG-003 drop-capture tests updated. Reviewer APPROVE_WITH_NOTES dispositioned (H1 same-interval `resetToLobby→startMatch` test passes on `.clear()` variant; H2 internal-only runePool ghost state + stones no longer flip sealed; M1 archon warning cleared; M3 covered by `tests/bug012-hardening.test.ts`). Verifier PASS after final fix: 12 targeted files/175 tests + `tests/bug012-hardening.test.ts` 2 tests, `npm test` 75 files/752 tests, lint/typecheck/build, online `smoke:m4` exit 0 (`aoiHidClientB: true`). Residual: client `handleState` interpolation clear code-inspected (no headless DOM test); runePool internal `ground` ghost state during ended (no wire/gameplay effect); drops intentionally cleared at match end (user ruling). |
| FEAT-022 | done | Low | Client UI + docs | Remove game name from map HUD; rename game to "Spellrune" on home screen, `<title>`/meta, README, and server log | orchestrator | Committed `ae2dfd0`. Implementer: 4 files (`index.html`, `style.css`, `README.md`, `server/src/index.ts`). Verifier PASS: HUD contains only `#status`, home `<h1>Spellrune</h1>`, title/meta/README/server log renamed, 0 `Philosopher's Stone Arena`/`Spellrune arena` matches in those files, in-game "Philosopher's Stone" terminology preserved; `npm test` 75 files/752 tests, lint/typecheck/build, online `smoke:m4` exit 0. Residual: manual browser visual check of status pill alignment. |

## BUG-012 — Leftover in-flight objects stay rendered after match end and across consecutive matches

- **Status:** done (`1feeb8f`)
- **Severity:** Medium
- **Primary subsystem:** `packages/server/src/room/ArenaRoom.ts` (`clearEntitySchemas`, `finishMatch`, `resetToLobby`, `startMatch`, schema view projection)
- **Secondary subsystem:** `packages/client/src/net/state.ts` (`InterpolationBuffer`, snapshot sampling) + `packages/client/src/main.ts` / `render/scene.ts` (stale visuals)
- **Reported:** 2026-12-24 by user (also `next-changes.txt` line 23)

**Symptom**

When a room is reused for consecutive games, in-flight objects present at the end of a match are not removed. Clients keep rendering shots (projectiles), arcane trails, AoE fields/blasts, ground runes/drops, walls, etc. as frozen static objects without effects, including into the next match. During the `ended` result hold the frozen world entities are still synced/rendered.

**Expected behavior**

Per `docs/RULES.md` §1 (match phases) and §8.1 (`After end`: gameplay freezes, result held 20 s, then rematch resets to `waiting`: pool and map state recreated) and §4.11 (`Runic Wall` removed on match end), all transient world objects (projectiles, mob projectiles, hooks, fuses, walls, ground drops, puddles, cinder fields/blasts, stomp pulses) must disappear once a round finishes and must never carry over into a subsequent match in the same room. Client render state must not retain stale entities from previous rounds.

**Suspected root cause (to confirm with reproduction)**

1. `ArenaRoom.clearEntitySchemas()` calls `.clear()` on every entity `MapSchema` without removing each schema from every seat's `StateView` first (unlike `syncMap` / `removeSeat`, which call `removeSchemaFromAllViews`). In Colyseus schema v5, filtered-map `clear()` and/or view swap can leave the client without DELETE ops.
2. `resetToLobby()` clears schemas and then replaces each client's `view` with a fresh `StateView` before the next patch broadcast, discarding pending per-view deletions.
3. `finishMatch()` sets `roomPhase = 'ended'` and freezes the world; transient entities remain in the world/state (and client) during the 20 s result hold.
4. Client `InterpolationBuffer` keeps old snapshots and `main.ts` does not clear interpolation/predictor on `ended`/`waiting` transition.

**Acceptance criteria**

- [x] Failing regression test exists on the current build (verifier, `tests/bug012-verifier.test.ts`) proving a real per-client StateView patch stream still contains old entities after match end/reset (and/or client visuals remain) before the fix.
- [x] After `finishMatch`/match end, transient world objects are cleared from the server world/synced state and are deleted from every client's view (projectiles, mobProjectiles, hooks, fuses, walls, drops, puddles, cinderFields, cinderBlasts, stompPulses).
- [x] `resetToLobby` + next `startMatch` leaves no stale client entities; views remain consistent for connected seats; no regression to join/drop/reconnect/rematch behavior.
- [x] Client clears interpolation/prediction/render state on round end / return to lobby so no frozen objects render during `ended` or the next match.
- [x] Targeted + full test suite, lint, typecheck, build pass; reviewer approves server room/client diff; committed through release gate.

**Not in scope**

Changing gameplay rules, match result hold duration, rematch seat semantics, balance/tuning, or unrelated HUD/lobby behavior.

**Handoffs**

| Date | Worker | Scope | Outcome | Evidence |
| :--- | :--- | :--- | :--- | :--- |
| 2026-12-24 | orchestrator | Triage + root-cause hypotheses | reproducing; brief dispatched to verifier | This ticket |
| 2026-12-24 | verifier | Reproduction test `tests/bug012-verifier.test.ts` | REPRODUCED: 2/2 fail on current build; decoded client `projectiles` size 1 after `finishMatch`+`syncState` and size 1 after `resetToLobby`+`syncState` (expected 0); drops/walls assertions not reached. Confirms missing per-view DELETEs + view swap + unpruned ended world | `npx vitest run tests/bug012-verifier.test.ts` |
| 2026-12-24 | orchestrator | Fix brief to implementer | in-progress; scope: `ArenaRoom.ts`, `World.ts`, `main.ts`/`state.ts`, plus the two FEAT-016 tests that assert the old view-replacement detail | This ticket |
| 2026-12-24 | implementer | Implement BUG-012 fix | DONE: `ArenaRoom.clearEntitySchemas` removes every schema from all views before clearing; `resetToLobby` keeps existing views; `finishMatch` calls new `World.clearTransientEntities()`; client clears interpolation on round-end/lobby transitions; updated two FEAT-016 view expectations and two BUG-003 drop-capture tests for match-end cleanup. `tests/bug012-verifier.test.ts` 2/2 PASS; `npm test` 74 files/750 tests, lint/typecheck/build PASS; no commit | `ArenaRoom.ts`, `World.ts`, `main.ts`, `tests/feat016-lifecycle.test.ts`, `tests/feat016-verifier.test.ts` |
| 2026-12-24 | orchestrator | Post-fix verification dispatch | verifying; independent verifier + reviewer launched | This ticket |
| 2026-12-24 | verifier | Independent post-fix verification | PASS: `tests/bug012-verifier.test.ts` 2/2 unmodified, 11 related files/173 tests, full 74 files/750 tests, lint/typecheck/build; residual gaps: all transient types + same-interval race not yet covered | Verifier report |
| 2026-12-24 | reviewer | High-risk diff review | APPROVE_WITH_NOTES: H1 `.clear()` after per-view DELETE with same-patch `resetToLobby→startMatch`; H2 runePool ghost state + stone flip via `unsealedSanctums`; M1 `pve.archonWarned`/pings persisted into ended; M3 thin coverage; L1/L2 client/transition notes | Reviewer report |
| 2026-12-24 | implementer | Reviewer-note hardening | DONE: removed `unsealedSanctums.clear()`; added `tests/bug012-hardening.test.ts` (all 11 transient types + ghostCasts in decoded A/B + server maps; same-interval `resetToLobby→startMatch` race passes on `.clear()` variant; later removed duplicate/missing `playerSchemas.clear()` typo observed by verifier); `npm test` 75 files/752 tests, lint/typecheck/build PASS | `World.ts`, `tests/bug012-hardening.test.ts`, `ArenaRoom.ts` |
| 2026-12-24 | implementer | Reviewer M1 cleanup | DONE: `clearTransientEntities()` resets `pve.archonWarned` and `pings` (ended banner cannot retain "ARCHON INCOMING"); hardening test asserts state+wire `archonWarning === false`, `pings.length === 0`, `unsealedSanctums` retained | `World.ts`, `tests/bug012-hardening.test.ts` |
| 2026-12-24 | implementer | Fix `playerSchemas.clear()` regression | DONE: restored `playerSchemas.clear()` first in `clearEntitySchemas()` and removed duplicate `allySchemas.clear()`; 13 internal + 13 state maps each cleared once; hardening test asserts `playerSchemas`/`allySchemas`/`mobProjectileSchemas` empty after reset; targeted 4/4, full 75/752, lint/typecheck/build PASS | `ArenaRoom.ts`, `tests/bug012-hardening.test.ts` |
| 2026-12-24 | verifier | Final independent verification + re-check | PASS: BUG-012 both tickets PASS; 12 targeted files/175 tests; full 75 files/752 tests; lint/typecheck/build; re-check after `playerSchemas.clear()` fix: 2 files/4 tests + full 75/752 + lint/typecheck/build; `tests/bug012-verifier.test.ts` untouched | Verifier reports |
| 2026-12-24 | orchestrator | Release gate | PASS: full gate + online `smoke:m4` with `ARENA_MIN_PLAYERS=2 ARENA_COUNTDOWN_SECONDS=0.5` exit 0 (`roomId` created, `phase: playing`, `aoiHidClientB: true`); diff scope checked; committing | This ticket |
| 2026-12-24 | orchestrator | Commit BUG-012 | Committed `1feeb8f` (`fix(sim): clear transient entities on match end and rematch (BUG-012)`) — 8 files, +899/−24; includes `tests/bug012-verifier.test.ts` + `tests/bug012-hardening.test.ts`; excludes user `next-changes.txt` | Git commit |

## FEAT-022 — Remove game name from map HUD and rename game to Spellrune

- **Status:** done (`ae2dfd0`)
- **Severity:** Low
- **Primary subsystem:** `packages/client/index.html`, `packages/client/src/style.css` (only if needed for status alignment)
- **Secondary subsystem:** `README.md`, `packages/server/src/index.ts` log line
- **Reported:** 2026-12-24 by user

**Requested behavior**

1. Remove the game name from the in-match HUD (currently eyebrow `Spellrune` + heading `Philosopher's Stone Arena` in `.hud--top`); keep the connection/status pill.
2. Rename the game to just `Spellrune`: home screen shows `Spellrune` (no `Philosopher's Stone Arena`), `<title>` and meta description use `Spellrune`, README title uses `Spellrune`, server startup log says `Spellrune`.
3. No gameplay, layout, or input changes.

**Acceptance criteria**

- [x] `index.html` HUD top no longer shows any game-name heading/eyebrow; `#status` remains visible and right-aligned.
- [x] Home screen heading is `Spellrune`; no `Philosopher's Stone Arena` remains in `index.html`.
- [x] `<title>`/meta description, `README.md` title, and server startup log renamed to `Spellrune`.
- [x] `npm test`, lint, typecheck, build pass; verifier inspects rendered HTML/static strings and screenshot-free layout check; residual manual browser check noted.

**Not in scope**

Package names, design docs (`plan.md`/`Architecture.md`/`Description.md`), in-game terminology "Philosopher's Stone" item/rune names, rules/tuning changes.

**Handoffs**

| Date | Worker | Scope | Outcome | Evidence |
| :--- | :--- | :--- | :--- | :--- |
| 2026-12-24 | orchestrator | Triage + brief | in-progress; dispatched to implementer | This ticket |
| 2026-12-24 | implementer | Rename HUD/home/title/meta/README/server log | DONE: 4 files changed; `npm test` 73 files/748 tests, lint/typecheck/build PASS; targeted verifier tests 129 PASS; no commit | `index.html`, `style.css`, `README.md`, `server/src/index.ts` |
| 2026-12-24 | verifier | Independent verification | PASS: `.hud--top` only `#status`; `.hud--top .status { margin-left: auto; }`; home `<h1>Spellrune</h1>`; title/meta/README/server log renamed; grep 0 `Philosopher's Stone Arena`/`Spellrune arena` in touched files; in-game "Philosopher's Stone" terminology preserved; full 75 files/752 tests + lint/typecheck/build PASS. Residual: manual browser visual check | Verifier report |
| 2026-12-24 | orchestrator | Release gate + commit | PASS: online `smoke:m4` exit 0; committed `ae2dfd0` (`feat(ui): rename game to Spellrune and remove HUD game name (FEAT-022)`) | Git commit |

## BUG-007 — Cross-system soak test exceeds default 5 s timeout under full parallel Vitest load

- **Status:** done (`8b94c90`)
- **Severity:** Low
- **Primary subsystem:** `tests/soak.test.ts`
- **Evidence:** `npm test` failed `tests/soak.test.ts` at ~5.3 s under full parallel load (solo ~2–3 s). Fix adds explicit `15_000` ms per-test timeout; assertions/workload unchanged. Verifier PASS: 2 consecutive full runs all tests PASS, solo soak PASS, lint/typecheck/build PASS.

## FEAT-005 — npm command to deploy the game playable on the local network via the host's local IP

- **Status:** done (`eae4bbc`)
- **Severity:** Medium
- **Primary subsystem:** `package.json`, `packages/client/src/net/serverUrl.ts`, `packages/client/src/main.ts`
- **Secondary subsystem:** `packages/server/src/index.ts` (listen error exit), `README.md`
- **Reported:** 2026-12-20 by user; slimmed 2026-12-21 after user asked to drop the oversized FEAT-005 commit and use the simplest path (option 1).

**Requested behavior**

Add one npm command (`npm run deploy`) that builds and hosts the game for local-network play using the host's local IP. Keep the implementation small: use Vite preview for static hosting instead of a custom HTTP server; keep only the essential client server-URL fix, a minimal server listen-error exit fix, and focused tests/docs.

**Acceptance criteria**

- [x] Client resolves default server URL as `ws(s)://<location.hostname>:2567` (`wss` on HTTPS) when `VITE_SERVER_URL` is unset, preserving explicit override and localhost behavior; focused pure helper tests.
- [x] Root `npm run deploy` builds all packages then runs the built Colyseus server and `vite preview --host 0.0.0.0` (default port 4173) via `concurrently -k`, so LAN devices can open the printed Network URL (`http://<lan-ip>:4173`) and `/test` serves the SPA; Ctrl+C stops both.
- [x] Server listen failure (e.g. `EADDRINUSE`) logs and exits 1 instead of hanging, for direct and deploy runs.
- [x] README adds the command row and short local-network section (LAN URL, `/test`, firewall note, env pass-through, `VITE_SERVER_URL`/port caveats, Ctrl+C).
- [x] Full `npm test`, lint, typecheck, build, `smoke:m4`, and live LAN HTTP `/` + `/test` + WS join via `ws://<lan-ip>:2567` pass; no custom static-host script, no large QA harness.

**Not in scope**

Custom static HTTP server/banner/security hardening, LAN IP detection script, large QA harness; changing game rules, server/client ports, or Vite dev behavior.

**Handoffs**

| Date | Worker | Scope | Outcome | Evidence |
| :--- | :--- | :--- | :--- | :--- |
| 2026-12-21 | orchestrator | Re-triage slim plan (option 1) | ready; oversized commit dropped from history; agent config and BUG-007 retained | This ticket |
| 2026-12-21 | implementer | Slim client URL helper, server listen-error exit, deploy script, tests | DONE: 8 tests; full suite 35 files/275 tests; lint/typecheck/build PASS; separate server/preview live checks PASS (preview prints Network URL, `/test` 200); leftover preview process cleaned by orchestrator | `packages/client/src/net/serverUrl.ts`, `serverUrl.test.ts`, `main.ts`, `packages/server/src/index.ts`, `package.json` |
| 2026-12-21 | orchestrator | README slim local-network docs | UPDATED: command row + short Local network play section | `README.md` |
| 2026-12-21 | verifier | Independent slim FEAT-005 verification | PASS: 35 files/275 tests, lint/typecheck/build PASS; live `npm run deploy` on LAN 192.168.100.2: Network URL `http://192.168.100.2:4173`, `/` + asset + `/test` 200, `0.0.0.0:4173/2567`, two SDK clients playing over `ws://192.168.100.2:2567` in 592 ms, `smoke:m4` PASS, tree-kill freed ports/0 orphans; EADDRINUSE exits 1 in 1.1 s; README accurate. Cleanup: orchestrator killed leftover blocker PID/temp files | Verifier report |
| 2026-12-21 | reviewer | Read-only slim FEAT-005 review | APPROVE: no substantive findings; optional Low note on whitespace-only `VITE_SERVER_URL` (non-blocking); residual: interactive Ctrl+C/2nd device, env pass-through `ARENA_MIN_PLAYERS` not discriminated from default | Reviewer report |
| 2026-12-21 | orchestrator | Release gate | PASS: 35 files/275 tests, lint, typecheck, build, `smoke:m4` (server stopped, port free), live `npm run deploy` evidence above; clean expected-files diff; no custom server/QA harness | This ticket |
| 2026-12-21 | orchestrator | Commit FEAT-005 | Committed `eae4bbc` (`feat(deploy): add npm run deploy for local network play (FEAT-005)`); slim 7 files +192/−6 | Git commit |

### BUG-001 — Projectile display feels slightly laggy in multiplayer playtest

- **Status:** done — closed as covered by/duplicate of BUG-008 (`ec68382`)
- **Severity:** Medium (unverified — to be confirmed by measurement)
- **Primary subsystem:** Client/render + network interpolation and/or projectile sync timing
- **Secondary subsystem:** Server patch/projectile stepping (only if measurement shows server-side delay)
- **Reported:** 2026-12-17 from user multiplayer playtest ("projectiles seems a little bit laggy, but just a little bit, it is playable")

**Symptom**

During a real multiplayer playtest, projectiles appear slightly delayed or less responsive than expected. The game remains playable; no hard desync or missing-projectile report. This is a subjective observation and has not yet been measured.

**Expected behavior**

Projectile motion and cast feedback should appear smooth and responsive at normal playable latency, consistent with `plan.md` §5 (immediate local cast VFX, authoritative server projectile trajectory, 100 ms remote snapshot interpolation; 30 Hz simulation, 20 Hz state patches). The verification target is a reproducible latency metric, not merely a lower interpolation constant.

**Acceptance criteria**

- [ ] Define a measurable scenario and metric (e.g., input-to-visible-cast/projectile latency, RTT/jitter settings, client render sampling; separate server tick/patch delay from client display delay).
- [ ] Capture a reproducible baseline on the current build with the existing online smoke / a QA script (`scripts/qa/` may be added).
- [ ] Determine whether the observation is client interpolation/rendering, input-to-send timing, state patch cadence, or expected network latency; report evidence before changing behavior.
- [ ] Any fix includes before/after numbers on the same scenario and passes full regression checks, including two-client AOI smoke.
- [ ] If the measurement shows behavior is within expected bounds, document that conclusion and close as not-a-defect/no-change rather than applying a guess.

**Initial hypotheses to rule in/out with measurement**

1. Remote projectile interpolation delay (`INTERPOLATION_DELAY_SEC = 0.1`) plus patch cadence makes projectile motion visibly trail the server/hit feedback.
2. The local player's immediate cast VFX vs. authoritative projectile spawn timing differs, so feedback feels slightly late.
3. Input sampling/sending or frame accumulation adds latency on the client path.
4. Server patch timing/projectile cadence or AOI entry timing adds visible delay (less likely if local casting only).
5. Visual smoothness rather than true latency (e.g., low-rate patch interpolation) is the perceived issue.

**Not in scope for this ticket**

Changing gameplay rules, projectile speeds, or the interpolation constant without baseline evidence; adding new game features.

**Handoffs**

| Date | Worker | Scope | Outcome | Evidence |
| :--- | :--- | :--- | :--- | :--- |
| — | — | Pending triage | — | — |

Ticket structure reference: `.opencode/skills/bug-triage/references/ticket-template.md`.

## FEAT-001 — Pre-match loadout screen reused as death/revive screen

- **Status:** done (`5f7ba42`)
- **Severity:** High
- **Primary subsystem:** Client UI (`packages/client/src/main.ts`, `index.html`, `style.css`) + protocol (`packages/shared/src/protocol.ts`)
- **Secondary subsystem:** Room/session projection (`ArenaRoom.ts`, `ArenaState.ts`), respawn rules (`World.ts`, `docs/RULES.md` §3.2/§3.4)
- **Reported:** 2026-12-17 by user

**Symptom**

When a player joins a match there is no way to choose LMB/RMB spells; the server always starts players with the defaults. There is also no death overlay and no explicit revive action; dead players only see "Respawning…" in the HUD while the server auto-respawns them at the timer.

**Requested behavior**

One reusable pre-match/death overlay screen:

- Username input at the centre.
- LMB spell selector as a 2×2 grid on the middle left; RMB spell selector as a 2×2 grid on the middle right (the 4 LMB and 4 RMB spells from `packages/shared/src/spells.ts`).
- Current equipped runes shown below the selectors.
- Revive button below the runes; while the player has a death cooldown the button is disabled and shows the remaining cooldown.

**Spec references and conflicts**

- `docs/RULES.md` §2.1 [DEFAULT D1] already allows seated players to pick a loadout during `waiting`/`countdown` with invalid/missing picks defaulting to `arcane-bolt` + `runic-wall`; the room currently does not collect or apply a pick.
- `docs/RULES.md` §2.1 says the loadout is fixed for the match. Allowing selector changes on the death screen would change that rule.
- `docs/RULES.md` §3.2/§3.4 currently says a dead connected player respawns automatically when the timer elapses. A revive button that enables after the cooldown implies manual revive, which changes that rule.
- No username concept exists in the codebase/protocol/schema; its persistence and visibility scope are undefined.

**Owner rulings (2026-12-17)**

1. **Manual revive after cooldown** — the death timer is a cooldown; the revive button is disabled and shows the remaining cooldown, then enables at 0 and respawns only on click. `docs/RULES.md` §3.2/§3.4 must be updated accordingly.
2. **Spell selection is no longer locked through the match** — after death the player may change LMB/RMB spells on the death screen; the new loadout applies on revive. `docs/RULES.md` §2.1 fixed-loadout wording must be updated.
3. **Username** — input position is required on the screen now; it has no gameplay use yet but will later be used for kills etc. Persist/sync it so it is available for future display.
4. **Revive = enter/spawn into the match** — the same button is the initial "spawn into the map" action on first entry and the revive action after death.

**Owner ruling #4 (2026-12-17): option A confirmed**

- During `waiting`/`countdown` the pre-match overlay is shown with the spawn button disabled ("waiting for match to start"). When the match enters `playing`, the button enables as the first-spawn action (no cooldown, safe spawn + normal 2.0 s protection). Seated players start `playing` unspawned: they count as a live seat, are not targetable/active in the arena or spawn scoring, and may still change username/loadout. The same button becomes the cooldown-gated Revive button after death.

**Spec updated**

- `docs/RULES.md`: §0 live-seat definition, §2.1 loadout (editable pre-match or while dead, locked while alive), §3.2 manual revive cooldown, §3.4 revive on request, new §3.5 first spawn/unspawned state, §8.1/§8.2 lifecycle/reconnect, §9 out-of-band client messages.
- `docs/TUNING.md`: `RESPAWN_TIMER_MODE`, `FIRST_SPAWN_COOLDOWN_SEC`, `USERNAME_MAX_LENGTH = 20`, revive cooldown notes.

**Acceptance criteria**

- [x] Server validates and stores seated players' loadout picks during `waiting`/`countdown`; defaults apply when missing/invalid (per-slot). Verified by World tests, protocol tests, and `scripts/qa/feat-001-online.mjs`.
- [x] Reusable overlay matches the requested layout and is shown pre-match and while dead, without leaking gameplay input. Reviewer inspected client code/CSS/input isolation; manual browser check remains a residual risk (no browser automation in repo).
- [x] Death screen shows remaining equipped runes from authoritative state and a cooldown-disabled revive button with remaining cooldown label.
- [x] Rule changes documented in `docs/RULES.md`/`docs/TUNING.md` with headless tests (`spawnRevive.test.ts`, `world.test.ts`, `stone.test.ts`).
- [x] `npm test` (21 files / 155 tests), `npm run lint`, `npm run typecheck`, `npm run build`; online `smoke:m4` + `feat-001-online.mjs` PASS; reviewer APPROVE (client username-typing fix re-approved).

**Handoffs**

| Date | Worker | Scope | Outcome | Evidence |
| :--- | :--- | :--- | :--- | :--- |
| 2026-12-17 | orchestrator | Triage | needs-decision; owner rulings obtained; docs updated | This ticket |
| 2026-12-17 | implementer | Cross-layer implementation of overlay/protocol/manual revive/first spawn | First pass complete; 133 tests, lint, typecheck, build pass; follow-up corrections requested | 16 files changed; worktree diff |
| 2026-12-17 | implementer | Follow-up: overlay sync on reconnect, sanitizer comment hygiene | DONE; 133 tests, lint, typecheck, build pass | Implementer report |
| 2026-12-17 | reviewer | Read-only review of FEAT-001 diff | CHANGES_REQUIRED (client username space bug); server/protocol/overlay otherwise clean; 2 pre-existing lifecycle issues split into BUG-002/BUG-003; welcome ordering verified safe | Reviewer reports |
| 2026-12-17 | implementer | Fix username input trimming-on-keystroke | DONE; shared `sanitizeUsernameInput`, blur normalization, 3 focused tests; 155 tests/lint/typecheck/build pass | `packages/client/src/net/username.test.ts` |
| 2026-12-17 | reviewer | Re-review username-typing fix | APPROVE (no substantive findings) | Reviewer report |
| 2026-12-17 | verifier | Independent headless tests for FEAT-001 | PASS: `spawnRevive.test.ts` (11) + `tests/protocolFeat001.test.ts` (8); 155 tests, lint, typecheck, build pass | Verifier report |
| 2026-12-17 | verifier | Online smoke + SDK QA for FEAT-001 | PASS: `npm run smoke:m4` and `scripts/qa/feat-001-online.mjs` against live server (`MIN_PLAYERS=2`, countdown 0.5 s); `ok:true`, no AOI leak; server stopped | Verifier report |
| 2026-12-17 | orchestrator | Release gate | PASS: 155 tests, lint, typecheck, build, live smoke + QA script re-run locally; clean diff scan (no control bytes/temp files) | This ticket |
| 2026-12-17 | orchestrator | Commit FEAT-001 | Committed `5f7ba42` (`feat: add spawn/revive overlay with loadout selection (FEAT-001)`); residual manual browser UI check noted | Git commit |

## FEAT-002 — HUD layout with rune stack, spell boxes, cooldowns, and hover tooltips

- **Status:** done (`832927b`)
- **Severity:** Medium
- **Primary subsystem:** Client HUD (`packages/client/index.html`, `src/main.ts`, `src/style.css`, `src/render/scene.ts`, `src/net/state.ts`) + shared catalogs (`packages/shared/src/spells.ts`)
- **Secondary subsystem:** Server projection (`PlayerSim`/`PlayerSchema`/`ArenaRoom`) for spell cooldown timing
- **Reported:** 2026-12-17 by user

**Requested behavior**

1. HP + Stamina bars move to the left-bottom corner.
2. Above HP/Stamina: 4 rune slots stacked vertically ("one above the other") as square boxes, each with its 1–4 swap number in a corner; placeholder display ready for future rune glyphs; hovering a rune shows its name and description.
3. Ground rune hover: hovering a ground rune drop while the local player is in swap range (`WORLD.runeSwapRange` = 96 units, RULES §5) shows the same rune name/description tooltip.
4. LMB and RMB spells: two square boxes similar to rune boxes in the right-bottom corner; while a spell is on cooldown the box shows a charging/cooldown effect that clearly indicates it is not ready (dims/recharges proportionally and shows remaining time; disappears when ready). Cooldown state must come from authoritative server state (`lmbReadyAt`/`rmbReadyAt` + duration) so Mercury/other modifiers are reflected; no client-trusted rule changes.
5. The same tooltip style appears on the spell-select overlay (hover/focus a spell option shows spell name + description). Add spell descriptions to shared data catalogs since runes already have `description`; keep FEAT-001 overlay layout/behavior intact.
6. Preserve existing HUD info (status, minimap, banner, stones pips, overload/spectator/waiting states) and input isolation (clicking/hovering HUD boxes must not cast/move/dash/swap); tooltips must not intercept pointer events.

**Acceptance criteria**

- [x] Left-bottom HUD cluster: vertical 4 rune square boxes with 1–4 corner badges above the HP/Stamina bars; stones/status remain visible. Implemented; reviewer inspected HTML/CSS; manual browser layout check remains residual risk.
- [x] Right-bottom HUD cluster: LMB/RMB square boxes with labels/placeholders, tooltip content, and smooth cooldown charging/remaining-time visual driven by synced readyAt/duration. Verified online via `scripts/qa/feat-002-online.mjs` + helper tests.
- [x] Tooltips on HUD runes, overlay runes, overlay spell options, and ground runes within 96 units of the local player (same component/style); hidden when ineligible/overlay visible/dead. Pure helper tests + reviewer inspection; manual browser check residual risk.
- [x] Shared spell catalogs include descriptions; no gameplay/balance rule changes. Respawn now preserves running spell cooldowns per RULES §3.1/§2.5 (fixed during review).
- [x] Headless tests for new pure helpers/data (`hud.test.ts`, `hud-client.test.ts` 28, `cooldownProjection.test.ts`, `feat002-cooldown-projection.test.ts` 7); `npm test` 25 files/212 tests, lint, typecheck, build, online `smoke:m4` + `feat-001-online.mjs` + `feat-002-online.mjs` PASS; reviewer APPROVE after 5 fixes + tooltip edge fix.

**Handoffs**

| Date | Worker | Scope | Outcome | Evidence |
| :--- | :--- | :--- | :--- | :--- |
| 2026-12-17 | orchestrator | Triage / brief | ready; assumptions recorded (LMB/RMB side-by-side bottom-right; cooldown applies to spell boxes; rune tooltip in-range requires alive local player) | This ticket |
| 2026-12-17 | implementer | HUD layout, tooltips, cooldown projection | BLOCKED at step limit after spell descriptions only; remaining work split into Part A (data/helpers) + Part B (client HUD wiring) | Implementer handoff |
| 2026-12-17 | implementer | Part A: cooldown projection, client data path, pure helpers/tests | DONE; 176 tests, lint, typecheck, build pass | `ui/hud.ts`, `hud.test.ts`, `cooldownProjection.test.ts` |
| 2026-12-17 | implementer | Part B: HUD markup/CSS/main.ts wiring + tooltips + cooldown visuals + input guards | DONE after selector/pointer-events fix; 176 tests, lint, typecheck, build pass | `index.html`, `style.css`, `main.ts` |
| 2026-12-17 | verifier | Independent client helper + server projection tests | PASS: `tests/feat002-hud-client.test.ts` (28) + `tests/feat002-cooldown-projection.test.ts` (7); 211 tests initially | Verifier reports |
| 2026-12-17 | reviewer | Read-only review FEAT-002 | CHANGES_REQUIRED: respawn cooldown reset vs RULES §3.1; HUD pointer-events dead zone; HUD focus locks keyboard; authoritative ground-rune range; stationary tooltip refresh | Reviewer report |
| 2026-12-17 | implementer | Review fixes | DONE: respawn preserves running spell cooldowns/durations + tests updated; pointer-events narrowed; keydown guard narrowed + preventPointerFocus; authoritative range; tooltip refresh + low edge fix; 212 tests/lint/typecheck/build pass | Implementer reports |
| 2026-12-17 | reviewer | Re-review fixes | APPROVE (5 findings resolved; one Low tooltip edge noted then fixed) | Reviewer report |
| 2026-12-17 | verifier | Final gate + online QA | PASS: 212 tests, lint, typecheck, build; `smoke:m4` + `scripts/qa/feat-002-online.mjs` (`ok:true`, cooldown schema, AOI clean, port freed); also `feat-001-online.mjs` PASS | Verifier reports |
| 2026-12-17 | orchestrator | Release gate | PASS: local 212 tests, lint, typecheck, build, live smoke + feat-001/feat-002 QA, clean diff/control-byte scan | This ticket |
| 2026-12-17 | orchestrator | Commit FEAT-002 | Committed `832927b` (`feat(ui): redesign HUD with rune stack, spell cooldowns and tooltips (FEAT-002)`) | Git commit |

## BUG-002 — `resetToLobby` retains seats/seatOrder across rematch

- **Status:** done (`741eb41`, FEAT-016) — resolved per owner ruling 2026-12-23 (ADR-005).
- **Evidence:** `packages/server/src/room/ArenaRoom.ts` `resetToLobby` nulls `world` and replaces views but leaves `seats`/`seatOrder`; `tickRoom` can immediately satisfy `minPlayers` and start the next countdown. Conflicts with the former `docs/RULES.md` §8.1 ("seats cleared... they must seat again").
- **Ruling (2026-12-23):** connected players keep their seats and teams across rematch; seats of disconnected/reserved players are dropped at rematch; `RULES.md` §8.1 amended. FEAT-016 must verify: connected seats retained, reserved seats dropped, fresh world/pool, countdown logic applies.

## BUG-003 — Graceful `onLeave` during live match skips reconnect reservation

- **Status:** done (`741eb41`, FEAT-016) — resolved per owner ruling 2026-12-23 (ADR-005).
- **Evidence:** `ArenaRoom.onLeave` calls `removeSeat(sessionId, active)` which runs `disconnectPlayer` + `eliminatePlayer` immediately; `onDrop` uses the 60 s `allowReconnection` reservation. Verified: deliberate leave = death pipeline (one rune ground, remaining runes available, Stone dropped, Ascension cancelled) + immediate seat release, no `allowReconnection`; transport drop reserves the live seat 60 s, follow-up `onLeave` with `seat.dropped` is a no-op, expiry eliminates, reconnect restores (`tests/feat016-lifecycle.test.ts`, `tests/feat016-verifier.test.ts`).
- **Ruling (2026-12-23):** deliberate leave during `playing`/`overtime` is an immediate elimination (death pipeline + elimination, no reservation); an unexpected transport drop keeps the 60 s reconnect reservation. `RULES.md` §8.2 amended. FEAT-016 must verify both paths headlessly and in the online harness.

## BUG-004 — Hawk Eye rune does not zoom out the player screen

- **Status:** done (`c205ec1`)
- **Severity:** Medium
- **Primary subsystem:** Client/render camera (`packages/client/src/render/scene.ts`, `packages/client/src/main.ts`) + schema projection (`ArenaState.ts`, `ArenaRoom.ts`, client `net/state.ts`)
- **Secondary subsystem:** Client/state tests
- **Reported:** 2026-12-18 by user

**Symptom**

Equipping the Hawk Eye rune expands server-side AOI vision, but the local camera/render scale stays at the base 1600×900 design viewport, so the player's screen does not zoom out.

**Expected behavior**

Per `docs/RULES.md` §9/§10 and `docs/TUNING.md` §2/§6, Hawk Eye multiplies the camera rectangle and AOI radius by 1.25: camera world area 2000×1125 instead of 1600×900 (world render scale is `min(screenWidth / (1600 × visionMultiplier), screenHeight / (900 × visionMultiplier))`). Base `visionMultiplier` is 1; with Hawk Eye it is 1.25. Gameplay/hit logic is unchanged.

**Acceptance criteria**

- [x] Server projects the local player's authoritative `visionMultiplier` (already computed by `recomputeStats`) through `PlayerSchema` and client state.
- [x] Client renderer applies the multiplier to the world scale and `screenToWorld`; base gameplay remains unchanged when `visionMultiplier === 1`.
- [x] Regression test(s) prove the camera scale formula uses the multiplier and fails on the current build before the fix.
- [x] Targeted + full checks pass; online smoke passes if room/schema projection changes.

**Not in scope**

Changing Hawk Eye's 1.25 value or AOI scaling rule; changing camera follow/prediction; hit decisions (must never read client state).

**Handoffs**

| Date | Worker | Scope | Outcome | Evidence |
| :--- | :--- | :--- | :--- | :--- |
| 2026-12-18 | orchestrator | Triage | Ready; root cause identified in render + missing schema field | This ticket |
| 2026-12-18 | verifier | Reproduction: `cameraWorldScale` regression test | REPRODUCED (missing camera multiplier helper) | `packages/client/src/render/camera.test.ts` |
| 2026-12-18 | implementer | Camera scale helper + renderer wiring + schema/client projection | DONE; targeted test/lint/typecheck/build PASS | `camera.ts`, `scene.ts`, `main.ts`, `net/state.ts`, `ArenaState.ts`, `ArenaRoom.ts` |
| 2026-12-18 | verifier | Independent verification + AOI test | PASS: 5 camera tests + 3 projection/AOI tests; full 226 tests; reviewer low finding resolved | `tests/bug004-vision-projection.test.ts` |
| 2026-12-18 | reviewer | Read-only review (BUG-004/005) | APPROVE after BUG-005 boundary fix (BUG-004 clean; AOI coverage added) | Reviewer report |
| 2026-12-18 | orchestrator | Release gate | PASS: 29 files/226 tests, lint, typecheck, build; `smoke:m4`, `feat-001-online.mjs`, `feat-002-online.mjs` PASS | This ticket |

## BUG-005 — Astral Hook wall grapple teleports the caster

- **Status:** done (`f20ed56`)
- **Severity:** Medium
- **Primary subsystem:** Simulation/combat utility (`packages/server/src/combat/hookSystem.ts`, `packages/server/src/sim/World.ts`, `entities.ts`) + tuning (`packages/shared/src/constants.ts`)
- **Secondary subsystem:** `docs/RULES.md` §4.8 / `docs/TUNING.md` §5
- **Reported:** 2026-12-18 by user

**Symptom**

Casting Astral Hook at a wall moves the caster to the wall immediately on hook impact. The player wants the caster to travel quickly toward the wall, analogous to the hook pulling an enemy player at an acceptable speed.

**Expected behavior (owner ruling 2026-12-18)**

On wall/boundary/Runic Wall contact, the caster is pulled toward the existing grapple stop point (nearest open point 28 units from the wall face along the hook line) at the hook pull speed (800 u/s baseline; add an explicit tuning value) over simulation ticks using swept movement, stopping early at walls/other obstacles and stopping movement/dash input while being pulled. It must not teleport. The destination/clearance and all other Astral Hook rules stay unchanged. `docs/RULES.md` §4.8 and `docs/TUNING.md` §5 must be updated to match.

**Acceptance criteria**

- [x] Reproduction test fails on current build: immediately after hook impact the caster has not reached the wall; subsequent ticks move the caster at most the tuned speed per tick toward the destination; eventually reaches the configured clearance point.
- [x] Grapple state is cleared on arrival, blockage, death, disconnect, recall, and respawn; movement/dash are suppressed while grappled but casts/swaps remain allowed as with target pulls unless a rule says otherwise.
- [x] Existing Astral Hook enemy-pull, Counter cancel, and clearance behavior remain green.
- [x] Rules/tuning docs updated; regression + full checks pass; reviewer approval for simulation-core diff.

**Not in scope**

Changing enemy-player pull speed/duration/stop distance, hook flight speed/range, cooldown, or targeting; client rendering of the tether.

**Handoffs**

| Date | Worker | Scope | Outcome | Evidence |
| :--- | :--- | :--- | :--- | :--- |
| 2026-12-18 | orchestrator | Triage | Ready; root cause `grappleCaster` single-call displacement; owner ruling recorded | This ticket |
| 2026-12-18 | verifier | Reproduction: motion regression test | REPRODUCED: caster teleported to x=260 on impact tick vs expected x=0 | `tests/bug005-hook-grapple-motion.test.ts` |
| 2026-12-18 | implementer | Tick-based swept grapple pull + tuning key + seed/test/World/rmb wiring + docs | DONE; 13 targeted tests, full gate green | `World.ts`, `entities.ts`, `hookSystem.ts`, `rmb.ts`, `constants.ts`, RULES §4.8, TUNING §5 |
| 2026-12-18 | verifier | Correct post-arrival test timing + edge-case coverage | PASS: motion + edge cases (boundary clearance, Runic Wall, death/disconnect cleanup, cast allowed) 6 tests | `tests/bug005-grapple-edge-cases.test.ts` |
| 2026-12-18 | reviewer | Read-only review + re-review | CHANGES_REQUIRED (boundary normal outside arena; doc/test gaps) → fixed → APPROVE | Reviewer reports |
| 2026-12-18 | orchestrator | Release gate | PASS: 29 files/226 tests, lint, typecheck, build; `smoke:m4` + feat-001/feat-002 online QA PASS | This ticket |

## FEAT-003 — `/test` test room with free rune/spell editing and dummy enemy

- **Status:** done (`d5d3a0a`)
- **Severity:** Medium
- **Primary subsystem:** Client routing/UI (`packages/client/src/main.ts`, `index.html`, `style.css`) + protocol (`packages/shared/src/protocol.ts`) + server room (`packages/server/src/room/ArenaRoom.ts`, `index.ts`, projection)
- **Secondary subsystem:** QA script / tests
- **Reported:** 2026-12-18 by user

**Requested behavior**

A test room reachable at the client URL `/test`. There the user can freely change the active spells (LMB/RMB) and active runes (4 slots, any of the 22 runes or empty) at any time, without the normal alive/dead lock or pre-match wait, and a stationary dummy enemy is present in the room for casting/combat testing.

**Assumptions recorded by orchestrator**

1. `/test` is client-side routing in the existing Vite app: pathname `/test` (and `/test/`) joins a dedicated Colyseus room name (`TEST_ROOM_NAME`, e.g. `arena-test`); `/` behavior is unchanged.
2. Test room starts immediately and places the local player spawned/alive at a safe open position near the arena centre with a passive dummy enemy player entity (e.g. session id `__dummy__`, username `Dummy`, at a nearby open position) that does not move/attack and resets to full HP/home on death.
3. Changing LMB/RMB sends the existing `loadout` message and applies immediately in the test room (resetting that spell's cooldown for testing). A new validated `test-runes` message carries the 4-slot rune array; valid unique rune IDs (or null) apply immediately and recompute stats even while alive, bypassing normal pool/lock constraints only in the test room. Invalid/duplicate payloads are rejected.
4. Test room has no countdown, match end, overtime banner, elimination, or PvE interference (use the arena geometry with camps/sanctums removed for simulation); normal rooms reject `test-runes` and keep all current behavior.
5. A compact always-available panel in `/test` exposes LMB/RMB selectors and 4 rune selectors (Empty + all 22 runes), and its pointer/keyboard interaction does not leak gameplay input.
6. Test-only feature does not alter normal match rules; README and `docs/RULES.md`/`TUNING.md` document the test room and any test-only values.

**Acceptance criteria**

- [x] `/test` client route connects to the test room; normal `/` still connects to the normal arena room with unchanged behavior.
- [x] Join test room: player is immediately spawned/alive in `playing` state; dummy enemy is present/visible with HP and takes damage from player casts; dummy resets after death without ending/cluttering the room.
- [x] Spells can be changed while alive via UI and protocol; authoritative schema reflects the change and the next cast uses the new spell.
- [x] Runes can be set per slot (Empty/all 22, no duplicates) while alive via UI and `test-runes`; authoritative schema and stats reflect the change immediately (e.g. Hawk Eye visionMultiplier, Glass Archmage maxHp), and normal rooms reject the message.
- [x] Panel input isolation: interacting with panel/selects never casts/moves/dashes/swaps.
- [x] Headless tests for protocol/rune validation and client route/panel helpers; online SDK QA script proves test room join, dummy, loadout/runes messages; normal online smokes still pass; reviewer approves cross-layer diff.

**Not in scope**

Changing normal matchmaking/loadout locks in the arena room; save/persist test loadouts; spawning arbitrary enemies/bosses or map editing in the test room.

**Handoffs**

| Date | Worker | Scope | Outcome | Evidence |
| :--- | :--- | :--- | :--- | :--- |
| 2026-12-18 | orchestrator | Triage / brief | Ready; assumptions recorded; waiting on BUG-004/BUG-005 shared-file sequencing | This ticket |
| 2026-12-18 | implementer | Shared test room/protocol/World + test-mode server + client panel/routing/docs/tests (split across workers) | DONE; targeted 20 tests, lint/typecheck/build, 254 tests excluding pending BUG-006 repro; QA script added | `packages/shared/src/testRoom.ts`, `protocol.ts`, `World.ts`, `ArenaRoom.ts`, `index.ts`, client `main.ts`/`index.html`/`style.css`/`ui/testRoom.ts`, README, RULES §9 |
| 2026-12-18 | reviewer | Cross-layer review + re-review | CHANGES_REQUIRED (normal-room `options.test` leak; test rune validation/teardown; client stale overwrite) → fixed → APPROVE | Reviewer reports |
| 2026-12-18 | verifier | Headless + live SDK online QA + normal smoke | PASS: `tests` 20, full 254 excl. pending BUG-006; `node scripts/qa/feat-003-online.mjs` `ok:true` (dummy 1000→948, loadout/cooldown, runes validate/apply/clear); `npm run smoke:m4` PASS | Verifier reports |
| 2026-12-18 | orchestrator | Release gate | PASS: 34 files/267 tests, lint, typecheck, build; `smoke:m4` + feat-001/feat-002/feat-003 online QA PASS; committed `d5d3a0a` | This ticket |

## BUG-006 — Dash feels clunky / instant teleport instead of a fluid dash

- **Status:** done (`d5d3a0a`)
- **Severity:** Medium
- **Primary subsystem:** Simulation core (`packages/server/src/sim/World.ts`, `entities.ts`) + client prediction (`packages/client/src/net/prediction.ts`) + schema projection (`ArenaState.ts`, `ArenaRoom.ts`, client `net/state.ts`/`main.ts`)
- **Reported:** 2026-12-18 by user

**Symptom**

Dashing looks clunky, like an instant teleport: the player moves the full `dashDistance` in a single simulation tick, even though `docs/TUNING.md` §3 defines `dashDurationSec = 0.12` and derived dash speed `1833.33 u/s` (Long Dash `2566.67 u/s`, duration unchanged). `World.performDash` and `LocalPredictor` both apply the entire displacement in one tick, and prediction has no mid-dash state to replay/reconcile.

**Expected behavior**

A dash is a short continuous swept movement over `BASE_STATS.dashDurationSec` (0.12 s baseline, 3–4 ticks at 30 Hz) at `dashDistance / dashDurationSec`, with Long Dash raising distance/speed and keeping duration unchanged. Start-of-dash commits stamina/cooldown/respawn-protection cancellation exactly once; direction is locked at start (`move` input direction or aim fallback); walking input does not add to dash movement; collision and Phase Stride thin-wall/Runic Wall handling still satisfy RULES §4.7 anti-trap; casts/swaps remain available as before unless a rule rejects them. Client prediction/reconciliation stays in sync across the dash (no teleport or rubber-band), and remote rendering remains smooth. Update RULES/TUNING wording if needed (dash duration/tick movement) without changing baseline balance.

**Acceptance criteria**

- [x] Reproduction/measurement: one-tick dash no longer moves the full distance; after `ceil(dashDurationSec / SIM_DT_SEC)` ticks total displacement matches `dashDistance` (within tolerance), with per-tick displacement bounded by `dashDistance / dashDurationSec * SIM_DT_SEC + eps`.
- [x] Cooldown/stamina/Overload/respawn-protection cancellation still happen once at dash start; second dash during active dash/cooldown is rejected; direction locked; walking input during dash does not alter trajectory.
- [x] Phase Stride / anti-trap behavior, Long Dash, Efficient Dash, and collision tests still pass (update existing one-tick dash assertions to match the accepted duration semantics, without weakening them).
- [x] Client predictor reproduces the same per-tick dash motion and reconciles mid-dash without snapping/rubber-banding; server schema projection supplies any needed dash state.
- [x] Full tests/lint/typecheck/build and online smoke pass; reviewer approves cross-layer diff.

**Handoffs**

| Date | Worker | Scope | Outcome | Evidence |
| :--- | :--- | :--- | :--- | :--- |
| 2026-12-18 | orchestrator | Triage / brief | Ready; root cause one-tick full-distance `performDash`/`LocalPredictor`, TUNING §3 duration unused | This ticket |
| 2026-12-18 | verifier | Reproduction `tests/bug006-dash-motion.test.ts` | REPRODUCED: tick 1 moved 220 u vs expected ≤61.111 | `tests/bug006-dash-motion.test.ts` |
| 2026-12-18 | implementer | Server tick dash + schema/sync + client prediction/reconcile + docs/tests (split continuation) | DONE; 51+ targeted tests, lint/typecheck green | `World.ts`, `entities.ts`, `rmb.ts`, `ArenaState.ts`, `ArenaRoom.ts`, `prediction.ts`, `state.ts`, `main.ts`, RULES §2.5 |
| 2026-12-18 | reviewer | Review + re-review | CHANGES_REQUIRED (Phase Stride lurch, fractional move normalization, live dash speed) → fixed (bounded forward-edge exit + consumed distance, unit dash direction, locked `dashSpeed`); no remaining blocking finding on re-inspection | Reviewer reports |
| 2026-12-18 | verifier | Independent `tests/bug006-dash-integration.test.ts` + full targeted run | PASS: 7 files/65 tests; lint/typecheck/build PASS | Verifier report |
| 2026-12-18 | orchestrator | Release gate | PASS: 34 files/267 tests, lint, typecheck, build; `smoke:m4` + feat-001/feat-002/feat-003 online QA PASS; committed `d5d3a0a` | This ticket |

**Not in scope**

Changing `dashDistance`, `dashDurationSec`, costs, cooldowns, Long/Efficient Dash balance, respawn dash rules, or adding i-frames/afterimages.

## FEAT-004 — Make the map 25% smaller

- **Status:** done (`68db1fd`)
- **Severity:** Medium
- **Primary subsystem:** Shared map geometry (`packages/shared/src/mapData.ts`, `constants.ts`) + tuning/docs/tests
- **Reported:** 2026-12-18 by user

**Request**

"Make the map 25% smaller." Owner clarification: **each side of the triangle is 25% smaller**; also **redistribute the sanctums and pillars** with the map; and **move the wisp camps to the centers of the triangle sides** instead of near the corners.

**Owner ruling (2026-12-18)**

1. Triangle side length (and circumradius/inradius) is multiplied by **0.75** (linear dimension; area becomes 0.5625× current). Update `MAP_TARGET_AREA`/derivation, `ARENA_CIRCUMRADIUS` and all derived anchors so each side is 25% smaller than before.
2. Sanctums and central pillars are redistributed/rescaled proportionally with the smaller map (radial factors and relative dimensions maintained; scale linear structure radii/lengths/thicknesses by 0.75 around origin), so they do not stay at old absolute size/positions.
3. Wisp camp axes move from the vertex/corner axes to the **side-center/midpoint axes** (opposite each vertex, 120° apart), placed inward from the side midpoint with the same proportional margin so camp wisp spawns remain on open floor inside the arena.
4. Player/movement/projectile/spell tuning values stay unchanged; update `docs/TUNING.md` §2/§11 pacing values and map tests/map validation accordingly.

**Acceptance criteria**

- [x] Triangle bounds side length is 75% of the previous 9089.80 u (≈6817.35 u) and circumradius/inradius follow the 0.75 linear scale; map area becomes 56.25% of previous.
- [x] Sanctums and pillars scale/redistribute proportionally with the map; map validation (`validateMap`) passes.
- [x] Three wisp camps are centered on the three triangle-side/midpoint axes (not corner/vertex axes), inside the playable region with all mob spawns on open floor.
- [x] `docs/TUNING.md` §2/§11 (and docs/RULES if needed) updated to the new dimensions/pacing; tests updated without weakening, plus deterministic coverage for side length, sanctum/pillar scaling, and camp side-center placement.
- [x] Full tests/lint/typecheck/build and online smoke pass; reviewer approves map/lifecycle diff.

**Handoffs**

| Date | Worker | Scope | Outcome | Evidence |
| :--- | :--- | :--- | :--- | :--- |
| 2026-12-18 | orchestrator | Triage / owner ruling | Ready: side ×0.75 (R 5248→3936), proportional structure scaling, camps on side-midpoint axes | This ticket |
| 2026-12-18 | implementer | Map geometry + tests + TUNING §2/§11 + bug005 boundary test update | DONE; targeted 20 tests, lint/typecheck/build pass (only known BUG-006 repro red) | `mapData.ts`, `mapData.test.ts`, `docs/TUNING.md`, `tests/bug005-grapple-edge-cases.test.ts` |
| 2026-12-18 | verifier | Independent `tests/feat004-map-scale.test.ts` | PASS: 6 independent tests + map/bug005 tests 18; lint/typecheck pass; geometry/pacing verified | Verifier report |
| 2026-12-18 | reviewer | Read-only review | Provisional APPROVE, no blocking findings; low notes accepted (historical ADR baseline note, minimap scale, fixed sanctum marker) | Reviewer report |
| 2026-12-18 | orchestrator | Release gate | PASS: 34 files/267 tests, lint, typecheck, build; `smoke:m4` + feat-001/feat-002/feat-003 online QA PASS; committed `68db1fd` | This ticket |

**Not in scope**

Changing player, spell, projectile, rune, mob, camera/AOI, or match tuning values; changing the 8–10 seat rules or Sanctum count.

## BUG-008 — Playtest 1: game feels unresponsive, "like it is at 23 FPS"

- **Status:** done (`ec68382`)
- **Severity:** Medium (unverified — needs measurement)
- **Primary subsystem:** Client render loop (`packages/client/src/main.ts`, `render/scene.ts`, `style.css`) + presentation cadence (`net/state.ts`, `ArenaRoom` patch rate, interpolation delay)
- **Secondary subsystem:** Server simulation/patch cost, input queueing on slow frames
- **Reported:** 2026-12-21, user first playtest ("playable but feels and looks a little bit unresponsive, like it is at 23FPS")
- **Related:** BUG-001 (projectile display feels laggy) — may be the same root cause; close as duplicate if confirmed.

**Expected behavior**

Client render loop should hold smooth frame times on the playtest hardware, and input/cast/remote-motion presentation should feel responsive at the documented cadence (30 Hz sim, 20 Hz patches, 100 ms interpolation, `docs/TUNING.md` §1/§11). No gameplay values or network contract constants change without a measured baseline and owner ruling.

**Measurement plan (before any fix)**

1. Client frame time: sample Pixi ticker `deltaMS` p50/p95 plus per-frame cost of `renderer.update`, `drawMinimap`, `updateSpellBoxes`, ground-tooltip `elementFromPoint`; compare dev server vs `npm run deploy` preview build; note browser, device, DPR, resolution, player count, localhost vs LAN.
2. Input→visible path: measure client input tick → server process → patch → visible cast; separate local prediction (walk/dash) from authoritative objects (projectiles/extras at 20 Hz + 100 ms interpolation), and compare against BUG-001 metric.
3. Server cost: profile `World.step` + `syncState` per tick at 2 and 8–10 players; patch byte size/rate.
4. A/B toggles to isolate the bottleneck: disable `backdrop-filter` blur, throttle/disable minimap, disable per-frame HUD writes, cap DPR/antialias, render pooled sprites instead of per-frame `Graphics.clear()`.

**Baseline captured (2026-12-21, verifier; scripts `scripts/qa/bug008-world-bench.ts`, `bug008-baseline.mjs`, `bug008-client-devtools.md`)**

- `World.step` (real map, PvE active, held LMB, 60 warmup + 600 ticks × 3 seeds): 2 players 0.18 ms mean / 0.56 p95; 8 players 0.57 ms mean / 1.75 p95 / 2.84 p99 / 6.65 max vs 33.33 ms budget. Server simulation CPU is NOT the bottleneck.
- Live loopback server: sim tick 30.0 Hz, **state patches ~16.1 Hz (p50 interval 62.2–62.3 ms vs configured 50 ms)** in both 2-client test room and 8-client arena (raw WS frame timing); arena patch bytes p50 39 B / p95 109 B; `room.ping` 1 ms.
- Input→new local projectile visible in received state: p50 63.3 ms (test 2p) / 63.8 ms (arena 8p), p95 65.5 / 67.1, max 93.9 ms. Client then renders ALL projectiles (including own) from `latest.simulationTime − 100 ms` (`state.ts:322`), adding ~100 ms → own cast visible ≈160 ms+ at 1 ms RTT. Extras render at latest snapshot (no interpolation).
- Client per-frame work (static, browser A/B pending): every rAF clears/redraws all player/projectile/extra `Graphics`, redraws the 180×180 minimap, writes HUD DOM styles/text, calls `elementFromPoint` + `getBoundingClientRect`; `backdrop-filter: blur` on 7 HUD elements over the repainting WebGL canvas; ticker accumulator can batch `fixedTick()` on slow frames (input queue cap 4 merges). Pixi default resolution 1 (DPR likely 1×; confirm in browser).
- Remaining: run `scripts/qa/bug008-client-devtools.md` on the playtest machine for real frame-time p50/p95 and A/B (blur off, minimap hidden, DPR) — no browser automation in repo; LAN RTT/jitter and server syncState profiling not measured.

**Hypotheses (ranked by code evidence, to confirm with measurement)**

1. Per-frame client render cost: every ticker frame clears and re-tessellates every `Graphics` (players, projectiles, all extras), redraws the minimap 2D canvas, writes HUD DOM styles/text (`style.height`, `textContent`) and calls `document.elementFromPoint`; `backdrop-filter: blur` on HUD cards sits over the continuously repainting WebGL canvas; full-DPR antialiased canvas.
2. Slow client frames batch inputs: the accumulator loop can call `fixedTick()` multiple times in one slow render frame and exceed the 4-frame queue, merging/dropping input cadence and worsening the feel.
3. Presentation latency: remote players/projectiles sampled 100 ms in the past from 20 Hz patches; extras (mobs/puddles/walls/drops) jump at latest snapshot; no immediate local cast/explosion feedback, so casts appear after RTT + patch + interpolation.
4. Server tick/sync cost (less likely at current player counts).

**Acceptance criteria**

- [ ] Reproducible baseline recorded (scenario, commands/script, hardware/browser, numbers, hotspots) before code changes.
- [ ] Fix targets the measured bottleneck(s) with before/after numbers on the same scenario; no speculative game-rule/tuning changes.
- [ ] Full tests/lint/typecheck/build + `smoke:m4` pass; online QA if net/schema changes; reviewer for netcode/protocol changes.
- [ ] BUG-001 disposition recorded (duplicate or separate remaining latency).

**Not in scope**

Changing spell speeds, tick rates, patch rate, or interpolation constant without a baseline and owner ruling; adding gameplay prediction of casts/hits.

## FEAT-006 — Playtest 1 spell balance pass: Flame Wave, Star Dust, Cinder Bomb, Arcane Bolt

- **Status:** done (`ec68382`)
- **Reported:** 2026-12-21 (user playtest). Assumption: "Flametower" = Flame Wave (`flame-wave`).
- **Spec:** `docs/RULES.md` §2.1/§4.1/§4.2, `docs/TUNING.md` §4; data in `packages/shared/src/spells.ts`.

**Owner rulings (2026-12-21) — final values**

| Spell | Request | Current | New |
| :--- | :--- | ---: | ---: |
| Flame Wave | more reload speed | cooldown 0.28 s | **0.20 s** |
| Flame Wave | a little less stamina | stamina 6 | **5** |
| Flame Wave | +15% travel distance | maxRange 320 u | **368 u** |
| Star Dust | must reliably hurt: damage buff | 7 × 6 shards (42 burst) | **20 × 6 shards (120 burst)** |
| Cinder Bomb | reload debuff (currently most OP) | cooldown 0.90 s | **1.20 s** |
| Arcane Bolt | slightly bigger bullet | radius 10 u | **12 u** |

Notes: Star Dust ring formation and 6 shards unchanged (owner's minimum is 20/shard). Residual balance risk to watch next playtest: a point-blank full-ring hit is 120 > 100 base HP; alternative (forward arc or partial damage shift) offered to owner if it proves oppressive. Pacing rows: Flame Wave sustained stamina 5/0.20 = 25.0/s (< 28 regen); full-range flight 368/800 = 0.46 s; Star Dust burst 120.

**Not in scope:** shape/visual changes (FEAT-007/FEAT-008), Cinder lingering field, other spells' values.

**Acceptance criteria**

- [ ] Confirmed values updated in `spells.ts` + `docs/TUNING.md` §4/§11 (TTK/pacing rows recomputed).
- [ ] Catalog/combat tests updated and new focused tests for changed values; no test weakening.
- [ ] Full tests/lint/typecheck/build pass; `smoke:m4` if schema-visible radius changes affect online QA.

## FEAT-007 — Wave-shaped projectile visuals for Flame Wave and Star Dust

- **Status:** done (`ec68382`)
- **Spec:** `packages/client/src/render/scene.ts` currently draws every projectile as a circle (`SPELL_COLORS` only). `RenderProjectile` carries no direction; schema has `vx`/`vy`.

**Owner ruling (2026-12-21):** visual shape only; Star Dust keeps its 6-shard ring formation. Implement crescent/wave visuals oriented along flight direction.

**Requested behavior**

- Flame Wave: wave-like shape instead of a circle, oriented along flight direction.
- Star Dust: wave-like shots, oriented along flight direction (same crescent/wave visual; ring firing pattern unchanged).

**Proposed implementation**

- Project `angle` (from projectile `vx`/`vy` or movement delta) into `RenderProjectile`; render Flame Wave as a wide crescent/arc and Star Dust shards as small wave/crescent shards rotated along velocity; keep collision as circles per current engine.
- Pure helper for shape selection/rotation with client tests; visual-only, no server rule change.

**Not in scope:** changing hitboxes/formation/counts; Cinder explosion visuals (FEAT-008); performance rework (BUG-008).

## FEAT-008 — Cinder Bomb: visible explosion animation + 1 s lingering AoE field at max range

- **Status:** done (`ec68382`)
- **Spec:** Cinder detonation points: `projectileSystem.ts` (direct hit, wall expiry, max-range), `explode()` in `area.ts`; RULES §2.3 taxonomy (Explosion vs Hazard), §4.1 max-range expiry; TUNING §4.
- **Reported:** explosion is not visible in playtest; user wants an explosion animation and an AoE area at max range lasting 1 s with the explosion's radius.

**Owner rulings (2026-12-21)**

1. **Trigger point:** the lingering field spawns at **every Cinder detonation**: direct collision with an enemy player/mob, wall collision expiry, max-range end of path, and Boomerang return to origin.
2. **Explosion animation:** visible expanding ring + flash at every Cinder explosion (direct hit, wall, max range, boomerang return) and the lingering field drawn as a fading burn circle. New synced transient effect (schema array or server message) — needs protocol/schema decision; must respect AOI.
3. **Lingering field damage (proceeding with proposed default, not overridden by owner):** Hazard-type ground field (not absorbable by Counter, respects protection/invulnerability, owner immune, hits players and mobs, same-owner overlap ticks once per target). Radius = `expiryAoeRadius` (120 u), duration 1.0 s, ticks every 0.5 s, base 10 damage per tick (2 ticks, 20 total). Tick damage scales proportional to the cast's `expiryAoeDamage` (`expiryAoeDamage / 3`, so Heavy Shot/Glass/etc. and Ghost ×0.5 scale consistently), rounded; owner may veto the damage values before commit.

**Acceptance criteria**

- [ ] Owner rulings recorded here and in RULES/TUNING (new hazard-field entry, §4.2).
- [ ] Failing reproduction tests first (verifier): field only at max-range expiry, correct radius/duration/ticks, owner immunity, protection/Counter/hazard semantics, mob damage, expiry cleanup.
- [ ] Schema/projection tests for the transient effect + field; `smoke:m4` and online QA updated.
- [ ] Client renders explosion animation + field; pure helper tests; reviewer approves simulation/schema diff.

**Not in scope:** changing Cinder base damage/radius/cooldown (FEAT-006), other spells' explosions, new runes.

## FEAT-009 — Four new stat runes: Vitality Stone (T1), Magical Mushrooms (T1), Magical Boots (T1), Maniac Wizard (T2)

- **Status:** done (`ec68382`)
- **Spec:** `packages/shared/src/types.ts` (`RUNE_IDS`), `runes.ts`, `constants.ts` (`RUNE_TUNING`), `server/src/runes/statEffects.ts`, `sim/stats.ts`, `combat/cast.ts`, RULES §5/§10/§11, TUNING §6/§9, plan.md §2.5; catalog/pool tests.

**Requested runes (proposed IDs, tiers, effects)**

| Name | ID | Tier | Proposed effect |
| :--- | :--- | :---: | :--- |
| Vitality Stone | `vitality-stone` | 1 | Max HP ×2.0 |
| Magical Mushrooms | `magical-mushrooms` | 1 | LMB damage ×1.2, Max HP ×1.2, LMB cooldown ×0.8 ("+20% reload speed") |
| Magical Boots | `magical-boots` | 1 | Move speed ×1.3 |
| Maniac Wizard | `maniac-wizard` | 2 | LMB, RMB and dash cooldowns ×0.5 ("all CDs") |

**Owner rulings (2026-12-21)**

1. "Reload speed" (Mushrooms) = **20% faster cooldown on all spells** (LMB + RMB cooldown ×0.8); dash cooldown unchanged.
2. "All CDs" (Maniac Wizard) = LMB + RMB (incl. Recall/Wall/Hook/Counter) + dash cooldown ×0.5. Excludes rune ICDs (Sticky Fuse, Vampiric Spark) and Overload.
3. "Damage" = LMB `damage` + `expiryAoeDamage` (`lmbDamageMultiplier`, same as Sulfur), not rune damage.
4. Pool grows 22 → 26 (T1 14, T2 9, T3 3); RULES §5, TUNING §6/§9, plan.md §2.5/§3 references and catalog tests updated.
5. Vitality Stone = Max HP ×2.0; Magical Boots = move speed ×1.3 (unchanged from proposal).

**Implementation notes**

- Add `lmbCooldownMultiplier` to `PlayerStats`; apply in `tryCastLmb` (`cooldownSec`, `lmbCooldownSec`) and round in `recomputeStats`; `rmbCooldownMultiplier` and `dashCooldownSec` already exist. Running cooldowns keep their duration (RULES §2.5). HP% preserved on Max HP change (D6). Multipliers compound; e.g. Maniac × Mercury = 0.425 RMB CD.
- Append new IDs in tier order inside `RUNE_IDS`; rune descriptions/names flow to tooltips and `/test` selects automatically.
- New tests: stat recompute + stacking, cooldown application, pool 26/tier distribution, test-room validation, catalog counts.
- Write ownership: `runes.ts`/`types.ts`/`constants.ts`/`statEffects.ts`/`cast.ts`/`stats.ts` + docs; coordinate `TUNING.md`/`RULES.md` edits with FEAT-006.

## FEAT-010 — Vampiric Spark: remove ICD and heal 10% of all damage dealt

- **Status:** done (`9c9ea7a`)
- **Reported:** 2026-12-21 by user: "Modify vampiric spark to not have a cooldown, and instead heal a fixed amount (10%) of all damage made."
- **Spec:** `docs/RULES.md` §2.3 (DamageTriggered / Vampiric Spark), §10 Vampiric Spark row; `docs/TUNING.md` §6; `packages/shared/src/constants.ts` (`RUNE_TUNING.vampiricSpark`), `packages/shared/src/runes.ts` description; `packages/server/src/runes/registry.ts` (`healFromVampiricSpark`, `runDamageTriggeredHooks`, `runProjectileHitHooks`); `packages/server/src/sim/World.ts` (`applyDamage`, `applyDamageToMob`).

**Ruled behavior**

- `RUNE_TUNING.vampiricSpark = { healFraction: 0.1 }`; remove `icdSec` from the tuning object.
- Heal the owner for `roundGameValue(actualDamage * 0.1)` of every actual damage event (DirectHit, Explosion, Hazard) caused by the owner; no ICD (`tryConsumeIcd` is no longer used for Vampiric Spark; `owner.icds` should not gain a vampiric-spark entry).
- Assumption: "all damage made" includes damage to **mobs** as well as enemy players (explosion/hazard mob damage and direct hits on mobs). If the owner meant enemy players only, restrict to player targets.
- Zero actual damage (Counter absorb, protection, post-Counter invulnerability) → no heal. Heal is clamped to Max HP, is not damage, cannot be absorbed, and is a no-op if the owner is dead (posthumous projectiles/ghosts/hazards still deal damage, no heal).
- DirectHit on enemy players remains snapshot-gated (`snapshot.vampiricSpark`); Explosion/Hazard and mob damage use the owner's currently equipped Vampiric Spark at damage time (RULES §2.3).
- Docs/rune description updated: "Heals the owner for 10% of all damage dealt." Maniac Wizard wording no longer lists Vampiric Spark as having an ICD (Sticky Fuse still does).

**Acceptance criteria**

- [ ] No ICD: two damage events within <0.5 s both heal (e.g., two flame-wave hits, puddle ticks 0.5 s apart etc.); no `vampiric-spark` entry written to `owner.icds`.
- [ ] 10% of actual damage, rounded; clamped to Max HP; zero actual damage → no heal; owner dead → no heal.
- [ ] Heals from DH, EX, HZ to players and mobs (per assumption).
- [ ] RULES/TUNING/runes.ts updated; existing tests that encoded 20% + 0.5 s ICD (`runes.test.ts`, `tests/feat008-cinder-field.test.ts`, `tests/feat009-new-runes.test.ts`) updated by their owners; independent verifier test added.
- [ ] Full gate passes; commit.

**Not in scope:** Other runes' ICDs (Sticky Fuse 3.0 s stays), kill credit, heal cap overflow, event-taxonomy changes.

## FEAT-011 — Render own projectiles from latest snapshot with bounded extrapolation

- **Status:** done (`cbe42be`)
- **Reported:** 2026-12-21 — owner approved the recommended interpolation option for own projectiles.
- **Spec:** `packages/client/src/net/state.ts` (`InterpolationBuffer.sample`, `extractSnapshot`, `ProjectileSample`), `packages/client/src/main.ts` (`renderFrame`, `estimatedServerTime`), `packages/server/src/room/ArenaState.ts` (`ProjectileSchema` already projects `ownerId`, `vx`, `vy`); `docs/TUNING.md` §1/§9 (100 ms interpolation buffer for remote entities/projectiles stays unchanged).

**Requested behavior (visual-only, no gameplay/hit changes)**

- Local player's own projectiles (`ownerId` == local player's numeric id, i.e. map key in `state.players`) render from the **latest** received snapshot, not the 100 ms-delayed interpolation sample.
- Smooth between 20 Hz patches via bounded velocity extrapolation: `extrapolation = clamp(renderSimulationTime − latest.simulationTime, 0, OWN_PROJECTILE_MAX_EXTRAPOLATION_SEC)` where `renderSimulationTime` is the client's `estimatedServerTime()` and `OWN_PROJECTILE_MAX_EXTRAPOLATION_SEC = 0.06` s (≈ one 20 Hz patch interval). Position = latest snapshot position + `vx`/`vy` × extrapolation. Without a render time (tests/other callers), extrapolation is 0 (latest positions).
- Own projectiles are excluded from the delayed interpolation loop (no duplicates, no 100 ms-old own projectile; removed promptly once absent from latest).
- Remote players, mobs and remote projectiles keep the existing 100 ms interpolation (`INTERPOLATION_DELAY_SEC = 0.1` unchanged); extras unchanged; no schema/protocol/server changes.
- Visual only: no cast/hit prediction; server remains authoritative for hits/expiry.

**Acceptance criteria**

- [ ] `sample(localPlayerKey, renderSimulationTime?)` returns own projectiles from `latest` at `x + vx*extrap, y + vy*extrap` with extrapolation clamped to `[0, 0.06]`; own projectile present only in latest still renders immediately; own projectile absent from latest is not rendered; remote projectiles still use the 100 ms delay; no duplicate own projectile entries.
- [ ] `extractSnapshot` carries `ownerId`/`vx`/`vy` in `ProjectileSample` (optional for legacy fixtures, treated as missing remote when absent).
- [ ] `main.ts` passes `estimatedServerTime()` to `sample` and reuses it for `SceneRenderer.update` simulation time.
- [ ] Unit tests (implementer + independent verifier) and full gate pass; no change to INTERPOLATION_DELAY_SEC or server.
- [ ] Residual: wall/expiry/despawn overshoot bounded to ≤ 0.06 s of travel; manual browser check pending.

**Not in scope:** Lowering `INTERPOLATION_DELAY_SEC`, local cast/hit prediction, remote-entity interpolation changes, schema/protocol changes, muzzle-flash VFX.

## FEAT-012 — Playtest 2: Star Dust & Flame Wave projectile size increases

- **Status:** done (`ed7ac9c`)
- **Reported:** 2026-12-21 by user (playtest 2): "increase hugely the size of the bullet for star dust ... increase also the 30% the size of the fire wave".
- **Spec:** `packages/shared/src/spells.ts`, `docs/TUNING.md` §4; radius is the projectile hitbox (`snapshot.radius`) and scales visuals via FEAT-007 helpers.

**Ruled values**

- Star Dust `radius` 8 → **24** (×3; "huge", makes the 6-shard ring read as a stomp pulse while keeping projectiles for rune/stat compatibility).
- Flame Wave `radius` 28 → **36.4** (+30%).
- All other fields unchanged (damage, speed, maxRange, cooldown, stamina, count, formation, knockback, expiry AoE).

**Acceptance criteria**

- [ ] `spells.ts` values + `docs/TUNING.md` §4 table updated; no other spell fields changed.
- [ ] Catalog/behavior tests updated (verifier-owned `tests/feat006-spell-tuning.test.ts` old radius assertions); verifier adds/updates independent checks for the new radii and unchanged neighbours.
- [ ] Full gate passes; commit.

**Not in scope:** Stomp/flamethrower presentation mechanics/visuals (design discussion only), Cinder Bomb countermeasures (separate decision), damage/speed/range changes.

## FEAT-013 — Cinder Bomb option A: lower instant burst, keep field

- **Status:** done (`257dcab`)
- **Reported:** 2026-12-21 — owner ruling: "Regarding cinder, do only the A, that will be enough." (Option A = lower instant burst, keep field as the damage; no rune cap/telegraph/field-trigger changes.)
- **Spec:** `packages/shared/src/spells.ts`, `packages/shared/src/constants.ts` (`COMBAT.cinderFieldDamageDivisor`), `docs/RULES.md` §2.3/§2.4/§4.2, `docs/TUNING.md` §4/§11.

**Ruled values**

- `cinder-bomb`: `damage` 22 → **12**; `expiryAoeDamage` 30 → **20**. All other fields unchanged (`radius 14`, `speed 480`, `maxRange 560`, `cooldownSec 1.20`, `staminaCost 20`, `knockback 90`, `expiryAoeRadius 120`, `detonatesAtMaxRange true`).
- `COMBAT.cinderFieldDamageDivisor` 3 → **2** so field tick damage stays the same effective values: `roundGameValue(expiryAoeDamage / 2)` = 10 base (20/2), 5 Ghost (10/2), 12 Heavy Shot (24/2), 20 Glass ×2 (40/2) — identical to before because both 30→20 and /3→/2.
- Resulting instant direct-hit burst: 12 + 20 = **32** (was 52); two unbuffed casts = 64 (< 100); Heavy ×1.2 = 38.4; Glass ×2 = 64; Glass × Overcharge ×3 = 96 (< 100). Triple-stack ×3.9 (~125) is an accepted residual (owner chose A only).
- Field trigger points (all Cinder detonations), duration 1 s, 2×0.5 s ticks, radius 120, hazard semantics, and all other rules unchanged.

**Acceptance criteria**

- [x] `spells.ts` + `COMBAT` divisor updated; `RULES.md` (`expiryAoeDamage / 3` → `/ 2`, field bullet, §2.4) and `TUNING.md` §4 table/keys/§11 pacing updated; no stale `/ 3` or 22+30=52 references in RULES/TUNING.
- [x] Implementer-owned tests updated (cinder damage/expiry expectations, Boomerang+Cinder, Mushrooms×Sulfur, etc.) and `scripts/qa/feat-003-online.mjs` if it hardcodes dummy HP delta; verifier-owned tests updated by verifier (`feat006`, `feat008-cinder-field`, `feat009-new-runes`, `feat010-vampiric-spark`, `feat012` if needed) + independent tests.
- [x] Full gate passes; commit.

**Not in scope:** Rune multiplier cap/exception, explosion falloff, fuse telegraph, field triggers, cooldown/stamina changes, other spells.

**Handoffs**

| Date | Worker | Scope | Outcome | Evidence |
| :--- | :--- | :--- | :--- | :--- |
| 2026-12-21 | implementer | Cinder Bomb config/divisor/docs + implementer tests | DONE: `spells.ts` 12/20, `cinderFieldDamageDivisor` 2, RULES/TUNING updated, combat/runes/statRunes/catalogs tests updated | Working tree diff |
| 2026-12-21 | verifier | Independent FEAT-013 verification + stale verifier test updates | PASS: `tests/feat013-cinder-option-a.test.ts` 9 independent tests + 73 targeted; full suite 51 files/445 tests; lint/typecheck PASS; QA scripts no hardcoded old cinder values | Verifier report |
| 2026-12-21 | orchestrator | Release gate | PASS: 51 files/445 tests, lint, typecheck, build; clean intended-files diff; no schema/net/client change so online smoke not required | This ticket |

## FEAT-014 — Playtest 2 presentation: Star Dust stomp feel + Flame Wave flamethrower visuals

- **Status:** done (`840041e`)
- **Reported:** 2026-12-21 — owner ruling: "Regarding fire wave, and star dust, the suggestions are OK, implement" (first-pass suggestions: Star Dust cast ring + dust puffs + camera shake + knockback 70; Flame Wave flickering flame cone + ember trail + nozzle glow).
- **Spec:** `packages/shared/src/spells.ts` (star-dust knockback), `packages/shared/src/constants.ts` (`COMBAT.stompPulseVisualSec`), `packages/server/src/sim/{World,entities}.ts`, `packages/server/src/room/{ArenaState,ArenaRoom}.ts`, `packages/client/src/net/state.ts`, `packages/client/src/render/{scene,projectileShapes}.ts` + new visual helpers, `docs/TUNING.md` §4, `docs/RULES.md` if needed. Follow the existing `cinderBlasts`/`cinderVisuals`/pooled-layer patterns.

**A. Star Dust — stomp feel**

- Tuning: `star-dust.knockback` 25 → **70** (only stat change; radius 24, damage 20, ring 6, speed 620, maxRange 300, cooldown 0.7, stamina 18 unchanged).
- Server visual pulse: every **successful** Star Dust LMB cast spawns one transient pulse at the cast origin (caster centre) with `radius` = final cast `maxRange` (after rune modifiers like Sniper's Lens/Mirror World) and lifetime `COMBAT.stompPulseVisualSec = 0.35` s; failed casts / other spells spawn none; Ghost Shot does not spawn an extra pulse (the original cast already did). Stored as `world.stompPulses` (`StompPulseSim { id, x, y, radius, startedAt, expiresAt }`), expired in `expireTimedObjects`, projected through a view-filtered `StompPulseSchema` on `ArenaState` (`stompPulses` map) with the same ArenaRoom sync/AOI/spectator/cleanup handling as `cinderBlasts`.
- Client: extras adds `stompPulses` (`{ x, y, radius, startedAt, expiresAt }`); render an expanding ground shockwave ring (scale ~0.25→1.0 of radius, alpha fading over lifetime) + deterministic radial dust puffs, pooled Graphics; small client-only camera shake when a pulse is active near the camera (amplitude decays across the pulse lifetime; safe to apply as world offset in `SceneRenderer.update`). Pure helper `stompVisuals.ts` (`stompPulseVisual`, shake offset/amplitude) + unit tests.
- Texture/geometry: Star Dust shard shape stays `'shard'` from FEAT-007.

**B. Flame Wave — flamethrower visuals (visual-only)**

- Keep `projectileShapes.ts` mapping unchanged (`flame-wave` → wave kind; FEAT-007 tests must stay green) and special-case Flame Wave rendering in `scene.ts` with a new pure helper (e.g. `flameVisuals.ts`): flickering flame plume/cone (bright inner core + orange outer, tapering ragged tip) oriented along flight angle, deterministic flicker from projectile id hash + simulation time (scale/alpha/wobble), hot rounded nozzle glow at the plume tail, and an ember trail (small deterministic trailing embers behind the projectile). Use pooled/pre-drawn geometry so frames don't re-tessellate large Graphics every frame (BUG-008 invariant).
- No Flame Wave gameplay/stat changes (radius 36.4, damage 12, speed 800, range 368, cooldown 0.20, stamina 5, knockback 40, single projectile unchanged).

**Acceptance criteria**

- [x] Star Dust knockback 70; pulse spawned only on successful Star Dust cast with correct origin/radius/lifetime; expires and is removed from state + views; AOI for seated viewers, visible to spectators; client extras projection + ring/dust/shake helpers tested.
- [x] Flame Wave visual helper tests (flicker determinism/bounds, ember trail offsets, no NaN, finite geometry); renderer keeps pooled-architecture/perf invariants; other spells unchanged; FEAT-007 shape tests green.
- [x] Docs: `TUNING.md` §4 star-dust knockback 70 + `stompPulseVisualSec` key; RULES only if needed (visual-only).
- [x] Full gate + online smoke (schema changes) + independent verification; manual browser visual check residual.
- [x] Commit.

**Not in scope:** Star Dust projectile count/damage/range/cooldown changes; Flame Wave burn DoT / piercing / fire rate changes; sound (no audio system); local cast prediction; new runes.

**Handoffs**

| Date | Worker | Scope | Outcome | Evidence |
| :--- | :--- | :--- | :--- | :--- |
| 2026-12-21 | implementer | FEAT-014 full implementation (server pulse/schema/AOI, client state/render helpers, pooled layers, docs) | DONE after follow-ups: typecheck polygon fix; keyed PooledLayer reuse + flame ember cache from review | Working tree diff |
| 2026-12-21 | reviewer | Read-only risk review | CHANGES_REQUIRED first (stale knockback tests, per-frame pooled re-tessellation risk, cast spellId branch note); re-review APPROVE after keyed reuse/cache fix; cast branch accepted (visual cue mirrors cinder precedent, avoids LMB config shape churn) | Reviewer reports |
| 2026-12-23 | verifier | Independent FEAT-014 verification + stale test updates | PASS: `tests/feat014-stomp-flame-presentation.test.ts` 17 independent tests + implementer/helper tests; full suite 57 files/492 tests; lint/typecheck/build PASS | Verifier report |
| 2026-12-23 | orchestrator | Release gate | PASS: 57 files/492 tests, lint, typecheck, build; live server `smoke:m4` (`aoiHidClientB: true`) + `scripts/qa/feat008-online.mjs` (`ok:true`) pass; server stopped | This ticket |
| 2026-12-23 | orchestrator | Residuals | Manual browser visual check of shockwave/dust/shake/flame cone/embers; camera shake (≤10 u, 0.35 s) participates in `screenToWorld` aim during pulse; latent spectator transient cleanup parity inherited from cinderBlasts | This ticket |

## FEAT-015 — `1`–`4` rune drop replacing the 96-unit swap (self-pickup guard)

- **Status:** done (`698dfd5`).
- **Reported:** 2026-12-23 owner ruling — "replace to run drop, remove swap. swap is replaced by drop and walk over."
- **Spec:** ADR-005 §4; `docs/RULES.md` §0, §2.5, §3.4, §4.8, §5, §9, §10 (Overcharge), §11 D24; `docs/TUNING.md` §9–§10; `packages/shared/src/protocol.ts` (`InputFrame.slotKey`), `packages/shared/src/constants.ts` (`WORLD.runeSwapRange` removal), `packages/server/src/sim/World.ts` (`trySwapRune` → rune drop), `packages/server/src/match/RunePool.ts`, `packages/client/src/main.ts` + HUD footer, tests.
- **Requested behavior:**
  - `1`–`4` (`slotKey` 0–3) drops the rune in that slot at the player's centre as a normal rune ground drop (45 s dissolve, free-for-all, `RunePool` `equipped → ground`); slot empties; stats recompute once (HP% preserved). Alive + spawned + non-empty slot only; otherwise no-op. Allowed while protected/Overloaded/grappled/pulled. No cooldown; not a cast (no protection cancel, no Overcharge idle reset, no Catalyst trigger).
  - Self-pickup guard (D24): dropper cannot pick up their own drop while inside its pickup radius; guard clears permanently on the first tick the dropper's centre is farther than `player.radius + drop.radius`; every other player picks up immediately; death/PvE drops have no guard.
  - Remove the 96-unit swap rule, nearest-drop tie-break, and `WORLD.runeSwapRange`. Swap workflow = drop → step off → walk over desired rune (existing lowest-empty-slot walk-over); note same-tick pickup ordering (drop in control phase, pickups in consequences).
  - Input rename `swapSlot` → `slotKey` through protocol, sanitizer, queue merge, neutral frame, tests; client footer hint `1–4 drop rune`.
- **Acceptance criteria:**
  - [x] Headless tests: drop success vs no-op cases; pool conservation across drop/pickup/dissolve; self-guard blocks only the dropper until outside radius, then allows; others immediate; stats recompute (stat runes, Glass Archmage, Vitality Stone) on drop; protected/Overloaded/grapple drops; death-drop/pre-existing dropped rune interactions; `slotKey` validation/overflow/neutral frame; randomized conservation trace updated. (Implementer `tests/feat015-rune-drop.test.ts` 21 tests + verifier `tests/feat015-verifier.test.ts` 39 tests.)
  - [x] Stale swap tests removed/rewritten; TUNING/RULES code alignment; test room still works (documented: `/test` runes bypass `RunePool` so 1–4 is a no-op there; RULES §9 note added).
  - [x] Independent verifier PASS; reviewer APPROVE (minor findings dispositioned); full gate + online smoke (protocol/client change); manual browser check residual.
  - **Residuals:** rune-slot brief drop cue deferred (footer hint `1–4 drop rune` shipped; ADR-005 §4 note); manual browser verification of 1–4 drop, step-out and re-pickup, ground-rune tooltip; online smoke ran on port 2568 because a pre-existing node server (PID 22852, `packages/server/dist/index.js`) still occupies 2567 (not killed).
- **Not in scope:** GUI drag/drop, rune transfer UI, changes to death drop selection, new tuning timers.

**Handoffs**

| Date | Worker | Scope | Outcome | Evidence |
| :--- | :--- | :--- | :--- | :--- |
| 2026-12-23 | orchestrator | Owner rulings recorded; ADR-005 + RULES/TUNING/ledger docs | DONE: docs committed `197cadf`; full gate (docs-only) 57 files/492 tests, lint, typecheck, build PASS | `docs/adr/ADR-005-multiplayer-experience.md` |
| 2026-12-23 | orchestrator | FEAT-015 brief dispatched to implementer | IN PROGRESS (base `0e486b3`): `swapSlot`→`slotKey`, drop at feet + self-pickup guard, remove 96-unit swap/`runeSwapRange`, client hint/tooltip, tests `tests/feat015-rune-drop.test.ts` | Brief in session |
| 2026-12-23 | implementer | FEAT-015 first pass | INCOMPLETE: core sim/protocol/client changes present; suite RED (5 tests: 2 stale HUD `findHoveredGroundRune` files + `world.test.ts` overflow merge), `tests/feat015-rune-drop.test.ts` missing, report lost | `git diff`; follow-up sent session `ses_d5a78f0d2ffeLXdBMBTbHYa5gj` |
| 2026-12-23 | implementer | FEAT-015 follow-up (tests + report) | DONE: stale HUD/overflow tests fixed; `tests/feat015-rune-drop.test.ts` (720 lines, 21 tests) added; `npm test` 58 files/511 tests, lint, typecheck, build PASS; grep `swapSlot|runeSwapRange|trySwapRune` = 0 in code/scripts/tests | Implementer report |
| 2026-12-23 | orchestrator | Dispatched verifier + reviewer in parallel | IN REVIEW: verifier writes `tests/feat015-verifier.test.ts`; reviewer read-only diff review (shared sim core = high risk) | Sessions `ses_d5a748d5dffeKoKnW9BE1KMQEa`, `ses_d5a748d5affepnqKdwvRn30O0n` |
| 2026-12-23 | reviewer | Read-only FEAT-015 diff risk review | APPROVE with minor findings: (1) `/test` runes bypass `RunePool` so 1–4 drop silently no-ops there (accepted as documented test-room limitation — runes can be re-picked in panel); (2) full-slots walk-over no-op test missing after swap-test rewrite → added to verifier brief; (3) guard lifecycle edge tests missing (elimination, death+respawn, dash/Recall) → added to verifier brief; nits (duplicate sanitizer check, double per-tick drop sort, drop-id consumed on failed drop, comment in world.test) accepted, no change. Core drop/guard/protocol/client verified sound. Reviewer hit step limit before inspecting ArenaRoom projection → passed to verifier. | Reviewer report |
| 2026-12-23 | verifier | Independent FEAT-015 verification + reviewer-flagged coverage | PASS: `tests/feat015-verifier.test.ts` 39 independent tests; full suite 59 files/550 tests; lint/typecheck/build PASS; grep `swapSlot|runeSwapRange|trySwapRune` clean in packages/tests/scripts; projection check (`droppedBy` not in `DropSchema`/sync, sanitized `slotKey` reaches `enqueueInput`); existing-test diff audit clean (old swap test justified; HUD tests rewritten for pointer-only; world overflow test strengthened); no production edits by verifier | Verifier report |
| 2026-12-23 | orchestrator | Release gate | PASS: 59 files/550 tests, lint, typecheck, build; live smoke on alternate port 2568 (`PORT=2568 SERVER_URL=ws://127.0.0.1:2568`, `ARENA_MIN_PLAYERS=2 ARENA_COUNTDOWN_SECONDS=0.5`, `smoke:m4` exit 0 `aoiHidClientB: true`, server stopped); clean intended-files diff; RULES §9 `/test` drop no-op note + ADR-005 drop-cue deferral recorded | This ticket |
| 2026-12-23 | orchestrator | Commit FEAT-015 | Committed `698dfd5` (`feat(combat): 1-4 rune drop with self-pickup guard, remove swap (FEAT-015)`) — 49 files, +2638/−279; working tree clean | Git commit |

## FEAT-016 — Home screen, private rooms (create/join by code), remove spectators, join-in-progress

- **Status:** done (`741eb41`).
- **Handoffs**

| Date | Worker | Scope | Outcome | Evidence |
| :--- | :--- | :--- | :--- | :--- |
| 2026-12-23 | orchestrator | FEAT-016 brief dispatched | IN PROGRESS: 6-char room code, Home screen + `/join/<CODE>`, remove spectators, join-in-progress, rematch/leave rulings, `state.seats`/`mode`/`teamCount`, squads option validation only (squads gameplay = FEAT-017) | Brief in session |
| 2026-12-23 | implementer | FEAT-016 attempt 1 (single brief) | BLOCKED by step limit during reconnaissance — no files changed. Recon verified Colyseus 0.18 facts: `roomId` override legal in `onCreate`; duplicate `roomId` silently collides → pre-check via `matchMaker.getRoomById`; `setPrivate(true)` stops `joinOrCreate` matchmaking while `joinById` works; transport drop calls `onDrop` then `onLeave` (order to handle); `ServerError`/`matchMaker` from `colyseus`; World loadout/username work unspawned | Implementer report |
| 2026-12-23 | orchestrator | FEAT-016 split into Part A (shared+server) and Part B (client+scripts) | Part A dispatched (base `3393c25`) with the verified Colyseus facts baked into the brief | Brief in session |
| 2026-12-23 | implementer | FEAT-016 Part A attempt (server+shared) | BLOCKED by step limit during reconnaissance — no files changed. Additional verified facts: `Room._onLeave` calls `onLeave` for CONSENTED/RECONNECTING else `onDrop`; `#_onAfterLeave` runs after the method and is deferred to the `allowReconnection(...).catch` when registered (lobby drop → immediate follow-up `onLeave`; make `onLeave` idempotent and never expire `seat.dropped` seats); `onAuth` instance hook runs for creator too (falsy → `AUTH_FAILED`); `setPrivate(true)` requires `_listing` (set by MatchMaker before `onCreate`; headless `onCreate` tests need guard/try-catch); `onCreate` throw → `onDispose` + `ServerError`; `new ArenaRoom()` without `__init()` lets `onCreate` run headlessly (must `onDispose()` to clear timers) | Implementer report |
| 2026-12-23 | orchestrator | Split Part A further: A1 (shared helpers + ArenaState fields, small) then A2 (ArenaRoom lifecycle), B (client+scripts) | A1 dispatched (base `3393c25`), budget-safe single-purpose brief | Brief in session |
| 2026-12-23 | implementer | FEAT-016 Part A1 (shared helpers + ArenaState fields) | DONE: `packages/shared/src/roomCode.ts` (+tests) `ROOM_CODE_ALPHABET`/`ROOM_CODE_LENGTH`/`normalizeRoomCode`/`isValidRoomMode`/`isValidTeamCount`; `RoomMode`/`RoomCreateOptions`/`RoomJoinOptions` + `WelcomeMessage.mode/teamCount`; `SeatSchema` + `ArenaState.mode/teamCount/winnerTeamId/seats`; minimal ArenaRoom init (5 lines). Shared tests 6 files/44, `npm test` 60 files/555 tests, lint/typecheck/build PASS | Implementer report; uncommitted |
| 2026-12-23 | orchestrator | FEAT-016 Part A2 dispatched | ArenaRoom lifecycle brief (code/private/options, spectator removal, admission/join-in-progress, rematch, leave-vs-drop, lobby seats, server tests, live SDK check) with directive budget-safe instructions; base `3393c25` + A1 in tree | Brief in session |
| 2026-12-23 | implementer | FEAT-016 Part A2 attempt | BLOCKED by step limit during investigation — no files changed (verified `roomName` setter usable in tests; `_simulationInterval`/`clock` cleanup needed for headless `onCreate`; anchors for all spectator edits captured) | Implementer report |
| 2026-12-23 | orchestrator | Split A2 into micro-briefs (A2a spectator removal + code/options; A2b admission/join-in-progress/lobby seats; A2c rematch/leave-drop + server tests + live check; then B client/scripts) | A2a dispatched with hard step-budget discipline; base `3393c25` + A1 in tree | Brief in session |
| 2026-12-23 | implementer | FEAT-016 Part A2a (spectator removal + room code/options/private) | DONE (empty report but diff verified): `parseRoomOptions`, `onAuth`, async `onCreate` with 6-char code + matchmaker pre-check + `setPrivate(true)` try/catch, `maxClients = MAX_PLAYERS`, `mode`/`teamCount` fields, all spectator code removed, 3 spectator tests updated. `npm test` 60 files/555 tests PASS; lint PASS; **typecheck FAIL TS6133** (`mode`/`teamCount` unused → fix in A2b) | `git diff`; follow-up A2b |
| 2026-12-23 | orchestrator | FEAT-016 Part A2b dispatched | Admission by phase, join-in-progress, `state.seats` reconciliation, username/loadout sync, TS6133 fix, `tests/feat016-admission.test.ts` | Brief in session |
| 2026-12-23 | implementer | FEAT-016 Part A2b (admission + lobby seats) | DONE (edits; report truncated at step limit): `onJoin(client, options)` admission/join-in-progress, `syncLobbySeats`, `sendWelcome` uses `this.mode`/`this.teamCount` (TS6133 fixed), `winnerTeamId` resets, `handleUsername` seat sync, `tests/feat016-admission.test.ts` (7 tests). Orchestrator run: 4 passed / 3 failed — `onJoin` passed raw string to `sanitizeUsernamePayload` (expects `{username}`) → usernames ''. Follow-up sent to same session | Test output; follow-up in session |
| 2026-12-23 | implementer | FEAT-016 Part A2b follow-up | DONE: `onJoin` uses `sanitizeUsername(rawUsername)`; `tests/feat016-admission.test.ts` 7/7; `npm test` 61 files/562 tests, lint, typecheck, build PASS | Implementer report |
| 2026-12-23 | orchestrator | FEAT-016 Part A2c dispatched | `resetToLobby` rematch rewrite (BUG-002), `onLeave` reserved-seat guard (BUG-003), `tests/feat016-lifecycle.test.ts`, live SDK check on port 2568 | Brief in session |
| 2026-12-23 | implementer | FEAT-016 Part A2c (rematch + drop-vs-leave) | Edits applied, report truncated at step limit: `resetToLobby` rewrite + `onLeave` `seat.dropped` guard in `ArenaRoom.ts`; tests not yet written. Flagged correct rule detail: deliberate leave drops ONE equipped rune to ground (death pipeline) and returns REMAINING runes to `available`; brief assertion corrected | Implementer report; follow-up sent |
| 2026-12-23 | orchestrator | FEAT-016 Part A2c follow-up dispatched | Write `tests/feat016-lifecycle.test.ts` (rematch, deliberate leave, transport drop, reconnect, lobby/ended leave) + run suite/lint/typecheck/build; live SDK check to be run by orchestrator | Brief in session |
| 2026-12-23 | implementer | FEAT-016 Part A2c follow-up (lifecycle tests) | DONE: `tests/feat016-lifecycle.test.ts` 5/5 tests; full `npm test` 62 files/567 tests, lint, typecheck, build PASS. Deliberate leave: one rune `ground` (death pipeline) + remaining `available` (elimination); drop reservation + reconnect + expiry verified | Implementer report |
| 2026-12-23 | orchestrator | FEAT-016 live SDK check (port 2568) | FAIL then PASS after fix: `onAuth` must return truthy (implementer fixed → rerun on port 2568): `create('arena',{mode:'ffa'})` → code `R327CX` matches 6-char regex; `joinById(code,{username:'b'})` seated; `joinOrCreate('arena',{mode:'ffa'})` → different room `TH7TWW` (private, not matchmade); `create({mode:'squads'})` rejected `Squads mode is not available yet`; `joinById('ZZZZZZ')` rejected `room "ZZZZZZ" not found`; `joinOrCreate('arena-test')` joined. Server restarted on 2568 stopped afterwards. (Harmless SDK warning: welcome handler not registered in the probe script.) `npm test` 62 files/567 tests, lint, typecheck, build PASS after fix | Live script output; implementer report |
| 2026-12-23 | orchestrator | FEAT-016 Part B1 dispatched (client Home/lobby) | `parseClientRoute`, Home screen DOM/CSS + create/join flow (`create`/`joinById`), room lobby info (code/copy/seats/countdown), Leave button (`room.leave(true)` → `/`), late-join overlay check, route/helper tests. Server side A1/A2a/A2b/A2c complete in tree (uncommitted) | Brief in session |
| 2026-12-23 | implementer | FEAT-016 Part B1 attempt | BLOCKED by step limit during recon — no edits. Recon produced: main.ts `bootstrap()` 163–1315 with join at 542, post-join body 549–1314, overlay visibility 944–1012; `room.leave(consented=true)` confirmed; SDK error shapes (`MatchMakeError(msg, 400)`, missing room code 522 msg `room "CODE" not found`); `ClientState` fixtures in other tests → `seats` must be optional; `tests/feat015-verifier.test.ts` reads index.html for `1–4 drop rune` | Implementer report |
| 2026-12-23 | orchestrator | Split B1 into B1ab (helpers + HTML/CSS, no main.ts), then B1c (main.ts refactor, possibly 2 passes), then B2 (scripts/smoke) | B1ab dispatched (base tree with A1–A2c); helper APIs fixed in brief | Brief in session |
| 2026-12-23 | implementer | FEAT-016 Part B1ab (route/lobby helpers + HTML/CSS + optional state typing) | DONE: `ui/route.ts` `parseClientRoute` (+tests), `ui/lobby.ts` `INVALID_ROOM_CODE_ERROR`/`mapJoinError`/`formatLobbySeats`/`lobbyStatusText` (+tests, 12 tests total); `net/state.ts` `ClientSeatState` + optional `seats`; `index.html` `#home-screen`, `#lobby-info`, `.overlay__actions` with `#leave-room-button`; `style.css` styles + `[hidden]` rules. `npm test` 64 files/579 tests, lint, typecheck, build PASS | Implementer report |
| 2026-12-23 | orchestrator | FEAT-016 Part B1c1 dispatched (`main.ts` route/Home/join + `enterRoom` wrapper) | B1c2 (lobby info rendering, Copy, Leave, ended overlay, late-join check) to follow; then B2 scripts/smoke | Brief in session |
| 2026-12-23 | implementer | FEAT-016 Part B1c1 (`main.ts` route/Home/join + `enterRoom` wrapper) | DONE (empty report; verified by orchestrator): `parseClientRoute` branch; post-join body in nested `enterRoom(room, testMode)` incl. moved lmb/rmb buttons; home screen listeners (username persist, code uppercase/sanitize, create/join via `client.create`/`joinById`, `mapJoinError`, invalid-code error); `/join/<CODE>` prefill + auto-attempt; `/test` still `joinOrCreate(TEST_ROOM_NAME)`. Orchestrator run: `npm test` 64 files/579 tests, lint, typecheck, build PASS | `git diff`; commands |
| 2026-12-23 | orchestrator | FEAT-016 Part B1c2 dispatched (`main.ts`: lobby info/copy/Leave/ended overlay) | Then B2 (scripts/smoke migration + live run) | Brief in session |
| 2026-12-23 | implementer | FEAT-016 Part B1c2 (lobby info, Copy, Leave, ended overlay) | DONE: `main.ts` lobby DOM lookups, `UiState.mode`/`seatEntries`, `handleState` reads `state.seats`/`mode`, `updateLobbyInfo()` in `updateOverlay` (non-test waiting/countdown only; code, `Free-for-all · status`, cached player list), Copy button with "Copied" feedback, Leave button `room.leave(true)` → `/`, `ended` overlay visible with `Match ended`; `net/state.ts` optional `mode`/`winnerTeamId` on `ClientState`; late-join path verified read-only. Client 15 files/117 tests; full `npm test` 64 files/579 tests, lint, typecheck, build PASS. Residual: Leave button also bound in `/test` (performs consented leave → `/`) — accepted | Implementer report |
| 2026-12-23 | orchestrator | FEAT-016 Part B2 dispatched (QA/smoke scripts migration + live runs) | `smoke-m4`, `feat-001-online`, `feat-002-online`, `bug008-baseline` → `create`/`joinById` for arena rooms; live runs on port 2568; then verifier + reviewer | Brief in session |
| 2026-12-24 | implementer | FEAT-016 Part B2 (QA/smoke scripts migration + live runs) | Scripts migrated (A create / B joinById; `/test` unchanged; feat-001 empty usernames to keep its assertions; bug008 arena first-create). Live: `bug008-baseline` arena 8 clients EXIT 0 and test EXIT 0; **smoke-m4 / feat-001 / feat-002 EXIT 1** — raw-JSON sessionId scans (`AOI leak`, `leaks unspawned session B`, `leaks A sessionId`) now match the global `state.seats` roster keyed by sessionId. Diagnostic: excluding only `state.seats` from the scan makes all three pass end-to-end. Assertions left untouched (ruling requested) | Implementer report |
| 2026-12-24 | orchestrator | Ruling: keep AOI assertions strict; change `state.seats` to be keyed by a non-sensitive seat key (`seatKey` string per seat, monotonic `nextSeatKey`) instead of sessionId. Follow-up sent to implementer (ArenaRoom + 2 new tests; client unchanged) | Rerun live scripts + full gate | Follow-up in session |
| 2026-12-24 | implementer | Seat-key fix + live reruns | DONE: `ArenaRoom` `SeatBinding.seatKey` + `nextSeatKey`/`allocateSeatKey`, `syncLobbySeats` keyed by seatKey; new tests updated + regression asserts roster key ≠ sessionId; synthetic `seatKey` in 4 room-internals test fixtures (`feat008-schema-client`, `feat014-stomp-pulse`, `feat014-stomp-flame-presentation`, `bug004-vision-projection`). `npm test` 64 files/579 tests, lint, typecheck, build PASS. Live on port 2568: `smoke-m4` EXIT 0 (`aoiHidClientB: true`), `feat-001-online` EXIT 0, `feat-002-online` EXIT 0 (`aoi.bLeaksASession: false`) — AOI assertions unchanged | Implementer report |
| 2026-12-24 | orchestrator | Cleanup + dispatch verifier + reviewer in parallel | Killed leftover test server PID 30596 on 2568 (verified command line = `packages/server/dist/index.js`) and removed temp logs; 2567 leftover untouched. Verifier writes `tests/feat016-verifier.test.ts` + live probe; reviewer read-only full-diff risk review (high-risk netcode/lifecycle) | Sessions `ses_d57505155ffeaQfKBoO1em0Dm6`, `ses_d57505153ffeZYOa7FWA3HbhFW` |
| 2026-12-24 | reviewer | Read-only FEAT-016 diff risk review | CHANGES_REQUIRED: **Major** (1) `mapJoinError` mis-maps Colyseus `'room "<CODE>" is locked'` (full-room reject) to "Connection failed" → must map `'locked'` → "Room is full" + test; (2) missing headless tests for option validation (`onAuth`/`parseRoomOptions` rejects, squads rejection) and room-code generation/collision retry. **Minor** (3) global `state.seats` usernames visible all match → make roster lobby-only (clear during `playing`/`overtime`) per ADR-005 §1 intent; (4) `onCreate` overwrites parsed `state.mode`/`teamCount` with `'ffa'`/0 later (latent FEAT-017 bug) → fix order; (5) leftover `'Spectating'` HUD string when `player === null` → replace; (6) lobby seat ordering lexicographic with keys ≥10 → numeric sort; (8) hardcoded `/10` → use `MAX_PLAYERS`; (7) no Squads picker on Home = accepted deviation (FEAT-017). Server lifecycle core, rematch/leave, seatKey roster, client flow, scripts verified sound. Nits accepted (check-then-set code collision, duplicate `onDrop` core-deduped, Copy timer, Leave bound in `/test`). Reviewer budget ran out before `feat016-verifier.test.ts`/style.css/full scripts | Reviewer report |
| 2026-12-24 | orchestrator | Reviewer findings disposition | Fix Majors 1–2 + Minors 3–6,8 in one implementer follow-up (batched after verifier result); Minor 7 accepted (documented). RULES §8.4 roster text amended (lobby-only: populated in `waiting`/`countdown`/`ended`, cleared during `playing`/`overtime`) | RULES §8.4 edit |
| 2026-12-24 | verifier | Independent FEAT-016 verification (partial — closed without report at step limit) | Artifact `tests/feat016-verifier.test.ts` (1152 lines) created; `npm test` 65 files / 605 tests with **3 failing verifier tests**: (a) `latePlayer.runes` expected `[]` but players have `[null,null,null,null]` slots (test bug); (b) `seatB.view.has(schemaA)` precondition false before `syncState()` populated views (test setup bug); (c) randomized roster trace renames expected unconditionally but server rejects rename while alive in `playing`/`overtime` and in `ended` (test model bug). Live probe/report not produced. Fixes to be done by verifier follow-up after implementer batch | Test output; file read |
| 2026-12-24 | orchestrator | FEAT-016 fix batch dispatched to implementer | Reviewer items 1,2,3,4,5,6,8: `mapJoinError` 'locked'→Room is full + tests; numeric seat-key sort; `MAX_PLAYERS` const; `onCreate` mode overwrite removal; lobby-only `state.seats` (clear in playing/overtime) + test updates; `'Spectating'` string; new `tests/feat016-options.test.ts` (onAuth/options/code generation/collision/exhaustion). Verifier test fixes + live probe after | Brief in session |
| 2026-12-24 | implementer | FEAT-016 fix batch (partial — step limit) | DONE: lobby `mapJoinError` `'locked'`→Room is full + test; numeric seat-key sort + test; `MAX_PLAYERS` const; `main.ts` `'Spectating'`→`'Waiting to spawn'` (client grep clean); `ArenaRoom` mode overwrite removed + `syncLobbySeats()` lobby-only (clear in `playing`/`overtime`); `feat016-admission`/`feat016-lifecycle` updated for empty roster in match phases; `tests/feat016-options.test.ts` added (onAuth tests pass; 4 code-assignment tests fail: `vi.spyOn(matchMaker,'getRoomById')` impossible on ESM namespace). Follow-up sent (vi.mock Proxy or extract pure `allocateUniqueRoomCode` helper) + finish commands | Implementer report; follow-up in session |
| 2026-12-24 | implementer | FEAT-016 fix batch follow-up | DONE: new pure `packages/server/src/room/roomCodeAllocator.ts` `allocateUniqueRoomCode(makeCandidate, isTaken, maxAttempts=32)` (lookup reject = free; null on exhaustion); `ArenaRoom.onCreate` uses it; `feat016-options.test.ts` helper + onCreate tests pass. `npx vitest run` targeted 18 files/137 tests PASS; `npm run typecheck`/`build` PASS; `npm run lint` 1 error + `npm test` 9 failures — ALL in verifier-owned `tests/feat016-verifier.test.ts` (unused `syntheticWorld`, 3 original test-model bugs, 6 roster assertions expecting populated roster during `playing`/`overtime`). Verifier follow-up sent | Implementer report |
| 2026-12-24 | verifier | FEAT-016 independent verification (final) | PASS: `tests/feat016-verifier.test.ts` 26 tests (options/onAuth/code shape, admission incl. overtime join-in-progress + protection, `ended` join, capacity + test room, lobby-only roster keyed by seatKey, BUG-002 rematch, BUG-003 leave/drop/reconnect, 60-op deterministic roster trace, client helpers/markup); full `npm test` 66 files/613 tests, lint, typecheck, build PASS. Live probe skipped (orchestrator ran it) | Verifier report |
| 2026-12-24 | orchestrator | Release gate + live probe (port 2569) | PASS: 66 files/613 tests, lint, typecheck, build; `smoke:m4` exit 0 (`playersVisibleToA: 1`, `aoiHidClientB: true`); SDK probe: create code `UDNS36` matches 6-char alphabet regex, joinById seated, lobby JSON contains no other sessionId, joinOrCreate('arena') → different room (private), squads rejected `Squads mode is not available yet`, bad code rejected `room "ZZZZZZ" not found`, 10 seats filled, 11th join rejected `room "UDNS36" is locked` (mapped to "Room is full" by `mapJoinError` unit test). Test server on 2569 stopped; 2567 leftover untouched | Live output |
| 2026-12-24 | orchestrator | Accepted deviations / residuals | No Squads picker on Home until FEAT-017 (server rejects squads); Leave button also bound in `/test`; room-code collision pre-check is check-then-set (31^6 space, bounded 32 retries — accepted); manual browser check of Home/lobby/Copy/Leave/deep-link UI pending; `plan.md` §2.8 still stale (edit-permission-blocked; ADR-005 + RULES authoritative) | This ticket |
| 2026-12-24 | orchestrator | Commit FEAT-016 | Committed `741eb41` (`feat(net): private rooms by code, home screen, join-in-progress, remove spectators (FEAT-016)`) — 29 files; closes BUG-002, BUG-003; working tree clean | Git commit |
- **Reported:** 2026-12-23 owner rulings (ADR-005 §1–§2) — main lobby with create/join room, 6-char code + deep link, no public rooms; allow joining an ongoing match; remove spectator mode; rematch keeps connected seats; deliberate leave semantics.
- **Spec:** ADR-005 §1–§2, §5; `docs/RULES.md` §0, §1, §2.1, §3.3, §3.5, §8.1–§8.4, §9, §11 D19–D20; `plan.md` §2.8 (still stale: edit permission-blocked, see ADR-005 note); `packages/shared/src/protocol.ts`, `constants.ts`, `packages/server/src/index.ts`, `packages/server/src/room/{ArenaRoom,ArenaState}.ts`, `packages/client/src/{main.ts,index.html}`, `packages/client/src/net/*`, smoke/QA scripts.
- **Requested behavior:**
  - `/` Home screen: username, Create room (mode `ffa`/`squads` + teamCount for squads), Join room (code); `/join/<CODE>` deep link prefills/auto-joins; `/test` unchanged.
  - `onCreate`: 6-char room code (= `roomId`, alphabet `ABCDEFGHJKMNPQRSTUVWXYZ23456789`, case-insensitive, collision-checked); validate `mode`/`teamCount` in `onAuth`/`onCreate` with `ServerError`; no `LobbyRoom`/query/listing; `maxClients = MAX_PLAYERS`; autoDispose when empty.
  - Room lobby state (`seats` list with username/teamId, `mode`, `teamCount`, phase, countdown, connectedPlayers); lobby UI with copy-code and team badges.
  - Remove spectator mode: `spectators` map, `SPECTATOR_CAPACITY`, spectator branches in `onJoin`/`onDrop`/`onLeave`/`onReconnect`/`onDispose`/`resetToLobby`/sync; `/test` excess clients rejected by capacity; RULES D16 removed.
  - Admission: `waiting`/`countdown` seat up to 10; `playing`/`overtime` join-in-progress becomes a new unspawned seat (first-spawn flow, §3.3 spawn, 2.0 s protection, no runes, Overtime deaths 0; appended to `seatOrder`; team assignment via FEAT-017 when present); `ended` joiner seated for next match.
  - Rematch: connected players keep seats/teams; reserved disconnected seats dropped; fresh world/pool; closes BUG-002.
  - Deliberate leave during `playing`/`overtime`: death pipeline + immediate elimination (no reservation); transport drop keeps 60 s reservation; closes BUG-003.
  - Client: leave button, lobby username/loadout editing, clean errors for room-not-found/full.
- **Acceptance criteria:**
  - [x] Headless tests: code generation/normalization/collision; invalid options rejected; admission in every phase; late-join entry state + spawn + protection; `ended` join; rematch seat retention/reserved drop; leave vs drop; no spectator code paths remain; `/test` capacity. (`tests/feat016-admission.test.ts`, `feat016-lifecycle.test.ts`, `feat016-options.test.ts`, `feat016-verifier.test.ts`, `packages/shared/src/roomCode.test.ts`, `packages/client/src/ui/{route,lobby}.test.ts`.)
  - [x] Online harness/Playwright: SDK live probe covers create → 6-char code → `joinById` → lobby JSON → private-room `joinOrCreate` isolation → squads/wrong-code/full-room errors (11th join `locked` → "Room is full" mapping unit-tested); `smoke:m4` + `feat-001/feat-002-online` + `bug008-baseline` migrated and passing live. Playwright browser-flow + deep-link/Leave/Copy UI checks remain manual (residual; not automated in repo).
  - [x] Independent verifier PASS; reviewer CHANGES_REQUIRED → all majors/minors fixed (locked error mapping, options/code tests, lobby-only roster, mode overwrite, seat ordering, MAX_PLAYERS, `'Spectating'` string); full gate + online smoke PASS; manual browser check residual.
- **Not in scope:** public rooms, host/admin controls, matchmaking, rate limiting, manual team selection, spectator/replay.

**Handoffs**

| Date | Worker | Scope | Outcome | Evidence |
| :--- | :--- | :--- | :--- | :--- |
| 2026-12-23 | orchestrator | Owner rulings recorded; ADR-005 + RULES/TUNING/ledger docs | DONE: docs committed `197cadf`; full gate (docs-only) 57 files/492 tests, lint, typecheck, build PASS | `docs/adr/ADR-005-multiplayer-experience.md` |

## FEAT-017 — Squads mode: 2–5 teams at creation, ally minimap, no friendly damage, team win

- **Status:** done (`656fd04`).

**Handoffs**

| Date | Worker | Scope | Outcome | Evidence |
| :--- | :--- | :--- | :--- | :--- |
| 2026-12-24 | orchestrator | FEAT-017 Part C1 dispatched (options/teams/state/allies) | `squads`+`teamCount` accepted; auto-balance; squad countdown condition; `PlayerSim/PlayerSchema.teamId`; `AllySchema`/`state.allies` view-filtered own-team visibility; roster teamId; `tests/feat017-teams.test.ts` | Brief in session |
| 2026-12-24 | implementer | FEAT-017 Part C1 | DONE: `PlayerSim.teamId` + `World.addPlayer/addUnspawnedPlayer(teamId)`; `PlayerSchema.teamId`, `AllySchema`, `ArenaState.allies`; `parseRoomOptions` accepts `squads` + required `teamCount` 2–5; `SeatBinding.teamId` + `assignTeam` auto-balance; `meetsStartCondition` (seats ≥ max(minPlayers, teamCount) + every team ≥1) wired into `tickRoom`; `startMatch`/join-in-progress pass team; ally sync + own-team view filter (incl. self, enemies excluded; `StateView.has` verified with `Encoder(state)` attachment); roster teamId; existing tests updated (squads rejection → teamCount validation, synthetic `teamId` fixtures) + new `tests/feat017-teams.test.ts`. `npm test` 67 files/628 tests, typecheck, build PASS | Implementer report |
| 2026-12-24 | implementer | C1 lint fix | DONE: `tests/feat017-teams.test.ts` `StateView` type-only import; `npm run lint` clean; `feat017-teams` 15/15 | Implementer report |
| 2026-12-24 | orchestrator | FEAT-017 Part C2 dispatched (sim teammate hostility + team win) | `isSameTeam` predicate + captured `ownerTeamId` on delayed effects; sites: projectile direct hits pass-through, explosions, hazards, Volatile Overload redirection, Counter trigger, Astral Hook pass-through, Magnetic Pull targets, Spell Eater same-team no-contact, Vampiric Spark, spawn scoring excludes teammates, PvE unchanged; World `winnerTeamId` + squads `liveTeams`/`last-team`/`no-players`, Ascension team; `ArenaRoom.syncState` winnerTeamId; `tests/feat017-hostility.test.ts` | Brief in session |
| 2026-12-24 | implementer | FEAT-017 Part C2 tests | DONE: `tests/feat017-hostility.test.ts` 24 tests (direct hit pass-through, Cinder burst/field, Sticky Fuse detonation, puddle, Counter blast + teammate explosion/projectile leaving Counter window untouched, Vampiric Spark mixed/teammate, Volatile Overload skip + enemy-only redirect, Hook pass-through + enemy pull, Magnetic Pull enemy-over-teammate, Spell Eater teammate pass-through/silent Cinder destroy/two hostile eaters, spawn scoring teammate-aware anchor, PvE aggro/damage, squads Ascension/last-team with reserved reconnect seat keeping team live/no-players, FFA regressions, syncState `winnerTeamId`). No production bugs found. `npm test` 68 files/652 tests, lint, typecheck, build PASS | Implementer report |
| 2026-12-24 | orchestrator | FEAT-017 Part C3a dispatched (client state typings, team helpers, Home mode picker HTML/CSS) | `ui/teams.ts` (labels/colours A–E), `net/state.ts` `teamId` + `allies`, `lobby.ts` `formatSquadSeats`, `index.html` `#home-mode`/`#home-team-count`, CSS; C3b (`main.ts` + `render/scene.ts` wiring) next | Brief in session |
| 2026-12-24 | implementer | FEAT-017 Part C3a (client helpers/HTML/CSS) | DONE: `ui/teams.ts` (`MAX_TEAMS`, `TEAM_LETTERS`, `TEAM_COLORS`, `NO_TEAM`, `teamLabel`, `teamColor`, `teamColorCss`) + tests; `net/state.ts` optional `ClientPlayerState.teamId`, `ClientAllyState`, `ClientState.allies`; `lobby.ts` `LobbySeatEntry.teamId?` + `formatSquadSeats` + tests; `index.html` `#home-mode`/`#home-team-count`(+label); `style.css` mode styles + `[hidden]` rules. `npx vitest run packages/client` 16 files/123 tests; `npm test` 69 files/657 tests; lint/typecheck/build PASS | Implementer report |
| 2026-12-24 | orchestrator | FEAT-017 Part C3b dispatched (`main.ts` + `render/scene.ts` wiring) | Home picker payload, lobby `formatSquadSeats`/mode label, team-coloured players + local outline, minimap ally dots from `state.allies` + team colours, result banner via `winnerTeamId` + `localTeamId`, `UiState.winnerTeamId/teamCount/allies` | Brief in session |
| 2026-12-24 | implementer | FEAT-017 Part C3b (`main.ts` + `scene.ts` + state passthrough) | DONE: `#home-mode`/`#home-team-count` visibility toggle + create payload `{mode:'squads', teamCount}`/`{mode:'ffa'}`; `UiState.winnerTeamId/teamCount/allies` + `localTeamId`; `handleState` reads allies/teamCount/seat teamId; lobby `formatSquadSeats` + `Squads · N teams`; `RenderPlayer.teamId` (interpolation passthrough in `net/state.ts`) + `drawPlayer` team fill + local white ring + cache key; minimap team colours + alive ally dots in squads; `updateBanner` `winnerTeamId` VICTORY/DEFEAT — Team X wins; FFA unchanged; `joinOrCreate` only for `TEST_ROOM_NAME`. `npm test` 69 files/657 tests, lint, typecheck, build PASS | Implementer report |
| 2026-12-24 | orchestrator | Dispatch verifier + reviewer in parallel on full FEAT-017 diff | Verifier writes `tests/feat017-verifier.test.ts` + live squads SDK probe; reviewer read-only risk review (hostility completeness, team capture, team end, ally view leak, client wiring, tests) | Sessions in transcript |
| 2026-12-24 | reviewer | Read-only FEAT-017 diff risk review | CHANGES_REQUIRED: **Major** (1) `evaluateConnectionEnd` squads detection via `liveTeams.size > 0` ignores null-team players → mixed world can end `last-team` with null-team player alive or fall through to FFA `last-connected` in squads; fix with explicit `squadsMode` (World flag set by room + `any player has teamId` fallback) so squads never emits `last-connected`: `liveTeams==1` → last-team, `liveTeams==0` → no-players; regression tests. **Minor** (2) unspawned teammates' `AllySchema` entries expose pre-spawn x/y to own team → hide ally view entries until `spawned` (except self), note in RULES §8.5; (3) client `localTeamId` reset hygiene in `enterRoom`, minimap ally finite-coordinate guard + skip self duplicate; (Nit 4) remove stale `mapJoinError` 'Squads mode is not available yet' mapping + its tests. Verified sound: hostility predicate completeness across all effect sites, delayed/posthumous ownerTeamId capture (projectile/Ghost/fuse/puddle/field/hook), Ascension/endMatch/syncState wiring, room options/assignTeam/meetsStartCondition, ally view filter (no enemy leak/no sessionId), client wiring, tests not weakened | Reviewer report |
| 2026-12-24 | verifier | FEAT-017 independent verification (partial — step limit) | Artifact `tests/feat017-verifier.test.ts` 35 tests created; **orchestrator re-ran: 35/35 PASS** (3 self-inflicted test-harness fixes applied before the cap: MAX_PLAYERS auto-balance loop bound, suppress OOC regen in Vampiric direct-hit case, eliminate all seats before evaluating end). Full-suite/lint/typecheck/build + live squads probe not run by verifier | Test output; verifier summary |
| 2026-12-24 | orchestrator | Reviewer findings disposition | Batch fixes dispatched: (1) World `squadsMode` flag + `evaluateConnectionEnd` squads branch (`last-team`/`no-players`, never `last-connected`) + tests; (2) ally view visibility `spawned || self` + RULES §8.5 amended; (3) client `localTeamId` reset, minimap ally finite guard + skip self; (4) remove stale squads-error mapping + tests | Brief in session; RULES §8.5 edit |
| 2026-12-24 | implementer | FEAT-017 Part C2 (hostility + team win) | Production edits present (report lost; verified by orchestrator): new `sim/teams.ts` `isSameTeam`; `ownerTeamId` captured on projectiles/hook/fuse/puddle/Cinder field; predicate used in `area.ts`, `hookSystem.ts` (target + PC), `projectileSystem.ts` (target, PC, second target check), `runes/registry.ts` (Volatile Overload redirect + Magnetic Pull), `World.ts` (hazard ticks, spawn scoring enemy set, Counter blast team, `winnerTeamId` + `endMatch` team param + `evaluateConnectionEnd` squads `liveTeams`/`last-team`/`no-players`, Ascension passes holder team); `shared/types.ts` match-end reason `'last-team'`; `ArenaRoom.syncState` projects `winnerTeamId`. Existing suite green: 67 files/628 tests, lint, typecheck PASS. C2 test file missing → follow-up sent | `git diff`; commands |
- **Reported:** 2026-12-23 owner ruling (ADR-005 §3) — squads selected at room creation; duos and trios possible by choosing the number of teams; teammate locations on minimap; no friendly damage; win condition unchanged (one player must hold the 3 pieces).
- **Spec:** ADR-005 §3, §5; `docs/RULES.md` §0, §1, §2.1, §2.3, §2.5, §3.3, §4.6, §4.8, §5, §6, §7, §8.1–§8.3, §8.5, §9, §10 preamble, §11 D21–D23; `packages/shared/src/protocol.ts`; `packages/shared/src/constants.ts`; `packages/server/src/sim/*` (`World`, `entities`, `stats`), `packages/server/src/combat/{projectileSystem,area,hookSystem,rmb}.ts`, `packages/server/src/pve/PveSystem.ts`, `packages/server/src/room/{ArenaState,ArenaRoom}.ts`, `packages/client/src/net/state.ts`, `packages/client/src/{main.ts,render/scene.ts}`, `packages/client/index.html`.
- **Requested behavior:**
  - `mode: 'squads'` + `teamCount` 2–5 fixed at creation; synced `mode`, `teamCount`, `winnerTeamId`; `PlayerSchema.teamId` (`uint8`, `NO_TEAM = 255` in FFA); client labels Team A–E and 5 colours.
  - Auto-balance on join (fewest seated players, ties lowest index); reconnect keeps team; teams persist across rematch; countdown needs `seats ≥ max(minPlayers, teamCount)` and every team ≥ 1 seat; 10 seats immediate.
  - One `areHostile`/`areEnemies` predicate used by every site: projectile direct hits (pass through teammates), explosions (Cinder burst/field, Sticky Fuse, Volatile Overload, Counter blast), hazards (puddles/fields), Astral Hook (ignore/pass through), Magnetic Pull targeting, Counter absorb trigger, Spell Eater contact (never same-team), spawn scoring enemy set.
  - PvE mobs hostile to all; PvE/death drops free-for-all; Stone free-for-all, per-holder buffs.
  - Minimap ally visibility: view-filtered `AllySchema { teamId, x, y, alive }` in `state.allies`, own-team entries (incl. self) added to each client's `StateView` regardless of AOI; enemies remain AOI-filtered; client draws ally dots in team colour + team-coloured players in AOI; result screen names winning team.
  - Win/loss: Ascension (one player holds all 3 for 25 s) → `winnerId = holder`, `winnerTeamId = holder.teamId`, `ascension`; `liveTeams == 1` → `last-team`, `winnerTeamId` set, `winnerId = -1`; `liveTeams == 0` → `no-players`, both `-1`; FFA `winnerTeamId = -1`.
  - Removal of spectator references in `ArenaState`/sync if still present after FEAT-016.
- **Acceptance criteria:**
  - [x] Headless: friendly-fire matrix test per source (projectile pass-through, explosion/field/puddle 0, teammate explosion does not consume/trigger Counter, Volatile Overload ignores teammate projectiles, Hook pass-through, Magnetic Pull skips teammates, Spell Eater same-team no contact, spawn scoring, Vampiric Spark no heal); team auto-balance and counts; team countdown rules; `last-team`/`no-players`/`ascension` winner fields; AllySchema visibility (teammates outside AOI included, enemies never leaked; unspawned teammates hidden until first spawn); FFA regression unchanged. (`tests/feat017-teams.test.ts` 15 tests, `tests/feat017-hostility.test.ts` 28 tests, `tests/feat017-verifier.test.ts` 35 independent tests.)
  - [x] Client tests: `ui/teams.ts` labels/colours + `formatSquadSeats` + `teams.test.ts`/`lobby.test.ts`; ally minimap/team colours/result team display/lobby team UI verified via unit helper tests + source-level assertions in `tests/feat017-verifier.test.ts` and live SDK probe (minimap/banner visuals not browser-automated — manual browser check residual).
  - [x] Independent verifier PASS (`tests/feat017-verifier.test.ts` 35/35, re-run by orchestrator after verifier hit step cap); reviewer CHANGES_REQUIRED → all fixed (`World.squadsMode` + squads `evaluateConnectionEnd` never `last-connected`, unspawned-ally visibility, `localTeamId` reset, minimap ally guard/skip self, stale squads error mapping removed); full gate + online smoke + live squads probe PASS; manual browser check residual.
- **Not in scope:** team chat/pings, manual team picking, team-owned Stone pools, friendly-fire toggles, voice.

**Handoffs**

| Date | Worker | Scope | Outcome | Evidence |
| :--- | :--- | :--- | :--- | :--- |
| 2026-12-23 | orchestrator | Owner rulings recorded; ADR-005 + RULES/TUNING/ledger docs | DONE: docs committed `197cadf`; full gate (docs-only) 57 files/492 tests, lint, typecheck, build PASS | `docs/adr/ADR-005-multiplayer-experience.md` |
| 2026-12-24 | implementer | FEAT-017 reviewer fix batch | DONE: `World.squadsMode` + `evaluateConnectionEnd` squads branch (`liveTeams>1` continue; `==1` → `last-team`; `==0` → `no-players`; never FFA `last-connected`); `ArenaRoom.startMatch` sets `world.squadsMode = mode==='squads'`; ally view visibility requires `spawned || self` (RULES §8.5 amended); `main.ts` `localTeamId` reset in `enterRoom`, `uiState.allies` carry `key`, minimap skips self + non-finite coords; stale `'Squads mode is not available yet'` mapping + tests removed. Tests added for mixed squads/null-team worlds, room flag, unspawned-ally hidden→visible. `npm test` 70 files/696 tests, lint, typecheck, build PASS | Implementer report |
| 2026-12-24 | orchestrator | Release gate + live checks (port 2569) | PASS: 70 files/696 tests, lint, typecheck, build; `smoke:m4` (FFA regression, countdown 0.5) exit 0 (`playersVisibleToA: 1`, `aoiHidClientB: true`); live squads SDK probe (countdown 5, `teamCount: 2`, 4 clients): code matches 6-char regex, lobby roster teamIds `[0,0,1,1]`, `mode='squads'`, `teamCount=2`, match reached `playing`, own player teamIds `[0,1,0,1]`, each client's `state.allies` contains only own-team entries (unspawned teammates hidden: count 1 = self), `create({mode:'squads'})` without teamCount rejected `invalid_team_count`. Test servers stopped; 2567 leftover untouched | Live output |
| 2026-12-24 | orchestrator | Residuals | Manual browser check of Home mode picker, lobby team labels, team colours, minimap ally dots, result banner; minimap ally self-skip/team colours verified at source level not browser; in-world team colour for remote players relies on interpolation `teamId` passthrough (typechecked/unit-tested); `plan.md` stale (edit-permission-blocked; ADR-005 + RULES authoritative) | This ticket |
| 2026-12-24 | orchestrator | Commit FEAT-017 | Committed `656fd04` (`feat: squads mode with teams, ally visibility, no friendly fire, team win (FEAT-017)`) — 34 files; working tree clean | Git commit |

## BUG-010 — Creating/joining a room crashes the client on the first lobby state (`state.players` undefined); `welcome` message dropped before handler registration

- **Status:** done (`7c4886d`). **Severity:** Critical (game unplayable in browser after Home → Create room / Join room).
- **Reported:** 2026-12-24 by user, running `npm run deploy`: choose username → Create room → map + empty UI, status stuck at "Connecting…"; console: `@colyseus/sdk: onMessage() not registered for type 'welcome'` and `state.ts:252 Uncaught TypeError: Cannot read properties of undefined (reading 'forEach') at findLocalPlayer (state.ts:252) ← handleState (main.ts:1179)`.
- **Primary subsystem:** Client state projection (`packages/client/src/net/state.ts`, `main.ts`); secondary: room messaging timing (`packages/server/src/room/ArenaRoom.ts`).
- **Expected behavior (spec):** after Home → Create room / Join room, the client enters the room lobby, shows the lobby overlay (room code, seat list, countdown) and updates HUD/status; a client that joins is seated (RULES §8.4: every connected client in a room is a seat, no spectators); state sync must tolerate view-filtered maps (`players`, `projectiles`, `mobs`, `walls`, `drops`, `puddles`, `cinderFields`, `cinderBlasts`, `stompPulses`, `fuses`, `hooks`, `mobProjectiles`, `allies`) being absent on the wire until at least one entity is view-visible (they are `.view()`-filtered; schema v5 omits them from the decoded state while empty). The `welcome` message must reach the client's handler or the client must not depend on it.
- **Reproduction / evidence (verified live via SDK probe on port 2569):** in `waiting` phase the decoded room state has keys `[tick, simulationTime, phase, connectedPlayers, countdownSecondsLeft, winnerId, endReason, ascensionHolderId, ascensionEndsAt, archonWarning, mode, teamCount, winnerTeamId, seats, stones]` only — `players`, `projectiles`, `allies`, `mobs`, `walls`, `drops`, … are `undefined`. `findLocalPlayer` (`state.ts:252`) and `extractSnapshot` (`state.ts:262`, `:274`) call `.forEach` on `state.players` / `state.projectiles` without a guard → TypeError on the first state change. Separately, `ArenaRoom.onJoin`/`joinTestRoom` send `welcome` during the join handshake before the client's `room.onMessage(SERVER_MESSAGES.WELCOME, …)` is registered in `enterRoom`, so the SDK logs the warning, drops the message, `isSeated` stays `false` (no overlay, inputs ignored) and `sendUsername()`/`sendLoadout()` (only invoked from the welcome handler) never run.
- **Acceptance criteria:**
  - [x] `ClientState` view-filtered maps typed optional; `findLocalPlayer` returns `null` and `extractSnapshot` returns empty maps/extras when `players`/`projectiles`/etc. are `undefined`; no unguarded `.forEach` on view-filtered maps anywhere in client state readers. (`packages/client/src/net/state.ts` + `state.test.ts` lobby-shape tests; verifier tests.)
  - [x] Server defers `welcome` to the next fixed tick after join (`pendingWelcome` + `flushPendingWelcomes` at top of fixed-timestep callback, normal + `/test` join; `onReconnect` immediate + pending delete; per-client send try/catch; `onDispose` clears); existing tests updated to flush and assert payload (`tests/feat016-admission`, `feat016-verifier`, `tests/bug010-flush-wiring` exercises the real captured tick callback).
  - [x] Client does not depend on `welcome` timing: renderer created before join so `room.onMessage/onStateChange/onLeave` register synchronously in the join microtask; `isSeated = true` on room entry; username + loadout sent directly after handlers registered; welcome handler remains informational/updating.
  - [x] Regression tests: `state.test.ts` undefined-map tests; `tests/bug010-flush-wiring.test.ts` (real fixed-tick callback, reconnect dedupe, throwing-send isolation); verifier `tests/bug010-verifier.test.ts` 10 tests (lobby-shape readers, welcome deferral normal/test/reconnect/dispose, live probe); orchestrator live probe on port 2570: welcome received (`seated: true`) after handler registered post-`create()` with no "not registered" warning, lobby state `players` undefined handled; `smoke:m4` exit 0.
  - [x] Full gate (`npm test` 72 files/711 tests, lint, typecheck, build), reviewer CHANGES_REQUIRED → all 2 Medium + 2 Low fixed; manual browser check residual (user to redeploy).
- **Not in scope:** server state schema/view filtering changes; re-adding spectators.

**Handoffs**

| Date | Worker | Scope | Outcome | Evidence |
| :--- | :--- | :--- | :--- | :--- |
| 2026-12-24 | orchestrator | Intake + live reproduction (SDK probe on port 2569) | Root cause confirmed: lobby state lacks all view-filtered maps (`players` etc. undefined) → `findLocalPlayer`/`extractSnapshot` throw; `welcome` sent in `onJoin` before client registers handler (`isSeated` stays false). Brief dispatched to implementer (client guards + optional typings, server deferred `welcome` flush per tick, client default seated + immediate username/loadout send, tests) | Live probe output; this ticket |
| 2026-12-24 | implementer | BUG-010 fix | DONE: `ClientState` view-filtered maps optional + `?.forEach` guards in `findLocalPlayer`/`extractSnapshot` (+ `state.test.ts` lobby-shape tests); `main.ts` `enterRoom` sets `isSeated = true` and sends username/loadout directly (welcome handler kept); `ArenaRoom` `pendingWelcome`/`flushPendingWelcomes()` at top of fixed-timestep callback (join + test room deferred, reconnect immediate, disposed clears); `feat016-admission`/`feat016-verifier` updated (flush + `clients.push` in headless tests; not-before-flush/after-flush + payload assertions). `npm test` 70 files/698 tests, lint, typecheck, build PASS | Implementer report |
| 2026-12-24 | orchestrator | Live re-check (port 2570) + dispatch verifier/reviewer | `smoke:m4` exit 0, `feat-001-online` exit 0, `feat-002-online` exit 0; welcome probe: `welcomeReceived: true` (`seated: true`, `mode: 'ffa'`) with handler registered after `create()` resolves and **no** "not registered" warning; lobby state still has `players` undefined + `seats` size 1 (guards unit-tested). Verifier (independent tests + live probe port 2571) and reviewer (read-only) dispatched in parallel | Live output; sessions in transcript |
| 2026-12-24 | reviewer | Read-only BUG-010 fix review | CHANGES_REQUIRED: **Medium** (1) `enterRoom` awaits `SceneRenderer.create` BEFORE registering `room.onMessage(WELCOME)`/`onStateChange`/`onLeave` → in the real browser the next-tick welcome can still be dropped with the SDK warning, and a socket drop during Pixi init is missed (`connected` stays true); fix by creating the renderer before the join request (preferred) or early minimal WELCOME+onLeave handlers; (2) tests only call `flushPendingWelcomes()` directly — fixed-timestep wiring untested; add captured-callback tick test + join-then-reconnect-before-tick single-welcome test. **Low** (3) `onReconnect` should clear `pendingWelcome` (duplicate welcome if reconnect before first flush); (4) wrap per-client `sendWelcome` in try/catch in `flushPendingWelcomes`. Verified clean: guard completeness in client state readers, lobby null-local path, `isSeated=true` invariant, immediate username/loadout sends idempotent, test edits not weakened | Reviewer report |
| 2026-12-24 | orchestrator | BUG-010 reviewer fix follow-up dispatched | main.ts renderer-before-join / early handler registration; flush-wiring tick test + reconnect dedupe test; `onReconnect` pending delete; per-client send try/catch | Brief in session |
| 2026-12-24 | verifier | BUG-010 independent verification | Artifact `tests/bug010-verifier.test.ts` (10 tests, orchestrator rerun 10/10 PASS): lobby-shape `findLocalPlayer`/`extractSnapshot` no-throw, welcome deferral normal/test-room, reconnect immediate, dispose clears pending, left-before-flush safe, live probe on port 2571 (welcome received after `create()` with no "not registered" warning). Verifier session closed without report text; artifact + rerun evidence used | Test output; verifier file |
| 2026-12-24 | implementer | BUG-010 reviewer fix follow-up | DONE: `main.ts` renderer created before join via memoized `getRenderer()` (`enterRoom(room, testMode, renderer)`, no `await` before handler registration); `onReconnect` deletes `pendingWelcome`; `flushPendingWelcomes` per-client try/catch; new `tests/bug010-flush-wiring.test.ts` (captures real `setFixedTimestep` callback → welcome once after tick, reconnect-before-tick single welcome, throwing send isolated). `npm test` 72 files/711 tests, lint, typecheck, build PASS | Implementer report |
| 2026-12-24 | orchestrator | Release gate + live re-check (port 2570) | PASS: 72 files/711 tests, lint, typecheck, build; `smoke:m4` exit 0 (`aoiHidClientB: true`); welcome probe: `welcomeReceived: true` (`seated: true`) with handler registered after `create()` resolves, no "not registered" warning, lobby state `players` undefined + `seats` 1 handled; changed-file review confirmed no `await` before `room.on*` registration in `enterRoom` | Live output; diff |
| 2026-12-24 | orchestrator | Residuals | Manual browser check after `npm run deploy` (Create room shows lobby overlay, inputs usable, no console errors); renderer now initialised on Home during join attempts (canvas exists on home screen during/failed join, reused on retry — accepted); verifier report text lost (artifact + rerun used) | This ticket |
| 2026-12-24 | orchestrator | Commit BUG-010 | Committed `7c4886d` (`fix(client): tolerate view-filtered lobby state, defer welcome to next tick (BUG-010)`) — 9 files, +775/−20; working tree clean | Git commit |

## FEAT-018 — Lobby owner, in-lobby mode/team settings, owner-started 5 s countdown

- **Status:** done (`0006f3a`; owner ruling ADR-006)
- **Spec:** `docs/adr/ADR-006-lobby-owner-teams-stone-drop.md`; `docs/RULES.md` §1, §8.1, §8.2, §8.4, §8.5, §9, §11 (D19, D21); `docs/TUNING.md` §1.
- **Requested behavior:**
  - Room creator (first seat) is owner; synced as non-sensitive `state.ownerSeatKey`; `WelcomeMessage` carries recipient `seatKey`. Owner disconnect/leave/elimination/expiry transfers ownership to earliest still-connected seat in `seatOrder` (skip dropped); cleared if none; no reclaim on reconnect.
  - Owner-only `room-options` in `waiting`: `{mode, teamCount}` (FFA/Squads; Squads requires 2–5); state updated; team reconciliation (FFA clears teams; Squads keeps valid teams and auto-balances invalid/new to fewest, ties lowest).
  - Owner-only `start-game` in `waiting` starts 5 s countdown (`LOBBY_COUNTDOWN_SEC = 5`; env `ARENA_COUNTDOWN_SECONDS` still overrides). No auto-start, no min players, no team-coverage condition, no 10-seat immediate start; countdown runs to expiry regardless of joins/leaves/team changes; empty teams/solo owner allowed.
  - Home create screen no longer asks mode/team count; client creates `{username}` (server defaults FFA). Server creation options still accepted/validated for compatibility/tests.
  - Client lobby shows owner controls (mode, team count when Squads, Start Game) only to the owner in `waiting`; countdown status/banner uses 5 s.
- **Acceptance criteria:**
  - [x] Headless tests: ownership assignment/transfer/clear/no-reclaim, welcome `seatKey` privacy, owner-only/phase-gated `room-options` and `start-game`, mode/team reconciliation, manual 5 s countdown with no auto-start/cancel, solo/empty-team start (`tests/feat018-020-verifier.test.ts`; rewritten `tests/feat017-teams.test.ts`; updated `tests/feat016-verifier.test.ts`, `tests/feat017-verifier.test.ts`, `tests/bug010-verifier.test.ts`).
  - [x] Client lobby owner controls wired (`#lobby-owner-controls`, `#lobby-mode`, `#lobby-team-count`, `#start-game-button`); non-owner cannot trigger (server + client gating); Home picker removed.
  - [x] Existing auto-start tests and scripts migrated to explicit owner `start-game` without weakening (`smoke-m4`, `feat-001/002-online`, `bug008-baseline`).
  - [x] Independent verifier PASS (100 targeted tests); reviewer no blocking findings (sim/server + client); full gate 73 files/748 tests + lint/typecheck/build + live port 2571 smoke/probe PASS; manual browser check residual.
- **Handoffs (2026-12-24):** orchestrator recorded ADR-006/RULES/TUNING/ledger; implementer shared/server (protocol messages/validators, welcome `seatKey`, `ArenaState.ownerSeatKey`, owner tracking/transfer, manual countdown, handlers) and client (Home simplification, owner controls, helpers/tests); implementer migrated scripts + rewrote `feat017-teams` start-condition tests; verifier wrote independent tests and updated stale verifier files; reviewer reviewed sim/server and client diff; orchestrator ran full gate + live port 2571 checks; live probe `scripts/qa/feat018-online.mjs` (3 clients: seatKey privacy, owner-only options/start, manual teams A/B=0 C=1 with team 2 empty, ownership transfer, start stays `playing`). Residuals: README edits permission-blocked; manual browser layout check; welcome-loss fallback not implemented (owner controls rely on deferred `welcome.seatKey`); Squads with a single occupied team starts then immediately ends as `last-team` per existing RULES §8.3 (probe adjusted to two live teams + empty third team); `feat008-online` timing flaked only under concurrent script load and passes alone.

## FEAT-019 — Squads lobby team boxes and manual team selection

- **Status:** done (`0006f3a`; owner ruling ADR-006)
- **Spec:** `docs/adr/ADR-006-lobby-owner-teams-stone-drop.md`; `docs/RULES.md` §8.5, §9, §11 (D21).
- **Requested behavior:**
  - Any seated connected player can send `select-team {teamId}` in Squads `waiting`/`countdown`; valid `0..teamCount-1`; no cap; empty teams allowed; invalid/FFA/wrong-phase ignored.
  - Joins still auto-balance initially; reconnect/rematch keep teams; joining live match cannot switch until lobby.
  - Lobby UI: FFA keeps current single nametag list; Squads renders 2–5 colour-coded team boxes showing nametags and a Join button per box; clicking moves the player's nametag to that box; empty boxes remain visible.
- **Acceptance criteria:**
  - [x] Server `select-team` handler + shared validation; no team size/occupancy constraints; roster sync updates (`handleSelectTeam`; verifier tests for no-cap/empty teams/gating; live probe teams A/B=0, C=1, team 2 empty).
  - [x] Client Squads team boxes with colours, nametags, owner marker, Join/Your team button, empty state, own-team highlight; FFA list preserved with owner marker; markup/helper/wiring tests (`ui/lobby.test.ts`, verifier source contracts).
  - [x] Headless tests for manual selection waiting/countdown, invalid/FFA/playing rejection, empty teams, no cap, late join auto-balance, rematch persistence.
  - [x] Independent verifier PASS; reviewer client review no blocking findings; full gate + live probe PASS; manual browser visual check residual.
- **Handoffs (2026-12-24):** shared/server `handleSelectTeam`/`reconcileTeams`/roster sync; client `groupLobbyTeams`/`isRoomOwner`/`formatLobbySeats(ownerSeatKey)` + team-box rendering; verifier tests; live probe port 2571; residual: manual browser visual check, single-live-team Squads immediate `last-team` per existing win rule.

## FEAT-020 — Drop Philosopher's Stone pieces button

- **Status:** done (`0006f3a`; owner ruling ADR-006)
- **Spec:** `docs/adr/ADR-006-lobby-owner-teams-stone-drop.md`; `docs/RULES.md` §5, §6, §9, §11 (D24, D25).
- **Requested behavior:**
  - `drop-stone` client message drops all carried Stone pieces at the player's position (nearest open floor) as normal Stone drops (radius 16, never dissolve, free-for-all), each with `droppedBy = player.id` self-pickup guard; cancels active Ascension if holder; recomputes stats once; allowed while protected/Overloaded/grappled/pulled; not a cast; no-op otherwise.
  - HUD button visible only when local player is alive, spawned, in playing/overtime, and `stonesMask != 0`; clicking sends `drop-stone`; no gameplay input leak.
  - Win condition unchanged (one player holds all 3 for 25 s); teammates consolidate via drop + walk-over.
- **Acceptance criteria:**
  - [x] World `dropCarriedStonesVoluntary` + room `handleDropStone` + shared `isValidDropStoneMessage`; tests for drop metadata/guard/ascension/stats/no-op/protected/overloaded/not-a-cast/self-pickup boundary/teammate+enemy pickup/split-team no-ascension (verifier independent tests + reviewer sim review).
  - [x] Client button markup/helper/wiring tests (`shouldShowDropStoneButton`; `ui/hud.test.ts`; verifier source contracts); hidden when not carrying/not spawned/dead/test; input isolation via `.hud--left`.
  - [x] Independent verifier PASS; reviewer no blocking findings on World drop path; full gate; live probe sends `drop-stone` no-op safely; manual browser click/visibility check residual.
- **Handoffs (2026-12-24):** `World.dropCarriedStonesVoluntary`, `ArenaRoom.handleDropStone`, client Drop Stone button/helper; verifier tests; residual manual browser check.

## FEAT-021 — Configure Cloudflare Pages client deployment and verify WebSocket URL env override

- **Status:** done (`ade0c2b`)
- **Spec:** user request 2026-12-24; `README.md`; `packages/client/src/net/serverUrl.ts`; `.gitignore`
- **Primary subsystem:** `packages/client/public/_redirects`, `.node-version`, `packages/client/.env.example`, `README.md`
- **Reported:** 2026-12-24 by user ("I need to configure this project to deploy on cloudflare pages... Make sure the client reads your WebSocket URL from an environment variable")

**Findings (orchestrator intake)**

- `packages/client/src/main.ts:96` already reads `import.meta.env.VITE_SERVER_URL` and passes it to `resolveServerUrl`; an explicit value wins over the derived `ws(s)://<location.hostname>:2567` fallback. No production server address is hardcoded in source. Canonical env var is `VITE_SERVER_URL` — keep it; do not add a second `VITE_WS_URL` alias.
- No Cloudflare Pages config exists yet: no SPA fallback (`_redirects`), no Node version pin, no `.env.example`, no README deployment section.
- Cloudflare Pages is static hosting only; the Colyseus server must be hosted separately and reachable over `wss://` (Pages serves HTTPS, so browsers block mixed-content `ws://`).

**Requested behavior**

- Configure the Vite client for static deployment on Cloudflare Pages while `VITE_SERVER_URL` (Vite build-time env) supplies the WebSocket server URL.

**Acceptance criteria**

- [x] `VITE_SERVER_URL` stays the single override env var; existing `resolveServerUrl` behavior/tests unchanged (`serverUrl.test.ts` green). No production URL hardcoded in source.
- [x] `packages/client/public/_redirects` contains `/* /index.html 200` and is copied to `packages/client/dist/_redirects` so deep links `/test` and `/join/<CODE>` serve the SPA.
- [x] `.node-version` at repo root pins `22.12.0` (matches `engines.node >=22.12.0`).
- [x] `packages/client/.env.example` documents `VITE_SERVER_URL` (local default `ws://localhost:2567`; production example `wss://<server-host>`), not gitignored (`.gitignore` keeps `!.env.example`).
- [x] `README.md` adds a Cloudflare Pages section: static client only + separate WSS Colyseus server; Pages settings (root `/`, build command that builds shared + client, output directory `packages/client/dist`, Node 22 via `.node-version`/`NODE_VERSION`); set `VITE_SERVER_URL=wss://<server-host>` for Production and Preview; env is baked at build time so changes need a redeploy; SPA routes `/test` and `/join/<CODE>` work; mixed-content warning.
- [x] Production build with `VITE_SERVER_URL=wss://example.test npm run build` embeds `wss://example.test` in `packages/client/dist` assets (verifier checks); build without env still compiles.
- [x] `npm test`, `npm run lint`, `npm run typecheck`, `npm run build` pass; verifier PASS; working tree contains only expected files.

**Not in scope**

Hosting/provisioning the Colyseus server (e.g. Cloudflare Workers/Durable Objects, Fly.io, Render), renaming `VITE_SERVER_URL`, changing `resolveServerUrl` runtime fallback or game rules, adding deploy automation/wrangler dependency or CI workflow, changing client behavior.

**Handoffs**

| Date | Worker | Scope | Outcome | Evidence |
| :--- | :--- | :--- | :--- | :--- |
| 2026-12-24 | orchestrator | Intake + triage | Client env wiring verified (`main.ts:96`, `serverUrl.ts`); no Pages config present. Brief dispatched to implementer | This ticket |
| 2026-12-24 | implementer | Cloudflare Pages config + README + env typing | DONE (hit step limit before checks; orchestrator inspected diff): `packages/client/public/_redirects`, `.node-version`, `packages/client/.env.example`, README `## Cloudflare Pages`, `ImportMetaEnv.VITE_SERVER_URL`; no runtime/test/server changes | Diff |
| 2026-12-24 | verifier | Independent verification | PASS: `npm test` 73 files/748 tests, lint/typecheck/build PASS; `dist/_redirects` identity with public; env build embeds `wss://example.test` in `index-*.js`, clean rebuild removes it; preview `/test` and `/join/ABC123` 200 with SPA HTML; `.env.example` not gitignored; `.node-version` exact; README accurate; expected file set only. Residual: actual Cloudflare Pages deploy/live WSS host is external; pre-existing `npm run deploy` process (PID 2444) left untouched | Verifier report |
| 2026-12-24 | orchestrator | Release gate | PASS: 73 files/748 tests, lint, typecheck, build; diff scope checked (5 changed/new files + ledger); no online smoke needed (config/docs/env typing only) | This ticket |
| 2026-12-24 | orchestrator | Commit FEAT-021 | Committed `ade0c2b` (`feat(deploy): configure Cloudflare Pages client deployment and env WS URL (FEAT-021)`) — 6 files, +83; working tree clean | Git commit |

## BUG-011 — Cloudflare Workers deploy fails: `_redirects` `/* /index.html 200` rejected as infinite loop

- **Status:** done (`52008ee`)
- **Severity:** High (blocks deployment)
- **Primary subsystem:** Cloudflare Workers Static Assets config (`wrangler.jsonc`, `packages/client/public/_redirects`, `.node-version`, `README.md`)
- **Reported:** 2026-12-24 by user with Cloudflare Workers Build log:
  - build command `npm run build --workspace=@spellrune/shared && npm run build --workspace=@spellrune/client` succeeded;
  - deploy command `npx wrangler deploy` read 25 files from `packages/client/dist`, then failed: `Invalid _redirects configuration: Line 1: Infinite loop detected in this rule. This would cause a redirect to strip .html or /index and end up triggering this rule again. [code: 100324]`.
  - log also shows `EBADENGINE eslint-visitor-keys@5.0.1` requires Node `^20.19.0 || ^22.13.0 || >=24`, current `22.12.0` (from `.node-version`).

**Root cause**

The project now deploys as Cloudflare Workers Static Assets via `wrangler.jsonc` (commit `c06f6a7`). Workers validates `_redirects` more strictly than Pages: `/* /index.html 200` normalizes `/index.html` to `/` and is rejected as an infinite loop. Workers SPA fallback must use `assets.not_found_handling: "single-page-application"` in `wrangler.jsonc`, not `_redirects`.

**Expected behavior**

Static client deploys via `npx wrangler deploy`; deep links `/test` and `/join/<CODE>` serve the SPA without `_redirects`.

**Acceptance criteria**

- [x] Remove `packages/client/public/_redirects`; built `packages/client/dist` contains no `_redirects`.
- [x] `wrangler.jsonc` keeps `assets.directory: "./packages/client/dist"` and adds `"not_found_handling": "single-page-application"` (valid JSONC).
- [x] `.node-version` bumped to `22.15.1` (>=22.13, matches local Node used for gates) and README `NODE_VERSION` example updated; engine warning gone from Cloudflare build.
- [x] README Cloudflare section updated to the actual Workers Static Assets flow: build command (`npm run build --workspace=@spellrune/shared && npm run build --workspace=@spellrune/client`), deploy command `npx wrangler deploy`, `wrangler.jsonc` SPA fallback (`not_found_handling`), `VITE_SERVER_URL` build env var; note classic Pages still works (default SPA fallback when no `404.html`/`_redirects`).
- [x] `npm test`, `npm run lint`, `npm run typecheck`, `npm run build` pass; `npx wrangler deploy --dry-run` (if available) accepts config; independent verifier PASS; only scoped files changed.

**Not in scope**

Hosting the Colyseus server, adding a custom Worker script, changing client/server behavior or game rules, adding Cloudflare CI config.

**Handoffs**

| Date | Worker | Scope | Outcome | Evidence |
| :--- | :--- | :--- | :--- | :--- |
| 2026-12-24 | orchestrator | Intake + root cause | Workers Static Assets rejects `_redirects` SPA rule; use `assets.not_found_handling`; bump Node pin. Brief dispatched to implementer | User build log; `wrangler.jsonc`; this ticket |
| 2026-12-24 | implementer | Remove `_redirects`, add `not_found_handling`, bump Node pin, update README | DONE: 73 files/748 tests, lint/typecheck/build PASS; dist has no `_redirects`; `wrangler deploy --dry-run` exit 0 (24 assets); `.wrangler` temp cleaned | Diff |
| 2026-12-24 | verifier | Independent verification | PASS: full gate green; `packages/client/public` absent, dist `index.html` + assets only; `wrangler.jsonc` valid JSONC with `not_found_handling`; `npx wrangler@4 deploy --dry-run` exit 0, no error 100324; `.node-version` exact `22.15.1`; README accurate; expected files only. Residual: `wrangler dev` local probe blocked by local workerd compat-date cap 2026-12-21 (wrangler 4.172.1; deploy dry-run fine); actual Cloudflare deploy external | Verifier report |
| 2026-12-24 | orchestrator | Release gate | PASS: 73 files/748 tests, lint, typecheck, build; `dist/_redirects` absent, `public/` absent; diff scope checked | This ticket |
| 2026-12-24 | orchestrator | Commit BUG-011 | Committed `52008ee` (`fix(deploy): use Workers SPA fallback instead of invalid _redirects (BUG-011)`) — 5 files, +67/−14 incl. `_redirects` deletion; working tree clean | Git commit |
