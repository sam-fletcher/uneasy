---
title: "A log line that carries a player's words without quote marks still parses them"
order: 79
---

`curlyQuote` (`handler/log_quotes.go`) now fences a quote so the chat shows it as typed. A few log
lines carry a player's free text with no quote marks at all, so they are not fenced and a typed `**x**`
or `@@1|name@@` in them still renders as an asset or a name:

- the default plan-prepared line in `EmitPlanPrepared` (`handler/system_posts.go`): `… prepared <plan>: <notes>`;
- any other line found by reading the post builders for a `%s` that holds typed text.

**Done when:** each such line is either quoted with `curlyQuote` (if the owner wants curly marks there) or
fenced without marks, and a test per line shows a typed `**x**` stays as typed. The first is a wording
change on a line players read, so ask the owner which they want; fencing alone changes nothing visible.
