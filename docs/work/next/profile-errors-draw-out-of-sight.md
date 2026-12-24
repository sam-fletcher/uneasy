---
title: "A failed Join or Create on the profile page shows its error out of sight"
order: 344
---

`routes/profile/+page.svelte` has one `error` line, drawn above "Your tables". "Join" and "Create a new table"
sit below the table list, so on a phone with a few tables a player taps, the button comes back, and nothing
seems to have happened. Seen at 375×667 with four tables: scrolled down to the button, the error lands about
270px above the screen.

One dropped connection shows it. The fix is an error beside the control that failed, for each control that
writes `error` (check them all): [style/errors.md](../../style/errors.md), rules 1 and 2.
