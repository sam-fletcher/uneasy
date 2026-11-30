---
title: "Asset creation: consider dropping the blank preview card"
order: 96
---

`AssetCreationForm.svelte` draws a live preview card above its two fields: the asset's type, its
name and its marginalia slot, filled in as the player types. Playtesters have tried to press the
empty card to fill it in, and once it is filled, the name and the marginalia are on the screen twice
(on the card and in the fields).

Consider dropping the card, so the two fields are the whole form. Things to check first:

- What the card does that the fields don't: it shows the asset type's icon, and how the finished
  piece will look. If the type matters, the heading or the name field's label can carry it.
- Every caller: `MainCharacterChoicePanel`, `phases/ClaimChoiceModal`, `phases/prologue/ClosingStage`,
  Make Introductions, Propose Decree, Spread Propaganda, and Host Festivity's `HostChoosing` and
  `SocializingTurn`.

The owner decides, so show them the form before and after at 375px (one Prologue caller and one plan
caller) before deleting anything.

**Model:** Sonnet: it has a design call in it.
