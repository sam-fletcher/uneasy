# plan-step-shared-css-a2a043

The item `plan-step-shared-css` (left over from `panel-splits-2-207ab7`): each of the three rules the step
components copied now has one declaration, and the four plan steps that completed a plan share one
Complete button instead of four copies of its busy-and-error wrapper. **A pure refactor: nothing a player
sees changes.** The item file is deleted.

## What changed and why

- **`.demand-form`** (Make Demands' retarget and leverage forms). Was a scoped rule in `RetargetForm` and
  `LeverageForm`. It now sits in `planPanel.css` as a selector on the existing `.plan-form` rule (the same
  three declarations), so it is one definition. The name is plan-specific and `git grep` finds it only in the
  two forms, the overlay's guard test and one e2e spec.
- **`.struck`** (Make Introductions' resolve and fates chips). Was copied into `ResolvePeer` and
  `FatesMirror`. It is one global rule in `planPanel.css`. **The name is generic.** The grep over
  `frontend/src` finds `class:struck` only in those two files; the other `struck` hits are a `BellGlyph`
  prop and prose. A future global `struck` class would collide, so the rule carries a comment saying so.
  I kept the class name rather than renaming it, so the markup is unchanged.
- **`.plan-notes.chp-list`** (Chronicle Histories' invoked artifacts and mar list). Was copied into
  `InvokedArtifacts` and `MarStep`. One rule in `planPanel.css`, next to `.plan-notes`. Only the two
  components use `chp-list`.
- **The Complete wrapper.** `CompleteButton.svelte` (in `plans/shared/`) holds the busy flag, the
  `completePlan` call, `onPlansChanged`, and the error line that `ResolvingCard` draws. It takes a `label`
  (`Complete plan` or `Wrap the scene`) and a `disabled` for Chronicle Histories' mar, which waits until every
  player has chosen. `propaganda/AfterChoices`, `histories/MakeStep`, `histories/MarStep` and
  `demand/CompleteDemand` now render it. The forfeit press in `propaganda/AfterChoices` keeps its own busy
  flag, as before.
- **Guards.** `sharedRecipes.test.ts` now holds the three CSS rules to one declaration each, using the
  existing `SHARED_ONLY` check, and checks that the four steps press through `<CompleteButton>` and no longer
  call `completePlan` or `resBusy`. The `.chp-list` check is its own test, because `has()` cannot match a
  class that follows `.plan-notes`. `planPanelsC.test.ts` read `.demand-form` from the overlay's own
  `<style>`; it now reads the shared sheet too, so the "no box, no fill" rule still bites.

## How it was verified

- **Before/after identity (the one that counts).** Two builds, one private database
  (`uneasy_claude_plan_step_shared_css_a2a043`). The "before" binary is this branch's start commit
  (`3f7f1b8b`); the "after" binary is the branch with these changes. One script parked 15 states over the
  before server, and both servers then read the same games. Each state was snapped as each player it
  concerns (alice, bob and carol, 45 pages) at 375px: the `shell-column[data-pane='play']` element's
  `outerHTML` with comments and `svelte-*` hashes stripped, plus an element screenshot.
  - **Result: 45/45 HTML identical, 45/45 PNG byte-identical.** The before build was snapped twice and was
    byte-identical both times, so the comparison has no noise.
  - States covered (the touched steps): Make Demands' roll, draft, the retarget form (before and after
    settling) and the target's pre-roll with the demand overlay (Spread Rumors target); Make Introductions'
    mar fates, with and without one fate handed out (`.struck`); Chronicle Histories' make pick and picks
    done (`Wrap the scene`), and mar pick, some chosen, all chosen (`disabled` Wrap, then enabled);
    Spread Propaganda's make artifact step and its mar picks and owed step.
  - The `.demand-form`, `.struck` and `.chp-list` rules were confirmed present in the snapped HTML, so the
    identity covers them.
- **Failed Complete, on both builds.** A Playwright probe refused the `/complete` call with a 409 and
  checked the refusal text in the Play pane and that the button came back. Result on both builds, for
  Chronicle Histories' make (`Wrap the scene`) and mar (`Wrap the scene`): error line shown, button back.
  - **Not covered by this probe:** Spread Propaganda's and Make Demands' Complete buttons. I could not park
    a state where either one shows. Make Demands marks its plan auto-complete after the last choice
    (`AutoCompleteAfterChoice` returns true), and Spread Propaganda's make path auto-completes after the
    artifact. Those two presses are covered only by the shared component and the source guard, not by a
    click.
- **Unit and source checks.** `make check-fast` passes (exit 0; Vitest 139 files, 2897 tests; the tracker
  check and both hook suites). The guards were also mutation-checked: I put a second `.demand-form`, a
  second `.struck`, a direct `completePlan` call in `MakeStep`, and a `background` on `.demand-form` into the
  sheet, one at a time. Each made its guard fail, and I restored every file.
- **e2e.** See the PR body for the specs run and their results; they ran against my own server on
  port 8195 (this branch's build), with `E2E_BASE_URL` set to it.
- **Not run:** `make test-integration` (no Go code changed).

## Behaviour changes to look at before merging

- **The busy flag moved into the button.** Before, each panel's `resBusy` lived in the panel's own
  component, which stayed mounted. Now it lives in `CompleteButton`. If the Complete button unmounts while
  its call is in flight (the step's `{#if}` flips), the button comes back idle when it remounts, where the
  panel's flag used to keep it showing `…`. The error line still reaches the panel, since it is a bound prop.
  No parked state does this, and it needs a state change during a single request. Worth a look.
- The `.struck` and `.chp-list` rules are now global. Their names are generic (see above).

## Open questions for the owner

- Is Make Demands' `CompleteDemand` ever shown? Its button needs `canComplete` with the preparer still to
  press, but the server marks a make demand complete after its last draft pick (`AutoCompleteAfterChoice`
  returns true), and I could not park a state where the button shows. If it is never shown, it may be dead
  code, which is a question for a separate item. Spread Propaganda's Complete looks the same to me.

## Noticed, not fixed

- `rumors/AfterChoices.svelte` and `seek/AfterChoices.svelte` carry the same `completePlan` busy-and-error
  wrapper. They were not in this item's list, so they still have their own copies. Converting them is a
  small follow-up that would also need the Spread Rumors and Seek Answers specs.
- `CompleteDemand` and the Spread Propaganda Complete (see Open questions) were not reachable in the parked
  states, so a click-level test of their error line does not exist yet.
