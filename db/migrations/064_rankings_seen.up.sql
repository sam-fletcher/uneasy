-- 064_rankings_seen.up.sql
-- The podium in the title bar carries a blue "new" dot after each rank update
-- (ruled with the Rankings sheet). Like Laws and Rumors (058) it needs a marker
-- held on the server per player, so the dot agrees across devices.
--
-- The marker is the last rank update the player has seen, named by the row it
-- falls after: NULL = none seen yet, 0 = the Prologue's, then 4, 8, 12. It is a
-- column on the existing per-player marker table, not on players: raw players
-- rows go to every player in the game, and nothing selects this table into a
-- response except the viewer's own row (see 058 for why that matters).
--
-- The game's latest update is never stored. It is derived from phase and
-- current_row (latestRankingUpdate in handler/ranking_latest.go; the CASE below
-- is the same table, written out once for the backfill):
--   lobby, prologue                  none
--   main_event, row 1 to 4           0     (the Prologue's)
--   main_event, row 5 to 8           4
--   main_event, row 9 to 12          8
--   main_event, row 13               12    (the update after row 12 has run)
--   shake_up, ended                  12    (Shake-Up bumps never count)
--
-- Two-way door: this only adds a nullable column. A server that predates it
-- never reads or writes the column, and the down migration drops it, which is
-- safe only paired with that older code (the new code selects the column in
-- GetLawsRumorsSeen, so it would break against a database without it). Old tabs
-- never call the new route and ignore the new field.

ALTER TABLE player_laws_rumors_seen ADD COLUMN rankings_seen_update SMALLINT;

-- Everyone already in a running game has, as far as anyone can tell, seen the
-- ranks as they stand: without this the podium would light for every player in
-- every game in progress on deploy. Lobby and Prologue players stay NULL, which
-- is right: nothing has landed for them yet. A player with no row reads NULL, so
-- a seat that joins later starts with the dot, if an update has landed.
INSERT INTO player_laws_rumors_seen (player_id, rankings_seen_update)
SELECT p.id,
       CASE g.phase
         WHEN 'main_event' THEN
           CASE WHEN g.current_row <= 4 THEN 0
                WHEN g.current_row <= 8 THEN 4
                WHEN g.current_row <= 12 THEN 8
                ELSE 12 END
         ELSE 12
       END
FROM players p
JOIN games g ON g.id = p.game_id
WHERE g.phase IN ('main_event', 'shake_up', 'ended')
ON CONFLICT (player_id) DO UPDATE
  SET rankings_seen_update = EXCLUDED.rankings_seen_update;
