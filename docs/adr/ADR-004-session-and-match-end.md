# ADR-004 — Session lifecycle, Overtime, disconnect-as-death, and match end

- **Status:** Accepted (M0 gate). **Superseded in part by ADR-005 (2026-12-23):** spectators removed (§5), join-in-progress allowed during `playing`/`overtime` (§1), rematch keeps connected players' seats (§1), Squads team end rules (`last-team`, `winnerTeamId`, §3), and deliberate-leave semantics (§4).
- **Date:** 2026-12-16
- **Owners:** Architecture / match & networking
- **Related:** `plan.md` §2.6, §2.7, §2.8, §2.9; `docs/RULES.md` §1, §3, §6–§9; `docs/TUNING.md` §1; supersedes the Sudden Death rules of `Description.md` §1 and the phase/session sections of `Architecture.md` §4–§5 where they conflict.

## Context

`Description.md` defined a 10-minute match followed by Sudden Death (no respawns, no OOC regeneration, periodic player reveal, last player alive wins) and fixed boss timers. The owner rulings of 2026-12-16 removed Sudden Death and made the match open-ended: it ends only by Ascension or when the match can no longer continue with more than one live participant. At the same time, the session has to support 8–10 seated players, spectators, a 60 s reconnect window, a results hold, and rematch.

A key interaction is that a disconnect immediately runs the death pipeline but reserves the seat for 60 s. The match-end check therefore cannot count raw sockets, or every brief network drop would end the match.

## Decision

### 1. Room state machine

| State | Entry conditions and transitions |
| :--- | :--- |
| `waiting` | 0–10 live seats; public/matchmaking spectators allowed. → `countdown` when live seats reach 8. |
| `countdown` | 10 s timer. Late seated joins allowed; reaching 10 seats starts the match immediately; expiry with 8–9 seats starts the match. → `waiting` if live seats drop below 8. Leaving frees the seat immediately (no death pipeline). |
| `playing` | Starts with match time 0. No new seated players; seats fixed; invitation-only spectators allowed. → `overtime` at match time 600 s. |
| `overtime` | Open-ended; OOC regeneration, PvE, respawns, and all normal rules continue. No Sudden Death, no time cap, no Overtime-specific reveal. |
| `ended` | Results held 20 s (`endedReason`: `ascension` / `last-connected` / `no-players`, nullable winner); gameplay frozen; matchmaking spectators allowed. After 20 s rematch resets the room to `waiting` (fresh seats, fresh rune pool, fresh map state; connected clients return to the unseated lobby). |

### 2. Overtime and respawns

- No Sudden Death path exists in code. No respawn shutdown, no OOC shutdown, no periodic player reveal, no non-Overtime boss despawn.
- Respawn timer is computed at the moment of death and frozen:
  - standard phase: `3 + 5 × (t / 600)` s → 3 s at 0:00, 8 s at 10:00;
  - Overtime: `min(60, 8 + 5 × overtimeDeaths)` s, then `overtimeDeaths += 1`; per-player, persistent across respawns/reconnects, never reset.
- OOC regeneration stays active (5% Max HP/s after 6 s without actual damage).
- Respawn: safe perimeter anchor selected by the M0 spawn-score formula (RULES D8), 2.0 s protection that negates hostile collision, damage, and displacement and ends on the first successful LMB/RMB cast or executed dash.

### 3. Match-end rule

- Match ends **only** by:
  1. **Ascension:** a living player holds all three Stone pieces for 25 continuous seconds → that player wins (`ascension`).
  2. **Live seats ≤ 1:** after the tick's deaths, drops, eliminations, and disconnect-expiry handling, count live seats: players who started the match and are not eliminated/released; players in a live 60 s reconnect window **count**; spectators never count. One live seat → that player wins (`last-connected`); zero → no winner (`no-players`).
- Evaluation order in the consequences phase: deaths → Stone drops/scatter (cancelling Ascension if the holder died) → pickups/Stone holder update → respawns → disconnect-expiry eliminations → win checks. If the all-three holder dies in the same tick the countdown expires, the holder loses and does not win.
- The live-seat check applies in both `playing` and `overtime`; there is no other end condition and no time cap.
- Stone rules tied to the end condition: every death drops every carried piece; all-three holder death scatters all three and cancels Ascension; pieces never dissolve (RULES §6).

### 4. Disconnect, reconnect, elimination

