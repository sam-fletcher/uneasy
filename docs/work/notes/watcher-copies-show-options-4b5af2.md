# Two watcher-copy fixes that survive the Round 16 ruling

Branch `claude/watcher-copies-show-options-4b5af2`. Item: `next/watcher-copies-show-options.md` (deleted;
PR #200 deletes it too, which merges cleanly). Display-only: no server, API or stored-state change.

## What changed and why

The item came from the owner's 2026-11-30 ruling (private DECISIONS, "Screen anatomy" → "Several players
acting"): a watcher's copy is drawn only where it shows something the watcher can't see elsewhere. The first
version of this PR built that: watcher-only lines for Propose Decree and Exchange Courtiers. On 2026-12-01 the
owner saw it and ruled again (same section, **Round 16**): *a copy is the first player in "Waiting on"'s own
screen, 1:1, grey, with greyed-out buttons; anything else is a watcher-only screen and goes.* The Round 16
block names this PR: it keeps two changes and reverts the rest. A later item, `watcher-copies-1to1`, rebuilds
the copies properly.

**Kept** (each stands on other rulings, not on the "drawn only where it adds something" rule):

- **`MainCharacterChoicePanel.svelte`**: its own `<h3>Main character lost</h3>` is dropped. The step heading
  ("Choose a new main character", with the who-line) is the screen's one heading, and the lede below already
  says why (`StepHeading` is the one heading per Play screen).
- **Aid or interfere's player list** (`DiceRollPanel.svelte`): each line keeps the side or "actor" and
  "no dice" and drops "· ready / · not ready". The who-line already says who has yet to act, and a done
  player's state is theirs to read in their own controls.

**Reverted to `main`** (the files now match `origin/main` byte for byte; `git diff origin/main --` on them is
empty):

- Propose Decree: `decree/PendingDeciders.svelte`, `ProposeDecreePanel.svelte` and its test, which included the
  `plan` prop and the "How joining the council works" disclosure.
- Exchange Courtiers: `courtiers/FairTrade.svelte`, `MessyBreak.svelte`, `Riposte.svelte`, with
  `ExchangeCourtiersPanel.test.ts` and the e2e specs `exchange_courtiers.spec.ts` and `propose_decree.spec.ts`
  that I had updated to the watcher-only views.

Why reverted: Round 16 says a watcher-only line (my Fair Trade, Messy Break and Riposte lines, the shut
"How joining works" row) is exactly the drift the owner suspected, `R16Built197Kai` and `R16Ft197`. Main's
Decree still stacks every joiner's screen and Fair Trade's copy still drops the actor's sentence; both are the
rebuild's to fix as true copies, not this PR's.

## Questions answered by the board (files deleted)

- `courtiers-watcher-lines-confirm`: the three Courtiers pickers' fate. Answered: a copy is the actor's own
  screen, so the pickers stay in the copy and the watcher lines go.
- `watcher-copies-other-subflow-pickers`: whether other post-roll pickers follow. Answered by the same rule:
  every phase gets the 1:1 copy; there is no per-picker exception.
- `done-state-of-locked-and-hidden-picks`: the difficulty vote's and delay reveal's done states. Answered by
  "A finished player": where everyone fills in the same ballot, the settled part is their own locked ballot,
  the same case as the others.

## Still open (kept)

- `questions/aid-or-interfere-ready-is-still-live.md`: is Ready a changeable pick that stays live, and should
  the footer's "N of M ready" stay? Round 16's "done but still changeable keeps their own live screen" applies
  if the answer is yes; the guard against the last Ready resolving the roll is the unsolved part.
- `questions/decree-join-one-asset-or-more.md`: the book says "at least one" and the server takes exactly
  one. (The disclosure that was worded around this is reverted; the live join prompt still says "one".)
- `next/decree-council-line-names-the-leveraged-asset.md`: the council list can't say which asset each
  joiner leveraged without a server change.

## How it was verified

Against this worktree's code (private server and database, dropped afterwards):

- `make check-fast` after the rebase onto `origin/main` and the reverts.
- Vitest: `DiceRollPanel` (new roster test) and `EndsNote` (main-character-lost draws no heading). **Bite
  check:** with the two `.svelte` changes reversed, those two tests fail; restored, they pass.
- e2e (own server): `play_steps.spec.ts` and `retinue_pieces.spec.ts` (drive the kept panels), plus
  `exchange_courtiers.spec.ts` and `propose_decree.spec.ts` for the reverted panels (they match `main`).
  CI runs no e2e.
- 375px before/after screenshots for the two kept changes only: the main-character choice and the aid or
  interfere roster, from the actor's and a watcher's seat.

Not run against this code: a desktop width, a Make Demands stand-in's view of either kept change.

## Behaviour changes to look at before merging

- A watcher of the main-character choice, and the actor, see one heading instead of two.
- The aid-or-interfere roster no longer says "ready" or "not ready" next to each player; the footer's
  "N of M ready" stays.
- Nothing in an API or WebSocket payload changed, so a tab open across the deploy keeps working.

## Open questions for the owner

The two questions above. No new ones from the reshape.

## Noticed, not fixed

- The aid-or-interfere footer still says "N of M ready", which repeats the who-line. The item named only the
  list, and the existing `DiceRollPanel` footer tests pin it; it belongs with the question above.
- `design/two.cjs` can't click a button by role: "Open the debate" matched the paragraph that says "then open
  the debate". A `btn:` step in the shared tool would help.
