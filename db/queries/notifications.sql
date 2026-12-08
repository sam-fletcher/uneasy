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
-- Starts a waitee's reminder timer, skipping accounts whose cadence is NULL
-- (off) via the join — if they enable notifications mid-wait, the next tick
-- picks them up since ON CONFLICT DO NOTHING only no-ops when a row already
-- exists, not when the join comes up empty.
INSERT INTO pending_notifications (player_id, game_id, due_at)
SELECT p.id, sqlc.arg(game_id)::BIGINT,
       now() + make_interval(hours => a.notify_cadence_hours::int)
FROM players p
JOIN accounts a ON a.id = p.account_id
WHERE p.id = sqlc.arg(player_id)::BIGINT
  AND a.notify_cadence_hours IS NOT NULL
ON CONFLICT (player_id) DO NOTHING;

-- name: DeleteDepartedPendingNotifications :exec
-- Clears the timer for anyone in game_id no longer named by ComputeWaitState
-- — clear-on-act falls out for free; acting then re-blocking starts a fresh
-- timer, which is correct.
DELETE FROM pending_notifications
WHERE game_id = sqlc.arg(game_id)::BIGINT
  AND player_id != ALL(sqlc.arg(player_ids)::BIGINT[]);

-- name: DeletePendingNotification :exec
-- Clears a single player's timer outright — used when their account's
-- cadence has gone NULL (disabled) by send time: nothing to re-bump to, and
-- re-enabling while still waiting re-inserts on the next reconcile tick,
-- mirroring the enable-mid-wait behavior above.
DELETE FROM pending_notifications WHERE player_id = $1;

-- name: ListDueNotificationsWithSubscriptions :many
-- One row per (due notification, push_subscription) pair. A player with no
-- subscriptions yet still gets exactly one row (subscription fields NULL)
-- via the LEFT JOIN, so the caller can still re-bump/clear their timer even
-- though there's nothing to actually send.
--
-- give_up_days is the point at which we stop reminding about a single
-- uninterrupted wait altogether. Without it a table nobody intends to finish
-- pings its last waitee forever: the row is only ever deleted by acting or by
-- the game ending, and neither happens to a game the group has quietly
-- abandoned. Rows past the horizon are simply not selected, so they are never
-- sent and never re-bumped — inert, but still present, which is what lets
-- ListPlayerActivityByGame report the state rather than silently promising a
-- ping that will never come. The constant lives in Go
-- (reminderGiveUpDays, handler/push_notifications.go) because that query and
-- this one must agree on it.
SELECT
  pn.player_id,
  pn.game_id,
  g.join_code,
  a.id AS account_id,
  a.notify_cadence_hours,
  ps.id AS subscription_id,
  ps.endpoint,
  ps.p256dh,
  ps.auth
FROM pending_notifications pn
JOIN games g ON g.id = pn.game_id
JOIN players p ON p.id = pn.player_id
JOIN accounts a ON a.id = p.account_id
LEFT JOIN push_subscriptions ps ON ps.account_id = a.id
WHERE pn.due_at <= now()
  AND NOT pn.muted
  AND pn.first_waiting_at > now() - make_interval(days => sqlc.arg(give_up_days)::int)
ORDER BY pn.player_id;

-- name: RebumpPendingNotification :exec
-- Schedules the next reminder for a wait that is still unanswered, backing
-- off as it ages.
--
-- The row itself is the "same unanswered ask" identity: UpsertPendingNotification
-- leaves an existing row untouched (ON CONFLICT DO NOTHING) and
-- DeleteDepartedPendingNotifications removes it the moment ComputeWaitState
-- stops naming the player, so a surviving row means this player has been
-- blocking this game continuously since first_waiting_at, and every ping sent
-- in that window repeated the same request. The delay can therefore be a
-- function of the wait's own age, with no send counter to maintain.
--
-- age/2 grows the gap by 1.5x per reminder. The two clamps are what make that
-- humane at both ends:
--   * GREATEST(cadence) — early reminders still arrive at the rate the player
--     asked for, so someone on "every hour" is not stretched to three-hourly
--     before lunch.
--   * LEAST(72 hours) — never slower than the slowest cadence anyone can
--     choose, so backoff can't quietly become silence. Going quiet is the
--     give-up horizon's job (see ListDueNotificationsWithSubscriptions), and
--     it should be the only thing that does it.
-- Both parameters are intrinsic to this one expression, which is why they sit
-- here rather than in Go alongside reminderGiveUpDays.
UPDATE pending_notifications
SET due_at = now() + GREATEST(
      make_interval(hours => sqlc.arg(cadence_hours)::int),
      LEAST((now() - first_waiting_at) / 2, interval '72 hours')
    )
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
-- player silenced it, or the give-up horizon did (see reminderGiveUpDays).
-- They are independent — muting a wait that has already been given up on is
-- allowed, and simply redundant.
SELECT
  pn.player_id,
  pn.game_id,
  pn.muted,
  (pn.first_waiting_at <= now() - make_interval(days => sqlc.arg(give_up_days)::int))::boolean
    AS exhausted
FROM pending_notifications pn
JOIN players p ON p.id = pn.player_id
WHERE p.account_id = sqlc.arg(account_id)::BIGINT
ORDER BY pn.game_id;

-- name: ClaimDueMentions :many
-- The ping reminder's one query (owner, 2026-12-05: a ping reminds ONCE, at the
-- target's own cadence, and gets through a muted wait). Finds every post_mentions
-- row that is unannounced, still unread, and due (written at least the account's
-- cadence ago, for an account whose cadence is on), stamps announced_at on all of
-- them, and returns them for the caller to group and send.
--
-- Claim-then-send is deliberate: the row is marked before the push goes out, so
-- a failed send is not retried (sent once or never, like a wait's re-bump after
-- a failed send), and FOR UPDATE SKIP LOCKED means two overlapping ticks cannot
-- both claim a row. The give-up horizon does not apply, and neither does the
-- wait's `muted` flag: this table never reads pending_notifications. An ended
-- game sends nothing, as the wait path never reaches one either.
--
-- A row read before it is due is simply not selected, and is never re-armed:
-- once `post_id <= last_read_post_id` it stays out for good unless "Unread from
-- here" moves the marker back, which re-arms it on purpose.
WITH due AS (
  SELECT pm.post_id, pm.player_id
  FROM post_mentions pm
  JOIN scene_posts sp ON sp.id = pm.post_id
  JOIN players p ON p.id = pm.player_id
  JOIN accounts a ON a.id = p.account_id
  JOIN games g ON g.id = p.game_id
  WHERE pm.announced_at IS NULL
    AND sp.id > p.last_read_post_id
    AND g.phase <> 'ended'
    AND a.notify_cadence_hours IS NOT NULL
    AND pm.created_at + make_interval(hours => a.notify_cadence_hours::int) <= now()
  ORDER BY pm.post_id, pm.player_id
  FOR UPDATE OF pm SKIP LOCKED
),
claimed AS (
  UPDATE post_mentions pm
  SET announced_at = now()
  FROM due
  WHERE pm.post_id = due.post_id AND pm.player_id = due.player_id
    AND pm.announced_at IS NULL -- re-checked if another tick stamped it while we waited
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
