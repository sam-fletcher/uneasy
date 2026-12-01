# Hand-over: marginalia mark (folded sheet) and the `written` pencil

Item: `docs/work/next/marginalia-mark.md`, deleted in this PR. Ruled 2026-12-01 (round 17,
option B; the private decisions file, "Screen anatomy", "Assets: the creation form and one
asset card").

## What changed and why

- **`LogMark.svelte`, `marginalia` family:** now the folded sheet with two written lines, the
  item's four paths exactly, on the 24-unit grid, stroked like the others. It is the note mark
  in the log (`marginalia.added`, `marginalia.edited`) and the counterpart to the tear. Why: the
  pencil reads as "edit", and the asset card's "Rename" line will use a pencil; one mark means
  "a note" everywhere.
- **`LogMark.svelte`, `written` family (new):** keeps the pencil drawing unchanged. For a
  player's own written words that are not a note on an asset. Requested by name, like `chat`,
  `clock` and `war`; no system code maps to it.
- **Tear comment:** "the hostile counterpart to the pencil" now ends "to the sheet".
- **Uses, decided one by one** (grep of `family="marginalia"`, `'marginalia'` in data, and the
  note codes):

  | Use | Choice | Why |
  |---|---|---|
  | `chatFeed.ts` `marginalia.added`, `marginalia.edited` (via `markForCode` → `familyOf`) | `marginalia` (sheet) | a note on an asset |
  | `chatFeed.ts` `marginalia.torn` → `HOSTILE_MARKS` | `tear` (unchanged) | the torn sheet; comment updated |
  | `plans/ResolvingCard.svelte:104` (the preparer's quoted `preparation_notes`) | `written` (pencil) | a player's words, not a marginalia |
  | `routes/dev/styleguide/+page.svelte` "Finished steps" quote (`otto: “Who really holds…”`) | `written` (pencil) | the same kind of line as the ResolvingCard one |
  | `RetinueView`, `AssetCardSelectable`, `ClosingStage` `family="tear"` | `tear` (unchanged) | torn marginalia |
  | `FinishedStep.svelte` doc comment ("the pencil for words someone wrote") | no change | already describes `written` |

  No system code or post type carries `written`, and preparer notes are not log posts.
- **Styleguide:** the "Finished steps" quote now uses `written`. A new LogMark cell shows the
  sheet, the tear and the pencil side by side, and the note under the LogMark cells says what
  each one is.
- **`LogMark.test.ts` (new):** pins the four sheet paths, the pencil under `written`, that the
  tear is unchanged, and that an unknown or missing family draws no path.

Stayed out of: `AssetCreationForm.svelte` and its callers (the `asset-creation-form` session).

## How it was verified

- `make check-fast` against this worktree: exit 0 (svelte-check 924 files, 0 errors; Vitest 147
  files / 2994 tests; Go vet and lint; guard and tracker tests).
- **Mutation check:** the marginalia drawing set back to the pencil fails the two sheet tests in
  `LogMark.test.ts`. Restored; the file passes 7/7.
- **Log at 375px, before and after** (game with one `marginalia.added` and one `marginalia.torn`,
  as ines, Chat tab):
  - before, `main` at `:8080`, game 523: the added note shows the pencil; the tear shows the tear.
  - after, worktree server at `:8192` (private DB `uneasy_claude_marginalia_mark_f5119e`), game 1:
    the added note shows the sheet; the tear is unchanged.
- **Resolving plan with preparer words, 375px** (Play tab, as tobias, bystander): the preparer's
  quoted line keeps the pencil.
- **15px:** not seen in the log itself, which draws marks at 16px. The styleguide cell was rendered
  at 16px and at 15px (CSS override on `.log-mark-box`, worktree server, 375px, 3× scale); both are
  legible. The shots are in the scratchpad, not the repo.
- **e2e against `:8192`:** `chat.spec.ts`, `finished_lines.spec.ts`, `retinue_pieces.spec.ts`,
  `seek_answers.spec.ts` (the four with the log, the finished preparer line, and the tear). Result
  in the PR body.
- **Not run:** `make test-integration` (no Go change in this PR); the full e2e suite; the
  `drive-plan` flow for other plans. The main checkout's `:8080` was used only for the before shot.
- Left running, for the owner to clean up: the dev games (523 on `:8080`, 1 on `:8192`), and this
  worktree's server on `:8192` with its database `uneasy_claude_marginalia_mark_f5119e`. The
  `plandriver cleanup` and the server stop were refused by the session's permission check, so
  nothing was torn down here.

## Behaviour changes to look at before merging

- Every note line in the log (`marginalia.added`, `marginalia.edited`) changes from the pencil to
  the folded sheet. The tear is unchanged.
- The preparer's quoted line on a resolving plan keeps the pencil.
- The styleguide's "Finished steps" quote uses the pencil.

## Open questions for the owner

- **The split is the board's reading, not put to the owner.** The pencil is kept for a player's
  quoted words (the resolving plan's preparer line, and the styleguide's finished step) under a
  family of its own, `written`. The owner signed off the sheet; the split was not put to the owner.
  Please confirm or redirect.
- The 15px check was done on the styleguide cell, not in the live log.

## Noticed, not fixed

- Nothing outside the scope of this item. `FinishedStep.svelte`'s comment already describes the
  split correctly and was left alone.
