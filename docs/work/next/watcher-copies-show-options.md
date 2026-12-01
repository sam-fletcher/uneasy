---
title: "Watchers: a copy of the actor's screen shows their options, never a bare list of assets"
order: 65
---

**Build after `one-step-at-a-time` merges:** both touch `ProposeDecreePanel.svelte`.

**Ruled 2026-11-30** on the private canvas, page `r12`, rows 1 and 4. The rulings are in the
private decisions file, "Screen anatomy" → "Several players acting". Where the boards and the
rulings differ, the rulings win.

**The rule, app-wide:** a watcher sees a 1:1 copy of the acting player's screen, grey for gold,
without the button that commits it. During a plan's resolution there are no live drafts, so the
copy shows the actor's options and their picks only once committed. A copy is drawn only where it
shows something the watcher can't see elsewhere. A copy that is only a list of the actor's assets
goes, because the retinue already shows them. A step several players owe is drawn once. The copies
of option lists (`MakeMarPicker`, Make Demands' `DraftPicker`, Make Introductions' `FatesMirror`,
the buffet plans' `PickOptions`) stay as they are.

- **Propose Decree** (board `R12DecreeWatchNone`): `decree/PendingDeciders.svelte` drops its
  greyed picker per undecided player. A watcher sees the council so far, the decree, and a shut
  "How joining the council works" row in place of the explanation. "End the debate" stays the
  signatory's only, as built (`R12StepSignatory`).
- **Exchange Courtiers**, by the same test: `courtiers/FairTrade.svelte` (the preparer's peers),
  `MessyBreak.svelte` (the preparer's marginalia) and `Riposte.svelte` (the requested peer's
  notes) each mirror one retinue's assets. The board session's reading is that all three go, each
  replaced by its one line; the PR shows them before and after for the owner to confirm.
- **Your own part's three states** (row 4): to do, your controls live; done but still
  changeable, still live with your pick in gold and a line saying until when, and the who-line no
  longer names you; done, your part joins what the step has settled and you see the watcher's
  screen. Check each group step against them: the difficulty vote, aid or interfere, the ending
  vote, the Prologue's closing, Chronicle's mar, Liaise, the delay reveal, the duel's stakes.
  Report what doesn't match; fix what's small.
- **Aid or interfere's player list** ("kai · actor · not ready", one line per player) repeats the
  who-line and the clocks. The Prologue's closing already ruled that out ("nothing on this page
  says whose move it is … as a roster"). Keep what the list adds (each player's side and dice) and
  drop the ready state it repeats.
- **`MainCharacterChoicePanel.svelte` draws its own `<h3>Main character lost</h3>`**, a second
  heading under the step heading, against "every Play screen has one heading". Fold it into the
  step heading or drop it.

Verify each at 375px from the actor's and a watcher's seat (`design/two.cjs` in the private folder
shoots both).
