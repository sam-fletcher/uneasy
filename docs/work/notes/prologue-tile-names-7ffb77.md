# Prologue tile names: the book's wording back

## What changed and why

Five tile names had been shortened so tiles fit a phone. The owner wanted the
book's wording back wherever no restored name wraps. Each was measured on its
tile (name line, range rects, so "one line" is read from the DOM) and anywhere
else a tile name is drawn: the claim modal heading and the extra-peers title chips.

Three are restored to the book's wording ("The Visiting Royal", "The Favored Heir",
"The Frozen Lands"), one keeps its short name ("A Place Far Away"), and the owner then
renamed two Hailing From tiles on their own word, 2026-12-08, as deliberate departures
from the book (recorded in the private rulings and decisions): "Deep Inland" becomes
"Underground" (replacing the "Somewhere Inland" restore) and "Somewhere Lush" becomes
"In the Woods". Same cards on both.

"The Favored Heir" was first left alone because it wraps at 344. The owner then changed
the width rule (2026-12-08: layout promises hold from 360 to 440; below 360 only reflow is
promised, so wrapping is fine), and it fits at 360 with 0.4px to spare, so it is renamed.
Moving the crown 1px to give it more room was tried and dropped: it went against the
spacing scale and the owner decided it was not worth it. The crowns are as they were on main.

| Tile | New name | Lines now → new, 360px | Room left at 344 / 360 | Result |
|---|---|---|---|---|
| Titles: Favored Heir | The Favored Heir | 1 → 1 | wraps / **0.4px** | renamed (wraps below 360, which is allowed) |
| Titles: Visiting Royal | The Visiting Royal | 1 → 1 | 1.4 / 9.4px | renamed |
| Hailing From: A Place Far Away | Somewhere Far Away | 1 → **2** | wraps / wraps | **left**: tile 83px against 64px |
| Hailing From: Deep Inland | Underground (owner's word, not the book's) | 1 → 1 | 54.7 / 46.2px | renamed |
| Hailing From: Somewhere Lush | In the Woods (owner's word, not the book's) | 1 → 1 | 20.5 / 47.0px | renamed |
| Hailing From: The Frozen Land | The Frozen Lands | 1 → 1 | 6.3 / 14.3px | renamed |

Claim modal heading and chips fit on one line with every new name (chips are
44px tall and at most 167px wide in a 328px row). "In the Woods" and "Underground"
are not Titles tiles, so they have no chips; their modal headings are one line at 360
and 440. On the Hailing From grid at 360, 375 and 440 nothing wraps and every tile is
64px; room left on the two new names is 47.0 / 46.2px at 360 and 87.0 / 86.2px at 440.

"The Favored Heir", room left on its name line (line box minus text, gap and crown), no
crown change: 0.41px at 360, 8.4 at 375, 15.4 at 390, 40.4 at 440; one line and a 64px
tile at each. At 344 and 320 it wraps (tile 83px), which the new rule allows. Its modal
heading is one line (140px) and its chip is one 44px line at 360 and 440. Fonts ship with
the app, so line widths barely vary between browsers, but 0.4px is thin: it holds in
Chromium, and any longer crowned name would wrap.

- `game/prologue_sheets.go`: five names.
- `db/migrations/073_prologue_tile_names`: renames `prologue_choices.choice_name`
  (filtered by `sheet_type`) and `prologue_extra_peers.title_name` ("Visiting
  Royal" and "Favored Heir"; the two Hailing From renames are not Titles tiles, so
  extra peers are untouched by them). Each UPDATE skips a game that already has a row under the target
  name: these long names were tile names until commit 71d244d6 (4 August) shortened
  them with no migration, so an old game can hold both spellings, and a bare UPDATE
  would hit the unique indexes and stop the server booting (found in review). Where
  both exist the old long-name row matches its tile again and the short-name row stays
  an orphan. Down is the same moves reversed with the same guard, so it is not an exact
  reverse: it also renames those revived pre-August rows back.
- Underground has two sources. "Deep Inland" → "Underground" runs first. A second guarded
  UPDATE then renames a pre-August "Somewhere Inland" orphan to "Underground", after the
  first so that where a game has both, the live "Deep Inland" claim is the one that takes
  the name (the orphan stays an orphan). Down gives an Underground row back as "Deep
  Inland" only, since it cannot tell the two apart.
