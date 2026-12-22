---
title: "Which Events log lines wear the demand's red hand?"
checked: "Read the ruling 'A demand on someone else's plan' (the hand is red wherever it appears, the Events log included), Colour, log-marks.md and markForCode in chatFeed.ts. The ruling fixes the hand's colour, not which lines carry it; no file says."
---

The hand is built to stay red in the Events log, including on an important line (`DemandHandMark`,
drawn in `ChatPanel`'s mark slot for the `demand` family, with a render test). But no log line
reaches it today: the server posts a demand's lines under `plan.make_demands` and the At-sol's-demand
steps under the plan's own code, so they wear the plan's flag, and `markForCode` maps only a
`demand.*` code to the hand, which is broadcast as an event and never posted.

Which lines should wear the hand? War's `plan.make_war` is the model (every line a war posts wears the
barbute, by code override). The candidates: only the Make Demands plan's own lines (the draft picks, the
draft summary), those and the lines a stand-in's step posts ("At sol's demand, …"), or neither (the hand
stays the plan's mark on the finished line and the who-line). The second changes a line that today reads
as the plan's own step.
