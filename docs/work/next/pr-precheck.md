---
title: "`make pr-precheck N=<n>`: review-pr's mechanical pre-checks as one command"
order: 67
---

**Why:** the coordinator rebuilt the same multi-command pre-check by hand for every PR it reviewed
(about 28 reviews in the 2026-11-30 coordinator session, per its retro). `gh pr checks` exits 8 while
checks are pending, which broke `&&` chains more than once, and each rewrite cost tokens and turns.

**What:** a script (Python, like `docs/work/tracker.py`, or shell)
behind `make pr-precheck N=<n>`, printing one labelled section per check of `review-pr` §2 that a
machine can do:

- **CI:** `gh pr checks <n>`, reported as pass, fail or pending. Pending is not an error.
- **Up to date:** after `git fetch origin`, the count of `origin/main` commits missing from the head
  branch.
- **Public repo:** hits for `_RULES`, `DESIGN_PRINCIPLES`, `adr/` and `/Users/` in the diff, the PR
  body and the commit messages, each printed with its line, for the coordinator to read. Exit
  non-zero only for `/Users/`, which is never fine.
- **Tracker:** the PR's added, edited and deleted files under `docs/work/`, flagging an edit to an
  item, question or note the branch didn't create.
- **E2e coverage:** for each changed `.svelte` or `.ts` file under `frontend/src`, the specs in
  `frontend/tests/e2e/` that mention its name, so the reviewer can check the PR's Evidence names
  them.

Then change `review-pr` §2 to run it first, and leave the judgement checks (body sections, commit
messages, Evidence) as they are.

**Done when** it runs against an open or recent PR with each section correct, a pending-CI PR doesn't
fail it, and `review-pr` points at it.
