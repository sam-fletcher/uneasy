-- sqlc query file for web-push notifications (adr/NOTIFICATIONS_PLAN.md
-- Session 3): push_subscriptions (one row per browser/device a player has
-- opted push into) and pending_notifications (one row per (player, game)
-- currently named by ComputeWaitState — the reconciler's per-waitee timer;
-- see handler/push_notifications.go).

-- name: UpsertPushSubscription :one
-- Saves a device, and turns the account's notifications on in the same
-- statement: turning a device on is the only way to turn them on (DECISIONS,
-- "Quieter reminders"). An account that was switched off keeps the switch off
-- until then. The account row is locked only when it was off, so the usual
-- save waits on no one.
--
-- The INSERT reads switched_on so that the account is written before the device's
-- row is touched. Every save that locks both takes them in that order
-- (storeDevice), so two at once can't each hold what the other wants.
--
-- created_at is when the device was last saved: saving it again resets it
-- (GetPushSubscriptionByEndpoint's just_saved).
WITH switched_on AS (
  UPDATE accounts SET notifications_on = true, updated_at = now()
  WHERE id = sqlc.arg(account_id)::BIGINT AND NOT notifications_on
  RETURNING id
)
INSERT INTO push_subscriptions (account_id, endpoint, p256dh, auth)
SELECT sqlc.arg(account_id)::BIGINT, sqlc.arg(endpoint)::TEXT, sqlc.arg(p256dh)::TEXT, sqlc.arg(auth)::TEXT
FROM (SELECT count(*) FROM switched_on) AS account_first
ON CONFLICT (endpoint) DO UPDATE SET
  account_id = EXCLUDED.account_id,
  p256dh = EXCLUDED.p256dh,
  auth = EXCLUDED.auth,
  created_at = now()
RETURNING *;

-- name: GetPushSubscriptionByEndpoint :one
-- One of the account's own devices; another account's endpoint finds no row.
SELECT * FROM push_subscriptions WHERE endpoint = $1 AND account_id = $2;

-- name: DeletePushSubscriptionByEndpoint :exec
DELETE FROM push_subscriptions WHERE endpoint = $1 AND account_id = $2;

-- name: PrunePushSubscription :one
-- Deletes a subscription the push service reports gone (404/410) and counts it,
-- in one statement so that two ticks finding the same one count it once.
--
-- One saved in the last minute is kept, whoever sent to it: Google's push
-- service can answer "gone" for a subscription it doesn't know yet, and the
-- player who just turned notifications on would be left with no device. The age
-- is judged here, at the delete, so that a save landing after a sender read the
-- row still counts. kept reports that this is why the row is still there.
WITH gone AS (
  DELETE FROM push_subscriptions
  WHERE id = sqlc.arg(id)::BIGINT AND created_at <= now() - interval '1 minute'
  RETURNING id
),
counted AS (
  INSERT INTO notification_stats (name, count)
  SELECT 'subscription_gone', count(*) FROM gone
  HAVING count(*) > 0
  ON CONFLICT (name) DO UPDATE SET count = notification_stats.count + EXCLUDED.count
)
SELECT (EXISTS (SELECT 1 FROM push_subscriptions WHERE id = sqlc.arg(id)::BIGINT)
  AND NOT EXISTS (SELECT 1 FROM gone))::boolean AS kept;

-- name: UpsertPendingNotification :exec
-- Starts a waitee's ladder, skipping accounts with notifications off via the
-- join — if they turn them on mid-wait, the next tick picks them up, since the
-- join coming up empty inserts and updates nothing. first_waiting_at is the
-- tick's scheduled slot, not now(), and due_at is the first reminder's time
-- (handler/reminder_ladder.go).
--
-- A row that already exists keeps its ladder: only last_one and scene_waiting
-- follow the wait, and the WHERE leaves an unchanged row unwritten. A scene's
-- wait that should start afresh has had its row deleted first
-- (DeleteDepartedPendingNotifications).
INSERT INTO pending_notifications AS pn (player_id, game_id, first_waiting_at, due_at, last_one,
  scene_id, scene_spoke_post_id, scene_opening, scene_waiting)
SELECT p.id, sqlc.arg(game_id)::BIGINT,
       sqlc.arg(slot)::timestamptz, sqlc.arg(due_at)::timestamptz, sqlc.arg(last_one)::BOOLEAN,
       sqlc.narg(scene_id)::BIGINT, sqlc.narg(scene_spoke_post_id)::BIGINT,
       sqlc.arg(scene_opening)::BOOLEAN, sqlc.arg(scene_waiting)::BOOLEAN
FROM players p
JOIN accounts a ON a.id = p.account_id
WHERE p.id = sqlc.arg(player_id)::BIGINT
  AND a.notifications_on
ON CONFLICT (player_id) DO UPDATE SET last_one = EXCLUDED.last_one, scene_waiting = EXCLUDED.scene_waiting
WHERE pn.last_one IS DISTINCT FROM EXCLUDED.last_one
   OR pn.scene_waiting IS DISTINCT FROM EXCLUDED.scene_waiting;

-- name: DeleteDepartedPendingNotifications :many
-- Clears the timer for anyone in game_id no longer named by ComputeWaitState
-- — clear-on-act falls out for free; acting then re-blocking starts a fresh
-- ladder, which is correct (between two checks, where this can't see it,
-- DeleteMovedPendingNotifications does). It runs before the upsert, and while
-- the wait is a turn scene (scene_id set) it also clears rows whose ladder should start
-- afresh, though the player never dropped out between two checks: one from
-- before this scene, or from before the player's last in-character post
-- (spoke_post_ids[i] for spoke_player_ids[i]; DECISIONS "Who the scene waits on").
-- Only a LATER post starts it afresh: deleting your own last line moves that id
-- back (to an earlier line, or 0), and deleting isn't speaking, so the ladder
-- keeps running. It returns the players whose rows it deleted, for
-- StampLastMoved.
--
-- Each wait that ends is also counted by the reminder it ended after, in this
-- statement so that it is counted by whichever tick deleted it and no other.
-- _no_push marks a wait for which no push ever went: its reminders had no device
-- to go to, or were skipped because the table was in use. _restarted marks one
-- whose ladder was started again (ladder_started_at), counted apart: its step
-- counts from the restart.
--
-- No mute is kept on a wait's row (players.muted_until, accounts.muted_until),
-- so deleting one drops none.
WITH departed AS (
  DELETE FROM pending_notifications pn
  WHERE pn.game_id = sqlc.arg(game_id)::BIGINT
    AND (pn.player_id != ALL(sqlc.arg(player_ids)::BIGINT[])
      OR (sqlc.narg(scene_id)::BIGINT IS NOT NULL AND (
        pn.scene_id IS DISTINCT FROM sqlc.narg(scene_id)::BIGINT
        OR NOT COALESCE(pn.scene_spoke_post_id >= (
          SELECT m.spoke FROM (
            SELECT unnest(sqlc.arg(spoke_player_ids)::BIGINT[]) AS player_id,
                   unnest(sqlc.arg(spoke_post_ids)::BIGINT[]) AS spoke
          ) m WHERE m.player_id = pn.player_id
        ), FALSE)
      )))
  RETURNING pn.player_id, pn.step, pn.last_sent_at, pn.ladder_started_at
),
counted AS (
  INSERT INTO notification_stats (name, count)
  SELECT 'wait_ended_after_' || step
           || CASE WHEN step > 0 AND last_sent_at IS NULL THEN '_no_push' ELSE '' END
           || CASE WHEN ladder_started_at IS NOT NULL THEN '_restarted' ELSE '' END,
         count(*)
  FROM departed
  GROUP BY 1
  ORDER BY 1
  ON CONFLICT (name) DO UPDATE SET count = notification_stats.count + EXCLUDED.count
)
SELECT player_id FROM departed;

-- name: DeleteMovedPendingNotifications :many
-- Ends the waits first seen before their player's last move (moved_ats[i] for
-- player_ids[i]): that wait is over, though the player may be waited on again by
-- the time the check looks, and the upsert then starts a fresh ladder. It
-- compares first_waiting_at, not ladder_started_at, which ending a mute moves
-- past the move. Run twice with the same moves it does nothing the second time,
-- and it leaves a row made since the move, whichever server made it. It returns
-- the players whose rows it deleted, for StampLastMoved. Each is counted as
-- DeleteDepartedPendingNotifications counts one; change the two together.
--
-- One account's waits at several tables can go at once, so its row is locked
-- first (EndAccountMute), and the delete joins the lock so that it is taken.
WITH moves AS (
  SELECT unnest(sqlc.arg(player_ids)::BIGINT[]) AS player_id,
         unnest(sqlc.arg(moved_ats)::timestamptz[]) AS moved_at
),
stale AS (
  SELECT pn.player_id, p.account_id
  FROM moves m
  JOIN pending_notifications pn ON pn.player_id = m.player_id AND pn.first_waiting_at < m.moved_at
  JOIN players p ON p.id = pn.player_id
),
locked AS (
  SELECT a.id FROM accounts a
  WHERE a.id IN (SELECT account_id FROM stale)
  ORDER BY a.id
  FOR NO KEY UPDATE
),
departed AS (
  DELETE FROM pending_notifications pn
  USING stale, locked
  WHERE pn.player_id = stale.player_id
    AND locked.id = stale.account_id
  RETURNING pn.player_id, pn.step, pn.last_sent_at, pn.ladder_started_at
),
counted AS (
  INSERT INTO notification_stats (name, count)
  SELECT 'wait_ended_after_' || step
           || CASE WHEN step > 0 AND last_sent_at IS NULL THEN '_no_push' ELSE '' END
           || CASE WHEN ladder_started_at IS NOT NULL THEN '_restarted' ELSE '' END,
         count(*)
  FROM departed
  GROUP BY 1
  ORDER BY 1
  ON CONFLICT (name) DO UPDATE SET count = notification_stats.count + EXCLUDED.count
)
SELECT player_id FROM departed;

