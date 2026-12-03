---
title: "A player's words in a log line: curly marks on the last three, line breaks kept"
order: 63
---

Ruled 2026-12-03 (private DECISIONS, Chat and the action log): a player's own words in a log line are
quoted in curly marks and shown exactly as typed, line breaks kept, as chat shows them.

- **Three lines gain marks.** They fence the text with `fenceOnly` but draw no marks: the plan-prepared
  notes (`handler/system_posts.go`), the peace-proposal terms (`handler/plan_make_war_peace.go`) and the
  chronicler's notes (`handler/plan_chronicle_histories.go`). Switch them to the curly-quote helper the
  other player-word lines use (`handler/log_quotes.go`), so they stay fenced and never parsed.
- **Log bodies keep line breaks.** The chat's message body already uses `white-space: pre-wrap`; the log
  body collapses a newline to a space. Keep the break for a player's words in a log body.
- **Trim one newline at the very end** of a player's text before the closing mark, so no stray space or
  empty line sits before ”.

Check: the snapshot and log-body tests for the three lines, a multi-line decree amendment or rumor in the
feed at 375px, and that a typed `**x**` or `@@1|name@@` inside the marks still shows as typed.
