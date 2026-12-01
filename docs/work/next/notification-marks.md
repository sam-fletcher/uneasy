---
title: "Notification marks: a red badge for what needs you, a blue dot for what's new"
order: 67
---

**Ruled 2026-11-30 and 2026-12-01** on the private canvas, page `r14` ("Round 14 · marks"), boards
`R14-55-corner` (the target), `R14-14-d-red` / `R14-15-e-corner` (the chip) and `R14-50-patterns`
(why). The private decisions file has it under "Screen anatomy" → "Marks".

**The rule:** two marks, after the two patterns players already know. A red badge says something
behind this door needs you to act and stays until you do. A blue dot says something is new since you
looked and clears when you look. On a door's label both sit on its top-right corner; beside words, or
on an entry that is itself new, the blue dot stays inline.

- **Player row (`table/PlayerRow.svelte`).** The red warning triangle leaves every chip. Your own chip
  gets a red badge on its top-right corner (a 10px dot in `--color-danger`, ringed in the page colour)
  while any of your assets is needlessly at risk. Other players' chips get nothing. The lobby and
  ended-game suppression (`atRiskForPhase`) stays. The chip's aria-label keeps its "some assets need marginalia"
  words. The inline triangle path (a copy of `ToneMark`'s warning path) goes.
- **Play's tab and column name (`table/PaneMarks.svelte`, `PaneName`, `PaneTabs`).** The gold clock
  leaves Play; Play gets the red badge on the label's corner while it's your move. The clock stays
  on the chips, rosters and the profile, where it answers "who is the game waiting on?".
- **The new dot (`shared/NewDot.svelte`).** `--color-highlight` (blue) instead of parchment,
  everywhere. On a door's label it moves to the corner: the Record and Chat tabs and column names,
  the Record's sub-tabs (`RecordTabs`), a shut chat span (`chat/SpanHeader`). Inline, as now, on a law
  or rumor (`LawsRumors`) and on the profile's table row.
- **Profile (`profile/TableRow.svelte`):** "4 unread", not "4 new" ("99+ unread"). The chat's own
  divider keeps "4 new".
- **One shared badge.** The corner placement is one component or class used by the chip, the tabs and
  the sub-tabs, so the two colours can't drift apart. Check the corner doesn't widen a chip or a tab
  at 375px, and that three chips with clocks fit (carol's fell off the row with the triangle).
- **Docs:** `docs/STYLE_GUIDE.md` ("Marks", the status-dot rule, `NewDot`'s line, the pale-dot
  lines in the chat section) and `/dev/styleguide` say red badge = act, blue dot = new, and the
  status dots are new (blue), needs you (red badge) and online (green).

Done looks like: at 375px, a player whose move it is and who has an at-risk asset and unread chat
sees a red badge on "You" and on Play and a blue dot on Chat's corner; another player sees no badge
on that player's chip.
