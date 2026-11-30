# log-quotes-player-text — hand-over note

Branch `claude/log-quotes-player-text-d84ee4`. Built from `docs/work/next/log-quotes-player-text.md`
(deleted), which named six files. The brief asked for every action-log line that quotes player
text with `%q`, so the other sites are in too (see below).

## What changed and why

**The helper.** `handler/log_quotes.go` adds `curlyQuote(text)`: it wraps the text in curly marks
and changes nothing inside them. A typed `"` stays `"`, and a line break stays a newline. `%q`
gave straight marks, `\"` for a typed mark and a literal `\n`, against the house style for a
player's own words (`docs/STYLE_GUIDE.md`, "Inline text").

**The call sites.** Every action-log line that quotes player text with `%q` now calls
`curlyQuote`: 33 call sites across 13 files.

- the six the item named: `asset_effects.go` (torn marginalia), `laws_rumors.go` (law and rumor
  edited), `plan_host_festivity_options.go` (rumor spread, peer's marginalia),
  `plan_make_introductions.go` (newcomer's marginalia), `plan_propose_decree.go` (enacted decree
  and its resource's marginalia), `plan_make_war_peace.go` (the peace closing line from #146);
- and the same pattern elsewhere, which the brief covered: `plan_propose_decree_routes.go` (council
  debate, amended decree, addendum), `plan_seek_answers_routes.go` (declared truth, veto, asked and
  answered), `plan_spread_propaganda.go` (artifact's marginalia), `plan_spread_rumors.go` (the
  prepared line's notes), `system_posts.go` (marginalia added, edited and torn; law and rumor
  posts; the preparation notes suffix), `shake_up_effects.go` and `shake_up_pay_abandon.go` (title
  wording and the marginalia torn).

**Left alone, on purpose.** `plan_chronicle_histories.go` (quotes an option's name, not player
text), the `%q`s in error responses (for developers), and `plan_spread_rumors_routes.go` (the
secret text that tells a player they were a rumor's source). The last is not an action-log line:
it is secret text, so it stays out of this PR. See "Noticed, not fixed".

**Tests.** `handler/log_quotes_test.go` covers a typed `"` and a line break. The expectations
that asserted straight marks now expect curly ones: `asset_effects_test.go`,
`log_completeness_integration_test.go`, `plan_host_festivity_integration_test.go`,
`shake_up_log_integration_test.go`, `war_treaties_integration_test.go`.

## How it was verified

Against this branch's code, on a private database (`uneasy_claude_log_quotes_player_text_d84ee4`,
dropped afterwards):

- `make check-fast`: passes (lint 0 issues; Go unit; Vitest and svelte-check).
- `make test-integration`: passes, all packages (`handler` 206s).
- **Prove it bites.** The helper test fails against a `%q`-style helper (three failures) and passes
  on `curlyQuote`. The integration log tests first failed on this branch before their expectations
  were updated, so they check the output and not a copy of it.
- **Screenshot, 375px**, dev-seeded game (`bob`, the rumor's source, edits a two-line rumor): before on the
  `main` server (`:8080`, docker), after on this branch's server. The two sit side by side in the PR.

Not run: e2e. No spec in `frontend/tests` asserts any of the changed log text (grepped), so no spec
covers what changed. Plandriver and the other plans were not driven by hand; the change is server
text only.

## Behaviour changes to look at before merging

- Every log line listed above now shows curly marks, and a typed `"` shows as `"` rather than `\"`.
  Text is otherwise unchanged; no wording changed.
- A line break inside a quoted log line used to show as a literal `\n`. It now reaches the chat as a
  real newline, and the chat collapses it to a space (the screenshot shows this). The decree's own
  `\n\n` collapses the same way. Owner question: [log-line-breaks](../questions/log-line-breaks.md).
- No frontend code parses these lines, so nothing on the client needs to change.

## Open questions for the owner

- [Should a log line keep the line breaks in a player's words?](../questions/log-line-breaks.md)
- Should a player's quoted words in a log line stay unparsed for names and assets? Filed as [log-quotes-parsed-for-names](../next/log-quotes-parsed-for-names.md) (the item asks for the style guide's rule, which the owner already set).

## Noticed, not fixed

- The secret text for a rumor's source (`plan_spread_rumors_routes.go`, ~1137 and ~1140) still uses `%q`. It is stored in the database, so `\"` and a literal `\n` are kept for good. Filed as [spread-rumors-secret-text-quote](../next/spread-rumors-secret-text-quote.md).
- `renderLogBody` expands `**name**` and `@@id|name@@` inside a quoted log line too, so a typed mark in a player's words shows as a name. This was already true before this PR. Filed as [log-quotes-parsed-for-names](../next/log-quotes-parsed-for-names.md).
- `gofmt -l` flags `handler/plan_make_war_integration_test.go`, `push_notifications_integration_test.go`
  and `wait_state_integration_test.go` on `main` already. `make check-fast` doesn't run gofmt, so
  nothing failed; this branch doesn't touch them.
