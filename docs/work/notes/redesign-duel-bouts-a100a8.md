# Redesign: the duel's bouts

## What changed and why

The bouts screen drew every played die twice and put too many dice in a line. It is now one
CSS grid of two columns under a VS (preparer left, opponent right, for every viewer): "Bout N
of M", each name with its score in words, then **Played** (one row per resolved bout, each
side's asset with its die and WON / LOST / TIED under it, a small arrow on the die that
opened the bout), then **Remaining** (your stakes are cards you tap, theirs are plain rows,
the opening stake shows its call as an arrow). The tray, the won piles and the info notice
are gone. One sentence sits directly above the button; "How a bout works" (the owner's
wording) is a shut explainer beside "What can happen?"; the bouts leave a "Bouts: hal won 2
dice, ivy won 4, 2 lost on a tie" line above the roll's.

Client-only. Shared pieces, both opt-in so no other screen changes:
- `DieTile` takes `status` (play / won / lost / tied): the compact 32px tile whose edge is
  the state's colour, and `call` to show an arrow in place of the face.
- `OptionCard` takes `tick={false}` for a card in a half-width column.
- New `CallArrow` (SVG), `BoutExplainer`, `BoutsLine`.

The logic is pure functions in `duel/shared.ts` (`playedRows`, `scoreWords`, `countWord`,
`boutsSummary`) with their own tests.

## How it was verified

Against this branch's code (own server on :8194, private database):
- `make check-fast`, including new unit tests (shared helpers, `DieTile`,
  `OptionCard`, the screen as the declarer, responder and a bystander, the explainer's
  copy, the finished line). Mutation check: breaking the tie status, the tick option or the
  compact tile each fails a named test.
- e2e `propose_duel` and `host_festivity` (22 tests) pass; `propose_duel`'s selectors moved
  from `.duel-side` to `.stake-line.is-mine`, its notice assertions became the call sentence,
  and the final-tie test now reads the finished line.
- 375px screenshots as alice (declarer), bob (responder) and carol (watching) for a first
  bout, a tie then the bout that claims it, long names on both sides (one a single 40-letter
  word), uneven stakes, the last bout tying and the finished line.

Not run: `make test-integration` (no Go changed); desktop width; a Make Demands stand-in
(the duel has none in its bouts).

## Behaviour changes to look at before merging

- The opening stake shows its call arrow instead of its face for **everyone, including the
  declarer** (the ruling says the called die shows an arrow in place of its hidden face).
- "Bout 3 of 4" carries no "· the last" (the board had it, the ruling doesn't); the last-bout
  sentence says it.
- The Played row's tied dice stay TIED after a later bout claims them; only the score moves.

**Chosen here (the brief left them open):**
- *One column runs out of stakes first:* the extra rows leave the short side's cell blank.
  No hairline and no stretching, so the longer column simply carries on.
- *A long asset name:* clamps at two lines with an ellipsis (a single 40-letter word breaks
  anywhere and is cut). The full name is the die's and the button's accessible name, and the
  opened stake is named in full in the sentence under the grid.

## Open questions for the owner

- Is a stake card "an asset's own card" (upright) or a button naming an asset (italic, as the
  mockups draw it and as the inline-text rule leans)? Plain rows are italic, the cards you tap
  upright for now. See `docs/work/questions/duel-stake-names-italic.md`.

## Noticed, not fixed

- `RollPhase` still writes the dice-pool and lost-on-a-tie sentences the new finished line
  says (tracked: `docs/work/next/roll-phase-repeats-bouts-line.md`).
- The nested duel under Host Festivity shares this panel, so it changes too; not driven by
  hand here (its e2e specs pass).
