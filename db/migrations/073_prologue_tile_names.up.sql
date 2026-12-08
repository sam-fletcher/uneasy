-- 073_prologue_tile_names.up.sql
-- Five Prologue tiles change name: three take the printed book's wording back
-- (The Visiting Royal, The Favored Heir, The Frozen Lands) and two are renamed on
-- the owner's word, 2026-12-08, as deliberate departures from the book
-- (Deep Inland → Underground, Somewhere Lush → In the Woods). Tile names are
-- stored data: a claim is matched to its tile by name (the sheet is Go code, the
-- claim is a row), so the rows are renamed in step with game/prologue_sheets.go
-- or a claimed tile would read as open again. Nothing here touches an asset
-- name or marginalia: those are the player's own words.
--
-- These long names have been tile names before. Commit 71d244d6 (4 August)
-- shortened them in Go without a migration, so a game that was mid-prologue
-- across it can hold a row under the long name that no tile matched since, next
-- to a later row under the short name. Renaming the short row onto the long one
-- would break UNIQUE (game_id, sheet_type, choice_name) (019) or
-- UNIQUE (game_id, title_name) (025), and migrations run at server start, so the
-- deploy would not boot. Each UPDATE therefore skips a row whose game already
-- has a row under the target name. Where both exist, the old long-name row
-- matches its tile again from now on (a claim that has been invisible since
-- August is visible again) and the short-name row stays an orphan, as before.
UPDATE prologue_choices c SET choice_name = 'The Visiting Royal'
  WHERE c.sheet_type = 'titles' AND c.choice_name = 'Visiting Royal'
    AND NOT EXISTS (SELECT 1 FROM prologue_choices t2
      WHERE t2.game_id = c.game_id AND t2.sheet_type = c.sheet_type
        AND t2.choice_name = 'The Visiting Royal');
UPDATE prologue_choices c SET choice_name = 'The Favored Heir'
  WHERE c.sheet_type = 'titles' AND c.choice_name = 'Favored Heir'
    AND NOT EXISTS (SELECT 1 FROM prologue_choices t2
      WHERE t2.game_id = c.game_id AND t2.sheet_type = c.sheet_type
        AND t2.choice_name = 'The Favored Heir');
UPDATE prologue_choices c SET choice_name = 'Underground'
  WHERE c.sheet_type = 'hailing_from' AND c.choice_name = 'Deep Inland'
    AND NOT EXISTS (SELECT 1 FROM prologue_choices t2
      WHERE t2.game_id = c.game_id AND t2.sheet_type = c.sheet_type
        AND t2.choice_name = 'Underground');
-- A pre-August orphan under the old long name "Somewhere Inland" takes the new
-- name too, but only after the live "Deep Inland" row above has had its turn: a
-- game with both keeps the live claim as the one that shows.
UPDATE prologue_choices c SET choice_name = 'Underground'
  WHERE c.sheet_type = 'hailing_from' AND c.choice_name = 'Somewhere Inland'
    AND NOT EXISTS (SELECT 1 FROM prologue_choices t2
      WHERE t2.game_id = c.game_id AND t2.sheet_type = c.sheet_type
        AND t2.choice_name = 'Underground');
UPDATE prologue_choices c SET choice_name = 'In the Woods'
  WHERE c.sheet_type = 'hailing_from' AND c.choice_name = 'Somewhere Lush'
    AND NOT EXISTS (SELECT 1 FROM prologue_choices t2
      WHERE t2.game_id = c.game_id AND t2.sheet_type = c.sheet_type
        AND t2.choice_name = 'In the Woods');
UPDATE prologue_choices c SET choice_name = 'The Frozen Lands'
  WHERE c.sheet_type = 'hailing_from' AND c.choice_name = 'The Frozen Land'
    AND NOT EXISTS (SELECT 1 FROM prologue_choices t2
      WHERE t2.game_id = c.game_id AND t2.sheet_type = c.sheet_type
        AND t2.choice_name = 'The Frozen Lands');

-- The extra-peer claims (tables of three or fewer) name Titles tiles only, so the
-- two Hailing From renames leave them alone.
UPDATE prologue_extra_peers e SET title_name = 'The Visiting Royal'
  WHERE e.title_name = 'Visiting Royal'
    AND NOT EXISTS (SELECT 1 FROM prologue_extra_peers t2
      WHERE t2.game_id = e.game_id AND t2.title_name = 'The Visiting Royal');
UPDATE prologue_extra_peers e SET title_name = 'The Favored Heir'
  WHERE e.title_name = 'Favored Heir'
    AND NOT EXISTS (SELECT 1 FROM prologue_extra_peers t2
      WHERE t2.game_id = e.game_id AND t2.title_name = 'The Favored Heir');
