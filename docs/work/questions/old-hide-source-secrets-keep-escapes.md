---
title: "Do secrets that Spread Rumors stored with escaped quotes get a data fix?"
checked: "Rulings (Spread Rumors, Secrets and hidden information) and the decisions list read: they fix how a new secret reads, not what happens to rows written before. The one precedent, the blank-asset backfill in the rulings, was explicitly skipped, so it is open."
---

Before this fix, a hide-source secret's default text was built with `%q`, so a typed `"` was stored
as `\"` and a line break as a literal `\n`. New secrets now store the rumor as typed, in curly marks
(`curlyQuote`). Secrets already in the database keep the old text, and the fix doesn't touch them.

**The choice:** leave old rows as they are, or run a one-off data fix over secrets whose text starts
"You were the source of the rumor: " or "<name> was the source of the rumor: " and unescape the
quoted part. A fix can't tell a typed backslash from an escape the old code added, so it would be
approximate for any rumor that had a backslash in it. Only a game whose rumor had a quote mark or a
line break shows the difference at all.

Per the owner's usual rule, no AI tool runs a data fix by hand; this would be a migration or a
script the owner runs.
