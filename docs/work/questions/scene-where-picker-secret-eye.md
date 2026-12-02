---
title: "Should the scene's Where picker show the secret eye on holding cards?"
checked: "DECISIONS 'Screen anatomy', the asset-card entries: the shut row draws the eyes (secrets you can read, then hidden ones) and the open card lists secrets with the struck eye, but neither names the Where picker or scene setup. AssetCardSelectable's doc: a card with no known-count source draws no eye, and the count is passed where one exists. Callers that pass the count: CardPicker (plans), DiceRollPanel, RetinueView, SceneDetailsPanel. SceneSetupForm, which draws the Where picker, passes none, and git log -S on that file finds no commit that adds one, so it was never wired. No ruling says whether a picker for choosing a place should show secrets."
---

The Where picker in scene setup lists the holdings a player can set a scene in. Its cards show the asset's
name, type glyph and intact-note count, but not the secret eye that the shut row draws elsewhere: the open eye
for secrets you can read, the struck eye for secrets hidden from you. The picker never passes the secret count
its cards would need.

Should the Where picker show the eye on holding cards?

- **Yes:** the eye shows the public count on the picker too, so a player choosing a place sees that it carries secrets, as the shut row does everywhere else.
- **No:** the picker is for choosing a place, not for reading an asset. Secrets stay on the scene details and the retinue.
