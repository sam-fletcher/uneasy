---
name: work-session
description: The working agreement for a session doing one piece of work in its own worktree, usually started by the coordinating session. Covers the start-up check, scope, the house rules most often broken, the verification bar, the tracker and hand-over note, git, and the final report. Use at the start of any implementation task in this repo, and again before reporting it done.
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
  item file your brief came from in `docs/work/next/` (`make tracker` lists
  them all).
- The design principles (private; path in the private CLAUDE.md) before any
  design call. Decisions the owner has already ruled on aren't yours to
  re-open — check memory, the principles, and the rulings and decisions
  files (same place) before proposing one.
- The rulings file's section for the plan or phase you're touching.
- The decisions file's **"Recurring bug shapes"** list (same place): the
  mistakes reviews keep finding. Check your change against it before you
  report.
- The rules for the plan or phase you're touching. **Ambiguous rule → read
  the rulebook page first** (the book is the final word over the rules
  files), **then ask the owner** (the `grilling` skill). Don't pick an
  interpretation and build it.
- **Fixing a bug** whose cause isn't obvious from one read: follow the
  `diagnosing-bugs` skill before changing code.
- **Code that looks wrong or odd** may be deliberate. Read its history
  (`git log --format='%h %s%n%b' -- <file>`, or `git blame` on the lines)
  before changing it.

## 2. Stay in scope

Change only what your brief covers. Another session may be editing other
files right now. If you find something wrong outside your scope, write it
under "Noticed, not fixed" in your note — don't fix it.

**Don't start sessions.** Work fans out one level, from the coordinator.

## 3. House rules most often broken

Each has burned this project before; the memory index has the detail.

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
  example `lib/prologue/commitSync.ts`, once the Prologue branch is merged).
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

All of these, against **your** code (the `test-worktree` skill shows how):

1. `make check-fast`.
2. `make test-integration` on a **private** database, never `uneasy_test`.
3. **Prove each new test bites:** undo the fix, watch the test fail, restore.
   `make bite FILE= FROM= TO= TEST=` does it: a literal swap that must match
   exactly once; your test command run on the unbroken file (it must pass
   there, so a typo or an already-failing test can't pass for proof) and then
   on the broken one; the file restored on every path. It exits 0 when the
   test fails only on the broken file. Hand-rolled `sed -i` silently did nothing
   on macOS, twice, and the test "passed" on broken code. A test for a
   wording ruling (a word players must never see) checks the rendered text,
   never the source file: a ban on the source once pushed a build to copy a
   shared style under new names to get past it.
4. **UI changes:** look at 375px, before and after, at each screen that
   changed: the actor's, and any other player's own live screen (the
   `drive-plan` skill). A watcher's copy is mechanical, so it needs a look
   only where it draws from the real viewer (their own part below the copy,
   hidden information). That holds in every phase: plan resolution,
   preparation and the Refresh row (PlanPanel's `screenCopyOf`), scene setup
   and the Shake-Up.
5. **e2e:** run any spec covering what you touched against your own server.

Run each suite in the **foreground**, with the Bash `timeout` at its 600000
maximum, and stay in the turn until it finishes. Every time you end a turn
the coordinator wakes up and runs its whole loop. A turn that ends on
"waiting on tests" spends that wake-up on nothing. Background a run only if
it could pass 10 minutes (the full e2e suite on one worker comes close).
Long-lived servers still go in the background (`test-worktree`).

## 5. Record

On your branch, alongside the code:

- **Tracker:** delete the file in `docs/work/next/` your brief came from
  (or edit only that file, if part is left). Each new item or open owner
  question gets **its own new file** in `next/` or `questions/` — see
  `docs/work/README.md`. Never edit another entry's file and never
  renumber: that's what made every parallel PR conflict. No "in progress"
  entry: open PRs are the list of work in flight.
- **A question file says what you checked.** Before filing one, look for
  the answer in the rulings, principles, decisions, ADRs and style guide;
  about one question in three filed in November was already answered
  there. Give the file a `checked:` front-matter field naming the sections
  you read and why none settles it.
- **Hand-over note:** `docs/work/notes/<branch-name>.md`, where
  `<branch-name>` is the last part of your branch's name
  (`claude/checkbox-width-af6bae` → `checkbox-width-af6bae`). Not the
  worktree's folder name: the app reuses old worktree folders, so a
  folder's name can already have another session's note. If the file
  already exists on `main`, it isn't yours: pick another name. The note
  has these sections: *What changed and why* · *How it was verified* (say what did
  **not** run against your code) · *Behaviour changes to look at before
  merging* · *Open questions for the owner* · *Noticed, not fixed*.

The repo is public: keep rulebook quotes short (`CLAUDE.md` has the rule),
and copy nothing in from the private folder.

## 6. Git

- Work only on your branch. Never commit to, merge into or push `main`.
- Once §4 passes, commit with the `commit` skill — logical commits whose
  messages keep the reason, the tracker and note last.
- `git fetch origin && git rebase origin/main`. If `main` moved, re-run
  `make check-fast` on the rebased branch, plus `make test-integration` if
  main's new commits touched Go code.
- **Stacked on another PR:** before every push, fetch and rebase onto that
  base branch's latest (not `origin/main`), then run `make check-fast`. The
  reviewer sees your commits on top of whatever the base is now.
- Push your branch and open a **draft** PR with the `pr` skill. If the
  coordinator's review sends it back, fix, tidy and force-push.
- If verification didn't pass, don't open a PR — report what's blocking.
- Never merge or enable auto-merge; the owner merges.

## 7. Report

**Stop your servers first.** Stop every server you started, by PID, after
checking its cwd is your worktree (ports are shared). Keep your private
database: if the review sends the PR back, it still holds the games your
screenshots used, and restarting the server against it takes seconds.
Servers left running hold a port another session may pick; two from
#210's before/after check were still up after it merged.

Your final message mirrors the note, in short: what changed, what was
verified against your code (and what wasn't), behaviour changes, open
questions, and the draft PR's URL. Be plain about anything unfinished or
unverified.
