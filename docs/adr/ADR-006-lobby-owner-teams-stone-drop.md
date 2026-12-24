# ADR-006 — Lobby owner, owner-started matches, manual team selection, and Stone drop button

- **Status:** Accepted (owner rulings 2026-12-24)
- **Date:** 2026-12-24
- **Owners:** Match & networking / client UX / simulation
- **Related:** `docs/RULES.md` §1, §5, §6, §8.1–§8.5, §9, §11; `docs/TUNING.md` §1; `README.md`; supersedes the no-host-role and auto-start parts of ADR-005 §1, §3 and the creation-time mode picker on the Home screen.
- **Note:** `plan.md` is still permission-blocked and carries pre-ADR-005 wording; this ADR, `docs/RULES.md`, and `docs/TUNING.md` are the authoritative record.

## Context

The room lobby currently starts the countdown automatically when a minimum seat/team condition is met, has no host role, fixes `mode`/`teamCount` at room creation, and auto-balances teams with no manual team picking. Squads requires one player to hold all three Stone pieces for 25 s, but teammates holding different pieces have no voluntary way to hand pieces over.

Owner request (2026-12-24):

1. The lobby must have an owner (the player who created the room); another owner is chosen if the owner disconnects.
2. FFA lobby keeps all nametags visible as now; Squads lobby shows 2–5 colour-coded team boxes, each with a button to join that team; clicking moves the player's nametag to that box. No team size cap and empty teams are allowed (private rooms).
3. Joining after a match has started still auto-assigns to the team with the fewest members, as now.
4. Room creation options are moved into the lobby: the owner sets mode (FFA/Squads) and, for Squads, team count; the owner starts the match with a 5 s countdown (replacing the current 10 s auto-countdown) via a Start Game button.
5. In team mode, two teammates holding Stone pieces cannot complete the win condition; add a button that lets players drop the Philosopher's Stone pieces.

## Decision

### 1. Room owner

