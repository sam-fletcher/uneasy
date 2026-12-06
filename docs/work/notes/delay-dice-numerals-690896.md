# delay-dice-numerals-690896

## What changed and why

Owner ruling 2026-12-05 (DECISIONS, "The Help panel", "Dice are standardised"): a die that is a game
piece is always the numbered die tile; pips belong only to the dice icon. The three delay pickers (Liaise
delay, Make War delay, Liaise's parting) were the last pip dice (`D6Face`).

- **Picker faces** are numerals now, in `SimultaneousRevealInput`. **Chosen: a `Chip` in the shape of a
  die tile** (`--size-tap` square, `--radius-piece`, numeral at body size, weight 600), not a `DieTile`
  inside a chip. A tile inside a chip is wider than the tile, so six no longer fit one row at 375px.
  Chip keeps the state (gold when chosen, faint when locked) and the aria-labels "Pick N" / "Your pick N".
  No player colour: they are choices, not anyone's die yet. Row added to `STYLE_GUIDE.md`.
- **"Part ways"** is a separate text chip under the dice, shown when the new prop `allowPartWays` is set
  (the old `allowZero`, renamed for what it does). It sets `picked = 0` and goes through the same Submit,
  `busy` guard and lock. The locked "Your ballot" row shows it chosen ("Your pick: part ways") and no die.
  The server still takes 0.
- **Revealed faces** (`RevealedFaces`): name, then a `DieTile` in that player's colour labelled "<name>'s
  die". A 0 shows the words "parted ways" and no tile. The "Result delay:" line is now hidden when anyone
  parted ways: the server sets `result_delay` to 0 for a parting, which would have read as "no rows".
- **Copy**: the parting's sentence and prompt per the brief; `FormField.svelte` and `planPanel.css` comments
  that quoted the old prompt updated. `D6Face.svelte` deleted; stale header of `SimultaneousRevealInput` fixed.
- Tests: `copyTakeovers.test.ts` (part-ways sealed like a face; no "Result delay: 0"), `namesInStrings.test.ts`
  (tiles, parted ways). e2e: the parting spec clicks "Part ways"; the helper's phase sentence follows the new copy.
- Styleguide (`/dev/styleguide`) gets a cell for a finished delay reveal, since in play the panel moves on the
  moment the last face is in and the list is never on screen long enough to capture.

## How it was verified

Against this branch's own code (private server on :8177, private database): `make check-fast`; the e2e
`clandestinely_liaise` and `make_war` specs (39 passed); 375px before/after screenshots driven through the real
UI. Each new unit test was shown to fail with its fix undone. **Not run:** `make test-integration` (no server
or API change); desktop width.

## Behaviour changes to look at before merging

- A face is a numeral in a square; the parting's blank/0 face is gone, replaced by a "Part ways" chip.
- The revealed list shows tiles, not bold numerals. In play it is rarely visible (the panel advances as soon
  as the last face is in), so check it on `/dev/styleguide`.
- A tab still open on the old code keeps working: 0 is still 0 on the wire.

## Open questions for the owner

None.

## Noticed, not fixed

- `docs/work/notes/plan-group-gap-80d566.md` and `redesign-plan-panels-b-25b28c.md` mention `D6Face`;
  they are frozen history and left alone.
