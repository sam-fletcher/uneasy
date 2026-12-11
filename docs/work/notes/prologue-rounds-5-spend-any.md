# Prologue rounds, piece 5: spending ANY as a count

Branch `claude/prologue-rounds-5-spend-any`, stacked on piece 4 (`claude/prologue-rounds-4-f596bd`,
#411). Not a numbered piece of `docs/work/next/prologue-simultaneous-rounds.md`: a follow-up the
owner ruled on 2026-12-10 after seeing piece 4. Merges only after pieces 1 to 4, in order.

## What changed and why

The owner's ruling (2026-12-10): **ANY are equal.** A heart's ANY and a no-asset ANY are the same
thing wherever one is held or spent; and with no card weights there are no individual pieces, so no
ANY is drawn as a shape of its own and nobody taps one button per ANY. The kind (Peer icon or dash)
stays only where a tile slot shows what it brings: the tiles, the detail rows, the claim sheet and the
chat line. All client-side except one chat string.

- **The declare step spends ANY with a count control** (`HandStrip.svelte`): the shared
  `plans/shared/Stepper.svelte` (− 2 +, 44px targets, the parent passes the caps), the words "ANY on
  Power" beside it, "3 ANY left" under it, "N would come back" when some of the spent ANY change nothing,
  and "Already spent: POW 2" for ANY locked into earlier tracks. The "come back" rule is said once, above
  the control. The old per-ANY buttons, their Peer/dash glyphs and the struck-out caption are gone.
- **Which ANY a "+" or "−" moves** is chosen by the client, deterministically (`prologue/spendAny.ts`):
  "+" places the first unplaced ANY in a fixed order (hearts by id, then no-asset ANY by id), "−" takes
  back the last one placed. **The commit route is unchanged** (`{track, card_ids, slot_any_ids}`), so
  there is no one-way door and an old tab needs no special 409. At resolution the server still keeps the
  ANY that count and returns the rest (no-asset ANY greyed first), and the player sees only a count.
- **Your standing:** the collapsed row ends the line of tracks with "ANY 4" (no ×). It fits on the line at
  375px because the caret moved up to the title's line, freeing the width under it; at 320px it wraps
  cleanly under POW. The open row is "You have 4 ANY to spend. Each counts toward whichever track you spend it
  on, once the claims are over." with no Peer-or-dash split.
- **"Unplaced ANY: you 4 · alice 1 · carol 2"** is numbers, no beads. On the board a column no longer
  draws a dashed bead per ANY: the ANY that change the ranking are one "ANY 2" after the player's
  card beads, and ANY that would come back are a faint "1 back" (a placed ANY that does nothing still
  shows, so a player who spent one never sees "none" in their own column). Chosen over a bare number
  because a bare "2" beside beads reads as a card count; the code names it.
- **Writing counts:** no ×. In a label the count follows the code ("ANY 4"); in prose it precedes it
  ("2 ANY"). The chat line reads "alice gained 2 ANY, with no assets" (one: "gained ANY, with no
  asset", unchanged). The rule test also bans "ANY ×" and "× 2".

**Why the Stepper** and not the alternatives. A count with tap-to-add (one big "Spend ANY" button plus a
number) cannot take one back without a second control, so it needs a stepper anyway. A segmented 0–N
picker grows with the hand (a hand of 5 or 6 does not fit a 375px row at 44px per segment) and makes the
player pick a total rather than nudge it. The Stepper is the control Seek Answers, Spread Rumors and
Spread Propaganda already use, so a player has met it.

## How it was verified

- `make check-fast` passes; `npx vitest run` (4183 tests); the full handler integration suite on a
  private database; the Prologue e2e specs (18) against this branch's own server, with the ranking spec
  now tapping "+" and "−" and reloading to prove the server kept the count.
- Bite checks: the chat line with "×" put back fails `TestPrologueSlotAnyBody`; the standing count with
  "×" put back fails four prologueScreens tests (collapsed row, zero-drop, the rule test, the styled
  code); reversing `spendOrder`'s sort fails `spendAny.test.ts`.
- 375px screenshots, before and after (PR body): the declare step with nothing spent and with some;
  Your standing collapsed (375 and 320) and open; the next track's declare step (with "Already spent");
  alice's own screen. 320px of the declare step.
- Review fix: the server broadcasts a commit before it answers the POST, so the viewer's own echo
  could reset the screen between two quick "+" taps and the loop then posted the older set (two taps
  ended as one). `prologue/commitSync.ts` now ignores the viewer's own echo while a newer state is
  unsent; `commitSync.test.ts` and the ranking e2e (two taps against a slowed route) cover it.
- Not run: a watcher's copy. The copy is the actor's screen drawn from the screen player
  (`prologueCopy.test.ts` pins the copy equal to the own screen, "Unplaced" line included), so its
  words and layout are the ones shown; the other-seat shot above is a player with ANY, not a no-ANY
  watcher. The final board (the closing recap) draws the standings board with no ANY on it, so it has no
  change to shoot; the ranking board with the counts is the Knowledge screen. No two-browser run of two
  players spending at once beyond the existing race tests.

## Behaviour changes to look at before merging

- The hand no longer shows which ANY is a heart and which has no asset. If a player spends one of two
  and one is a no-asset ANY, resolution may return the no-asset one first; the ranking is identical.
- The board column shows "ANY 2" rather than two dashed beads; "1 back" is a new faint word.
- The "×" is gone everywhere; "ANY 4" in labels, "2 ANY" in prose.

## Open questions for the owner

- None filed. The earlier spend-order question (`prologue-no-asset-ranks-declared-like-hearts.md`) is
  deleted: with ANY equal and the choice invisible, which kind is left in hand has no screen to be
  decided on.

## Noticed, not fixed

- At 320px the title bar shortens "Prologue · Power ranking" with an ellipsis. Not from this PR: the
  title text and the bar's ellipsis rule are both on `main` (`tableTitle.ts`, `TableTitleBar.svelte`
  "title shorten with its ellipsis"); pieces 1 to 4 changed only that bar's comment.

- `PrologueHelp.svelte` (owned by #412) still carries "ANY ×3" in a header comment (line 26); its prose
  has no count. #412 should write "ANY 3" / "2 ANY" in that comment when it lands.
