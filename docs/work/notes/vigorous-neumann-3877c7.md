# Hand-over: pr-precheck reads PRs over 300 files

## What changed and why

`make pr-precheck N=<n>` read the PR diff with `gh pr diff`. GitHub's diff API
refuses a diff of more than 300 files (HTTP 406, `PullRequest.diff too_large`),
so the precheck exited 2 with no report. PR #322 (420 files) hit it, and the
dependency refresh's Prettier PR (about 570 files) would too.

- `docs/work/pr_precheck.py`:
  - `pr_diff(data)` keeps `gh pr diff` as the normal path. Only when its error
    contains `too_large` or `maximum number of files` does it read the same range
    from git: `git diff -M --no-color --no-ext-diff --src-prefix=a/ --dst-prefix=b/`.
  - An open PR diffs `origin/<base>...<head oid>`.
  - A merged PR diffs `<merge commit>^1...<head oid>`. The three-dot form against
    the current base would be empty, because the base now contains the head.
    The merge commit's first parent is the base as it was before the merge. The
    merge commit comes from `mergeCommit` in `gh pr view`, which `VIEW_FIELDS`
    now asks for.
  - Any other `gh pr diff` failure still raises `PrecheckError`, as before.
  - `gather()` now reads the diff after the fetch, because the git fallback
    needs the head commit. The fetch of `refs/pull/<n>/head` runs first when the
    head is missing.
  - `render()` prints one line under the header when the local diff was used,
    saying why and which range was diffed.
- `docs/work/test_pr_precheck.py`: a `PrDiff` class with six tests. The
  too-large fallback is taken on an open PR and on a merged PR (checking the
  git range). A merged PR with no merge commit is an error. Any other gh error
  is an error and git is not asked. The `git diff` output parses with
  `diff_files` and `added_lines` the same as gh's (a real temporary repo with a
  rename and a new file). The report shows the note.

The `--src-prefix`/`--dst-prefix` flags are not in the brief. They make the
`a/` and `b/` headers hold even when the user's git config sets `diff.noprefix`.

## How it was verified

- Before the fix: the new `PrDiff` tests failed (5 errors on the missing
  `pr_diff`, and the report-line test failed). After the fix all 46 tests in
  `test_pr_precheck.py` pass.
- `make pr-precheck N=322` against this branch's code (#322 still open, 420
  files): it printed every section. The fallback line reads
  `local diff: gh pr diff refused a diff of more than 300 files (GitHub's limit); read from git as origin/main...11d5aba`.
  Its tracker section shows one flag, which is the reviewer's to judge:
  `docs/work/next/deps-sveltekit-3-cleanup.md` was edited.
- The merged path, against real git: for #319 (merged, under 300 files, so
  `gh pr diff` answers and the fallback itself did not run), the git range
  `4ac2d97^1...7ee6392` gives the same `diff_files` and `added_lines` as
  `gh pr diff 319`.
- Not run: the fallback end-to-end on a merged PR of more than 300 files (no
  such PR exists yet). The merged-path check above reproduces the git command
  the fallback builds, not the `gh` refusal itself.
- `make check-fast` passed on this branch's code: `test-tooling` ran 46 precheck
  tests and 11 database-guard tests, all OK, and ruff over `docs/work` passed.
- Not run: `make test-integration` and the e2e suite. The change is confined to
  `docs/work/` tooling, which neither suite touches.

## Behaviour changes to look at before merging

- `gather()` reads the diff after the fetch instead of before. The only effect
  is on the order of the calls; a failing `gh pr diff` now stops the run after
  the fetch.
- For a merged PR too large for gh, the fallback diffs from the merge commit's
  first parent. That is the base for a merge commit and for a squash merge. A
  rebase-merge comes out right too: the first parent of the last rebased commit
  is a copy of the branch's commits, so the merge base of it and the original
  head is still the fork point, and the three-dot range holds.
- The fallback diffs local `origin/<base>`. The three-dot form uses the merge
  base, so the base moving on after the fetch does not change the result.

## Open questions for the owner

None.

## Noticed, not fixed

- `docs/work/notes/README.md` says a note is "named after its worktree
  folder". The `work-session` skill says the last part of the branch name, and
  the folder name can be reused. This note follows the skill. Worth aligning the
  README with the skill.
- GitHub's `baseRefOid` is not one consistent base for merged PRs. On #319 it
  was the fork point; on #320 it was main's tip at merge time, the merge
  commit's first parent. Either gives the same diff, because the three-dot form
  takes the merge base. The fallback uses `mergeCommit^1` rather than that
  field, so it doesn't depend on what GitHub means by it.
