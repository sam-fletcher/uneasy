# One 8px screen gutter for the whole play column

## What changed and why

The nightly e2e failed on `prologue_screens.spec.ts` ("the tile grids: two columns and one tile
height") with tile heights `[64, 83]` at 360. "The Favored Heir" and its crown fit its tile with
about 0.4px to spare on macOS, and on the Linux CI runner the name lays out about 1.4px wider, so
it wrapped. The spec only runs nightly, and it passed on the machine it was written on.

The cause of the thin margin was that the Prologue pads its content 16px from the sides (so the
grid is 328px at 360), while the Main Event pads 8px (a 344px box, which is what the style guide
says every plan and scene panel gets). The lobby, Shake-Up and end sat at 16px too. Nothing
recorded why: `.phase-heading` moved from 8px to 16px on 2026-11-28 only to share a left edge with
content that already had 16, and the redesign-phase-screens note listed the difference as noticed,
not fixed.

The owner ruled one screen gutter, 8px from each side, on every screen of the play column and,
the same day, on the title bar, the player chips above it and the Public Record (the chips and the
Events list were at 16px and the title bar at 4px). They will try it in production for a while to see if anything feels too close to the
edge.

- `LobbyView`, `ShakeUpView`, `EndedView`, `PrologueView`: side padding `--space-4` to
  `--space-2`. The top and bottom paddings are unchanged.
- `routes/table/[id]/+page.svelte`: `.phase-heading` side padding `--space-4` to `--space-2`, so
  the heading still shares its left edge with the content under it.
- `PlayerRow` (`.players`, `--space-4` to `--space-2`) and `TableTitleBar` (`.title-bar`,
  `--space-1` to `--space-2`): the chips and the bar share the gutter. Measured at 360: the chips,
  the tile grid and the title bar's Home and Help boxes all start 8px from the edge. The icons
  inside those 44px tap boxes are 14px wide, so they sit about 20px in (about 16px before).
  Padding 0 would put them about 12px in, with the tap boxes against the screen edge; I built the
  literal 8px, and the tracker item asks the owner to say which.
- `PublicRecord` (`.row-list`, `--space-4` to `--space-2`): the Events list. At 360 the list,
  the current row's gold bar and the › arrows moved from 16px to 8px from the edge. The row
  *numbers* sit about 16px in (they were about 24px): `.row-num` keeps its own 8px
  `padding-left` inside the bar, so the bar has room beside them.
- `LawsRumors` (`.laws-rumors`): its 8px side padding is gone. The table page's `.record-list`
  was already 8px, but this list added another 8px inside it, deliberately, "the same 16px the
  Events list keeps" (d2a6785c). With Events at 8px that reasoning now says 8px, so the Laws and
  Rumors entries move from 16px to 8px from the edge (measured on "No laws yet." at 360). An
  earlier version of this note said they were already at 8px; they weren't.
- `WatcherPingRow` (`.ping-line`): merged in #400 just before this branch rebased, so it still
  padded 16px on the four phase screens and its bell sat 8px inside the heading's new edge (the
  nightly `watcher_ping_row.spec.ts` holds `pingRowLevel` to dx 0). Its sides are now the gutter
  in every phase; only the 8px under the row on the Main Event stays inset-specific.
- `--layout-gutter: var(--space-2)` in `app.css`, beside the other `--layout-*` tokens, and every
  place above pads its sides by it. The trial may end with the owner wanting another value, and
  one token makes that a one-line change; it also gives a new screen one name to reach for. The
  padding stays on each screen rather than moving to `.phase-column`, because each phase view is
  its own scroll container. The token is not the 8px between columns (`GUTTER_PX` in
  `lib/breakpoints.ts`, which the breakpoints are derived from); the comment and the style guide
  say so.
- `PrologueView` tile comments: the widths in them are the new ones (tile 168px, 150px inside,
  slot halves 75px, "The Favored Heir" 7px to spare on Linux).
- `docs/STYLE_GUIDE.md`: the shared-left-edge bullet says 8px, and "Layout widths" gets a bullet
  for the one gutter, saying it is on trial.
- `lobbyShakeupEnd.test.ts`: the "pad 16px" test is now "every screen of the table page, its bars
  and its Public Record pad their sides by the gutter". It holds the heading, the four phases, the
  Main Event's `.scene-panel`, the chip row, the title bar, the ping row and both Public Record
  lists to `var(--layout-gutter)`, `LawsRumors` to no side padding of its own, and the token to
  `--space-2`, so one of them drifting back fails the unit suite. Seen failing on the ping row
  (`'0 var(--space-4)'`) before its fix, on `LawsRumors` with the old file, and on the token set
  to `--space-4`.
