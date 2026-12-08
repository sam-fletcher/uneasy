-- 074_prologue_tile_ids.up.sql
-- A Prologue claim used to be matched to its tile by display name, so every
-- rename needed a data migration (073 was the latest; a rename in August made
-- without one left claimed tiles reading as open). Every tile now has a fixed,
-- never-shown ID (game/prologue_sheets.go), and a claim stores it. A tile's
-- name and cards can then change with no migration.
--
-- The change is made in place: prologue_choices.choice_name and
-- prologue_extra_peers.title_name become tile_id, and their values become IDs.
-- The unique constraints from 019 and 025 carry over with the rename (and are
-- renamed to match), so one claim per tile per game is still enforced.
--
-- The name -> ID lists below are a frozen snapshot of the tile names on the day
-- this migration was written. They are never kept in sync with the sheet: a
-- later rename changes the Go sheet only, and an ID is never renamed.
--
-- A row whose text matches no tile keeps its old text: it is unmatched and
-- invisible, exactly as it was before. Nothing is deleted and nothing is NULL.
-- The server of the day before still names the old columns, so during a deploy
-- its Prologue requests fail loudly until the new server takes over; nothing is
-- written wrong.

-- squawk-ignore renaming-column -- deliberate: the previous server's Prologue requests fail loudly until the swap and write nothing (see header)
ALTER TABLE prologue_choices RENAME COLUMN choice_name TO tile_id;
-- squawk-ignore renaming-column -- deliberate, as above
ALTER TABLE prologue_extra_peers RENAME COLUMN title_name TO tile_id;
-- squawk-ignore renaming-object -- deliberate, as above
ALTER TABLE prologue_choices RENAME CONSTRAINT prologue_choices_game_id_sheet_type_choice_name_key TO prologue_choices_game_id_sheet_type_tile_id_key;
-- squawk-ignore renaming-object -- deliberate, as above
ALTER TABLE prologue_extra_peers RENAME CONSTRAINT prologue_extra_peers_game_id_title_name_key TO prologue_extra_peers_game_id_tile_id_key;

-- Pass 1: every current name. Within one game and sheet the names are unique
-- (019, 025) and each maps to its own ID, so this cannot collide.
UPDATE prologue_choices c SET tile_id = m.id
  FROM (VALUES
      ('titles', 'The Monarch', 'monarch'),
      ('titles', 'The Consort', 'consort'),
      ('titles', 'The True Heir', 'true_heir'),
      ('titles', 'The Favored Heir', 'favored_heir'),
      ('titles', 'The Claimant', 'claimant'),
      ('titles', 'The Paramour', 'paramour'),
      ('titles', 'The Absolver', 'absolver'),
      ('titles', 'The Heretic', 'heretic'),
      ('titles', 'The Visiting Royal', 'visiting_royal'),
      ('titles', 'The General', 'general'),
      ('titles', 'The Lawyer', 'lawyer'),
      ('titles', 'The Spymaster', 'spymaster'),
      ('hailing_from', 'In the Capital', 'capital'),
      ('hailing_from', 'By the Seaside', 'seaside'),
      ('hailing_from', 'Near the Enemy', 'near_enemy'),
      ('hailing_from', 'In the Woods', 'woods'),
      ('hailing_from', 'In the Mountains', 'mountains'),
      ('hailing_from', 'A Place Far Away', 'far_away'),
      ('hailing_from', 'In the Desert', 'desert'),
      ('hailing_from', 'Underground', 'underground'),
      ('hailing_from', 'The Plains', 'plains'),
      ('hailing_from', 'The River Delta', 'river_delta'),
      ('hailing_from', 'The Frozen Lands', 'frozen_lands'),
      ('hailing_from', 'Upon the Cliffs', 'cliffs'),
      ('laws_rumors', 'Selfish Law', 'selfish_law'),
      ('laws_rumors', 'Popular Law', 'popular_law'),
      ('laws_rumors', 'Righteous Law', 'righteous_law'),
      ('laws_rumors', 'Religious Law', 'religious_law'),
      ('laws_rumors', 'Useless Law', 'useless_law'),
      ('laws_rumors', 'Ancient Law', 'ancient_law'),
      ('laws_rumors', 'True Rumor', 'true_rumor'),
      ('laws_rumors', 'Flattering Rumor', 'flattering_rumor'),
      ('laws_rumors', 'Insulting Rumor', 'insulting_rumor'),
      ('laws_rumors', 'False Rumor', 'false_rumor'),
      ('laws_rumors', 'Old Rumor', 'old_rumor'),
      ('laws_rumors', 'Fresh Rumor', 'fresh_rumor')
  ) AS m(sheet, name, id)
  WHERE c.sheet_type = m.sheet AND c.tile_id = m.name;

