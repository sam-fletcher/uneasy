---
name: review-pr
description: The coordinator's review of a work session's draft PR before it goes to the owner — fast pre-checks, then separate reviews against the brief, the game rules and design principles, and the house rules, then send it back or mark it ready. Use when a work session reports its draft PR, or the owner asks for a PR to be reviewed.
---

# Reviewing a draft PR

The coordinator reviews every draft PR before the owner sees it. The owner
should receive PRs that do what was asked, follow the rules as written,
and break none of the house rules — so their review can focus on design
and feel.

## 1. Gather

- `gh pr view <n> --json title,body,headRefName,commits,files`. Read
  `gh pr diff <n>` only when reviewing inline (§3).
- **The brief** you gave the session (in this conversation, or the tracker
  item it came from). It's the spec this PR is judged against. If there is none — the
  owner asked you to review a PR from elsewhere — skip the Brief axis and
  say so in the review.
- **The PR body.** It is the session's whole record: the `pr` skill's
  template says which section holds what (verification detail sits in
  Evidence's `<details>` block; findings filed and open questions in For the
  owner).

## 2. Pre-checks

Run `make pr-precheck N=<n>` first. It prints the mechanical checks, one
labelled section each: CI, up to date, public repo, tracker, e2e
coverage (the specs that mention each changed component), and the new
question and item files the body names. Read every
section:

- **CI:** pending is not a failure; rerun later rather than sending it back.
  `none` means no run on the head commit at all: if it's still none a few
  minutes after the push, have the session push again before marking it
  ready.
- **Up to date:** any `origin/main` commits missing from the head branch
  send it back: the session rebases and re-runs its checks first. For a
  stacked PR, so do commits missing from the branch it targets. A stacked
  PR once passed review while the branch below had moved, and its merge
  build failed.
  **Not a PR into `main` that changes only Markdown under `docs/`.** It
  needs no rebase if it merges without a conflict, no missing commit changes
  a ruling or instruction it relies on, and `python3 scripts/check_docs.py`
  and `python3 docs/work/tracker.py --check` pass on a scratch copy of the
  merge (`git merge-tree --write-tree origin/main <head>`, then `git archive`
  that tree). The pre-check still prints its line. The rebase is there for
  code, where two changes can merge cleanly and still break each other.
- **Public repo:** a personal-path hit exits non-zero and is a must-fix. Read
  the other hits: a passing mention of a private file is the existing
  style; copied private text or a long rulebook passage is a must-fix.
- **Exit 2** means the PR could not be read (gh or git failed). Fix that
  and rerun; don't judge from a partial report.

Then the judgement checks:

- **The e2e specs covering what it touched were run.** CI runs no e2e.
  Check the PR's Evidence names the specs the e2e section lists. Each `NONE`
  entry is checked by hand (some files, like `/dev/styleguide`, have no
  spec). A session runs only those: you run the full browser suite once per
  batch of PRs, on the final combined code (it also runs nightly):
  `make pr-copy N="<n> <n>"`, then `make private-e2e SPEC=all` in the copy, in
  the background. No agent is needed, and it never holds up a PR.
- **PRs ready at the same time pass together.** When a second one is ready, run
  `make pr-combine N="<n> <n>"`: the fast checks on all of them merged. Two that
  each pass can fail together with no merge conflict (#583 linked to a file #584
  deleted, and `main` went red).
- **The PR body** has every `pr` skill section, with Evidence before and
  after, and says what wasn't verified.
- **Commits** follow the `commit` skill: logical, and real decisions carry
  their reason.
- **Tracker:** the item's file in `docs/work/next/` or `later/` is deleted
  or updated, each owner question and each finding that earns an item has its own
  file, For the owner names every one, and the PR edits no other entry's
  file (that would bring back the shared-file conflicts). Read its
  FLAG lines: an edit to another entry's file is fine only when this PR's
  own change made that entry false, and the review says so. A `finished
  item` line is the item the PR completes and needs no check; a delete
  flagged as an item is checked the same way as an edit.

**Done when:** every section has been read, each FLAG has a verdict, and
each NONE has been checked by hand.

## 3. Review on separate axes

Review on four axes, reported separately, because a PR can do exactly what
the brief asked and still get a rule wrong. Usage limits are a real cost (a
reviewer per axis once used 270–455K tokens a PR), so:

