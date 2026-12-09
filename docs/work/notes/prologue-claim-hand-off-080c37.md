# prologue-claim-hand-off

## What changed and why

The watching-and-handing-off board (2026-12-08) ruled that after your own Prologue claim the faded
copy starts at once, and that the claim's first chat line names the tile.

**Client.** `justClaimed`, `JUST_CLAIMED_MS`, its timer, `pendingSummary`/`describeClaim`,
`pulseClaimedTile` (and the scroll to the tile) are gone from `PrologueView`. The green "✓ Claimed …"
confirmation and its `JustClaimed` type are gone from `ChoiceStatus` (which also loses its `players`
prop, only the confirmation used it). The pip's spend animation (`.choice-pip.spending`) went with it:
it ran only while the confirmation was up. The `activeClaim` and `claimLanding` gates stay, because the
socket echo of your claim can pass the turn before the POST's reply arrives; without them the copy
flashed up under your own open modal. They now live in one small pure function,
`lib/prologue/claimGate.ts` (`prologueCopyOf`), so the order can be pinned in a unit test.
`onClaimSubmitted` keeps `claimLanding` for the refetch path (the old-server fallback that awaits),
cleared in a `finally`.

**Server.** `recordPrologueChoice` now calls `EmitPrologueClaimAssetCreated`, which writes the
claim's first line as "<player> claimed <tile name> and created the <type> <name>[ with marginalia: …]".
It shares one body builder (`emitAssetCreated`) with `EmitAssetCreatedBy`, so every other caller keeps
its wording and nothing else moved. No new post: the card lines after it ("created …" and "took … from
…") are unchanged, and `system_data` gains a `tile_id`. The tile name is `choice.Name`, the same string
the tile shows. It is plain text, not marked, by the existing inline-text rulings: italic means an asset and nothing
else, and game terms and screen names go plain (log lines leave a plan's name unmarked too). The bold in
the ruling's example is emphasis in the decisions file, not a log mark.

## How it was verified

Against this worktree's code, on a private database (`uneasy_<branch>` and a `_e2e` twin), and a
private server on :8161:

- `make check-fast` passed. `make test-integration` passed (whole suite).
- New Go integration test `TestRecordPrologueChoice_NamesTheTileOnItsFirstLine`: an all-makes claim
  and an all-takes claim (cards held by another player) each post exactly three lines (tile asset, then
  two card lines), the first naming the tile. Proven to bite: with the call site reverted to
  `EmitAssetCreated` it fails on the wording.
- New `claimGate.test.ts`: no hold; echo-before-reply and reply-before-echo each start the copy once.
  Proven to bite: dropping the `claimOpen` term fails the echo-first case.
- e2e (`prologue_copy`, `prologue_screens`, `prologue_claim`, 13 tests) passed on :8161. The own-claim
  test is rewritten: the copy shows within 3s, no "Claimed …" text, and it is still there 7s later. The
  echo-beats-reply test now also counts, from a MutationObserver in the page, how many times the copy
  switches on (must be 1). Not proven to bite by mutation (only the unit test was).
- Looked at 375px as the claimer, before and after, on two builds against one database: before, the
  claimer's own gold screen for six seconds, scrolled to the tile (the green line out of view), then the
  copy; after, the faded copy at once. Chat screenshots show a make claim and an all-takes claim.

Not run: the full e2e suite; the Shake-Up/plan copies (untouched).

## Behaviour changes to look at before merging

- After your own claim, your screen is the faded copy immediately. No scroll to the tile, no tile
  pulse, and no pip spend animation: you are on the next player's copy, so your own pip has nothing to
  animate on.
- A tab open on old code keeps its six-second hold until it reloads, which is harmless. Old chat lines
  keep their old wording. No migration.
- The claim line's wording, per the ruling, with the asset type kept ("… and created the artifact …").

## Open questions for the owner

None.

## Noticed, not fixed

- `routes/table/[id]/+page.svelte` (~:1644–1648) still says a player keeps their own screen "for the
  seconds after their own claim". Stale now; left alone because the Ping-me row session is editing that
  file.
- A claim posted with no initial marginalia text still logs an empty quoted "with marginalia: “”" suffix
  (the client requires the note, so only a direct API call hits it); pre-existing.