-- name: StampLastMoved :exec
-- A wait the check deletes is its sign of a move, whether the table stopped
-- waiting on the player or they moved and are waited on again, so this stamps
-- accounts.last_moved_at, whose time of day is that player's usual hour.
-- Accepted gaps (owner, 2026-12-12): a move made before any tick saw the wait
-- is never stamped, and a game ending stamps everyone who was waited on.
--
-- A statement of its own, after the delete: whoever holds an account's row may
-- want its waits (EndAccountMute), so nothing may hold a wait while it locks an
-- account. The cost: if this one fails, or the server dies between the two,
-- that stamp is lost, the waits being gone.
UPDATE accounts
SET last_moved_at = sqlc.arg(slot)::timestamptz
FROM players p
WHERE p.id = ANY(sqlc.arg(player_ids)::BIGINT[])
  AND accounts.id = p.account_id;

-- name: DeletePendingNotification :exec
-- Clears a single player's timer outright — used when their account has turned
-- notifications off by send time: nothing to schedule, and turning them on
-- while still waiting re-inserts on the next reconcile tick.
DELETE FROM pending_notifications WHERE player_id = $1;

-- name: StampPinged :exec
-- Records that a push is going that names a ping at each of player_ids, an
-- account with a device's seats. The caller passes only pings it will send: a
-- ping skipped (table in use, archived table), too old, or with no device to go
-- to is never listed. Like a claimed reminder, it is stamped before the send, so
-- a send that then fails still counts. It is two things:
--
--   - players.ping_pushed_at, from which a further ping at that table waits for
--     the player to use it, or for a day (ListDueMentions, EndPingHolds; owner,
--     2026-12-27);
--   - the retinue's "Notified …" line (owner, 2026-12-20: it says how long since
--     the player was last notified about the table, whatever the notification
--     was). A ping with no ladder reminder due touches no wait in
--     AdvancePendingNotifications, so without this a sent ping left the line on
--     the last reminder. Only a player the table is waiting on has a row; any
--     other has no line to date.
--
-- The players are all one account's. It may lock several of that account's seats
-- and waits, so it takes the account row first, then the seats, then the waits
-- (see EndAccountMute). EndSeatMute takes a seat and then its wait without the
-- account row, so the two must agree on that order or they can deadlock: the
-- waits are updated only from the rows the seats' update returns, which keeps
-- every seat locked before its wait.
WITH account AS (
  SELECT a.id FROM accounts a
  WHERE a.id = sqlc.arg(account_id)::BIGINT
  FOR NO KEY UPDATE
),
seats AS (
  UPDATE players p
  SET ping_pushed_at = sqlc.arg(sent_at)::timestamptz
  FROM account
  WHERE p.account_id = account.id AND p.id = ANY(sqlc.arg(player_ids)::BIGINT[])
  RETURNING p.id
)
UPDATE pending_notifications pn
SET last_sent_at = sqlc.arg(sent_at)::timestamptz
FROM seats
WHERE pn.player_id = seats.id;

