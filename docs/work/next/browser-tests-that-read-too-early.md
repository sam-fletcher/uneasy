---
title: "Browser tests that race their own requests, and fail now and then"
order: 351
---

Each failed once in a longer run and passes alone. The fault is the test's and
not the page's: the first two fail every time when the request they race is held
back.

- `make_introductions.spec.ts` "mar: a broken journey arrives torn and a delayed
  peer is rescheduled": it polls Lady Ashby's owner, which is already true, then
  reads the plans while "Resolve peer" may still be in flight. Wait for that
  request's answer first. (Reproduce: delay the page's POSTs to `/api/plans/**`
  by 1.5s.)
- `make_war.spec.ts` "cost of battle: the row moving on takes an outsider's pick
  …": `toHaveCount(0)` passes as soon as the second payment's row state lands,
  while the war list read it triggered is still out. That answer can then land
  after `advanceTo`'s row state and clear the step, and `/api/dev/advance-row`
  sends nothing that reads the wars again (a real row change does). Wait for the
  `/wars` answer before advancing. (Reproduce: delay `/wars` by 1.5s after the
  first payment's, and wait 2.5s after `advanceTo`; the same on `main`.)
- `make_war.spec.ts` "a read of the war that fails after the page's later war
  went up…": once, `route.fetch: Request context disposed` from the test's own
  `war-state` route, on a read still out as the test closed (20 passes of 20 on
  rerun). Catch that fetch, or `unrouteAll` before the test ends.
