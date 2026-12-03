---
title: "When a request is both malformed and out of turn, should it answer 400 or 409?"
checked: "DESIGN_PRINCIPLES, RULINGS and DECISIONS searched for refusal order, error precedence and 400/409: none rules on it. The style guide covers visuals only. So it is open."
---

The routes fixed in #233 and #237 now decide inside one transaction under the plan's row lock, and read and
validate the request body (400) before the state guards (409 "not your turn / already done", 403) that now run
under the lock. Before, the state guards ran first. The only requests that see a difference are ones that are
both malformed and out of turn, which the UI never sends; a stale tab sends well-formed requests, so it still
gets its 409.

Keeping the old order would mean reading the plan twice (an unlocked read for the early refusals, then the locked
read that decides), which is the shape that hid these bugs. The new order is the simpler one and needs no ruling
unless the owner wants stale or hostile clients to see a particular code first.