-- name: EndPingHolds :exec
-- Ends the day's wait after a pushed ping (players.ping_pushed_at) of every seat
-- that has used its table since (used_ats[i] for player_ids[i], as the hub
-- remembers them): owner, 2026-12-27, "one until they open the table". The check
-- runs it before it lists the pings, and the server once more as it shuts down,
-- so the holds don't depend on a memory that drops a use within hours.
--
-- It can lock several of one account's seats, so their accounts are locked first,
-- in id order, as DeleteMovedPendingNotifications does (EndAccountMute). Only the
-- accounts with a hold to end are locked.
WITH uses AS (
  SELECT unnest(sqlc.arg(player_ids)::BIGINT[]) AS player_id,
         unnest(sqlc.arg(used_ats)::timestamptz[]) AS used_at
),
told AS (
  SELECT p.id, p.account_id, u.used_at
  FROM uses u
  JOIN players p ON p.id = u.player_id AND p.ping_pushed_at < u.used_at
),
locked AS (
  SELECT a.id FROM accounts a
  WHERE a.id IN (SELECT account_id FROM told)
  ORDER BY a.id
  FOR NO KEY UPDATE
)
UPDATE players p
SET ping_pushed_at = NULL
FROM told, locked
WHERE p.id = told.id AND locked.id = told.account_id AND p.ping_pushed_at < told.used_at;

