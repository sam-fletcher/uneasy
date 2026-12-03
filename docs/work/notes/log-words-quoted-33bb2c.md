# Hand-over: a player's words in a log line

## What changed and why

Ruled 2026-12-03: a player's own words in a log line are in curly marks, shown exactly as typed,
with line breaks kept.

- **Three lines gain curly marks.** The plan-prepared notes (`preparedLogBody`), the peace-proposal
  terms (`mwPeaceProposedBody`) and the chronicler's notes (`chronicleLogBody`) switched from
  `fenceOnly` to `curlyQuote`. They stay fenced, so a typed `**x**` or `@@1|name@@` is never parsed.
- **`fenceOnly` is gone.** Nothing wrote a marks-less span after the switch, so the helper and its
  tests were removed. Old posts that hold a marks-less span still render as typed: the renderer and
  the backstop (`normalizeLogBody`) match the span's shape, not its marks.
- **Log bodies keep a player's line breaks.** `renderLogBody` wraps each fenced span's words in
  `<span class="log-quote">`, and ChatPanel sets `white-space: pre-wrap` on that class only. The
  app's own log text still wraps as before, because a break outside a quote is still collapsed.
  The wrapper is inside the `{@html}` body, so the rule is `.log-body :global(.log-quote)`.
- **One newline at the very end is trimmed** (LF or CRLF), in `curlyQuote`, before the closing mark.
  A break inside the words is kept.
- `docs/STYLE_GUIDE.md` ("A quote in the action log") says the line-break and trim rules.
- The tracker item `docs/work/next/log-player-words-quoted.md` is deleted.

## How it was verified

Against this worktree's own code:

- `make check-fast`: passes (vet, golangci-lint 0 issues, deadcode, Go unit, svelte-check 0
  errors, Vitest 3316 passed, guard hook tests, tracker check).
- `make test-integration` on a private database (`uneasy_claude_log_words_quoted_33bb2c`): exit 0.
- Tests that bite, each run failing before the change and passing after:
  - Go (`handler/log_quotes_test.go`): the three per-line tests now expect curly marks (failed
    with the marks missing); the trim test (failed: the newline was kept); the empty-notes test
    (failed: an empty quote was written).
  - Vitest (`frontend/src/lib/logMarkup.test.ts`): 8 failed before the renderer change (the
    `log-quote` wrapper and the multi-line cases), and all pass now. The new "unfenced text does
    not keep its break" test is a guard and passes both before and after.
- Private servers, ports 8192 (this branch) and 8193 (a build of HEAD, before the change), each on
  its own database, both with the same seek-answers game shape. Looked at as the preparer, at 375px,
  the Chat tab:
  - before: `ruth prepared Seek Answers: Who really holds the western holdfast? Ask the stewards,
    and the ferrymen too. Tell no one.` (no marks, the breaks collapsed to spaces)
  - after: `ruth prepared Seek Answers: “Who really holds the western holdfast?` / `Ask the stewards,
    and the ferrymen too.` / (blank line) / `Tell no one.”`
  Screenshots were taken and opened; the difference is in the line-break and marks.
- e2e: `chat`, `table_shell`, `play_steps`, `finished_lines`, `make_war`, `chronicle_histories`,
  `public_record`, `propose_decree` specs, against the port-8192 server (see the result in the PR).

**Not run:** the full e2e suite, and the decree-amendment case (the other multi-line log line in
the item). A decree amendment already used `curlyQuote`, so its break now shows the same way; it was
not driven by hand.

The seek-answers note used for the before/after was a temporary local change to
`cmd/plandriver/prep.go` (a three-line note), reverted before commit.

## Behaviour changes to look at before merging

- Three log lines now have curly marks. Their text is the same otherwise.
- A player's words in a log body now keep their line breaks. A long unbroken line still wraps.
- A newline at the very end of a player's words is dropped (one only).
- A plan-prepared line with blank notes still reads `… prepared X: ` with no quote (unchanged).

## Open questions for the owner

- Should the Play pane's preparation line keep line breaks too? See
  `docs/work/questions/preparation-line-breaks-in-play.md`.

## Noticed, not fixed

- The Play pane's preparation line (`ResolvingCard`, the `ruth: “…”` line under the plan) shows the
  preparer's notes with the line breaks collapsed. It isn't a log line, so the ruling didn't reach
  it. Whether it should keep the breaks is a design call for the owner.
- `cmd/plandriver/prep.go` gives each plan one single-line note, so a tester can't seed a multi-line
  note without a local edit.
