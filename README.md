# Philosopher's Stone Arena

Top-down browser multiplayer PvP arena game. The implementation follows `plan.md`; `Description.md` is the functional source and `Architecture.md` is the original architecture standard, with the corrections recorded in `plan.md`.

## Requirements

- Node.js 22.12 or newer
- npm 11 or newer (npm workspaces are used; pnpm is not required)

## Getting started

```bash
npm install
npm run dev
```

- Client (Vite): http://localhost:5173
- Server (Colyseus): ws://localhost:2567

Server environment variables for local/online testing:

| Variable | Default | Purpose |
| :--- | :--- | :--- |
| `PORT` | `2567` | Colyseus HTTP/WebSocket port |
| `ARENA_MIN_PLAYERS` | `8` in production, `2` otherwise | Seats required before the lobby countdown starts |
| `ARENA_COUNTDOWN_SECONDS` | `10` | Lobby countdown duration (`0` starts immediately) |

Other commands:

| Command | Purpose |
| :--- | :--- |
| `npm run build` | Build shared, server, and client packages |
| `npm run deploy` | Build and host the game for local-network play |
| `npm run typecheck` | Build shared, then typecheck server and client |
| `npm test` | Run Vitest headless tests |
| `npm run test:watch` | Run Vitest in watch mode |
| `npm run lint` | Run ESLint, including dependency-boundary rules |
| `npm run clean` | Remove build and coverage output |
| `npm run dev:server` | Run only the Colyseus server in watch mode |
| `npm run dev:client` | Run only the Vite client |
| `npm run smoke:m4` | With the server running, run the online two-client smoke harness |

## Test room

Open http://localhost:5173/test to join the dedicated test room (`arena-test`) instead of the normal arena at `/`. The test room spawns the player immediately with a passive dummy enemy, never runs a countdown, match end, or PvE, and resets the dummy on death. A live panel lets you change the LMB/RMB spells and the four rune slots (including Empty) at any time; changes apply immediately. Normal arena behavior at `/` is unchanged.

## Local network play

Build and host the game for other devices on your local network:

```bash
npm run deploy
```

This builds all packages, starts the Colyseus server on `0.0.0.0:2567`, and serves the built client with Vite preview on `0.0.0.0:4173`. Open the printed Network URL (`http://<lan-ip>:4173`) on other devices; the browser connects to `ws://<lan-ip>:2567` automatically. The test room is at `http://<lan-ip>:4173/test`.

- Allow Node.js through the host firewall if other devices cannot connect.
- `ARENA_MIN_PLAYERS` and `ARENA_COUNTDOWN_SECONDS` pass through to the server (`NODE_ENV` is not forced, so the default minimum is `2`). `VITE_SERVER_URL` overrides the WebSocket URL at build time; if `PORT` is changed from `2567`, rebuild with `VITE_SERVER_URL=ws://<host>:<port>`.
- Press Ctrl+C to stop both processes.

## Cloudflare deployment

Cloudflare hosts the static client only. The Colyseus server must be hosted separately and reachable over `wss://`: Cloudflare serves the app over HTTPS, so browsers block mixed-content `ws://` connections, and Vite bakes `VITE_SERVER_URL` into the build in place of the host-derived fallback.

### Cloudflare Workers Static Assets (current)

The repository deploys the client as Cloudflare Workers Static Assets using `wrangler.jsonc`, with no custom Worker script:

- `assets.directory` is `./packages/client/dist`.
- `assets.not_found_handling` is `"single-page-application"`, so deep links such as `/test` and `/join/<CODE>` serve the SPA (`index.html`).
- Do not add `packages/client/public/_redirects` back: Workers Static Assets rejects `/* /index.html 200` as an infinite loop (error `100324`). The SPA fallback comes from `wrangler.jsonc` only.

Workers Builds settings:

