# funny-knuth-7b4e94 — hand-over note

Branch `claude/funny-knuth-7b4e94`. From a coordinator brief after the 2026-12-13 docs audit, not a tracker
item: `docs/STYLE_GUIDE.md` had reached 152 KB (~38K tokens), too big for one Read, and more than 120 commits
since November had edited it, which made it a file every PR edits.

## What changed and why

**The guide is split by subject.** `docs/STYLE_GUIDE.md` (17 KB) keeps what every frontend change needs: the
intro, Tokens at a glance, Type, gaps and corners, Typography, and Layout & interaction. It ends with "The rest of
the guide", one pointer line per split-out file, labelled with the section's old name so a reference by name
("the style guide's "Inline text"") still finds it. Everything else moved into `docs/style/`:

- `colour.md` (19 KB), `inline-text.md`, `layout-widths.md`, `motion.md`, `errors.md`;
- `components/`: `README.md` (the old "Shared components" table of files), `recipes.md` (16 KB), `play-steps.md`,
  `player-row.md`, `public-record-lists.md`, `chat-feed.md`, `log-marks.md`, `war-band.md`, `scenes.md`,
  `local-help.md`, `prologue.md`, `lobby-shake-up-end.md`, `pages-outside-a-game.md`, `styleguide-page.md`.

The largest file is now 19 KB (`colour.md`).

**Moved verbatim.** A script cut the old file at its headings and lifted each piece's headings so its first is
level 1. A check confirmed the old file's lines and the new files' lines are the same set, ignoring heading
levels and blank lines. On top of that, the only edits are:

- named cross-references that now point into another file became links ("see **Inline text**" →
  "see [**Inline text**](../inline-text.md)"), and "below" or "above" was dropped or replaced where the thing is
  no longer in the same file ("the pieces above" → "the [shared pieces](README.md)");
- `colour.md`'s link to `app.css` gained a `../`;
- the entry's intro got one paragraph saying what stays and where the rest went, and the pointer list.

Every link and anchor in the new files was checked with a script.

**Judgement calls.**

- **Recipes stays one file** (16 KB) rather than one per bullet (buttons, chips, cards…). It is "one list of
  rules" by its own first line, and its selected, locked and theirs looks are shared across the bullets, so
  splitting them would put one rule in many files.
- **"The chat feed" and "Log marks" sat under "Errors"** as `###` sections, a nesting mistake: neither is about
  errors. Each is now its own component file, and `errors.md` holds only the four error rules.
- "State channels on a player row" and "The Public Record's lists" were under 10 KB but describe one part of the
  app, so they went to `components/` too, which keeps the entry short.

**References.** Every `STYLE_GUIDE` reference outside `docs/work/notes` was checked. Those that named a section
that moved now name its file (`docs/STYLE_GUIDE.md "Layout widths"` → `docs/style/layout-widths.md "Layout widths"`,
55 lines across 43 files under `frontend/` and `handler/`). A script confirmed each named file exists and holds
the quoted name. References to what stayed (tokens, the type scale, Typography, Layout & interaction, "the
written companion") still point at `docs/STYLE_GUIDE.md`. `CLAUDE.md`, `review-pr`, `writing-for-agents` and
`docs/DEVELOPMENT.md` now name `docs/style/` as well. Every code change is to a comment or to a test's failure
message; no logic changed.

**No test or check read the guide.** The guard tests cite it only in comments.

## How it was verified

- `make check-fast` passes.
- Not run: `make test-integration`, `make bite`, e2e, screenshots. Nothing executable changed (comments and one
  assertion message only), so there is nothing for them to show.

## Behaviour changes to look at before merging

None in the app. For agents: a session that used to read `STYLE_GUIDE.md` and get only its first ~60%
now gets all of the entry and has to follow a pointer for the rest.

## Open questions for the owner

None.

## Private-folder pointers to update (not edited here)

Each line is a file in the private folder above the repo, and where its pointer should go now.

- `adr/DECISIONS.md:852` (tokens, recipes and rules) → `docs/STYLE_GUIDE.md` and `docs/style/`.
- `adr/DECISIONS.md:908` (the Errors section) → `docs/style/errors.md`.
- `adr/009-design-tokens.md:51` (the family map and chip-trio table) → `docs/style/colour.md`.
- `adr/009-design-tokens.md:265` (player-row state channels) → `docs/style/components/player-row.md`.
- `design/README.md:135` → add `docs/style/` beside `docs/STYLE_GUIDE.md`.
- `design/rounds/rb1.py:50` (a watcher's copy) → `docs/style/colour.md`.
- Memory `project_chat_design.md:29` (gold as a label, the caret rule): the caret rule stayed in
  `docs/STYLE_GUIDE.md` (Layout & interaction); gold as a label is in `docs/style/colour.md`.
- Leave as history: `adr/009-design-tokens.md:26, 248, 379` and the 11 files in `adr/archive/`.

## Noticed, not fixed

- `.github/workflows/ci.yml` (around line 48) says the frontend unit tests read the style guide. None does now,
  so the comment is out of date. The docs-only fast path still runs the unit tests, which costs nothing.
- `colour.md` says "see Typography and "Messages"", but no section called "Messages" exists, before or after the
  split.
- A check that fails on any `docs/**/*.md` over ~25 KB would keep this split from growing back. It isn't built
  here (out of scope).
