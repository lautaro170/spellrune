# ADR-005 — Multiplayer experience: private rooms, join-in-progress, Squads, and rune drop

- **Status:** Accepted (owner rulings 2026-12-23)
- **Date:** 2026-12-23
- **Owners:** Architecture / match & networking / client UX
- **Related:** `docs/RULES.md` §0, §1, §2.1, §2.3, §2.5, §3.3–3.5, §4.6, §4.8, §5–§11; `docs/TUNING.md` §9; `plan.md` §2.5, §2.6, §2.8, §3; supersedes in part ADR-004 §1, §3 (Squads only), §5; removes RULES default D16; closes BUG-002 and BUG-003.
- **Note:** `plan.md` §2.5/§2.6/§2.8 and milestone text still carry pre-ADR-005 wording (seats cleared on rematch, spectators, `swapSlot`, 96-unit swap) because edits to `plan.md` are permission-blocked in this workspace; this ADR and `docs/RULES.md` are the authoritative record until the plan is synced.

## Context

The build currently has one shared `arena` room reached with `client.joinOrCreate('arena')`: there is no home screen, no room creation, and no join-by-code. `ArenaRoom` admits clients beyond the ten seats as spectators (`SPECTATOR_CAPACITY = 32`, one `StateView` per spectator, RULES §8.4 / D16), and `playing`/`overtime` admits no new seats. Runes use `1`–`4` as a 96-unit swap when all four slots are full. There is no team model in the simulation, schemas, or client. Two pre-existing defects conflict with RULES §8: `resetToLobby` keeps seats across rematch (BUG-002) and graceful `onLeave` skips the 60 s reconnect reservation (BUG-003).

The owner asked for:

1. a main game lobby before a match, where a player can create a room and join a room (no public rooms);
2. joining an ongoing match, with spectator mode removed;
3. a Squads mode selected at room creation — players play as teams (duos and trios possible), team members are shown on the minimap, teams take no friendly damage, and the win condition stays the same (one player must hold all 3 Stone pieces);
4. a rune-drop input: pressing `1`–`4` drops that slot's rune to the floor for anybody to pick up.

## Decision

### 1. Home screen and private rooms (create / join by code)

- `/` becomes a **Home screen**: username, **Create room** (mode picker `Free-for-all` / `Squads`, plus team count for Squads), **Join room** (code field). `/test` keeps its dedicated `joinOrCreate(TEST_ROOM_NAME)` path.
- **Create:** `client.create('arena', { mode, teamCount, username })`. `onAuth`/`onCreate` validate `mode ∈ {'ffa','squads'}` and (Squads) `teamCount ∈ [2, 5]`; invalid options are rejected with a Colyseus `ServerError`. Mode and team count are fixed for the room's lifetime and projected as `state.mode` / `state.teamCount`.
- **Join code = `room.roomId`**, replaced in `onCreate()` with a **6-character code** from a 31-character alphabet without look-alikes (`ABCDEFGHJKMNPQRSTUVWXYZ23456789`, no `0/O/1/I/L`), uppercase, case-insensitive on input, collision-checked against the matchmaker before use. Using `roomId` itself means no metadata index and no second lookup: `client.joinById(code)` works directly. Invalid/unknown code → client shows "Room not found".
- **No public rooms:** no `LobbyRoom`, no `matchMaker.query()` listing, no listing endpoint. Rooms are unlisted by default in Colyseus; the room code is the capability.
- **Deep link:** `/join/<CODE>` (client-side SPA route) prefills the join field and attempts to join on load; errors are shown on the Home screen.
- **Capacity and lifetime:** `maxClients = MAX_PLAYERS` (10). Colyseus auto-locks at capacity; joins at capacity are rejected ("Room is full"). `autoDispose` (default) closes a room when its last client leaves — an empty lobby is not kept alive. There is no host role and no manual room lock.
- **Room lobby state:** a small global `seats` list (username, `teamId`) plus `mode`, `teamCount`, `connectedPlayers`, countdown and phase are synced during `waiting`/`countdown` so the room lobby shows seated players, teams, and countdown. `state.players` remains entity-only (populated at match start, and per joined player afterwards).
- **Rematch (supersedes RULES §8.1 "seats cleared", closes BUG-002):** after the 20 s result hold, connected seated clients **keep their seats** (and teams); seats of disconnected/reserved players are dropped; the rune pool and world are recreated; the room returns to `waiting` and normal countdown rules apply.
- **Leave semantics (closes BUG-003):** a deliberate leave (`onLeave`) during `playing`/`overtime` runs the death pipeline immediately and **eliminates** the player at once (drops rune/Spark and Stone, cancels Ascension, returns remaining equipped runes to the pool, releases the seat; no reservation). An unexpected transport drop (`onDrop`) keeps the existing 60 s `allowReconnection` reservation (RULES §8.2, D15). Leaving in `waiting`/`countdown`/`ended` just frees the seat (no death pipeline).