-- name: ListNotificationWaits :many
-- Every wait of every account this tick may push to, one row per (wait,
-- push_subscription): the accounts with a reminder due at slot, and
-- ping_account_ids, those with a ping to send. A push lists all of an account's
-- waits, due or not, so they all come back. An account with no subscriptions
-- still gets one row per wait (subscription fields NULL) via the LEFT JOIN, so
-- its ladders still move on.
--
-- Ended games are never listed. A wait comes back with its seat's muted_until
-- and its account's (account_muted_until), and is muted until the later of the
-- two: while that is after slot it is never listed in a push, reminded or a
-- reason for one, but its table is still waiting on the player, so the app-icon
-- badge counts it. Once it is not, and the wait's ladder began before it, the
-- mute has run out on this wait: it is due now, whatever its step
-- (handler/mute.go). Archived tables come back too,
-- and the caller drops them (ListGamesWithActivity is the one definition of
-- archived). A row whose step has reached steps has had its last reminder: it is
-- listed but never due, and stays until the player acts, restarts the reminders
-- (RestartEndedReminders) or the game ends, which is what lets
-- ListPlayerActivityByGame report the state. Quiet hours are not applied here.
--
-- tablemates is the push's wording, in seat order (GetPlayersByGame).
-- last_moved_at and last_active_at feed the usual hour of the later steps.
-- seat_last_active_at is the same column for this wait's table alone: the
-- fallback for whether the player used that table in the last hour.
SELECT
  pn.player_id,
  pn.game_id,
  pn.step,
  pn.first_waiting_at,
  pn.due_at,
  pn.last_one,
  pn.ladder_started_at,
  p.muted_until,
  a.muted_until AS account_muted_until,
  ARRAY(
    SELECT o.display_name FROM players o
    WHERE o.game_id = pn.game_id AND o.id <> pn.player_id
    ORDER BY o.joined_at, o.id
  )::TEXT[] AS tablemates,
  pn.scene_opening,
  -- The turn scene this wait is about, NULL/'' when it isn't about one.
  s.id AS scene_id,
  COALESCE(owner.id, 0)::BIGINT AS scene_owner_id,
  COALESCE(owner.display_name, '')::TEXT AS scene_owner_name,
  a.id AS account_id,
  a.notifications_on,
  a.time_zone,
  a.last_moved_at,
  (SELECT max(other.last_active_at) FROM players other WHERE other.account_id = a.id)::timestamptz
    AS last_active_at,
  p.last_active_at AS seat_last_active_at,
  ps.id AS subscription_id,
  ps.endpoint,
  ps.p256dh,
  ps.auth,
  -- Saved within a minute of the slot, or since: the push service may not know
  -- the subscription yet (handler/push_notifications.go, onlyJustSaved). False
  -- where there is no subscription.
  COALESCE(ps.created_at > sqlc.arg(slot)::timestamptz - interval '1 minute', false)::boolean AS just_saved
FROM pending_notifications pn
JOIN games g ON g.id = pn.game_id
JOIN players p ON p.id = pn.player_id
JOIN accounts a ON a.id = p.account_id
LEFT JOIN push_subscriptions ps ON ps.account_id = a.id
LEFT JOIN scenes s ON s.id = pn.scene_id AND pn.scene_waiting
LEFT JOIN players owner ON owner.id = s.focus_player_id
WHERE g.phase <> 'ended'
  AND (
    a.id = ANY(sqlc.arg(ping_account_ids)::BIGINT[])
    OR a.id IN (
      SELECT dp.account_id
      FROM pending_notifications d
      JOIN players dp ON dp.id = d.player_id
      JOIN accounts da ON da.id = dp.account_id
      -- GREATEST passes over a NULL: it is the later of the two mutes.
      WHERE (GREATEST(dp.muted_until, da.muted_until) IS NULL
          OR GREATEST(dp.muted_until, da.muted_until) <= sqlc.arg(slot)::timestamptz)
        AND (
          (d.due_at <= sqlc.arg(slot)::timestamptz AND d.step < sqlc.arg(steps)::int)
          -- A mute that has run out on this wait.
          OR COALESCE(d.ladder_started_at, d.first_waiting_at) < GREATEST(dp.muted_until, da.muted_until)
        )
    )
  )
ORDER BY a.id, pn.first_waiting_at, pn.game_id, ps.id;

