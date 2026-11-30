---
title: "Should a log line keep the line breaks in the player's text?"
checked: "STYLE_GUIDE.md (Inline text, log body rules) and the private decisions and design principles read: nothing covers line breaks in log bodies. The chat's own messages already keep breaks (ChatPanel uses pre-wrap); log bodies collapse them to a space."
---

Some log lines quote a player's multi-line text: a decree amendment, a rumor or a treaty term.
The server writes the break as a real newline, but the chat collapses it to a space, so
“the duke dances badly / and he knows it” reads as one line. The old `%q` form showed the
break as a literal `\n`, which was worse. Chat messages keep their breaks. Text that ends in a
newline also renders with a stray space before its closing mark.

Should a log body keep line breaks in a player's own words, as chat messages do (a feed
change: the log body's white-space rule), or should it stay one line and say nothing of the
break? Until the owner rules, log bodies collapse breaks, as they did before the curly-quote
change.
