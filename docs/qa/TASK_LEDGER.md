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