- Other places a tile name is stored: none. `prologue_choices` and
  `prologue_extra_peers` are the only columns (grepped migrations and queries).
  Titles on marginalia are stored as an id (`title`), not a name; Shake-Up
  claims a title by id too. Asset names and marginalia text a player wrote
  (the modal seeds the title text with the tile name) are the player's own
  words and are not touched.
- "A Place Far Away" keeps its name: "Somewhere Far Away" wraps at 360 (tile 83px
  against 64px). The owner ruled no wrapping, so it stays short.
- `PrologueView.svelte`: one clause in the `.choice-btn` padding comment: 8px is also what keeps
  "The Favored Heir" and its crown on one line at 360 (about 0.4px to spare; it would wrap at 12px).
- `prologue_screens.spec.ts`: "Somewhere Lush" → "In the Woods" in the claim list and a comment.

## How it was verified

Against this branch's own server (private database, port 8174), Chromium at 360px
unless stated:
- Line counts and slack for all five names, old and new, from the DOM; also at 344
  and 375. Before-state from a binary built from `main` on its own database. "The
  Favored Heir" measured at 320, 344, 360, 375, 390 and 440.
- Claim modal heading and extra-peers chips measured for each name.
- `make check-fast` and `make test-integration` (private database): both passed on the final code.
- New `TestMigration073_LongAndShortNamesTogether`: both spellings of each name seeded
  (tile claims and extra-peer titles; the Favored Heir and Woods pairs in a second game,
  since a player has only three turns; for Inland, a live "Deep Inland" beside "Underground"); up and down both run without error and leave both
  rows. Without the guards it fails with a duplicate-key error on
  `prologue_choices_game_id_sheet_type_choice_name_key`.
- New `TestMigration073_RenamedTilesStayClaimed`: seeds claims and extra peers under the old
  names, runs the up SQL, finds each under its new name with `PrologueChoiceClaimed`,
  `ExtraPeerTitleClaimed` and the sheet's `FindPrologueChoice`, then runs the down SQL.
  It bites: with the Woods UPDATE removed it fails ("In the Woods should be claimed under its new name").
- New `TestMigration073_InlandNames`: a live "Deep Inland" claim beside a pre-August
  "Somewhere Inland" orphan ends as Underground plus the orphan; a lone orphan becomes
  Underground; down gives Underground back as "Deep Inland". With the two Inland UPDATEs
  in the other order it fails ("the live Deep Inland claim takes Underground; the orphan stays").
- Hailing From grid measured at 360, 375 and 440 on this branch and on a "before" binary
  built from main's sheet on its own database (both throwaway; the old one is stopped and
  its database dropped).
- After rebasing onto #379 (the one-height loop now at 360, plus its new 320 reflow test):
  e2e `prologue_screens` and `prologue_claim` against the branch's server, 6 of 6 pass;
  `make check-fast` and `make test-integration` pass on the rebased branch.
- Old tab: `POST /prologue/choose` with an old name returns 400
  `{"error":"no such prologue choice"}` for Hailing From and Titles, before anything is
  written; the claim modal shows that line (`ErrorText`). Checked with curl-equivalent
  Playwright requests against the new server.

Also bites for Favored Heir: with its guard removed the collision test fails with the
same duplicate-key error; with the sheet name reverted the rename test fails ("sheet has
The Favored Heir").

Not run: Safari or a real phone (the 0.41px figure above is Chromium's, and a different
text engine could differ by that much); the full e2e suite.

## Behaviour changes to look at before merging

- Five tile names change on the sheets and the claim modal (two of them the owner's own
  wording, not the book's), and "Visiting Royal" and "Favored Heir" also on the title chips.
- A claim stored under an old name moves to the new one in the migration.
- At 344 and below "The Favored Heir" wraps and its tile is 83px against 64px (allowed now).

## Open questions for the owner

None. The owner answered the earlier questions (Favored Heir at 344, Somewhere Far Away at 360)
and dropped the crown shift; the question files are deleted.

## Noticed, not fixed

- The room on "The Favored Heir" is 0.4px at 360: any longer crowned name, or a wider crown, wraps it.
  The tile-height spec at 360 will catch that.
- In one Playwright run the claim modal stayed open after Escape. Not investigated, so it may be my script.
- `POST /prologue/choose` for a title with a card list that does not match the tile's cards answers 500 ("text required for new card asset") rather than 400. Found by sending a wrong payload on purpose; the client never sends one.
