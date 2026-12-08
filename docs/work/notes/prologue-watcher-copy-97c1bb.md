# prologue-watcher-copy-97c1bb — hand-over note

Branch `claude/prologue-watcher-copy-97c1bb`. No tracker item: the 2026-12-03 grey audit noted the gap
("Noticed, not fixed") and the owner confirmed on 2026-12-08 that the Prologue gets Round 16's copy.
Client-only: no server, API or migration change.

## What changed and why

The Prologue has three steps that wait on one player at a time, and everyone who has nothing to do now sees a
grey, inert 1:1 copy of that player's screen, drawn as them, as every other phase does:

- **choosing**: the player whose turn it is to claim a tile;
- **place**: the top-ranked player ordering the unranked players;
- **declare**, for a viewer with no ANY card to place (owner, 2026-12-08): the first player still owing a
  declaration (the first in "Waiting on") is who they watch.

`PrologueView` follows the Shake-Up's shape (`stepHeading` → `copyOf` → `copy` → `screenPlayerID`, a
`<div data-watching={copy} use:copyGuard={copy}>` around the open step). `screenPlayerID` replaces
`currentPlayerID` wherever the screen is about a player rather than a request: the pips and the choices-left
count, the tile hold states, the tile preview's "you", the standing strip, the board's "you" and the ordering
list's "You top the track". Everything that sends a request keeps the real viewer and has a belt (`if (copy)
return`) in `openClaimModal`, `submitSetAsides` and the reorder handler, like the Shake-Up's.

- **Declare is a copy only for a viewer with nothing to do on this track.** The rule keys on "the viewer isn't a
  waitee and has no placeable ANY card" (`viewerPlaceableCount === 0`), never on the done flag: a player who
  tapped "Done ✓ (tap to undo)" keeps their own screen and can still change their mind. When the first waitee
  taps done, the copy moves to the next. **Closing is not a copy step** and is unchanged.
- **The marginalia row left the copy.** The chooser's own screen never has it, so a 1:1 copy can't. It is drawn
  below the whole copy under a "While you wait" `StepHeading` (`whileYouWaitHeading(label)`, the optional-move
  heading of the 2026-12-03 ruling), live and in normal colours (`data-watching="off"`), only while the viewer
  is watching a copy and has a count, and it counts the VIEWER's assets. It now also shows under the ordering
  and declare copies (it only showed in choosing before). The label is the one constant
  `MARGINALIA_STEP_LABEL` in `lib/prologue/ownMove.ts`: "Flesh out your assets", the owner's final words. The
  row itself (`MarginaliaRow`) is title only ("N of your assets need marginalia", glyph, chevron): its old
  subtitle "Fill them in while you wait." repeated the heading above it, so it went.
- **The page heading** (`routes/table/[id]/+page.svelte`) greys for the Prologue only while PrologueView is
  drawing a copy: PrologueView publishes that as a bindable `watchingCopy` (the page's `prologueCopy`), because
  `phaseHeading.watching` is also true for a done-but-changeable player in declare and for the seconds after
  your own claim, both of which keep their own gold heading.
- **The seconds after your own claim** (`justClaimed`, six seconds): the claimer keeps their own screen and the
  copy starts when the confirmation clears. My call; asked below. The claimer also keeps it while the claim is
  landing (`activeClaim` while the modal posts, `claimLanding` while the reply is applied), because
  `prologue.turn_advanced` can reach them before the HTTP reply and has already passed the turn on: without
  those two the screen and heading flashed grey, then gold for six seconds, then grey.
- **`prologue.turn_advanced` is now dispatched to `PrologueView`** (`ws-handlers.ts`). It was stored for the page
  but never forwarded, so `PrologueView`'s own listener (written to move its turn marker) never fired, and a
  claim's own event (`prologue.choice_claimed`) carries no turn. On `main` a watcher's turn marker therefore
  stayed on the player who had just claimed until a reload; I confirmed it against `main` (the heading still
  said "Waiting on alice" four seconds after alice claimed). It is outside the brief, but a copy of the wrong
  player's screen is the feature failing, so it is its own commit and can be dropped if the coordinator
  would rather have it as its own PR.
- The placer's arrows are greyed on a copy (`.arrow:global([aria-disabled='true'])`: the attribute is set by
  `copyGuard` at run time, which the compiler can't see, so a plain attribute selector is dropped).
- **The ordering draft stays local**, so a copy shows the seeded order until the top player confirms
  (Round 16's "live drafts stay out"). `setAsideOrdering` is now also seeded at declaration, not only by its
  effect, so a first render (and a server render) draws the list rather than waiting a frame.
- `PrologueView` takes an optional `snapshot` prop (the Shake-Up's seam): it lets a unit test render each step
  on the server, where `onMount` doesn't run. The table never passes one.

`git diff -w` is the readable diff: wrapping the two screens in the copy's `div` re-indented them.

## How it was verified

All against this branch's own build (`make build`, server on :8161, private database
`uneasy_claude_prologue_watcher_copy_97c1bb`, dropped afterwards):

- `make check-fast` passes (svelte-check, lint, Vitest).
- New `phases/prologueCopy.test.ts` (26 tests): the chooser's own render and every other viewer's (and a
  spectator's) are identical once the `data-watching` wrapper is normalised, for choosing and for place; the
  copy is drawn as the screen player (pips, "you", the unspent line); the marginalia block is below the copy,
  under `data-watching="off"`, only with a count, and counts the viewer's assets; declare draws the first waitee's
  screen for a no-card viewer (and a spectator) but a manual-done player keeps their own; closing draws no
  copy; the three belts exist. **Each bites**: drawing the board, the pips, the placer or the switch as the
  viewer fails 4 to 10 of them.
- New `tests/e2e/prologue_copy.spec.ts` (7 specs, 375px, three browser contexts): choosing, ordering, a
  no-card watcher in declare (the copy follows the next player once the first taps done), a manual-done player
  in declare (keeps own gold screen), the seconds after an own claim made through the real claim form, the claimer's screen when
  the socket echo beats the reply (the reply is held 2.5s and the copy is counted, not retried, throughout), and
  a watcher following the turn live. They check the
  computed colour of the heading and a tile name (grey on a watcher, gold on the actor; declare's done player
  keeps the same gold, its no-card watcher is grey), that the grey "Claim this tile", arrow and "Confirm order" do nothing when pressed,
  that disclosures still open on a copy, and that the row sits under `data-watching="off"`. The declare and
  own-claim specs bite: with the page heading greying on `phaseHeading.watching` both fail; the echo-first spec
  fails with the `activeClaim`/`claimLanding` gates removed.
- `prologue_screens.spec.ts` updated (a watcher now has the arrows, greyed, and the chooser's status line);
  it passes with `prologue_claim`, `start_prologue`, `disclosure_rows` and 39 others that open a Prologue
  (smoke, table shell, rankings sheet, public record, join and lobby specs).
- Screenshots at 375px of a watcher in choosing (with and without the marginalia row), the
  chooser, a watcher in ordering and the actor, and declare's no-card watcher and done player are in the PR.

Not run: the Go integration suite (no Go or SQL changed), the full e2e suite (only the specs above).

## Behaviour changes to look at before merging

- A Prologue watcher now sees the actor's screen in grey, not their own: the actor's status line ("Claim one
  from any category."), the tile detail's "Takes X from Y" as the actor would see it, the actor's pips and
  standing, and in ordering "You top the track, so you choose their order." beside greyed arrows and
  "Confirm order".
- The marginalia row moved to the foot of the screen under a "While you wait" step heading
  and now also appears while another player orders the unranked players or declares.
- In declare, a player with no ANY card now sees the first waitee's screen in grey instead of a screen of
  their own.
- Deploy: client-only. A tab left open on the old code keeps showing the old watcher screen until it reloads;
  nothing on the server depends on it.

## Open questions for the owner

One, in `docs/work/questions/prologue-own-claim-window-copy.md`: the six seconds after your own claim: own
screen as built, or the copy at once? (The no-card declare watcher and the "While you wait" heading were
answered on 2026-12-08 and are built, with the owner's final heading words.)

## Noticed, not fixed

- The tile list's expansion (`expandedBox`) and open sheets are local to the viewer, so a watcher's open tile
  stays open across the actor's claim. That is the "disclosures stay openable" ruling working, not a bug.
