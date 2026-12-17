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

Other commands:

| Command | Purpose |
| :--- | :--- |
| `npm run build` | Build shared, server, and client packages |
| `npm run typecheck` | Build shared, then typecheck server and client |
| `npm test` | Run Vitest headless tests |
| `npm run test:watch` | Run Vitest in watch mode |
| `npm run lint` | Run ESLint, including dependency-boundary rules |
| `npm run clean` | Remove build and coverage output |
| `npm run dev:server` | Run only the Colyseus server in watch mode |
| `npm run dev:client` | Run only the Vite client |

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

Sprint 0 scaffold (plan M0/M1 setup in progress):

- npm workspace, strict TypeScript, Vitest, ESLint, and production builds are configured.
- `shared` has baseline tuning constants, the 22-rune catalog, four LMB and four RMB spell definitions, protocol input validation, convex/swept geometry primitives, and the validated triangular starter map.
- `docs/RULES.md`, `docs/TUNING.md`, and `docs/adr/` contain the M0 rules, tuning baseline, and architecture decisions.
- The deterministic simulation core (M2) covers seeded RNG, fixed-step `World`, derived stats, movement/dash, stamina/Overload, OOC regeneration, death/respawn scaling, safe spawn selection, and respawn protection, with headless Vitest coverage.
- The server boots a Colyseus `arena` room with a minimal 30 Hz clock projection and a validated input-message boundary.
- The client boots a PixiJS canvas showing the triangular arena scaffold and HUD shell.

Not implemented yet: the deterministic `World`, gameplay simulation, Colyseus client networking, rendering of entities, and content milestones M1 onward. Continue with `plan.md`.
