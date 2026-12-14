---
title: "A check that keeps each design-record file under 25 KB and listed in its README"
order: 340
---

Found while moving the design record into `docs/` (#479).

`docs/decisions/`, `docs/rulings/` and `docs/design-principles/` were split so
every file reads in one go, and each folder's README lists its files, one line
each, saying when to read it. Both rules are written in the READMEs and held by
nothing. `DECISIONS.md` reached 371 KB the same way: one appended block at a
time, with nothing to stop it.

Add both to `make check-fast` (beside `tracker-check`), so a PR fails when:

- a file in those folders is over 25 KB;
- a file in those folders isn't linked from its folder's README;
- a relative link in those folders doesn't resolve.

The script used for the move did all three; it read the private originals, so
it isn't in the repo, but the checks themselves are a few dozen lines.
