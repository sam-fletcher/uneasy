# scene-in-play-and-chat-e861c9 — hand-over note

Branch `claude/scene-in-play-and-chat-e861c9`, built on #365 (merged: it added `scenes.situation`, scene ideas
and the setup form). Built from `docs/work/next/scene-in-play-and-chat.md` (deleted). `scene-start-ping.md` is
untouched.

## What changed and why

The scene was drawn three ways (Play's Prompt group, chat's banner, the log) and ended with an automatic
Public Record entry nobody wrote. It now reads as one sentence, is claimable where the talking happens, and
ends with a line the focus player writes.

**Play (`SceneDetailsPanel.svelte`)**
- A centred sentence: the time ("Meanwhile" for simultaneous, else the label or typed note), **At** the place's
  card (a custom place is its name), **With** the cards of those present, the focus player's main character
  first. Under it, "<Player> sets the scene" and the situation, only when there is one.
- Cards say "Played by …", or **Not claimed in chat yet** for an unplayed peer. The Prompt group, the "Focus:"
  line and Play's **Take over** button are gone.
- The focus player ends the scene in a section of its own: **For the Public Record**, centred between two
  hairlines (the plan sheet's track heading, reused from `planPanel.css`), then a wrapping textarea at least a
  tap target (44px) tall (75 characters, counter) and End Scene, disabled until the line has text. The section
  is set off by 24px above it (the 16px step gap plus `--space-2`), the plan panel's gap between larger parts.
- **Everyone else sees that screen as a watcher's copy** (`data-watching` and `copyGuard`, as the setup form
  does): the same pieces in the same words, grey, the field empty and disabled, End Scene greyed out and doing
  nothing. Only the focus player ever acts. The cards' disclosures still open.
- A scene with no situation but a stored prompt shows the prompt in the situation's place ("The prompt"), so
  nothing a game parked at deploy showed in Play goes away.

**Chat (`ChatPanel.svelte`, `chatFeed.ts`, `SpanHeader.svelte`)**
- A title card: time over place ("Meanwhile" for Simultaneous, as in Play; a holding's name in italics, a typed
  place plain), the situation as the scene's first words (drawn only here, from the `scene.started` post), then
  "With A, B and C".
- Speaker list gains **Claim and speak as**, listing the scene's unclaimed peers (not for the focus player; the
  owner's name beside each is drawn in their colour).
  Picking one claims at once and switches the box to them. A lost race shows "Someone else just claimed them."
  and the box stays as it was.
- A finished, collapsed scene folds to its record line, with "· N messages" after it.
- Old scenes (no `situation`) get the same card with no opening; a stored `prompt` is still drawn in chat.

**Server**
- `POST /end-scene` takes `record_line` (required, trimmed, at most 75, mirrored in `textLimits.ts`). For a turn
  scene the `scene_entries` body is `"Scene: " + record_line`, so `sceneSummary` keys on it as before, with no
  migration. `scene.ended`'s `system_data` gains `record_line`. Plan scenes keep the automatic entry.
- `ClaimScenePeer` now posts `scene.peer_claimed` (Default severity, `scene_id` set, body "<player> now plays
  **<peer>**", `system_data` `{scene_id, peer_asset_id, player_id}`). Its log mark is already the scene family by
  the client's dot-prefix lookup, so no map entry was needed (a test row pins it).
- `scene.started`'s `system_data` gains `location_holding_id` (null for a typed place) so the chat can tell a
  holding from a typed place; scenes from before it is sent draw the place plain, as they did.
- New query `EndSceneOnce :execrows`: only the request whose UPDATE matched writes the entry and the post.

**Public Record**: a scene line wraps to two lines then cuts (clamp 2); the row number column is 28px, not 36.

### How today's code guarded a double tap on End Scene
Only the sequential case. `EndScene` was `UPDATE … WHERE ended_at IS NULL`, and the handler wrote the entry only
if `loadActiveScene` still found a scene, so a second tap a moment later wrote no second entry (but did post a
second bare `scene.ended`). Two *concurrent* taps both passed the read and wrote two entries. The client's
`endingScene` flag only covers one tab. Now `EndSceneOnce` decides the winner in the database, and the loser
gets 409 "That scene has already ended." Proven by `TestEndScene_DoubleTapMakesOneEntry`, which fails (codes
[200 200]) with the guard removed.

### Every reader of what changed
- **`scene.prompt`** (the column): `frontend/src/lib/api/scenes.ts` (type); `ChatPanel.svelte` (draws
  `.scene-prompt` for an old scene); `handler/scenes.go` (a comment: new scenes store none).
  `SceneDetailsPanel` no longer reads it.
- **`system_data.prompt`** (in `scene.started`): `chatFeed.ts` `parseSceneStartedData`, then `ChatPanel`
  (old scenes only).
- **The `scene.ended` post**: `chatFeed.ts` (closes the scene's group; `sceneRecordLine` reads `record_line`);
  `ChatPanel.svelte` (the fold); `handler/plan_scenes.go` (ends plan scenes, no `record_line`);
  `handler/turn.go` (emits it). The WS `SceneEnded` event is read in `routes/table/[id]/ws-handlers.ts`
  and was not changed.

## How it was verified (and what did not run)

Against my own build on a private server and private database:
- `make check-fast`: passed (Go unit, svelte-check, Vitest, lint, tracker).
- `make test-integration` on the private database: passed. New: `scene_record_claim_integration_test.go`
  (line required; line is the entry; double tap makes one entry; claim posts a line; two claims, one wins).
  Callers of `/end-scene` in the older integration tests now send a line.
- Playwright against my server: `scenes.spec.ts` 7/7 (two new: claiming in chat; two players claim the same
  peer), `chat.spec.ts`, `public_record.spec.ts`, and the whole suite (result in the PR). All `/end-scene`
  call sites in specs and helpers send a line.
- 375px before/after shots (in the PR): the focus player; a player with a peer present; one without; the claim
  list; after claiming; losing the race; ending with and without a line; a 75-character record line; an old
  scene in Play and in chat.
- Bite checks (undo the fix, watch the test fail, restore): the double-tap test (above); `claimablePeers` offering
  the focus player nothing; the folded finished scene (and its message count); the two-line clamp and 28px row
  number on the record; the watcher's copy; the old prompt in Play; "Meanwhile"; a typed place drawn plain; the
  44px field and its measured border.
- **Did not run:** a real phone; the production deploy path; an old tab against the new server (reasoned only:
  it gets the worded 400 on End Scene and draws `scene.peer_claimed` as a plain scene-marked log line).

## Behaviour changes to look at before merging

- **End Scene needs a line.** An old tab that doesn't send one gets 400 "Write a line for the Public Record to
  end the scene. If you can't see that field, reload the page."
- **Ending with no active scene is now 409** ("there is no scene to end"); before it was 200 and a bare
  `scene.ended` post.
- **Claim refusal text** changed from "peer is not available to take over" to "Someone else just claimed them."
  A repeat claim by the same player is a 200 no-op (no second post).
- Play no longer has Take over; claiming happens only in chat. A peer nobody claims is "Not claimed in chat yet".
- Chat participants in the title card are names only (no owner colour): `system_data.participants` holds
  strings.
- No migration. Active scenes begun before #365 have no situation and draw without a setter line.

## Open questions for the owner

None. The owner ruled on the two filed earlier (2026-12-07, in the private decisions file): the record line is
capped at 75 characters, with the two-line clamp kept as the fallback; and "Days later" stays at
`--text-heading` (18px), the type scale gaining no step. Both question files are deleted.

## Noticed, not fixed

Nothing outside this item.
