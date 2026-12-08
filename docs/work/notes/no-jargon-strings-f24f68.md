# Player text: no "shield", "plan token", "sheet" or "track"

## What changed and why

The owner ruled on 2026-12-08 that players never read "shield", and read
"token" only for the Shake-Up's tokens, since the digital game has no
shield-shaped pieces. "Track" and "sheet" were already kept out of the app
(its word for a track is "ranking"). Seven server strings still said them;
each is reworded to the wording in the item, verbatim. One screen-reader
label also said "Track rankings" (`frontend/src/lib/components/RetinueView.svelte`),
so it now reads "Rankings", the same word the screens use:

- `handler/system_posts.go`: the fall-through log line now says the plan
  "blocks no other player" where it said the plan token comes off the shield.
- `handler/eligibility.go`: the `ineligibleBlocked` reason says "a
  higher-ranked player has already prepared this plan".
- `handler/plans.go`: the two 500s read "could not prepare the plan" and
  "could not load who has prepared which plan".
- `handler/prologue_ranking.go`: "could not settle a ranking no one can play"
  (500), and "only the top-ranked player in this ranking can place set-asides"
  (403).
- `handler/prologue_committed_hearts.go`: the Prologue refusals say "invalid
  ranking", "that ranking is not being declared now" and "card is locked into
  a ranking already settled".
- `handler/ending_vote.go`: the Long Campaign consequence (not yet
  implemented) reads "play continues past row 13 on a second public record."

The test `handler/finale_integration_test.go` asserted the old fall-through
wording; it now asserts "blocks no other player". Its comments keep the code's
own word, since comments aren't player text.

A guard, `handler/player_text_words_test.go`
(`TestNoShieldOrSheetInGoStringLiterals`), parses the non-test `.go` files
under `handler/` with `go/parser` and fails, naming file and line, if any
string literal says "shield" or "sheet" as a whole word (case-insensitive,
singular only, so the `"sheets"` JSON key is fine). It reads string literals
only, so comments and identifiers are never scanned. "token" and "track" are
left out on purpose: both are legitimate in code.

## How it was verified

Against this branch's code:

- `make check-fast`: exit 0.
- `make test-integration` on the private database
  `uneasy_claude_no_jargon_strings_f24f68`: every package `ok`, exit 0.
- Guard bites: with "shield" put back in `handler/eligibility.go:186`, the
  guard failed with `eligibility.go:186: string literal says "shield"`;
  restored, it passes. Shown in the PR's Evidence.
- `frontend/tests/e2e/asset_new_dot.spec.ts` (opens the retinue, which carries
  the relabelled rank strip): passed against a private server on this branch.
- Both suites were run again after rebasing onto the newer `main`, which
  touched `game/prologue_sheets.go` and added an integration test.

Not run: no browser check of the relabelled rank strip. It is a screen-reader
label with no visible change, and nothing was looked at at 375px.

## Behaviour changes to look at before merging

Wording only. No control flow, status codes or stored data change. The
fall-through log line now reads "…nothing is spent and the plan blocks no
other player; %s may still prepare…" (the em dash and "the plan token comes
off the shield, and" are gone).

## Open questions for the owner

None.

## Noticed, not fixed

- `game/prologue_refund.go:60` and `:184` still return `errors.New("invalid
  track")`. They're outside `handler/` and outside the item's table, so they
  weren't touched. The only caller I found is
  `handler/prologue_committed_hearts.go:363`; I did not trace whether a player
  can see that error text.
- `handler/finale.go:236` ("clear the plan token", `%w`-wrapped, only logged)
  and `handler/rankings.go:34` (a log message) still say "plan token". Both are
  out of scope per the item.
- Frontend comments in `frontend/src/lib/components/phases/prologue/` still
  say "track". They are comments, not player text, and the item is server
  only.
