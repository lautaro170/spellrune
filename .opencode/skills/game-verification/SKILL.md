---
name: Game Verification
description: Use when verifying a feature or bug fix in Philosopher's Stone Arena, reproducing a defect, choosing the right test layer, measuring latency/performance, or issuing a PASS/FAIL verification report.
---

# Game Verification

This skill defines how to verify Spellrune behavior independently and produce evidence. It is used by the verifier and by the orchestrator when planning verification.

## Core rules

1. **Verify behavior, not the implementer's story.** Derive expectations from `docs/RULES.md`, `docs/TUNING.md`, `plan.md`, and the ticket—not from the diff.
2. **Reproduce before fix.** For behavior defects, add the smallest failing test or deterministic script first and confirm it fails for the expected reason. If reproduction is not automatable, document a precise manual protocol and expected observations.
3. **Test the lowest layer that can prove the behavior.** Use headless simulation for rules; pure client helper tests for prediction/interpolation; SDK smoke for room/AOI/protocol integration. Do not jump to browser/manual checks when a deterministic test can prove the point.
4. **No test weakening.** Never delete, skip, loosen, or rewrite existing assertions to get green. If an existing test looks wrong, report it with spec citations for the orchestrator.
5. **Every bug gets one clear regression.** Add coverage for the reported failure and the closest genuinely risky boundaries; avoid redundant assertions and test clutter.
6. **Determinism.** In simulation tests pass a fixed seed and a synthetic map (`{ ...STARTER_MAP, colliders: [], camps: [], sanctums: [] }` unless PvE is under test) so unrelated mobs/archons do not interfere. Step fixed `SIM_DT_SEC`; avoid real timers/sleeps and avoid relying on wall-clock time.

## Choose the test layer

| Goal | Layer / location | How |
| :--- | :--- | :--- |
| Rules, spells, runes, stats, drops, PvE, lifecycle | `packages/server/src/**/*.test.ts` using `World` directly | Fixed seed, explicit `enqueueInput`, `world.step(SIM_DT_SEC)`; inspect state rather than internals. Use real `STARTER_MAP` when testing PvE/sanctums/camps. |
| Client prediction / interpolation / snapshot mapping | `tests/prediction.test.ts`, `packages/client/src/**/*.test.ts` | Pure helpers only; no DOM/WebGL. |
| Room/AOI/protocol online integration | `scripts/smoke-m4.mjs` (and new `scripts/qa/*` when needed) | Build server/shared first; start server with `ARENA_MIN_PLAYERS=2`, `ARENA_COUNTDOWN_SECONDS=0.5`; run with Node using `@colyseus/sdk`. |
| Latency / performance | `scripts/qa/*` measurement script + baseline/after comparison | Fixed scenario, same machine/build mode, multiple samples; report median/p95 and variance. |

Useful commands (Windows PowerShell-friendly; use `workdir` at repo root):

- Targeted test: `npx vitest run packages/server/src/<area>/<file>.test.ts` (add `-t "<name>"` for one test)
- Full tests: `npm test`
- Lint: `npm run lint`
- Types: `npm run typecheck`
- Production build: `npm run build`
- Online smoke (after building shared/server): `npm run smoke:m4` with the server running in another process

For this repo, `npm run typecheck` builds `shared` first; `npm run build` builds shared, server, and client. Do not run smoke against a stale `packages/server/dist`; rebuild first.

## Interaction and edge-case coverage

When relevant, verify from `docs/RULES.md`'s matrix rather than only the happy path:

- projectile ordering/first-hit, silent destroy, wall/runic-wall collisions;
- Counter vs direct hit, explosion, hazard, Astral Hook;
- Mirror World/Boomerang/Ghost Shot origin + delayed-copy behavior;
- Spell Eater contacts including hook in flight;
- Sticky Fuse only from direct hits, Arcane Trail puddles never triggering it;
- Phase Stride thin vs thick walls, anti-trap;
- Rune pool conservation, death/Spark/Lucky Charm, swap range, dissolve, return on elimination;
- PvE timers (camp 45 s after clear, Warden 150 s from death, Archon warning/schedule);
- Stones: all pieces dropped, partial carriers, Ascension start/cancel/win, disconnect/reconnect/last-seat end.

Do not add tests for combinations that cannot occur or where the spec explicitly rules the interaction out.

## Performance / latency measurements

An anecdote is not evidence. Before accepting a latency/performance fix:

1. Define the metric and scenario in the ticket (e.g., input-to-confirmation delay, policy/rAF delta, projectile visible offset at a fixed simulated RTT, server tick cost).
2. Capture baseline on the unchanged build with the exact same command, seed, RTT/jitter settings, and sample count.
3. After the fix, rerun the same measurement; report both distributions (at least median and worst observed, or p95 if sample size permits).
4. Include regression checks: no rule behavior changed unless intended, no AOI leaks, full tests/lint/typecheck/build still pass.

For client/perceived-lag bugs, separate measurement of client render timing from server tick/network/state effects before proposing a fix.

## PASS/FAIL discipline

- **PASS** only when the relevant test/measurement runs successfully and the output is shown or summarized with exact commands.
- **FAIL** with the minimal failing assertion, command, and observed vs expected result.
- **BLOCKED** when setup/environment or an ambiguous rule prevents a reliable verdict.
- If you add a test that passes both before and after the fix, it is not a regression test for that defect; explain why.

Use `references/verification-report.md` for the report structure.
