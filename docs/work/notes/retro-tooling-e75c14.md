# Retro tooling: fixes from the four Prologue rounds retros

Branch `claude/retro-tooling-e75c14`. Brief: land the tooling friction the four
Prologue-rounds sessions each hit, on `main`, before the cleanup sessions use it.
Each item is its own commit.

## What changed and why

| Item | What | Why |
|---|---|---|
| 1 | `scripts/pr_images.py <pr> <body> <image>...` | Attaching screenshots was hand work per PR, and `gh --attach` sometimes rewrites placeholders in place and sometimes appends the uploads. The script handles both (and a mix), links each image to its full-size URL, drops an appended block, and fails loudly. A bad path or placeholder is caught before anything uploads; a failure after the upload leaves the PR's body as gh left it (placeholders, maybe an appended block), says so, and a rerun fixes it. `pr` skill points at it and keeps #408's equal-width table. HTML-table cells (`href="./a.png"`) are placeholders too. |
| 2 | `make bite FILE= FROM= TO= TEST=` (`scripts/bite.py`) | BSD `sed -i` silently did nothing twice. Literal swap, refuses unless FROM occurs once, runs TEST first on the unbroken file and refuses unless it passes there (a missing command or syntax error can't pass for proof), restores the file before it stops the test, always (failure, SIGINT/SIGTERM/SIGHUP), and keeps `$` in FROM/TO/TEST intact through make. Exits 0 when the test fails only on the broken file. `work-session` §4 points at it. |
| 3 | `shot.mjs --viewport-only` | Line 144 always took the full page. |
| 4 | `frontend/src/lib/testing/html.ts` | 21 component tests defined their own `text`/`words`; they had drifted (trim or not, tag to space or nothing). One `text(html, { tags, trim })`. |
| 5 | `coordinate` | Rebase recipe ends in the branch and asserts `git branch --show-current`; sweep for UI a removed mechanic leaves behind; "two at once" covers a tap while a request is in flight. |
| 6 | `work-session` | Echo-between-two-taps test lives in a `lib/*.ts` module; race tests assert only the invariant (`coordinate` points at it); the race-invariant rule sits with the tap-race rule in §3; stacked work rebases and runs `make check-fast` before every push (§6). |
| 7 | `test-worktree` | `make test-integration-run RUN= PKG=` with a private `TEST_DATABASE_URL`; full suite once at the end. |
| 8 | `commit` | `git diff --cached --stat` before each commit; add commits, don't rewrite, when another branch is built on yours. |
| 9 | `make pr-precheck` section 6 | The note's "Open questions" must say "None" or name files in `docs/work/questions/` on the PR's branch. FLAG lines otherwise. |
| 10 | `docs/DEVELOPMENT.md` | A rule computed in Go and TypeScript shares one JSON case file in `game/testdata/`. Also lists `make bite` and `--viewport-only`. |

No item was skipped. None of the files this PR touches is on
`git diff --name-only origin/main origin/claude/prologue-rounds` (checked at
the start; that list includes `docs/STYLE_GUIDE.md` and
`frontend/src/lib/README.md`, which I did not edit).

### Item 4: which tests moved, which didn't

Moved onto `text()`: lobbyShakeupEnd, retinuePieces, StepHeading, DifficultyList,
PlanDifficulty, MakeMarPicker, rollCopy, sceneSetupCopy, shakeUpCopy,
ReactControls (its `<br>` step is subsumed: any tag becomes a space), and, with
`{ trim: false }`, SceneDetailsPanel and chatFeed.render; with `{ tags: '' }`,
subHeadings, planPanelsB, prepMirror (plus its `&#39;` step); with
`{ tags: '', trim: false }`, BreakPicker, ExchangeCourtiers, SeekAnswers,
SpreadRumorsPanel and TargetPlanDemandOverlay. HelpContent keeps its punctuation
tidy on top.

Left alone: `prologueCopy` and `prologueScreens` (on the Prologue list); the
`createRawSnippet` helpers named `text` (chatFeed.render, disclosure, pieces,
retinuePieces:258); `planRows` and `buffets` (`text` is a different function);
`shell.test.ts` and `steps.test.ts:112` (`<[^>]*>` also matches `<>`, and
shell does not collapse whitespace); `ChoicesApplied` (strips comments only);
`namesInStrings*` (built on a local `clean()`).
There is no `words()` export: it would be the same function (knip reports a
duplicate export), so four files import `text as words`.

## How it was verified

- `make check-fast`: see the PR for the final run.
- New tests: `scripts/test_bite.py` (19, including through `make`), `scripts/test_pr_images.py` (24),
  `docs/work/test_pr_precheck.py` (+8 in `OpenQuestions`), and
  `frontend/src/lib/testing/html.test.ts` (5), all in `make check-fast`.
- **Each bites**, shown with `make bite` on this branch (test failing with the fix removed):
  - `pr_precheck.py` `if name in question_files:` → `if True:`: 2 fail
    (`test_a_named_file_missing_from_the_branch_is_flagged`, `test_the_report_has_the_section`).
  - `pr_precheck.py` the "None" check → `if False:`: 2 fail (`test_none_is_clean`, …).
  - `bite.py` restore line → `pass`: several fail (restores after a bite, on SIGTERM, on a second signal, …).
  - `bite.py` `if count != 1:` → `if count < 1:`: `test_two_matches` fails.
  - `pr_images.py` the shape match → `None`: 5 fail (alt text containing the next segment's characters ended the span too soon).
  - `pr_images.py` the appended-count check → `if False:`: 2 fail.
  - `html.ts` tag replacement → `''`: "keeps adjacent elements apart" fails.
- `--viewport-only`: by hand, against a local page 3000px tall: 375×812 with the flag, full height without.
- `pr_images.py`: the pure rewrite is unit-tested; the real `gh pr edit --attach` call was
  exercised once on this PR's own body with a throwaway image (see the PR).
- Not run: `make test-integration` and e2e (no Go or app code changed).

## Behaviour changes to look at before merging

- `pr` skill step 3 no longer passes `--attach` to `gh pr create`; screenshots go through
  `pr_images.py` after the PR exists.
- `make pr-precheck` has a section 6. An older note whose "Open questions" is prose with no
  backticked file name is flagged: that is the intent, but expect some FLAGs on PRs written
  before this.
- `make test-tooling` runs two more Python files.

## Open questions for the owner

None.

## Noticed, not fixed

- `frontend/src/lib/README.md` (on the Prologue list) doesn't mention the new `testing/`
  folder. Add a line after the Prologue PR merges.
- `game/testdata/` does not exist on `main`; the Prologue ranking work creates it. The new
  DEVELOPMENT.md paragraph names it as the convention.
- System Python is 3.9 (macOS), so the scripts avoid `zip(strict=)`; ruff's B905 is silenced
  with a comment where it matters. If `make` ever pins a newer Python, drop the `noqa`s.
- Recommended, out of scope: an ESLint `no-restricted-syntax` rule against a test-local
  `const text = (html) => html.replace(...)`, which would stop the copies coming back (the
  owner decides on lint rules); and the e2e allow-list rework named in the brief.
