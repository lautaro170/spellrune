---
name: Release Gate
description: Use before committing or closing a verified bug/feature in Philosopher's Stone Arena, to enforce regression coverage, full checks, clean diffs, ledger updates, and safe commit hygiene.
---

# Release Gate

Run this checklist in the orchestrator session before every commit that closes a ticket, feature, or milestone. If any required check fails, do not commit; return the ticket to the responsible worker.

## 1. Change review

- `git status --short` shows only intended files. Investigate unexpected edits or untracked artifacts; do not commit temp/debug files, logs, screenshots, or secrets.
- Inspect the diff (`git diff` / `git diff --cached`) for accidental debug output, unrelated refactors, formatting churn, weakening of tests, or `.opencode` edits outside the task.
- Confirm architecture boundaries: `shared` has no server/client/engine imports; simulation modules have no Colyseus/room imports; client has no server imports.

## 2. Verification evidence

For a behavior change or bug fix, require from `verifier`:

- a regression test or deterministic measurement that failed before the fix and passes now (or a documented reason it is not automatable);
- targeted test result and related regression tests;
- PASS/FAIL/ BLOCKED verdict with exact commands and observations.

Run the full gate locally before committing:

1. Targeted check (when useful for diagnosing a failure)
2. `npm test`
3. `npm run lint`
4. `npm run typecheck`
5. `npm run build`
6. Online smoke when the change touches networking, room lifecycle, AOI, schemas, or client/server integration:
   - rebuild shared/server first (`npm run build`);
   - start server with `ARENA_MIN_PLAYERS=2` and `ARENA_COUNTDOWN_SECONDS=0.5` (or appropriate test settings);
   - run `npm run smoke:m4` and stop the test server afterward.

Fix the issue and repeat the full gate after any failure. Do not commit with known failing checks or report a skipped check as passing.

## 3. Ledger and ticket

Update `docs/qa/TASK_LEDGER.md` and the ticket/bug section:

- status `verified` before commit, `done` after commit;
- files changed and summary of root cause/fix;
- verification evidence (commands/results, test names);
- commit hash and any residual risks.

## 4. Commit

Use a focused message:

- `fix:` for bug fixes (include ticket ID where useful, e.g., `fix(net): reduce projectile display latency (BUG-001)`)
- `feat:` for new behavior, `test:` for test-only, `docs:` for docs, `refactor:`/`chore:` for maintenance.

Stage only intended files, commit, and verify `git status --short` is clean. Do not push, tag, force-reset, or publish unless the user explicitly requests it.

## 5. Report

Report to the user only after the commit succeeds:

- ticket/feature and root cause/fix summary;
- verification evidence with exact commands and outcomes;
- commit hash;
- residual risks or follow-ups.
