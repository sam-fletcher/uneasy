---
title: "A red nightly e2e night needs someone to act on it the same day"
order: 220
---

The nightly e2e run (`e2e-nightly.yml`) runs the whole Playwright suite on
`main` every night and files one issue, "Nightly e2e run failed on main", when
it goes red. It has done its job: the 2026-11-30 run caught the four specs that
broke when #154 and #156 merged (`sheet_swipe`, three chip tests in
`styleguide`). But nothing acts on the issue. It has been red on 2026-11-27,
28, 29 and 30 (`checkbox.spec.ts` surrender on the first three nights), and
issue #131 has four comments and no fix. The PR gate does not run e2e, by
design (owner, 2026-11-26), so a red night is the only place a stale spec
shows up.

Done when: a red nightly reaches a session or the owner on the morning it
goes red, by a route the owner picks. Options to choose between: the
coordinator reads open `nightly-e2e` issues when it starts (`make tracker`
could print them, since it already reads the repo's files); or the report job
also posts to a place the owner reads. Not a gate on every PR: that was ruled
out.

Also: PRs #154 and #156 both merged with e2e specs their change touched not
run ("Not run: … e2e specs" in #154's body). `work-session` §4 says to run the
spec covering what you touched; the review did not check that it was done.