-- name: AdvancePendingNotifications :many
-- Moves waits up their ladders, the i-th from from_steps[i] to to_steps[i], and
-- returns the players it moved. It runs before the send and only the waits it
-- returns count as reminded: the step check, re-made under the row lock, means
-- two overlapping ticks cannot both send or count one, and a wait deleted since
-- it was listed is not returned. waiting_since tells a wait from one that ended
-- and was re-made at the same step in between. A mute, an Unmute or a move that
-- landed since the list changes a muted_until or ladder_started_at, each matched
-- against what was listed, so that wait is not returned either.
--
-- fresh[i] marks a wait whose mute has run out: claiming it starts its ladder
-- again from slot and clears the seat's mute, skipped or not. The account's mute
-- is left as it is (handler/mute.go): a ladder that began after it ended is one
-- it has nothing more to say to.
--
-- The waits are all one account's (account_id, whose muted_until was listed as
-- account_muted_until). The account is locked first, then the seats in id order,
-- then the waits, the order EndAccountMute takes them in. A SELECT in a WITH is
-- run, and its lock taken, only if something reads it: so seats joins account,
-- and both updates join seats.
--
-- rides[i] marks a ride-along: it moves only with a push that is going anyway,
-- for a due wait this statement moved and did not skip, or for a ping (pinged).
-- Otherwise the tick that took the due wait would leave this one a reminder sent
-- alone.
--
-- sent_at is when the push goes (NULL leaves last_sent_at as it was: there is no
-- device to send to).
--
-- skips[i] marks a wait, due or riding, whose player used the table in the last
-- hour: it counts as sent, but no reminder goes for it, so it keeps its
-- last_sent_at, lets no ride-along move, and is counted here as
-- reminder_skipped_used.
WITH moves AS (
  SELECT unnest(sqlc.arg(player_ids)::BIGINT[]) AS player_id,
         unnest(sqlc.arg(waiting_since)::timestamptz[]) AS first_waiting_at,
         unnest(sqlc.arg(from_steps)::INT[]) AS from_step,
         unnest(sqlc.arg(to_steps)::INT[]) AS to_step,
         unnest(sqlc.arg(due_ats)::timestamptz[]) AS due_at,
         unnest(sqlc.arg(rides)::BOOLEAN[]) AS rides,
         unnest(sqlc.arg(skips)::BOOLEAN[]) AS skipped,
         unnest(sqlc.arg(muted_untils)::timestamptz[]) AS muted_until,
         unnest(sqlc.arg(ladder_starts)::timestamptz[]) AS ladder_started_at,
         unnest(sqlc.arg(fresh)::BOOLEAN[]) AS fresh
),
account AS (
  SELECT a.id
  FROM accounts a
  WHERE a.id = sqlc.arg(account_id)::BIGINT
    AND a.muted_until IS NOT DISTINCT FROM sqlc.narg(account_muted_until)::timestamptz
  FOR NO KEY UPDATE
),
seats AS (
  SELECT p.id
  FROM players p
  JOIN account ON account.id = p.account_id
  JOIN moves m ON m.player_id = p.id
  WHERE p.muted_until IS NOT DISTINCT FROM m.muted_until
  ORDER BY p.id
  FOR NO KEY UPDATE OF p
),
owed AS (
  UPDATE pending_notifications pn
  SET step = m.to_step,
      due_at = m.due_at,
      ladder_started_at = CASE WHEN m.fresh THEN sqlc.arg(slot)::timestamptz
                               ELSE pn.ladder_started_at
                          END,
      last_sent_at = CASE WHEN m.skipped THEN pn.last_sent_at
                          ELSE COALESCE(sqlc.narg(sent_at)::timestamptz, pn.last_sent_at)
                     END
  FROM moves m
  JOIN seats s ON s.id = m.player_id
  WHERE NOT m.rides
    AND pn.player_id = m.player_id
    AND pn.first_waiting_at = m.first_waiting_at
    AND pn.step = m.from_step
    AND pn.ladder_started_at IS NOT DISTINCT FROM m.ladder_started_at
  RETURNING pn.player_id, m.skipped, m.fresh
),
riding AS (
  UPDATE pending_notifications pn
  SET step = m.to_step,
      due_at = m.due_at,
      last_sent_at = CASE WHEN m.skipped THEN pn.last_sent_at
                          ELSE COALESCE(sqlc.narg(sent_at)::timestamptz, pn.last_sent_at)
                     END
  FROM moves m
  JOIN seats s ON s.id = m.player_id
  WHERE m.rides
    AND (sqlc.arg(pinged)::BOOLEAN OR EXISTS (SELECT 1 FROM owed WHERE NOT owed.skipped))
    AND pn.player_id = m.player_id
    AND pn.first_waiting_at = m.first_waiting_at
    AND pn.step = m.from_step
    AND pn.ladder_started_at IS NOT DISTINCT FROM m.ladder_started_at
  RETURNING pn.player_id, m.skipped
),
-- A fresh wait is always due, so never a ride-along.
unmuted AS (
  UPDATE players SET muted_until = NULL
  WHERE id IN (SELECT player_id FROM owed WHERE owed.fresh)
    AND muted_until IS NOT NULL
),
counted AS (
  INSERT INTO notification_stats (name, count)
  SELECT 'reminder_skipped_used', count(*)
  FROM (SELECT skipped FROM owed UNION ALL SELECT skipped FROM riding) AS moved
  WHERE moved.skipped
  HAVING count(*) > 0
  ON CONFLICT (name) DO UPDATE SET count = notification_stats.count + EXCLUDED.count
)
SELECT player_id FROM owed
UNION ALL
SELECT player_id FROM riding;

