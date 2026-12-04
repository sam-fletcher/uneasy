---
title: "Cut the Shake-Up's reaction text, reword “What can happen?”, keep line breaks in an opened preparation line"
order: 62
---

Ruled by the owner on 2026-12-03 (private DECISIONS: "No text explains a procedure the app walks a player
through", "The words around a reaction", "A player's words keep their line breaks wherever their whole text
is shown"). Display only, three small edits; one session.

1. **"About the Shake-Up"** (`phases/ShakeUpView.svelte`): delete the second paragraph, the sealed-round
   explanation added by #281, and its DRAFT comment. Keep the first paragraph, the finale's scene-setting.
2. **The announce step's line above the options** ("Pick one option. It costs one token. Then everyone
   else…"): delete it, with its comment. The heading says "Spend a token" and the button "Announce: spend
   1 token". The rule behind both cuts: text that describes the steps ahead repeats the screens; the test
   is whether a player who never read it would still make each decision informed and with confidence.
3. **`BUFFET_ALWAYS`** in "What can happen?": the last sentence becomes "Players take turns making a
   choice until everyone is out." (was "Turn order loops until everyone is out."; the turns are for
   choices, and cost rounds are sealed). Fix the comment above it, which calls the wording the book's,
   verbatim.
4. **An opened preparation line** (`plans/ResolvingCard.svelte`, the `prepared …` line with its notes):
   once tapped open, the notes keep the preparer's line breaks, as the log's `.log-quote` does
   (`ChatPanel.svelte`: `white-space: pre-wrap`). The cut one-line form still runs them together.

Check at 375px: the Shake-Up's announce and react screens, and a preparation line with multi-line notes,
shut and opened.
