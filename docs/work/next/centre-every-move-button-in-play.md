---
title: "Centre every button that makes or declines a move in Play, and stop Start Prologue moving"
order: 344
---

The owner's rule of 2026-12-24 (DECISIONS, "A Play step's final main button is centred", the amendment): in Play, a
button that makes or declines a move is centred, together with any button beside it, and what else is on the screen
never changes that. Read the block for the test and for what stays put.

What changes from today:

- **The CSS** (`shared/actionButton.css`, under `.play-steps`). A row of two buttons is centred as a group; a lone
  outline way out is centred; the rule that keeps a stacked form's button at the left goes, and so does
  `data-step-part` (`festivity/HostPendingMar.svelte`), which only served it. Rows that already fill the width
  (`.step-actions`) look the same.
- **Outline buttons that make a move alone:** "Decline: spread nothing" (`propaganda/PreRoll.svelte`), the council's
  "Decline" (`decree/JoinCouncil.svelte`), "Insist the host take a Mar" (`festivity/InsistFlow.svelte`), and the
  closing stage's "Create peer" (`phases/prologue/ClosingStage.svelte`), which creates a peer. Go through every other
  lone `.action-btn.secondary` in the Play pane by the block's test, and list what you decided in the PR.
- **Outline buttons that stay where they are,** because pressing them makes no move (the session's reading of the test):
  the closing stage's "Open Retinue", "Try again" after a failed load (`PlanPanel.svelte`), "Invite friends" on its
  own, as everyone but the host sees it in the lobby, and the closing stage's "Save name", an edit beside its field.
- **The lobby** (`phases/LobbyView.svelte`): Start on its own line, Invite under it, in that order whether the host is
  alone (Invite filled, Start greyed out) or not.
- **Unchanged:** "Claim this tile", the sheets' buttons, and every line under a button.

The old rule is also stated in `docs/style/components/recipes.md` ("A Play step's final main button is centred"), the dev
style guide's two examples (`routes/dev/styleguide/+page.svelte`), the comment in `actionButton.css`, and the
`play-steps` comment in `routes/table/[id]/+page.svelte`: update all four. `centred_buttons.spec.ts` and a
`host_festivity.spec.ts` test pin buttons at the left that now move. Check at 375px that a watcher's copy matches its actor's screen.
