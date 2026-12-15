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
| [questions/](questions/) | question waiting on the owner | `title`, `checked` (see below) |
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

- **Finishing an item:** delete its file in your PR. Partly done: edit only
  that file.
- **New item or question:** add a new file with a short, specific slug.
  Never append to someone else's file.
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

## What earns an item

A finding gets a file in `next/` when at least one of these is true:

- a player could realistically meet it. Phones that sleep, slow connections, two
  taps and two players at once are all ordinary play;
- it can lose, leak or wrongly change something, or leave a game stuck, however
  rarely;
- it would mislead the next person to work there: a check that can't fail, a
  comment that says the wrong thing.

Search `next/` first: if an item already covers the same cause, don't file a
second. A finding that earns no file gets a line in the PR that found it, naming
the item that covers it if there is one.

The reason: in three days in December 2026 the list went from 19 items to 36,
many of them found by reading the code, not by anyone playing. A list that long
hides what matters.

## A work session's record is its PR

Work sessions used to commit a hand-over note to `notes/`. Nothing read one
after its PR merged, and its sections repeated the PR body, so the PR body
is now the record (the `pr` skill gives its sections). What a session
noticed and didn't fix becomes an item in `next/` if it earns one (above), so it
gets picked up.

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
