# Help: the three tracks on Rankings, the retinue on Assets

## What changed and why

- **Rankings** now has a row per ranking track, after its first line: the code, the
  name, then what it means. POW Power, "The court obeys you."; KNO Knowledge, "Nothing
  is hidden from you."; EST Esteem, "The realm admires you." A playtester did not know
  what Power or Knowledge were (the owner's design board, 2026-12-11). The rows reuse the
  Assets tab's `type-list` styling. The code is the tiles' own `.track-code`, imported
  from `shared/trackCode.css`. The code and name come from `choosing.ts` (`trackCode`,
  `trackLabel`), so they cannot drift from the tiles; only the meaning line is Help copy.
- **Assets** opens on the retinue, in the owner's words, in place of "Everything your
  character controls is an asset. There are four types:". The four-type list and the rest
  of the tab are unchanged. No sentence on dice, breaking or taking was added: the Dice
  tab and the Assets legend already cover them.
- Only `HelpContent.svelte` and its test changed. No migration, no server change. An
  old tab is unaffected: Help is client-only and reads no state.

## How it was verified

- `make check-fast` passes on this branch (Go vet, deadcode, unit tests, svelte-check,
  eslint, knip, Prettier, tooling tests, tracker check, lint-repo).
- `HelpContent.test.ts`: two new tests, both failing before the change and passing
  after. "lists the three tracks after the first line…" pins the three rows' text and
  order, the three `.track-code` spans, the stylesheet import, and their position
  between the two Rankings paragraphs. "opens on the retinue…" pins the new Assets
  sentence and that the old one is gone.
- `make bite` proof on both: breaking the track name (`{trackLabel(t.suit)}` → `{t.suit}`)
  and breaking the Assets opener each make their test fail on the broken file and pass
  on the real one.
- 375px before and after, Rankings and Assets tabs. Taken from a throwaway SvelteKit
  route that rendered `HelpContent` with the `tab` prop (deleted before the commit; not in
  the PR). The shots show the rows in the tiles' code style and the new opener. They are
  not from the live Help sheet, so the sheet's own side padding is not in them.

- `make test-integration` passes on the rebased branch (head e8c3e1ab), against a
  private database (`uneasy_help_99e0aa`) on the dev Postgres container. It was not
  run before the rebase onto main, which brought Go changes (#435).

**Not run against this code:**
- The e2e suite. The change is client-only copy and markup, and no e2e spec pins the
  changed sentences (checked with `git grep`).
- A live Help sheet opened from the lobby at 375px. The screenshots use the harness
  above.

## Behaviour changes to look at before merging

- The Rankings tab gains three rows between its two opening paragraphs. Nothing else on
  any tab moves.
- The Assets opener is now a longer sentence in the owner's words. The old opener
  is gone from the tab.

## Open questions for the owner

- None.

## Noticed, not fixed

- None.
