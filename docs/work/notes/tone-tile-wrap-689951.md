# Tone tile wrap (branch claude/tone-tile-wrap-689951)

## What changed and why

The owner's 2026-12-08 ruling on the Tones sheet: keep three tiles across, stop
syllable hyphenation (playtesting saw "med-ical" in "Distressing medical practices"),
keep "Real-world" on one line, and rename the default topic to "Distressing medicine"
for new games only.

- `TonesSheet.svelte`: `.tone-tile` uses `overflow-wrap: break-word` and
  `hyphens: manual` in place of `word-break: break-word` and `hyphens: auto`, so a name
  wraps between words (or after a hyphen already in the text), never at a syllable.
  `overflow-wrap` only breaks a word too long for the tile, which a custom topic can be.
  `text-wrap: balance` is not used: in Chromium it moves "Real-" onto its own line at 440px.
- `TonesSheet.svelte`: `.tone-grid` uses `repeat(3, minmax(0, 1fr))` in place of
  `repeat(3, 1fr)`. `1fr` is `minmax(auto, 1fr)`, so a column cannot shrink below its
  longest unbreakable word. At 344px "Homophobia" and "Catholicism" widened their columns
  (107 / 88 / 101px), which squeezed the middle column where "Real-world" sits. With
  `minmax(0, 1fr)` the three columns are equal at every width (98.7px each at 344).
- `db/helpers.go`: `SeedDefaultToneTopics` seeds "Distressing medicine". No migration:
  existing rows keep their names, so running games keep the old name on purpose.
- The three comments that named "Distressing medical practices" as the longest now name
  the real longest: "Distressing medicine" and "Real-world religions", both 20
  characters. The comments also said the seed had 24 built-in topics; it has 41, so the
  count is corrected to 41.

## How it was verified

Against this worktree's own code (server built from the worktree, private database
`uneasy_claude_tone_tile_wrap_689951`, served on :8192):

- `make check-fast`: exit 0, run after the grid change (lint, Go unit, svelte-check,
  Vitest 3931 tests).
- `make test-integration` on the private database: exit 0. Run before the grid change.
  The grid change is CSS only, and the Go code has not changed since this run.
- Tone e2e specs `tones_dot`, `tones_raise`, `tone_coalescing`: 10 of 10 passed, run
  after the grid change.
- Tile measurements in Chromium with the app's fonts, per width (a script, not committed):
  - Columns are equal: 98.7 / 98.7 / 98.7 at 344px; 104 at 360px; 109 at 375px; 130.7 at 440px.
  - Every one of the 41 default topics is at most two lines at 344, 360, 375 and 440px.
  - "Real-world religions" is two lines with "Real-world" whole at 344px.
  - "Proto-capitalism" breaks as "Proto- / capitalism" at 344px and 360px; one line at 440px.
  - "Distressing medicine" is two lines at every width.
  - Every tile in a row is the same height (44px), at every width.
  - No text crosses a tile's border box at any width. "Homophobia" at 344px is one line
    inside its tile.
- Screenshots of the Tones sheet in a lobby game: before at 375px (the "med- ical" split);
  after at 344, 360, 375 and 440px.

Not run against this code: the rest of the e2e suite (only the three tone specs).

## Behaviour changes to look at before merging

- New games seed "Distressing medicine". Existing games keep "Distressing medical practices".
- Tone tiles no longer break a word at a syllable. A long custom topic still breaks
  inside a word, as a safety net.
- The tile grid columns are equal at every width. At 375px and wider they already were;
  the change affects only the narrowest phones, where a long word used to widen a column.

## Open questions for the owner

None. The 344px question filed on the first pass (`Real-world religions` splitting into
three lines) was a cause in the grid, not a rule conflict: the equal-columns change above
fixes it inside the 2026-12-08 ruling.

## Noticed, not fixed

- Nothing. A search for other mentions of the old built-in count and the old name found
  none outside the lines this change touched.