| Setting | Value |
| :--- | :--- |
| Root directory | `/` (repository root) |
| Build command | `npm run build --workspace=@spellrune/shared && npm run build --workspace=@spellrune/client` (or `npm run build`) |
| Deploy command | `npx wrangler deploy` |
| Node.js version | 22 via `.node-version` (`22.15.1`, or set `NODE_VERSION=22.15.1`) |

Environment variables (Workers Builds dashboard -> Settings -> Variables and Secrets), set for **both Production and Preview** builds:

| Variable | Value | Scope |
| :--- | :--- | :--- |
| `VITE_SERVER_URL` | `wss://<your-server-host>` | Build time |

### Classic Cloudflare Pages

A Pages project pointed at the same repository also works: use root directory `/`, build command `npm run build` (or the static-client-only command above), build output directory `packages/client/dist`, and Node.js 22 via `.node-version` (`NODE_VERSION=22.15.1`). Pages applies its default SPA fallback (serving `index.html` for unknown paths) when the output has no `404.html` and no `_redirects` file, so `/test` and `/join/<CODE>` work without one.

Shared notes (both targets):

- Vite inlines `VITE_SERVER_URL` at build time, so changing the value requires a redeploy (new build) to take effect.
- If `VITE_SERVER_URL` is unset, the client falls back to `ws(s)://<page-hostname>:2567`, which is not reachable from a Cloudflare deployment.
- Local check: copy `packages/client/.env.example` to `packages/client/.env` (do not commit `.env`), or set `VITE_SERVER_URL` in the shell before `npm run build`. Vite reads env files from `packages/client`.
- `npm run deploy` remains the local-network script described above and is separate from Cloudflare.

## Workspace layout

```text
packages/
  shared/   Pure TypeScript domain: constants, catalogs, protocol, geometry (no Colyseus/PixiJS)
  server/   Colyseus room/projection boundary + pure simulation modules (server/sim, combat, ...)
  client/   Vite + PixiJS client and HTML/CSS HUD
```

Dependency rules are enforced by ESLint:

- `shared` may not import server, client, Colyseus, or PixiJS.
- Simulation modules under `server/src/{sim,combat,runes,pve,match}` may not import Colyseus or `server/room`.
- `client` may not import server code or Colyseus.

## Current status

Milestones M0–M11 are implemented and committed (see `git log` and `plan.md`):

- **M0 docs:** `docs/RULES.md`, `docs/TUNING.md`, and `docs/adr/` define the rules, tuning baseline, and architecture decisions.
- **M1 shared kernel:** convex/swept geometry, 3-fold triangular starter map with validation, shared movement resolver, catalogs, protocol validation.
- **M2 simulation core:** seeded RNG, fixed-step `World`, stats recomputation, movement/dash, stamina/Overload, OOC regeneration, respawn scaling, safe spawn selection, respawn protection.
- **M3 combat core:** data-driven LMB cast snapshots, all four primary spells, chronological TOI projectile solver, wall/entity collisions, knockback, explosions, kill credit and Kill Siphon, with headless tests.
- **M4 online slice:** Colyseus `arena` room stepping the `World` at 30 Hz with StateView AOI, validated input messages, sequence acknowledgment, and a PixiJS client with 30 Hz input, walking/dash prediction + reconciliation, 100 ms tick-stamped interpolation, pooled projectile rendering, and a vitals HUD.

- **M5 utility spells (simulation):** Runic Wall dynamic colliders and expiry, Recall Sigil with relocation safety, Astral Hook pull/grapple and Counter absorb/blast rules, RMB cooldown plans that commit only on valid casts, and chronological hook/projectile collision handling. Client RMB input, wall/utility rendering, and client-side wall prediction remain queued for the client milestone (M10).

- **M6 rune foundation + Tier 1:** deterministic rune hook registry and ordered stat modifiers, unique 22-rune pool, death/generated drops, Lucky Charm, Vitality Spark fallback, 45 s dissolve, auto-pickup, 1–4 slot swaps, Boomerang, Ricochet, Phase Stride, Vampiric Spark, Lucky Charm, Long Dash, Efficient Dash, Sniper’s Lens, Heavy Shot, Second Wind, and Hawk Eye AOI scaling.

