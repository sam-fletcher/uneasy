# `make pr-precheck N=<n>`: review-pr's mechanical pre-checks as one command

## What changed and why

- **`docs/work/pr_precheck.py`** prints the five mechanical checks of
  review-pr §2 as labelled sections: CI, up to date, public repo, tracker
  and e2e coverage. Coordinators kept rebuilding these as shell one-liners,
  and `gh pr checks` exits 8 while checks are pending, which broke `&&`
  chains. Pending CI is reported and never fails the run.
  - It reads the PR with `gh pr view --json` and `gh pr diff`, and counts
    `origin/main` commits with `git rev-list`. The tracker and e2e sections
    work from the diff's file headers, so a merged PR whose branch was
    deleted still reports correctly.
  - gh's stderr is captured apart, so its `hint: … gh event listen` lines
    never reach the report.
  - Exit status: 0 clean; 1 only for a personal absolute path in an added
    diff line, the PR body or a commit message; 2 when the PR cannot be read
    (gh or git failed or is missing). Every other hit is printed for the
    reviewer to read.
  - It sits next to `tracker.py`, because the repo has no scripts folder.
- **`docs/work/test_pr_precheck.py`** tests the pure parts: diff parsing and
  line numbers, tracker classification, route and component name mapping,
  the CI bucket rule, the public-repo hits, and the exit status on a saved
  fixture. `make test-tooling` runs it, and `check-fast` depends on it.
- **Makefile and `docs/DEVELOPMENT.md`:** the `pr-precheck` target (it
  requires `N`), and one line in the command list.
- **`.claude/skills/review-pr/SKILL.md` §2:** runs the script first. The
  mechanical bullets are now a pointer to its output. The judgement checks
  (the e2e Evidence, the PR body, commits, the tracker and hand-over note)
  are unchanged.

## How it was verified

- `make test-tooling`: 16 unit tests pass.
- Real PRs, run through `make pr-precheck N=<n>`:
  - #181 (merged, frontend changes): CI pass; the e2e section names specs
    for the components that have one and lists the rest as `NONE`.
  - #183 (merged, many frontend changes): the same, with the `NONE` list
    collapsed to one entry.
  - #187 (merged, server-side change, no frontend source): the e2e section
    reports no changed components; the tracker flags two item deletes and
    one edit of a question this branch did not create.
  - #188 (open, draft): CI pending. Section 1 reports pending, and the run
    exits 0.
- A dry run on a saved fixture with a personal absolute path in its PR body
  exits 1 and prints `FAIL`. The fixture was a throwaway file in the
  scratchpad, not a real PR.
- `make check-fast` is run on this branch as the last step before the PR;
  its result is in the PR body.
- Not run: no e2e spec and no integration suite. No product code changed.
  A pending check that later turns to fail is covered by the unit test,
  not by a live PR.

## Behaviour changes to look at before merging

- The tracker section marks a deleted item `finished item` when the note or
  commits name every significant word of its slug (notes name items by title,
  so a slug match alone would miss them). Any other delete, and every edit to
  an entry the branch did not create, is a FLAG for the reviewer to judge.
  Flags never fail the run.
- The e2e section matches by name. A component matches its file name as a
  whole word. A route file maps to its URL (`table/[id]` to `/table/`, a root
  page to a quoted `'/'`, `(group)` segments dropped). Generic basenames
  (`shared`, `plans`, `types`, ...) are listed for a hand check, not matched.
  Specs are read at the PR's head, so a spec the PR adds counts. `NONE` means
  no spec names the file; it does not mean the file is uncovered.
- Unit-test files (`*.test.ts`) are not listed; the count of skipped files
  is printed.

## Open questions for the owner

None. The exit-status rule is the brief's: only a personal path fails.

## Noticed, not fixed

- review-pr §2's tracker bullet still describes in prose what the script now
  flags. It could shrink to a pointer once the reviewers have used the
  script for a while.
- The e2e check follows names only. A component covered through a helper in
  `frontend/tests/e2e/helpers/` shows as `NONE` unless a spec names the
  component itself.
