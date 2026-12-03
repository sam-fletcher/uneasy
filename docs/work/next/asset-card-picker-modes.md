---
title: "Asset cards in pickers: red on your own cards only, no die beside a locked chip, the eye in Where"
order: 67
---

Three modes of the one asset card, ruled 2026-12-02.

- **At-risk red only on your own cards, in every picker.** Today pickers (scene setup, plan pickers, the dice
  roll) draw it on any card. You can't add a note to someone else's card, so red there is a warning you
  can't act on. `AssetCardSelectable`'s `atRiskMark` defaults to on; make it follow ownership (the retinue
  already passes `canEdit`). Update the style guide and `/dev/styleguide` to match.
- **A card already committed in leverage mode** shows the locked leverage chip and drops the orange die:
  both say the same thing.
- **The scene setup's Where picker draws the secret eye** like every other card. `SceneSetupForm` passes no
  secret count, so its cards draw no eye; pass it the way `CardPicker` and `SceneDetailsPanel` do.

The add line's "them" (peer) / "it" (other types) is confirmed as built: nothing to change.

**Files:** `AssetCardSelectable.svelte`, `DiceRollPanel.svelte`, `SceneSetupForm.svelte`, the pickers that
pass `atRiskMark`.

**Model:** Haiku.
