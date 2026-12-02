---
title: "Should a picker show red at-risk on another player's card?"
checked: "Private decisions, 'Assets: the creation form and one asset card' and round 18: the shut row says the count and caret are red 'on your own cards only', but the picker board (R17-115) draws red on another player's card (carol's Low Tower in scene setup), and the earlier at-risk-line ruling says a warning appears only where the viewer can act on it. None says which wins for pickers."
---

The retinue shows red only on your own cards. The pickers (scene setup, plan pickers, the dice roll) show it on any
card, as built and as board R17-115 draws it. A player choosing who is in a scene cannot fill another player's slot,
so by the "only where you can act" rule red on their card is noise; by the board it is a useful sign that a card
is fragile (a break would destroy it).

Decide: pickers follow the retinue (red on your own cards only), or keep red on any card. The code is
`atRiskMark` on `AssetCardSelectable` (default on); the style guide describes what is built until you answer.
