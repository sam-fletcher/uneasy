# Prologue rounds, piece 3: the take's note and the room kept on card assets

Branch `claude/prologue-rounds-3-9ae606`, stacked on piece 2 (PR 407, branch
`claude/prologue-rounds-2-ac6c17`), itself on piece 1 (PR 406). Piece 3 of the four in
`docs/work/next/prologue-simultaneous-rounds.md` (edited: piece 3 marked done). Merges only
with pieces 1, 2 and 4. Not here: automatic ranking, ANYs joining the hearts, weights and
`SetAsidePlacer` going (piece 4).

## What changed and why

**Every take asks for a note, written by the taker.** On the claim sheet a take is now a step
of its own, in the same disclosure style as a make: its body is the question filled in for the
pair ("Why does In the Capital let you take *Ironhold* from ▲ bob?": tile name plain, the asset
by `AssetName`, the holder by `PlayerName` with its shape) over a required box, with no
suggestions and no reroll. Claim waits for it as it waits for a make's name. The claim body
gains `take_notes`, keyed by card like `card_assets`. `planClaimSlots` refuses a take with no
note (missing or blank) with 400, before any write, and applies `maxMarginaliaLen`; a note for
a slot that is not a take is never read. `applyClaimSlot`'s take case writes the note after the
transfer at the asset's first open position, broadcasts `marginalia.added` through the held
manager, and posts its line straight after the "took" line (`EmitAssetTaken` then
`EmitMarginaliaAdded`), so a claim reads: the tile, each make and take with its note, then the
ANY line. No asset news (the Prologue lights no dot). The take now reads its asset once, in the
plan (it used to in the apply), and carries it on the slot.

*Kept like everything else typed.* A take's note is part of the sheet's per-slot state beside a
make's name. A stale refusal keeps it. If the slot becomes an ANY it stays in memory, and comes
back if the slot is a take of the same asset again; a note is tied to the asset it was written
about (`noteAssetID`) and dropped if the slot would take a different one.

