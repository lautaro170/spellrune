# Delegation brief — <ticket ID> — <worker>

- **Objective:** one or two sentences describing the concrete outcome.
- **Spec / expected behavior:** files/sections that define correctness; quote only the relevant line when needed.
- **Reproduction / current evidence:** exact commands, seed/positions/inputs, observed vs expected; link the ticket and test/script paths.
- **Owned files/modules:** paths the worker may change.
- **Non-goals / out of scope:** nearby refactors, tuning, or features not to touch.
- **Constraints:** architecture rules from `plan.md`/`Architecture.md` that matter here; e.g., deterministic simulation, no cross-layer edits, no test weakening.
- **Acceptance checks:** targeted test/measurement, required commands, and report sections expected.
- **Stop condition:** when to stop and return `BLOCKED` or `NEEDS_ORCHESTRATOR` instead of continuing.
- **Effort level:** quick / standard / thorough, with the reason.

For verifier tasks, state whether the goal is reproduction only, post-fix validation, or both. For reviewer tasks, list the files/symbols in scope and the risk focus.