- **Small settled code builds: review inline.** Under about 150 lines with
  no logic change, the coordinator reads the diff and opens every screenshot
  itself, not a reviewer subagent (about 250K tokens, and no more found on
  such PRs). When a reviewer is going, don't read the diff first; check its
  must-fixes in the code (§5). Always send a reviewer, whatever the size, for
  a PR that changes what agents read as instructions (`CLAUDE.md`, a skill, an index README),
  removes or moves docs, writes copy that states game rules, or adds a check or
  changes what one catches (not an allow-list entry with its reason): the
  mistake is usually in a file the diff doesn't show or an input nobody tried,
  and the coordinator who wrote the brief shares its blind spot. §2 and §4
  still apply in full.
- **Default: one reviewer subagent covering all four axes,** on Opus at
  medium effort (`model: opus`, `effort: medium`).
- **Split in two** when the diff is over about 1,500 lines or writes copy
  that states game rules: Brief plus Rules and design on Opus (medium, or
  high for heavy rules work); House rules plus Correctness on Sonnet at
  high effort.
- **One reviewer per axis, only when the owner asks for it.** Never choose
  it yourself.
  - Brief on Opus at medium;
  - Rules and design on Opus at high;
  - House rules on Sonnet at high;
  - Correctness on Sonnet at high, or Opus when it covers concurrency. When
    both the server and the client change a lot, give Correctness one
    reviewer per half.

  Its one run (#281) cost about 780K tokens and found one must-fix, which
  the split would have caught.

Give each reviewer the diff command, the commit list and the axes' briefs
below, plus what to look hardest at for this PR. Tell it it is read-only:
it reads the branch with `git show origin/<branch>:<path>` and `git diff
origin/main...origin/<branch>`, and never checks a branch out in the main
checkout (the git guard refuses it; the dev containers serve that
checkout, and a reviewer once detached its HEAD). To run and break the code, it
makes its own copy with `make pr-copy N=<n>`, which prints the path: the PR merged
onto the latest `main`, with git, `node_modules` and `make` working in it
(`make private-e2e` too). It deletes the copy when it has finished. **Never a symlinked `node_modules`**: `make` can run
`npm ci`, which once emptied the main checkout's through a link. Ask for under 600 words,
per axis, sorting findings into **must fix** and **judgement call** by the bar
below, with each one's level and whether `main` does it too.

**The bar.** Give it to every reviewer, with the levels (everyday,
occasional, rare) from [docs/work/README.md](../../../docs/work/README.md),
"How likely a fault is". A finding is a **must fix** when:

- the PR misses its brief, or breaks a game rule, a ruling, or a house or
  public-repo rule;
- it leaks a secret (as that file's "What earns an item" defines it), at any
  level;
- at the everyday or occasional level, it loses or wrongly changes something (a
  move, typed words), leaves a game stuck, or is otherwise worse than `main`
  in a way a player would notice;
- a fix has neither a test that fails without it nor a stated reason it can't
  have one, or a check the PR adds or changes passes on what it claims to catch,
  written as someone might by accident;
- text it adds or changes is false (a comment, a doc, copy), or contradicts
  another instruction.

Everything else is a **judgement call**: a rare fault, unless the PR makes it
everyday or occasional, and a fault `main` already has, unless the PR claims to
fix it. A judgement call alone never sends a PR back; §5 says where each goes
(owner, 2026-12-17).

**Brief.** Pass it the brief. "What the brief asked for that is missing or
partial; what the diff does that wasn't asked for (scope creep — the
session should have noted it, not fixed it); what looks done but done
wrong. Quote the brief for each."

**Rules and design.** Pass it the paths: the private rules files for each
plan or phase the diff touches, the rulebook (read pages as images with
the render script; the book is the final word where files disagree), the
READMEs of `docs/design-principles/`, `docs/rulings/` and `docs/decisions/`
(each says which file covers what), which together hold the owner's past
rulings — without them the reviewer will flag a ruled deviation as a
mistake. "Where does the change
depart from the rules as written, or simplify them? Where did the session
interpret a rule the owner hasn't ruled on, or stretch a ruling past the
case it names? Which design principles apply,
and does the change follow them? Cite the page or principle." Its findings
quote private material, so they stay in this conversation.

**House rules.** Pass it the `work-session` §3 list, `docs/STYLE_GUIDE.md`
and the `docs/style/` files its pointers name for UI changes, and this
smell list. "Check every house rule against the diff. Is each fix pinned by a test that would fail without it? Flag these
smells as judgement calls, never must-fixes: a name that doesn't say what
it holds; the same logic in two places; a function reaching into another
type's data more than its own; the same few parameters always travelling
together; the same `switch` on the same type in several places; one change
forcing edits across many files; flexibility nobody asked for. Except
one, which is a must-fix: a game rule or number computed on both the server
and the client. The server computes; the client draws what it's sent."

The exception is there because the Prologue's scoring was written in Go and
in TypeScript, passed as a quiet note, and turned a change of three values
into about 1,100 lines.

**Correctness.** When the diff changes Go or Svelte logic, read every hunk
and its enclosing function: wrong conditions, state lost when a component
unmounts, effects on the wrong dependency, callers broken by a changed
shape, and what a tab left open on old code does with the new server.
For a new check, guard or limit (a test helper, a hook, a ratchet, a
script's verdict): is it shown failing on empty input and on a real
violation? Then try to get past it: write the violation several other ways in a
scratchpad copy, and check that its comment and docs claim no more than it
catches. Four tooling PRs in one week passed on input that should have failed,
and trying this on #489 and #490 found all four of their must-fixes.

## 4. Check the evidence

Compare the Evidence section with the verification bar in `work-session`
§4. A UI change needs 375px before/after screenshots of each screen that
changed (`pr`'s Evidence says which; a watcher's copy only where it draws
from the real viewer, or in preparation); a
fix needs its test shown failing without it. If a claim looks doubtful,
re-run that one cheap check yourself against the branch (`test-worktree`).

`make pr-shots N=<n>` downloads every image in the body into a new folder,
names each by its alt text, and marks byte-identical pairs. Open each
file with Read. A pair marked identical needs only one look, to confirm
that's expected.

**For each before/after screenshot pair, write one line on what differs.**
Anything removed, flattened or newly plain (a staged reveal turned into a
list, a drawn control turned into a browser default) is a question for the
owner, not a pass, even when the after matches the style guide. Matching
the guide isn't the same as being unchanged: two redesign regressions
reached `main` that way.

## 5. Decide

Report the axes **side by side**, not merged into one ranking, then:

- **Check each must-fix before sending it.** One grep or read of the code
  confirms the reviewer's claim. A reviewer once claimed a watcher problem
  in a round that has no watcher, and the session spent a round trip
  disproving it.
- **A must-fix in the third read, in the same mechanism earlier rounds fixed** →
  don't send it back as one more fix. The approach is probably wrong, not the
  details: ask the session for a simpler one first (`coordinate` §3, "The
  approach first"). #508's fourth round replaced four special cases with one
  value.
- **Any must-fix** → send the findings to the work session that wrote it, and
  only those judgement calls that are worth another read,
  paraphrasing anything private: `SendMessage` to the session id you got
  when you started it. Its context survives its final report. It fixes,
  tidies its history, force-pushes and reports back; then the next bullet.
- **A fix that changes how something works goes back to an independent
  reviewer, every time** (owner, 2026-12-15), whoever found the fault and
  however late the round. `SendMessage` the same reviewer, whose context
  survives too, with the diff since the head it read, what the fix claims,
  and the ways it might fail. Ask about that diff and what it could break, not
  for another sweep of the whole PR. (No reviewer yet, or it can't be resumed: start
  one on that diff.) Read alone only what can't change behaviour: wording,
  docs, comments and added tests that §3 wouldn't send to a reviewer,
  import-only conflicts, and a rebase `git range-diff` shows unchanged. Any
  other conflict in product code counts as a change, whoever resolved it. The
  PR isn't ready until a reviewer has read its last behaviour change. The
  reason: you asked for the fix, so you share its blind spot (#507, #509,
  #510).
- **Questions only the owner can answer** → the PR's *For the owner*
  section and a file in `docs/work/questions/`.
- **Clean, or judgement calls only** → post a short review on the PR, rerun
  the pre-checks, and only then mark it ready:

  ```bash
  gh pr comment <n> --body-file <scratchpad>/review.md
  make pr-precheck N=<n>
  gh pr ready <n>
  ```

  The comment has its own line, `Independent read: <sha>` (the last commit the
  reviewer read) or `Independent read: none needed (<reason>)`, only for a PR
  §3 reviews inline or changes this section lets you read alone. The rerun
  flags code changed since that commit.

  The comment is public: per axis, one line on what was checked and the
  verdict, plus every judgement call, a line each, those worth the owner's eye
  first. One that earns an item ([docs/work/README.md](../../../docs/work/README.md),
  "What earns an item") is filed by the session if the PR is going back anyway,
  and otherwise by you, in your next setup PR; the line names the file. Paraphrase
  rules findings; never cite the private files. (GitHub won't let the
  account that opened a PR approve it, and every session uses the owner's
  account, so a comment stands in for an approval.)

Tell the owner the PR is ready, with its URL. If the diff is far bigger
than the change sounded when the owner asked for it, say why in a line
(where the lines went: tests, a migration, a value written in several
places). The owner shouldn't have to ask.