**A full asset (the owner's reading, settled in the brief).** With the cap below, a take's note
always fits, except for an asset in a game parked across the deploy that already holds 4. For
that one the sheet shows no box and says so ("It already holds four marginalia, so you add
none."), the plan sets no note position, the take is accepted without a note and writes none,
and nothing already written is removed. The client reads the count at the snapshot
(`takenAsset().noteRoom`); notes are never removed, so "full" can only be right.

**Card assets keep room for takes.** `game.PlayerMarginaliaCap(cardAsset, choosingOpen, round)`:
2 in rounds 1 and 2, 3 in round 3, 4 once every claim is made and in every later phase; only
card assets (`linked_card_suit` set); a take's own note is exempt. Mirrored in
`frontend/src/lib/prologue/marginaliaCap.ts`; both are tested against the same case table
(round × total × card or tile × whether choosing is open), plus the first stage at which the
asset can take another (`MarginaliaRoomOpensIn`, which also builds the words).

- **Server.** `AddMarginalia` (`handler/assets_marginalia.go`) moved its write into
  `addPlayerMarginalia`. For a card asset while the choosing is open it refuses an add past the
  cap with 409 and "Room kept for the story of a take: opens in round 3" (or "…opens when the
  rounds end"). `UpdateMarginalia` is untouched. The round is piece 1's `loadPrologueTurns`.
- **Client.** The retinue's "+" follows the same rule (`RetinueView`, new `prologueRound` prop;
  the table page derives the open round from `prologueRound`, the round state the title bar
  reads too (so title and cap cannot disagree), null before the table is read, at round 0 and
  once the ranking step has begun, and hands it down). A blocked card asset shows the "+" faint
  with its reason as the line's words, `aria-disabled`, nothing to press: the disabled look
  from `cardLines.css`, no new look (STYLE_GUIDE records it).
- **The at-risk helpers.** `isNeedlesslyAtRisk` and `firstEmptySlotIndex` answer "can the owner
  fill a slot to shore this up?". During the choosing nothing tears, so an asset at risk has
  ≤ 1 note, and a card asset with ≤ 1 note is below every round's cap (2) and can take one. A
  capped asset has ≥ 2 untorn notes and is never at risk. So the five callers
  (`PrologueView.svelte` the "N of your assets need marginalia" row, `prologue/closing.ts`,
  `tableHeader.ts`, `AssetCardSelectable.svelte`, `RetinueView.svelte`) cannot disagree with the
  cap and were left alone; `marginaliaCap.test.ts` pins it ("a capped card asset is never
  needlessly at risk", every blocking round × total). `ShakeUpView.svelte:418` left alone, as
  the brief said.
- **Other routes that add marginalia to an existing asset during the Prologue:** none. Grep of
  every `CreateMarginalia` / `CreateTitleMarginalia` caller: new assets' first note
  (`createAssetRows`, main-character creation), a title on the main character (claim, ranking,
  Shake-Up, dev crown), the take's own note (this piece), the seed, and a Make Introductions
  peer's note (a plan, not the Prologue). Only `AddMarginalia` adds to an existing card asset.

**Two at once.** For a card asset while the choosing is open, `AddMarginalia` runs in `inTx`
after `LockGameForTurnEnd` (`FOR NO KEY UPDATE`, the lock every claim takes), reloads the asset
and game under it, and re-checks that the caller still owns the asset (403 if a take that queued
ahead moved it). Its broadcast and chat line go through the transaction's held manager.
**The lock is for card assets in the choosing only; every other add keeps its lockless path.**
Reasons: the cap is the only thing that makes the count's staleness matter, and only a claim
(which holds the lock) can change a card asset's count or owner in a way that interacts with
it. Taking the lock for every add would queue every note in a game behind every claim for no
bound it enforces. What this leaves: a lockless add's count-then-insert race on a tile asset or
the main character still ends at the unique `(asset_id, position)` index (a 500, as before; see
Noticed). The route reads the game once without a lock to decide; the transaction re-reads it
under the lock, and the cap function takes the locked game, so a phase that moved in between is
judged on the truth.

**The take question reads right for every tile** (owner, 2026-12-10). "Why does In the Capital let
you take X from bob?" became one frame per sheet, keyed on the sheet's type, never on a tile:
Titles "being the Monarch", Laws & Rumors "the Useless Law", Hailing From "growing up in the
Capital" (first word lowercased, "in " first when it was "The" or "A"). One pure function,
`prologue/takeQuestion.ts`. `prologue/takeFrames.json` pins the phrase for all 36 tiles: the
vitest checks the function against every phrase, and `game/prologue_take_frames_test.go` checks
that the file lists exactly the sheets' tiles in their order, so a renamed or added tile fails a
test, not the screen. **Styling:** the tile's part (from the article or first word on; the frame
word stays plain) is set in `--color-text-gold`, the gold the sheet's own title uses, roman and in
the sentence's size. The taken asset beside it keeps its italic, so the two stay distinct. One
caveat I chose not to design around: a player's own colour can be gold-ish, and the holder's name
sits in the same sentence. A bug the e2e check caught while building it: Svelte trims the space
at the end of an `{#if}` block, so the frame ran into the tile ("growing upin the Capital"); the
space is now an explicit `{' '}`.

## How it was verified

Against this branch's code, a private database (`uneasy_claude_prologue_rounds_3_9ae606`) and a
private server (`:8195`):

- `make check-fast`: passes.
- `make test-integration` (whole suite, private DB): passes.
- New `handler/prologue_take_note_integration_test.go`, through the claim route and the
  marginalia route; assertions on the test goroutine, goroutines only send, start-gate
  channels. A take with no note: 400 for four shapes (absent, blank, for another card, too
  long), nothing written, nothing broadcast. A take with a note: written at the next position,
  trimmed, its line straight after the "took" line, `marginalia.added` sent, a note for a make
  slot ignored. The cap by stage (round 1 refuses a third; round 2 still; round 3 allows a
  third and refuses a fourth, with "opens when the rounds end"; once every claim is made a
  fourth), a tile asset and the main character filled to four, a game outside the Prologue
  unchanged, a parked asset at 3 notes in round 1 keeping them. A parked asset at 4 is taken
  with no note and none written. Two adds at once one below the cap (15 games): one 201, one
  409, total = cap. An add and a take of the same asset at once in round 3 (15 games, the start
  tilted by a few ms so both orders occur: 5 add-first, 10 take-first in a run).
- `broadcast_after_commit_integration_test.go`: the "a take" case's expected order gains
  `marginalia.added` and its line after the take's; its forced late rollback still sends
  nothing, which is the claim that rolls back late sending no `marginalia.added`.
- Existing tests that take now send `take_notes` (`claimBody`) and read the extra lines
  (`TestRecordPrologueChoice_NamesTheTileOnItsFirstLine`, the two-takes-at-once line count).
- **After review:** a held-broadcast case for the capped add (`add marginalia (a card asset in the
  prologue)` in `broadcast_after_commit_integration_test.go`; the route is now mounted in
  `newPlanLifecycle`'s router): a late rollback sends no `marginalia.added` and no chat line, and
  committed it sends them in that order. Two deterministic tests, one per order of an add and a
  take (add first: both land, 4 notes; take first: the add is a 403, 3 notes), and the race test
  logs how many of each order a run saw (timing, so never asserted). The take's position test seeds a gap (notes at 1
  and 3) and expects 2. The take's prompt reads the taken asset's name and id from the sheet's
  snapshot, like the holder, so the sheet doesn't follow the table mid-claim. The blocked "+" is a
  `role="button"` with `aria-disabled` and the reason as its name; its text is `--color-text-faint`
  with no opacity, which the style guide measures at 4.6:1 or better on every ground.
- **Bite checks**, each by reverting the code and watching the test fail, then restoring (byte
  compared): with the note requirement off, the no-note test fails (4 shapes); with the note
  write off, the note, held-broadcast and tile-named-first-line tests fail; with the full-asset
  case off (note required regardless), the parked-full test fails; with the cap check off, the
  cap-by-stage, parked-above-cap and two-adds tests fail; with the lock replaced by a plain
  `GetGameByID`, the two-adds test fails in every game of every run I made, and the add-and-take
  test fails in several of its 15 games per run; with the capped add's broadcast sent through the
  plain manager instead of `tx.Manager`, the new held-broadcast case fails ("a rolled-back request
  announced its effects"); with the take's note written at count + 1 instead of the first open
  position, the position test fails (a duplicate-position 500).
- Vitest: the whole suite passes. `marginaliaCap.test.ts` (the same table as Go, the reason
  words, the at-risk agreement), `claimSteps.test.ts` (a take's completeness and summary,
  none needed for a full asset or an ANY), `choosing.test.ts` (`takenAsset`).
- e2e against `:8195`: `prologue_slots.spec.ts` (the existing test now fills the take's note, a
  new test: the retinue's blocked "+" in round 2 and in round 3, a tile asset not capped, the
  question and its marks, no suggestions or reroll on a take, Claim waits for the note, the stale
  refusal keeps it, the chat order, the take's note on the asset, and the API refusals in
  rounds 2 and 3) plus the full e2e suite once (383 passed, 6.3 min): the shared helper
  gained `takeNotes`, and four specs that claim over the API send it.
- The take question (bite-checked: a tile renamed in the sheets fails the Go test; a changed frame word fails 13 vitest cases): `takeQuestion.test.ts` (38 cases), `TestTakeFramesFixtureListsEveryTile`, and
  three e2e tests (`the take question names a <sheet> tile in its own frame`) that open a take on
  each sheet and check the phrase and the tile part's gold against the sheet's heading.
- 375px screenshots before (piece 2's head `088af75a` built and served on `:8196`) and after
  (`:8195`), each opened and read.

Not run: a real two-device race in a browser (proven at the routes); production load; the tracker's
`make check` in CI. The "before" has no required note, no cap and no blocked "+", by definition.

## Behaviour changes to look at before merging

- **One-way door.** The claim body gains `take_notes`, required for a take. All four pieces deploy
  together, so no live tab runs piece 2 without piece 3: a tab on the old client is refused by
  piece 2's missing-`expected_outcomes` 409 asking it to reload, before `take_notes` is looked at.
  No migration.
- **A game parked mid-Prologue.** Its card assets may already be above the round's cap. They keep
  every note; the cap only blocks more until it rises. A card asset at 4 is taken with no note.
  Nothing is ever removed.
- **A tab left open across the deploy** is refused on its first claim with the reload 409; if it
  adds a note past the cap it gets the 409 reason text, and its "+" corrects itself on reload.
- **An add and a take of the same asset at once don't both succeed in either order.** The brief
  expected both to, with a total of 4. The rule's own numbers rule it out: in round 3 with the
  asset at 2, the take first makes it 3 (the take's note), which is the cap for a player's own
  add, so that add is refused; and the take also moves the asset, so it is no longer the adder's
  (403 at the lock). Added first, the add makes 3 and the take's note 4. So: the take always
  lands with its note and the total is never past 4; the add lands only if it ran first. The test
  asserts that. Say if you meant otherwise.
- **A card asset's "+" is blocked in the retinue** while the claims are open, with the reason.
- **Take steps are now steps of their own on the claim sheet** (a disclosure with a box), no
  longer a finished plain row; the plain row remains for an ANY and for a take of a full asset.
- **Help** says a take asks for a note, and describes the room kept on card assets
  (`PrologueHelp`), in my words.

## Open questions for the owner

- The wording "…opens when the rounds end": `docs/work/questions/prologue-room-kept-wording.md`.
- The take-note chat line is the existing marginalia line ("alice added marginalia “…” to
  *Ironhold*"), with nothing marking it as a take's. It reads right straight after "alice took
  *Ironhold* from bob", but if the owner wants it distinguishable, that is a different system code.

## Noticed, not fixed

- `AddMarginalia` for a tile asset or the main character is still count-then-insert with no
  transaction: two adds at once on an asset at 3 notes both pick position 4 and one gets a 500
  from the unique `(asset_id, position)` index, not a clean 4xx. The cap made it matter for card
  assets (fixed here); the plain case predates this and is rare. Outside this piece.
- Piece 2's note flagged that a failing `require` in a test holding a transaction hangs the run;
  not relevant here, no test of mine begins a transaction.
