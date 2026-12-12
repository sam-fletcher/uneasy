# Turn reminders: one push per account, and wording that says something new

## What changed and why

The second piece of the 2026-12-12 reminder design. Before this, each seat sent its own push, so three tables meant
three ladders' worth of them.

- The tick groups due waits and claimed pings by **account** (quiet hours were already per account). One push lists
  every table where it's that account's move: unmuted waits in games that haven't ended, exhausted ones included.
- **Ride-along:** when a push goes, any other wait due by slot + 3h goes with it and is advanced as sent. A wait at
  step 0 never rides.
- One table keeps `game-<id>` and `/table/<id>`. Two or more use tag `tables` and open `/profile`. The payload is
  still the same four strings, so tabs and service workers on the old build show it. The service worker is unchanged.
- The words are in `handler/push_wording.go`, pure and unit-tested. The old reminder copy is gone.
- **Claim, then send.** The tick now moves the ladder *before* sending, in one statement that re-checks each step
  under the row lock, and sends only about the waits it moved. Two overlapping ticks can't both send one. It also
  matches `first_waiting_at`, so a wait ended and re-made in between isn't taken for the old one, and it moves a
  ride-along only alongside a due wait or a ping, so none is sent alone. The cost:
  a process that dies between the two loses that reminder instead of repeating it, which is already the rule for pings.
- **"You're the last one"** (reminder 3 on) is derived from the game's state where the waitees are computed
  (`model.WaitState.LastOfSeveral`), for listed steps only: the Prologue's choosing and closing, the end-game vote,
  and a Shake-Up reaction round in which another player has picked. The tick copies it to the row (`last_one`,
  migration 081). Review threw out the first version, which remembered the wait kind at which a tick saw two owing:
  one kind covers several steps in a row (a festivity guest rolling after two owed a turn, a decree's deciders then
  its signatory, a Shake-Up reactor then announcing), so it claimed others had acted when nobody had.
- **Counts** (migration 081, `notification_stats`): each is incremented by the same statement that deletes what it
  counts, so it can't count twice.
- The round trips: one query now lists the waits (with tablemates' names) in place of the old due list, one statement
  advances all of an account's waits, and nothing new runs outside the tick.

## Reading the counts

    SELECT name, count FROM notification_stats ORDER BY name;

- `wait_ended_after_<n>`: a wait that ended after *n* reminders (0 = before any).
- `wait_ended_after_<n>_no_push`: the same, but no push ever went for it (no device subscribed). Kept apart so they
  don't read as reminders that worked. Add the two for all waits.
- `subscription_gone`: subscriptions pruned on 404 or 410.

**Skew from migration 080.** Waits it parked carry steps no push earned. Those over 7 days old sit at step 5 with no
send date, so they land in `wait_ended_after_5_no_push` whenever they end. Those from 1 hour to 7 days were marked
step 1 with a send date, so they inflate `after_1` and, as they climb, later steps. They can't be told apart. Note the
totals a few weeks after deploy and read from there.

A game ending counts every wait in it. Switching notifications off, and deleting a game or account, count nothing.

## How it was verified

All against this branch, on a private database.

- `make check-fast` and the whole integration suite.
- New unit tests for the wording, the grouping by account and the ride-along choice.
- New integration tests (`handler/push_merge_integration_test.go`): the proposal's two-table worked example (Tue
  11:15 and 20:15, two pushes, not three), a first reminder never pulled forward, muted and ended tables not listed,
  the last-reminder words on a ride-along, "you're the last one" (including the festivity case that must not say it,
  seen failing on the first version), the counts, and the claim's three guards.
- `make bite` on each behaviour: the tests fail with it taken out.
- Migration 081 applied, reversed and applied again on a throwaway database.
- **Not run:** a push to a real device through a real push service, and the Playwright suite. No frontend or service
  worker file changed.

## Behaviour changes to look at before merging

- Every push's words change, and a player with several waiting tables gets one push where they had several.
- A push can now be a reminder for a table up to 3 hours early.
- **An abandoned table turns every push into a multi-table one.** Its wait is exhausted but still listed, so the push
  for another table says "2 tables" and opens the profile, until the table is archived.
- **Rolling back** needs `081_notification_counts.down.sql` first: an older build won't start on a database at
  version 81.
- **Merge away from :15 and :45.** While old and new servers overlap during the deploy, the old one advances without
  the step check, so a deploy across a tick can send one reminder twice.
- A player who moves after the tick's reconcile but before its send is still listed. The next tick clears the row and
  counts it under that reminder.

## Choices made without a ruling

- **All the push copy**, apart from "Uneasy — a scene with you". It is in the PR.
- A table whose wait is muted by the bell is not listed. A ping there still sends.
- The multi-table tap target is the profile.
- Every push lists the waiting tables, including one sent only for a ping. That one keeps the ping's title and names
  the moves after it (*Your move too: …*).
- Everyone at the table is named, including anyone who also owes a move, so a table reads the same from one reminder
  to the next. The sentence says the game is waiting on you, not that they are.
- **Steps that never say "last one"**, though it may be true: delay reveals, duel stakes, liaise submissions,
  festivity turns, decree votes, dice reactions. Each would need its own proof that the set shrinks only as players act.
- Waits are counted apart when no push went for them.

## Open questions for the owner

- `docs/work/questions/push-copy-and-tap-target.md`: the words, and the profile as a multi-table push's tap target.
- `docs/work/questions/push-lists-exhausted-waits.md`: whether a push keeps naming a table after its last reminder.

## Noticed, not fixed

- **A stale notification can sit beside the new one.** A push replaces only one with its own tag, so going from one
  waiting table to two leaves `game-<id>` under `tables`, and back. The service worker could close the others; not
  asked for.
- A focused `/profile` suppresses a multi-table push, as a focused table suppresses its own.

## For the items that build on this

- **`notifications-presence-skip`:** `advanceWaits` sets `SentAt` once for the whole account, so a skipped wait
  needs its own call (or a per-row send date). Decide skips before `remindable`'s ride-along: a skip isn't a push, so
  it should carry nothing. A skipped table is still the player's move, so it stays listed.
- **`notifications-app-badge`:** the count of move tables is `len(moves)` in `composePush`, and the payload gains a
  field then. That count leaves out muted waits, and whether the badge should isn't ruled: the bell silences
  reminders, and the game is still waiting.
- **Archived tables:** filter them in `ListNotificationWaits`, both in the outer `WHERE` (not listed) and the due
  subquery (not a reason to push).
