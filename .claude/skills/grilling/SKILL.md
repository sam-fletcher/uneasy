---
name: grilling
description: Interview the owner in rounds until a design decision, game-rule question or plan is fully settled, then record the rulings. Use for any design call the owner hasn't already ruled on, an ambiguous rule, a UX direction with real trade-offs, or when the owner says "grill me".
---

# Grilling the owner on a decision

Interview the owner until you share one understanding of the decision.
Design articulation is the owner's top priority, so the goal isn't only the
answer: it's the *reason*, written down so the next session can apply it
instead of asking again.

## 1. Read what's already settled

Before asking anything:

- The **design principles**, the **rulings** and the **decisions**
  (`docs/design-principles/`, `docs/rulings/`, `docs/decisions/`; each
  README says which file to read) and the memory index. A question one of
  these already answers is a **fact**: state it with the principle's number
  or the ruling, don't ask it. If the case sits badly with a principle,
  *that* is a question worth asking. A ruling answers only the case it
  names: one that merely resembles yours shapes your recommendation, but
  doesn't settle the question. Only a principle extends, through its test.
- For a **game rule**, the rules files, then the rulebook page itself
  (rendered as an image, never extracted text). The book is the final word
  where they disagree, and most rules files are condensed summaries (the
  private `CLAUDE.md` says which are verbatim). Ask the owner only what the
  book leaves open, and cite the page you read.

## 2. Map the decision tree

Every decision branches into the decisions that depend on it. The
**frontier** is every open decision whose prerequisites are settled: the
questions you can ask now without guessing at an answer you haven't heard.

**Finding facts is your job, never the owner's.** When a frontier question
depends on how the code behaves today, find out yourself — read it, or
send an `Explore` subagent — and ask the rest of the frontier while it runs.
Only the questions that depend on that fact wait for it.

## 3. Ask in rounds

Ask the whole frontier in one round, numbered, each with your recommended
answer and the reason for it. Then wait.

```
**Q1 — <short title>**
<the question, with the options if there are several. Plain language: the
owner is learning web development, so explain a technical term the first
time it appears. Say what each option costs players, not only what it
costs the code.>

➡️ **Recommend:** <answer> — <why; cite the principle it follows, or say
it's a new call>

---

**Q2 — …**
```

Word each question so **"yes" accepts your recommendation.** The owner can
answer the whole round at once ("yes to all but Q2: …").

**Before you send a round, trace each option's outcome.** Walk one worked
example through the code or the rules (who acts, what changes, in what
order) and describe what you traced, not what you expect. Name things by
the words on screen ("the Help panel's topic buttons"), never by a tracker
slug or an internal label ("shell, dots and help"). The reason: in one
coordinating session an option was described wrongly three times ("cap
first", the order of the replacement main-character screen, a flow called
"recorded" that the owner never meant), and the owner answered a question
that wasn't the real one.

Each answer moves the frontier: settled decisions unblock the ones that
depended on them. Recompute it and ask the next round. A question whose
answer depends on another question in the same round belongs to a later
round.

**Done when** the frontier is empty — every branch visited, nothing
silently assumed — and the owner confirms the summary of rulings you give
back. Don't act on any ruling before that confirmation.

## 4. Record the rulings

Rulings — on design *and* on how the app reads a rule — live in the
design principles and rulings (`docs/design-principles/`, `docs/rulings/`),
so they land in your branch's PR. Follow the shape each already uses. Show the owner the wording first when it says more than the question
they answered: a new principle, a reading that generalises, or a reason they
haven't seen. When they accepted a recommendation that already carried its
wording, record it without another turn: for something that simple, the
owner finds the extra round trip not worth it.

**An ordering, scoring or tie rule is recorded only as an exact
procedure the owner said yes to.** Write it as numbered steps, each
naming what it compares and who wins, and get a yes on that text before
recording it. "Ties go to the earlier claim, then the tile's own asset,
then…" isn't a procedure until each step says what is counted and when.
A rule you recommended and the owner accepted in passing isn't settled
until it's that precise. The reason: a three-step tie ladder was recorded
as the owner's ruling while one step was vague. A build's brief left that
step out, and the owner later had to ask for "your full proposed ordering
rules", precisely. The same session recorded a glyph choice and a
"rejected" option the owner never weighed, and both had to come out.

- **A new principle, or an amendment to one** → the tension, the
  resolution, and the test to apply next time.
- **A case a principle settled** → a dated *Worked case* paragraph under
  that principle's file: what the rule says (page cited), what was ruled, and why.
- **A rules-optional choice ("may") the app makes compulsory**, or the
  reverse → a row in principle 6's register, as well as its worked case.
- **A tension left unresolved** → `docs/design-principles/open-tensions.md`.
- **Every ruling on the game** → one line and the owner's reason in the
  rulings, in the most general file it's true of (a plan's file
  points to it rather than restating it), naming the principle if one
  covers it. A ruling with no wider lesson goes there alone. A reason that
  is itself a way of reading the book goes in only once the owner has
  ruled on that reading. Mark how the app happens to work `[as built]`.
- **A decision about UX, visuals or architecture** → the decisions file for
  its area (a Screen anatomy block is a file of its own), with the
  alternatives that lost.

Memory gets at most a one-line pointer to the principle or ruling's file,
so future sessions find it, and never a copy of the ruling: two copies drift
apart. Elsewhere:

- **Anything still waiting on the owner** → a file of its own in
  `docs/work/questions/`. An answered question's file is deleted.
- **What the current piece of work should now do** → its brief, or its
  PR body.

The repo is public: in the tracker and PRs, paraphrase rulings, keep
rulebook quotes short (a sentence or two, with the page), and never copy text
from the private rules files.
