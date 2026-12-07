---
title: "Scene setup: scene ideas from the table, and the situation in the play area"
order: 74
---

Built from the scene-prompts design board (private canvas "Uneasy · Scene prompts", pages `p2`–`p4`;
the rulings are in the private decisions file, "Setting a scene: prompts and suggestions", and the
rulings file, "The follow prompt is an idea"). Boards: `SP4-00`, `SP4-01`, `SP4-02` (the form),
`SP2-01`/`SP2-02` (the idea's space), `SP3-00` (the plan idea), `SP3-01` (the cycle).

## The form (`SceneSetupForm.svelte`)

- **Order:** the help row, renamed **"How scenes work"** (contents unchanged); **Scene idea**;
  Where; When; Who else is here; **The situation**; Begin Scene.
- **"Prompt" becomes "Scene idea"** ("Scene ideas" on Row 1). What sits under it only inspires and
  is never saved. Row 1: the two fixed ideas, no reroll ("Set a scene that shows what your character
  wants most, and why it's out of reach." / "Set a scene of your character confronting someone who
  took something from them."). After a plan: its follow prompt, no reroll. An open row: one idea,
  with the existing reroll button pinned top right. **An open row with no ideas at all shows no
  Scene idea group.**
- **The idea's space only grows:** it fits the longest idea shown so far and never shrinks back
  while the form is mounted.
- **The situation is required:** a textarea (4 rows), placeholder "What is happening as the scene
  opens?", capped at `TEXT_LIMITS.NARRATIVE` with `CharCounter`. Begin Scene stays disabled until it
  has text, as for a place and a time.

## Where the ideas come from

- **A new `GET /api/tables/{id}/scene-ideas`**, like `asset-suggestions`: the server builds the
  whole list for the current row and returns it in one response, because the server owns the
  hidden-information filtering. Shape: `{ "mode": "row1" | "follow" | "open", "ideas": [{ "kind",
  "key", "text", "asset_name"? }] }`. `row1` returns the two fixed ideas; `follow` returns one, the follow prompt
  from `game.FollowOnPrompt` for the latest plan resolved on the row (the server stays the source of
  the follow prompt, so `frontend/src/lib/scenePrompts.ts`'s client copy and
  `FREE_SCENE_PROMPT_FALLBACK` go); `open` returns every idea the table yields, any order.
- **Five templates**, worded by the owner (approved 2026-12-07). The server fills them:
  - an asset (`kind` = its type: peer, holding, artifact or resource), one idea **per remaining
    note**: "Set a scene that shows why *{asset}* is said to be “{note}”." An asset with no remaining
    notes yields nothing.
  - a law: "Set a scene of your character living under (or breaking) the law: “{law}”"
  - a rumor: "Set a scene of your character reacting to the rumor: “{rumor}”"
  - a green Tone (`tone_topics.status = 'include'`): "Set a scene that touches on {tone}."
  - a plan on the record not yet resolved, by plan name and preparer: "Set a scene where your
    character readies a long-laid scheme for {player}'s {plan}." ("your {plan}" when the preparer
    is the focus player).

  Only live assets and remaining marginalia; never a secret, a destroyed asset, a torn note, or a
  Tone that isn't `include`. An asset idea also carries `asset_name`; the client draws that span of the
  text in italics (house rule for asset names), so the server never sends markup.
- **The cycle runs on the client**, as a pure function with a unit test, over the `open` list:
  eight kinds (peer, holding, artifact, resource, law, rumor, Tone, plan). Each round, every kind
  with an idea still unseen gives one, in a fresh shuffle of the kinds; a kind that has shown
  everything sits out until every kind has, then all starts over. Within an asset kind, every asset
  gives one note before any gives a second. The first idea is the walk's first. The walk is fetched
  and shuffled once per mount: a reload starts a fresh walk, and table changes while the form is
  open are not picked up (an idea naming something just changed is harmless: it only inspires).

## Watchers, and what's stored

- **`model.SceneSetupDraftPayload` (Go, re-marshalled by the hub) and its TypeScript twin gain
  `idea` and `situation`** strings. Both must be added on both sides, or watchers silently never
  see them. The idea is public table data; the situation never carries secret text. **Send the draft
  on mount** as well as on change, so a watcher sees the first idea (today the draft is null until
  the first change).
- **A migration adds `scenes.situation TEXT NULL`.** `POST /scenes` requires a non-empty situation
  (400 otherwise) and stores it; it stops writing `scenes.prompt` (new scenes store ""), and the
  `scene.started` system post gains `situation` in its `system_data` and stops sending `prompt`. Old
  rows keep their `prompt`; the client keeps reading it for old scenes (`scene-in-play-and-chat.md`
  says how they're drawn). The situation is drawn by that item, not this one.

## Deploy

- **One-way door:** the migration. It is additive and nullable, so the old server keeps working
  while it runs. Scenes already active at deploy, and every older scene, have no situation.
- **A tab still on old code** posts a scene with no situation and gets the 400. Its error line shows
  the server's message as-is, so word it for that reader: "Describe the situation to begin. If you
  can't see that field, reload the page."

## Verify

At 375px, as the focus player and a watcher: Row 1; an open row, rerolling through every kind on a
seeded table, and one table with no laws or rumors; a follow-prompt row; a table with nothing, where
Scene idea is absent. Before and after shots of the form. Unit-test the cycle (no repeat before the
list is exhausted; a used-up kind sits out; an asset's second note waits for every asset of its kind)
and the endpoint's filtering (secrets, destroyed assets, torn notes, non-`include` Tones, resolved
plans all absent).
