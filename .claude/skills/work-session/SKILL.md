---
name: work-session
description: The working agreement for a session doing one piece of work in its own worktree. Use at the start of any implementation task in this repo, and again before reporting it done.
---

# Doing one piece of work

## 0. Check your environment first

Before anything else, confirm all four. If any fails, **stop and tell the
owner** — don't work around it, because the missing context is exactly what
keeps the work faithful to the game and the owner's rulings.

1. A memory index (`MEMORY.md`) is loaded in your context.
2. You can read the private rules (the private CLAUDE.md, loaded from the
   folder above the main checkout, gives the path).
3. `git branch --show-current` is your own branch, not `main`, and `pwd` is
   your worktree.
4. Your branch starts from the latest `main`. The start-up hook
   fast-forwards a branch with no commits; if it says yours is behind,
   `git rebase origin/main` before you build.

## 1. Read before you build

- `CLAUDE.md`, [docs/work/README.md](../../../docs/work/README.md) and the
  item file your brief came from in `docs/work/next/` or `later/`.
- **Search the tracker for your topic** before you design anything:
  `git grep -n -i <word> -- docs/work/{next,later,questions}`, with a word or
  two from your brief. An item may already design your fix, or a question may
  hold it for the owner. Then search PRs for your item's file name
  (`gh pr list --state all --search <slug>`): a later case of the same cause is
  noted in the PR that found it, not filed twice.
- The design principles
  ([docs/design-principles/](../../../docs/design-principles/README.md))
  before any design call. Decisions the owner has already ruled on aren't
  yours to re-open — check the principles, the rulings
  ([docs/rulings/](../../../docs/rulings/README.md)) and the decisions
  ([docs/decisions/](../../../docs/decisions/README.md)) before proposing
  one.
- The rulings file for the plan or phase you're touching.
- The **"Recurring bug shapes"** list
  ([docs/decisions/recurring-bug-shapes.md](../../../docs/decisions/recurring-bug-shapes.md)):
  the mistakes reviews keep finding. It says which of its files to read; check
  your change against each of those before you report.
- The rules for the plan or phase you're touching. **Ambiguous rule → read
  the rulebook page first** (the book is the final word over the rules
  files), **then ask the owner** (the `grilling` skill). Don't pick an
  interpretation and build it.
- **Fixing a bug** whose cause isn't obvious from one read: follow the
  `diagnosing-bugs` skill before changing code.
- **Your brief asks for the approach first:** before any product code, write
  under 40 lines: the rule your change follows, in a sentence; where it lives;
  each order or overlap it must survive; which existing helper it uses, and
  which it replaces. Then message the coordinator and stop until you hear back.
- **Code that looks wrong or odd** may be deliberate. Read its history
  (`git log --format='%h %s%n%b' -- <file>`, or `git blame` on the lines)
  before changing it.

## 2. Stay in scope

Change only what your brief covers. Another session may be editing other
files right now. If you find something wrong outside your scope, don't fix
it: file it as §5 says.

**Don't start sessions.** Work fans out one level, from the coordinator.

## 3. House rules most often broken

Each has burned this project before; the recurring bug shapes (§1) and the
comments at the code have the detail.

- **Rules fidelity:** implement the plan's rules as written, not simplified.
  **When you change what the app says or does about a rule** (new copy that
  states a rule, or a rule's behaviour), put a comment naming its source (a
  rulebook page or a ruling) beside it, and check the server's validation
  for the same action agrees. Rewording existing copy without changing what
  it means doesn't need this.
