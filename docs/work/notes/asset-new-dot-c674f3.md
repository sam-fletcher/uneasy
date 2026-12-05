# The blue dot on changed assets

## What changed and why

Owner ruling, 2026-12-05 (the private decisions file, Screen anatomy, "The blue dot on
changed assets"; boards SX4-00, SX4-01, SX3-02 on the "Secrets and changed assets" canvas).
Before this, a learned secret only flipped a struck eye to an open one, and nothing said an
asset had changed. Now the blue "new" dot marks it, in three layers:

1. **The chip** of whichever retinue holds the changed asset (`PlayerRow`, the corner where
   the red at-risk badge sits). Opening the retinue clears it; the cards keep theirs.
2. **The shut card**, on the mark that changed: the type glyph (asset new to the retinue; its
   notes then carry none of their own), the open eye (a secret you can newly read), the note
   count (a note added or torn). A new small variant of the corner dot (`CornerMark small`,
   8px, ringed in the card surface). Opening the card clears them.
3. **The lines**, on the opening that clears the card: each new note, torn note and learned
   secret wears the inline dot at its end, at the right of its first line. Shut the card and
   they're gone.

Retinues only: `AssetCardSelectable`'s `newMarks` / `newNoteIDs` are opt-in and only
`RetinueView` passes them (a unit test guards this). And the general rule from the same
ruling: an inline new dot sits at the end of what's new, so Laws, Rumors and treaties now
draw their dot after the text (`LawsRumors.svelte`).

**Server (migration 069, `handler/asset_news.go`).** One append-only `asset_news` row per
change (`arrived`, `note_added`, `note_torn`, `secret_learned`), with its actor (never news to
them) or, for a learned secret, the one player it is news to. Two private markers:
`player_asset_seen` (per viewer per card) and `player_retinue_seen` (per viewer per retinue,
for the chip). Routes: `GET /tables/{id}/seen/assets`, `PUT /seen/assets/{assetId}`,
`PUT /seen/retinues/{playerId}`; monotonic like the Laws markers, no broadcast. A marker is
clamped to the newest change its own player could be shown (no one else's learned secret), and
the PUTs answer 204 with no body, so a crafted request can't learn whether someone else's
grant inserted anything.

- **Learned secrets** are recorded inside the two secret-visibility queries themselves
  (`GrantSecretVisibilityForAsset`, `AddSecretVisibility`), via a CTE over the rows the grant
  really inserted, never for the secret's author. So a take, a tear, Seek Answers, Liaise's
  share and Spread Rumors' hidden source all light it without per-route code.
- **The rest** go through `recordAssetNews` beside each raw write, in the same transaction:
  `breakAssetWrites` (tear, and the blank-asset destroy; only when the tear really tore),
  the main-character swap's tear, `takeAssetWrites`, the war seizure (its transfer, record,
  secret grant and claim fulfilment are now one transaction), `createAssetWithFirstMarginalia`
  (every creation and introduction), conscription, the Make Introductions journey note, the
  Shake-Up title. `AddMarginalia` records after the note is stored, best effort, and logs a
  failure. A guard test (`TestAssetWritesRecordNews`) fails a handler file that makes one of
  those writes and records nothing. It checks per file, not per call, so a second write in a
  file that already records is not caught. The Prologue and lobby files are exempt with
  reasons.
- **Whose change** never depends on who clicked, so the same event lights the same dots
  whichever player's Ready (or a timer) resolved it:
  - a new asset: its creator (`CreatorID`);
  - a note added: its writer; a Shake-Up title: the spender;
  - a tear: its breaker;
  - an arrival by a take (any plan, a war seizure, a trade, a gift): no actor, so news to
    everyone, the receiver included even when their own click made it.
- **Nothing before the Main Event** is recorded: the query checks the phase, and the Prologue's
  own writes don't call it (the claim uses `createAssetRows`, the creation without the record,
  so its statement budget holds at 23). Ruled by the owner 2026-12-05: kept as built.

