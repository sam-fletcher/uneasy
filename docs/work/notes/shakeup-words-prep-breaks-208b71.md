# Shake-Up words and preparation line breaks

## What changed and why

Owner rulings of 2026-12-03: text on a step only explains a rule that bears on a decision or sets the scene; it never describes the steps ahead. A player's words keep their line breaks wherever their whole text is shown.

- **About the Shake-Up** (`ShakeUpView.svelte`): the second paragraph, the sealed-round explanation #281 added, and its DRAFT comment are deleted. The first paragraph (the finale's scene-setting) stays.
- **The announce step**: the line "Pick one option. It costs one token. Then everyone else…" is deleted with its comment. The heading ("Spend a token") and the button ("Announce: spend 1 token") say the same. The `.announce-form` is a flex column with a gap, so no spacing needed fixing.
- **"What can happen?"** (`BUFFET_ALWAYS`): the last sentence is now "Players take turns making a choice until everyone is out." (was "Turn order loops until everyone is out."). The comment above it no longer claims verbatim wording: it says the text follows the book with that one sentence reworded by owner ruling 2026-12-03.
- **The opened preparation note** (`plans/ResolvingCard.svelte`): the notes are wrapped in `<span class="prep-notes">`. A rule keyed on the opened finished line keeps the notes' line breaks: `:global(.done-step:has(.prep-notes) .done-line.expanded .done-text) { white-space: pre-wrap }`. The shut line keeps its `nowrap`, so it stays one line and runs the notes together.

The open/shut state lives in `plans/shared/FinishedStep.svelte` (its `.done-line.expanded` class), not in ResolvingCard, so ResolvingCard has no state of its own to key on. The rule is on the line's text element, not the notes' span: `lineFit.ts`'s `isCut` forces `nowrap` on that element while it measures. My first version put `pre-wrap` on the child span; the child won, the measure read the opened line as no longer cut, and the line shut itself. The e2e test below caught that, and the fix is the `:has()` rule.

## How it was verified

Against this branch's own code:

- `make check-fast`: passed (exit 0; run twice, the second after the final ResolvingCard change).
- `make test-integration` on the private database `uneasy_claude_shakeup_words_prep_breaks_208b71`: passed (exit 0, all packages).
- e2e against this worktree's server on `:8192` (private database, `UNEASY_DEV=1`): `shake_up.spec.ts`, `shake_up_copy.spec.ts`, `finished_lines.spec.ts`, 15 passed. The new finished-lines test was added in this PR.
- Bites: each unit test was run against a mutation and failed: the old BUFFET sentence restored, the announce line restored, the sealed-round paragraph restored, the pre-wrap rule unkeyed, the wrapper removed. The e2e test `375px: a preparation note keeps its own line breaks…` fails on the before server (`:8193`, built from HEAD).
- Screenshots at 375px (before on `:8193` built from HEAD, after on `:8192`), same database, same games:
  - announce as the chooser (carol) and as a watcher's copy (alice): the line is gone on the after side;
  - react as a reactor (bob) with "About the Shake-Up" and "What can happen?" both open;
  - the preparation line with three-line notes, shut and opened.

Not run: the full `make test-e2e` (the other specs); I ran the three specs the brief named, plus the finished-lines spec they live beside. The screenshot script was a throwaway spec, deleted before commit.

## Behaviour changes to look at before merging

- The About paragraph and the announce line are gone. A player who never read them still sees the spend, the options and the cost; the react window's own copy is unchanged.
- "What can happen?" now reads "Players take turns making a choice until everyone is out." Only that sentence changed.
- An opened preparation note keeps its line breaks. The shut form still runs them together and cuts them, as before.

## Open questions for the owner

- A preparation note with line breaks that fits on one row is a plain line. From the code (not run in a browser), it presses nothing, and its breaks are not shown. The ruling ("wherever their whole text is shown") may want those lines to keep their breaks too. I did not change this: the brief scoped the change to the opened line. Should a plain multi-line note keep its breaks (and so the line would wrap on one row), or is that fine as it is?

## Noticed, not fixed

- The e2e helper seeds Make Demands with `preparation_notes`; a multi-line note needs the `prepare-plan` call, not the plandriver's fixed "A quiet inquiry." Plandriver could take a notes flag. Not done here.
