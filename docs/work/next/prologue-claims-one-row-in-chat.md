---
title: "A Prologue claim is one row in the chat, with its lines inside"
order: 150
---

Playtesters found the Prologue's chat overloaded with log lines. **What to build is ruled:**
[The Prologue's chat](../../decisions/the-prologues-chat.md) (owner, 2026-12-27). Read it first. It names the boards
(`PC4-…`); the canvas is private, so what they show is described here.

**Today.** A claim posts two to six log lines (four to six in the game the board measured), one under another, with
nothing holding them together:
"alice claimed Underground and created the holding *The cistern under the chapel* with marginalia: “…”", "alice took …
from dave", "alice added marginalia “…” to …", and so on.

**The shut row** (`PC4-00`), 44px with a hairline under it, a `tapRow.css` disclosure row like `SpanHeader`:

- the player's shape and name in their colour; the tile's glyph (16px) and name, both deep gold (`--color-text-gold`), at 16px;
- at the right, "2 made, 1 taken" in `--color-text-secondary` at 14px, then the caret. Both stay when it is open;
- a long player name drops the tile's name to a second line; a 20-letter name with no spaces must break, not run under
  the counts (`PC3-13`). Two claims in a row have no gap between them, only the hairline.

**Opened** (`PC4-11`, `PC4-22`), indented behind the thin `--color-border` rule that plans use, 14px. bob's claim of The
General ("1 made, 2 taken") reads, whole:

    [peer]      Master Finch                                 white; the main character's name
                [sheet] Won the war and lost the peace       this sheet is gold: the tile gave the note
    [artifact]  The broken standard of the Ninth             gold, icon too
                [sheet] Carried home by the only man…        faint sheet, secondary words
    [holding]   Took The rose garden at Ashby from carol     blue (--color-highlight), icon too; carol in carol's colour
                [sheet] My soldiers are quartered among the roses now
    [holding]   Took The old customs house from erin         blue, icon too; erin in erin's colour
                [sheet] Requisitioned for the winter stores

- A law or rumor is its icon in gold, then its words in main text, no quotation marks.
- An asset made from a card is its type icon (secondary) and its name in main text.
- "No other asset, 16 on every track" comes last, faint, behind the dash it has now (`NoAssetGlyph`).
  The number is `points` in the line's `system_data`. If `points` is missing, show the line's own words, as
  stored: lines from 9 and 10 December 2026 have none and say "gained ANY, with no asset" (or "a wild rank"). Test for
  the missing `points`, not for the dates.
- Asset names still press (asset peeks), inside the open claim only: the shut row holds no asset name.

**The map pin** for Hailing From is a new mark: a teardrop with a small circle in it, stroked like the rest. Add it to
`LogMark`, the style guide page and [Log marks](../../style/components/log-marks.md). The title's glyph is the
`marginalia` sheet, the law's `law`, the rumor's `rumor`.

**What to build on**

- This is drawing only: no server change, and it works for games already under way. A claim's posts are written in one
  transaction, so they share one `created_at`. The first is `asset.created` with a `tile_id` in its `system_data`; the
  rest are the posts right after it with the same `created_at` and one of the codes `asset.created`, `asset.taken`,
  `marginalia.added`, `law.enacted`, `rumor.created`, `prologue.slot_any`. A claim that ends a round can also
  post `prologue.round_ended` (if a peer was gained) and `prologue.round_started` (if a round follows) in that
  transaction: those stay outside.
- **Match on the codes, never on the time alone.** PR #638 passes the reader's unsent messages to `buildFeedItems` too,
  with negative ids and no `system_code`. A line with a new `tile_id` always starts a new group (`prologue.slot_any`
  carries its own claim's `tile_id`, so only `asset.created` starts one).
- A note belongs to the asset its line names: match `marginalia.added` to it by `system_data.asset_id`. One whose asset
  the claim neither made nor took is a title's note, on the main character.
- Add a claim group to `buildFeedItems` in `lib/chatFeed.ts`, beside `scene-group` and `plan-group`.
- The tile's name comes from the first line's body ("claimed X and created"), or from the sheets by `tile_id`; the
  category says which glyph. Asset names and notes come from the lines' own bodies, as they were at the time.
- A take's type icon: `assetTypeForLogPost` returns null for `asset.taken` today, so extend it (the line has `asset_id`).
- `asset.created` before 2026-12-09 has no `tile_id`: draw those claims as today.

**Traps**

- **It never opens by itself.** Plans and scenes open while the unread divider is inside them (`isPlanExpanded` in
  `ChatPanel.svelte`). A claim opens only by a tap. A jump to a post inside one lands on its row and leaves
  it shut, so `findCollapsingContainers` must not open it. It carries no blue dot.
- **A jump must find the row.** The jump effect and `holdPlace`'s re-scroll (`ChatPanel.svelte`) look up
  `[data-post-id="<target>"]` and stop silently if nothing matches, so a jump to a line in a shut claim would not scroll
  or pulse, though a phone would still switch to Chat. Give the row the `data-post-id` of the claim's first post (what
  counts as seen needs it too), and have both turn an inner post's id into its claim's row.
- **The unread divider goes above a claim, never inside it,** or a shut claim would hide it. "N new" still counts posts.
- **The time.** A log line shows its time chip on a tap, but a tap on this row folds it. So the row shows no time, as a
  plan's header doesn't, and the lines inside keep theirs. All of a claim's lines share one time.
- **What has been seen:** a post inside a shut claim counts as seen when the row is, as for a folded plan
  ([The chat feed](../../style/components/chat-feed.md)). Otherwise the Chat tab's dot never clears.
- **A window can start mid-claim** (older posts not loaded yet). Lines with no first line are drawn as today until it loads.
- **Colour is never the only signal:** "Took … from" is written out, and a screen reader hears the whole row
  ("alice claimed Underground: 2 made, 1 taken").
- The serving marginalia of a made peer may later be sealed until its round ends
  ([its item](prologue-seal-serving-marginalia.md)); it would then be a line in here.
- PR #638 (your own message from the tap) changes `ChatPanel.svelte` too. If it is still open, start from its result.

Update the style guide: [the chat feed](../../style/components/chat-feed.md) (the claim row, and no blue dot on it),
[log marks](../../style/components/log-marks.md) (the hostile-verb amendment gives every `asset.taken` the swords) and
[the player row](../../style/components/player-row.md) (its blue dot covers "a shut chat
span"). Two more pages say things this breaks:

- [Inline text](../../style/inline-text.md): the exceptions table calls a set piece's peers "the one place an asset takes
  a colour of its own". Add a row for a line inside a Prologue claim: "Italic. Gold if the tile gave the asset, take blue
  if it was taken, otherwise the text's colour", and drop "the one place".
- [Colour](../../style/colour.md): in "Gold: two tiers", add to deep gold's jobs "in a Prologue claim, what came from the
  tile". Say that the claim's row and rule set it apart from an important log line, whose own words are gold. In "Meaning
  colours", add to blue "a take, always beside the word Took or Takes".

**When it is built,** delete the line "The claim rows: not built yet." from the decision (the other line there is
[the pips'](record-pips-open-the-chat.md)). Delete "not built yet" from the notes that point to it in
`chat-and-the-action-log.md` (two) and, under `screen-anatomy/`, `marks.md` and `several-players-acting.md`, and in
`prologue-points-replace-any-the-screens.md`.

**Verify** at 375px with three and five players: a returning player with a round of new claims, a claim that ends a
round, a law, a rumor, a title, Hailing From, a claim with two takes, and one with no other asset.
