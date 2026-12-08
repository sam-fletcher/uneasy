-- 074_prologue_tile_ids.down.sql
-- Puts the tile names back: each ID becomes the tile's name of the day this
-- migration was written (a frozen snapshot, never kept in sync with the sheet),
-- then the columns and constraints take their old names. A row is skipped if its
-- game already holds that name (only possible for a row the up migration left
-- with its old text), and any row holding other text keeps it. Nothing is deleted.

UPDATE prologue_choices c SET tile_id = m.name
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
  WHERE c.sheet_type = m.sheet AND c.tile_id = m.id
    AND NOT EXISTS (SELECT 1 FROM prologue_choices t
      WHERE t.game_id = c.game_id AND t.sheet_type = c.sheet_type AND t.tile_id = m.name);

UPDATE prologue_extra_peers e SET tile_id = m.name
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
  WHERE e.tile_id = m.id
    AND NOT EXISTS (SELECT 1 FROM prologue_extra_peers t
      WHERE t.game_id = e.game_id AND t.tile_id = m.name);

ALTER TABLE prologue_choices
  RENAME CONSTRAINT prologue_choices_game_id_sheet_type_tile_id_key
  TO prologue_choices_game_id_sheet_type_choice_name_key;
ALTER TABLE prologue_extra_peers
  RENAME CONSTRAINT prologue_extra_peers_game_id_tile_id_key
  TO prologue_extra_peers_game_id_title_name_key;
ALTER TABLE prologue_choices RENAME COLUMN tile_id TO choice_name;
ALTER TABLE prologue_extra_peers RENAME COLUMN tile_id TO title_name;
