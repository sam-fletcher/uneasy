# Work tracker

What's next and what's waiting on the owner, kept in the repo so progress
lands in the same PR as the code it describes. `make tracker` prints the
whole picture.

Settled work lives elsewhere: rulings in [docs/rulings/](../rulings/README.md),
decisions in [docs/decisions/](../decisions/README.md), design principles in
[docs/design-principles/](../design-principles/README.md). Older history — the
12-plan UX audit's findings and the hand-over notes up to 2026-10-30 — is
private and lives outside the repo (see the private CLAUDE.md).

## One file per entry

| Folder | One file per | Front matter |
|---|---|---|
| [next/](next/) | piece of work still to do | `title`, `order`; optional `after:` or `blocked:` naming another file (once that file is deleted, `make tracker` shows the pointer as done) |
| `later/` | rare fault kept but not queued ("What earns an item"). `make tracker` prints the count, and lists only those with sightings. Absent when empty | as `next/`; `left` as in `seen/` |
| [seen/](seen/) | cause of small findings, one line per sighting ("Small findings, by cause") | `title`; `left` once the owner has left it |
| [questions/](questions/) | question waiting on the owner | `title`, `checked` (see below) |
| [health-look.md](health-look.md) | not one per entry: the last `make health` look, overwritten each time | `looked`, `picked` |
| `coord/` | coordinator's hand-over on one topic, until the next coordinator on that topic takes it over; named `<date>-<topic>.md`. Often empty, and then absent: git keeps no empty folder | `title`, naming the topic |

**Questions say what was checked.** Before you file one, read the rulings,
design principles, decisions and ADR or style-guide files it touches, then
write in `checked:` what you read and why none of it settles the question.
`make tracker-check` (part of `make check-fast`) fails a question without it.
The question files already on `main` when this rule landed are frozen in
`LEGACY_QUESTIONS` in [tracker.py](tracker.py) and exempt; that list never grows.

```yaml
title: "Should a spent pip show on the Shake-Up tray?"
checked: "Rulings and ADR-008 read: they fix the cost, not the display, so it is open"
```

This used to be a single numbered `TRACKER.md`. Every PR edited it — each
deleted its own item and renumbered the rest — so any two parallel PRs
conflicted, and every merge sent the others back to rebase. With one file
per entry, a PR only adds or deletes its own files, and two PRs never touch
the same lines.

**The rules that keep it conflict-free:**

- **Finishing an item** (in `next/` or `later/`): delete its file in your PR. Partly done: edit only
  that file.
- **New item or question:** add a new file with a short, specific slug.
  Never append to someone else's file, except a sighting ("What earns an item").
- **Never renumber.** `order` only sorts the list. Leave gaps (10, 20, 30…)
  and pick an unused number when you add an item. Equal numbers are fine.
- **Answered question:** delete its file, in the PR that acts on the answer
  (or the coordinator's next setup PR).
- **No "in progress" entries.** Open PRs are the list of work in flight
  (`gh pr list`).
- **The overview is generated.** Anything every PR would rewrite belongs in
  this script's output, not in a committed file (`CLAUDE.md`, "Shared lists
  stay merge-safe"). `make check-fast` fails if
  `TRACKER.md` comes back or a file's front matter is malformed.

The repo is public: keep rulebook quotes short (`CLAUDE.md` has the rule),
and copy nothing in from the private folder.

## How likely a fault is

Reviews (`review-pr` §3), the tracker and stability planning sort by these:

- **everyday:** ordinary play, no special timing;
- **occasional:** one phone asleep, slow or dropped (slow answers and failed
  requests together are one bad connection); a second tap on a control that
  looks tappable; a tab still open on old code after a deploy; or players
  asked for the same thing (a vote, Ready, a sealed pick) answering within
  moments of each other, since one prompt causes both;
- **rare:** two unrelated things within the same moment (two players doing
  unrelated things at once), a database failure, or the server stopping
  mid-move (a crash, or a deploy at that moment).

## What earns an item

Harm counts as well as likelihood (owner, 2026-12-30). Where a finding goes:

- **`next/`,** any of:
  - a player would notice it in everyday play;
  - at the occasional level, it loses or wrongly changes a move or typed words, leaves a
    game stuck, or tells a player something untrue that they'd act on;
  - it leaks a secret (hidden information, or a credential such as a session token or
    password), however rarely, so it can't drop out of view;
  - it would mislead the next person to work there (a check that can't fail, a comment
    that says the wrong thing);
- **`later/`:** it is rare, and it leaves a game stuck, or loses or leaks
  something else (a wrongly changed move or asset is a loss);
- **`seen/`:** any other fault, and any smell that cost you something (code copied, a file
  doing too much, a name that misled you). One line, in its cause's file (below).

A matter of taste goes nowhere. Search all three folders first. If an item in `next/` or
`later/` already covers the same cause, don't file a second: add your sighting to that
item, under a `## Sightings` heading at its end, in the shape below.

**A fault players would meet, found only by reading the code?** The item says so, and its
first step is to make it happen. If it can't be made to happen, it becomes a line in
`seen/`, with no fix built. A leaked secret is the exception: it stays in `next/`.

The reasons: in three days in December 2026 the list went from 19 items to 36,
many found by reading the code rather than by playing. Then a bar that counted a
stuck or lost move however rarely sent the stability work of 14–16 December
mostly into faults needing two players' taps at one instant, a database failure
or a crash (owner, 2026-12-17). On 2026-12-29 four occasional faults, one of them an
error line shown twice, cost three sessions and ten reviews.

## Small findings, by cause

`seen/` is a record, not a queue: nobody builds from one line. It is there because the same
cause turning up again is worth more than any one of its faults, and a line in a merged PR
is never read again.

- **One file per cause,** named and titled for why it happens, not where. Look for the
  cause there before adding a file, and add your line to it if it fits.
- **One line per sighting,** however long, under a `## Sightings` heading that ends the
  file. It says where, and what a player or developer meets. The PR is the one whose work
  or review found it; for your own, write `this PR`. `fixed` means that spot was fixed,
  not the cause. `make tracker-check` holds the shape:

  ```markdown
  ## Sightings

  - 2026-12-30 (#678, open): the war panel's other controls; both lines name the same lost connection
  ```
- **At three sightings** `make tracker` marks the cause (in `later/` too), and the
  coordinator puts it to the owner: one piece on the cause, or leave it. For a piece, the
  file moves to `next/` as its item. Left, it gets `left: <date>` in its front matter,
  and only newer sightings count towards the next three.
- **Delete the file** when the cause is fixed (if it could come back, the recurring bug shapes
  get a bullet), or when it has had no sighting for three months.
- Two PRs adding a line to one file can conflict: keep both lines.

## A work session's record is its PR

Work sessions used to commit a hand-over note to `notes/`. Nothing read one
after its PR merged, and its sections repeated the PR body, so the PR body
is now the record (the `pr` skill gives its sections). What a session
noticed and didn't fix goes in `next/`, `later/` or `seen/` (above).

A coordinator's hand-over is different: the next coordinator on the same
topic reads it. It goes in `coord/<date>-<topic>.md` with the topic in its
`title`, and `make tracker` lists the waiting ones. When to write one, who
reads it and who deletes it: the `coordinate` skill, §5.

To read an old note, including the ones deleted when notes were retired:

```sh
git log --all --oneline -- docs/work/notes/<name>.md   # the first line listed deleted it
git show <deleting commit>^:docs/work/notes/<name>.md
```

Or open the merged PR of the branch it was named after.

## Never audited

The Make Demands overlay interacting with other plans; Propose Decree's
monarch case; tables of 4+ players.
