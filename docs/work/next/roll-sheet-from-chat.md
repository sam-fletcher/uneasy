---
title: "The chat keeps a roll's result back until you've seen the dice"
order: 342
after: next/roll-who-has-seen-it.md
---

Ruled in [The roll's sheet](../../decisions/screen-anatomy/the-rolls-sheet.md), "Who sees it, and when" (owner,
2026-12-27; board `D4-21`, on a private canvas).

**One branch and one PR with [roll-sheet](roll-sheet.md),** built after it on that branch. `main` deploys on every
merge, and neither works without the other: from two columns up the chat sits beside Play and its line would give the
result away while the dice fall, and the button here opens that sheet.

**Order:** it edits `ChatPanel.svelte`, as the Prologue's claim rows did, so start from a `main`
that has them.

**Today** the line reads "alice rolled 4 vs difficulty 4 → Make" (`EmitRollResolved`) and a tap on it shows the time
it was posted, as on every log line. Its data carries `roll_id`, and `dice_for` and `dice_against` (older posts have
neither: the sheet's migration marks their rolls seen). `GET /api/tables/{id}/seen/rolls` answers
both kinds, `{"unseen_roll_ids": [14], "seen_roll_ids": [12]}`, and `PUT /api/tables/{id}/seen/rolls/{rollId}` marks
one (`handler/roll_seen.go`). `lib/rollsSeen.svelte.ts` is the page's store of them, already in the table page as
`rollsSeen`: `state(id)`, `ask(ids)`, `reveal(id)` when the dice are down and `mark(id)` when the sheet closes. A roll
in neither list resolved after the answer, and a mark made on another device is heard of only by asking again.

**A duel's line looks like any other:** `roll.resolved`, with `roll_id` and both counts, and nothing that says it ends
a duel. A live one arrives before the page can have asked for the list again, so before hiding a line check its plan:
the post's `plan_id` names a `propose_duel` plan, whose line is never hidden.

- **A roll you haven't seen:** "alice rolled five dice against difficulty 4." and under it a small secondary button,
  "See the roll", which opens the sheet. The five are the dice for the roll, the aid included and the dice against it
  left out, as drawn.
- **A roll you've seen:** the line as today, and a tap on it opens the sheet with the dice already down. Any roll,
  however old. The tap no longer shows when it was posted, so the sheet says it on this second look (owner,
  2026-12-27; where in the sheet wasn't drawn). A mouse still shows it on hover.
- The line changes by itself once the dice have fallen, on Play or from here.
- Hiding it is for suspense, not secrecy: the post can go on carrying the result. Lines below it that hint at the
  result stay as they are (ruled).
- The roll that ends a duel, and every roll resolved before this ships, count as seen (the migration in
  [roll-sheet](roll-sheet.md)).

Check that a jump to the line, the feed's folding and filters, and anything else that shows a post's text all use the
hidden wording.