### 2. Spectators removed; join-in-progress

- **Spectator mode is removed.** There is no spectator seat class, no spectator `StateView`/`SpectatorView`, no spectator admission rule, and no RULES D16. Every connected client in a non-test room is a seat. `maxClients = MAX_PLAYERS`; `/test` excess clients are rejected by capacity rather than seated as spectators.
- **Admission by phase:**

  | Phase | Admission |
  | :--- | :--- |
  | `waiting` | Any valid join becomes a seat while `seats.size < MAX_PLAYERS`. |
  | `countdown` | Same as `waiting` (late sitters allowed until start). |
  | `playing` / `overtime` | A join is admitted as a **new seat** while `seats.size < MAX_PLAYERS` (reserved disconnect seats count toward the cap). The new player enters **unspawned** and uses the normal first-spawn flow. |
  | `ended` | A join is admitted as a seat for the next match (the client sees the held result / next lobby). |

- **Late-join entry:** `world.addUnspawnedPlayer(sessionId)` (same path as match-start players). The client shows the reusable loadout overlay; the Spawn button performs the first-spawn request: §3.3 perimeter spawn scoring (enemies only), §3.4 **2.0 s respawn protection**, loadout as chosen, no runes, Overtime death count 0, Overtime idle timer as at match start. The seat is appended to `seatOrder`. A late joiner is a new live seat from admission.
- **Interaction with match end:** live-seat / live-team checks run every tick in the consequences phase; a match that has already ended (gameplay frozen in `ended`) takes no gameplay joins. A match that drops to the end threshold ends immediately, so there is no "held open" match for late joiners.
- **Reconnect is unchanged:** a reserved seat is reclaimed only by the matching reconnection credential (D15); late join never reuses an eliminated or reserved seat.

### 3. Squads mode

- **Mode selection:** `mode: 'squads'` plus `teamCount ∈ [2, 5]`, chosen at room creation. Teams are indexed `0..teamCount-1`; the client displays `Team A`…`Team E` with five distinct colours (A blue, B red, C green, D amber, E purple). `PlayerSim.teamId` / `PlayerSchema.teamId` is a `uint8`; `NO_TEAM = 255` in FFA. `state.mode`, `state.teamCount`, `state.winnerTeamId` (+1 for the winning team, `-1` when none/FFA) are synced.
- **Team shape:** with `MAX_PLAYERS = 10` and a 2-player minimum per team, `teamCount` 2–5 covers duos and trios: 2 teams → 4v4/5v5; 3 teams → 3/3/2 or 4/3/3 (trios); 4 teams → 2/2/2/2 or 3/3/2/2 (duos); 5 teams → 2/2/2/2/2 (duos).
- **Assignment:** auto-balance on join — the seat goes to the team with the fewest seated players (reserved seats count), ties → lowest team index. Sizes therefore differ by at most 1. A reconnecting player keeps their team; teams persist across rematch. There is no manual team picking in this iteration.
- **Countdown rule (Squads):** starts when `seats ≥ max(minPlayers, teamCount)` **and every team has ≥ 1 seat**; 10 seats starts immediately; leaving that breaks the condition cancels back to `waiting`. FFA keeps `seats ≥ minPlayers`.
- **Hostility predicate:** a single simulation helper (`areHostile(owner, target)` / `areEnemies(a, b)`) defines enemies: **FFA** — any other living player; **Squads** — any player on another team. Mobs are hostile to every player. Every damage, target-selection, and spawn-scoring site routes through it.
- **Teammate exclusion (no friendly damage):**

  | Source | Teammate behaviour |
  | :--- | :--- |
  | LMB projectile direct hit | Passes through (not consumed, no damage, no hooks, no knockback). |
  | Explosions (Cinder burst + field, Sticky Fuse, Volatile Overload, Counter blast) | 0 damage; a teammate's explosion is not an event affecting the target, so it neither triggers nor is absorbed by their Counter. |
  | Hazards (Arcane Trail puddles, Cinder fields) | 0 damage. |
  | Volatile Overload shockwave | Does not redirect or damage teammate projectiles or players. |
  | Sticky Fuse | Cannot attach (no teammate DirectHit exists). |
  | Astral Hook | Ignores teammates; passes through (no pull). |
  | Magnetic Pull | Skips teammates when selecting targets. |
  | Spell Eater | Same-team projectiles never contact (no eat, no mutual cancel). |
  | Vampiric Spark / Lucky Charm | No teammate damage, so no heal; kill/drop rules otherwise unchanged. |
  | Respawn scoring | "Living enemies" excludes teammates. |
  | PvE mobs | Hostile to all players; PvE drops remain free-for-all. |
  | Stone pieces | Free-for-all pickups; buffs stay per-holder. |