- The creator (first seated player) is the room **owner**. Ownership is represented server-side and projected as the non-sensitive `state.ownerSeatKey` (the seat's existing public `seatKey`, never a `sessionId`).
- Each client's `welcome` message carries that client's own `seatKey`; the client compares it with `state.ownerSeatKey` to know whether it is the owner. Ownership changes are visible live through state patches.
- When the owner disconnects, leaves, or is eliminated/expired, ownership transfers to the earliest still-connected seat in join order (`seatOrder`, skipping dropped/reserved seats). If no connected seat remains it is cleared (the room auto-disposes when empty); if that same owner later reconnects while no other connected seat exists, they are the only candidate and become owner again. If ownership was transferred to another seat, a previous owner does not reclaim it on reconnect. Ownership changes have no gameplay effect.
- Owner controls are available only in `waiting`: `room-options` (mode and team count) and `start-game`. Non-owner, wrong-phase, or invalid requests are ignored (`ServerError` is not required for these out-of-band messages).

### 2. In-lobby mode/team-count settings

- The Home screen no longer asks for mode/team count when creating a room; a new room starts as FFA and the owner configures it in the lobby. Server-side `RoomCreateOptions` (`mode`, `teamCount`) remain accepted and validated for API compatibility/tests.
- Client message `room-options` (`{ mode, teamCount }`) accepted from the owner only while `waiting`: FFA clears all teams; Squads requires `teamCount` 2–5. The server updates `mode`/`teamCount` state and reconciles seats: seats with a still-valid team keep it; seats with no/invalid team are auto-balanced to the fewest-populated team (ties → lowest index).
- `mode` and `teamCount` are fixed once countdown starts for that match; the owner can change them again only after the rematch returns to `waiting`.
- Lobby UI exposes the owner controls (mode selector, team-count selector for Squads, Start Game button) only to the owner in `waiting`.

### 3. Owner-started 5 s countdown

- Client message `start-game` from the owner while `waiting` enters `countdown` with `LOBBY_COUNTDOWN_SEC = 5` (env `ARENA_COUNTDOWN_SECONDS` still overrides for tests; `0` starts immediately).
- There is no automatic start based on seat count, minimum players (`ARENA_MIN_PLAYERS`/`MIN_PLAYERS` removed from the start rule), team coverage, or reaching 10 seats. Squads may start with empty teams; a solo owner may start alone.
- Late joins remain allowed up to 10 seats during countdown; team selection remains allowed during countdown. The countdown runs to expiry and starts the match regardless of seat/team changes; owner disconnect transfers ownership but does not cancel countdown.
- Existing rules for joins during `playing`/`overtime` (auto-balance to fewest members) and `ended` are unchanged.

### 4. Squads lobby team selection and boxes

- Client message `select-team` (`{ teamId }`) from any seated connected player during `waiting` or `countdown` in Squads moves that seat to `teamId` (valid `0..teamCount-1`). No team size cap; empty teams are allowed; invalid/FFA/wrong-phase requests are ignored.
- Joining a room (lobby or join-in-progress) still auto-assigns the seat to the team with the fewest seated players (ties lowest index) as its initial team; the player may then switch teams in the lobby before the match starts. Reconnect and rematch keep teams.
- Lobby UI: FFA keeps the current single list of all player nametags. Squads renders `teamCount` colour-coded team boxes (existing Team A–E colours), each listing its team's nametags and a Join button; clicking sends `select-team` and the nametag moves to that box on the next state patch. Empty boxes remain visible. No in-world nametags are added.

### 5. Drop Philosopher's Stone pieces

- Client message `drop-stone` (empty payload) is accepted while the player is alive, spawned, in `playing`/`overtime`, and carries at least one Stone piece.
- It drops **all** carried Stone pieces at the player's centre (nearest open floor via normal drop creation) as normal Stone ground drops (radius 16, never dissolve, free-for-all), with each drop recording `droppedBy = player.id` so the existing self-pickup guard (D24) prevents the dropper from immediately re-picking them until they move outside the pickup radius. Teammates and enemies may pick up immediately.
- If the player was the Ascension holder, Ascension cancels immediately. Stats recompute once (Stone buffs removed, HP% preserved).
- Allowed while protected, Overloaded, grappled, or pulled; no cooldown; not a cast (does not cancel protection, reset Overcharge idle, or trigger Catalyst Surge). No-op otherwise (including `/test`, which has no Stone pieces).
- Win condition is **unchanged**: one player must hold all 3 pieces for 25 s (teammates consolidate by one dropping and the other walking over the drops).
- HUD shows a Drop Stone button only while the local player is alive, spawned, and carrying at least one Stone piece.

### 6. Protocol / state deltas

- `packages/shared/src/protocol.ts`: new client messages `room-options`, `select-team`, `start-game`, `drop-stone`; `WelcomeMessage.seatKey`; validation helpers for the payloads.
- `packages/shared/src/constants.ts`: `LOBBY_COUNTDOWN_SEC = 5`; remove `MIN_PLAYERS` from startup logic.
- `packages/server/src/room/ArenaState.ts`: `ownerSeatKey` global string.
- `packages/server/src/room/ArenaRoom.ts`: owner tracking/transfer, new message handlers, manual countdown start, mode/team reconciliation, drop-stone handler.
- `packages/server/src/sim/World.ts`: voluntary Stone drop method using the self-pickup guard and Ascension cancel.
- `packages/client/*`: Home create flow without mode/team picker; lobby owner controls; Squads team boxes with Join buttons; Drop Stone HUD button; client own seat key tracking.
- `scripts/*`: smoke/QA scripts send `start-game` from the creating (owner) client instead of relying on auto-start.

## Consequences

- **Positive:** private rooms are fully owner-driven; solo/empty-team testing is possible; squads teams can be organised inside the lobby; teammates can hand over Stone pieces without dying.
- **Negative / costs:** owner lifecycle and transfer must be covered across lobby leave/drop and match phases; auto-start tests/scripts must be migrated to explicit `start-game`; the lobby UI becomes stateful (team boxes and owner controls) and needs a client seat key from `welcome`.
- **Not in scope:** changing the Ascension win condition to a team-collective hold; in-world nametags; team chat/pings; manual room lock/kick; public rooms.
