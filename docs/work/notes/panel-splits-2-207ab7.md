# panel-splits-2-207ab7

The rest of `next/code-cleanup-leftovers.md`: the six plan panels still over about 400 lines split into a
frame and one component per step (the shape `rumors/`, `seek/` and `liaise/` took in
[panel-splits-188cf9](panel-splits-188cf9.md)), the demand overlay split the same way, and the dead
`ValidationContext.KeptSecret` deleted. **A pure refactor: nothing a player sees or does changes.** The item
file is deleted; `BoutsPhase` is the one piece deliberately left whole (see below).

## What changed and why

One commit per panel.

| Panel | Before | Frame now | Steps (in the plan's folder) |
|---|---|---|---|
| `ProposeDecreePanel` | 727 | 150 | `decree/`: PrepForm, CouncilRoster, OpenDebate, JoinCouncil, PendingDeciders, CallRoll, Amend, Addendum, Enact |
| `MakeIntroductionsPanel` | 708 | 85 | `introductions/`: PrepForm, NamePeers, Arrival (the make's, and with `delayed` the rescheduled peer's), MarFates (AuthorMarginalia, ResolvePeer, FatesMirror) |
| `SpreadPropagandaPanel` | 695 | 79 | `propaganda/`: PrepForm, PreRoll, PickOptions, AfterChoices (CreateArtifact, GivePeer, BreakSelf) |
| `ExchangeCourtiersPanel` | 685 | 73 | `courtiers/`: PrepForm, FairTrade, RollStakes, PickChoice, AfterChoices (MessyBreak, Riposte) |
| `ChronicleHistoriesPanel` | 678 | 111 | `histories/`: PrepForm, InvokedArtifacts, PreRoll, MakeStep (PickMake, ResolvedSoFar), MarStep (PickMar) |
| `MakeDemandsPanel` | 505 | 90 | `demand/` (beside the overlay): PrepForm, DraftPicker, CounterDemand, CompleteDemand |
| `TargetPlanDemandOverlay` | 506 | 75 | `demand/`: DemandBanner, RetargetForm, LeverageForm |

Each folder has a `shared.ts` (the overlay's is `overlayScene.ts`) with one function, `decreeScene`,
`introductionsScene`, …, that works out the facts several steps read, once, from the plan context and the plan,
and hands them down as `scene`, as `seekScene` does. Total lines go up (every step repeats its imports, its
props and its header comment); no new file is over 201 lines (`propaganda/PickOptions`).

**What each frame keeps, and why** (a `$state` moved into a child that an `{#if}` can unmount is lost when it
unmounts, so state moved only where its owner is on screen for the whole of its own life):

- **All six panels:** the error line ResolvingCard draws. Each step writes it through a bound prop.
- **Chronicle Histories:** the artifacts ticked to invoke (`histories/picks.svelte.ts`, a one-field class),
  because the difficulty meter *above* the steps moves as the preparer ticks. The scene text moved into
  `PreRoll`.
- **Spread Propaganda:** nothing but the error line. The two "Skip — no valid targets" buttons (give a peer,
  break an asset) still share one busy flag, which `AfterChoices` owns and hands to both.
- **Everything else** (the decree's debate text, a council pick, the amend and addendum text, the enact
  form, the peer names and their suggestion pools, the arrival form, the mar fates' picks, the trade offer,
  the make/mar picks, the draft pick, the counter-demand pick, the overlay's retarget and leverage picks) lives
  in the step that owns it, which is mounted for the whole of that state's life.

Effects that touch the network or the whole table are keyed on their own `$derived` primitives, never on `scene`
(a new `scene` is built on every change anywhere at the table): Spread Propaganda's `getRoll` fetch for the
counter-propaganda option keys on `choicesDone`, so it still fires only when that flips; Make Introductions'
peer-name resize and suggestion-pool fetch key on the peer count and the draft names.

**Four things moved that were not step components:**

- A title and its sentence as one block, used by five decree steps, moved from Propose Decree's scoped CSS to
  `planPanel.css` as **`.decree-title-block`**. It first moved as `.titled`, which the marginalia tile already
  uses as a modifier (`RetinueView`, `HelpContent`, the styleguide), so the global rule stacked every crowned
  tile's crown under its text. Review caught it: the identity run only compared the Play pane. Fixed by the
  rename, and proved on a crowned tile in the Retinue sheet and in Help, on three builds: `main`, the branch
  before the rename (column, the bug) and the branch after (row; both shots are byte-identical to `main`'s).
  That rule is the only one moved from scoped CSS into a global file; every other rule in the new components
  is scoped, so the same trap has nowhere else to come from.
- `planPanelsA/B.test.ts` read the new folders through `STEP_FOLDERS`, as the first split did.
- `planPanelsC.test.ts` (the overlay block) and `sharedRecipes.test.ts` (the button-row counts and the
  `<OptionCard>` list) now read the overlay's four files and Make Demands' three card-drawing steps; two
  `step-actions stacking` rows that were one file's are now one in each form. `planRows.test.ts` reads each
  plan's new `PrepForm` for its "Prepare <Plan>" button. No assertion changed; only which file it reads.
- `frontend/src/lib/README.md` lists the new folders.

**`ValidationContext.KeptSecret` deleted** (`handler/plan_contract.go`), and the `vc.KeptSecret` line in
`mdReplayDeclared` (`plan_make_demands_leverage.go`). The one test that set it lost its argument; its "settled
secret rumor has no note" case was the same call as the blank-notes case beside it and folded into it. Liaise's
`KeptSecret` type stays.

**`BoutsPhase` (429 lines) is left whole.** It is one step — the bout loop — drawn as a single CSS grid whose
snippets, selection state and ~150 lines of grid CSS depend on each other; there is no boundary between steps to
cut along, and a split would only scatter one grid across files. `TargetPlanDemandOverlay` was split because
it drew three things for three different audiences (everyone, the retarget winner, the leverage winner).

## How it was verified

All against this branch's own code: a build of it on `:8187` and a build of `main` (the commit it started from)
on `:8186`, **both on one private database**, so a game parked in a state is the same game on both.

- **Identity, `main` against the branch: 168 views (56 parked states × the three seats), all identical in
  markup and in screenshot.** Each view is the Play pane's HTML with `svelte-*` hash classes and comments
  stripped, and a 375px screenshot of the pane (`.shell-column[data-pane=play]`, so the header strip is outside
  it). A throwaway Playwright spec parked the games over the API; a throwaway script snapped each build.
  Neither is committed. One noise source masked in both: the asset form's example names, which are random per
  page load (`.sp-example-row`: text normalised, row hidden in the screenshot).

  | Plan | States parked |
  |---|---|
  | Propose Decree (11) | council; debate open; bob joined; all decided (ready to call); rolling; make: addendum, enact; mar: first amender, second amender, addendum, enact |
  | Make Introductions (9) | naming; rolling; make: two arrivals owed, last arrival; mar: first fate, second fate with a retinue marginalia owed, both settled with a "not who you thought" author owed, broken journey, broken journey + delayed |
  | Spread Propaganda (7) | pre-roll; rolling; make: artifact; mar: picker, give a peer owed, break an asset owed, lay low |
  | Exchange Courtiers (8) | trade offer (target's form); offered (preparer's answer); rolling (stakes); make picker; make → messy break; mar picker; mar → riposte (with a second marginalia to break, and without) |
  | Chronicle Histories (8) | pre-roll; rolling (artifacts cast); make picker; make with one step done, with two; mar picker; mar with one choice in, with two |
  | Make Demands (6) | rolling; draft at 0, 1 and 3 picks; mar counter-demand; counter placed |
  | Overlay on the target (7) | Seek Answers (pre-roll, rolling), Spread Rumors (pre-roll, rolling) and Propose Duel (pre-roll) with the draft won by the demander; Seek Answers and Spread Rumors with the draft won by the preparer |

  Counts of each step's own markup that appeared in those snapshots, so the comparison is not vacuous: the
  retarget form (4 views), the leverage form (3), the banner (21), the join picker (5), the arrival forms,
  the fate forms (3), the riposte and messy forms, the pickers.
- **Each source guard bites.** One step file per rule mutated, test run, file restored: an old `chip-btn`
  (planPanelsA, in `propaganda/GivePeer` and `histories/PickMar`), an inline `style=` (A, same two), a
  `background` rule in the step's CSS (A, same two), `player-chip` and a negative margin (planPanelsB, in
  `decree/Enact`, `introductions/ResolvePeer` and `courtiers/Riposte`), `player-chip` and an inline `style=`
  (planPanelsC, in `demand/CounterDemand` and `demand/LeverageForm`). All 16 went red.
- **`make check-fast` passes** (svelte-check 0 errors, 139 test files, 2,889 tests, Go vet and unit tests,
  deadcode, the hooks, the tracker check). **`make test-integration` passes**, on its own private database.
- **e2e against the build of this branch, 119 tests, all pass** (with #116's guard on: an uncaught error or an
  unexpected `console.error` fails a spec): `propose_decree` (9), `make_introductions` (8),
  `spread_propaganda` (9), `exchange_courtiers` (13), `chronicle_histories` (19), `make_demands` (20), and,
  because the overlay is drawn by every plan panel, `clandestinely_liaise` (9) and
  `clandestinely_liaise_secret_text` (3) (its perform-steps test puts a demand on a liaison), `propose_duel` (12)
  (the overlay reads `ownStakeLaid`), `seek_answers` (10), `reaim` (2) and `finished_lines` (5). Run again on the
  build with the review's fixes; so was the identity run above (168 views, the only markup difference the
  renamed class).

**Not covered by a parked state**, so covered only by the unit tests (which pass) and the specs above: the
preparer's "Complete plan" buttons in Spread Propaganda and Make Demands (`CompleteDemand`, and the one in
`propaganda/AfterChoices`: I reached no state that shows them); the overlay's Clandestinely Liaise re-aim
branch (`TargetPlanDemandOverlay.test.ts`, "liaison re-aim"); the arrival form of a *delayed* peer on its
rescheduled row (`Arrival` with `delayed`; `make_introductions.spec` drives the rescheduling, not that form);
counter-propaganda with an interferer (`spread_propaganda.spec`); a Make Demands stand-in's views
(`standInLines.test.ts` and `PerformStepsPanels.test.ts`, which pass unchanged).

## Behaviour changes to look at before merging

None intended. Differences in *lifetime*, in flows I could not drive, all in the direction of "a step's own
pick or typed text now lives in the step":

- **Make Introductions, Arrival:** the form seeds itself from the draft when it mounts. Before, the panel had
  seeded it once, whenever the panel mounted. A form that unmounts and remounts for the same draft (nothing in
  the flows I know does) now starts from the draft's name again.
- **Overlay, LeverageForm:** the form shows only while this plan's roll is open, so a roll that dropped out of
  context for a moment (a socket reconnect) would have lost its picks. The picks are held by the overlay frame
  (`bind:selectedLeverageIDs`), as the old panel held them. The retarget form's picks are the form's own: it
  hides only when the roll has closed or the aim is settled, both permanent.
- **Overlay, RetargetForm:** seeds the player and asset from the plan *when the form first appears*, not when
  the overlay first mounts. Only different if the plan was re-aimed in between, in which case the new target
  is the right thing to show.
- **Propose Decree:** the debate text, the amend text and the addendum text seed when their step mounts (each
  is mounted for the preparer / the amender / the actor only). The seeded value is the same.
- **Spread Propaganda, Chronicle Histories, Exchange Courtiers, Make Demands:** a half-typed pick is lost if
  the step it belongs to unmounts; no flow I could drive does that.

## Open questions for the owner

None.

## Noticed, not fixed

- **`toggleTargetPeer` in Exchange Courtiers' prep form was never called.** It went with the move; nothing
  else referenced it.
- **`MakeDemandsPanel`'s `landingRow` was noted dead in `redesign-plan-panels-c-e37a80`** and is gone now
  (the split dropped it with the rest of the unused derived state).
- **Follow-up, duplicated bits** (left on purpose; each is small and the copies are scoped): `.demand-form`
  is declared in both `RetargetForm` and `LeverageForm`, `.struck` in `ResolvePeer` and `FatesMirror`,
  `.plan-notes.chp-list` in `InvokedArtifacts` and `MarStep`; and the `completePlan` busy-and-error wrapper
  (`resBusy`, `onComplete`) is written out in `propaganda/AfterChoices`, `histories/MakeStep`,
  `histories/MarStep` and `demand/CompleteDemand`. A shared recipe or a `useCompletePlan` helper would take them.
- **The nondeterministic example names in the asset form** (`sp-example`) differ between two loads of the same
  page, which makes a before/after comparison need masking. Not a bug; worth knowing for the next proof.
