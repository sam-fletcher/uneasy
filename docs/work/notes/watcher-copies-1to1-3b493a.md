# watcher-copies-1to1 — hand-over note

Branch `claude/watcher-copies-1to1-3b493a`. Built from `docs/work/next/watcher-copies-1to1.md`
(deleted; what is left is three new files, below).

## What changed and why

**A copy is the first waitee's own screen, by drawing the panel as them.** Round 16 says a copy beside the
first waitee's own screen may differ only in the grey look, buttons greyed out that do nothing, and what
the viewer may not see. Making each plan's panels meet that one by one is the drift that made the item;
instead:

- `heading.copyOf` (`lib/stepHeading.ts`) is the first player in `acting_player_ids`, set exactly when
  `heading.watching` is, so the copy and the who-line flip together (the first waitee finishing; the
  viewer joining the waitees).
- `PlanPanel` builds the plan context with `copyContext(ctx, copyOf)` (`lib/plans/copyContext.ts`):
  `currentPlayerID` is the first waitee's, `copy` is true, and **`viewerID` keeps the real viewer**
  (`viewerOf(ctx)`). Every "am I the actor" a panel works out is then the actor's, in the actor's
  words, "you" included. A panel has no branch of its own for a watcher.
- `use:copyGuard` (`lib/copyGuard.ts`) on the switch's container swallows every press, keystroke and
  change on a control inside a copy, and marks them `aria-disabled`. What only reads stays live
  (`aria-expanded`, `data-reads`, the buffet's tabs) and so does anything inside a
  `data-watching='off'` wrapper. `.action-btn` inside a copy takes its disabled look.
- `ResolvingCard` keys its body on `watching`, so a viewer who becomes a waitee mid-step gets the step
  fresh. (Found by the e2e: bob's amend box kept the law as it stood at carol's turn.)
- Guard and switch are also on the preparation page and scene setup, and on the lost-main-character
  panel (now a copy of the first chooser's screen).

**Decree and Exchange Courtiers.** One joiner's screen (not one per decider), no "End the debate" before
its step; the actor's sentence *and* picker in Fair Trade, the messy break and the riposte. Deleted the
watcher-only screens: `PendingDeciders`, the "is finalizing"/"is amending" lines, Fair Trade's
`answersNote`/mirrors, the Make Demands board ("Taken by"), Make Introductions' `FatesMirror`, Liaise's
"is nominating on your behalf" lines, Chronicle's "scene stays open until X wraps it".

**Leftovers.** The Refresh row shows the focus player's sentence and picker (its count reads 0 until
they pick, as theirs does). Make Demands' counter-demand copy is the full screen. `ListPlayersMissingMainCharacter`
**already had `ORDER BY p.joined_at`** (the brief said it had none); I added `p.id` as a tiebreak for players
who joined in one transaction, regenerated sqlc, and the test fails if the tiebreak is reversed.

**Other.** The roll's "call a difficulty vote?" draws the roller's two buttons greyed out for everyone
(it was blank). Host Festivity: the body draws the moves of the player the screen is drawn AS; a viewer
inside a copy gets their own live moves below it under a "Your move" sub-heading (new question below).

**Hidden information.** Tests: `plans/copyHidden.test.ts`.
- Seek's reveal-secret list and Liaise's look-at-secret list filtered by the *viewer's* known-secret counts
  while drawn as the actor, so a copy would list a different set than the actor's own screen. Copies list
  by existence (public).
- Spread Rumors' `StateRumor` fetched the actor's secret draft; not in a copy.
- **The duel's own dice** (`duel/BoutsPhase`): "mine" was decided from the drawn-as id, so a watching
  duellist lost sight of their own dice. Found by `propose_duel.spec.ts` ("each viewer sees only their own
  dice"). It reads `viewerID` now; stakes still come from the viewer's own fetch.
- Liaise's Secrets We Keep: the box is drawn empty in a copy and a kept secret's text is never rendered
  (test puts a sentinel in the payload). Votes and die faces: the dice panel is not drawn from the copy
  context (test pins it).

## How it was verified (against my code: private DB, server on :8192 built from this branch)

- `make check-fast`: passes (Go lint and unit, svelte-check, 2,942 unit tests, tracker check).
- Integration: `TestListPlayersMissingMainCharacter_SeatOrder` and the main-character gate tests pass;
  reversing the tiebreak makes the new one fail. The whole `make test-integration` suite was **not** run
  (no other Go change).
- New unit tests bite (the duel's dice, Things We Share's list, the Seek list, and both ordering tests fail with their fix removed): removing the Seek fix fails `copyHidden`; the copy tests render the panel drawn
  as the actor and compare it, markup for markup, with the actor's own render.
- e2e against :8192: the **whole suite**, 286 tests, passes after updates (CI runs no e2e). Specs I changed
  asserted watcher-only screens and now assert the copy: `plan_rows`, `propose_decree`, `exchange_courtiers`,
  `make_demands`, `make_introductions`, `clandestinely_liaise` (+ `_secret_text`), `host_festivity`,
  `seek_answers`, `spread_rumors`, `spread_propaganda`, `propose_duel`, `chronicle_histories`, `reaim`.
  A copy's controls are pressed with `force` and the assertion is that nothing changed.
- 375px side by side, opened and read: Decree before the debate (alice's own vs bob's and carol's copies),
  with the debate open (bob's own vs alice's copy: one picker, no "End the debate", buttons greyed, a press
  on a card does nothing, flips live to carol's when bob declines), a finished joiner's seat (bob declined:
  carol's copy, "Declined: bob" shown in the roster), and Exchange Courtiers' offer (bob's own vs alice's copy).
- **Not run:** a screenshot of every plan's copy (the other plans are checked by unit and e2e markup, not by
  eye); desktop width; the Refresh row at 375px by eye (its spec runs); the Make War and Liaise delay reveals.

## Behaviour changes to look at before merging

- Every watcher sees the first waitee's own words, "you" included ("You may name one of their peers…" on a
  bystander's screen). That is the ruling, but it reads strangely the first time.
- A text step's copy shows the box **seeded** as the actor's own screen is (Decree's debate and amend boxes
  start with the public law text and the preparation note), not empty as the brief said. Why: the 1:1 test
  compares with the actor's own screen, where the box opens seeded; a copy has no draft of the actor's own
  typing (resolution has none), and the seed is public text. Nothing private is in one.
- A finished player sees the first remaining waitee's copy, with their own settled part drawn from
  the viewer beside it (`plans/shared/OwnSettled.svelte`): the duel's blind stake, Liaise's committed
  secret and pick, Chronicle's mar pick, Decree's decline: everywhere `main` already had a line.
- A Make Demands winner nobody is waiting on (control leverage on a duel, a dud) no longer gets
  "This option drew a dud." on their own screen; the banner above still says it.
- Host Festivity: a host who is a viewer inside a copy gets their own live moves (earned makes, a pending mar,
  their hold over the host) **below the whole copy** under a "Your move" sub-heading, drawn only while the
  server would accept them (not while a guest's roll is open). End the event is drawn where `main` draws it,
  unchanged (`questions/watcher-copy-host-end-event.md` stays open).

## Table: plan · step · matches? · done or left

| Plan | Step | Matches? | |
|---|---|---|---|
| Propose Decree | state the decree · join/decline · amend · addendum · enact | yes | done |
| Exchange Courtiers | fair trade · pick · messy break · riposte | yes | done |
| Make Demands | roll vote · draft · counter-demand · overlay | yes | done |
| Make Introductions | naming · arrivals · mar fates · marginalia | yes | done |
| Chronicle Histories | pre-roll · make · mar | yes | done |
| Seek Answers | pre-roll · picks · question · sub-flows | yes | done |
| Spread Rumors / Propaganda | pre-roll · picks · consent · after-choices | yes | done |
| Clandestinely Liaise | secrets · things we share · parting | yes | done |
| Host Festivity | guest steps · host's own moves · challenge | yes | done; End the event is the owner's |
| Propose Duel | setup (staking) · bouts · take | yes | done |
| Roll | decide vote · voting · aid or interfere | yes | done |
| Lost main character | choice | yes | done |
| Re-aim | choose a new target | yes | done |
| Make War | the in-plan panel · peace | yes | done |
| Delay-reveal takeover (the page's, outside a plan) | face input | **no** | left |
| War takeovers (cost of battle · claims) | | **no** | left |
| Ending vote, Prologue closing, Shake-Up | | everyone is a waitee, no copy | not audited further |

## Open questions for the owner

- `questions/watcher-copy-own-move-heading.md`: the sub-heading's words ("Your move" shares the who-line's word).
- The three standing ones are untouched: host End-the-event, warning-notice colour, saved live drafts.

## Noticed, not fixed

- `next/watcher-copies-ballots-and-reveals.md`: the page's delay-reveal takeover and the war takeovers, which the page draws
  outside a plan's context.
- `next/watcher-copy-dead-branches.md`: the `readOnly`/mirror plumbing is dead inside a `PlanPanel` now.
- Option cards and chips in a copy are inert and `aria-disabled` but keep their normal look; only the text is
  grey. If the owner wants them to look disabled, that is a CSS rule on `[data-watching='true'] [data-copy-inert]`.
