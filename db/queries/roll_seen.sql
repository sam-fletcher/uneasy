-- Which player has seen which roll (migration 094, handler/roll_seen.go).
--
-- "A plan's roll that the sheet and the chat's line are about" is a resolved
-- roll with a plan, whose plan is not a Propose Duel. A duel's final roll was
-- already seen in the bouts: GetWaitingRoll leaves it out, and ListRollsSeen
-- counts it as seen. A Shake-Up roll has no plan and is its roller's alone
-- (DECISIONS "The roll's sheet"): it never waits (GetWaitingRoll leaves it out),
-- and for everyone but the roller it counts as seen, so their line says the
-- result and their sheet opens with the dice down.

-- name: MarkRollSeen :exec
INSERT INTO player_roll_seen (player_id, roll_id)
VALUES ($1, $2)
ON CONFLICT (player_id, roll_id) DO NOTHING;

-- name: GetWaitingRoll :one
-- Sent as `waiting` on GET /rolls/active.
-- The game's newest such roll, but only if this player hasn't seen it and its
-- plan is still resolving. The newest is picked first and judged after: an older
-- unseen roll is never offered in its place (DECISIONS "The roll's sheet").
SELECT d.* FROM dice_rolls d
JOIN plans p ON p.id = d.plan_id
WHERE d.id = (
    SELECT n.id FROM dice_rolls n
    JOIN plans np ON np.id = n.plan_id
    WHERE n.game_id = sqlc.arg(game_id)
      AND n.resolved_at IS NOT NULL
      AND np.plan_type <> 'propose_duel'
    ORDER BY n.resolved_at DESC, n.id DESC
    LIMIT 1
  )
  AND p.status = 'resolving'
  AND NOT EXISTS (
    SELECT 1 FROM player_roll_seen s
    WHERE s.roll_id = d.id AND s.player_id = sqlc.arg(player_id)
  );

-- name: ListRollsSeen :many
-- Every resolved roll of the game's plans and of its Shake-Up, and whether this
-- player has seen it. Both kinds are named, so the chat never takes a roll the
-- answer doesn't list for a seen one (it may have resolved since). A duel's
-- final roll and another player's Shake-Up roll count as seen. One statement, so
-- both halves are of one moment.
SELECT d.id,
       (COALESCE(p.plan_type = 'propose_duel', FALSE)
        OR (d.is_shake_up AND d.actor_id <> sqlc.arg(player_id))
        OR EXISTS (
          SELECT 1 FROM player_roll_seen s
          WHERE s.roll_id = d.id AND s.player_id = sqlc.arg(player_id)
        ))::boolean AS seen
FROM dice_rolls d
LEFT JOIN plans p ON p.id = d.plan_id
WHERE d.game_id = sqlc.arg(game_id)
  AND d.resolved_at IS NOT NULL
  AND (p.id IS NOT NULL OR d.is_shake_up)
ORDER BY d.id;
