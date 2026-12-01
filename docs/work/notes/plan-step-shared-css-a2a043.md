# plan-step-shared-css-a2a043

The item `plan-step-shared-css` (left over from `panel-splits-2-207ab7`): each of the three rules the step
components copied now has one declaration, and the six plan steps that complete a plan share one Complete
button instead of six copies of its busy-and-error wrapper. **A pure refactor: nothing a player sees changes.**
The item file is deleted.

## What changed and why

- **`.demand-form`** (Make Demands' retarget and leverage forms) joins `.plan-form` in `planPanel.css` as a
  selector on the existing rule: the same three declarations, one definition.
- **`.fate-used`** (Make Introductions' resolve and fates chips; it was `.struck`, copied into `ResolvePeer` and
  `FatesMirror`). One rule in `planPanel.css`. It was renamed from `.struck` on review: a generic global name
  would give any future `class="struck"` a line-through. A repo-wide grep finds `fate-used` only in the two
  chip components, the CSS and the guard tests.
- **`.plan-notes.chp-list`** (Chronicle Histories' invoked artifacts and mar list). One rule in `planPanel.css`
  next to `.plan-notes`. Only the two components use `chp-list`.
- **`CompleteButton.svelte`** (`plans/shared/`) holds the busy flag, the `completePlan` call, `onPlansChanged`
  and the error line `ResolvingCard` draws. It takes `label` (`Complete plan` or `Wrap the scene`) and
  `disabled` (Chronicle Histories' mar waits until every player has chosen). Six steps render it:
  `propaganda/AfterChoices`, `histories/MakeStep`, `histories/MarStep`, `demand/CompleteDemand`,
  `seek/AfterChoices` and `rumors/AfterChoices`. Propaganda's forfeit press and the rumors' and seek's other
  presses keep their own busy flags, as before.
- **Guards.** `sharedRecipes.test.ts` holds each rule to one declaration (`demand-form`, `fate-used`, and a
  `.chp-list` test of its own, since `has()` cannot match a class that follows `.plan-notes`) and checks that
  the six steps press through `<CompleteButton>` and no longer call `completePlan` or `resBusy`.
  `planPanelsC.test.ts` reads `.demand-form` from the shared sheet, and the Make Introductions and planPanelsB
  tests match `fate-used` where they matched `struck`.

## How it was verified

- **Before/after identity.** Two builds, one private database. The "before" binary is the branch's start commit
  (`3f7f1b8b`); the "after" binary is the branch with these changes. One script parked 17 states on the before
  server, and both servers then read the same games. Each state was snapped as each player it concerns (51
  pages) at 375px: the `shell-column[data-pane='play']` element's `outerHTML` with comments and `svelte-*`
  hashes stripped, plus an element screenshot.
  - **Result: 51/51 PNG byte-identical.** HTML is identical after two normalisations, both expected:
    the rename (`fate-used` for `struck` in the two Make Introductions states, which are the only states with
    a used chip), and the scoping hash. The scoping hash leaves a leading space in `class` once stripped,
    because the rules are no longer scoped to their components.
  - The before build was snapped twice in an earlier run and was byte-identical both times, so the comparison
    has no noise.
  - States: Make Demands (roll, draft, the retarget form before and after settling, the target's pre-roll with
    the demand overlay, Spread Rumors target); Make Introductions (mar fates, and one fate handed out);
    Chronicle Histories (make picks and `Wrap the scene`; mar pick, some chosen, all chosen); Spread Propaganda
    (make artifact step, mar picks, mar owed); Seek Answers (make choice committed, the picks owed);
    Spread Rumors (make choices committed, the sub-steps owed).
- **Refused Complete.** A probe refused the `/complete` call with a 409 and checked the Play pane. On both
  builds, Chronicle Histories' make and mar `Wrap the scene`: the error line showed and the button came back.
  No parked state shows a Complete button for seek, rumors, propaganda or Make Demands, so the probe does not
  reach their presses (see *Is `CompleteDemand` ever shown?*).
- **e2e (against this branch's server, `E2E_BASE_URL` set to it): 76 passed, 0 failed** across
  `spread_rumors.spec.ts` (6), `spread_rumors_open_blank.spec.ts` (1), `spread_rumors_secret_draft.spec.ts` (1),
  `seek_answers.spec.ts` (10), `make_demands.spec.ts` (20), `make_introductions.spec.ts` (8),
  `chronicle_histories.spec.ts` (19), `spread_propaganda.spec.ts` (9), `reaim.spec.ts` (2).
- **Unit and source checks.** `make check-fast` (see the PR body for the result).
- **Not run:** `make test-integration` (no Go code changed).

## Is `CompleteDemand` ever shown?

Answered from the code, not left as a question. It is shown when `scene.canComplete` holds and the viewer is
the preparer (`MakeDemandsPanel`). `canComplete` is the draft's four picks (a make) or the counter-demand
placed or deferred (a mar), read from `resolution_data`. The server resolves the demand in the same request that
makes those true: `mdFinishPick` (after the fourth pick) and the counter-demand handler both call
`autoCompleteIfDone`, and `make_demands` answers `AutoCompleteAfterChoice` with true. So in the designed flow
the plan is no longer resolving when the button would show. The button is reachable only in two states the
designed flow does not hold:

1. **In the window inside the request that stores the last pick:** `saveResolutionData` writes the four picks
   before `mdFinishPick` resolves the plan, so the panel can show the button until the resolved broadcast
   lands. A press there gets a 409 ("not in resolving status") and the error line shows it.
2. **After a failed auto-complete:** if `mdFinishPick` or the counter's `autoCompleteIfDone` returns an error,
   the picks or counter stay saved, the plan stays resolving, and the button is still drawn. Pressing it then
   completes the plan, since `CanComplete` passes. In this case the button is the recovery path.

I did not inject a fault to observe (2), so it is from reading the handlers. Neither state is designed play, so
the button is not dead code, and nothing here needs an owner decision.

The seek and rumors presses have the same shape. Seek's Complete is drawn at `subflowsDone`, and the e2e spec
asserts that alice is never handed the button (`seek_answers.spec.ts`, the "resolves itself live" checks).
Rumors draws its button at `subflowsDone` too, and its own comment says the submit that leaves nothing owed is
the one that ends the plan. In both, the server resolves the plan in the same request, so these presses are
reachable only in the same two windows.

## Behaviour changes to look at before merging

- **The busy flag moved into the button.** Before, each panel's `resBusy` lived in the panel's own component,
  which stayed mounted. Now it lives in `CompleteButton`. If the button unmounts while its call is in flight
  (the step's `{#if}` flips), it comes back idle when it remounts, where the panel's flag used to keep it
  showing `…`. The error line still reaches the panel, since it is a bound prop. No parked state does this; it
  needs a state change during one request.
- `.fate-used` and `.plan-notes.chp-list` are now global rules. `.fate-used` is plan-specific, but a future
  class with that name would take the line-through.

## Open questions for the owner

None.

## Noticed, not fixed

- Spread Propaganda's and Make Demands' Complete presses were not reachable in a parked state (see above), so a
  click-level test of their error line does not exist. The seek and rumors presses are in the same position.
