# Watcher copies: End the event below the copy, and a notice's words go grey

Tracker item `festivity-end-event-and-notice-grey` (ruled 2026-12-02), deleted in this PR.

## What changed and why

- **Host Festivity's "End the event" is the host's own optional move.**
  `plans/HostFestivityPanel.svelte` draws it only when the viewer may end the
  event (the host, or the Make Demands winner who drives the host's steps) and
  the server would accept it. Live, it sits in the step's body where it was,
  without the disabled state or its tooltip. Inside a watcher's copy it sits
  below the copy under the "Your move" sub-heading, in `data-watching='off'`,
  next to the host's own makes. Guests never see it.
- **Its gate is `festivityEndable` plus two pauses.** The spec asks for
  `endable` alone. The server also refuses an end while a duel challenge or a
  nested duel pauses the table (`hfBlockWhilePaused`), so the panel also waits
  for `pending_challenge` and `pending_duel_plan_id` to clear. Without that the
  button would be drawn and then refused with a 409.
- **Markup as Decree's "End the debate"** (`CallRoll.svelte`): a `plan-form` with a primary
  `action-btn` and its `EndsNote`. Placement differs: Decree's button sits in the step's body with no
  sub-heading. End is an own optional move, drawn only once endable (the 2026-12-02 edge ruling), so it
  sits below a copy under "Your move".
- **A notice's words go grey inside a copy.** `app.css`, in the watcher-copy
  section: `[data-watching='true'] .notice-text { color: var(--color-text) }`,
  with `[data-watching='off'] .notice-text { color: inherit }` after it, so a
  viewer's own notice inside a copy keeps its tone. The mark is drawn in the tone
  (`currentColor`), so it keeps its colour. This applies to every notice inside a
  copy, whatever its tone; the Explosive Finale notice is the one live case.
  `PlanPanel.svelte` needed no change: the finale notice is already a
  `<Notice tone="warning">`.
- `docs/STYLE_GUIDE.md`: the watcher-copy recipe names the notice rule and the
  ending move.
- Tests: `plans/hostFestivityEnd.test.ts` (new) and `shared/noticeCopy.test.ts`
  (new). `plans/standInLines.test.ts`: its Host Festivity helper had an unsettled
  event, which the End button's old rule drew disabled; every guest now has
  chosen, so End is drawn as the test expects.
- `frontend/tests/e2e/host_festivity.spec.ts`: four `toBeDisabled()` assertions
  on End become "not drawn" (`toHaveCount(0)`) in the states where the event
  cannot end. The `toBeEnabled()` check on the endable state is unchanged.

## How it was verified

Against this worktree's code:

- **Prove it bites.** Before the change, seven of the new tests failed: five
  on End (not drawn while the event is not endable, with an open roll, a mar IOU,
  an unchosen Mar, a duel challenge or a nested duel; End below a copy; End in
  normal colours) and two on the notice's words, which were not grey in a copy.
  Guard tests (a guest never sees End, the mark sits outside the words, a live
  notice keeps its tone) pass before and after by design.
- `make check-fast`: exit 0 (157 frontend test files, 3111 tests, plus vet, lint,
  deadcode and the tracker check).
- `make test-integration` on a private database
  (`uneasy_claude_festivity_end_and_notice_grey_426a92`), not `uneasy_test`:
  every package passed except `handler`, which hit Go's default 10-minute timeout
  in `TestClosingReady_AdvanceTimeRevalidation_ClearsStaleReady`. That test
  passes alone. The `handler` package re-run with a 25-minute timeout passed
  (exit 0, 521s). The package is slow here and shares the machine with another
  session's integration run, which is the likely cause of the first timeout.
- e2e, on a worktree server (`:8171`) with its own private database
  (`…_shots`): `host_festivity.spec.ts` and `ending_vote.spec.ts`, 13 passed.
- Screenshots at 375px, from the worktree server, as each viewpoint that
  changed. They are attached to the PR, not committed.

Not run: the full e2e suite (only the two specs named above), and no check
against `main`'s live containers.

## Behaviour changes to look at before merging

- End is **not drawn** when the event cannot end, where it was disabled before.
  The explanatory line ("You can end the event once every guest has settled") is
  gone with it.
- End is hidden while a duel challenge or a nested duel pauses the table.
- A notice's words are grey in **any** watcher's copy, not only the finale one. The notices drawn inside a
  step's copy are: the Explosive Finale notice (`PlanPanel.svelte`), `DelayThresholdNote` (Make War and Liaise
  reveals), the break warnings in `festivity/SocializingTurn.svelte` and `festivity/HostPendingMar.svelte`,
  the duel, histories, seek, propaganda, rumors and liaise break notices, `DiceRollPanel` and
  `MainCharacterChoicePanel`. Checked in a 375px shot: the finale notice, and `DelayThresholdNote` in carol's
  copy of a Liaise reveal at row 8 (words grey, mark orange). The rest are covered by the same rule, not each
  checked.
- The "below the copy" placement is in the code and tested with a synthetic
  state. In play, a copy shows only while the game waits on someone other than
  the host, and End is drawn only once the host is the one waited on, so the
  two rarely coincide. I did not observe it in a played game.

## Open questions for the owner

- Once the event is endable the game waits on the host, so End is the step itself. Should a guest's copy of
  the host's screen show End greyed, and where does End sit on the host's own live screen (body or under
  "Your move")? See `docs/work/questions/festivity-end-live-placement.md`.
- The sub-heading words stay "Your move" (`docs/work/questions/watcher-copy-own-move-heading.md`).

## Noticed, not fixed

- `TestClosingReady_AdvanceTimeRevalidation_ClearsStaleReady` can exceed the
  default `go test` timeout when the `handler` package runs in full on a busy
  machine. It passes alone. Worth a look if it recurs on CI.
