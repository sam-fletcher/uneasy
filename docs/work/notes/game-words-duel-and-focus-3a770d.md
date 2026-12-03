# Hand-over: one phrase for the duel's type, and "Set by" / "your plan" on the scene line

## What changed and why

The 2026-12-02 ruling: each game value has one phrase wherever the app says it.

- **The duel's type.** The chip that picks the type said "Wits / Trial", and the
  heading under the duel said "a trial of wits". Both now match the log line and
  the festivity banner: the chip says "Wits" (and "Arms" already did), and the
  heading says "a duel of wits" (and "a duel of arms" already did).
  - `frontend/src/lib/components/plans/duel/DuelTermsFields.svelte`: "Wits / Trial" → "Wits".
  - `frontend/src/lib/components/plans/ProposeDuelPanel.svelte` (the `against`
    snippet only): "a trial of wits" → "a duel of wits".
- **The scene panel's focus line.** It said "Focus: <name>". It now says, in the
  viewer's words:
  - a turn scene, set by someone else: "Set by <name>" (the setter as a
    `<PlayerName label />`, shape and colour as before);
  - a turn scene the viewer set: "Set by you" (plain word, no shape);
  - a plan's scene, prepared by someone else: "<name>'s plan" (the preparer as a
    labelled `<PlayerName />`, the possessive outside the name, as the rest of
    the app does it);
  - a plan's scene the viewer prepared: "your plan".

  The branch reads `scene.kind === 'plan'`, and "you" is `scene.focus_player_id
  === currentPlayerID`, the same test "Played by you" uses on the same panel.
  In a watcher's copy `currentPlayerID` is the copied player, so the words follow
  the copy.

### Every hit of the type's wording in `frontend/src` (`git grep -n -i "trial of\|trial by\|/ Trial\|of arms\|of wits"` plus "trial", "battle of", "Wits", "Arms")

| Where | Said | Disposition |
|---|---|---|
| `plans/duel/DuelTermsFields.svelte:25` | chip "Wits / Trial" | **Changed** → "Wits" |
| `plans/ProposeDuelPanel.svelte:189` (`against` snippet) | "a trial of wits" | **Changed** → "a duel of wits" |
| `plans/festivity/ChallengeBanner.svelte:44` | "to a duel of {type}" | Already matches; unchanged |
| `handler/plan_host_festivity_routes.go`, `handler/plan_propose_duel.go` (log line, Go) | "a duel of arms/wits" | Already matches; unchanged, Go not touched |
| `plans/shared.ts:14` (`PLAN_DESCRIPTION.propose_duel`) | "Go 1-on-1 in a battle of arms or wits to win assets." | **Not changed, open question** (see below) |
| `plans/duel/SetupPhase.svelte:62-73` | "Who speaks for you" / "Who fights for you", "speaks for themselves" | Not the type's name; the framing of who acts. Unchanged |
| `plans/duel/PrepForm.svelte`, `festivityDraft.svelte.ts`, `SocializingTurn.svelte` | identifiers and comments naming `arms`/`wits` | Identifiers, stored values; unchanged |
| `refund.ts:177` "trial" | prologue refund, unrelated | Unchanged |

Nothing in `frontend/tests` asserted "Wits / Trial", "trial of", or "Focus:".

## How it was verified

Against this worktree's own code:

- **`make check-fast`: passed** (exit 0). Vitest: 156 files, 3108 tests.
- **Unit tests proven to bite.** Written first, run against the unchanged code,
  8 failed for the right reasons ("Focus: sol" where "Set by sol" is wanted; "a
  trial of wits"; "Wits / Trial"). After the change they all pass. New:
  `plans/duel/DuelTermsFields.test.ts`; the heading case in
  `plans/ProposeDuelPanel.test.ts`; the focus-line cases in
  `SceneDetailsPanel.test.ts` (turn/plan, setter/bystander, `you`/names, shape).
- **e2e, against the worktree's own server** (`./server` built by `make build`,
  `UNEASY_DEV=1 PORT=8192`, a private database `uneasy_<branch>_e2e`; not
  `:8090`, not `uneasy_test`): `scenes.spec.ts`, `propose_duel.spec.ts`,
  `host_festivity.spec.ts`: **28 passed**. `scenes.spec.ts` now asserts "Set by
  you" for alice on her own scene and "Set by alice" with her shape for bob and
  carol. The e2e edit was not run against the old code; the unit tests are the
  before/after evidence.
- **Screenshots at 375px** (phone width): the duel's chip as preparer
  (Wits picked); the heading as preparer and as challenged player; the scene
  panel as setter (alice, "Set by you") and as bystander (carol, "Set by ◆ alice").
  **The plan's scene panel could not be screenshotted**: see the first open
  question.
- **`make test-integration`** on a private database (`uneasy_<branch>`). The
  first run's `handler` package hit Go's 10-minute test timeout while
  `TestCreateScene_QueryCountIndependentOfPeerCount` was running; that test passes
  alone in 1.3s, and the other packages passed. A rerun of `./handler/` with a
  40-minute timeout passed (`ok uneasy/handler 566.6s`; the machine was loaded
  by several sessions' suites). This change is frontend-only: no Go file is
  touched.

Not run: `make test-e2e` at its default port (that is `main`'s container); the
rest of the e2e suite (only the three specs that read these words).

## Behaviour changes to look at before merging

- The duel chip's text reads "Wits", not "Wits / Trial", wherever a duel is set
  up (the Propose Duel form and the festivity challenge form share the component).
- The duel heading says "a duel of wits" where it said "a trial of wits".
- The scene panel says "Set by …" where it said "Focus: …". The plan branch is
  reached only if a plan's scene is ever mounted in the panel; see below.

## Open questions for the owner

1. **Is a plan's scene meant to show its focus line?** `SceneDetailsPanel` is
   mounted only for a turn scene: `phases/MainEventView.svelte` renders it on
   `activeScene.kind === 'turn'`, and its comment says a plan-scene "has no
   location/time/End-Scene button to show here". So "<name>'s plan" and "your plan"
   (built and unit-tested) cannot appear on a live page today. Options: mount the
   panel for plan scenes (a design call, `MainEventView` is outside this item), or
   drop the plan branch. I left the mount alone.
2. **The plan description** (`plans/shared.ts`, "Go 1-on-1 in a battle of arms or
   wits to win assets.") names the type as "battle of arms or wits". It is the
   in-rules card copy ("Plan Titles.md"), so I did not change it. Should it read
   "a duel of arms or wits", or stay the card's words?

## Noticed, not fixed

- At 375px the collapsed "against" line in a resolving plan's header truncates
  before the type phrase ("… · a duel…"). The words are in the DOM, so the e2e
  finds them, but a phone reader sees them cut off. This predates the change: "a
  trial of wits" was cut the same way.