- **Visibility:** a view-filtered `AllySchema { teamId, x, y, alive }` per player lives in `state.allies`; each client's `StateView` receives the ally entries of its own team (including self) regardless of AOI, and never enemy entries. The client draws own-team members on the minimap in team colour; world-entity AOI projection is unchanged. The global Stone tracking (`state.stones`) is unchanged.
- **Win / loss (Squads):**
  - **Ascension** is unchanged in substance: one player must hold all 3 pieces for 25 s. On completion `endReason = 'ascension'`, `winnerId = holder`, `winnerTeamId = holder.teamId` (the team wins with that player).
  - **Last team standing** replaces `liveSeats ≤ 1`: a *live team* has ≥ 1 live seat (unspawned late joiners and reserved 60 s reconnects count as live seats). After deaths, drops, pickups, eliminations, and disconnect-expiry handling: `liveTeams == 1` → `endReason = 'last-team'`, `winnerTeamId = that team`, `winnerId = -1`; `liveTeams == 0` → `endReason = 'no-players'`, `winnerId = -1`, `winnerTeamId = -1`.
  - **FFA** keeps `ascension` (winnerId = holder, `winnerTeamId = -1`), `last-connected` (one live seat → winnerId = player, `winnerTeamId = -1`), `no-players`.
  - Everything else (Overtime escalation per player, disconnect-as-death, Stone scatter/cancel, drops, rune pool, respawn protection, PvE timers) is unchanged. The result screen names the winning team in Squads.

### 4. Rune drop replaces swap

- **Input:** `InputFrame.swapSlot` is renamed `slotKey` (uint slot index 0–3, present only on the frame the `1`–`4` key was pressed; queue overflow merge rule unchanged: incoming non-null `slotKey` wins, otherwise kept). The server treats `slotKey` as rune-drop intent.
- **Drop:** when the player is alive, spawned, and the addressed slot holds a rune, the rune becomes a normal rune ground drop at the player's centre (`kind: 'rune'`, radius 12, 45 s dissolve, free-for-all, `RunePool` `equipped → ground`); the slot empties and stats recompute once (HP% preserved). Otherwise no-op. Allowed while protected, Overloaded, grappled, or pulled. No cooldown. It is not a cast: it does not end respawn protection, does not reset the Overcharge idle timer, and does not trigger Catalyst Surge.
- **Self-pickup guard (D24):** a voluntary drop records `droppedBy` = dropper player ID. The dropping player cannot pick that drop up while their circle overlaps its pickup radius; on the first tick in which that player's centre is farther than `player.radius + drop.radius` (32 u baseline) from the drop's centre the guard clears permanently. Every other player (teammates and enemies) may pick the drop up immediately. Death drops and PvE drops have no guard. This is not a general pickup lock and applies to no other player.
- **Swap removal:** the 96-unit swap rule, its nearest-drop selection/tie-break, and `WORLD.runeSwapRange` are removed. Replacing a rune is now: drop the slot's rune with `1`–`4`, step outside its pickup radius, then walk over the desired ground rune (existing walk-over rule fills the lowest-index empty slot). Because drops execute in the control phase and pickups in the consequences phase, dropping while already overlapping another ground rune may pick that rune up in the same tick if an empty slot exists.
- **Client:** the footer hint becomes `1–4 drop rune`; the lobby/HUD copy removes swap wording. The brief rune-slot drop cue is deferred (not required for FEAT-015; tracked as a residual follow-up).

