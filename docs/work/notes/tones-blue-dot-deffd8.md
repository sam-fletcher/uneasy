# The Tones blue dot

Stacked on #294 (`claude/chat-hide-edits-tones-row`), which rebuilt the chat header this
dot lives in. Retargets to `main` when #294 merges.

## What changed and why
The owner ruled (2026-12-04) that the Tones row in the chat header wears the blue "new since
you looked" dot when someone changes a tone, and clears when the player opens the Tones
sheet. The rulings, all kept:

- **It does not roll up.** The Chat tab's and column name's dots (`paneMarks`) are untouched
  and stay for messages. On a phone the dot is visible only while the Chat pane is open.
- **The lock is not an event** and lights nothing. Only a change lights it.
- **Only the header row wears it**, not the lobby's or the closing stage's Tones rows.
- **It says "something changed", never who or what.** Tones stay anonymous.

How, by the Laws/Rumors (058) and podium (064) pattern:

- **Migration 068 (one-way door).** `tone_topics.rev`, drawn from `tone_rev_seq` when a topic
  is added and again when a write really changes its status; and `tones_seen_rev` on the
  private marker table `player_laws_rumors_seen`. Both default to 0, so **no backfill is
  needed**: every existing topic is rev 0 and every marker 0, so no running game lights on
  deploy (a test reads the migration to pin that nobody adds an UPDATE later). The down
  migration drops both and the sequence.
- **A no-op write draws no rev.** `UpdateToneTopicStatusScoped` bumps `rev` only
  `IS DISTINCT FROM` the new status, so re-sending the current status can't light a dot.
- **Route and markers.** `PUT /tables/{id}/seen/tones` (`{"seen_rev": N}`) reuses the shared
  `markSeen` helper: monotonic (`GREATEST`), clamped to the game's newest tone rev (`LEAST`).
  `GET /seen` and `/state`'s `laws_rumors_seen` carry `tones`, the viewer's own row only.
- **No server-side author catch-up.** Moving the writer's marker to their own rev would also
  swallow other players' earlier unseen changes (unseen 7 and 8, own write draws 9: marker
  jumps to 9). Instead the open sheet reports what it shows. For a write whose PUT resolves
  after the sheet closed, the page moves the marker only if nothing was unseen just before
  (`ownWriteMovesMarker`); otherwise the dot stays for what really is unseen.
- **Client.** `lib/tonesSeen.ts` (pure: `tonesDot`, `tonesSeenThrough`, `ownWriteMovesMarker`,
  `withToneRev`), `seenMarkers.ts` (`advanceTonesMarker`, merge forward-only, `DotState`,
  `rereadCouldClearADot`), `toneWrites.ts` (`noteWritten` gets the rev the PUT came back with),
  `ws-handlers.ts` (`tone.updated` carries `rev`, forward-only), the page (`tonesSeenRev`,
  `tonesNew`, an effect that reports while the sheet is open) and `ChatPanel.svelte`
  (`<NewDot corner>` on the Tones label, new `tonesNew` prop).
- `ToneUpdatedPayload` and the PUT/POST responses gain `rev`; topic rows in `/state` and
  `GET /tone` gain `rev`. All are bare counters: no author, no player id.
- `docs/STYLE_GUIDE.md` Marks section updated. `questions/tones-blue-dot.md` deleted (the
  rulings answer it).

## How it was verified
Against this branch's own code (private database and a private server on `:8173`):
- `make check-fast`: passes.
- `make test-integration` on a private database: see the PR body for the result line.
- New Go integration tests (`handler/tones_seen_integration_test.go`): marker moves forward
  only and is clamped; two devices at once end at the higher; one player's marker is never in
  another's response; the writer's marker does not move on their own write; a no-op write draws
  no rev; no author key in the topic rows; seeded and pre-068 topics start at rev 0 with every
  marker at 0 (the backfill promise).
- New Vitest: `tonesSeen.test.ts`, the tones cases in `seenMarkers.test.ts`, `toneWrites.test.ts`,
  `ws-handlers.test.ts`, and a render test that the dot sits on the Tones label only when lit.
- New Playwright spec `tones_dot.spec.ts`, two separate browser contexts: Bob changes a tone, Alice's
  Tones row gets the dot and her Chat tab does not; reload keeps it lit; opening the sheet clears
  it and a reload keeps it clear; a change while her sheet is open leaves no dot; her own change
  never lights her own dot, before or after a reload. Plus `tone_coalescing`, `chat`,
  `seen_across_devices`, `table_shell`, `back_dismiss`, `sheet_swipe` (45 tests pass).
- Bite check: with the open-sheet report disabled, the first two `tones_dot` tests fail.
- Looked at the header at 375px, dark and lit, as Alice and as Bob.

Not run: the full e2e suite (only the specs touching the chat header, Tones and seen markers),
a real phone, a real deploy of the migration against a populated database.

## Behaviour changes to look at before merging
- The Tones label wears the blue dot at the label's corner. It only lights for another
  player's change, and clears when the sheet opens.
- A player who joins a lobby after tones were changed starts with the dot lit (their marker is 0
  and a topic is above it), as a seat joining after laws exist does for Laws. If that reads wrong
  for tones, the join could start the new seat's marker at the game's newest rev.
- A tone change from another player lands as a dot only if the Chat pane is open; on the Play and
  Public Record panes it is invisible (ruled).

## Open questions for the owner
None filed. The seat-joining case above is the one I'd look at.

## Review follow-ups (after #294 merged; rebased onto main)
- **Own add and its broadcast.** The first version said fixing this needed the broadcast to name
  its sender. That was wrong: the page already knows the topic it just wrote. `dotBeforeOwnWrite`
  ignores that topic when deciding whether a dot was lit before the write, so the add's own
  echo (which can land before the POST answers) no longer keeps the dot lit. Pure test in
  `tonesSeen.test.ts`, and a Playwright case that holds the POST's answer back and closes the
  sheet first. Nothing on the wire changed; tones still name no one.
- **The seen effect is gated on `tonesOpen` only, not on the Chat pane being shown.** Deliberate:
  the sheet is a modal portalled to `<body>` (`RetinueSheet`), so whenever `tonesOpen` it is what
  is on screen, whichever pane sits under it. It also opens from the lobby/prologue row while
  Chat is hidden on a phone (`table_shell` "a sheet opens even when the pane it belongs to is
  another tab"), where a Chat-pane gate would leave the dot lit after the player had looked.
  Laws/Rumors gate on their pane because their lists live inside it.
- Comment on `UpdateToneTopicStatusScoped` said rev was NULL when nothing was updated; it is 0.
- Tests: the route's refusal test now covers a non-member as well as a signed-out caller, and the
  anonymity test checks the `tone.updated` payload's keys.

## Noticed, not fixed
- `handler/plan_make_war_integration_test.go` and `handler/push_notifications_integration_test.go`
  are listed by `gofmt -l` on `main`.
