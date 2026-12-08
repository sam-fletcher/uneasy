# Prologue tile grids: two columns, one tile height

Branch `claude/prologue-tile-grid-2col`. Asked for by the owner directly (no
tracker item): the three Prologue tile grids had tiles of different sizes.

## What changed and why

The owner chose from screenshots of the live app with four candidate layouts laid
over it (two columns everywhere, a squeezed 3 × 4, a fixed-shape 3 × 4, a
full-width list), at the narrowest (344px) and widest (440px) play column. The
ruling, and what lost, is in the private decisions file (Screen anatomy, "The
Prologue's tile grids", 2026-12-07).

- **Two columns at every width.** At the 440 cap the grid flipped to three columns,
  leaving a tile 105px inside: 17 of the 36 names wrapped, two slots (110px) stacked
  unless one was EST (about 6px narrower), and tiles ran 64–147px tall. The 3-up
  grid wasn't even shorter (365–471px a category against 425px for two columns).
  The `@container column (min-width: 420px)` query goes, and so does the measured
  `tileCols` in the script: it is a constant `TILE_COLS = 2` now, still used to place
  a tile's expansion after its row. 420 leaves the container-width allowlist
  (`layoutTokens.test.ts`, STYLE_GUIDE "Layout widths").
- **The two slots sit in equal halves** (`.slot-cell`, 50% each, no gap between),
  so the codes line up in columns down the grid and EST's width stops mattering.
- **A claimed tile shows "Claimed by …" in place of its slots**, not under them. The
  `cardChip` snippet's `claimed` argument went with it: a claimed tile no longer
  draws slots at all. Opening a claimed tile still lists its cards.
- **Tile padding is 8px all round** (it was 8 by 12). Measured at 344 as bob: a POW
  slot you would take, with its holder's shape, is 65.4px; with 12px padding and an
  8px gap a half was 59px, and 14 of 36 tiles wrapped. With 8px padding and no gap a
  half is 67px. Nothing else in the tile moved. This was the session's call, made
  to deliver the one-line tile the owner chose; it's listed for the owner in the PR.
- **"Claimed by" stays on one line; a long claimer's name ends in "…"** (after the
  review). A username can be 20 characters; at 344 that wrapped the note and made the
  tile 92px. The owner kept the "…" on seeing it (2026-12-07).
- **The column count has one source:** `TILE_COLS` sets `--tile-cols`, which the
  grid's CSS reads, so the script and the CSS can't drift.

The coordinator-style review ran as an independent subagent (Opus, all four axes).
Its must-fixes were the long-name wrap, no test pinning the equal halves, and the
style guide missing the "Both already yours" exception; all three are fixed. Its
judgement calls taken: the single column-count source, the 64/65px comment
mismatch, and the test skipping rows that hold "Both already yours".

## How it was verified

Against this branch's own build (`make build`, served on :8163, private database
`uneasy_claude_prologue_tile_grid_2col`):

- `make check-fast` passed.
- e2e: `prologue_screens`, `prologue_claim`, `start_prologue`, `disclosure_rows`,
  all 8 passed. The new test ("the tile grids: two columns and one tile height…")
  opens all three categories at 344 and 456 (the column at its 440 cap) and checks
  two columns, one tile height per grid (rows holding "Both already yours" left
  out), the second slot starting at the middle of the slot line, that a claimed tile
  has no slots, and that a 20-character claimer name leaves the tile's height
  unchanged and is cut with "…" rather than spilled. Each part was seen to fail without its fix: on `main` (heights
  `[87, 64]` at 344); without the 50% halves (second slots 19px off the middle);
  without the one-line note (a long claimer: 92px against 64). It also caught the
  take-slot wrap on this branch's first version.
- By hand, a 3-player game with The Monarch and In the Capital claimed: every tile
  is 64px at 344, 360 and 440, as alice, bob and carol (bob's view has several take
  slots, including a POW take). Opening a right-column tile and a claimed tile puts
  the detail straight after their row, full width.
- **Not run:** `make test-integration` (no Go change).

## Behaviour changes to look at before merging

- On a desktop or a large phone the grid is now 2 × 6, not 3 × 4.
- A claimed tile no longer shows which tracks its cards fed; open it to see them.
- Tiles are a little tighter at the sides (8px, not 12px).
- At 344, a take slot in the left half (e.g. The Lawyer's "POW ◆" as bob) sits close
  to the right half's icon: about 2px between them. Legible, but the tightest spot.

## Open questions for the owner

None. Both questions raised by the build were answered on 2026-12-07:

- "Both already yours" still adds a line under the slots, so a tile whose two cards
  you already hold is taller than the rest. The owner ruled to leave it: the tile is
  still claimable, its struck slots say which tracks it would feed, and the words are
  why the note exists.
- A long claimer's name ends in "…" (about 6 letters of a 20-character name show at
  344). The owner kept it, over letting the tile grow or dropping "Claimed by".

## Noticed, not fixed

Nothing.
