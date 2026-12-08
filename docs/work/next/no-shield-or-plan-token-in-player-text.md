---
title: "Player-facing text says \"shield\", \"plan token\", \"sheet\" and \"track\""
order: 76
---

The owner (2026-12-08): the digital game has no shield-shaped pieces and no tokens
outside the Shake-Up, so a player never reads "shield", and reads "token" only for the
Shake-Up's tokens. "Track" and "sheet" were already ruled out of the app (2026-12-01:
the plan page's help). A few server strings still say them. Each is below with its
new wording. The help's word for what a held plan does is "blocks", and the app's
word for a track is "ranking": the screens say "Rankings", "Knowledge rank" and "the initial
rankings in Power, Knowledge, and Esteem", and never "track". The Prologue refusals use "track" as
the name of the thing, not as plain description (which the owner thought might be acceptable),
so they change too.

| Where | Who reads it | Now | New |
|---|---|---|---|
| `handler/system_posts.go:236-241` (fall-through log line) | everyone, in the log | "…Nothing was prepared, so nothing is spent — the plan token comes off the shield, and %s may still prepare…" | "…Nothing was prepared, so nothing is spent and the plan blocks no other player; %s may still prepare…" (rest unchanged) |
| `handler/eligibility.go:186` (`ineligibleBlocked` reason) | a player whose prepare is refused (the grid words its own row; this sentence reaches a player through the error banner when a stale grid lets them try) | "a higher-ranked player already has a token on this plan's shield" | "a higher-ranked player has already prepared this plan" |
| `handler/plans.go:740` (500 on placing the plan) | a player, in the error banner | "could not place plan token" | "could not prepare the plan" |
| `handler/plans.go:123` (500 loading the prep grid; `respondInternalErr` sends its message to the player, `respond.go:116`) | a player, in the error banner | "could not load plan tokens" | "could not load who has prepared which plan" |
| `handler/prologue_ranking.go:291` (500) | a player, in the error banner | "could not resolve an unplayable track" | "could not settle a ranking no one can play" |
| `handler/ending_vote.go:179` (Long Campaign's consequence, in the ending-vote log line) | no one yet: Long Campaign isn't implemented (`endgame.go:77`, `ending_vote.go:351` refuse it), so fix the wording now, before it ships | "play continues onto a second public-record sheet." | "play continues past row 13 on a second public record." |
| `handler/prologue_committed_hearts.go:149,153,184,264,268`, `handler/prologue_ranking.go:186` (Prologue refusals) | a player, when a race or stale screen sends a stale request | "invalid track", "track is not currently being declared", "…previously-resolved track", "only the track's top-ranked player…" | the same sentences with "ranking" for "track" ("invalid ranking", "that ranking is not being declared now", "…a ranking already settled", "only the top-ranked player in this ranking…") |

Update what pins the old words: `handler/finale_integration_test.go:356` asserts "token
comes off the shield" (assert "blocks no other player"; its comments at :12 and :326 can keep
the code's own word, since comments aren't player text). Grep the tests for each old
string before changing it.

**A guard, so it stays fixed:** a Go test beside `handler/system_posts_marks_test.go`
that parses the non-test `.go` files under `handler/` (`go/parser`, string `BasicLit`s only,
not comments) for the singular whole word "shield" or "sheet", and fails naming the file and
line. Singular only: `prologue.go:153` has a legitimate `"sheets"` JSON key. Leave
"token" and "track" out of the guard: both are legitimate in code (Shake-Up tokens, JSON
keys such as `"track"`, `projectedBoardFor(..., tokens)`), so a word scan would be noise.

Out of scope: Shake-Up text that says "token" (correct), comments and identifiers
(not player text), and Go error strings wrapped with `%w` that are only logged.

Done when: `make check-fast` and `make test-integration` pass, the guard fails if a
"shield" string is put back (show it in the PR), and the draft PR's Evidence quotes each
new string.
