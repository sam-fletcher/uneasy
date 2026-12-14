---
title: "Record why the e2e suite runs on one worker, or run more"
order: 317
---

`frontend/playwright.config.ts` sets `workers: 1` and `fullyParallel: false`,
and nothing says why: both have been there since the config was first added
(`dbb60a97`), with no reason in its message. The nightly Playwright step takes
about 8 to 12 minutes, so the setting costs real time.

What is known: every spec seeds its own game, and parallel seeds of the same
cast (alice, bob, …) are safe since `94cc70e6`, whose message reports a run at
six workers. What isn't: whether specs share anything else (the one
`uneasy_test` database, timing on a busy server, a global such as a dev route
that touches every game).

Done when either `playwright.config.ts` says in a comment why it stays at one
worker, or the suite runs on more and the nightly stays green for a week.
