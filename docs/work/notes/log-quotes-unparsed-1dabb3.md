# Log quotes are shown as typed

## What changed and why

A player's words in a log line were parsed for `**asset**` and `@@id|name@@` marks, against the style
guide's rule that a player's own words are never parsed. They are now fenced and shown as typed.

**Which fix, and why not the renderer-only one.** The brief preferred having `renderLogBody` skip
the text between the curly marks. I checked it first and it is not sound:

- `curlyQuote` (`handler/log_quotes.go`) is the only place the server writes the marks, and it
  deliberately adds no escaping, so a player's text can hold `“` or `”`. A phone keyboard types a
  curly mark for a typed `"`, so this is routine: `he said “no” and **x**` would end the skip at the
  first `”` and parse the `**x**`.
- One line can quote twice with a real mark between the quotes (`added marginalia “…” to **Old Keep**`,
  the Seek Answers question and answer, the decree and its resource marginalia). Skipping to the first
  `”` ends early on a typed one; skipping to the last swallows the real mark between the quotes.

So the server fences instead. `curlyQuote` now writes `U+2063 “text” U+2064` and removes both fence
characters from the typed text first, so nothing typed can end a span early or late. `renderLogBody`
(and `stripLogMarkup`) show what is between the fences verbatim, still HTML-escaped, and parse marks only
outside. The fences sit outside the curly marks so `“text”` still matches as a substring.

Every line that goes through `curlyQuote` is covered (the 30-odd call sites listed by `git grep curlyQuote`):
rumors and laws (spread, edited, enacted, unknown-source, festivity), marginalia added, edited, torn
(own, other's, in a break, in Shake-Up), the artifact and journey lines, decrees (council debate, amended,
resource marginalia, addendum), Seek Answers (declared truth, veto, questions and answers), prepared lines
and the preparer's notes (`notesSuffix`, Spread Rumors), Shake-Up title wording, and the peace terms.

**Non-log places.** `renderLogBody` is used only by `ChatPanel` for system posts, so no panel changes.
One *server* caller was not a log body: the Spread Rumors secret's default text. It now uses the new
`plainCurlyQuote` (curly marks, no fences) so the secret's text carries no invisible characters.

**A fence typed outside a quote** (review fix): an asset or player name, or an unquoted note, could carry a
copied fence into a body and pair with a real quote's closer. `assetMark` and `playerMark` now strip fences,
`EmitSystemPost` (the only path that writes a system post) runs `normalizeLogBody`, which keeps each
well-formed quote `curlyQuote` wrote and drops every other fence character, and the renderer only accepts
the exact shape (opener, curly marks around fence-free text, closer).

Tests went into `logMarkup.test.ts`, not `shared/inlineText.test.ts`: that file renders Svelte components
(`Quote`, `AssetName`), and the log goes through `renderLogBody`, whose tests live in `logMarkup.test.ts`.

Also: a line in `docs/STYLE_GUIDE.md` says how a log quote is written; the item file is deleted.

## How it was verified

- New cases in `logMarkup.test.ts` (each failed before the fix, 8 red of 10 new): a quote with `**x**`;
  with `@@7|name@@`; the same marks outside a quote; an empty quote; a curly quote typed inside; two quotes
  with a mark between; escaping inside a quote; no fence shown / a stray fence ignored; an old post
  without fences still parses; `stripLogMarkup`. `log_quotes_test.go` covers the fences and the stripping
  of typed fences (the stripping test fails without the strip).
- `make check-fast`: passes.
- `go test -tags=integration ./handler/` on a private database: passes (about 8 minutes). The plain
  `make test-integration` timed out at Go's default 10 minutes under load (a test sat in `truncateAll`);
  I re-ran with `-timeout 60m`.
- e2e `chat.spec.ts` and `finished_lines.spec.ts` against my own server (:8174): 21 passed.
- 375px, a log with a marginalia whose text holds `**x**` and `@@2|bob@@` and a typed `“friends”`, torn
  by the dev route, `main` (:8090) against my build: before, the `x` is italic and `bob` is grey; after, both
  lines read exactly as typed. Both screenshots opened and read.
- Not run: the rest of the integration packages (only `handler` changed); a second browser.

## Behaviour changes to look at before merging

- **Old posts stay as they are.** Posts already in the database have no fences, so their quotes are still
  parsed; only new posts are fixed. I did not add a migration.
- **An old tab** (loaded before deploy) shows nothing extra for the fences (they are default-ignorable) and
  keeps parsing quotes until it reloads. Harmless.
- A typed U+2063 or U+2064 in a player's text is dropped from the log copy of it. They are invisible.
- The fences are invisible, so copying a log line copies them too.

## Open questions for the owner

None.

## Noticed, not fixed

- A log line that carries a player's words with **no** quote marks is not fenced, so it still parses them
  (the default `prepared <plan>: <notes>` line in `EmitPlanPrepared`, and possibly others). Filed as
  `docs/work/next/log-lines-with-unquoted-player-words-are-parsed.md`: whether to add curly marks there is a
  wording call for the owner.
- `gofmt -l handler` lists `plan_make_war_integration_test.go`, `push_notifications_integration_test.go` and
  `wait_state_integration_test.go`, none of which I touched.
