---
name: Bug Triage
description: Use when a defect, playtest issue, regression, or failing check is reported, to create or update a ticket, reproduce it, classify severity/subsystem, and write a complete delegation brief for the production team.
---

# Bug Triage

Use this skill at the start of every bug or change request. Triage is complete only when the ticket can be handed to a worker without guessing.

## 1. Check the ledger first

Open `docs/qa/TASK_LEDGER.md`.

- If the issue already exists, update the ticket instead of creating a duplicate.
- Otherwise assign the next `BUG-###` ID and copy the structure from `references/ticket-template.md`.
- Record the source of the report and the date.

## 2. Pin down expected behavior

Read only the relevant sections of:

1. `docs/RULES.md` and `docs/TUNING.md` (accepted behavior and baseline values)
2. `plan.md` (architecture amendments and milestone contracts)
3. `Description.md` / `Architecture.md` (background; superseded where the above are newer)

Write the expected behavior as a testable statement with a spec reference. If the spec is ambiguous, contradictory, or the issue is a balance/design choice, do **not** invent a rule. Mark the ticket `needs-decision` and escalate to the user.

## 3. Reproduce and scope

Capture the smallest concrete reproduction:

- exact commands, inputs, seed, player positions/spells/runes, timing, and observed vs expected output;
- screenshots/logs only as evidence; summarize the relevant facts in the ticket;
- if not yet reproducible, say what is missing (build/version, client, network conditions).

Classify the subsystem(s) using the routing table below. A ticket may cross layers; name the primary layer and the suspected secondary layer.

| Subsystem | Typical files / signals |
| :--- | :--- |
| Rules/tuning data | `docs/RULES.md`, `docs/TUNING.md`, catalogs in `packages/shared/src/` |
| Simulation core | `packages/server/src/sim/` — stats, movement, timers, respawn, match rules |
| Combat/projectiles | `packages/server/src/combat/` — cast snapshots, TOI events, walls, explosions, hook/counter |
| Runes/economy | `packages/server/src/runes/`, `packages/server/src/match/RunePool.ts`, `drops.test.ts` |
| PvE | `packages/server/src/pve/` |
| Match/session | `packages/server/src/match/`, `packages/server/src/room/ArenaRoom.ts` |
| Networking/AOI | `ArenaRoom.ts`, `ArenaState.ts`, `inputSanitizer.ts`, `packages/client/src/net/`, `scripts/smoke-m4.mjs` |
| Client/render/input | `packages/client/src/main.ts`, `render/`, `packages/client/index.html`, `style.css` |
| Client prediction/interpolation | `packages/client/src/net/prediction.ts`, `state.ts`, `tests/prediction.test.ts` |

## 4. Choose severity and workflow

| Severity | Meaning |
| :--- | :--- |
| **Critical** | Match unplayable/corrupt, crash/DoS, server down, or serious security/privacy leak. |
| **High** | Core rule or objective broken, exploit/cheat, major netcode desync, loss of progress/economy integrity. |
| **Medium** | Feature behaves incorrectly in realistic play, noticeable latency/performance defect, or missing important edge case. |
| **Low** | Cosmetic/clarity issue or minor edge case with workaround. |

Pick the smallest workflow that fits:

- **Direct:** documented value/typo/single-file change → `implementer` → `verifier` rerun.
- **Standard:** behavior defect → `verifier` writes a failing regression/measurement first → `implementer` fixes → `verifier` validates.
- **High-risk:** shared simulation core, netcode/protocol, lifecycle, AOI, collision, security input → Standard + `reviewer`.
- **Investigation:** cause unknown and potentially broad → parallel read-only `explore`/`verifier` probes, then one implementer once evidence is clear.

## 5. Write the delegation brief

Use `references/handoff-template.md` for each worker. The brief must state:

- objective and ticket ID;
- relevant spec files and the expected behavior;
- reproduction/measurement and current evidence;
- owned files/modules and explicit non-goals;
- acceptance checks and stop condition.

Do not paste whole logs or conversation history; reference paths and summarize only decision-relevant facts. One writer per shared file at a time.

## 6. Maintain status and stop rules

Statuses in the ledger: `triage`, `reproducing`, `ready`, `in-progress`, `verifying`, `review`, `verified`, `blocked`, `needs-decision`, `done`.

- A worker gets at most two failed attempts on a brief, then re-triage.
- A ticket gets at most two verify/review cycles, then escalate with the evidence.
- Mark `done` only when verification evidence is recorded and (if applicable) the fix is committed through the release gate.
- Record every handoff result as a short note in the ticket: worker, outcome, evidence pointer.
