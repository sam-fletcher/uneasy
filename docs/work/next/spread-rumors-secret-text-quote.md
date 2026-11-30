---
title: "Spread Rumors' secret text is built with %q, so the stored secret keeps escapes"
order: 76
---

When a Spread Rumors plan hides the source, the secret's text is built from the rumor with `%q`
(`plan_spread_rumors_routes.go`, ~1137 for the preparer's own rumor and ~1140 when a Make Demands
winner wrote it). That text is stored in the database as the secret, so a typed `"` is kept as `\"`
and a line break as a literal `\n`, for good. The house style for a player's own words is curly marks
with the text as typed.

**Fix:** use `curlyQuote` (`handler/log_quotes.go`), the helper the action log now uses (#166). A
secret stored before the fix keeps its old text; the owner decides whether existing rows get a data
fix.

**Done when:** a new secret for a rumor with a typed `"` and a line break stores curly marks as typed,
and a test covers both.
