# "How the Prologue works": the owner's second rewrite

## What changed and why

The owner audited the Prologue's help disclosure for brevity, so a player can get the gist by scanning,
and rewrote it. The body is now the owner's wording: two ledes, then four gold lead-ins ("Three rounds:",
"Three assets:", "Three possibilities:", "Three ranks:"), the legend, and "Write as you go:". Gold stays on
the lead-ins only, so reading the gold alone gives the outline. The rules part went from about 225 words
to about 130.

Departures from the earlier rulings (Q11, Q13 and Q20 of DECISIONS "Points replace ANY: the screens") are
the owner's and are recorded there ("The help's second rewrite"): the "highest score ranks first" line, the
room-kept clause, the take's marginalia, "first come, first served" and Closing's two hard gates are gone,
and the legend has a peer row again ("ANY of the three, your choice").

Two words differ from the owner's draft, both recorded:

- "shared" throughout, legend heading included, where the draft once said "linked". The owner wrote
  "shared" twice and "linked" once, and ruled on 2026-12-11 that players should never need "linked".
- "after the rounds", not "after the Prologue": the gaps are filled in Closing, which the title bar calls
  "Prologue · Closing".

## How it was verified

- `make check-fast` passes.
- The help's unit tests (`prologueScreens.test.ts`, "the help") were rewritten for the new wording: the
  lead-in outline, the outcomes, the one number from the values file, the peer row, every code (now ANY
  too) in code styling, "shared" never "linked". All five new tests fail on main's body and pass on this.
- `prologue_screens.spec.ts` passes against this worktree's server.
- Looked at 375px on this worktree's server: a seeded three-player game, round 1, the disclosure open.
  The peer row fits on one line.
- Not run: the integration suite (no Go changed).

## Behaviour changes to look at before merging

- The legend's peer row is back, with ANY in the code styling.
- The help no longer says a take asks for a marginalia, nor what Closing requires.

## Open questions for the owner

None. The one this note first raised, that "based on the assets you own" left out the points a slot with
no asset scores, the owner settled on review: the line reads "based on what you claim over the three
rounds".

## Noticed, not fixed

- The style guide's "Local help" section still says `PrologueHelp.svelte` holds the ANY-spending step's body
  too; that step went with the points board.
