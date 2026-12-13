# Turn reminders: skip a table the player used in the last hour

## What changed and why

The third piece of the 2026-12-12 reminder design: someone who has just been at a table doesn't need a push saying it
is their move there.

- The table page sends `table.used` over its socket (`lib/tableUse.ts`): on opening the table or coming back to it,
  and on a tap, click, key press or wheel while the tab is visible. At most once in five minutes. It carries **how
  long ago** the use was, never a time, so the browser's clock isn't trusted.
- A reconnect repeats the age of the last use if that is under an hour, and sends nothing otherwise. Every socket open
  does the same thing, so there is no separate reconnect path.
- **`scroll` events are not listened for**, though the brief named scrolling. The chat feed scrolls itself when a
  message arrives, which would keep an untouched tab "in use". A person scrolling raises `wheel`, `touchstart`,
  `keydown` or `pointerdown`.
- The hub keeps last use per seat in memory (`hub/table_use.go`): newest wins, one report per client per minute,
  dropped after an hour. Nothing is written to the database.
- The tick skips when the hub's time, or failing that `players.last_active_at`, is within the hour before the slot.
  Both come back on rows the tick already reads: no new query.
- A skipped reminder moves up the ladder **without** `last_sent_at`, lets nothing ride along, and is counted as
  `reminder_skipped_used` in the same statement. A skipped ping is stamped `announced_at` and never sent. A skipped
  table is still listed in a push going out for something else.
- **A ride-along is skipped too.** The ruling skips *any* reminder for a table used in the last hour, and a
  ride-along is that table's reminder. So with a push going for table B, a used table A whose reminder is due within
  three hours counts it now, without a send time, and is named in the push; it does not push later. The literal
  reading decided it.
- The table page's first load posts `/activity` only in a visible tab. It posted in hidden ones too, so a browser
  restoring its tabs would have stamped every table and had the morning's first reminders skipped.

## How it was verified

All against this branch, on a private database and, for the browser, a private server.

- `make check-fast`, the whole integration suite, and `go test -race ./hub`.
- New tests: the client module, the hub map, and the tick with explicit slots and a stand-in for the hub
  (`handler/push_used_integration_test.go`).
- `make bite` on each behaviour across the three layers: each was caught.
- `tests/e2e/table_use.spec.ts`: a table loaded in a hidden tab reports nothing until shown. Seen failing before the
  visibility check.
- A throwaway spec watched the frames a real Chromium sent, with its clock faked: one on opening; after six untouched
  minutes a reconnect sent 362 seconds; after an untouched hour two reconnects sent nothing; a tap then sent 0.
- The whole Playwright suite: 440 passed, before review's changes. After them, the table-page, profile and "last
  here" specs (41) passed; the whole suite was not run again.
- **Not run:** a push to a real device, a phone's lock and unlock, and a real tick on a running server. The join from
  the hub to the tick in `cmd/server/main.go` is covered by the compiler only.

## Behaviour changes to look at before merging

- Some due reminders and pings now send nothing.
- **"Last here" now means a visible visit.** A table loaded in a background tab no longer counts until it is shown.
- **The retinue line after a skip** still dates from the last real push. A wait whose first reminder was skipped reads
  *Reminder due …* with the next time. A skipped fifth reads *Last reminder sent …* with the fourth's time, or
  *Reminders have stopped* if none ever went.
- **The wait-end counts shift.** A skipped reminder is a step, so it inflates `wait_ended_after_<n>`. A wait whose
  only steps were skips lands in `_no_push`.
- **During the deploy** nothing breaks either way: the old server ignores an unknown command (`handleCommand`'s switch
  has no default; read, not run), and a tab on the old build sends none, leaving `last_active_at` to stand for it.

## Choices made without a ruling

- **Coming back to a tab counts as use** without a touch, as `last_active_at` already did.
- `reminder_skipped_used` counts reminders only, not skipped pings.
- A use exactly an hour before the slot doesn't skip.
- A tap within a minute of a reconnect's report isn't sent; the next one is. If there is no next one, the server
  holds the older time, which errs toward sending.

## Open questions for the owner

None new.

## Noticed, not fixed

- **Ports 81xx are shared, and a second server on one fails quietly behind the first.** Another worktree's e2e run
  drove this session's server and database on `:8192`, the port the `test-worktree` skill uses as its example. Each
  side's results were wrong until it was spotted.

## For the items that build on this

- **`notifications-skip-archived`:** `ListNotificationWaits` gained `seat_last_active_at` and nothing in its `WHERE`,
  so the two filters go where the earlier note says. A skipped archived table should not be counted: filter before
  the skip.
- **`notifications-app-badge`:** nothing new. A skipped wait is still a move, and `moves` in `composePush` still
  holds it.
- **`notifications-away`:** `sendAccount` decides skips before the ride-along. An Away hold is not a skip: the ruling
  pauses reminders, so it should leave steps where they are.