UPDATE prologue_extra_peers e SET tile_id = m.id
  FROM (VALUES
      ('titles', 'The Monarch', 'monarch'),
      ('titles', 'The Consort', 'consort'),
      ('titles', 'The True Heir', 'true_heir'),
      ('titles', 'The Favored Heir', 'favored_heir'),
      ('titles', 'The Claimant', 'claimant'),
      ('titles', 'The Paramour', 'paramour'),
      ('titles', 'The Absolver', 'absolver'),
      ('titles', 'The Heretic', 'heretic'),
      ('titles', 'The Visiting Royal', 'visiting_royal'),
      ('titles', 'The General', 'general'),
      ('titles', 'The Lawyer', 'lawyer'),
      ('titles', 'The Spymaster', 'spymaster')
  ) AS m(sheet, name, id)
  WHERE e.tile_id = m.name;

-- Pass 2: names the tiles carried before 073, left as orphans where 073's
-- guards skipped a collision. Such a row takes the ID only if its game has no
-- row with that ID yet (pass 1 made those that do); otherwise it keeps its old
-- text. Two old names can point at the same tile (Deep Inland and Somewhere
-- Inland, both now Underground), so DISTINCT ON lets only the earliest one per
-- game take it.
UPDATE prologue_choices c SET tile_id = o.id
  FROM (
    SELECT DISTINCT ON (r.game_id, r.sheet_type, m.id) r.id AS row_id, m.id
    FROM prologue_choices r
    JOIN (VALUES
      ('titles', 'Visiting Royal', 'visiting_royal'),
      ('titles', 'Favored Heir', 'favored_heir'),
      ('hailing_from', 'Deep Inland', 'underground'),
      ('hailing_from', 'Somewhere Inland', 'underground'),
      ('hailing_from', 'Somewhere Lush', 'woods'),
      ('hailing_from', 'The Frozen Land', 'frozen_lands')
    ) AS m(sheet, name, id) ON r.sheet_type = m.sheet AND r.tile_id = m.name
    WHERE NOT EXISTS (SELECT 1 FROM prologue_choices t
      WHERE t.game_id = r.game_id AND t.sheet_type = r.sheet_type AND t.tile_id = m.id)
    ORDER BY r.game_id, r.sheet_type, m.id, r.created_at, r.id
  ) AS o
  WHERE c.id = o.row_id;

UPDATE prologue_extra_peers e SET tile_id = o.id
  FROM (
    SELECT DISTINCT ON (r.game_id, m.id) r.id AS row_id, m.id
    FROM prologue_extra_peers r
    JOIN (VALUES
      ('titles', 'Visiting Royal', 'visiting_royal'),
      ('titles', 'Favored Heir', 'favored_heir')
    ) AS m(sheet, name, id) ON r.tile_id = m.name
    WHERE NOT EXISTS (SELECT 1 FROM prologue_extra_peers t
      WHERE t.game_id = r.game_id AND t.tile_id = m.id)
    ORDER BY r.game_id, m.id, r.created_at, r.id
  ) AS o
  WHERE e.id = o.row_id;
