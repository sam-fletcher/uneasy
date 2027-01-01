---
name: coordinate
description: "The coordinating session's working agreement — keep the queue moving, write briefs, choose each session's model, start design boards, route merge conflicts, hand over. Use when you are the coordinating session (the main checkout, planning and reviewing rather than building): at its start, after every session report, merge notice or review, and before writing any brief."
---

# Coordinating

A coordinating session runs in the main checkout. It plans, starts one
session per independent piece of work, and reviews each draft PR
(`review-pr`) before marking it ready; the owner merges. It writes no
product code. Its own setup PRs (skills, tracker items, tooling) are fine.

**Several coordinators may run at once, each scoped to a topic or feature**
(the owner, 2026-12-08 and 2026-12-13): the only reason for one coordinator was
to avoid clashes, so check for clashes instead. Your topic is the one your
brief or the owner gave you. Before starting an item, check that no other
coordinator's session or open PR touches its files or the item itself
(`list_sessions`, `gh pr list`). Review and act only on PRs from sessions you
started, or that the owner hands you.

A work session's record is its PR body (the `pr` skill).

**After a context summary, reread from disk the skills you're using.** The app
hands back each one as first loaded, which may be days old.

## 1. The loop

**At the start of the session,** take over your topic's hand-over, if one is
waiting: `make tracker` lists them by title. Read only your own topic's, or one
the owner points you at. The others belong to coordinators on other topics, and
read on their own they are unrelated state (§5).

**Before stability work,** give the owner the faults ranked by likelihood
([docs/work/README.md](../../../docs/work/README.md), "How likely a fault is")
and harm, and agree where to stop. Don't re-review merged PRs to look for faults unless
the owner asks: it finds some every time, few of them worth their fix.

Run this after every session report, `sync_main` merge notice and review,
and at the start of the session:

0. **Read every report first.** List the linked sessions
   (`list_sessions {"linked": true}`). Handle each idle one whose last
   report you haven't acted on: review its draft PR, answer its approach or
   question, or pass it to the owner. A session's message queues while you're busy and
   can arrive as a note you skim past. A session that stops at a limit its
   brief set is asking a question, so answer it in the same turn.
1. **Act on merge notices.** A merged design PR makes its build items
   startable. A merged work PR finishes its piece. `sync_main` also reports
   PRs merged into a branch other than `main` (a shared branch, below).
   Before telling the owner a PR is waiting on them, check that it is still
   open (`gh pr view <n> --json state`): they may have merged it into such a
   branch.
2. **Start what's unblocked.** Run `make tracker` and `gh pr list`. When it marks
   code health as due, run `make health`, give the owner the two or three things
   most worth fixing and what each would gain, and once they pick (or pick
   nothing) record it in `docs/work/health-look.md`, in your next setup PR. A cause `make tracker` marks
   goes to the owner once: one piece on the cause, or leave it. Start each
   item that is on `main`, waits on nothing, and touches no files a running
   session touches (§2). An item that needs an unmerged PR's code is rarely
   blocked through and through: start it now from `main` on everything that
   doesn't need that code (§2, "Blocked only where it can't be written").
   Only what truly can't be written waits, stacked on the PR once it passes
   your review, or in a standby session (§2).
   **Except items found by the PRs now open,** in review or by their sessions.
   Don't start one until those PRs have merged, unless it leaks a secret, or
   loses something or sticks a game at the everyday or occasional level. Then
   offer the owner the list. Following each finding as it came had eleven PRs
   open at once, several stacked.
3. **Tell the owner what follows.** For each PR waiting on them, say what its
   merge unblocks. For a design PR, that's: merge, then its build items start.

**Hold builds behind a ruling that changes what a piece is.** When the
owner rules that a game piece works differently (not a new number, but a new
kind of thing), hold the builds that draw that piece until the analysis or
design board on it is back. Weights were dropped from the Prologue cards, and
two pieces were built and reviewed on the old shapes before the analysis and
the board replaced most of them.

