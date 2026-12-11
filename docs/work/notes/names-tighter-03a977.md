# Tighter names: shape and clock 4px from the name, one name on "Your move · also"

Branch `claude/names-tighter-03a977`. Frontend only: no server change, no migration.

## What changed and why

The owner's ruling of 2026-12-11 ("Tighter names", Screen anatomy in the private decisions record) has three parts, built here:

- **Shape to name: 8px to 4px.** The labelled name's gap (`.player-name.labelled`, `shared/inlineText.css`) is `--space-1`, so every `<PlayerName label />` gets it: chips, bylines, the who-line, the roster, the token pips and the profile table. Where a shape is drawn by hand before its own name, the same 4px applies (list below).
- **Name to clock: 8px to 4px.** The player chip's gap (`table/PlayerRow.svelte`, `.row-chip`) is `--space-1`. `CornerMark` on the chip is absolutely placed, so the gap never reaches it. The roster's `.seat` gap is 8px for what a caller puts after the name too, so the name and its clock are grouped in `.seat-who` (4px) and the seat keeps its gap. `TokenPips` (`.who`) and the profile's `TableRow` (`.player`) already had a 4px gap between name and clock, so they are unchanged.
- **The who-line.** "Your move · also" names one other player (`MAX_NAMED_WITH_YOURS = 1` in `lib/stepHeading.ts`), then "and others". "Waiting on" keeps two. The also-line wrapped at 375px once two names came to about 19 characters together. With exactly two others owed the line reads "Your move · also ◆ alice and others".
- **The comma bug.** The comma after a name was its own span after the labelled name's inline-flex box, so a wrapped line could start with it. Each name now shares a `nowrap` span (`.who-item`) with the comma, or the "and", that follows it (`shared/StepHeading.svelte`).

Also changed: the unit tests for the also-line cap and the comma (`stepHeading.test.ts`, `components/shared/StepHeading.test.ts`, `plans/shared/steps.test.ts`), the e2e assert in `ending_vote.spec.ts` ("also X and others"), the `/dev/styleguide` label, and `docs/STYLE_GUIDE.md` (the who-line, and the labelled-name spacing).

### Shape-to-name sites

Changed (a shape directly before a name, gap was 8px):
- `ChatPanel.svelte` byline (both byline blocks, the post's and the one in the other branch): shape and author grouped in `.msg-who` at 4px. The byline's own 8px still spaces the borrowed-player tag and the mention.
- `ChatPanel.svelte` persona trigger, and the two persona option rows (own personae, and a peer's claim option): shape and name grouped in `.persona-who` at 4px. In an option the group takes the row's room, so the tick and the claim's sub-line keep their 8px.
- `chat/MentionMenu.svelte` option row: its only other child is the name, so the row's gap is 4px.
- `RetinueView.svelte` title: `.sheet-title`'s only children are the shape and the title, so its gap is 4px.
- `LawsRumors.svelte` rumour "About" line: the owner's shape and the asset's name share a group (`.lr-about-who`) at 4px; the row's own 8px still spaces the word "About" from the pair.
- `StepHeading.svelte`, `TableRoster.svelte`, `PlayerRow.svelte` and `inlineText.css` through the labelled name, as above.

Left alone, and why:
- `AssetCardSelectable.svelte` lead-mark, `TileSlot.svelte`, `RankChip.svelte` (already 4px): the brief's own exclusions (no name follows the shape).
- `ChatPanel.svelte` 1427 (the Does paragraph): a typed word space follows the shape (`{' '}`), so it is not a CSS gap.
- `PublicRecord.svelte` 183 and 204: the shape leads a plan's label or a note's words, not its owner's name (the owner is only in the row's aria-label).
- `chat/SpanHeader.svelte` 98: the shape is followed by the span's status word, not the preparer's name.

## How it was verified

- `make check-fast`: passes on the branch (lint, Go unit, svelte-check, all 4,422 Vitest tests, hooks, tooling).
- CSS pins (`cssTestKit`), each bitten by reverting its gap to 8px with `make bite`: the labelled name (`inlineText.css`), the chip's name and clock (`table/PlayerRow.svelte`, new `PlayerRow.test.ts`), the roster's `.seat-who` (`TableRoster.svelte`), and the rumour's About group (`LawsRumors.svelte`). Each fails with the gap reverted and passes as written.
- `make bite`, on `lib/stepHeading.ts`: the cap reverted to `MAX_NAMED` makes the also-line test fail; restored and passing.
- The comma test in `components/shared/StepHeading.test.ts` fails when `StepHeading.svelte` is put back to its pre-change version (no `.who-item` span to find); restored and passing.
- Full Playwright suite on the worktree's own server (`:8193`, private database `uneasy_claude_names_tighter_03a977`): 392 passed. The touched specs (`ending_vote`, `clandestinely_liaise`, `prologue_copy`) also passed on their own first.
- Screens at 375px, before and after, on the same private database with the pre-change build (a detached worktree at `b657ca4b`) and this branch. A throwaway spec (not committed) drew them.
- Go integration suite (`make test-integration`, private database `uneasy_claude_names_tighter_03a977_it`): passes, all packages.
- No watcher screen was shot, as the brief said.

### Chip row, measured at 375px

Chips fully visible in the row (`nav.players`, 4 players), before → after:

| State | Long names (Theodora, Bartholomew, Maximilian, Cassiopeia) | Short names (alice, bob, carol, dan) |
|---|---|---|
| all four owed (4 clocks) | 2 → 2 | 3 → 3 |
| two owed | 3 → 3 | 4 → 4 |
| one owed | 2 → 2 | 4 → 4 |

The count did not change in any state measured. A chip is 4px narrower (8px when it carries a clock). So the change adds a chip only where a row sits within a few pixels of fitting one more; it does not add one by itself at these name lengths.

## Behaviour changes to look at before merging

- On "Your move · also", a viewer with three others owed sees one name then "and others" (it was two).
- The `Waiting on` line and every other who-line rule are unchanged.
- The shapes and clocks sit 4px closer across the table (chips, bylines, rosters, the profile list, the retinue title, mention rows, persona rows).

## Open questions for the owner

None. The coordinator decided the two shape cases under the owner's "everywhere in the app" ruling: asset speakers (the chat byline, the persona picker and claim option, the mention rows) and the rumour "About" line take the 4px gap like any other shape. If the owner wants assets at 8px, both are a single CSS change each.

## Noticed, not fixed

- The chip row's measured count did not move (see above). If the owner wants more chips at 375px, the gap alone will not do it.
