---
title: "Should the Rankings sheet and the end screen show the Prologue's scores and tie lines?"
checked: "The private decisions file, 'Points replace ANY: the screens', and the ranking item's brief: both say the closing's final board and the Rankings sheet should read the same as the live board. The rulings, 'Points replace the ANY bidding': the points are a Prologue device that sets the first ranks, with nothing said about them after it. No ruling says what a number or a tie line means once Main Event plans have moved the ranks."
---

The brief for the ranking item said the closing's final board and the Rankings sheet should read
the same as the live board, numbers and tie line included. I built it for the closing's board,
where the scores were just written and the tie line is true, and not for the Rankings sheet
(opened from the title bar in the Main Event) or the end screen.

Why: once the Main Event starts, plans move people up and down the ranks, so a Prologue score
beside a player who has since moved would be wrong, and a tie line ("bob finished claiming first")
would say why a rank that no longer holds is what it is. Both screens still draw the plain ladder,
as before, and the Rankings sheet looks the same before and after this change (checked at 375px).

What the owner would settle:

- **As built:** numbers and the tie line only on the closing's board.
- **Keep the numbers on the sheet until the first rank moves** (row 1's update), with the line.
- **Never show them past the closing**, which is what is built, but with the sheet saying where the
  ranks came from ("Set by the Prologue's points").