**Done when** every unblocked item has been started, or named with the
reason it's held.

The reason: the owner shouldn't pace the queue. Twice they had to prompt a
coordinator to start unblocked work, and once to ask what followed a merged
design PR.

## 2. Starting a session

- **The item is on `main` first.** A brief that exists only on an unmerged
  branch gets edited by two PRs at once, and the session builds from a copy
  that may still change.
- **Blocked only where it can't be written.** Before holding an item behind
  an unmerged PR, ask what in it can't be built without that PR's code. A
  merge conflict to resolve later, or a check to re-run once the other PR
  lands, is not a block. Start the item from `main` on the rest, and put the
  dependent part in its brief as a last step ("once #n merges, rebase onto
  `origin/main` and add …"). Name the files the other session touches, so
  the conflict stays small. An item file's `after:` line records the order
  the board expected, not a hard block: check it like any other. The reason:
  two items held behind #471 overnight barely needed it, and the start was
  refused when it passed review (an event turn, below).
- **Stacked: an item waiting on an unmerged PR starts once that PR passes
  your review.** It gets a **new session** of its own, like any item: the
  prerequisite's session keeps its own PR and fixes only that. Cut the new
  session's worktree from the PR's branch (`source_branch`) and tell it to open
  its draft PR with `--base` set to that branch, so the diff shows only its own
  commits. Two sessions keep two reviews, two PRs and two contexts
  apart, and a review's findings go back to the session that wrote the code.
  The reason for stacking at all: the owner shouldn't pace the queue, and a
  reviewed branch is stable enough to build on. Before the review passes, the
  branch can still be rewritten under the build, so the item waits.
  - **The prerequisite is sent back or rewritten:** the stacked session
    rebases onto its new head, `git rebase --onto <new-base> <old-base>
    <branch>`, with the branch as the last argument, then checks that
    `git branch --show-current` names it. Ending in `HEAD` leaves a detached
    HEAD, and a push from there sends the old history.
  - **The prerequisite merges:** retarget at once (`gh pr edit <n> --base
    main`), and the session rebases onto `origin/main`. Merged branches aren't
    deleted here, so GitHub doesn't retarget it, and a PR still based on the
    old branch would merge into that branch instead of `main`.
  - **A stacked PR stays a draft until it targets `main`.** Review it as
    usual meanwhile, and name the PR it waits on in the review.
    `make pr-precheck` says when the branch below has commits the PR lacks;
    a review never passes it then.
  - **More than two pieces: one shared branch, not a chain.** Cut a branch
    from `main` (say `claude/<topic>`), and give each piece a PR into it,
    each cut from that branch's current head. The owner merges the pieces
    into it and, once, the shared branch into `main`. The reason: the
    Prologue's chain of five PRs meant rebasing every piece above each change,
    until it was collapsed into one branch (#414).
- **One session, one PR,** apart from fixes to it: a second one pays, at every step,
  for all the first one read.
- **Run in parallel only on disjoint files.** A pass that touches most of the
  plan files runs alone.
- **Pass the model and the effort in every call**, never rely on what the
  session inherits. The table names families. Where a tool takes an alias
  (`opus`), pass that. Where it takes a full id (`start_session`), use the
  family's newest release that your system prompt or the owner names, not an
  id copied from an earlier call:

  | Work | Model | Effort |
  |---|---|---|
  | Design board, coordination, analysis | Opus | medium |
  | PR reviewer | Opus | medium (`review-pr` says how many) |
  | **Open** work: a cause still to find, a ruling applied to a case it doesn't name, a choice of design, a change across a seam where the recurring bug shapes live | Sonnet | medium (below) |
  | **Settled** work: the brief names the files, the change and done-when, and leaves no decision open | Haiku | high only |

  **Never Haiku, however settled:**
  - concurrency whose mechanism the brief leaves open (lock mode,
    transaction shape). #195 locked with `FOR UPDATE`, which blocks every
    insert that references the game, and can deadlock;
  - server state carried to the client across a plan's seams: a watcher's
    copy, a stand-in, a nested plan. #220 went stale when a nested duel
    resolved;
  - a new check, guard or limit in the tooling. #415, #416, #419 and #420
    each passed on input that should have failed (any non-zero exit, empty
    tables, a limit that could grow back, a parser that failed only on zero
    matches).

  To tell settled from open, ask: *would two careful developers given this
  brief make essentially the same PR?* If so, it's settled. Size, area and
  "changes behaviour" don't decide it. Settle what you can while writing the
  brief, so more goes to Haiku, and when torn, pick Haiku: every PR still
  gets a review. The reason is the 5-hour usage limit, which has
  stalled this project repeatedly.
- **Medium by default, Haiku at high for now, never extra-high** (owner, 2026-12-30 for
  extra-high; 2026-12-31: "yes lets default to Medium (except for maybe Haiku)").
  High is for a build that turns on timing or several players acting at once, where
  you can say what it should buy (the coordinator's suggestion, which the owner was
  answering). A short trial of 11 Sonnet builds didn't show that high earns its cost:
  3 of 3 at high were sent back and 6 of 8 at medium, with high costing more per
  build, but the jobs differed too much to compare closely. Extra-high cost about
  twice as much as high on the builds we counted. Reviewers keep the efforts
  `review-pr` gives.
- **The app won't start a session above your own effort.** It drops the
  setting and starts it at its default, saying so in its result. So when a
  brief needs high (every Haiku build does) and you run below it, say in one
  line to the owner which session to raise.
- **On a turn a session's note or an event started, starting is refused.**
  The app only starts a session on the owner's own words. Don't call
  `start_session` with `user_asked` there: propose each piece as a card
  (`own_initiative`) in one call, and tell the owner it's one click. Four
  calls were refused across two such turns before this was written down.
  No setting changes this. Plan around it:
  - **Start everything on the owner's turn.** Each time the owner writes,
    and above all before they leave ("I'm going to bed"), start every item
    they want built that can start (the bullet above on what's really
    blocked). A turn straight after the owner's can sometimes still start,
    but a reviewer's or a session's message arriving in between breaks that.
    Don't count on it.
  - **Standby sessions for real blocks.** For an item that truly must wait
    on a review you'll do while the owner is away, start it on the owner's
    turn with a short brief: "you will receive your task from the
    coordinator; until then, do nothing." When the blocker clears, send it
    the full brief with `SendMessage` to its `local_…` id. Messages reach a
    session that is already running on any turn: a review's findings reached
    a build session on an event turn and started its turn (2026-12-13). The
    session starts at `main` as of when it began, so its brief says to fetch
    and rebase first. Tell the owner which standby sessions you left and
    what each waits on. Start one only when the owner wants the work; it is
    a session of theirs, idle, not a way round their say.
  - **A card can't carry a base branch.** `source_branch` and `branch_name`
    are dropped from an `own_initiative` card, so the session starts from
    `main`. A stacked card's brief must move its still-empty branch itself
    (`git reset --hard origin/<base>` before its first commit), and check
    that the base PR is still open first.
- **Design boards:** one session per board, a topic made of related tracker
  questions, run as the private folder's design README describes. Each ends
  in a PR that deletes the answered questions and adds build items. You
  review it, the owner merges it, then the builds start (§1).

## 3. Writing a brief

A brief is everything a fresh session knows. Beyond the task, the files and
what done looks like, cover the cases reviews kept catching, because a
session only checks the ones it's told about:

- **The owner's words, exactly.** Quote what they said, dated, and list your own additions
  apart, as yours. A "(owner, <date>)" in a doc covers only what is in the quote: docs in
  three PRs of one week credited the owner with choices a session or the coordinator had
  made, and later sessions treat a ruling as settled.
- **Behaviour, not mechanism.** Say what must be true, for whom, and in which orders of
  events. A mechanism you have in mind is a suggestion the session tests and may
  replace: yours are where several faults a week come from (#594, #596, #635).
- **Facts about the code, checked.** Every claim about how the code
  behaves now (a button's name, what a field starts with, where a flag
  lives, which component handles a case, a file's path) cites a
  `file:line` you read for this brief, or says "check this". Game text you
  write into a brief is checked against the rules before it goes out. In
  one session six briefs carried a wrong claim. One was a sentence about
  which tokens are spent that a reviewer caught, and one a note path that
  put the note in the wrong folder.
- **Who acts, by role.** Name every role that acts in the step, never a
  stand-in for one. "As a watcher of the focus player" led a build to grey
  every non-focus player's picks, including four kinds of actor's own picks.
- **Every place it touches.** Grep first and list the callers, screens or
  plans in the brief. A finished-lines brief with no list missed two cases
  until the owner spotted them in review.
- **Two at once.** Two taps, two players, and what a refused action has
  already done (sent, broadcast, charged) before it's refused. A war-join
  build double-charged on two taps, and sent a secret before undoing a
  refused join. Name any control that can be tapped again while its request
  is in flight; `work-session` §3 says how the build tests it.
- **What a removed mechanic leaves behind.** A ruling that removes or changes
  a mechanic gets a sweep for UI that existed only because of the old one.
  Weights left the Prologue cards, and the per-item ANY shapes and the rank
  pips survived until the owner caught them.
- **The deploy.** What happens to a game parked mid-step (first ask the owner
  what state live games are in), to a tab still open on the old code, and to a
  migration while the old server still reads what it drops (`pr`'s Merge danger lists the one-way doors).
- **The screens.** Each screen to screenshot at 375px, before and after: the
  actor's, and any other player's own live screen the change touches (a
  target or partner with a step of their own). A watcher's copy is drawn from the actor's screen mechanically
  (`copyContext` and the copy's grey), so it needs no shot of its own, except
  for what a copy draws from the real viewer: their own move or settled part
  below the copy, and hidden information (secrets, stakes, votes).
  Every phase's copy is drawn this way: plan resolution, preparation and the
  Refresh row (PlanPanel's `screenCopyOf`), scene setup and the Shake-Up.
  (owner, 2026-12-02: watcher shots were crowding out before/after.)
- **The reading of any rule**, settled in the brief rather than left to the
  session, with the ruling cited by name.
- **For a fix, what the old code did without saying so:** a remount that
  re-read, a key that reset a pick.
- **One tracker file per step** of a many-PR job.
- **A design doc compares itself with the usual pattern** and says what the
  player perceives, hosting delay included.
- **The cause, not the case.** Before writing a brief for a fault, look for the
  same shape in the recurring bug shapes, `docs/work/seen/` and the last few merged PRs. The second
  time, say so in the brief. The third time, put one piece on the cause to the owner (§1): nine
  PRs (#494 to #519) each taught one more screen which of two answers was newer.
- **The approach first,** for anything that turns on timing or several players at
  once (owner, 2026-12-15): which of two answers is newer, two taps, a request cut
  off, a step that must change in one frame. Ask the session to stop before the
  code and message you its approach (`work-session` §1). Read it against the code,
  and send it to an Opus reviewer when it adds a mechanism or changes one that
  others use. Then tell the session to build.
  #508 and #509 each found their approach only after two or more reviews.
- **The size, when the ruling sounds small.** If the owner's change sounds
  like a few lines but the brief won't be, tell the owner the likely size
  and why before starting it: a value written in several places, a stored
  number that needs a migration, a fact the database doesn't record yet.
  Offer the cheaper shape if there is one. #432 was "+5 when taken from"
  and new slot values, and it arrived at about 1,100 lines without a word.
  The owner then asked why every rule existed twice, and a values file
  came out of the answer.

- **Report back to the coordinator.** Give the session the coordinator's
  `local_…` id (the `startedBy` field of `list_sessions {"linked": true}`);
  `work-session` §7 says when to message it. A quiet finish leaves the PR
  unreviewed, because the app continues an idle coordinator only once every
  session it started has stopped working.

**Done when** each bullet is either in the brief or plainly doesn't apply.

## 4. After a review

- **Telling the owner things.** A claim about what players see names the code
  or run behind it, or says "not checked". When an event changes nothing for
  them, one short line, with no list of what's open.
- **A question is explained in full once,** under its own heading: what players see today,
  each option, its cost. After that, name it only beside other news, and say where the
  explanation is. Asked again without it, the owner no longer had what they needed to
  decide.
- **Report an outcome only after its call has returned.** Never send the
  summary box, a hand-over or a PR comment that says what an action did
  in the same message as the action. Read its result first: `gh pr ready`
  can be refused by auto mode, and once the box and the memory both said a
  PR was ready when it was still a draft.
- **Post the review at once,** with CI stated honestly ("still running at
  this head", never "passes" unless it did). The owner reads it on the PR and
  can mark it ready and merge it themselves. Tell them the URL in the same
  turn.
- **A red run after "ready" is yours to catch.** In the main checkout,
  `sync_main` says when a PR marked ready has failed CI, or has had no run
  on its latest commit for ten minutes. Act on that line in the same turn:
  tell the owner, and send the PR back or mark it draft
  (`gh pr ready <n> --undo`). Twice the owner found a failed ready PR first,
  and twice GitHub never started a run on a PR's new commit.
- **Note which model built the PR.** If Haiku builds keep drawing must-fixes,
  work out why (a brief that wasn't really settled, or a kind of change Haiku
  handles badly) and send that kind to Sonnet until the findings settle.
- **Merge conflicts** come to you from the owner, so you always know where
  each branch stands. Look at the conflicting hunks first (`git merge-tree`
  or a trial rebase).
  - **Easy** (tracker files, imports, hunks that don't overlap in
    meaning): a Haiku subagent at high effort, working in that PR's own
    worktree so the session's branch moves too. It rebases onto `origin/main`,
    resolves, runs `make check-fast`, puts a ready PR back to draft and
    force-pushes, only while that session is idle.
  - **Hard** (overlapping logic, where the change's intent decides the
    resolution): back to the work session that wrote it.
  - The reason is cost: a fresh Haiku helper is cheaper than messaging a
    session whose context is full.
  - Then `review-pr` §5 says whether a reviewer reads the result, and you mark it ready
    again by the same steps as before.

## 5. Handing over

When a batch has merged and nothing is running, suggest ending the session: a new
coordinator costs about a quarter as much per step as one that is days old.

When the owner is about to end the session, write a hand-over **only if work
on your topic is left in flight**: an open PR, a session still working or
waiting, or an item held for a reason its tracker file doesn't say. Work that
is finished, or fully described by tracker items, needs none: the tracker and
`gh pr list` already say it, and a hand-over nobody needs still costs the next
coordinator a read.

- **Name it `docs/work/coord/<date>-<topic>.md`,** with front matter whose
  `title` names the topic (`title: "Notifications: the push redesign"`), so the
  next coordinator on that topic finds it in `make tracker`.
  `make tracker-check` holds the folder to that shape.
- **It holds** what's in flight on your topic (each PR and session, and what
  it waits on), what's held and why, and any lessons the next coordinator
  needs that aren't yet in this skill.
- **The same setup PR deletes only the hand-overs you took over** at the
  start: yours carries forward what in them is still true, and git history
  keeps the rest. Leave every other one, even if you read it: deleting another
  topic's hand-over loses it before anyone on that topic has read it. So the
  folder holds only hand-overs no coordinator has taken over yet.
