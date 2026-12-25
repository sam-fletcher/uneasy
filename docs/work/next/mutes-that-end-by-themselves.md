---
title: "Mutes that end by themselves: the bell's sheet, and what the table sees"
order: 160
---

The rulings, with what lost: DECISIONS "Quieter reminders". The boards named here are on a canvas only the owner can
open (https://claude.ai/artifact/NY4m6J7gxszU54bY2TTxrc), so every string and look you need is written out below.

## On the Profile

**The bell** (`TableRow.svelte`, `tableBell.ts`): the glyph with a word under it at `--text-label`, inside the 44px
button. "Mute" in `--color-text`; muted, the struck glyph and "Muted" in `--color-text-secondary` (`QR2-11`). A tap opens
a bottom sheet, one component that `mute-every-table` uses too:

| | Not muted (`QR3-20`) | Muted (`QR5-18`) |
|---|---|---|
| Title | Mute reminders | Muted until Fri 1 Jan |
| Sentence | Row 6 · Seek Answers. It stays your move, and pings still reach you. | the same |
| First | | a full-width main button, "Unmute", then in small secondary text "Or mute from now for:" |
| Buttons | 3 days · 1 week · 3 weeks | the same |
| Small secondary text | When it ends, your reminders start again. Making your move ends it early. | the same |
| And under it | A table with no moves or chat for 30 days is archived. | the same |

The sentence opens with the table's own title. Each length is a full-width secondary button, 8px apart, its words on the
left and the day it ends on the right in `--text-small` and secondary text: "until Mon" within six days, else
"until Fri 1 Jan". A tap on one mutes and closes the sheet.

## What the table sees

- **The retinue** (`playerActivity.ts`, `RetinueView.svelte`): "Reminders muted · next reminder in ~3d", or after a push
  "Notified 8h ago · muted, next reminder in ~3d", both led by the struck bell at 14px. `reminderDueAt`
  (`handler/player_activity.go`) returns nothing for a muted wait today; it should return when the mute ends, after quiet
  hours. In `reminderState`, off and no device still come first; then a
  muted wait skips exhausted, and reads as reminded if a push has gone, else as muted. (Muted can't simply move up the list:
  the second line needs the reminded state.)
- **The chip** (`PlayerRow.svelte`, `ChipClock.svelte`): on another player who is waited on and muted, the struck bell at
  16px in the clock's place, in the clock's secondary grey. Yours keeps the gold clock. The `aria-label` says "reminders
  muted". Only this row changes: `TableRoster`, `TokenPips` and the Profile's rows keep the clock. Say so in
  `docs/style/components/player-row.md`, which gives waiting one mark on every surface.
- **A stale mark must clear.** `player_activity` comes only with the page's full load, while who is waited on updates
  live. So when a player leaves the waited-on set, the page drops their muted mark from its own copy, and a wait that
  comes back shows the clock. Do the same as a full load lands, or a load that was already on its way puts the
  mark back. Compare with the page's own `waitingPlayerIDs`, which covers every phase (the server sends `row_state` only in
  the Main Event), and only once the phase has set `waitingOn`: until then the set is empty.
- **Two lags are accepted, with no new event.** A new mute reaches an open page at its next full load. A muted player who
  moves and is still waited on (several steps in a row) keeps the struck bell on other players' open pages until the turn
  passes from them or the page next loads.

## When a mute ends

- **It runs out:** the 30-minute check starts the ladder again, and the first reminder goes at that check, or at 08:15 if
  that is in the night. Its title is "Uneasy — reminders are back on", ahead of the scene title and "your move at N
  tables"; its body is the ordinary one ("Waiting on you for 21 days …"), never the scene opening's.
- **Unmute:** the ladder starts again with the first reminder an hour away, under the ordinary titles.
- **The player moves:** as Unmute, for a wait that is still there. A move ends its own table's mute and no other table's
  (and the mute on every table, once `mute-every-table` adds it). This must not rest on the check, which sees a move
  only as a missing wait: a turn taken and handed back between two checks keeps its row, and so its mute.
  - `GetSessionWithAccount` runs on every request already. Have it also return whether the account has a mute running.
  - A middleware inside `/api`'s request group (`handler/routes.go`) acts after the handler, only for such an account,
    when a move was answered 2xx, and ends the mute in one statement. Nobody else pays a round trip, and the database is
    awake for the move.
  - A move is any write under a table but the ones that aren't: the list `noGameRoutes` keeps in
    `move_audit_integration_test.go`. Move it into the server, so that `TestMoveAudit_EveryRouteIsClassified` holds the one
    list, and an unlisted route counts as a move. `chi`'s `RoutePattern()` names the route, as `middleware/querytrace.go`
    reads it.
  - **Which table moved:** most move routes carry a plan, roll or asset id, not a table's. So the middleware puts an empty
    holder on the request, and the seat lookups fill it with the player: `LoadPlayer` (under `parseGamePlayer` and
    `requirePlayerInGame`) and `parseGamePlayerGame`, which has a query of its own. Every move route goes through one of
    them, the plans' own routes included (traced 2026-12-25), but `POST /api/tables/join`: joining isn't a turn, so name it
    as an exception that ends no mute. The outbox can't do this job: a request that sends nothing never tells it a table.
  - **A test catches a route that uses neither.** `TestMoveAudit_RefusedOutsideItsPhases` already sends every audited move.
    Have it fail when one finishes with the holder empty, the `gateOnly` ones too, whose seat is looked up before their
    gate answers. Its players aren't muted, and the middleware acts only for a muted account, so the test must supply its
    own holder or mute the sender, and skip `POST /api/tables/join`. Live, such a move ends no table's own mute and logs an
    error naming the route.
  - Chat is on that list, but an in-character line in an open turn scene is a move ("Who the scene waits on"), so the
    posts route ends the mute itself for one.
  - Rejected: remembering moves in memory, as `hub/table_use.go` does. It costs no statement, but a deploy forgets it.

Put "start this wait's ladder again" in one place. The two items after this one use it.

## Migration

- `pending_notifications.muted` (yes or no) becomes an end time. Convert in place: a mute already running ends a week after
  the deploy.
- The ladder needs a start time of its own. `first_waiting_at` is the ladder's day 0 today, but it is also how long the
  push says the table has waited, the order tables are listed in (`ListNotificationWaits`), and the check against a double
  send (`AdvancePendingNotifications`, `advanceWaits`). Only day 0 moves when the ladder starts again.

## Watch for

- **The request changes shape:** the bell's route takes a length (3, 7 or 21 days) or an explicit unmute. An old tab's
  `{"muted": true}` or `{"muted": false}` must be refused with a 400, never read as an unmute or as a mute with no end
  (DECISIONS, Hosting and operations: the code reads only the new shape). `reminder_muted` on the Profile's table list
  gives way to the end time.
- A mute, Unmute or restart can land while the check is mid-send. `AdvancePendingNotifications` re-checks the step under
  the row lock; have it re-check the mute and the ladder's start time too.
- Starting again sets the step back to 0. Don't lean on `advance`, which only folds overdue steps into one.
- `notification_stats` counts which reminder each wait ended after. Count waits that were started again apart.
- Pings get through a mute, unchanged. A muted table still counts on the app-icon badge.
