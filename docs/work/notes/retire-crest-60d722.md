# Retire the asset crest

Tracker item: `retire-the-asset-crest` (deleted in this PR). The owner's ruling of
2026-12-08 retired the crest, the shield-shaped `LogMark` family `asset`. Each asset
log line now wears what the rest of the app shows for that asset. Frontend only.

## What changed and why

- **Asset log lines** (`chatFeed.ts`, `ChatPanel.svelte`):
  - `asset.created` and `asset.renamed` wear the asset's type icon (`AssetTypeIcon`).
    The type is looked up from `system_data.asset_id` in ChatPanel's `assets` list
    (the client keeps destroyed assets too). The lookup lives in a pure function,
    `assetTypeForLogPost`, beside `markForCode`, so it is unit-tested without rendering.
    A line whose asset is not in the list gets an empty slot, never a crest.
  - `asset.main_character` wears the peer icon, with no lookup (a main character is
    always a peer).
  - `asset.refreshed` wears the die: `CODE_MARK_OVERRIDES` routes it to `roll`.
  - `asset.taken`, `asset.destroyed` and `asset.leveraged` keep the crossed swords.
    A forced leverage is `asset.leveraged`, so it never gets the die.
  - `markForCode` still returns `asset` for created, renamed and main_character, so the
    "every family has a mark" test keeps its row. `LogMark` no longer draws `asset`.
  - The icon sits in the `.log-mark` slot's faint ink. `AssetTypeIcon` paints itself
    `--color-text`, so ChatPanel overrides it to `inherit`, as TileSlot does.
- **Propose Duel's "Stakes set" line** (`ProposeDuelPanel.svelte`): the peer icon in the
  step's faint mark slot, with the same colour override (scoped to the stakes wrapper).
- **Plan page Refresh heading** (`PlanPanel.svelte`, `plans/planPanel.css`): a 16px
  `DieMark` before the word, inside the heading, in the heading's own gold. The heading
  becomes a flex row (`.refresh-heading`) so the die centres on the capitals.
- **Removed**: the `asset` drawing from `LogMark.svelte` (the crest path and the
  `family === 'asset'` branch), and the `asset` entries on `/dev/styleguide` (the family
  list and the duel demo, which now shows the peer icon).
- **Stale comments reworded**: `LogMark.svelte` (the hostile-mark comment on crossed
  swords), and the hostile-mark note in `chatFeed.ts` ("crest + broken crest").
- **Style guide** (`docs/STYLE_GUIDE.md`): the component table row, the Log marks
  section (counts, rule 1, rule 5's one exception, the hostile-verb amendment), the
  asset-line rules (a new "Asset lines" paragraph), the log-line bullet, and the
  DieMark row. **The mark count was wrong before this change.** The old text said
  "14 chat-log families plus three named" and left out `written`, which is also named
  by name. It now reads 13 chat-log families plus four named (`chat`, `clock`, `war`,
  `written`), still 17 in total.

## How it was verified

Against this worktree's own code, unless marked otherwise.

- `make check-fast`: passes (EXIT 0). That covers Go unit, vet, lint, svelte-check,
  Vitest (189 files, 3947 tests), Prettier, knip and the tooling tests. Two earlier runs
  failed on an unused import and on Prettier formatting; both are fixed.
- `make test-integration` on a private database (`uneasy_claude_retire_crest_60d722`,
  dropped at the end of the session): passes. Only Go code is exercised, and this PR
  changes no Go, so the run is a check of the database path, not of this change.
- **New tests bite.** For each of four fixes I broke the code, watched the test fail, and
  restored the file byte-for-byte: the refresh routing (`asset.refreshed` → `roll`), the
  main-character peer branch, the Refresh heading's die, and the duel's peer icon.
- **e2e**, on the worktree's own server (`E2E_BASE_URL=http://localhost:8192`, private
  database): `chat.spec.ts`, `prep_copy.spec.ts`, `plan_rows.spec.ts`,
  `propose_duel.spec.ts` and `styleguide.spec.ts`, 54 passed. `prep_copy` is the spec
  `pr-precheck` maps to PlanPanel and `chat` to ChatPanel. `plan_rows` covers the Refresh
  row, `propose_duel` the duel's finished line, and `styleguide` the route I edited.
  **Not run:** the full e2e suite, and the nightly one.
- **Screens, 375px, before and after.** "Before" is `origin/main`'s build, served on the
  same database and the same game, so the only difference is the code. Pictures are on the
  PR. Game 67 for the chat log and the Refresh heading (bob holds focus); game 68 for the
  duel (alice).
  - Chat log, Hide edits on, as alice: created holding, created artifact, created peer,
    created holding; leveraged, destroyed, torn, scene, refreshed, torn and destroyed
    peer, main character. The before shot shows the crest on every asset line.
  - Chat log, Hide edits off: also shows the renamed line, which is trace severity and is
    hidden by default. The after shot shows its icon.
  - Plan page Refresh heading, as bob: before "REFRESH", after the die then "REFRESH".
  - Propose Duel past setup, as alice: before the shield on "Stakes set", after the peer
    icon, in the same faint slot.
- **Not checked:** the watcher's copy of each screen, which is mechanical (its look
  depends on the real viewer's part below it); the Public Record and other tabs, which
  this change does not touch; and anything at widths other than 375px.

## Behaviour changes to look at before merging

- **Which icon a line gets.** `asset.main_character` covers both a promotion and a
  demotion ("stepped down"), and both get the peer icon, as the item's table says. A
  demotion's line therefore wears the peer icon too, which is correct, since a main
  character is always a peer.
- **Renamed lines are trace severity** and hidden under "Hide edits" (on by default), as
  before. Their icon shows only with Hide edits off.
- **A line whose asset the client does not hold** (the list has not loaded, or the asset
  was removed) leaves an empty 16px slot. It never falls back to a crest. Old posts carry
  no type, so the lookup is what gives them their icon.
- **Hover:** an asset line's mark is an `AssetTypeIcon`, which carries a `title` and
  `aria-label`, so hovering the mark names the type. The slot itself stays `aria-hidden`.
- **Style guide counts** changed as described above (13 + 4, not 14 + 3).

## Open questions for the owner

None. The item settles every placement. Two points for review:

- Should a demoted main character ("stepped down") wear the peer icon or nothing? The
  item's table gives the peer icon to every `asset.main_character` line, and I followed it.
- The renamed line is hidden under Hide edits by default, so most players will never see
  its icon. That is the existing trace tier, not part of this change.

## Noticed, not fixed

- `make check-fast` runs `deadcode`, which prints `handler/push_notifications.go:311:6:
  unreachable func: reminderBodyFor` on `main` as well. It is pre-existing, Go-only, and
  does not fail the target (the step exits 0). Not touched here: it is outside this
  item's scope.
