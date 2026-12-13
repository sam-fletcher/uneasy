# Help points at the player chips

## What changed and why

A playtester didn't realise the player chips under the title bar were tappable, so couldn't find their main
character or retinue. The owner asked for a sentence with a copy of the "You" chip in two places:

- **Help, Assets tab:** "… together they're your retinue. Access every player's retinue from their name:
  [You chip]", then a new paragraph "There are four types of asset:" (the owner's wording).
- **"How the Prologue works":** the same sentence and chip, last. It pictures the viewer's own seat, so
  the colour and shape match their real chip; with no seated viewer it is left out.

The chip is a new shared component, `PlayerChipPicture.svelte`: the row's own chip styling and
`PlayerName`, with none of the row's marks, drawn as a picture (a span read as an image, taking no
pointer) rather than a working button. The owner left picture or tappable open; a picture was simpler, and
Help's examples are inert pictures already. This amends the owner's "Help explains the game, not the
app", which had named the player chips as needing no sentence; both file headers say so.

The style guide lists the new component, and its "Local help" line no longer mentions the Prologue's
ANY-spending step, which went with the points board (noticed in the previous PR's note).

Built on the Prologue help rewrite (#464), now merged.

## How it was verified

- `make check-fast` passes.
- New tests: the Prologue help ends on the viewer's own chip, in their colour, and drops the sentence with
  no viewer (`prologueScreens.test.ts`). Help's Assets paragraph ends on the chip picture, which is an
  image and not a button (`HelpContent.test.ts`). All three fail with the two helps restored to the base
  branch's and pass with this.
- e2e against this worktree's server: back_dismiss, help_marks, prologue_screens, rankings_sheet,
  sheet_swipe and table_shell, 42 passed.
- Looked at 375px: both helps, in a seeded three-player Prologue.
- Not run: the integration suite (no Go changed).

## Behaviour changes to look at before merging

- The chip is 44px tall, as the real one is, so the line it ends on is taller than its neighbours.
- Help's chip is its made-up "You" (seat 1's colour), not the reader's own: Help has no table of its own.

## Open questions for the owner

None.

## Noticed, not fixed

Nothing.
