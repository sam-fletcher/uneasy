-- Every roll made before the roll's sheet shipped counts as seen by everyone in
-- its game (DECISIONS "The roll's sheet"). Without this, the first visit after
-- the deploy would open a sheet for an old roll, and the chat would keep the
-- result of every old roll back.
--
-- A roll still open here is left unmarked: it will be rolled with the sheet
-- there to show it. So are the Shake-Up's rolls, which have no sheet yet: the
-- change that gives them one marks the ones made by then.
INSERT INTO player_roll_seen (player_id, roll_id)
SELECT p.id, d.id
FROM players p
JOIN dice_rolls d ON d.game_id = p.game_id
WHERE d.resolved_at IS NOT NULL
  AND NOT d.is_shake_up
ON CONFLICT DO NOTHING;
