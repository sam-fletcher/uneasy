# scene-setup-ideas-82e2c7 — hand-over note

Branch `claude/scene-setup-ideas-82e2c7`. Built from `docs/work/next/scene-setup-ideas.md` (deleted). The
two items that depend on it, `scene-in-play-and-chat.md` and `scene-start-ping.md`, are untouched.

## What changed and why

Setting a scene on a row with no plan prompt was a blank page. The form now offers **scene ideas** (they only
inspire; nothing is stored) and asks for **the situation** before Begin Scene.

**Server**
- Migration `071_scene_situation`: `scenes.situation TEXT NULL`. Additive; the old server keeps working while it runs.
- `POST /scenes` requires a non-empty situation (trimmed, ≤ `maxNarrativeLen`), stores it, no longer writes
  `scenes.prompt`; `scene.started` system_data has `situation`, no `prompt`. Missing situation → 400 "Describe the
  situation to begin. If you can't see that field, reload the page." (`requireSceneSituation`).
- **Double tap on Begin Scene.** Before: the client's `submitting` flag stops a second click from the same tab;
  on the server the active-scene check is not transactional, so two racing requests both pass it and the loser hit
  the `scenes_one_active_per_game` unique index and became a **500** ("could not create scene"; the test fails with
  codes `[500 201]` on the old handler). Now `respondCreateSceneErr` maps it to the same 409 as the check. At the
  database it was always one scene.
- `GET /api/tables/{id}/scene-ideas` (`handler/scene_ideas.go`), focus player only, main_event only.
  `row1` → the two fixed ideas; a plan resolved on the row → `follow`, its `game.FollowOnPrompt`; otherwise
  `open`, built by `buildOpenSceneIdeas` from live assets' remaining notes, active laws, active rumors, `include`
  Tones, and unresolved plans on the record (pending/resolving, with a row). Cancelled and resolved plans are out.
- `model.SceneSetupDraftPayload` gains `idea` (an array, one entry per paragraph), `idea_asset`, `idea_player_id`,
  `idea_reroll`, `situation`; the TS `SceneSetupDraft` gains the same five. (The hub re-marshals the struct, so
  both sides matter; `hub/scene_setup_draft_test.go` pins every field through that re-marshal.)
- A plan idea about someone else's plan carries `player_id`, so the form draws the preparer's name with
  `PlayerName` (their colour; the possessive stays outside), on the focus form and on the watcher's copy.
  An idea about the focus player's own plan says "your" and names no one.

**Client**
- `lib/sceneIdeas.ts`: `walkOrder` (one full cycle, pure, rng injectable) and `createIdeaWalk` (the endless walk;
  the new cycle never opens on the idea the last closed on). Fetched and shuffled once per mount.
- `SceneSetupForm.svelte`: help row ("How scenes work") → Scene idea → Where → When → Who else → The situation →
  Begin Scene. The idea's space only grows: every idea shown so far shares one grid cell and the old ones are
  `visibility: hidden`, so the cell fits the longest. The reroll is pinned top right in its own grid column.
  Draft sent on mount and on change. A reroll is local, so the "never reset before the await" trap doesn't arise;
  a failed idea fetch just leaves the form without the group.
- `shared/RerollButton.svelte` extracted from `SuggestionPicker` (keeps the `.sp-reroll` class the e2e uses).
- `lib/scenePrompts.ts` removed; `MainEventView` no longer passes `prompt`.

