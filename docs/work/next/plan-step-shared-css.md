---
title: "Share the CSS and the Complete wrapper the plan step components copied"
order: 76
---

Model: Haiku, high effort (a settled refactor: two developers would make the same PR). Left over from
`notes/panel-splits-2-207ab7.md`, where each copy was kept on purpose so the splits changed no markup or CSS.

- **Duplicated scoped CSS.** The same rule is declared in two step components:
  `.demand-form` in `demand/RetargetForm` and `demand/LeverageForm`; `.struck` in
  `introductions/ResolvePeer` and `introductions/FatesMirror`; `.plan-notes.chp-list` in
  `histories/InvokedArtifacts` and `histories/MarStep`. Give each one definition (a shared recipe in
  `planPanel.css`, or a small shared component) and delete the copies.
- **The `completePlan` busy-and-error wrapper** (`resBusy`, `onComplete`, the try/catch that writes the
  panel's error line) is written out in `propaganda/AfterChoices`, `histories/MakeStep`,
  `histories/MarStep` and `demand/CompleteDemand`. One helper or a tiny `CompleteButton` takes them.

**The lesson from `.titled`:** the first split moved a rule from scoped CSS into the global `planPanel.css`
under the class name `.titled`, which the marginalia tile (`RetinueView`, `HelpContent`, the styleguide) already
uses as a modifier, so every crowned tile's crown stacked under its text. Any rule moved into a global
stylesheet needs a repo-wide grep for its class name first (`git grep -n 'name'` over `frontend/src`, not just the
plans folder), and a before/after of whatever else uses the name, not only the Play pane. Prefer a name specific
to the plan, or leave the rule scoped in a shared component.

Done when: each rule has one declaration, the four wrappers are one, the source guards
(`planPanelsA/B/C`, `sharedRecipes`) still pass, and a before/after of the touched steps is identical.
