# Prologue rounds, piece 2: make, take or ANY, with the stale-claim guard

Branch `claude/prologue-rounds-2-ac6c17`, stacked on piece 1 (PR 406, branch
`claude/prologue-rounds-1-b5282b`). Piece 2 of the four in
`docs/work/next/prologue-simultaneous-rounds.md` (edited: piece 2 marked done).
Merges only with pieces 1, 3 and 4. Not here: the take's marginalia box and the
marginalia cap (piece 3), and ANYs joining the hearts, the strips, the declare steps,
tie-breaks and weights (piece 4).

## What changed and why

**The rule.** Each card on a claimed tile is decided under the game lock
(`LockGameForTurnEnd`, from piece 1), at the moment the claim is written:

- **Make**: nobody holds the card, so the claimant makes its asset.
- **Take**: another player holds it and it has not moved this round. A make counts as a
  move, so an asset made in round 2 cannot be taken in round 2; it is takeable from round 3.
- **ANY**: anything else (made or moved this round, or the claimant already holds it).
  A wild rank with no asset, never takeable, recorded per player with round and tile.

The rule is one function, `game.ClaimSlotOutcome` (`game/prologue_slots.go`), mirrored by
`slotOutcome` in `frontend/src/lib/prologue/choosing.ts`; both are tested against the same
case table (the TypeScript one has one extra row, a card whose `moved_round` is null, which
Go reads as no round recorded).

*Why the rule is mirrored on the client rather than sent by the server.* The picker draws up
to twelve tiles of two slots each, from the hands (`cards`) and the round it already holds and
keeps current from the socket. Server-sent outcomes would need either a per-viewer read of every
tile, refetched after every claim at the table, or outcomes carried on every claim event, to
say what four lines of arithmetic over data the client has already says. The mirror costs a
second copy of the rule; what keeps it honest is the shared case table and the server's
lock-time check, which is the authority whatever the client believes. The tile's own asset is not part of it. Under the old code a card the claimant
already held was "nothing to take" and wasted; it is now an ANY.

