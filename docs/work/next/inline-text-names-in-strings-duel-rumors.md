---
title: "Inline text: names in strings inside the duel, Spread Rumors and the asset form"
order: 70
---

The names-in-strings pass left three areas to their owners' sessions (PR #164 and a duel take redesign for the
duel; a bug-fix session for Spread Rumors; a pending item for `AssetCreationForm`). Once those land, finish them
with the tools the first pass added (`<SlotText>`, snippet props on `OptionCard` / `FormField` / `CardPicker`,
`EndsNote` children; see "Inline text" in `docs/STYLE_GUIDE.md`). What was found there:

- **Spread Rumors** (`plans/rumors/shared.ts`): `rumorOptions(forMar, { mc, preparer, targetOwner })` takes the
  preparer's and the target owner's names as strings and builds the option cards' title and description from
  them; `actorName` / `shelterName` are strings too. They want slots, as Make Demands' option lines have.
  `TakeConsent.svelte`: "Asking <name> to give up Dame Orr" builds the asset name through `assetName()` in a
  template expression and the `EndsNote`s name no one.
- **The duel** (`plans/duel/BoutsPhase.svelte`, `shared.ts`): the `aria-label`s built from `playerName()` stay
  plain on purpose; the stake names in `OptionCard` titles are an asset's own card text (upright). Nothing there
  needs changing today; look again after the take redesign.
- **`AssetCreationForm.svelte`**: no name in a string found.
