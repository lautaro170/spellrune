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
| BUG-001 | triage | Medium (unverified) | Client/render + netcode latency | Projectile display feels slightly laggy in multiplayer playtest | orchestrator | Needs a precise metric + reproducible baseline measurement before assigning a fix. |
| FEAT-001 | done | High | Client UI + protocol + session/respawn | Pre-match loadout screen reused as death/revive screen | orchestrator | Committed `5f7ba42`. Headless PASS (155 tests), online smoke + SDK QA PASS, reviewer APPROVE after username-input fix; full gate (test/lint/typecheck/build/smoke/QA) green. |
| BUG-002 | triage | Medium | Match/session rematch lifecycle | `resetToLobby` keeps seats/seatOrder instead of clearing seats for rematch | orchestrator | Pre-existing baseline behavior flagged by FEAT-001 reviewer; `RULES.md` §8.1 says seats cleared and clients must re-seat. Needs triage/decision on reseat flow. |
| BUG-003 | triage | Medium | Match/session disconnect lifecycle | Graceful `onLeave` during live match eliminates immediately instead of 60 s reconnect reservation | orchestrator | Pre-existing baseline behavior flagged by FEAT-001 reviewer; `RULES.md` §8.2 reserves the seat for 60 s on disconnect (`onDrop` does, `onLeave` does not). Needs triage/decision on deliberate leave semantics. |

### BUG-001 — Projectile display feels slightly laggy in multiplayer playtest

- **Status:** triage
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

## BUG-002 — `resetToLobby` retains seats/seatOrder across rematch

- **Status:** triage; pre-existing baseline issue found while reviewing FEAT-001.
- **Evidence:** `packages/server/src/room/ArenaRoom.ts` `resetToLobby` nulls `world` and replaces views but leaves `seats`/`seatOrder`; `tickRoom` can immediately satisfy `minPlayers` and start the next countdown. Conflicts with `docs/RULES.md` §8.1 ("seats cleared... they must seat again").
- **Next step:** Decide whether to clear seats and add a re-seat/lobby flow, or amend the rule; not part of FEAT-001.

## BUG-003 — Graceful `onLeave` during live match skips reconnect reservation

- **Status:** triage; pre-existing baseline issue found while reviewing FEAT-001.
- **Evidence:** `ArenaRoom.onLeave` calls `removeSeat(sessionId, active)` which runs `disconnectPlayer` + `eliminatePlayer` immediately; `onDrop` uses the 60 s `allowReconnection` reservation. `docs/RULES.md` §8.2 reserves the seat for 60 s on disconnect.
- **Next step:** Confirm whether explicit leave should be an immediate forfeit (document) or follow the 60 s reservation path; not part of FEAT-001.