- **Disconnect during `playing`/`overtime`:** if living, run the normal death pipeline immediately (one rune or Spark drop, all Stone dropped, Ascension cancelled). If already dead, no second death runs. The character is removed from the world; the seat is reserved for 60 s and remains a live seat during the window.
- **Reconnect within 60 s:** control of the same character returns with remaining equipped runes and Overtime death count. Once the respawn timer has elapsed (or immediately if none pending), the character respawns at the tick's respawn step under the normal perimeter/protection rules; otherwise it waits out the remaining timer. Reconnect identity uses the transport's reconnect credential (RULES D15); headless tests use player/seat IDs.
- **Expiry:** eliminate the player, release the seat, return remaining equipped runes to the pool. Already-dropped runes/Stone remain as ground drops. Evaluation happens before the win check in the same tick.
- Elimination never respawns the character and never refunds dropped items.

### 5. Spectators

- Spectators hold no seat, never count toward seats or live seats, provide no inputs to simulation, and cannot affect spawn scoring, pickups, or win checks.
- Admission: public/matchmaking spectators in `waiting`, `countdown`, and `ended`; invitation-only spectators during `playing`/`overtime`.
- Spectator capability is separate from the player AOI `StateView`. Default `SpectatorView` (RULES D16): full global state plus all world entities with no AOI filter and a free-panning camera on the fixed design viewport.
- Transport capacity: seats remain capped at 10 while spectators must be admissible beyond that cap; the scaffold's `ArenaRoom.maxClients = MAX_PLAYERS` must be revisited when the real room is built (M4/M9).

### 6. PvE schedule inside the session

- Mana Wisp camps and Wardens are alive at match start; Warden first death unseals its Sanctum's Stone permanently, respawns 150 s from death regardless of pickup.
- Archon first spawns at 2:30 (150 s) with a 15 s global warning; after each death the next spawn is `death + 180 s` with the same warning; at most one live Archon; continues through Overtime; PvE mobs despawn only at match end. (Full rules: RULES §7.)

### 7. Transport boundary and input contract

- `ArenaRoom` owns the Colyseus transport: fixed-step accumulator (30 Hz), input frame validation/queue/acks, projection of `World` to schemas at 20 Hz, and StateView AOI updates. `World` and all sim modules stay free of Colyseus imports.
- Client inputs: 30 Hz `InputFrame {seq, heldMask, pressedMask, moveX, moveY, aimX, aimY, swapSlot}`; server consumes at most one queued frame per player per tick, acknowledges `lastProcessedSeq`, coalesces held state and ORs pressed edges on overflow, synthesizes non-acknowledging neutral frames when starved. Aim/placement inputs are clamped to legal ranges. Details: RULES §9.
- Interpolation: remote entities/projectiles use tick-stamped snapshots with a 100 ms buffer; interpolation never decides hits. Client predicts walking/dash only with the shared resolver and reconciles by replay at the acknowledged tick.

## Alternatives considered

- **Keep Sudden Death at 10:00.** Rejected by owner ruling: it cut off respawns and OOC regen and created a separate end path; Overtime keeps the full ruleset and is open-ended.
- **Raw connected-socket count for the match-end check.** Rejected: any transient disconnect would immediately end a 2-player endgame, defeating the 60 s reconnect window. Live seats (including reserved seats) are counted instead, evaluated after expiry handling.
- **Immediate seat release on disconnect.** Rejected: removes fair reconnect for accidental drops.
- **Freeze results indefinitely.** Rejected: 20 s hold plus rematch to `waiting` keeps rooms reusable.
- **Spectators sharing the player AOI pipeline.** Rejected: spectators needn't be limited by AOI and must never be mistaken for seated players.

## Consequences

- **Positive:** one end-of-match check and one ordering rule; no dead Sudden Death branches; reconnect window is meaningful; Overtime and Archon cadence are unbounded but deterministic; spectators are cleanly separated from seats and win logic.
- **Negative / costs:** matches can run indefinitely with 2+ live seats and no Ascension (intended); rooms must track reserved seats and per-player Overtime death counters; the transport needs capacity for unseated spectators and invite-only filtering during play; result/rematch resets must rebuild the rune pool and map state.
- **Follow-ups / exit checks (M9):** lifecycle FSM tests, partial Stone carriers, holder death on expiry tick, disconnect while carrying Stone, reconnect before/after window, partial respawns, no-cap Overtime, one/zero live seats, all-players-dead edges (no Sudden Death path), rematch resets, and spectator non-counting.
