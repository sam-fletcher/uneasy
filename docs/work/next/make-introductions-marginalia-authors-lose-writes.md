---
title: "Make Introductions: on a mar, authors writing their newcomers' marginalia at once can lose each other"
order: 73
---

Found in review of the plan-write-races session (`notes/plan-write-races-02cd68.md`), by reading; not reproduced.

On a mar each introduced peer's outcome carries its own `AuthorPlayerID`, so several players can be
writing a marginalia at the same time. `introductionsMarginaliaHandler`
(`handler/plan_make_introductions.go`) reads the plan's `resolution_data` before its transaction, checks
`out.Done`, then inside the transaction materialises the peer and saves the whole blob. Two authors
at once both save from the same copy, so one author's `Done` flag and `MIArrival` entry are lost
while their peer was created: that outcome still reads as unwritten (the peer is stuck on the table's
waiting list, or a retry materialises it a second time).

**The fix:** the shape used for `join-council` (this session): `LockPlanForUpdate` as the first statement of
the existing transaction, then read the outcome, check `Done` and the author, and save from the locked row;
the log, the row-state broadcast and `autoCompleteIfDone` stay after the commit.

**Done when:** an integration test has two authors write their marginalia at once (fresh game per round) and
both arrivals are recorded; it fails on `main`.
