---
title: "Should names on the rankings board be in the players' colours?"
checked: "The names-in-text ruling (decisions/screen-anatomy/inside-a-step.md) and the inline-text table say a label is coloured; neither names a game piece, and no ruling exempts one"
---

On the rankings board (the Rankings sheet, the Prologue's closing and the end
screen), each piece shows a coloured shape beside a name in plain parchment.

The written rule
([inside a step](../../decisions/screen-anatomy/inside-a-step.md)) says player
names "in any text" are in their colour, with a shape beside a name only where it
stands alone as a label. A piece's name is such a label. The same file lists
"names kept plain outside the log" among what was rejected. The name came out
plain only because the board's pieces shared a class name with
the house chip, whose names take the chip's colour. The class is renamed now, and
the plain names are kept by one line in `inlineText.css` so that the look didn't
change unasked.

**Recommended: colour them,** as the rule already says.

Answer: colour them (delete that line and its row in `docs/style/inline-text.md`),
or keep them plain (record it as an exception).