**The stale-claim guard.** The claim body carries `expected_outcomes`, one per card, as
the picker showed them. `planClaimSlots` (`handler/prologue.go`) works out each slot's
outcome under the lock, before any write, and a mismatch returns 409 "This tile changed
while you were choosing." The claim writes and broadcasts nothing. A claim with no
expected outcomes at all is a 409 asking for a reload ("The table has been updated since
this page loaded. Reload to claim a tile."), as settled; it is never accepted unguarded.
A make with no name is a 400 before any write.

**State (migration 075, additive).** `player_cards.moved_round` (nullable; a make stamps
its round, a take stamps the taker's round) and a new table `prologue_slot_anys`
(game, player, round, sheet, tile, card; unique per game and card slot of a tile). The
new queries name their columns, so the previous server binary still runs against the new
schema during a deploy.

**The claim sheet** shows the table as it was when it opened, and does not follow it: a name
box for each make only, a "Nothing to take" row (reason on the line below) for a slot with no asset, and the take's row as before. It sends
that snapshot as `expected_outcomes`, and only the makes' `card_assets`. Following the table live
would silently turn a make whose name the player is typing into an ANY and make the stale refusal
almost unreachable, which is the view changing under someone who is reading or typing. So if
another player's claim changes a card while the sheet is open, nothing on the sheet moves; the
player's Claim is refused with the 409 message, the page reloads, the sheet takes a fresh snapshot
and its rows now say what is true, with everything typed kept (a make that became an ANY keeps its
name in memory, in case the slot becomes a make again before the sheet closes). The name
suggestions are fetched once when the sheet opens, and again only for a slot that has become a
make, so another player's claim never reshuffles an example. **The picker** shows make, take or ANY per slot from the
open round. A slot ANY is drawn as a short dash (`NoAssetGlyph`, one stroke `M8 12h8`, shorter than
Tabler's `minus` so it sits small in the box) in the asset icon's place, then the code ANY, in
the slot's own ink, not dimmed or struck. The owner ruled on the glyph twice: a dashed square
(2026-12-09, replacing my first version, the word alone, which looked like a gap), then a dash
(2026-12-10), because at 13px the detailed glyphs read as mush and the dashed square read as an
open slot to fill. The sheet's "Nothing to take" step, the detail rows under the grid and the
chat line wear the same dash; STYLE_GUIDE has the rule, and keeps the dashed outline as the
family for "an empty space to fill". **The chat**: after the claim's makes and
takes, one line, led by the same glyph, "alice gained a rank on ANY track, with no asset" (two:
"alice gained 2 ranks on ANY track, with no assets"; system code `prologue.slot_any`). It is a second exception to
"every log family has a LogMark", after the asset family's type icons: `markForCode` says
`no_asset` and the panel draws the glyph itself, as it draws the barbute.
**`PrologueHelp`** replaces the "create or steal" line with make, take and ANY as a house
rule.

## How it was verified

Against this branch's code, a private database (`uneasy_claude_prologue_rounds_2_ac6c17`)
and a private server (`:8193`):

- `make check-fast`: passes. `make test-integration` (below) and the whole e2e suite (382
  tests) were run separately against this branch's own server rather than through `make check`,
  whose e2e step (`npm run test:e2e`) targets the main checkout's server on `:8090`, so it would
  have tested main's code. After the review's fixes I re-ran `make check-fast`, the Go and
  Vitest tests and the Prologue e2e specs, and not the whole e2e suite, which I did not touch
  (no shared helper changed).
- `make test-integration` (whole suite, private DB): passes. It first failed three tests
  that call `recordPrologueChoice` directly without `expected_outcomes`
  (`prologue_choose`, `prologue_query_budget`, `title_claim`), and the whole run hung on
  one of them, because `require` stopped a test with its transaction open. Fixed by giving
  them expected outcomes; the chat-log test's "all takes" claim now happens in round 3,
  since in round 2 one of its two cards (made that round) is correctly an ANY.
- New `handler/prologue_slots_integration_test.go`, through the real route: no expected
  outcomes is refused; a stale claim is refused and writes and broadcasts nothing; a make
  with no name is a 400 with nothing written; a card made in round 1 is takeable in round 2,
  not again in round 2 (stale, then an ANY), takeable in round 3; your own card is an ANY;
  two players taking the same earlier-round asset at once (15 games: one 200, one stale
  409); a card with no round recorded is takeable; the tile's own asset is untouched by
  ANYs. `prologue_rounds_integration_test.go`: two tiles sharing a card claimed at once now
  gives one 200 and one stale 409 with nothing written. Assertions run on the test
  goroutine; goroutines only send.
- I made them bite: with the stale comparison removed, four tests fail
  (shared-card race, stale refusal, once-per-round, two takes at once); with the
  once-per-round condition removed, `TestSlots_ATakeOncePerRound`,
  `TestSlots_TwoTakesOfOneAssetAtOnce` and two rows of the Go case table fail; with the
  missing-expected check removed, the no-expected test fails.
- `handler/broadcast_after_commit_integration_test.go`: the "a take" case reshaped for
  rounds and a new case "a make and an ANY", each with a forced late rollback. There is no
  stale case in that table: a refused claim never reaches commit, and the rounds and slots
  tests assert that it broadcasts nothing.
- Vitest: `choosing.test.ts` (the slot rule table, `cardHoldStates`, `expectedOutcomes`),
  `claimSteps.test.ts`, `prologueScreens.test.ts`.
- e2e against `:8193`: new `prologue_slots.spec.ts` (picker, sheet, stale refusal with the
  typed text kept, chat lines, at 375px). Its refusal goes through the real path, in two browser
  contexts: carol claims a card while alice's sheet is open, the sheet does not change (row, typed
  name, example names), then alice's Claim is refused. With the sheet reading the live table instead
  the spec fails at "the make is still a make". It does not separately prove the examples are not
  reshuffled: they cannot be, now that the sheet's rows do not follow the table, so that assertion
  guards the effect rather than biting on its own, plus `prologue_claim`, `prologue_copy`,
  `prologue_screens`, `watcher_ping_row` and every other spec that mentions the Prologue
  (53 tests in all): pass. `allowedConsoleErrors.ts` now also allows the stale claim's 409
  line, scoped to this spec and this test. The list's cap was ten entries; I raised it to eleven
  rather than loosen the Shake-Up's entry.
- 375px screenshots before (piece 1 built at `f5f2e8a1`, `:8194`) and after (`:8193`),
  each opened and read.

Not run: a real two-device race in a browser (proven at the route); production load; the
tracker's `make check` in CI. The "before" has no stale-refusal screen, since piece 1 has
no guard.

## Behaviour changes to look at before merging

- **One-way door.** The migration and the claim body's new required field. Rolling back
  after merge leaves `moved_round` and the table behind, harmless to the old code.
- **A parked game** converts as: no round recorded means an earlier round, so its cards are
  takeable. A game parked in round 2 whose round-2 cards were made before the deploy will
  let those be taken in round 2, which the new rule would not.
- **An old tab** is refused with the reload message on its first claim.
- **A card you already hold is now an ANY** (it used to read "nothing to take", wasted).
- **The claim sheet does not follow the table.** If another player's claim changes a card
  under an open sheet, the sheet looks the same and the player's Claim is refused (then the
  sheet catches up and keeps what they typed).
- **A card made this round can't be taken this round**; the take blue and the holder's
  shape go, and the slot reads ANY.
- **Takes have no marginalia box yet** (piece 3), and ANYs count for nothing yet (piece 4):
  the server records them, nothing reads them.
- **The wording of ANY on screen is the owner's ruling of 2026-12-10:** the UI never says "wild"
  and never calls an ANY a thing you hold. The asset side of a row says what happens to the asset
  ("You already hold X, nothing to take"; "carol's X is new this round, nothing to take"; the
  sheet's step is "Nothing to take"), and the ANY appears only where ranks are shown: the code
  column, "ANY TRACK", the chat line, the help text. Every detail row's ranking side now leads with
  the podium. The chat-line question file is answered and deleted. The ANY count in the Your
  standing row, counting hearts and no-asset ranks together, is piece 4's.

## Open questions for the owner

- None open. The "Both ANY" tile note is gone too (owner, 2026-12-10: the two dashes
  already say it), and its question file is deleted.

## Noticed, not fixed

- A failed `require` in a test that holds a transaction open hangs the rest of the
  integration run on the game row lock (it cost me 30 minutes). Tests that begin a
  transaction directly should `t.Cleanup` a rollback.
- The code calls a heart card an "ANY card" (`PlaceableHeartCount`, `refund.ts`); the new
  slot ANY is a different thing. I named the new one "slot ANY" in code, but piece 4, which
  joins the two, should settle one word.
- The claim sheet's `shown` snapshot is the one place the sheet reads the hands; a future piece
  that adds a row type to the sheet should read it, not the live `cards`.
- The 500 after a committed claim that fails to enter ranking (piece 1) is unchanged.
