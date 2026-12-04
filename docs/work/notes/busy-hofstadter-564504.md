# Shake-Up: the sealed-round reaction and pay screens

Branch `claude/busy-hofstadter-564504`. Item: `next/shakeup-react-screen.md` (deleted).

**This PR carries both halves** of the feature: the server commits from `shakeup-sealed-rounds`
(draft #278, branch `claude/sealed-rounds-server-a8adf5`) and the screens. It is the only one to
merge; #278 is closed unmerged. See `notes/sealed-rounds-server-a8adf5.md` for the server half.

## What changed and why

The spend's reaction and pay steps are redrawn for sealed rounds, to the owner's boards `R21-150` to
`R21-155` (private decisions file, "Reacting to a Shake-Up spend").

- **Pure model first** (`lib/shakeUpReact.ts`, 47 tests, among them a table of `splitMove` cases shared row for row
  with `game/shake_up_test.go`, so a drift on either side fails a test): `splitMove` (mirrors Go's
  `SplitShakeUpMove`), the move's wording, the pips' kinds, the line's stops and arrows
  (`roundLine`, `pastLine`, `payLine`) and the screen-reader sentence. Components only draw it.
- **New shared pieces:** `CostLine.svelte` (the line, all HTML positioned by `calc()`, no SVG),
  `TokenPips.svelte` (a row per player, order never mixing), `PieceNumber.svelte` (extracted from
  `DifficultyPiece.svelte`, so the cost line's ringed and large figures are the difficulty piece's
  own, not copies) and `doneButton.css` (the Prologue's green "Ready ✓", extracted so the Shake-Up
  reuses it). `phases/shakeup/ReactControls.svelte` is the −/+ row, the one main button and the
  green undo.
- **`ShakeUpView.svelte`:** the open spend is `section.step.spend-panel` with `data-screen="react"`
  or `"pay"`. Sections: THE CHOICE, TOKENS FOR <act>, CHANGE THE COST (past rounds appear under
  grey `Round N` labels only once a second round opens); the spender's pay screen is THE EXTRA
  COST. The step order everywhere in the Shake-Up is now About (shut), the act track, What can
  happen? (shut), then the step.
- **Who sees what:** a reactor who hasn't picked has a live screen; one who has picked keeps their
  own screen with −/+ shut and the green button (tap to withdraw). The spender, and a player holding
  no tokens, get a grey copy (`copyContext`/`copyGuard`) of the first waiting reactor's screen; a
  copy never draws another player's open pick (the server never sends it). After the window closes
  the spender has the pay screen and everyone else a copy of it.
- **Two-at-once:** `busy` is set before the await; a double tap sends one pick; after any error
  (including the server's 409 for a second pick or a stale round) the screen reloads and shows the
  server's state.
- **Step labels:** `waitingOn.ts` now says "react to the choice" / "pay or abandon the choice".
- **A bug found on the way:** the Prologue's green done-button went gold while the pointer rested
  on it (the primary button's hover rule outweighs it). Fixed in `doneButton.css`, which both
  screens import.

## How it was verified

All against this branch's own code, on a private database (`uneasy_claude_busy_hofstadter_564504`).

- `make check-fast` and `make test-integration` (private DB): green on the final head; the PR body says what ran
  and when.
- Unit: 3441 tests, among them `latestOnly.test.ts` (two deferred loads answering out of order; proved to bite). `shakeUpReact.test.ts`, `costLine.test.ts` (the line's drawn state by data
  attributes, not pixels) and `shakeUpCopy.test.ts` (rewritten: reaction window, second round, pay
  screen; own screen versus copies; a leaked pick never drawn on a copy).
- e2e (own server, `:8186`): `shake_up.spec.ts` plays a **two-round spend as three players** (a pick
  sealed, withdrawn and re-sent; a double tap sends one pick; round 2 opens centred on the new extra;
  pay screen and its copies) and the forced-abandon spend; `shake_up_copy.spec.ts` covers copies sending
  nothing, the picked reactor keeping their screen, the late pick/withdraw 409 and the removed
  `adjust` route's 404. Also `public_record`, `rankings_sheet`, `retinue_pieces`: 39 pass.
- Tests proved to bite: the double-tap test fails (two picks) with `busy` removed; the green-button
  colour test failed before the `:hover` fix.
- Screenshots at 375px, before (`main`) and after, in the PR. The longest main-button label ("Lower
  by 5 & counteract up to 5 raises") is 299px in a 343px body, one line at 44px.

Not run: a real two-device session over the network; the deployed Railway build; any
`copyGuard` behaviour in a browser other than Chromium.

## Behaviour changes to look at before merging

- **Deploy effect.** A spend open mid-reaction when this deploys lands in round 1 with no picks;
  the old adjustments stay in the cost, the old passes are dropped, and every holder is asked
  again. A tab still on old code gets a 404 from the removed `adjust`/`pass` routes until it is
  reloaded.
- **The round's log line** says "bob offered 3; what took effect was shared evenly, so 2 of bob's were never
  spent" (or "none took effect"), only when tokens were in fact kept.
- **A forced abandon's notice** is one clause: you can't pay it, so the spend must be abandoned (the old "tokens
  already spent are gone either way" went, as it did on the pay screen).
- **The last pick answers with its own `spent`/`kept`** (it was null), and a player with no ranking row in the act
  breaks a tie in who pays last, not first.
- **Below ~360px** the main button may wrap to two lines (the longest label is as wide as a 320px phone's body).
  The stepper row fits at 320px.
- A spend whose extra cost is 0 after the window keeps the "Commit" button (nothing to pay or
  abandon), as before.
- **The choice screen draws pips too** (owner, 2026-12-03: the 1-token cost must be plain when choosing).
  In step 2 with no open spend the "Token pools" roster is replaced by the same TOKENS FOR <act> rows
  (chooser first, clock on whoever's turn it is); once the chooser picks an option their own row shows
  one going pip, and the button reads "Announce: spend 1 token" (the owner may reword it). A watcher's
  copy draws no draft selection. Step 1 (the roll) keeps the roster of counts.
- **Stepper words, as ruled:** "Counteract any raises"/"Raise" at extra 0, "Lower"/"Counteract any
  lowers" at CAN'T AFFORD, "Lower"/"Raise" between, in every round; the stepper stops only at the
  player's own token limit. Pinned in `ReactControls.test.ts`.
- **Pips show every token a player rolled for the act.** The snapshot's token rows gained
  `act_tokens` (the token gain of their resolved step-1 roll in this category, never below the pool;
  `ListShakeUpActTokensByGame`, no migration). Spent tokens, from earlier spends too, stay as faint
  pips, and a player who has run out still shows them. A dev seed grants tokens with no roll, so
  its rows fall back to the pool.
- **On a copy, the copied reactor's own row is dotted**, like every other reactor's, and the
  spender's line pips are grey (the colour had been inline, so the grey rule lost to it).
- A finished round's chain is held between 0 and CAN'T AFFORD, so it can't draw a stop the cost
  can't reach; its figures are smaller than the live line's.
- When a round opens at CAN'T AFFORD the right-hand word says "Counteract any lowers".
- "About the Shake-Up" has a second paragraph and the announce form a new sentence, both **draft
  wording for the owner to approve at merge** (`questions/about-shake-up-reaction-wording.md`).
  "What can happen?" is untouched, `BUFFET_ALWAYS` included (book wording, still true per token).
- A finished round's arrows are drawn from the round's recorded `spent` and its start/end; where
  several players' moves overlapped, the chain (raises above, lowers below, counteracts dashed) is
  an approximation of who moved what, not a record.

## Open questions for the owner

- `questions/about-shake-up-reaction-wording.md`: the About paragraph and the announce sentence. Also noted there
  and in the PR: the About text says "round" though the ruling keeps the word off the screen until a second round
  opens (a static explainer may be exempt); "1 token" is stated three times on the choice screen (the going pip, the
  button, the form sentence); and the last pick in can't be undone, because it resolves the round at once.

## Noticed, not fixed

- `next/shake-up-drop-legacy-snapshot-arrays.md`: the empty `adjustments`/`passes` arrays, a release later.