-- name: GetPendingNotification :one
SELECT * FROM pending_notifications WHERE player_id = $1;

-- name: ListPendingNotificationsByGame :many
SELECT * FROM pending_notifications WHERE game_id = $1 ORDER BY player_id;

-- name: ListPushSubscriptionsByAccount :many
SELECT * FROM push_subscriptions WHERE account_id = $1 ORDER BY id;

-- name: SetSeatMute :one
-- Silences this seat's reminders until muted_until, from the profile card's
-- bell. It needs no wait to exist: one that starts, or that the check first
-- sees, while the seat is muted is silent too.
UPDATE players
SET muted_until = sqlc.arg(muted_until)::timestamptz
WHERE id = sqlc.arg(player_id)::BIGINT
RETURNING muted_until;

-- name: SetAccountMute :one
-- Silences every one of this account's reminders until muted_until, from the
-- Profile. A wait that starts while it runs is silent too.
UPDATE accounts
SET muted_until = sqlc.arg(muted_until)::timestamptz
WHERE id = sqlc.arg(account_id)::BIGINT
RETURNING muted_until;

-- name: EndAccountMute :one
-- The player ends the mute on every table: Unmute (moved_at NULL), or a move at
-- the table of seat moved_at, which ends that table's own mute too. Each mute is
-- matched against the value the caller read and ended on its own: one set since
-- is left, and the other still ends.
--
-- A wait starts its ladder again if it began before the end of a mute that this
-- takes off its seat, unless another mute is still running on it. A wait whose
-- ladder began after that end was never muted, and keeps its ladder. (In ends,
-- lifted is the later end of the mutes taken off a seat, kept of those left.)
--
-- The account is locked first, then its seats in id order, then the waits. The
-- account row is what stops two statements that each lock several of one
-- player's waits from deadlocking: every one of them takes it first
-- (AdvancePendingNotifications, StampPinged). A statement that touches one
-- seat alone takes the seat, then the wait: EndSeatMute, and
-- RestartEndedReminders once it has the account. A SELECT in a WITH is run only
-- if something reads it, and the values are the locked rows', so read the mutes
-- from account and seats and not from the tables again.
--
-- Returns the account's muted_until as this leaves it.
WITH account AS (
  SELECT a.id, a.muted_until,
    COALESCE(a.muted_until = sqlc.arg(account_muted_until)::timestamptz, FALSE)::boolean AS ended
  FROM accounts a
  WHERE a.id = sqlc.arg(account_id)::BIGINT
  FOR NO KEY UPDATE
),
seats AS (
  SELECT p.id,
    COALESCE(p.id = sqlc.narg(moved_at)::BIGINT
      AND p.muted_until = sqlc.narg(seat_muted_until)::timestamptz, FALSE)::boolean AS own_ended,
    account.ended AS account_ended,
    account.muted_until AS account_until,
    p.muted_until AS own_until
  FROM players p
  JOIN account ON account.id = p.account_id
  ORDER BY p.id
  FOR NO KEY UPDATE OF p
),
ends AS (
  SELECT id,
    GREATEST(
      CASE WHEN account_ended THEN account_until END,
      CASE WHEN own_ended THEN own_until END
    ) AS lifted,
    GREATEST(
      CASE WHEN NOT account_ended THEN account_until END,
      CASE WHEN NOT own_ended THEN own_until END
    ) AS kept
  FROM seats
),
restarted AS (
  UPDATE pending_notifications pn
  SET step = 0,
      ladder_started_at = sqlc.arg(started_at)::timestamptz,
      due_at = sqlc.arg(due_at)::timestamptz
  FROM ends
  WHERE pn.player_id = ends.id
    AND COALESCE(pn.ladder_started_at, pn.first_waiting_at) < ends.lifted
    AND (ends.kept IS NULL OR ends.kept <= sqlc.arg(started_at)::timestamptz)
),
seat_cleared AS (
  UPDATE players SET muted_until = NULL
  FROM seats
  WHERE players.id = seats.id AND seats.own_ended
),
account_cleared AS (
  UPDATE accounts SET muted_until = NULL
  FROM account
  WHERE accounts.id = account.id AND account.ended
)
SELECT (CASE WHEN account.ended THEN NULL ELSE account.muted_until END)::timestamptz AS muted_until
FROM account;

