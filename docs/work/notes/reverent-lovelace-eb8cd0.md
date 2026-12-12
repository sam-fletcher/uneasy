# torn-line-runs-on: a torn marginalia's log line ends its sentence

## What changed and why

`EmitMarginaliaTorn` (`handler/system_posts.go`) ends its sentence with the
asset's name and no full stop, then appends `brokenAssetPrompt`. The feed
therefore read `…on *Seal of the Ninefold* wren, how has the asset changed?`
when the asset survived, and ended with no full stop when the tear destroyed
it. The fix is one statement: `body += "."` before the prompt. The prompt is
`""` on a destroying tear, so the line then ends `…on *Asset*.`; when it
survives, the prompt follows as `…on *Asset*. wren, how has the asset changed?`.

This matches the plan-break logs. Every caller of `brokenAssetDetail` closes
its flavour sentence with `.` before the detail (`%s %s %s.%s`,
`%s. %s`, `…fell apart for good.%s`), so the detail's own leading space is
the only thing after the full stop. Checked callers: `plan_chronicle_histories.go`,
`plan_clandestinely_liaise_share.go`, `plan_exchange_courtiers.go` (both sites;
`ecRiposteBreakLine` ends `…surrendering it.`), `plan_host_festivity_options.go`
(both sites), `plan_seek_answers_routes.go`, `plan_spread_propaganda.go`. None
has the bug. The blank-asset path (`m == nil`) always destroys, so its prompt
is `""` and it adds nothing. `brokenAssetPrompt` is unchanged.

## Where the pins went

The brief named the log-completeness integration test. That file has no test
of the `marginalia.torn` post: its one prompt check (`log_completeness_integration_test.go:156`)
is the Exchange Courtiers messy break, which goes through `brokenAssetDetail`
and was already correct. The tear post is covered by
`handler/assets_chat_log_integration_test.go`, which drives the real
`/api/dev/tear-marginalia` route. So the pins went there:

- `TestChatLog_MarginaliaTornByRival` (existing, one-marginalia asset, so the
  tear destroys it) now asserts the line ends `The Spy**.`.
- `TestChatLog_MarginaliaTornLeavesAssetStanding` (new, two-marginalia asset)
  asserts the full stop comes before the owner's prompt.

Both assert on the text after the asset name, not on the asset's leading
mark, so PR #449 (`assetMark` gaining an invisible id fence before `**`)
leaves them passing in either merge order. The survive test checks the owner
with a `Contains` and the prompt with a regex, because the owner's name sits
inside a mention tag in the body.

## How it was verified

- **Red first:** both pins failed on the unfixed code (`…on **The Spy**` with
  no full stop; `…on **The Spy** @@1|…@@, how has the asset changed?`).
- **Bite:** `make bite FILE=handler/system_posts.go FROM='body += "."'
  TO='body += ""' TEST=…` passed on the fixed file and failed on the broken
  one, then restored it.
- `make check-fast`: exit 0 (run twice; the second with the exit code logged).
- `make test-integration` on the private database `uneasy_claude_reverent_lovelace_eb8cd0`:
  exit 0, every package `ok` (`handler` 125.5s). Dropped after the run.
- Not run: any e2e spec and any UI check. The change is server log text only,
  and nothing in the frontend reads it.

## Behaviour changes to look at before merging

- Feed text for `marginalia.torn` changes: a full stop after the asset name in
  both cases. No new posts, severities or events.
- Existing databases keep their stored bodies. Only new tears read the new text.

## Open questions for the owner

None.

## Noticed, not fixed

- The tracker item named the log-completeness test as the home for these pins;
  it isn't (see above). If the owner wants that file to cover the tear post,
  that is a separate move.