- **M7 Tier 2/3 runes:** Tri-Fork, Ghost Shot delayed copies, Volatile Overload shockwave/projectile redirection, Magnetic Pull steering, Sticky Fuse sigils, Arcane Trail puddles, Catalyst Surge, Overcharge, Glass Archmage, Mirror World spatial overrides, and Spell Eater projectile-vs-projectile interactions with tests for non-recursion, silent Cinder destruction, eater cancellation, and puddle/hazard semantics.

- **M8 map and PvE:** Mana Wisp camps with full-clear drops and 45 s respawns, Sanctum Wardens with ring/dash-slam telegraphs, first-kill unseal flag, Tier 2 drops and 150 s respawns, Central Archon with timed warning, death-based reschedule, Tier 3 + Tier 2 drops, mob projectiles against players and walls, player projectiles/explosions/puddles against mobs, and leash-reset healing.

- **M9 match lifecycle and Stones:** waiting/countdown/playing/overtime/ended room FSM with configurable minimum players, automatic/expiring countdown, spectators, disconnect-as-death with 60 s reconnect reservation, elimination and rune return, Stone unseal/pickup buffs, all-piece drop/scatter, Ascension countdown/cancellation/win, and last-seat/no-player end conditions with result hold and rematch reset.

- **M10 client features:** RMB input, 1–4 rune swaps, synced mobs, Runic Walls, drops, puddles, Arcane Trail zones, hooks, mob projectiles, Sticky Fuse markers, and all three globally tracked Stone pieces; HUD rune slots and Stone pips; lobby/countdown/Ascension/Overtime/result banner; minimap with arena, mobs, stones, and visible players; AOI-filtered extras.

- **M11 hardening:** cross-system deterministic soak test (players, runes, utilities, PvE, drops, projectiles in two seeded worlds), input sanitizer tests, AOI leak checks in the online smoke harness, clean lint/type/build gates.

## Production orchestration

Agent and skill definitions live under `.opencode/`:

- **Agents (`.opencode/agents/`):** `orchestrator` (primary), `implementer`, `verifier`, and `reviewer` subagents; built-in `explore` is reused for read-only lookup.
- **Skills (`.opencode/skills/`):** `bug-triage`, `game-verification`, and `release-gate` — procedural workflows loaded only when relevant.
- **QA ledger:** `docs/qa/TASK_LEDGER.md` tracks tickets, ownership, reproduction, verification evidence, and status. The first queued ticket is `BUG-001` (projectile display latency observation from playtest, pending measurement).

Flow: triage in the ledger → reproduce/measure → scoped implementer fix → independent verifier PASS → reviewer for high-risk changes → release gate and commit. One writer per shared file; subagents never commit or delegate.

## Verification snapshot

- `npm test`: 124 tests passing across 17 files.
- `npm run lint`, `npm run typecheck`, `npm run build`: passing.
- `scripts/smoke-m4.mjs`: two real SDK clients join the lobby, start a match, move/cast with input acknowledgment, and confirm no AOI leak of the remote player. Start the server with `ARENA_MIN_PLAYERS=2 ARENA_COUNTDOWN_SECONDS=0.5` for a quick smoke run, then `npm run smoke:m4`.

## Known follow-ups

- Reconnect transport behavior (60 s reservation, death on drop, `onReconnect`) is implemented in `ArenaRoom` but should be exercised with a real browser/network-drop test in addition to the headless lifecycle tests.
- Client visual variety is intentionally lightweight (procedural circles/polygons); art/audio/VFX polish can be layered onto the existing pooled renderer without changing simulation contracts.
- PvE AI timings, map content density, and all tuning values remain data-driven for playtest calibration.
