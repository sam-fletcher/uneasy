---
title: "A liaison's \"prepared\" line shows twice in chat"
order: 329
---

Preparing a Clandestinely Liaise posts "alice prepared Clandestinely Liaise — a
secret meeting between …" at once (`announcePreparation`, handler/plans.go), and
the same line again when the delay reveal places it on a row (handler/reveals.go).
The comment in `EmitPlanPrepared` (handler/system_posts.go) says the line means
nothing until the row exists, but nothing holds the first one back. Seen on bob's
chat at 375px in a dev game. Make War takes the same two paths; not looked at.

Done when the table reads the line once, with a test that prepares, reveals and
counts it.
