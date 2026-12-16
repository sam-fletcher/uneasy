---
title: "Two browser tests read before their own requests have landed, and fail on a busy machine"
order: 351
---

Each failed once in a full run at a load average of 24, and passes alone. Each
fails every time when the request it races is held back, so the fault is the
test's and not the page's.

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
