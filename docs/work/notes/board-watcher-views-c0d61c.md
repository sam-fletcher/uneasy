# Watcher views board (round 16)

A design session: no product code. The owner reopened the 2026-11-30 watcher-copy rulings on the
private canvas, page `r12`, rows 5–10, in two rounds.

## What changed and why

- **The owner's correction.** A watcher sees a 1:1 copy of one player's screen, not a screen built
  for watchers. The 2026-11-30 reading (copies only where they show something the watcher can't see
  elsewhere, Decree's joiner pickers gone, one copy per step) had produced custom watcher screens,
  which is what PR #197 built. Both are reversed.
- **Whose screen:** the first player in "Waiting on". The owner judged the order itself unimportant
  to watchers; it only has to be the same on every load.
- **The look, the owner's idea:** every word of the copy grey, the heading included, names and
  shapes in colour, the actor's buttons greyed out. A grey screen says "not your move" at a glance,
  so the copy can keep the actor's own words. The alternative, a viewer-neutral wording of every
  "you" line, was rejected as over-engineering. Three versions were drawn (gold headings kept;
  all-grey with names in colour; all monochrome); the middle one won.
- **Also ruled:** an optional move of your own sits below the copy, live; finished players see the
  next copy with their own part settled; hidden information stays hidden in every copy; stand-ins
  need nothing special. "No main button" in copies (from round 10, never reasoned) is reversed.
- **Two build items:** `next/watcher-copy-look.md` (the grey look, everywhere copies exist) and
  `next/watcher-copies-1to1.md` (whose screen, and the plan-by-plan audit, Decree and Exchange
  Courtiers first). They replace `next/watcher-copies-show-options.md`, deleted here.
- **Answered and deleted:** `questions/theirs-pick-typed-text.md` (a typed answer in a copy is grey
  like every other word; a locked chip stays faint).
- **Edited:** `next/plan-watcher-leftovers.md`, whose "text steps stay lines" no longer holds.

## PR #197

The owner's call: reshape it, don't close it. Its session keeps two parts that stand on other
rulings (`MainCharacterChoicePanel`'s second heading goes; aid or interfere's list drops "· ready /
· not ready") and reverts its Decree and Exchange Courtiers changes, which are the custom watcher
screens now ruled out. Of its five question files, `courtiers-watcher-lines-confirm`,
`watcher-copies-other-subflow-pickers` and `done-state-of-locked-and-hidden-picks` are answered
here and should be deleted from its branch; `aid-or-interfere-ready-is-still-live`,
`decree-join-one-asset-or-more` and its next item about the council line naming the leveraged asset
stay. Both PRs delete `watcher-copies-show-options.md`, which merges cleanly.

## How it was verified

`make tracker-check` and `make check-fast`. Nothing else ran, since there is no code. The as-built
shots on the board came from a seeded dev game (Propose Decree, four players) and Exchange Courtiers,
shot at 375px from each seat on `main` and on #197's branch.

## Behaviour changes to look at before merging

None. The repo changes are tracker files only.

## Open questions for the owner

None new. `questions/saved-live-drafts.md` stays open: the rulings didn't touch it.

## Noticed, not fixed

- Aid or interfere's participants are listed by player id (`ListParticipantsByRoll`), so its actor
  can come second in "Waiting on". Nobody watches that step (every participant owes or has readied),
  so it doesn't matter for copies; it may for the who-line.
