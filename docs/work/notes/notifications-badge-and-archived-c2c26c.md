# Turn reminders: archived tables left out of pushes, and a badge on the app icon

## What changed and why

The fourth and fifth pieces of the 2026-12-12 reminder design, in one branch because both change the push tick and
the badge's count depends on which tables are archived.

**Archived tables**

- An archived table (ended no; no log line or chat post for 30 days) is left out of the whole push path: not listed,
  not reminded, no ride-along, no ping. `ListGamesWithActivity` stays the one definition; the tick calls it once, with
  the games of the listed waits and pings, and not at all when there are none.
- Its waiting row is neither advanced nor deleted, so the ladder carries on from there if the table comes back.
- Its pings are claimed (`announced_at` stamped) and never sent.
- `ListDueMentions` gained `game_id` for this.

**App-icon badge**

- Each push carries `badge`, a number always sent (0 clears): every table where it's the account's move, muted ones
  included, archived and ended ones not. `ListNotificationWaits` now returns muted rows, flagged, and the tick keeps
  them out of everything except the count (`accountWaits.badge`). This also saves the separate subscriptions read for
  a pinged account whose only wait is muted.
- The service worker sets the badge before it decides whether to show the notification, so a push suppressed by a
  focused table still updates it. A push without the field (an older server's) leaves it alone.
- The profile page sets it from the list it has just fetched, never from the cached one it paints first.
- The push handling moved to `lib/pushReceived.ts` so it can be unit-tested; `lib/appBadge.ts` wraps the Badging
  API, which does nothing where a browser lacks it and never throws.

## How it was verified

All against this branch, on private databases and a private server.

- `make check-fast` and `make test-integration`.
- Integration tests in `handler/push_archived_integration_test.go`, unit tests for the worker's handling and the
  count, and an e2e test that stubs `navigator.setAppBadge` on the profile.
- `make bite` on each behaviour: the tests fail with it taken out.
- The built service worker, registered in Chromium, was sent real push events over DevTools, with the Badging API
  and `showNotification` stubbed inside the worker: 3 set it, 0 cleared it, no field left it, and a focused window
  on the pushed URL set it with no notification.
- e2e: `profile_tables`, `profile_push_state`, `passkeys`, `join_link`, `page_cache`, `smoke`, `back_dismiss`,
  `sheet_swipe`, `connection_notice` (35 passed). The rest of the suite did not run.
- **Not run:** a push through a real push service to a real device, and the badge as a phone draws it
  (`next/app-badge-on-real-phones.md`). No screenshots: no screen changed.

## Behaviour changes to look at before merging

- **One-way door:** the payload gains a field. Pushes already sent can't be changed; an old worker ignores it.
- Tables already archived drop out of multi-table pushes at once. A push about one live table beside an archived one
  now opens that table, not the profile.
- A wait on a table that goes quiet is frozen, not ended. If someone then posts there, a reminder still owed goes at
  the next tick, however long it has waited. This only happens to waits with reminders left, such as one made when
  notifications were switched on after the table went quiet: the ladder otherwise ends at day 7.
- Turning notifications back on no longer sends a ping or a reminder for an archived table.
- **The badge lags.** A move made on the table page doesn't change it; the next push or profile visit does. Opening
  the installed app from its icon lands on the profile, which corrects it.
- A device with no push subscription only gets the badge from a profile visit.
- An open tab from the old build keeps its old profile code and sets no badge until it reloads.

## Choices made without a ruling

- **Muted tables count on the badge.** The bell silences reminders; the game is still waiting, and the profile lists
  the table under "Waiting on you". The badge ruling's "only acting clears it" points the same way.

## Open questions for the owner

None new. `questions/ping-age-cap.md` is narrowed by the archived skip, and its text now says so.

## Noticed, not fixed

- Logging out leaves the badge on the icon until the next sign-in reaches the profile (or a push arrives, if the
  device's subscription is still there). Clearing it in the profile's `doLogout` would be one line.
- A stale notification can still sit beside a new one (the merge note's item), unchanged.
- `make bite` died with `PermissionError` from `os.killpg` (`scripts/bite.py`) after its baseline run, when the test
  command started and killed its own background server (macOS). The file had not been broken yet. That one check was
  run by hand.

## For the items that build on this

- **`notifications-away`:** `accountWaits.badge` counts every unarchived wait, and an Away hold should not take
  tables off it: the ruling pauses reminders, not turns.