- `docs/work/next/screen-gutter-production-trial.md`: a tracker item for the owner's trial.

## How it was verified

- `make check-fast` passed.
- A production build (`make build`) served on a private port against `uneasy_test`, driven by the
  nightly suite in the Linux Playwright image (v1.60, Chromium), the same OS the runner uses.
  Result: the failing spec passes, and so do the other Prologue specs, Shake-Up, the end screen and
  the lobby. The first full run, reaching the server as `host.docker.internal`, had 9 failures
  (passkeys, join link, lobby invite, a chat edit, a push-state read): that origin is not a secure
  context, so passkeys cannot work. Those files, rerun through a `localhost` forwarder, all pass (60
  passed; `fixtures.spec.ts` shows 16 ✘ that are its own expected failures, and counts as passed).
- Measured on Linux at 360, 375 and 440: the grid is 344, 359 and 424px wide and starts 8px from the
  edge; "The Favored Heir" has 7, 14.5 and 47px to spare (it was -1px at 360); every tile is 64px.
- Looked at the Prologue's choosing screen at 360 on Linux: the heading and the tile edges are
  flush at 8px, and the words inside a tile sit about 18px in.

The title bar and chip change was checked on a production build in macOS Chromium only (the
specs for the table shell, the Prologue, the Shake-Up, the ending vote and the lobby: 23 passed; and
the Public Record and table shell specs after the Events list change: 19 passed, with the pane shot
at 360 before and after);
the Linux run above was before it. Not run: a real phone, Safari, tablet or desktop widths of these
screens, `make test-integration`
(no Go changed), the Main Event's plan panels (their padding is unchanged).

The ping row, token and Laws/Rumors follow-up, on a production build of this branch on a private
port and database (macOS Chromium): `make check-fast` passed; `watcher_ping_row`, `table_shell`,
`prologue_screens` and `public_record` specs, 26 passed. Measured at 360 on a parked Prologue game
with the same database served by a build of the branch before the follow-up: the bell moved from
16px to 8px, level with the who-line and the heading at 8px; "No laws yet." and "No rumors yet."
moved from 16px to 8px. Not re-run on Linux.

## Behaviour changes to look at before merging

- On the lobby, Prologue, Shake-Up and end screens everything sits 8px closer to each side of the
  screen, and the content is 16px wider at every width. The player chips move 8px outwards.
- The title bar's Home and Help boxes move 4px inwards (4px to 8px), so their icons sit about 4px
  further from the edge than before. That is the one thing that moves the wrong way on a change
  meant to make the screen roomier.
- The Events list's row numbers, current-row bar and › arrows sit 8px closer to each side of the
  screen (the numbers at about 16px, the bar and arrows at 8px).
- The Laws and Rumors entries sit 8px closer to each side (16px to 8px).
- A watcher's "Ping me when it's my move" row moves 8px outwards on the four phase screens, so
  its bell is level with the heading under it again.
- The connection notice, the site header outside the table, the Chat feed and the error rows
  still sit 16px in, so they start at a different edge from the rest of the table page.

## Open questions for the owner

None. The trial is the tracker item `screen-gutter-production-trial`.

## Noticed, not fixed

- Side padding on the table page that is 8px but written as `--space-2`, not the token, left for
  the owner because each is a bar or chip strip rather than a screen: the column name bar
  (`ShellColumn.svelte` `.column-head`, wide layouts only), Chat's header (`ChatPanel.svelte`
  `.panel-header`, the same 52px bar), and the Events / Laws / Rumors chips (`RecordTabs.svelte`
  `.record-tabs`, padded 8px all round). If the gutter changes after the trial, these decide
  whether they follow it. The 8px beside the outer columns in the two- and three-column layouts
  (`.panes` `padding-inline`) is the column gap, not this gutter.

- Still 16px from the sides: the connection notice, the site header outside the table
  (`routes/+layout.svelte`), the Chat feed (`ChatPanel.svelte` `.feed`) and the table page's
  error rows (`.table-page :global(.error)`, `.boundary-failed`). The owner is happy to leave
  them for now; all are listed in the tracker item for the decision after the trial.
- The nightly's e2e suite is the only thing that runs at 360 on Linux. A margin that holds on macOS
  can fail there, so a tile name that fits with under a few pixels to spare is a likely next flake.
- `PrologueView`'s `.tile-grid` comment still describes the 3-column grid's 105px tile; it is
  history, left as written.
