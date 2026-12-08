# Laws & Rumors card fix (branch claude/prologue-cards-fix-d4bb25)

## What changed and why

The printed Laws & Rumors sheet breaks the pattern every other prologue sheet keeps:
it prints J♥ three times and J♣ once. Its tiles also duplicate two other tiles exactly
(True Rumor = The General, Fresh Rumor = Deep Inland). The owner approved a three-card
fix that restores the pattern and leaves no duplicates. The reasoning is in the private
rulings file (section "Prologue"); it is not repeated here.

- `game/prologue_sheets.go`: three tiles change, each card keeping its printed slot.
  - True Rumor: `J♣ Q♣` → `A♣ Q♣`
  - Old Rumor: `A♣ Q♠` → `J♣ Q♠`
  - Fresh Rumor: `A♠ J♥` → `A♠ J♣`
  No tile `Name` changed (another session is renaming tiles in the same file).
  The comment above `lawsRumorsSheet` now says these three tiles depart from the
  printed sheet on purpose, and points to the private rulings.
- `game/prologue_sheets_cards_test.go` (new): a plain unit test over `PrologueSheets`.
  It asserts, per sheet, 12 tiles with two different cards each; 12 distinct cards,
  each on exactly two tiles; hearts plus two other suits (one non-heart suit absent);
  and that the tiles form one loop through all 12 cards. Across all 36 tiles it asserts
  no two tiles share both cards.

No other code or test referred to the old cards. `git grep` for the three tile names,
and for `"J"` paired with clubs, finds nothing that depended on them. Claims read a
tile's cards from the sheet at claim time, and held cards live in `player_cards`.

## How it was verified

Against this worktree's own code, on a private database
`uneasy_claude_prologue_cards_fix_d4bb25`:

- **New test bites:** before the card edit, `go test -run 'TestPrologueSheets|TestNoTwoPrologueTiles'`
  fails on the printed cards: Laws & Rumors has J♥ on 3 tiles and J♣ on 1; True Rumor
  shares both cards with The General, and Fresh Rumor with Deep Inland. After the
  edit all four tests pass.
- `make check-fast`: passes.
- `make test-integration` on the private database: passes (every package `ok`).
- e2e, on a server built from this worktree (port 8192, the private database, not the
  containers): `prologue_claim`, `prologue_screens` and `start_prologue` all pass (6 tests).
  None of the three specs names the changed tiles; they confirm the sheet and claim flow
  still work.
- Screenshots at 375px, before and after, of the Laws & Rumors sheet with True Rumor, Old
  Rumor and Fresh Rumor unclaimed. Both were checked by eye. See the PR.

**Not run:** the full e2e suite; the nightly suite. The change is card data only, and the
UI was checked on the one sheet it touches.

## Behaviour changes to look at before merging

- **Visible change is one tile's track codes.** Tiles show track codes, not card names.
  True Rumor (POW·POW) and Old Rumor (POW·EST) keep the same codes. Fresh Rumor goes from
  EST·ANY to EST·POW, because J♣ replaces J♥. The card names only show in the claim
  flow, which this change does not alter.
- **A game parked mid-prologue.** If one of the three tiles is already claimed, its
  claimer keeps the cards they took (`player_cards`). Claimed tiles show "Claimed by",
  not their cards (`frontend/src/lib/components/phases/PrologueView.svelte:1144-1151`).
  Unclaimed tiles show the new cards. Nothing reconciles the two, and nothing needs to.
- **A stale tab** gets the new cards on its next load: the sheet comes from the server.
- **No migration.**

## Open questions for the owner

None.

## Noticed, not fixed

- The printed sheet names the Hailing From tile with J♥ A♠ "Somewhere Inland"
  (`PROLOGUE_CARDS.md`). The code names it "Deep Inland", and another session is renaming
  that tile. The private ruling uses the printed name, so the two names will differ until
  that rename lands.
