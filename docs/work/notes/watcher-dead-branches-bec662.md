# watcher-copy-dead-branches — hand-over note

Branch `claude/watcher-dead-branches-bec662`. Built from `docs/work/next/watcher-copy-dead-branches.md`
(deleted). A mechanical pass: the screen must not change.

## What changed and why

Since `watcher-copies-1to1`, a watcher's copy of a resolving plan is drawn as the first waitee
(`plans/copyContext.ts`), so a picker's "I am not the actor" branch runs only in a render with no copy.
A resolving plan always names at least one player (the generic `PlanResolving` case names the preparer),
so `heading.copyOf` is set whenever someone else is looking, and the mirror branches are unreachable.

**Removed**
- `MakeMarPicker`: the `readOnly` prop, its `neutralDesc` read path, `theirs` on its cards, the greyed
  `resolve-mirror` fieldset and the read-only prompt, button and ends-note branches. Its only caller,
  `courtiers/PickChoice.svelte`, passed `readOnly={!scene.choiceActor}`.
- `neutralDesc` on Exchange Courtiers' Riposte and Forfeit options (only the read-only path read them).
  The `neutralDesc` on the Messy make option stays: `courtiers/shared.ts` still swaps it in for a Make
  Demands stand-in, which is live.
- `BreakPicker`: the `readOnly` prop (no caller passed it).
- `readOnly={!…}` caller props on `CardPicker` / `PlayerChips` in the resolve pickers: propaganda
  `BreakSelf`, `GivePeer`; histories `PickMake` (two), `PreRoll`; rumors `AfterChoices` (two); seek
  `BreakResource`, `MarPenalty`, `RevealSecret`.
- Histories `PickMake`'s `Chip theirs={!amChoiceActor}`.
- The `resolve-mirror` class and `disabled` on the picker fieldsets in seek `AfterChoices` / `PickOptions`,
  rumors `AfterChoices` / `PickOptions`, propaganda `AfterChoices` / `PickOptions`, histories `PickMake`.
  The `resolve-mirror-wrap` fieldset stays as the layout wrapper.
- `planPanel.css`: the `.resolve-mirror-wrap.resolve-mirror` rule and the mirror paragraph of its comment.
- `plans/mirrorMatchers.ts` and its test.
- Tests that pinned only those mirrors or their inertness: `CardPicker.test.ts` ("BreakPicker, read-only");
  `MakeMarPicker.test.ts` read-only cases; `SpreadPropagandaPanel.test.ts` mirror pins and the chip / row
  inertness assertions for a non-actor render; `standInLines.test.ts` the "gives no one but the stand-in
  the live picker" case; `PerformStepsPanels.test.ts` the preparer-sees-no-form case (and its `live` helper);
  vacuous `not.toMatch(…resolve-mirror…)` lines in `planPanelsC` and `MakeIntroductionsPanel`.
- e2e: `propose_decree.spec.ts` asserted zero `.resolve-mirror` nodes; the class no longer exists, so the
  line is gone.

**Kept, and why**
- `CardPicker`'s and `PlayerChips`'s `readOnly` props: live. The preparation forms pass `ctx.readOnly`
  (`!isFocusPlayer`), which is the preparation page's own mirror (liaise, rumors, courtiers, duel, war,
  festivity, histories, introductions prep forms).
- `PlayerChips`'s `theirs` prop and `AskQuestion`'s `PlayerChips` call (`readOnly={!canSubflow || askVetoedTargetID != null}`
  and `theirs={!canSubflow}`): left whole. In the vetoed case the actor's own chips are `readOnly` with an
  explicit `theirs={false}`, so removing `theirs` would draw them in someone else's pick style. The
  `!canSubflow` term is dead but harmless, so I did not trim it. Worth a follow-up.
- `scene setup`'s `SceneSetupForm` `readOnly`, `MainEventView`'s `readOnly`, `PlanPanel`'s `ctx.readOnly`:
  all preparation or scene-setup mirrors, outside `copyContext`.
- "Someone else's pick" styling (`--color-theirs`, the 2px frame and tick): live, used by the preparation
  mirrors and by `AssetCardSelectable` and `Chip`/`OptionCard` callers.

## How it was verified

**Before / after on one database.** One private database (`uneasy_claude_watcher_dead_branches_bec662`).
The baseline is `main` at 623b6220 (the worktree before any edit), served on :8194; the branch was built and
served on :8195 against the same database, same parked games. Four views at 375px, element screenshot plus
the element's `outerHTML` with comments and `svelte-*` hash classes stripped:

| View | Viewer | PNG | Markup |
|---|---|---|---|
| Exchange Courtiers, mar choice (MakeMarPicker copy of bob) | carol | byte-identical | identical |
| Seek Answers, option picks (copy of alice) | carol | byte-identical | identical |
| Chronicle Histories, make choice (copy of alice) | carol | byte-identical | identical |
| Scene setup (watcher's mirror of alice's form) | bob | byte-identical | identical |

All four were opened and read. The throwaway spec that parked and shot the games is not committed.

**Checks, against this branch's code**
- `make check-fast`: passes (exit 0). Vitest: 2911 tests pass, 144 files.
- e2e against the branch build (:8195, private DB), specs `exchange_courtiers`, `seek_answers`,
  `spread_rumors` (+ `_secret_draft`, `_open_blank`), `spread_propaganda`, `chronicle_histories`,
  `propose_decree`, `make_demands`: 85 of 88 passed with two workers. Two failures
  (`chronicle_histories` "a depleted artifact is gone…", `exchange_courtiers` "a messy break that only tears…")
  passed when run alone, so they are concurrency flakes. `make_demands` "the draft: duds are greyed…"
  fails on the unchanged baseline build too (:8194, `main` at 623b6220): a pre-existing failure,
  not this change. Its picker is `demand/DraftPicker.svelte`, which this branch does not touch.
- Not run: `make test-integration` (no Go change in this branch); desktop width; the scene-setup and
  histories "every plan's copy" views beyond the four above.

## Behaviour changes to look at before merging

None intended: the screens are identical in the four views checked and in the unit and e2e suites.

The one assumption to check: the removed branches are unreachable only because a resolving plan always
has at least one player waitee. The generic case names the preparer, and each `ResolvingWaitees` override
must name the players the server lets act now. I did not audit every override's empty case. If one ever
returns no players, the heading is null, nothing is copied, and a picker renders live where it used to
draw as a greyed mirror.

## Open questions for the owner

None.

## Noticed, not fixed

- The class name `resolve-mirror-wrap` now names a plain layout wrapper. A rename is a follow-up, and
  every use is in the picker files listed above plus `planPanel.css`.
- The header comments of several pickers (rumors `PickOptions`, seek `PickOptions`, propaganda
  `PickOptions`, histories `PickMake`, the AfterChoices files) still describe a greyed mirror of the
  actor's screen. Only the code was updated; the comments are stale.
- `AskQuestion`'s dead `!canSubflow` term in `readOnly` (see Kept).
- `next/watcher-copies-ballots-and-reveals.md` (delay-reveal and war takeovers) is untouched, as briefed.
