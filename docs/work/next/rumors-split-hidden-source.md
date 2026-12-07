---
title: "Spread Rumors: let each \"hide the source\" step hold a piece of the source"
order: 308
---

The owner ruled on 2026-12-06 (private rulings file, Spread Rumors) that a player who hides
the source several times may split it between assets. Other players can then find pieces and
make inferences, but need every piece to know for sure (p.69). Today each hide step writes
the whole sentence on its own, with no box to edit it.

## The change

The hide steps run one at a time, after the choices are committed:
`frontend/src/lib/components/plans/rumors/AfterChoices.svelte`, the "Hide the source" block
(around :186–235). The player picks an asset and presses **Hide source**, and it calls
`hideSource(p.id, hsAssetID)` (:102) with no text. The server writes its default sentence
(`handler/plan_spread_rumors_routes.go:1142–1154`):

- "You were the source of the rumor: “…”" when the player hides their own source;
- "<name> was the source of the rumor: “…”" when a Make Demands winner hides the preparer's
  (`shelterOwner != player.ID`).

Build:

- A text box in that step for the actor, pre-filled with the same sentence the server would
  write. Build it client-side, and put a comment beside each copy naming the other, as the
  Liaise secret header does (`liaiseSecretHeader` in `frontend/src/lib/plans/liaiseSecret.ts`
  and `clSecretHeader` in Go):
  - the rumor's text is the one `srRumorText` (`handler/plan_spread_rumors.go:247`) uses:
    `srData.rumor_text` on a make, `srData.counter_rumor_text` on a mar;
  - when `standingIn` (`AfterChoices.svelte:93`) is true, the sentence is "<name> was the
    source of the rumor: “…”", with `scene.shelterID`'s plain name; otherwise "You were the
    source of the rumor: “…”";
  - the quotes are plain curly marks around the text (`plainCurlyQuote` is just `“` + text +
    `”`).
- **A watcher's copy draws the box empty.** In a copy `isActor` is true, because the copy is
  drawn as the actor, so gate on `ctx.copy` too, as `StateRumor.svelte:45–48` does with
  `shouldFetchSecretDraft`. The copy shows an empty, disabled box, with no pre-fill and no
  hint.
- Send the box's text with `hideSource(p.id, hsAssetID, text)`
  (`frontend/src/lib/api/plans.ts:459`; the server already accepts `secret_text`). **When the
  text still equals the pre-fill, send `''`**, and the server writes its default. The reason:
  `secret_text` is capped at `maxNarrativeLen` (1000, `handler/helpers.go:77`), the same cap
  as the rumor, and the sentence adds about 36 characters. So an unedited long rumor would be
  refused, though today it passes. Give the box `maxlength` from `maxNarrativeLen` in
  `frontend/src/lib/textLimits.ts`. An edited text over the cap is refused, like any
  over-long secret.
- A blank box is refused: the button is disabled while it's blank, as for every secret.
  Keep the server's blank → default fallback, because a tab still open on the old code sends an
  empty `secret_text`.
- Reset the box to the full sentence after each successful hide, so the next step starts
  from it again.
- While two or more hides remain (`hsRemaining >= 2`), show one muted hint line under the box:
  "You can split the source between your assets, a piece under each." For a stand-in, say
  "<name>'s assets". Don't show it for the last hide.
- The box's text is a secret draft. Keep it in local component state only: never in a
  WebSocket message, the plan snapshot or a live draft (the private rulings file, Secrets and
  hidden information).

Nothing else changes. The log lines, the counters (`HideSourceDone`) and which asset may
shelter the secret stay as they are.

## Tests

- A unit or component test (`svelte/server` render, as in `frontend/src/lib/components/plans/`):
  - the box starts with the right sentence for the actor, for a stand-in, and on a mar
    (the counter-rumor's text);
  - a copy (`ctx.copy`) draws it empty;
  - the hint shows only when two or more hides remain.
- Integration: one test in `handler/plan_spread_rumors_integration_test.go` that hides twice
  with two different texts, and finds each stored as its own secret under its asset. Show the
  component test failing before the change.
- Run `frontend/tests/e2e/spread_rumors.spec.ts` against the worktree (`test-worktree`), and
  fix any step that now has to fill or accept the box.
- Screenshots at 375px, before and after: the hide step with two hides remaining (box and
  hint), as the preparer.

## Deploy

No migration and no payload change. A game parked mid-hide shows the box at its next step.
