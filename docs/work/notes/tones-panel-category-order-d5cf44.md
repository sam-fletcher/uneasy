# tones-panel-category-order-d5cf44

## What changed and why

Once tones lock (the Main Event begins), the Tones sheet lists the topics someone set, grouped
by position. It used to open on **Never**, then Avoid detail, then Include. It now opens on
**Include**, then Avoid detail, then Never. The owner's reason: a player opening the sheet
shouldn't be confronted first with the things nobody wants; what the table wants in the game is
inspiration for setting scenes.

The order lives in one constant, `TONE_ORDER` in `frontend/src/lib/toneGroups.ts`; the sheet just
renders the groups in that order. The pre-lock grid and its key are untouched. Comments in
`toneGroups.ts` and `TonesSheet.svelte`, and the Tones paragraph in `docs/STYLE_GUIDE.md`,
now state the new order and why.

## How it was verified

- `make check-fast`: passed (2904 unit tests).
- The tests bite: with `TONE_ORDER` put back to the old order, three tests fail
  (`toneGroups.test.ts` ×2, `tonesSheet.render.test.ts` ×1); they pass with the change.
- 375px screenshot on a private server and database, locked-tones game as alice: Include
  (Betrayal, Poison, Duels), Avoid detail (Plague, Torture), Never (Harm to children).
- Not run: `make test-integration` (no Go code changed) and e2e (no spec covers the locked sheet's order).

## Behaviour changes to look at before merging

Only the group order in the locked Tones sheet. Nothing is hidden or renamed, and the sheet
is still reference-only. Players who learned "Never is at the top" will find it at the bottom;
the owner has said that is the point.

## Open questions for the owner

None.

## Noticed, not fixed

- `/api/dev/seed` seeds no tone topics, so a seeded `main_event` game opens the Tones sheet
  with "No tones were set." Seeing the locked list needs topics inserted by hand in the database,
  since the tone API refuses writes once the Main Event has begun.
