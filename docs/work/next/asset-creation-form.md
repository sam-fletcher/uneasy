---
title: "Asset creation form: no preview card, a gold “NEW PEER” sub-heading, plain labels"
order: 96
---

**Ruled 2026-12-01** on the private canvas, page `r17` (rows 1–2 and 8). Boards: `R17-80-mix-arrival`,
`R17-81-mix-artifact`, `R17-82-mix-claim`, `R17-83-mix-mc`. The private decisions file has it under "Screen
anatomy" → "Assets: the creation form and one asset card".

**Why.** The live preview card above the fields looked pressable while empty (its dashed slot was the shape of
the suggestion button under it and of the retinue's "+" slot), and once filled it put the name and the note on
screen twice. Without it, nothing said an asset was being made, so a sub-heading names the new piece.

**The change, in `AssetCreationForm.svelte`:**

- **Drop the preview card** (`.acf-preview`: the badge, the name, the `.m-tile`). The two `SuggestionPicker`s
  are the form.
- **A sub-heading first:** the asset type's glyph (`AssetTypeIcon`), then "New peer" / "New holding" / "New
  artifact" / "New resource", in the house sub-heading style (12px small capitals, deep gold). Glyph in deep
  gold too, 16px. No border, no fill, no raised surface around the form.
- **Labels, not headings:** default `nameLabel` "Name" and `marginaliaLabel` "First marginalia", drawn as a
  field's prompt (14px, secondary, no number). Callers that pass their own words keep them.
- **A decided name:** a new option (say `fixedName`) draws the name as plain upright 16px text under the
  sub-heading, in place of the name field, and submits it unchanged.
- **No sub-heading** when the caller asks (say `heading={false}`), for the claim sheet below.

**Callers:**

- `plans/introductions/Arrival.svelte` (make step and `delayed`): pass the draft's name as `fixedName`; the
  sentence above drops the name and reads "Describe each newcomer — every one needs a marginalia." with the
  "(N left)" count after it, as now; its "1 · Name" and "2 · First marginalia" go. A player who wants
  another name renames from the retinue.
- `phases/ClaimChoiceModal.svelte`: `heading={false}`; the step titles ("Your new holding", "Your new peer",
  "Your new resource") gain the type's glyph before the words, in the title's deep gold.
- `plans/decree/Enact.svelte`: "1 · Name the resource" becomes the default "Name".
- `phases/prologue/ClosingStage.svelte` keeps "Name" and "The title, in your words".
- `MainCharacterChoicePanel.svelte`, `plans/propaganda/CreateArtifact.svelte`,
  `plans/festivity/HostChoosing.svelte`, `SocializingTurn.svelte`: defaults, nothing to pass.

e2e specs and unit tests that find the fields by "1 · Name" or "2 · First marginalia", or read the preview card,
need their selectors updated.

**Verify** at 375px, before and after: the Prologue claim sheet, Make Introductions' arrival (two newcomers),
Spread Propaganda's artifact, conscripting a main character, and the Closing's extra peer. `drive-plan` gets
each one.

**Suggested model:** Haiku. Every design call is settled; it's a component and its eight callers.
