---
title: "A Profile notifications browser test fails now and then on a busy machine"
order: 80
---

`frontend/tests/e2e/profile_notifications_off.spec.ts:172` failed 5 of 72 repeats on #684's branch and 3 of 72 on `main`,
run under load on 2026-12-30. Each time it was at line 189: `held.length` stayed 0, so the request the test means to hold
was never caught. Nobody has looked into why. A player sees nothing wrong; a red run costs whoever is waiting on it.

**Done when** the cause is known and written in the fix, and 100 repeats under the same load pass.
