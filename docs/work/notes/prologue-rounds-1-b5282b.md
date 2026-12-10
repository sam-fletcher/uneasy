# Prologue rounds, piece 1: three rounds, everyone claims at once

Branch `claude/prologue-rounds-1-b5282b`. Piece 1 of the four in
`docs/work/next/prologue-simultaneous-rounds.md` (still there, with piece 1 marked
done). Make/take/ANY, the stale-claim guard, take notes, the marginalia cap, weights,
automatic ranking and `SetAsidePlacer` are untouched: `processPrologueCardClaim` still
makes or takes as before.

## What changed and why

**The rule.** The Prologue is three rounds. In each, every player with no claim yet in
the round can claim, in any order, first come first served. A player who has claimed
waits until everyone has. The round ends when the last player claims, and the next one
opens to everyone, the last claimer included.

**No migration.** `prologue_choices.turn_number` was already each player's own claim
count. The open round is `1 + the fewest claims anyone has`, and the claimants are the
players on that fewest count (`loadPrologueTurns`, `handler/prologue.go`). A game parked
mid-Prologue converts on deploy with no data change (claim counts [2,1,1] are round 2
with the two players on one claim both owed; tested). The old order kept counts within
one of each other, which is exactly what this reads. It is also rollback-safe for the
same reason: the old code reads the same counts.