-- name: EndSeatMute :exec
-- The player ends their own mute: Unmute, or a move at its table. If the wait
-- it had muted is still there, that wait's ladder starts again. A wait whose
-- ladder began after the mute ran out was never muted, and keeps its ladder.
--
-- muted_until is the value the caller read: a mute set since then is left. The
-- seat is locked first, then the wait, the order every statement takes those two
-- in. A move by a player with a mute on every table goes to EndAccountMute
-- instead.
WITH seat AS (
  SELECT p.id, p.muted_until FROM players p
  WHERE p.id = sqlc.arg(player_id)::BIGINT
    AND p.muted_until = sqlc.arg(muted_until)::timestamptz
  FOR NO KEY UPDATE
),
restarted AS (
  UPDATE pending_notifications pn
  SET step = 0,
      ladder_started_at = sqlc.arg(started_at)::timestamptz,
      due_at = sqlc.arg(due_at)::timestamptz
  FROM seat
  WHERE pn.player_id = seat.id
    AND COALESCE(pn.ladder_started_at, pn.first_waiting_at) < seat.muted_until
)
UPDATE players SET muted_until = NULL
FROM seat
WHERE players.id = seat.id;

-- name: RestartEndedReminders :one
-- "Restart reminders" on the Profile's row (handler/reminder_restart.go): this
-- seat's wait, if it has had its last reminder, starts its ladder again. Whether
-- it has is decided here, under the row lock, and by no read before it, so a
-- page left open cannot reset a ladder that is still running: a new wait's, or
-- one a first tap has just restarted. "Has had its last reminder" is the
-- exhausted of ListReminderStateByAccount: a running mute keeps the ladder, and
-- so does one that has run out and that the check has yet to claim.
--
-- The account is locked first, then the seat, then the wait, as
-- AdvancePendingNotifications does. A mute on the account keeps a ladder as the
-- seat's own does: the later of the two is what counts.
--
-- Returns the seat's own muted_until as it is under that lock, whether or not
-- there was anything to restart.
WITH account AS (
  SELECT a.id, a.muted_until FROM accounts a
  WHERE a.id = (SELECT account_id FROM players WHERE players.id = sqlc.arg(player_id)::BIGINT)
  FOR NO KEY UPDATE
),
seat AS (
  SELECT p.id, p.muted_until, GREATEST(p.muted_until, account.muted_until) AS quiet_until
  FROM players p
  JOIN account ON account.id = p.account_id
  WHERE p.id = sqlc.arg(player_id)::BIGINT
  FOR NO KEY UPDATE OF p
),
restarted AS (
  UPDATE pending_notifications pn
  SET step = 0,
      ladder_started_at = sqlc.arg(started_at)::timestamptz,
      due_at = sqlc.arg(due_at)::timestamptz
  FROM seat
  WHERE pn.player_id = seat.id
    AND pn.step >= sqlc.arg(steps)::int
    AND (seat.quiet_until IS NULL
      OR COALESCE(pn.ladder_started_at, pn.first_waiting_at) >= seat.quiet_until)
)
SELECT muted_until FROM seat;

-- name: ListReminderStateByAccount :many
-- Which of this account's waits have had their last reminder, for the profile
-- page's per-table bells (a table's own mute is on the seat,
-- ListPlayersByAccount; the one on every table comes with the session).
-- A wait whose ladder a mute will start again, or has yet to since it ran out,
-- is not exhausted. RestartEndedReminders restarts exactly the exhausted ones,
-- so change the two together.
SELECT
  pn.player_id,
  pn.game_id,
  (pn.step >= sqlc.arg(steps)::int
    AND (GREATEST(p.muted_until, a.muted_until) IS NULL
      OR COALESCE(pn.ladder_started_at, pn.first_waiting_at)
        >= GREATEST(p.muted_until, a.muted_until)))::boolean AS exhausted
FROM pending_notifications pn
JOIN players p ON p.id = pn.player_id
JOIN accounts a ON a.id = p.account_id
WHERE p.account_id = sqlc.arg(account_id)::BIGINT
ORDER BY pn.game_id;

