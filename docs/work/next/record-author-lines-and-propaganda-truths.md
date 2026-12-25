---
title: "Public Record: Propaganda's changes join the truths, and every entry says who and on which row"
order: 340
---

Build the ruling [Who, when and editing on the record](../../decisions/screen-anatomy/who-when-and-editing-on-the-record.md),
its first two parts. Boards: `TR2-00` to `TR2-03`, `TR2-22` and `TR2-23` on its canvas (`TR2-21` lost).

**Propaganda's changes become a truth.** `spCreateArtifactLocked` (`handler/plan_spread_propaganda.go`) should
also call `CreateTruth`, in the same transaction, with the caller as `author_id` (a Make Demands stand-in included). The text is
the narration alone, without "The changes society undergoes: ". The chat post or log line stays. Broadcast
`truth.declared` through `tx`, which sends it after the commit, as Seek Answers does, so open pages list it and the
Rumors dot lights. No backfill: the owner says no production game has used Spread Propaganda.

**The author line and the row** (`LawsRumors.svelte`):

- Truth: "Learned by" for a plan of type `seek_answers`, "Caused by" for `spread_propaganda`, then the plan's
  **preparer**, never `author_id`, then "on Row N".
- Law and rumor: "on Row N" after the last byline, or "in the Prologue" where `origin_plan_id` is null (in play only
  the Prologue writes those; the dev seeder, `gametest/seed.go`, does too). "Spread by Unknown on Row 5" for a hidden source.
- N is the origin plan's `row_number`: a plan resolves on its own row, and a counter-propaganda is a plan of its own.
- Treaty: "on Row N" after the names, from `wars.ended_at_row`, which `ListTreaties` doesn't send yet. **Not** the origin
  plan's row, which is when the war began.
- The "Laws, rumors and tones" card (`peek/RecordCard.svelte`) gets no bylines and no rows.

**Text this makes false:** `docs/style/components/public-record-lists.md` ("no byline and no Edit button"); the comment
above the truths in `LawsRumors.svelte`; "Only Seek Answers writes them" in `handler/laws_rumors.go`; `CreateTruth`'s
comment in `db/queries/laws_rumors.sql`; `Truth` in `frontend/src/lib/api/types.ts` (Seek Answers only); and "a truth has
no byline" in `handler/truth_author_test.go` and `handler/cascade_keys_integration_test.go`. That test still holds: the
author stays on the server, since the line names the plan's preparer. Migration 083's comment is history: leave it.

**Look at:** 375px and 360px, with the longest player names (20 characters), on a law with two bylines and on a treaty
three players agreed to.
