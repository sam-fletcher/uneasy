# watcher-ping-row-169f2d — hand-over note

Branch `claude/watcher-ping-row-169f2d`. Built the tracker item `watcher-ping-row` (deleted): the "Ping me when
it's my move ›" row above a watcher's copy.

## What changed and why

- **`WatcherPingRow.svelte`**: a tap row led by the notifications bell (`BellGlyph`, 16px, decorative, drawn
  like `ChecklistRow`'s leading mark; the owner's call, matching the lobby's "Turn on notifications" row) and
  ending in the arrow (`tapRow.css`, `RowMark`), the retinue's "Reminders are off" shape with no `ToneMark` and
  no orange (secondary-coloured words: an offer, not a fault). It stays a real link rather than a `ChecklistRow`,
  whose navigate action is a button. It links to
  `/profile#notifications` and never asks the browser for permission. It is the first line of the play column,
  in the table page's `.phase-column` above the phase view, so it is outside every `[data-watching]` box and
  never faded; no fade selector can reach it, so it carries no `data-own`.
- **When the device won't get a push** (`pingRowVisible`, `lib/pingMe.ts`): shown for `off`, `denied` and
  `ios-needs-install`; hidden for `on`, `unsupported`, and until the state has been read (no flash). The state
  is read once for the whole page (`trackPushState`, `lib/pushState.svelte.ts`) and kept current by the
  permission event, `visibilitychange` and `focus`, as the Profile and the lobby do, so the row is drawn in the
  same frame as the copy and a turn hand-off doesn't re-read it. No timer.
- **Level with the step.** The row's sides and the space under it are the play area's own (`inset` on
  `WatcherPingRow`): the main event pads 8px, the other phases' heading 16px, and the row is 16px above the
  who-line in each. `pingRowLevel` (e2e) holds it in the Prologue, a preparation copy and the Shake-Up (the
  bell is what lines up with the who-line); `pingRowIsOneLine` holds it to one line at 375px.
- **Who sees it: one signal, the fade's own switch.** `copyPresence` (a Svelte action on the play column)
  watches for `[data-watching="true"]` under it with a `MutationObserver` and sets one boolean on the page.
  Rejected: publishing a flag from each view, like the Prologue's `watchingCopy`. A copy is drawn in about a
  dozen places (the Prologue's three steps, the Shake-Up frame, the main event's roll, scene, takeovers, plan
  cards and preparation), so a flag per view means five files to touch and a sixth copy that forgets. The
  attribute is the one thing every copy must set to be faded at all, so "the fade is on screen" is true in
  every phase by construction, and the row can't disagree with what is faded. `stepHeading().watching` alone
  would over-count the Prologue (done-but-changeable, the seconds after a claim), where the views already
  draw `false`. `PrologueView.svelte` is untouched, and the row does not depend on the claim window another
  session is removing: it follows whatever the Prologue draws.
- **Tests:** `pingMe.test.ts` (the decision as a pure function; the selector); `watcher_ping_row.spec.ts` at
  375px with push stubbed off / denied / on / no API: the Prologue's choosing copy (watcher yes, chooser no,
  above the who-line, never faded, 44px, follows a flip to on and back), a main-event preparation copy
  (watcher yes, preparer no); one-line additions to `prologue_copy.spec.ts` (done-but-changeable has no row,
  the watcher does) and `shake_up_copy.spec.ts` (watcher yes, spender no).
- `docs/STYLE_GUIDE.md` "A watcher's copy": the row, listed beside the own parts.

## How it was verified

Against this worktree's own build (`make build`, port 8187, private database): `make check-fast`; the e2e specs
`*_copy.spec.ts`, `watcher_ping_row.spec.ts`, `profile_push_state.spec.ts`, `profile_tables.spec.ts` (25 pass);
screenshots read at 375px (the Prologue watcher, blocked, a main-event preparation watcher and a Shake-Up watcher
with the row; the actors without; a picked Shake-Up reactor before and after the fix, the before taken on the build
without it, where the new assertions fail). The new unit test bites: dropping the copy check fails it. Not run: `make test-integration` (no Go
changed); a real iPhone for `ios-needs-install` (the state is stubbed only for off/denied/on/unsupported; the
`ios-needs-install` branch is in the pure-function test); the plan *resolution* copy by eye (the same
`data-watching` switch as the preparation copy; the signal doesn't distinguish them); the Safari path (no
permission event: the focus and visibility triggers).

## Behaviour changes to look at before merging

- **`ios-needs-install` shows the row (ruled by the owner, 2026-12-08, recorded in the decisions beside the ping-row bullet).** Safari can't do push there, but the Profile offers the install steps. Only `on` and `unsupported` are hidden.
- The row also shows in a roll copy: a roller who has readied, with dice left, keeps their roll live but sees
  the rest of the step as a copy, so they get the row. That matches what is faded.
- **The Shake-Up heading of a reactor who has picked is no longer faded** (it was, over a live body). ShakeUpView
  now publishes its `copy` as `watchingCopy`, as PrologueView does, and the page's heading fades on it, so a
  picked reactor has no row either (found in review).
- Client only: a tab open on old code simply has no row.

## Open questions for the owner

None.

## Noticed, not fixed

Nothing.
