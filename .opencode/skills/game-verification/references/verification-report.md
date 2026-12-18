# Verification report — <ticket ID>

- **Verdict:** PASS | FAIL | BLOCKED
- **Scope verified:** one or two sentences (what behavior/acceptance criteria)
- **Spec references:** `docs/RULES.md` §..., `docs/TUNING.md` ..., ticket BUG-###

## Reproduction (pre-fix, when applicable)

- Command/script:
- Expected failure:
- Observed failure/output:
- Seed / setup / timing:

## Tests added or changed

- Path: test name — what it proves
- (or "None — verification only" with reason)

## Commands and results

| Command | Result | Notes |
| :--- | :--- | :--- |
| `npx vitest run ...` | pass/fail (counts) | targeted |
| `npm test` | pass/fail (counts) | full suite |
| `npm run lint` | pass/fail | |
| `npm run typecheck` | pass/fail | |
| `npm run build` | pass/fail | |
| smoke/measurement command | result | baseline vs after for measurements |

## Evidence and residual risk

- Expected vs actual behavior; include failure excerpt when FAIL.
- Baseline / after numbers for performance or latency work.
- Unverified areas or assumptions: write "None" if fully covered.

## Recommended action

e.g., "Ready for orchestrator release gate" or "Return to implementer: <specific gap>" or "Escalate: <ambiguity>".