-- name: ListDueMentions :many
-- The pings ready to remind (owner, 2026-12-05: a ping reminds ONCE and gets
-- through a muted wait; 2026-12-12: an hour after it was written, for everyone,
-- and held through the target's quiet hours). Finds every post_mentions row that
-- is unannounced, still unread and written at or before due_before, for an
-- account with notifications on. A wait's five-reminder limit does not apply,
-- and neither does a mute, the seat's (players.muted_until) or the account's:
-- pings get through both, and this table never reads pending_notifications. An
-- ended game sends nothing, as the wait path never reaches one either.
--
-- A ping written since due_before can go sooner, with a push already going about
-- its table (ClaimRidingMentions).
--
-- ping_pushed_at is when a push last named a ping at the target's table, NULL
-- once they have used the table since (EndPingHolds). The caller leaves a ping
-- unclaimed while it is under a day old and last_active_at isn't after it (owner,
-- 2026-12-27: DECISIONS, Notifications).
--
-- It only lists: the caller drops the targets who are in their quiet hours, then
-- ClaimDueMentions stamps the rest, so a held ping is left exactly as it was.
-- last_active_at is one of the two things that say a target used that table in
-- the last hour; such a ping is claimed too, and never sent. So is a ping on an
-- archived table, which the caller finds from game_id.
--
-- created_at is when the ping was written. The caller ages it against the tick's
-- slot (owner, 2026-12-24: a ping more than 7 days old is claimed and never
-- sent), so it is returned rather than filtered here: an old ping still has to
-- be stamped, or it would be listed again every tick.
--
-- A row read before it is due is simply not selected, and is never re-armed:
-- once `post_id <= last_read_post_id` it stays out for good unless "Unread from
-- here" moves the marker back, which re-arms it on purpose.
SELECT pm.post_id, pm.player_id, pm.created_at, p.game_id, a.id AS account_id, a.time_zone, p.last_active_at,
  p.ping_pushed_at
FROM post_mentions pm
JOIN scene_posts sp ON sp.id = pm.post_id
JOIN players p ON p.id = pm.player_id
JOIN accounts a ON a.id = p.account_id
JOIN games g ON g.id = p.game_id
WHERE pm.announced_at IS NULL
  AND sp.id > p.last_read_post_id
  AND g.phase <> 'ended'
  AND a.notifications_on
  AND pm.created_at <= sqlc.arg(due_before)::timestamptz
ORDER BY pm.post_id, pm.player_id;

-- name: ClaimDueMentions :many
-- Stamps announced_at on the listed (post_ids[i], player_ids[i]) pings and
-- returns those it stamped, for the caller to group and send.
--
-- Claim-then-send is deliberate: the row is marked before the push goes out, so
-- a failed send is not retried (sent once or never). announced_at IS NULL is
-- re-checked under the row lock, so two overlapping ticks cannot both claim one.
WITH wanted AS (
  SELECT unnest(sqlc.arg(post_ids)::BIGINT[]) AS post_id,
         unnest(sqlc.arg(player_ids)::BIGINT[]) AS player_id
),
claimed AS (
  UPDATE post_mentions pm
  SET announced_at = sqlc.arg(slot)::timestamptz
  FROM wanted w
  WHERE pm.post_id = w.post_id AND pm.player_id = w.player_id
    AND pm.announced_at IS NULL
  RETURNING pm.post_id, pm.player_id
)
SELECT
  c.post_id,
  c.player_id,
  p.game_id,
  p.account_id,
  sp.author_id,
  au.display_name AS author_name
FROM claimed c
JOIN scene_posts sp ON sp.id = c.post_id
JOIN players p ON p.id = c.player_id
-- LEFT: a system post has no author; the caller leaves its ping unsent.
LEFT JOIN players au ON au.id = sp.author_id
ORDER BY c.player_id, c.post_id;

-- name: ClaimRidingMentions :many
-- Stamps announced_at on every unread, unannounced ping of player_ids written at
-- or after created_since, however young, those held since an earlier push
-- included (ListDueMentions), and returns those it stamped, for the push that is
-- going about their tables (owner, 2026-12-27: DECISIONS, Notifications). The caller passes only seats that push is about, after it has
-- claimed what makes the push go, and only for an account with a device: a ping
-- stamped here is never pushed again. Quiet hours, tables in use and archived
-- tables have already left their seats out.
--
-- announced_at IS NULL is re-checked under the row lock, as ClaimDueMentions
-- does, so no two ticks claim one ping.
WITH claimed AS (
  UPDATE post_mentions pm
  SET announced_at = sqlc.arg(slot)::timestamptz
  FROM scene_posts sp, players p
  WHERE pm.player_id = ANY(sqlc.arg(player_ids)::BIGINT[])
    AND sp.id = pm.post_id
    AND p.id = pm.player_id
    AND pm.announced_at IS NULL
    AND sp.id > p.last_read_post_id
    AND pm.created_at >= sqlc.arg(created_since)::timestamptz
  RETURNING pm.post_id, pm.player_id
)
SELECT
  c.post_id,
  c.player_id,
  p.game_id,
  sp.author_id,
  au.display_name AS author_name
FROM claimed c
JOIN scene_posts sp ON sp.id = c.post_id
JOIN players p ON p.id = c.player_id
-- LEFT: a system post has no author; the caller leaves its ping unsent.
LEFT JOIN players au ON au.id = sp.author_id
ORDER BY c.player_id, c.post_id;
