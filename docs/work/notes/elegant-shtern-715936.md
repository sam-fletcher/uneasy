# Centre the main button that finishes each Play step

## What changed and why

The owner ruled on 2026-12-12 that the button finishing a step in the Play pane
sits centred. It sat at the left on most steps, because `.action-btn` sets
`align-self: flex-start` for the whole app. Client only: no server, API or
migration change.

- **One rule, on the Play pane's container.** The table page's phase column is
  now `.play-steps`, and `shared/actionButton.css` centres a main button inside
  it with auto side margins. No step's markup asks for it, so a new step gets it
  too. `.action-btn` itself is unchanged, and so are the sheets.
- **It keeps its place in two cases, also by rule:** beside another button (a
  main button and its way out are a row), and above another main button (it
  finishes only its own part of the step).
- **One marker.** The festivity's Mar section draws its button only once a Mar
  is picked, so the Make button above it would have jumped left on the pick.
  The section carries `data-step-part`, which counts it as a later part from
  the start.
- Four containers needed a line each for the rule to show: the lobby's button
  row takes the full width, the scene's End Scene bar is a column, the war's
  Join is `width: 100%` (a stretch would have been cancelled), and a surrender
  claim is a `.plan-form`, so that several claims count as parts.

Rejected: a class on each finishing button (about seventy places, and the next
step would be forgotten), and changing `.action-btn`'s own alignment (it would
move the sheets' buttons).

### Exceptions: main buttons that don't move

| Where | Why |
|---|---|
| Rows of a main button and a way out: the roll's `.step-actions`, the decree's join and amend, Spread Rumors' take and consent, the courtiers' fair trade and riposte, the peace vote, Seek Answers' answer with a veto, the Shake-Up's pay or abandon (already centred as a pair), the lobby's Start and Invite | a main button with its way out |
| The earlier forms when parts stack: Seek Answers' picks, Spread Rumors' and Propaganda's follow-ups, the newcomers' marginalia, spoils of war, the host's Makes and Mar above "End the event", Chronicle Histories' last choice above "Wrap the scene" | part of the step |
| The claim sheet and every other sheet | not Play steps |

**Centred, though an asset creation panel sits above.** The owner's example of a
part of a step is that panel's button. These are main buttons under one, and
each was centred as finishing the step or the player's turn: "Take this Make"
(with a new peer; it stays left while something follows it), a festivity guest's
"Submit choice", "Enact the law", "They arrive", "Write marginalia", the mar's
newcomer, "Create artifact", and "Conscript new main character".

Outline (secondary) buttons never move. The Prologue closing's "Create peer" and
"Save name" are of this kind. "Create peer" is an asset creation panel's button,
read here as the owner's example of a part of a step.

## The "Laws, rumors and tones" link

Re-run for every field above a moved button. Where a centred button reaches
under the link, it reaches under the other end of the field too, so neither side
is clear: the link stays where it was. The counter-rumor's link is clear, with
the line under the field between it and the button. Asked
in [record-link-over-centred-buttons.md](../questions/record-link-over-centred-buttons.md).

## How it was verified

All against this branch's own code, on private databases.

- `make check-fast`: passed (4653 unit tests; lint and type checks clean).
- `make test-integration`: passed.
- The full e2e suite against a server built from this branch: 451 passed.
- `frontend/tests/e2e/centred_buttons.spec.ts` pins where buttons land at
  375px: Begin and End Scene and a lone step button in the middle, the roll's
  row and the lobby's where they were, and of two stacked picks only the last
  moved. `host_festivity.spec.ts` has one more, for the Make button above an
  owed Mar. Each fails with its part of the rule removed (the two first tests
  against the old build, the others with `make bite`).
- Two more there pin the rule's own exclusions: a watcher's copy of "Pay cost"
  stays centred with their "Join" below it, and the claim sheet's buttons stay
  put. The sheet's "Claim" shares a row with "Close", which holds it with or
  without `.modal-sheet`, so the test plants a lone button to check that line.
  Both fail with their exclusion removed.
- Screens at 375px, before and after, for some sixty lone buttons plus the rows
  that stayed. "Before" is the same build and game with the centring switched
  off. A button that stayed at the left was checked to share a row or to be an
  earlier part.
- **Not looked at on screen:** lone buttons no spec stops at, such as Make
  Introductions' prepare, "Advance to Secrets We Keep", Seek Answers' reveal
  and penalty, and choosing a new main character. Each sits in a flex container
  like the ones shot. No real phone.

## Behaviour changes to look at before merging

- Lone main buttons on every Play step move to the middle, watchers' copies
  included. The lines under them stay at the left.
- A button can move as a step goes on: a stacked part's button centres once the
  forms below it are gone, and "Start Prologue" centres when the table fills.
- A refusal under "End Scene" now reads below the button, not beside it.

## Open questions for the owner

- `centred-button-claim-this-tile.md`
- `centred-button-stacked-parts.md`
- `centred-button-outline-ways-out.md`
- `centred-button-lines-below.md`
- `record-link-over-centred-buttons.md`
- `centred-button-jumps.md`

No sheet looks like it should follow: their lone buttons (send feedback, add a
tone) don't finish a step, and the war's sheet sends the player to the Play pane
to settle what holds up the row.

## Noticed, not fixed

- `make bite` can end in a `PermissionError` from `scripts/bite.py`'s `stop()`
  on macOS when the command leaves an unreaped process in its group. Waiting for
  background processes in the command avoids it.
