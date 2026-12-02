# Difficulty without "status": the rank and difficulty piece

Branch `claude/difficulty-piece-557237`. Frontend only: no number, outcome, API or stored state changes.

## What changed and why

The owner ruled in design round 20 (2026-12-02) that "status" leaves the UI. A plan explains its difficulty
with a two-line RANK / DIFFICULTY piece in place of "6 minus rank 2 is 4". Boards R20-60, R20-72, R20-90 to
R20-95, R20-100, R20-101.

- `lib/plans/difficulty.ts`: the arithmetic is unchanged. `DifficultyView` is now structured: `value`, `base`
  (the rank's stop), `rank` (whose, which track, which end it fills from) and `pushes` (artifacts, peers, the
  power gap, the vote, each with its signed change). The reason strings and `floor` are gone. New helpers
  `targetPlayerRank` and `rumorRank` (so a picker can show a row before a plan exists), `viewAtStop`,
  `rankStop` and `pushWords` (the words under the bracket).
- `shared/RankChip.svelte` (new, shared): the player's shape, the track code and the rank. The follow-up
  `rank-chip-outside-rolls` reuses it. It is the one inert "pill"; it takes the player's colour for its border
  and rank, and none of `chip.css`'s control look.
- `shared/DifficultyPiece.svelte` (new) draws the two lines, the ring and the bracket. `PlanDifficulty` (callers
  unchanged) now draws it; `DifficultyMeter` is deleted, `nextLabel` and the Chronicle "Starting difficulty"
  headline with it.
- `DifficultyList.svelte` (new): the vertical, whole-row-button picker. Used by Exchange Courtiers and Propose
  Duel (target player) and Spread Rumors (the asset list; the owner chips stay). The chosen row opens to the piece, the
  others are one line (chip, "Diff.", number). A watcher's copy draws the same list, the chosen row grey.
- Host Festivity: the "standing" tooltip on its Roll button is dropped. Its meter is still not drawn (owned by
  `plan-watcher-leftovers`).
- The piece states what it draws in `data-*` attributes (`pieceTestKit.ts` reads them), so tests pin the
  direction, the stop and the pushes, not wording.

### Every caller (grepped before starting)

`PlanDifficulty` is drawn by: Seek Answers, Spread Propaganda, Propose Decree, Chronicle Histories, Spread
Rumors, Exchange Courtiers, Propose Duel, Make Demands, Make Introductions. Host Festivity does not use it
(open point above). `DifficultyMeter` and `planDifficulty` had no other callers. `PlanDifficulty`'s `headline`
prop (only Chronicle used it) is gone.

## How it was verified

Against this worktree's code:
- `make check-fast`: passes (lint, Go unit, svelte-check, Vitest incl. the token and colour guards).
- Vitest: `difficulty.test.ts` (rewritten to the structured result: each direction, the stop, each push, the
  vote up and down, Make Demands with a gap, none, capped and on a liaison), `DifficultyList.test.ts` (new),
  and the five named panel test files plus Make Demands, Make Introductions, Decree, Seek, Propaganda and
  `prepMirror` moved to `pieceIn` (the structured read).
- e2e on a private server (:8171, private DB): `exchange_courtiers`, `chronicle_histories`, `make_introductions`,
  `seek_answers`, `spread_rumors*`, `propose_duel`, `propose_decree`, `make_demands`, `spread_propaganda`,
  `host_festivity`: 120 tests. 118 passed at first. Of the 2 that failed, `exchange_courtiers:389` is mine and is
  fixed (the Re-Aim panel keeps player chips; the spec now clicks one) and passes. `seek_answers:347`
  (`bob's holding Holding 1` button not found after a reload) is not mine: it fails the same way against main's
  container, and the spec's lines I changed are elsewhere. See "Noticed".
- 375px as actor and watcher, by hand: Seek Answers (easy end), Exchange Courtiers (hard end, resolution and
  prep list), Spread Rumors main character and another asset (prep list, watcher mirror), Chronicle at 0, 3 and 5
  invocations (live bracket), Make Demands with and without a gap, Make Demands after a vote (+3), a decree after
  a vote that lowered it (−1), Make Introductions, and Propose Duel's prep list.

Not run: `make test-integration` (no Go code changed). Propose Duel's resolution step was only unit-tested (its
piece is the same component as Exchange Courtiers). The picker's chosen/opened state is not covered by a
unit test (`svelte/server` runs no `$effect`): it is covered by the e2e specs and the screenshots.

## Behaviour changes to look at before merging

- The piece is not a `chip.css` control: a hairline pill in the chip's player's colour on the page, as the
  boards draw it. It is inert.
- The gap words are viewer-aware as the ruling writes them: "+1: zoe outranks you" to the player outranked
  (round 16: written from the screen's player, `ctx.currentPlayerID`, so a watcher's copy of the demander's screen says "you" too), both names on any other screen (an aider's own, a stand-in's), both names to every other seat
  and to a stand-in acting for the demander.
- A bracket shows what the difficulty actually moved by once clamped to 1–6, so a gap that the cap swallows
  shows nothing.
- Spread Rumors' rows keep the asset card's marks after the name (R20-121): the star, the orange die when
  leveraged and the count of intact notes (the card's own `StarMark`, `DieMark` and `LogMark`); the name and the
  count are red at 0. A long name wraps rather than squeezing the chip. The card's secret eyes and caret are not
  on the rows.
- At most one orange bracket (owner, round 20 rows 11-12): it runs from the stop to the final number and its words
  list every change in order ("+1: zoe outranks yan, +3 from the vote"). Changes that cancel (the final number is the
  stop) ring the stop, which is also the large orange number, with a short orange tick for the bracket and the words
  still listing both. A demand on a Clandestinely Liaise draws no ring and no horizontal bracket: with a power gap
  the final number takes the tick alone and its words; with none, a plain 1.
- Exchange Courtiers' target-peer picker is unchanged (cards), under the new target list.

## Open questions for the owner

None open. The owner ruled on the bracket's edge cases and the Rumors rows' marks (the two question files are deleted).

## Noticed, not fixed

- `seek_answers.spec.ts:347` fails on main too (the holding's button name after a reload). Worth its own look.
- `ReAimPanel` still has player chips (no difficulty): re-aiming an Exchange Courtiers changes the target's
  difficulty, so it may want the list. Not on the boards.
- `rank-chip-outside-rolls` still has the Retinue, the duel stake line, Shake-Up and Help.
- The Rumors prep mirror takes the preparer from the focus player (not the viewer) for the "another asset" rank;
  `svelte/server` runs no `$effect`, so no unit test can pin it. The e2e watcher shot shows it right.
- `ExchangeCourtiersPanel.test.ts` holds one `describe` twice (an old duplicate, edited in both places).
