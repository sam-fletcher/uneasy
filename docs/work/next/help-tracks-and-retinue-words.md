---
title: "Help: the three tracks on Rankings, the retinue on Assets"
order: 100
---

From the "Concepts where they're met" design board (owner, 2026-12-11; private DECISIONS, Screen
anatomy, "Concepts where they're met"; boards CC2-02 and CC3-12 on that board's private canvas). A
playtester didn't know what Power or Knowledge were, or why they were making places and people.

`HelpContent.svelte` only:

- **Rankings**, after its first line: a row per track, the code first in the tiles' `.track-code`
  styling, then the name, then what it means. POW Power, "The court obeys you."; KNO Knowledge,
  "Nothing is hidden from you."; EST Esteem, "The realm admires you." Draw it like the Assets tab's
  type list (`type-list`), which already has the shape.
- **Assets** opens on the retinue, in place of "Everything your character controls is an asset.
  There are four types:":
  "In most roleplaying games you play one character. Here you also play everything around them:
  the people who serve them, and the places and things they hold. Each is an asset, and together
  they're your retinue. There are four types:"

Nothing else in Help changes. Don't add sentences on dice, breaking or taking to Assets: the Dice
tab and the Assets legend already cover them (the board weighed and dropped that).

Verify: Help at 375px on both tabs, and the unit tests that render each tab.
