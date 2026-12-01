# watcher-copy-look — hand-over note

Branch `claude/watcher-copy-look-50d601`. Built from `docs/work/next/watcher-copy-look.md`
(deleted). The look is ruled in round 16 (private decisions file, "Several players acting").

## What changed and why

**One switch.** `data-watching` on the open step's container (rule in `app.css`) re-points the
text tokens inside it, one shade down: main and deep-gold text to secondary, secondary to faint,
faint stays faint. Nothing inside restyles itself. The shades come from the primitives, because a
token can't point at the one being re-pointed on the same element. `display: contents` means the
container adds no box. `data-watching="off"` puts the real shades back for a viewer's own move
inside a copy.

**Who drives it.** `heading.watching` (new, `lib/stepHeading.ts`) is derived from the same waitees
as `yours` and the who-line, so grey and "Waiting on ◆ lyn" can't disagree and flip in the same
render (the first waitee finishing; the viewer readying). It is off for every waitee, for a state
with no player owed (lobby, final standings). An open roll does not exempt it: the roll is drawn
above the switch, in the finished lines' slot, so it answers for its own screen (a readied roller
stays live) while the plan's body below is still the watcher's copy.

**Where it sits** (three places, no per-panel work):
- `plans/ResolvingCard.svelte`: heading, error and body of every plan's open step, not the
  finished lines.
- `PlanPanel.svelte`: the preparation page (an inner wrapper; `.prep-section` keeps its own flex).
- `phases/MainEventView.svelte`: scene setup's heading and form (`sceneCopy`).

**Not copies:** the Prologue and the Shake-Up have no copy to grey.

**Two tokens added to `app.css`.** `--color-text-gold` (same gold as `--color-accent`, as text) so a
heading greys without greying gold borders and fills that share `--color-accent`; used by
`StepHeading`, `.sub-heading`, `.choices-header`, `.acf-label`, the set-piece peer name, the duel's
VS and a blocker row's title. `--color-theirs` (secondary shade) for someone else's pick: the frame,
tick and chip words in `chip.css`, `optionCard.css`, `checkbox.css`, `AssetCardSelectable`,
`SceneSetupForm`, so a copy's picks aren't washed to faint with the rest.

**Buttons drawn greyed out, doing nothing**, replacing "no main button": all 12 `PrepForm`s,
Refresh on the preparation page, Begin Scene, `MakeMarPicker`, Make Demands' `DraftPicker`,
`FatesMirror` (Resolve peer), and the buffet plans' pick buttons (`seek`, `rumors`, `propaganda`
`PickOptions`, `histories/PickMake`). Each disables on `readOnly`/not-the-actor; none lost its
click guard.

**Host Festivity's own moves** (earned makes, a pending mar, "Your hold over the host", End the
event) are wrapped in `data-watching="off"`: the host is not in "Waiting on" while guests owe, so
they would otherwise have gone grey.

`docs/STYLE_GUIDE.md`: the recipe ("A watcher's copy", under Text), the two tokens in the Text table,
the gold-tier row (headings' words now use `--color-text-gold`), and the lines it made stale.

## Copies found by grep (readOnly / theirs / amChoiceActor / isActor / canPick)
Grey now, via the switch: every plan panel inside `ResolvingCard` (so all of the below), the
preparation page, scene setup. Button drawn: the ones listed above.
- Left as they are apart from the switch (`watcher-copies-1to1`): Decree `PendingDeciders`;
  Exchange Courtiers `FairTrade`, `MessyBreak`, `Riposte`, `PickChoice`. Note `FairTrade` and
  `MessyBreak` use `MakeMarPicker`, so they now draw its greyed-out Apply button too (shared
  component; their tests changed to expect it).
- Grey but no button drawn yet (copy of the actor's own screen is 1to1's): the three
  `AfterChoices` (`seek`, `rumors`, `propaganda`), `CardPicker`/`BreakPicker`/`PlayerChips`
  mirrors, Make Introductions' `AuthorMarginalia`.
- No frame, so no switch: the war panel takeovers and a delay reveal (drawn by the page outside a
  `PlanPanel`), `SceneDetailsPanel`, `EndgameVotePanel`. Not copies in the sense of this item.
- Not touched (open PRs): `DiceRollPanel`, `MainCharacterChoicePanel`, `TableTitleBar`,
  `RankMark`, `TrackBoard`, `routes/table/[id]/+page.svelte`. None needed an edit.

## How it was verified
Against my own code (private DB, server on :8192 built from this branch; "before" is the docker dev
server on :8080, which runs `main`):
- `npm run check`, `npm run test:unit` (141 files, all pass). New `shared/watchingCopy.test.ts`:
  the flag from `acting_player_ids` through the real derivation, the two live flips (first waitee
  finishes; viewer readies), a copy's container gets the switch and a waitee's doesn't, finished
  lines stay outside it, the recipe's tokens. I broke `ResolvingCard`'s wiring and watched three of
  them fail, then restored it.
- Eleven old tests asserted "no button" or the old token names; updated to "button drawn,
  disabled" / `--color-theirs` / `--color-text-gold`.
- 375px, before and after, actor and watcher, all opened and read: preparation page (Seek Answers
  row open), scene setup (typed Where), Seek Answers' step, Make Demands' counter-demand, and Host
  Festivity from a waitee's seat (live, gold) and the host's (grey, with the host's own extra makes
  in normal colours).
- e2e against :8192: see the PR for the specs and their result.
- **Not run:** `make test-integration` (no Go change); desktop width; every one of the 12 plans'
  copies by eye (checked by unit tests of the markup, and four by screenshot).

## Behaviour changes to look at before merging
- Every copy is now grey, headings included; a copy's button is drawn disabled where it used to be
  missing. `make_demands`' counter-demand copy shows only a grey heading (its body is a
  watcher-only gap, `watcher-copies-1to1`).
- Deploy: CSS and markup only, no payload change. An old tab or a parked game is unaffected.

## Open questions for the owner
- `docs/work/questions/watcher-copy-warning-notice-colour.md`: a warning notice's orange inside a
  copy. Left as today.
- `docs/work/questions/watcher-copy-host-end-event.md`: Host Festivity's End the event is drawn
  inside the body (disabled, normal colours) rather than below the copy and only while accepted.
  Left as it is; probably `watcher-copies-1to1`'s.

## Noticed, not fixed
- A watcher's Refresh row on the preparation page reads "Refresh 0 assets": the button's label is
  built from the watcher's own empty selection, not the actor's. A watcher-only label, for
  `watcher-copies-1to1` to fix.
- A viewer's own optional move inside a copy needs `data-watching="off"` by hand. Only Host
  Festivity's exist today; `watcher-copies-1to1` draws the rest (Decree's End the debate) and
  should use it.
- `MakeMarPicker` still words its copy in neutral words (`neutralDesc`), against the round 16 rule
  that a copy keeps the actor's own words; that is `watcher-copies-1to1`'s.
