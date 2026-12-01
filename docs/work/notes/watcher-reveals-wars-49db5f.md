# watcher-reveals-wars-49db5f — hand-over note

Branch `claude/watcher-reveals-wars-49db5f`. Built from `docs/work/next/watcher-copies-ballots-and-reveals.md`
(deleted: both screens are converted).

## What changed and why

The page draws the delay-reveal takeover and the war's cost-of-battle / claim takeover itself, outside
any `PlanPanel`, so #205's copy never reached them: a bystander got a "waiting" line and the participants'
join chips instead of the first waitee's own screen. Same mechanism as #205, no second one:

- `MainEventView` builds `takeoverCtx = copyContext(warCtx, heading.copyOf)` while `heading.watching`, wraps both
  takeovers in `data-watching` + `use:copyGuard`, keys them on whose copy it is (as `ResolvingCard` does, so the
  copy is fresh when the first payer pays and it moves to the next), and greys the step heading with them
  (`stepCopy` gains `takeoverCopy`). The war bands and sheets keep the viewer's own `warCtx`: they are not the step.
- That alone makes the cost of battle, "is choosing one of…" and the surrender claims the first payer's or
  claimant's own screen (drawn as them). Nothing in `CostOfBattle`, `SurrenderClaims`, `PeaceFlow` changed.
- **The delay ballot** (`SimultaneousRevealInput`, used by Make War's and Liaise's delay reveal and Liaise's
  "When will I see you again"): drawn as the first waiting participant, it is their ballot, empty and greyed.
  New optional prop `viewerSeats` (the seats the real viewer fills, worked out from `viewerOf(ctx)`): once all are in,
  the viewer's own **locked ballot** (the six faces, their pick in the chosen-and-locked chip look, labelled "Your ballot",
  in normal colours) is drawn beside the copy, from the viewer's own reveal payload. A copy never seeds a pick from the
  entry of the player it is drawn as. What the war panel works out for the viewer lives in `lib/warViewer.ts`. Also an optional `initial` reveal, a render-test seam like `RevealedFaces`.
- **A non-participant's way into the war** used to live in `WarStatus` and went with the old watcher screen,
  because the copy is drawn as a participant. It is now the viewer's own optional move: `WarJoin.svelte`, extracted
  unchanged from `WarStatus` (same markup and CSS; `WarStatus` still draws it for a player outside the war), drawn by
  `MakeWarPanel` below the copy under a "Your move" sub-heading, live, in `data-watching='off'`, and only while the
  server would take it (the delay vote, or the cost of battle: `plan.row_number == null || war.join_open`).
- A voter who has voted on a peace proposal keeps "You voted: accept." beside the copy (`OwnSettled`, from the viewer).

## How it was verified (against my code: private DB, server on :8173 built from this branch)

- `make check-fast`: passes (3,014 unit tests, svelte-check, tracker check re-run after the tracker change).
- New unit tests `plans/copyTakeovers.test.ts`, `plans/liaiseDelayCopy.test.ts` and a pin in `shared/watchingCopy.test.ts`.
  They bite, each checked by undoing its fix: a copy that seeds a pick from the drawn-as player's own entry (planted
  face); the payer's form drawn from the wrong player's assets; `warViewerView` or Liaise's `viewerSeats` reading the
  drawn-as player instead of the viewer. Liaise's panels are rendered for real with the ballot swapped for a probe
  (`RevealInputProbe.svelte`) that says what it is handed.
- e2e on :8173: `make_war.spec.ts`, `clandestinely_liaise.spec.ts`, `clandestinely_liaise_secret_text.spec.ts`
  (the three that cover the delay reveal and the war), then **the whole suite: 295 passed, 1 failed** (a seventh
  assertion of the old screen, in "cost of battle: paying by breaking…"), fixed, and `make_war.spec.ts` rerun: 27 passed.
  The other specs were not rerun after that one edit. Seven assertions in
  `make_war` and `clandestinely_liaise` asserted the old watcher-only screens (no Submit for a bystander, no cost form for a bystander or a payer who has paid,
  no Accept for the proposer, "alice is choosing one of…") and now assert the copy: the control is drawn,
  `aria-disabled`, and a forced press changes nothing.
- 375px side by side, every shot opened and read, driven with `design/two.cjs`: Make War delay reveal (kai's own vs
  mira's copy, then kai finished vs lena's own), Liaise delay reveal (same pairs), a war's cost of battle (lena's own vs
  mira's copy, with mira's join below; kai, not first, sees lena's copy).
- **Not run:** desktop width; a stand-in (Make Demands perform-steps) holding a Liaise seat in a delay reveal, by eye
  (the markup is the same code, and `viewerSeats` uses `liaiseSeats`); the surrender claim and peace vote by eye
  (e2e covers them); a `MakeWarPanel` render as a copy (it fetches its war on mount, so a server render never draws the war: its viewer logic is pure in `warViewerView` and tested there); `make test-integration` (no Go change).

## Behaviour changes to look at before merging

- A bystander's delay reveal is the first participant's ballot, empty and greyed: it used to be only the "N of M submitted" line.
  The copy reads as the participant's words ("Pick a die face to set the delay"), as the ruling says.
- A finished participant sees the next waitee's empty ballot (grey) with their own locked ballot under it, their pick in the
  locked-chip look, as the ruling says. The "Submitted" button of their own live screen is not drawn.
- A war's "is choosing one of …'s assets" line and the proposer's empty vote area are gone for watchers: they see the
  claimant's form, the voter's Accept/Reject, greyed.
- A non-participant who is watching a war step gets the join chips **below** the copy under "Your move", not in
  the war block. Same words, same cost lines; it is the viewer's own optional move.
- `WhenWillISeeYouAgain` (Liaise's closing reveal) got the same locked ballot, not asked for but it is the same widget.

## Open questions for the owner

- No new question file. The sub-heading's words ("Your move" shares the who-line's word) are the open
  `questions/watcher-copy-own-move-heading.md`; the war's join is a second place using them.

## Noticed, not fixed

- Seed asset names read "kai2's kai2's main character" in the dev seed (the set piece prefixes the owner twice).
  Pre-existing, seed-only.