- **Who acts and who receives:** any line naming who decides or who gets
  something must read right with a Make Demands perform-steps stand-in (who
  makes the preparer's choices; never "you" for the preparer) and a
  keep-assets winner (who receives what the plan would give the preparer).
  To name the decider or the recipient, use `planActors(plan, plans)` in
  `plans/shared.ts` (`deciderID`, `recipientID`; it mirrors the server's
  `actsForPreparer` and `AssetRecipientForPlan`), not `demandWinnersFromPlan`
  or a bare `preparer_id` check. Whose roll or whose assets a line is about
  still rightly reads `preparer_id`. Render the line from every seat with
  `plans/standInFixture.ts` (`withDemand`, `SEATS`); `plans/standInLines.test.ts`
  has the existing cases to add to.
- **Every state change posts to the action log**, including purely narrative
  effects. Raw effect helpers broadcast a WebSocket event but post nothing —
  pair them with an emitter (`handler/log_coverage_test.go` guards this
  statically; the integration harnesses also fail any request that changes the
  board and posts nothing). Anchor posts with `logRow(game)`.
- **Who must act:** a new wait must be wired into `ComputeRowState`,
  `ResolvingWaitees` and `frontend/src/lib/waitingOn.ts`. `ResolvingWaitees`
  *replaces* the generic "the preparer acts" case, so it must name exactly the
  players the server will let act now, and only for the step in front: the
  game waits on one step at a time.
- **A control tapped repeatedly while its request is in flight** needs a test
  that delivers the server's own echo between two taps. Put that logic in a
  plain `lib/*.ts` module whose inputs are the request and the echo, never the
  view: component tests can only render, so a race in a view goes untested (for
  example `lib/toneWrites.ts`, a tone tile tapped several times while its writes
  are in flight).
  A race test asserts only the invariant, never which order happened: that is
  flaky on a slow runner. Pin each order with its own deterministic test.
- **Server-authoritative sub-flows:** done-state lives in `resolution_data`
  behind a backend guard, never in client-local `$state`.
- **Hidden information:** secret text never reaches the action log or a
  response another player can read. When the fiction hides what the players
  already know, log both levels.
- **Prepare-time references** (asset or player ids) must be re-validated at
  resolve time — the board changes in the rows between.
- **Mobile first:** design and check at 375px; tap targets ≥ 44px; colour
  only through the tokens in `app.css`.

## 4. Verify

All of these, against **your** code (the `test-worktree` skill shows how).

**Tests to write:** one per behaviour that could plausibly break, at the
cheapest level that shows it (unit, then integration, then browser). Vary
viewport, player or delay only when each variant can fail separately. When a
review round adds tests, drop those they replace. More test lines than product
lines needs a sentence in the PR saying why.

1. `make -k check-fast` (`-k` goes on past a failure, so one run shows more of them).
2. `make test-integration` on a **private** database, never `uneasy_test`.
3. **Prove each new test bites:** undo the fix, watch the test fail, restore,
   with `make bite` (the Makefile shows its use). Not a hand-rolled `sed -i`,
   which on macOS has silently done nothing. A test for a
   wording ruling (a word players must never see) checks the rendered text,
   never the source file, or a build renames code to get past it.

   **A new check, guard or limit** (a lint rule, a source scan, a hook): give
   it empty input, then write the violation each way a later session might by
   accident (another syntax, through a JOIN or a helper, a method passed as a
   value). Each one fails, or the check's comment names it as not covered.

   **A new "is not there" check** in a browser spec (`toHaveCount(0)`,
   `not.toBeVisible`) is a test of its own, even inside a longer one: see that
   line, or the wait added for it, fail. For a thing that goes, hold back the
   answer that removes it; for a thing that must never show, make it appear
   late. One breakage can cover checks behind the same wait; a check that only
   sets the scene before the action needs none. `docs/development/e2e-tests.md`,
   "Waiting in a spec", says how to write one that can fail. In December 2026,
   112 of the 760 read could pass for nothing, some of them guarding hidden
   information.
4. **UI changes:** look at 375px, before and after, at each screen that
   changed: the actor's, and any other player's own live screen (the
   `drive-plan` skill). A watcher's copy is drawn from the actor's screen
   mechanically (`copyContext` and the copy's grey), so it needs a look only
   where it draws from the real viewer: their own move or settled part below
   the copy, and hidden information (secrets, stakes, votes). That holds in
   every phase: plan resolution, preparation and the Refresh row (PlanPanel's
   `screenCopyOf`), scene setup and the Shake-Up.
5. **e2e:** run the specs covering what you touched (`test-worktree`), new ones first.
   The full suite is the coordinator's: once per batch of PRs, and nightly.
6. **Changing a written rule** (in `CLAUDE.md`, a skill, a doc or a ruling):
   search the whole repo for other places that state the old one, in other
   words as well as the ones you changed. Fix each one your change makes false:
   that's in scope, dated history aside. List the searches in the PR's
   Evidence.

Run each suite in the **foreground**, with the Bash `timeout` at its 600000
maximum, and stay in the turn until it finishes: a turn that ends on
"waiting on tests" wakes the coordinator with nothing to review. Background a
run only if it could pass 10 minutes, as the full integration suite now can, and wait
for it inside the turn. Long-lived servers still go in the background (`test-worktree`).

**Once the PR is open,** rerun the full integration suite only if you have changed Go or
SQL since your last full run, or a rebase conflicted in either: CI runs it on every push,
so read that result, or say it was still running. After a small fix, run the tests and
specs nearest it, and reshoot only the screens it changed.

## 5. Record

On your branch, alongside the code:

- **Tracker:** delete the file in `docs/work/next/` or `later/` your brief
  came from (or edit only that file, if part is left), and give each new item or
  owner question its own new file, by the rules in
  [docs/work/README.md](../../../docs/work/README.md).
- **A question file says what you checked.** Look for the answer in the
  rulings, principles, decisions, ADRs and style guide before filing: about
  one question in three filed in November was already answered there.
- **Something you noticed and didn't fix** (out of scope, or too big for
  this PR) gets its own new file in `next/` or `later/` if it earns one
  ([docs/work/README.md](../../../docs/work/README.md), "What earns an item"),
  written so a session can start from it. One that doesn't is fixed here, if
  it's in scope, or gets a line in the PR's verification record. Only a file in
  the tracker gets picked up again.
- **The PR body is the record** of what changed, how it was verified,
  behaviour changes and open questions. The `pr` skill says where each goes,
  and it names each new item and question file.
- **Check your facts before you report.** A subagent (`model: haiku`) checks
  each factual sentence in the PR body, changed comments and tracker files
  against the final diff and the code it names. Fix what's false. Give it also the
  comments and docs elsewhere that name what you changed, since the diff doesn't show
  those, and link a source you opened for any claim about a browser, a phone or a library.

## 6. Git

- Work only on your branch; the owner merges. Never commit to, merge into
  or push `main`, and never enable auto-merge.
- Once §4 passes, commit with the `commit` skill — logical commits whose
  messages keep the reason, the tracker files last.
- `git fetch origin && git rebase origin/main`. If `main` moved, re-run
  `make check-fast` on the rebased branch, plus `make test-integration` if
  main's new commits touched Go code and the PR isn't open yet (§4).
- **Stacked on another PR:** before every push, fetch and rebase onto that
  base branch's latest (not `origin/main`), then run `make check-fast`. The
  reviewer sees your commits on top of whatever the base is now.
- Push your branch and open a **draft** PR with the `pr` skill. If the
  coordinator's review sends it back, fix, tidy and force-push (to a draft: `pr` §3).
- If verification didn't pass, don't open a PR — report what's blocking.

## 7. Report

**Stop your servers first.** Stop every server you started, by PID, after
checking its cwd is your worktree (ports are shared). Keep your private
database: if the review sends the PR back, it still holds the games your
screenshots used, and restarting the server against it takes seconds.

Your final message mirrors the PR body, in short: what changed, what was
verified against your code (and what wasn't), behaviour changes, open
questions, items filed, and the draft PR's URL. Be plain about anything
unfinished or unverified.

If the brief gives a coordinator's `local_…` id, also `SendMessage` it a line
or two each time you stop: the draft PR is open, a sent-back PR is fixed and
pushed, verification failed, or you have a question. The app continues an idle
coordinator only once every session it started has stopped, so that message is
how it learns you are done.