**Claims queue on the game row.** `ChoosePrologue` now starts its transaction with
`LockGameForTurnEnd` (`FOR NO KEY UPDATE`) and re-checks phase and ranking step under the
lock, then validates the round, the tile and the cards. Two claims for one tile: the
second is a clean 409. Two tiles sharing a card: both succeed, the second taking what the
first made (today's make-or-take). Without the lock the second reached a unique index
and was a 500.

**Ranking is entered once.** The claim that ends the last round is the only one whose own
snapshot (read under the lock, after its own writes) reads "everyone is done", and it
does the detach-and-set-step writes in that same transaction (`enterPrologueRankingTx`).
`autoResolveIfNobodyCanDeclare` runs after the commit in its own transaction as before,
only for that claim. If that post-commit step fails the claim stays recorded, so the
error is a 500 saying so ("your claim was recorded, but the table could not move on to
ranking"), logged by `respondInternalErr`; my call, see below. Every broadcast the claim makes (`choice_claimed`, `turn_advanced`,
and now the ranking step change) goes through the transaction's held Manager, so a
claim that is refused or rolls back announces nothing. Two claims' events are NOT
ordered against each other: each is released after its own commit, and the release is not
serialised across transactions. What makes the order harmless is on the client (below).

**One set instead of one player**, everywhere the active player was read:
`prologueTurns` (now `round`, `claimants`, `nextTurn`), `GET .../prologue/sheets`, the
game state's `current_prologue_player_id`, `computePrologueWaitees` (so Waiting on, the
profile page and the push dispatcher all name every claimant), the WS event, the claim
reply, and the client (`PrologueView`'s `roundState`).

**Wire shape.** `prologue.turn_advanced`, the claim reply and the sheets read now carry
`round` (0 once the choosing is over), `claimant_ids` (join order, `[]` not null) and
`claims_made` (total claims; only grows). `current_player_id` stays, as the first
claimant, and `turn_number` stays (`claims_made + 1` on the event). `claims_made` is the
stale guard for the round: two claims' events can reach a client in either order, so
`newerRoundState` drops a snapshot older than the one held, and `PrologueView.reload()`
applies the same comparison to the sheets it fetches (claims, round state and cards
together, so a slow reload can't roll the round back). The other events are not guarded
this way; the one pair that matters is `asset.taken` before `asset.created` (claim B
takes the card asset claim A has just made). The `asset.taken` handler now inserts an
asset it has not seen, owned by its taker with empty notes, and `asset.created` then finds
it present and leaves it alone, so the board is the same in either order (vitest).

**Screens.** The round is in the title bar, "Prologue · Round 2", while the choosing is
open (owner's ruling, 2026-12-09; it answered the question this note first carried, whose
file is deleted). `tableTitle` takes the round and falls back to "Prologue · Asset
Creation" only when it is unknown (absent or 0). Both surfaces get it from the claim
counts, so they cannot disagree: the table page's `GET .../state` sends
`prologue_round_state` (the same shape as the turn event; the page holds it in
`prologueRound`, moved on by each `prologue.turn_advanced`, the newer of two by
`claims_made`, and kept in the page snapshot so a cached paint has it; a round 0, which
the claim that ends round 3 sends a beat before the ranking step changes, keeps the round
held so the title never falls back to "Asset Creation" in that gap; the claimer's own
claim reply moves it too, through `PrologueView`'s `onRoundState`), and the profile
list sends `prologue_round` on each table (`WaitState.PrologueRound`, read from the
claim counts `computePrologueWaitees` already loads, so no query was added). The status
line (`ChoiceStatus`) is now only the instruction, "Claim one tile from any category.",
beside the three pips: no round, and no count of tiles chosen (the owner doesn't want the
count shown anywhere). The line is one line at 375px and the pips are centred on it. A
player who has claimed this round, and a spectator, are drawn the faded copy of the first
player still to claim, so they read the same words beside that player's pips; the line is
empty only for the instant no one is owed. The who-line is the existing one: "Your move ·
also bob and carol" for a claimant, "Waiting on bob and carol" for a player who has
claimed, whose copy is of the first of them. A player who has claimed keeps their own
marginalia row under the copy. `PrologueHelp` describes rounds (and nothing of
make/take/ANY yet).

## How it was verified

Against this branch's own code, a private database and a private server (`:8192`):

- `make check-fast` (including `make tracker-check`): passes.
- `make test-integration` (whole suite, private DB): passes.
- New `handler/prologue_rounds_integration_test.go`, through the real route:
  any-order claims and the round turning over; a refused claim leaves no row, asset, chat
  line or event; the parked [2,1,1] game; the same tile claimed twice at once (15 games);
  two tiles sharing a card at once (15 games); a double tap, same tile and different tiles
  (10 games); the last two claims of the last round entering ranking once, with
  `declare_power` announced once (40 games). I made them bite: with the lock replaced by a
  plain read, the same-tile, shared-card and double-tap tests fail in every game, and the
  last-two test in about one game in ten (a timing race, hence 40 games).
- New cases in `handler/broadcast_after_commit_integration_test.go` for `ChoosePrologue`
  (a take, and the claim that enters ranking), each with a late rollback forced after the
  callback succeeded (`failTxAfterCallback`): the held events are discarded and the board
  is unchanged, and the committed run's event order is recorded. I made them bite by
  sending the claim's events through the outer Manager instead of the transaction's.
- Updated `TestValidatePlayerCanChoose`, the wait-state choosing test and the
  `loadPrologueTurns` query-budget test (still two statements) for rounds.
- Vitest: `claimApply` (round state, newer-wins), `prologueCopy` (several claimants: each
  has their own screen; a claimed viewer gets the first claimant's copy), `ws-handlers`
  (`asset.taken` for a known and an unseen asset, and the same board in either order with
  `asset.created`; made to bite by removing the insert). The `PrologueView.reload()` gate is
  a component method and has no test of its own; it uses `newerRoundState`, which does.
- e2e against `:8192`: `prologue_claim`, `prologue_copy` (the choosing tests rewritten for
  rounds, plus a new "watcher follows the round" test through all three round states),
  `prologue_screens`, `watcher_ping_row` (it needed two players to have claimed so
  someone is a watcher), and the other specs that open a Prologue (`start_prologue`,
  `disclosure_rows`, `join_link`, `lobby_invite`, `main_event_seed`, `rankings_sheet`,
  `tone_coalescing`, `public_record`): all pass.
- 375px screenshots before (main on `:8090`) and after, opened and read: round 1 with
  nobody claimed, a claimed player waiting while two choose, and round 2 opening.

Not verified: a real two-device race in a browser (the concurrency is proven at the route);
production load; the push-notification dispatcher's behaviour on a round turning over (it
reads the same waitee set and the declare step already returns several waitees, but no test
here sends a push); a tab on the previous client against the new server (reasoned below,
not run).

## Behaviour changes to look at before merging

- **An old tab against the new server.** It reads `current_player_id`, which is now the
  first player still to claim, so it plays as it did one at a time, in join order within
  the round: the first claimant can claim; a second claimant on an old tab sees the grey
  copy of the first until the first has claimed, then gets their own screen (the event
  moves it on). It never lets a player do something the server refuses, and the server
  accepts claims from any claimant, so nothing is stuck. A reload fixes it.
- **A new tab against an old server** (a rollback with tabs open): it gets no `claimant_ids`
  and holds no claimant, so nobody looks owed until a reload. The client ships in the same
  binary as the server, so this only happens on a rollback.
- **The status line lost its count and round.** It read "Round 2 of 3. 4 of 9 tiles
  chosen. Claim one from any category." and now reads "Claim one tile from any category."
  (owner, 2026-12-09). Its box is now one line high (it was two, to hold the longer
  sentence), so the lists and tiles under it sit about 21px higher.
- **The profile list's row reads "Prologue · Round 2"** where it read "Prologue · Asset
  Creation", from the new `prologue_round` field. Checked that nothing else on that page
  reads the field or the title: the groups (`tableGroups`) go by phase and who is waited
  on, the bell by the reminder fields, the row only prints `tableTitle(t)`, and the cached
  list (`profile` snapshot) paints the old title until the fetch lands, which the optional
  field absorbs (an older cached row has no round, so it falls back to "Asset Creation").
- **The 500 after a committed claim.** If entering ranking fails after the claim has
  committed, the claim stays and the response is a 500 that now says the claim was
  recorded. I kept the 500 (the table really didn't move on, and the client should retry
  the reload) rather than a 200 that hides it. Not ruled on by the owner.
- **"Sets next scene" no longer shows on a Prologue chooser's retinue.** The page passed
  the on-turn Prologue player as the retinue's `focusPlayerId`, which labels them "Sets
  next scene", a Main Event phrase. With several claimants there is no single player to
  mark, so the Prologue passes none. The page no longer holds `prologueActivePlayerID` at
  all (nothing else read it); the game state still sends `current_prologue_player_id` for
  old tabs.
- **Claim errors**: "it is not your turn" is gone. A player who has already claimed in the
  round gets 409 "you have already claimed in this round".

## Open questions for the owner

None. The one this note carried (where the round shows) is answered: the title bar, as
"Prologue · Round 2", with no round and no count in the status line (2026-12-09). Its
question file, `docs/work/questions/prologue-round-display.md`, is deleted, and the
STYLE_GUIDE's provisional bullet is now the ruled one.

## Noticed, not fixed

- `handler/prologue_choose_integration_test.go`'s `TestChoosePrologueIntegration` never
  calls the route; it only tests helpers. It was already like that.
- Event release order across transactions is not serialised anywhere (the held Manager
  releases after its own commit). Only the Prologue round event is guarded against that
  (`claims_made`), plus the one `asset.taken`/`asset.created` pair above. Any other event
  that two simultaneous Prologue claims can both send (marginalia on a shared card asset)
  is unguarded; I found no pair where the order changes what a player sees.
