# Shake-Up words and preparation line breaks

## What changed and why

Owner rulings of 2026-12-03: text on a step only explains a rule that bears on a decision or sets the scene; it never describes the steps ahead. A player's words keep their line breaks wherever their whole text is shown.

- **About the Shake-Up** (`ShakeUpView.svelte`): the second paragraph, the sealed-round explanation #281 added, and its DRAFT comment are deleted. The first paragraph (the finale's scene-setting) stays.
- **One explainer under the act track** (owner, 2026-12-04, "One explainer, under the act track"): "About the Shake-Up" and "What can happen?" were two shut rows. They are now one shut row, below the Esteem / Knowledge / Power track. Inside it, in order: the finale paragraph; a `What can happen?` sub-heading (`sub-heading`, the same recipe as the plans'); the token line (`BUFFET_ALWAYS`) drawn once; then the three act tabs, which hold only the option lists. The old `.explainers` wrapper is gone. The reason: the token line was repeated word for word in all three tabs, and a separate "What can happen?" gained nothing from sitting under the track, since it carried every act's tab anyway.
- **`plans/shared/BuffetTabs.svelte`** (new): the tabs and the open tab's list, extracted from `Buffet.svelte` unchanged. `Buffet` now renders `<HelpDisclosure><BuffetTabs/></HelpDisclosure>` and keeps its props and behaviour; its `BuffetTab` and `BuffetOpt` types are aliases of BuffetTabs' own, so the five plan panels' imports did not change. Their buffets are unchanged: a Seek Answers buffet open is pixel-identical before and after (screenshots in the PR). `watchingCopy.test.ts` now reads the `role="tab" data-reads` markup from BuffetTabs.svelte, the file it moved to.
- **The announce step**: the line "Pick one option. It costs one token. Then everyone else…" is deleted with its comment. The heading ("Spend a token") and the button ("Announce: spend 1 token") say the same. The `.announce-form` is a flex column with a gap, so no spacing needed fixing.
- **"What can happen?"** (`BUFFET_ALWAYS`): the last sentence is now "Players take turns making a choice until everyone is out." (was "Turn order loops until everyone is out."). The comment above it no longer claims verbatim wording: it says the text follows the book with that one sentence reworded by owner ruling 2026-12-03.
- **The opened preparation note** (`plans/ResolvingCard.svelte`): the notes are wrapped in `<span class="prep-notes">`. A rule keyed on the opened finished line keeps the notes' line breaks: `:global(.done-step:has(.prep-notes) .done-line.expanded .done-text) { white-space: pre-wrap }`. The shut line keeps its `nowrap`, so it stays one line and runs the notes together.

The open/shut state lives in `plans/shared/FinishedStep.svelte` (its `.done-line.expanded` class), not in ResolvingCard, so ResolvingCard has no state of its own to key on. The rule is on the line's text element, not the notes' span: `lineFit.ts`'s `isCut` forces `nowrap` on that element while it measures. My first version put `pre-wrap` on the child span; the child won, the measure read the opened line as no longer cut, and the line shut itself. The e2e test below caught that, and the fix is the `:has()` rule.

## How it was verified

Against this branch's own code:

- `make check-fast`: passed (exit 0; run twice, the second after the final ResolvingCard change).
- `make test-integration` on the private database `uneasy_claude_shakeup_words_prep_breaks_208b71`: passed (exit 0, all packages).
- e2e against this worktree's server on `:8192` (private database, `UNEASY_DEV=1`): `shake_up.spec.ts`, `shake_up_copy.spec.ts`, `finished_lines.spec.ts`, 15 passed. The new finished-lines test was added in this PR.
- The explainer merge (2026-12-04, its own commits): `make check-fast` (972 files, 3473 tests), then, after rebasing onto `origin/main` at 641f6bac, `make check-fast` again (173 files, 3499 tests) and `make test-integration` on the private database (every package ok). That integration run first failed in the handler package while my own test servers were still up on the same database (deadlocks and FK errors); with them stopped it passed. The e2e run of the nine specs that open a plan's or the Shake-Up's "What can happen?" (`shake_up`, `shake_up_copy`, `seek_answers`, `make_introductions`, `spread_propaganda`, `chronicle_histories`, `exchange_courtiers`, `make_demands`, `play_steps`) passed, 93 tests, on the rebased build.
- Bites: each unit test was run against a mutation and failed: the old BUFFET sentence restored, the announce line restored, the sealed-round paragraph restored, the pre-wrap rule unkeyed, the wrapper removed. The e2e test `375px: a preparation note keeps its own line breaks…` fails on the before server (`:8193`, built from HEAD).
- Screenshots at 375px (before on `:8193` built from HEAD, after on `:8192`), same database, same games:
  - announce as the chooser (carol) and as a watcher's copy (alice): the line is gone on the after side;
  - react as a reactor (bob) with "About the Shake-Up" and "What can happen?" both open;
  - the preparation line with three-line notes, shut and opened.

Not run: the full `make test-e2e` (the other specs); I ran the three specs the brief named, plus the finished-lines spec they live beside. The screenshot script was a throwaway spec, deleted before commit.

## Behaviour changes to look at before merging

- The About paragraph and the announce line are gone. A player who never read them still sees the spend, the options and the cost; the react window's own copy is unchanged.
- "What can happen?" now reads "Players take turns making a choice until everyone is out." Only that sentence changed.
- "What can happen?" is no longer a shut row of its own. It is a sub-heading inside "About the Shake-Up", so one tap opens both. The explainer now sits below the act track, not above it.
- An opened preparation note keeps its line breaks. The shut form still runs them together and cuts them, as before.

## Open questions for the owner

- A preparation note with line breaks that fits on one row is a plain line. From the code (not run in a browser), it presses nothing, and its breaks are not shown. The ruling ("wherever their whole text is shown") may want those lines to keep their breaks too. I did not change this: the brief scoped the change to the opened line. Should a plain multi-line note keep its breaks (and so the line would wrap on one row), or is that fine as it is?

- The act track (Esteem / Knowledge / Power, a track that is not pressable) and the explainer's act tabs (pressable chips) now carry the same three names one above the other. In the 375px shots they read as two rows of tabs. Not changed: the owner's ruling asked for this order. Is the track's look distinct enough from the tabs?

## Noticed, not fixed

- The e2e helper seeds Make Demands with `preparation_notes`; a multi-line note needs the `prepare-plan` call, not the plandriver's fixed "A quiet inquiry." Plandriver could take a notes flag. Not done here.
