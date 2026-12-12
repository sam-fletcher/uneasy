-- sqlc query file for web-push notifications (adr/NOTIFICATIONS_PLAN.md
-- Session 3): push_subscriptions (one row per browser/device a player has
-- opted push into) and pending_notifications (one row per (player, game)
-- currently named by ComputeWaitState — the reconciler's per-waitee timer;
-- see handler/push_notifications.go).

-- name: UpsertPushSubscription :one
INSERT INTO push_subscriptions (account_id, endpoint, p256dh, auth)
VALUES ($1, $2, $3, $4)
ON CONFLICT (endpoint) DO UPDATE SET
  account_id = EXCLUDED.account_id,
  p256dh = EXCLUDED.p256dh,
  auth = EXCLUDED.auth
RETURNING *;

-- name: DeletePushSubscriptionByEndpoint :exec
DELETE FROM push_subscriptions WHERE endpoint = $1 AND account_id = $2;

-- name: DeletePushSubscriptionByID :exec
DELETE FROM push_subscriptions WHERE id = $1;

-- name: UpsertPendingNotification :exec
-- Starts a waitee's ladder, skipping accounts with notifications off via the
-- join — if they turn them on mid-wait, the next tick picks them up, since ON
-- CONFLICT DO NOTHING only no-ops when a row already exists, not when the join
-- comes up empty. first_waiting_at is the tick's scheduled slot, not now(), and
-- due_at is the first reminder's time (handler/reminder_ladder.go).
INSERT INTO pending_notifications (player_id, game_id, first_waiting_at, due_at)
SELECT p.id, sqlc.arg(game_id)::BIGINT,
       sqlc.arg(slot)::timestamptz, sqlc.arg(due_at)::timestamptz
FROM players p
JOIN accounts a ON a.id = p.account_id
WHERE p.id = sqlc.arg(player_id)::BIGINT
  AND a.notifications_on
ON CONFLICT (player_id) DO NOTHING;

-- name: DeleteDepartedPendingNotifications :exec
-- Clears the timer for anyone in game_id no longer named by ComputeWaitState
-- — clear-on-act falls out for free; acting then re-blocking starts a fresh
-- ladder, which is correct. A table ceasing to wait on someone is also the one
-- sign of a move the tick sees, so it stamps accounts.last_moved_at, whose time
-- of day is that player's usual hour. Accepted gaps (owner, 2026-12-12): a move
-- made before any tick saw the wait is never stamped, and a game ending stamps
-- everyone who was waited on.
WITH departed AS (
  DELETE FROM pending_notifications
  WHERE game_id = sqlc.arg(game_id)::BIGINT
    AND player_id != ALL(sqlc.arg(player_ids)::BIGINT[])
  RETURNING player_id
)
UPDATE accounts
SET last_moved_at = sqlc.arg(slot)::timestamptz
FROM departed d
JOIN players p ON p.id = d.player_id
WHERE accounts.id = p.account_id;

-- name: DeletePendingNotification :exec
-- Clears a single player's timer outright — used when their account has turned
-- notifications off by send time: nothing to schedule, and turning them on
-- while still waiting re-inserts on the next reconcile tick.
DELETE FROM pending_notifications WHERE player_id = $1;

-- name: ListDueNotificationsWithSubscriptions :many
-- One row per (due notification, push_subscription) pair. A player with no
-- subscriptions yet still gets exactly one row (subscription fields NULL) via
-- the LEFT JOIN, so the caller still moves their ladder on even though there is
-- nothing to send.
--
-- A row whose step has reached steps has had its last reminder: it is never
-- selected again, and stays until the player acts or the game ends, which is
-- what lets ListPlayerActivityByGame report the state. Quiet hours are not
-- applied here; the caller holds those rows back untouched.
--
-- last_moved_at and last_active_at feed the usual hour of the later steps.
SELECT
  pn.player_id,
  pn.game_id,
  pn.step,
  pn.first_waiting_at,
  g.join_code,
  a.id AS account_id,
  a.notifications_on,
  a.time_zone,
  a.last_moved_at,
  (SELECT max(other.last_active_at) FROM players other WHERE other.account_id = a.id)::timestamptz
    AS last_active_at,
  ps.id AS subscription_id,
  ps.endpoint,
  ps.p256dh,
  ps.auth
