---
title: "Retire the asset crest: type icons and the die on asset log lines, the die on the Refresh heading"
order: 75
---

The owner's ruling (2026-12-08, the private DECISIONS, "Chat and the action log"): the
crest (`LogMark` family `asset`, a shield shape) is retired. It read as a shield, and
no other screen drew it, so nobody learned it. Each asset log line now wears what the
rest of the app shows for that asset.

| Line | Code | Mark now | Mark after |
|---|---|---|---|
| a new asset | `asset.created` | crest | the asset's type icon (`AssetTypeIcon`) |
| a rename | `asset.renamed` | crest | the asset's type icon |
| a new main character | `asset.main_character` | crest | the peer icon (a main character is always a peer) |
| a refresh | `asset.refreshed` | crest | **the die** (`LogMark` family `roll`), faint like every log mark, never orange |
| taken, destroyed, leveraged | `asset.taken` / `destroyed` / `leveraged` | crossed swords | unchanged. A forced leverage must **not** take the die: it's hostile, and forcing leverage yields no die |
| Propose Duel's finished "Stakes set" line | (not a log line) | crest | the peer icon (both duellers are peers) |

And the plan page's **Refresh heading** takes the die, so the action, the card's
leveraged die and the log line share one mark.

**Where:**
- **The log row:** `ChatPanel.svelte:1295` renders `logMark(markForCode(post.system_code))`.
  `markForCode` (`chatFeed.ts`) sees only the code. The routing stays pure: route
  `asset.refreshed` to `roll` through `CODE_MARK_OVERRIDES`. For created, renamed and
  main_character, the row needs the asset's type. Look it up from the post's
  `system_data.asset_id` in ChatPanel's `assets` prop (`ChatPanel.svelte:131`, the full
  list; the client keeps destroyed assets too), and draw `AssetTypeIcon` at 16px in the
  `.log-mark` slot, in the slot's faint colour. This also covers posts written before the
  change, since none of them carry a type. If the asset isn't found, the slot stays
  empty (same width), as for any unknown family. Never fall back to the crest.
- **The duel line:** `plans/ProposeDuelPanel.svelte:166`,
  `{#snippet mark()}<LogMark family="asset" />{/snippet}` becomes the peer `AssetTypeIcon`.
- **The Refresh heading:** `PlanPanel.svelte:560`, `<h3 class="sub-heading">Refresh</h3>`.
  Put a 16px `DieMark` before the word, inside the heading, `aria-hidden` (the word says
  it). The Power, Knowledge and Esteem headings above it carry no mark; leave them alone.
- **Remove the `asset` family** from `LogMark.svelte` (the crest path, `:56-58`) and from
  the `/dev/styleguide` route (its family list, `:716`, and the duel demo, `:1385`).
- **Style guide, "Log marks":** the count of marks, and rule 1 (one mark per family). The
  asset family's routine lines now wear the asset's type icon, refresh wears the die,
  and the hostile-verb amendment's asset half (crossed swords) stands. Rule 5 (house marks
  are drawn in `LogMark`) gains the one exception: an asset line borrows `AssetTypeIcon`,
  the app's own mark for an asset.
- **Tests:** `chatFeed.test.ts:1023,1076-1077` (routing: `asset.refreshed` → `roll`;
  created and renamed no longer route to a crest, so test the new row-level choice where
  it lives), `components/chatFeed.render.test.ts` (search it for the asset family), and the e2e
  specs that cover ChatPanel, PlanPanel and ProposeDuelPanel (`make pr-precheck` lists them).

**Screens, 375px, before and after:** the chat log with a new asset of each of two
types, a rename, a main-character line, a refresh line and a destroyed line; the plan
page's Refresh heading; Propose Duel past setup ("Stakes set").

Done when `make check-fast` passes, the covering e2e specs pass against the worktree's
own code (`test-worktree`), and the draft PR shows the before/after shots.