**Client.** `$lib/assetNews.ts` (pure: card marks, lines, chip dots, markers) and
`$lib/assetNewsState.svelte.ts` (the page's copy). The page reads the news on every
(re)connect, when the window comes back, and 300ms after any event that changes an asset
(the event can't say who it's news to without leaking a learned secret, so it asks).

## How it was verified

- `make check-fast`: green (3663 Vitest tests, lint, hooks, tracker).
- After review: `TestAssetNews_CreationIsTheCreatorsWhoeverClicks` (a Spread Propaganda
  artifact written by the preparer, then by a perform-steps stand-in: the same dots),
  `TestAssetNews_TakeByAPlanIsNewsToAll` (give_peer) and
  `TestAssetNews_MarkersSayNothingOfOthersSecrets`. Each was made to fail: an unnamed creator,
  the receiver as a take's actor, the clamp counting every row.
- `make test-integration` on a private database: green. The first run caught the
  Prologue claim going over its statement budget (24 > 23), fixed by `createAssetRows`. 12 new
  `TestAssetNews_*` tests (each change type, own changes left out, other players' markers untouched, the learned secret
  after a take and after a tear, edits not news, unreadable secrets light nothing, the two grant
  queries, both markers, other tables refused, nothing before the Main Event). Each was made to
  fail: dropping the tear record, the author filter, and the phase gate and actor filter.
- e2e on this worktree's own server (`:8152`, private DB): new `asset_new_dot.spec.ts` (alice
  and bob in two browser contexts: bob adds a note, alice sees chip → count dot → line dot, the
  line dot gone after shutting; bob writes a secret, nothing lights for alice; alice tears his
  note, her own tear lights nothing for her and the learned secret lights chip → eye → secret
  line; bob sees the torn line). Also `retinue_pieces`, `seen_across_devices`, `public_record`,
  `main_character_give_away`: 31 passed.
- 375px before (main on `:8080`) / after (`:8152`) shots of the chip, the shut retinue, the open
  card, a scene-setup picker (no dots while the chip is lit) and the Laws list: in the PR.
- Not run: the full e2e suite.

## Behaviour changes to look at before merging

- Every take, tear, note and creation now writes one more row; every secret grant one per
  secret newly readable. Clients fetch `GET /seen/assets` once (debounced) after any asset
  event.
- **Your own chip: red wins.** When one of your assets is at risk, your chip shows the red badge,
  never the blue dot. Seeded and new assets have one note, so this is most of the time (the e2e
  shows it for bob). Ruled by the owner 2026-12-05: kept as built.
- **Whose change follows the change, not the click** (above). Consequences worth a look:
  - `CreatorID` is the preparer for a Spread Propaganda artifact, a Propose Decree resource and a
    Make Introductions peer, even when a Make Demands stand-in or a mar's assigned writer typed
    it. Such an asset is never news to the preparer, and is news to the writer.
  - A take lights the receiver's own chip and card, and is news to the player who gave it
    away as well.
- A destroyed asset (tombstone) still wears its torn-note dots.
- Laws, Rumors and treaties: the new dot moved to the end of the first line. A new entry's text
  is a dot narrower, so it can wrap one word earlier than it would without the dot.

## Open questions for the owner

- Nothing before the Main Event lights the dot: ruled by the owner 2026-12-05: kept as built.
- Red at-risk badge or blue dot on your own chip when both apply: ruled by the owner 2026-12-05:
  kept as built (red wins).

## Noticed, not fixed

- `HelpContent.test.ts` matched the note count's markup to the closing tag, so any `{#if}` after
  the number broke it; its regex now allows Svelte's anchor comments.
- A Liaise "keep secret" is authored as the asset's owner whoever types it, so one a Make
  Demands stand-in writes is never news to that owner: `next/asset-dot-liaise-standin-secret.md`.
- **A known small window:** news is ordered by its BIGSERIAL id, assigned at insert, not at
  commit. If a long transaction inserts a row, and a viewer opens the card (marking past that
  id) before it commits, that row is skipped for them. The window is one transaction's length.
- The table page needs no reset of the asset news on moving to another game: the root layout
  keys the page on the table id, so it remounts.
