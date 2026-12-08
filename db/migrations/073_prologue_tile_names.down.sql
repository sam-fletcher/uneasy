-- 073_prologue_tile_names.down.sql
-- Puts the five tiles back to the names they had before 073. Safe only with code that
-- predates 073, whose sheet still has these names.
--
-- Not the exact reverse of the up migration: it cannot tell a row the up
-- migration renamed from a row that already sat under the long name (see the up
-- file: pre-August orphans), so it renames both back. A game that had a
-- long-name and a short-name row keeps both (the guard skips the collision), and
-- the long-name row goes back to being the orphan it was. Likewise a pre-August
-- "Somewhere Inland" orphan that the up migration renamed to Underground comes
-- back as "Deep Inland", the only name this file can give an Underground row.
UPDATE prologue_choices c SET choice_name = 'Visiting Royal'
  WHERE c.sheet_type = 'titles' AND c.choice_name = 'The Visiting Royal'
    AND NOT EXISTS (SELECT 1 FROM prologue_choices t2
      WHERE t2.game_id = c.game_id AND t2.sheet_type = c.sheet_type
        AND t2.choice_name = 'Visiting Royal');
UPDATE prologue_choices c SET choice_name = 'Favored Heir'
  WHERE c.sheet_type = 'titles' AND c.choice_name = 'The Favored Heir'
    AND NOT EXISTS (SELECT 1 FROM prologue_choices t2
      WHERE t2.game_id = c.game_id AND t2.sheet_type = c.sheet_type
        AND t2.choice_name = 'Favored Heir');
UPDATE prologue_choices c SET choice_name = 'Deep Inland'
  WHERE c.sheet_type = 'hailing_from' AND c.choice_name = 'Underground'
    AND NOT EXISTS (SELECT 1 FROM prologue_choices t2
      WHERE t2.game_id = c.game_id AND t2.sheet_type = c.sheet_type
        AND t2.choice_name = 'Deep Inland');
UPDATE prologue_choices c SET choice_name = 'Somewhere Lush'
  WHERE c.sheet_type = 'hailing_from' AND c.choice_name = 'In the Woods'
    AND NOT EXISTS (SELECT 1 FROM prologue_choices t2
      WHERE t2.game_id = c.game_id AND t2.sheet_type = c.sheet_type
        AND t2.choice_name = 'Somewhere Lush');
UPDATE prologue_choices c SET choice_name = 'The Frozen Land'
  WHERE c.sheet_type = 'hailing_from' AND c.choice_name = 'The Frozen Lands'
    AND NOT EXISTS (SELECT 1 FROM prologue_choices t2
      WHERE t2.game_id = c.game_id AND t2.sheet_type = c.sheet_type
        AND t2.choice_name = 'The Frozen Land');

UPDATE prologue_extra_peers e SET title_name = 'Visiting Royal'
  WHERE e.title_name = 'The Visiting Royal'
    AND NOT EXISTS (SELECT 1 FROM prologue_extra_peers t2
      WHERE t2.game_id = e.game_id AND t2.title_name = 'Visiting Royal');
UPDATE prologue_extra_peers e SET title_name = 'Favored Heir'
  WHERE e.title_name = 'The Favored Heir'
    AND NOT EXISTS (SELECT 1 FROM prologue_extra_peers t2
      WHERE t2.game_id = e.game_id AND t2.title_name = 'Favored Heir');