Readers of `scene.prompt` / `followOnPromptForRow` / `FREE_SCENE_PROMPT_FALLBACK` (grepped on this branch):
- `followOnPromptForRow`, `FREE_SCENE_PROMPT_FALLBACK`: only `scenePrompts.ts` and `MainEventView` — both gone.
- `scene.prompt`: `SceneDetailsPanel.svelte:136` (guarded by `{#if scene.prompt}`; new scenes store `""`, so the
  group just doesn't draw), its test and `SceneDetailsPanel.test.ts`.
- system_data `prompt`: `chatFeed.ts:161` (defaults to `''`) and `ChatPanel.svelte:1135/1145` (guarded). All null/empty
  safe, so scenes active at deploy and every older scene draw as before. **Nothing draws `situation` yet** — that is
  `scene-in-play-and-chat.md`.
- `game.FollowOnPrompt` stays (the endpoint uses it).

## How it was verified

Against this branch's own code, on a private database and a private server (port 8192):
- `make check-fast`: pass.
- `make test-integration` (whole suite): pass. New: `TestSceneIdeas_*` (row 1, follow, open row never leaks a
  secret / destroyed asset / torn note / non-`include` Tone / resolved plan, read from the HTTP body; 403 for a
  non-focus player; empty table is `[]`), `TestCreateScene_SituationIsRequiredAndStored`,
  `TestCreateScene_DoubleTapMakesOneScene`; unit tests `TestBuildOpenSceneIdeas_*`.
- **Bite:** removing each of the torn / destroyed / non-include / resolved filters in `buildOpenSceneIdeas` fails
  `TestBuildOpenSceneIdeas_FiltersHiddenInformation`; disabling the unique-violation mapping fails the double-tap test.
- Vitest: `sceneIdeas.test.ts` (permutation; every kind in the first round; used-up kind sits out; an asset's second
  note waits; unequal notes; the cycle seam), `SceneSetupForm.test.ts` (draft idea, plural heading, italic asset span,
  reroll only when the focus player has one, situation required, space-only-grows CSS), `sceneSetupCopy.test.ts`.
- e2e, **full suite** (`--workers=2`, 357 passed) against :8192. Specs covering scene setup: `scenes.spec.ts`
  (updated; new reroll test), `scene_setup_copy.spec.ts`; every spec that starts a scene over the API now sends a situation.
- 375px before/after shots (focus player and watcher): Row 1; an open row with all eight kinds, rerolled through
  every kind (all eight appeared in the first eight rerolls, form height only ever grew); a table with no laws or
  rumors; a follow-prompt row; an empty table (no Scene idea). "Before" came from the e2e container (`:8090`, main's
  code at the same base commit); "after" from this branch.

Not run: the idea cycle on a very large table by eye; a real phone; a tab left open across the deploy (the 400 is
asserted on the API, not seen in a stale tab).

## Behaviour changes to look at before merging

- The idea text is the server's: `Set a scene that shows why <asset> is said to be “<note>”.` Everything set into
  a template (a note, a law, a rumor, a Tone) is tidied in the sentence: whitespace and full stops at its ends are
  stripped, so a note "Loyal, for now." reads `“Loyal, for now”.` with no doubled stop, and a Tone is lowercased whole
  (player-added ones too, so a proper noun loses its capital: "touches on dragons."). Owner ruling, 2026-12-07; only
  the sentence changes, nothing stored (`tidyIdeaPiece`). A piece that is only full stops and spaces yields no idea,
  rather than an empty quote.
- Row 1 with a plan already resolved on it shows the follow prompt, not the two Row-1 ideas (the follow rule wins).
- With one idea only on an open row the reroll button is hidden (a button that does nothing).
- Watchers who arrive after the focus player stopped typing see an empty copy until the next change (the deferred
  "saving live drafts" design); the form now sends its draft on mount, so that only matters for late joins.
- The situation is capped at 1000 characters like other narrative text.

## Open questions for the owner

- None filed: the Tone casing question is answered (see Behaviour changes above).
- Choices I made where the item left room (all in the commit message too): asset ideas carry an `asset_id` beyond the
  item's `{kind,key,text,asset_name?}` shape, so every asset can take a turn before any takes a second without parsing
  keys; plan ideas carry `player_id`; the draft carries `idea_asset` (so a watcher's copy italicises the asset name),
  `idea_player_id` and `idea_reroll` (so a copy draws the same button). Row 1's two ideas travel in the draft's
  `idea` array, one entry per paragraph. `kind` is `row1` /
  `follow` in those two modes.

- Judgement calls from review, kept as they are: the "Scene idea" heading is held while the list loads and drops
  away on an empty table (a table with nothing to suggest shows no group); a failed lookup of the row's resolved plan
  falls through to the open-row ideas rather than a 500 (ideas only inspire, so degraded beats broken); the
  reroll button keeps the `.sp-reroll` class the e2e uses.

## Noticed, not fixed

- `SceneDetailsPanel.test.ts` still pins the `.prompt` styles for old scenes; `scene-in-play-and-chat.md` rewrites that screen.
- `game/scenes.go` still cites the retired `SCENES_PLAN.md` in a comment.
