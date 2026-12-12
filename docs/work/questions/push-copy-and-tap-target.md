---
title: "Do the reminder pushes' words, and the profile as a multi-table push's tap target, stand?"
checked: "DECISIONS: Notifications > The reminder design (each reminder says how long and who, you're the last one from the third when true, never chat or game text; one push lists every table) and Setting a scene (the scene push's title is ruled). Chat and the action log > Pings (never quote the message). Design principles, rulings and style guide say nothing about push wording or where a push opens. No other words and no tap target are ruled."
---

The words are in `handler/push_wording.go`; the tests in `handler/push_wording_test.go` show each case. One table, by
reminder:

| # | Title | Body |
|---|---|---|
| 1 | Uneasy — your move | Waiting on you for an hour at the table with otto and wren |
| 2 | Uneasy — still your move | Waiting on you for 10 hours at the table with otto and wren |
| 3 | Uneasy — still your move | Waiting on you for a day at the table with otto and wren. You're the last one |
| 5 | Uneasy — last reminder | Waiting on you for 7 days at the table with otto and wren. This is the last reminder for this move |

Two tables: *Uneasy — your move at 2 tables* / *Waiting a day with otto · an hour with mae*. A push sent only for a ping
keeps the ping's title and ends *Your move too: 3 hours with mae*.

Tapping a push about one table opens that table. One about several opens the profile, which lists them.