### 5. State, protocol, and module deltas

- `packages/shared/src/protocol.ts`: `InputFrame.slotKey`; `RoomCreateOptions`/`RoomJoinOptions` types (`mode`, `teamCount`); `WelcomeMessage` carries `mode`, `teamCount`, `teamId`; room-code alphabet/length constants.
- `packages/server/src/room/ArenaState.ts`: `mode`, `teamCount`, `winnerTeamId`, `seats` lobby list schema, `allies` map of `AllySchema`; `PlayerSchema.teamId`.
- `packages/server/src/room/ArenaRoom.ts`: `onAuth`/`onCreate` validation and room-code generation, remove spectator map/branches, admission by phase (join-in-progress and `ended`), rematch and leave semantics, ally view-filtering, `slotKey` handling.
- `packages/server/src/sim/*`: `teamId`, `areHostile`/`areEnemies` used by projectile hits, explosions, hazards, hook, Magnetic Pull, Counter trigger, Spell Eater contact, spawn scoring; rune drop + self-pickup guard; `liveTeams` / `winnerTeamId` / `last-team`; retarget `trySwapRune` → rune drop.
- `packages/client/src/*`: Home screen (`/`, `/join/<CODE>`), lobby seat/team UI, team colours, minimap ally dots, result team display, drop hint; remove spectator paths.

## Alternatives considered

- **Public room list / `LobbyRoom`.** Rejected by owner: public rooms are not needed; room code + deep link is enough.
- **Keep spectators for late arrivals.** Rejected by owner: remove spectator mode and admit join-in-progress instead.
- **Fixed 2 teams.** Rejected on refinement: the owner wants duos and trios possible, so `teamCount` is chosen at creation (2–5).
- **Manual team picking / host controls.** Deferred: auto-balance keeps sizes within 1 without a host UI; can be added later in the lobby.
- **Contextual `1`–`4` (swap when a rune is nearby, else drop).** Rejected: ambiguous input. Swap is replaced by drop + walk-over.
- **Drop the rune slightly in front of the player instead of a guard.** Rejected: fragile near walls/boundaries; the leave-radius guard is deterministic and position-independent.
- **Clear seats on rematch (old RULES §8.1).** Rejected: connected players keep seats; less friction (BUG-002 resolved).
- **60 s reservation on deliberate leave.** Rejected: deliberate leave is an immediate forfeit; only transport drops reserve the seat (BUG-003 resolved).

## Consequences

- **Positive:** private rooms with no public listing surface; join-in-progress makes matches fillable; no spectator state/view code to maintain; one hostility predicate governs all teammate rules; duos/trios/big teams covered by one `teamCount`; rune drop is simpler and more player-driven than the 96-unit swap.
- **Negative / costs:** the teammate exclusion must be applied at every damage/effect/target/spawn site (missed site = friendly-fire bug), so tests must cover every source; `teamId` and team UI touch sim, schema, and client; join-in-progress changes live-seat/live-team counting and the `ended` phase; a 6-char code is a ~29.6-bit capability (fine for private play, brute-force rate limiting deferred); there is no host role or room management — a creator who leaves an empty lobby disposes the room; the `slotKey` rename touches protocol/tests; client verified browser flows remain manual/residual.
- **Follow-ups / exit checks:** FEAT-015 (rune drop), FEAT-016 (home screen, private rooms, join-in-progress, remove spectators, BUG-002/003), FEAT-017 (Squads 2–5 teams). Each requires headless tests, independent verifier PASS, reviewer on shared-core/netcode changes, online harness updates, and the full release gate.