FROM pending_notifications pn
JOIN games g ON g.id = pn.game_id
JOIN players p ON p.id = pn.player_id
JOIN accounts a ON a.id = p.account_id
LEFT JOIN push_subscriptions ps ON ps.account_id = a.id
WHERE pn.due_at <= sqlc.arg(slot)::timestamptz
  AND NOT pn.muted
  AND pn.step < sqlc.arg(steps)::int
ORDER BY pn.player_id;

-- name: AdvancePendingNotification :exec
-- Moves a wait up its ladder after a reminder came due: how many have now
-- counted, when the next is due, and when a push last actually went (NULL
-- leaves it as it was: there was no device to send to).
UPDATE pending_notifications
SET step = sqlc.arg(step)::int,
    due_at = sqlc.arg(due_at)::timestamptz,
    last_sent_at = COALESCE(sqlc.narg(sent_at)::timestamptz, last_sent_at)
WHERE player_id = sqlc.arg(player_id)::BIGINT;

-- name: GetPendingNotification :one
SELECT * FROM pending_notifications WHERE player_id = $1;

-- name: ListPendingNotificationsByGame :many
SELECT * FROM pending_notifications WHERE game_id = $1 ORDER BY player_id;

-- name: ListPushSubscriptionsByAccount :many
SELECT * FROM push_subscriptions WHERE account_id = $1 ORDER BY id;

-- name: SetPendingNotificationMuted :execrows
-- Silences (or un-silences) the wait this player is currently blocking, from
-- the profile card's bell. Scoped to the row, which is scoped to the wait: see
-- migration 056 for why the flag lives here and not on players.
--
-- Returns the number of rows touched so the caller can distinguish "muted" from
-- "there was no wait to mute" — the game can move on between the profile page
-- rendering a bell and the player tapping it, and the honest answer then is
-- that nothing is silenced because nothing is pending.
UPDATE pending_notifications
SET muted = sqlc.arg(muted)::BOOLEAN
WHERE player_id = sqlc.arg(player_id)::BIGINT;

-- name: ListReminderStateByAccount :many
-- Every pending reminder across all of one account's seats, for the profile
-- page's per-table bells. Both columns answer "why is this table quiet?": the
-- player silenced it, or the last reminder has gone (step has reached steps).
-- They are independent — muting an exhausted wait is allowed, and simply
-- redundant.
SELECT
  pn.player_id,
  pn.game_id,
  pn.muted,
  (pn.step >= sqlc.arg(steps)::int)::boolean AS exhausted
FROM pending_notifications pn
JOIN players p ON p.id = pn.player_id
WHERE p.account_id = sqlc.arg(account_id)::BIGINT
ORDER BY pn.game_id;

-- name: ListDueMentions :many
-- The pings ready to remind (owner, 2026-12-05: a ping reminds ONCE and gets
-- through a muted wait; 2026-12-12: an hour after it was written, for everyone,
-- and held through the target's quiet hours). Finds every post_mentions row that
-- is unannounced, still unread and written at or before due_before, for an
-- account with notifications on. A wait's five-reminder limit does not apply,
-- and neither does its `muted` flag: this table never reads
-- pending_notifications. An ended game sends nothing, as the wait path never
-- reaches one either.
--
-- It only lists: the caller drops the targets who are in their quiet hours, then
-- ClaimDueMentions stamps the rest, so a held ping is left exactly as it was.
--
-- A row read before it is due is simply not selected, and is never re-armed:
-- once `post_id <= last_read_post_id` it stays out for good unless "Unread from
-- here" moves the marker back, which re-arms it on purpose.
SELECT pm.post_id, pm.player_id, a.time_zone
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
  au.display_name AS author_name,
  sp.system_code,
  sp.scene_id
FROM claimed c
JOIN scene_posts sp ON sp.id = c.post_id
JOIN players p ON p.id = c.player_id
-- LEFT: a system post (a scene's start) has no author, and an inner join would drop its ping.
LEFT JOIN players au ON au.id = sp.author_id
ORDER BY c.player_id, c.post_id;
