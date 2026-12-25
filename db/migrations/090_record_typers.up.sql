-- A law, a rumor or a truth can be edited only by whoever typed it, until the
-- next row begins (owner, 2026-12-25: RULINGS, Turns, scenes and the record).
-- Until now the signatory, the source and the origin plan's preparer could edit
-- until the game ended, and nothing stored who had typed an entry.
--
-- A law has two typers, each for their own part: the decree's text is the
-- preparer's (nobody's after a mar, when the council may have amended it) and
-- the addendum is whoever placed it. A Prologue law's one typer has both. A
-- truth has carried author_id since migration 083, which the backfill below
-- corrects. NULL means nobody.
--
-- None of these columns is ever serialized (sqlc.yaml): a rumor with a hidden
-- source would name its writer.
--
-- One-way door: the down migration drops the columns, and who typed what cannot
-- be worked out again for rows written since. The truth authors cleared below
-- stay cleared.
ALTER TABLE laws
  -- squawk-ignore adding-foreign-key-constraint -- the new column is all NULL and the table small
  ADD COLUMN text_author_id     BIGINT REFERENCES players(id) ON DELETE SET NULL,
  -- squawk-ignore adding-foreign-key-constraint -- the new column is all NULL and the table small
  ADD COLUMN addendum_author_id BIGINT REFERENCES players(id) ON DELETE SET NULL;
ALTER TABLE rumors
  -- squawk-ignore adding-foreign-key-constraint -- the new column is all NULL and the table small
  ADD COLUMN author_id BIGINT REFERENCES players(id) ON DELETE SET NULL;

-- The rule, in one place, as revisable_secrets (migration 082) is for secrets:
-- the edit routes and the `record_editable` ids a player is sent both read it.
-- One row for each part of an entry that is still open, with the player who may
-- edit it (NULL: nobody). Open means the entry's row, which is its origin plan's
-- (1 with no plan: the Prologue), is the window the game is in now
-- (game_chat_windows, migration 086). The Shake-Up (14) and an ended game (15)
-- are past every row, so nothing is open in either.
CREATE VIEW record_edit_rights AS
SELECT e.part, e.entry_id, e.game_id, e.player_id
FROM (
  SELECT 'law_text'::TEXT AS part, id AS entry_id, game_id, origin_plan_id, text_author_id AS player_id FROM laws
  UNION ALL
  SELECT 'law_addendum', id, game_id, origin_plan_id, addendum_author_id FROM laws
  UNION ALL
  SELECT 'rumor', id, game_id, origin_plan_id, author_id FROM rumors
  UNION ALL
  SELECT 'truth', id, game_id, origin_plan_id, author_id FROM truths
) e
JOIN game_chat_windows w ON w.game_id = e.game_id
LEFT JOIN plans p ON p.id = e.origin_plan_id
WHERE w.chat_window = CASE WHEN e.origin_plan_id IS NULL THEN 1 ELSE p.row_number END;

-- Backfill. Only an entry on its game's current row can ever be edited again, so
-- only those are given a typer, and only where the stored data proves one.
-- Everything else stays NULL: nobody.

-- resolution_data is TEXT: a plan whose saved state is not JSON reads as NULL
-- rather than stopping the server.
CREATE OR REPLACE FUNCTION pg_temp.saved_state(saved TEXT, key TEXT) RETURNS JSONB
LANGUAGE plpgsql AS $$
BEGIN
  RETURN saved::jsonb -> key;
EXCEPTION WHEN others THEN
  RETURN NULL;
END $$;

-- The plans a made Make Demands was aimed at, where a stand-in may have typed in
-- the preparer's place and nothing says whether they did.
CREATE OR REPLACE VIEW pg_temp.demanded_plans AS
SELECT targeted_plan_id AS plan_id FROM plans
WHERE plan_type = 'make_demands' AND status = 'resolved' AND result = 'make'
  AND targeted_plan_id IS NOT NULL;

-- Prologue laws (no plan): the player who chose the tile typed it.
UPDATE laws l
SET text_author_id = l.signatory_id, addendum_author_id = l.signatory_id
WHERE l.origin_plan_id IS NULL
  AND l.id IN (SELECT entry_id FROM record_edit_rights WHERE part = 'law_text');

-- Decrees. The outcome is read from the saved state: the law row is written
-- before the plan's own result. A third-party signatory always typed their own
-- addendum; when the preparer was the signatory, a stand-in may have typed it.
UPDATE laws l
SET text_author_id = CASE
      WHEN pg_temp.saved_state(p.resolution_data, 'propose_decree') ->> 'outcome' = 'make' THEN p.preparer_id
    END,
    addendum_author_id = CASE
      WHEN l.signatory_id IS DISTINCT FROM p.preparer_id THEN l.signatory_id
      WHEN p.id NOT IN (SELECT plan_id FROM pg_temp.demanded_plans) THEN l.signatory_id
    END
FROM plans p
WHERE p.id = l.origin_plan_id AND p.plan_type = 'propose_decree'
  AND l.id IN (SELECT entry_id FROM record_edit_rights WHERE part = 'law_text');

-- A rumor's public source wrote it, except at a festivity whose host was under a
-- demand: there a stand-in types the host's rumor, and the source is the host.
UPDATE rumors r
SET author_id = r.source_player_id
WHERE r.source_player_id IS NOT NULL
  AND r.id IN (SELECT entry_id FROM record_edit_rights WHERE part = 'rumor')
  AND NOT EXISTS (
    SELECT 1 FROM plans p JOIN pg_temp.demanded_plans d ON d.plan_id = p.id
    WHERE p.id = r.origin_plan_id AND p.plan_type = 'host_festivity'
  );

-- Spread Rumors with the source hidden. The counter-rumor's author if one is
-- saved; nobody if the saved state or the roll shows a mar without one; the
-- preparer otherwise. The plan's result is not enough to tell a mar: it stays
-- NULL until the plan closes, and the rumor is written before that.
UPDATE rumors r
SET author_id = CASE
      WHEN s.sr ? 'counter_rumor_author_id' THEN (
        SELECT pl.id FROM players pl
        WHERE pl.game_id = r.game_id AND pl.id::text = s.sr ->> 'counter_rumor_author_id')
      WHEN COALESCE(s.sr ->> 'counter_rumor_text', '') <> ''
        OR s.result = 'mar'
        OR EXISTS (SELECT 1 FROM dice_rolls d WHERE d.plan_id = s.id AND d.outcome = 'mar') THEN NULL
      ELSE s.preparer_id
    END
FROM (
  SELECT id, preparer_id, result, pg_temp.saved_state(resolution_data, 'spread_rumors') AS sr
  FROM plans WHERE plan_type = 'spread_rumors'
) s
WHERE s.id = r.origin_plan_id AND s.sr IS NOT NULL AND r.source_player_id IS NULL
  AND r.id IN (SELECT entry_id FROM record_edit_rights WHERE part = 'rumor');

-- Truths. Migration 083 credited every declared truth to the preparer, "even
-- where a stand-in did" type it, so under a demand that author proves nothing.
UPDATE truths t
SET author_id = NULL
FROM plans p
WHERE p.id = t.origin_plan_id AND p.plan_type = 'seek_answers' AND t.question IS NULL
  AND p.id IN (SELECT plan_id FROM pg_temp.demanded_plans)
  AND t.id IN (SELECT entry_id FROM record_edit_rights WHERE part = 'truth');

-- Words another player has since rewritten, as the old rule allowed, are no
-- longer their typer's. Each such edit posted a line naming its editor.
UPDATE laws l SET text_author_id = NULL
WHERE EXISTS (
  SELECT 1 FROM scene_posts e
  WHERE e.game_id = l.game_id AND e.system_code = 'law.edited'
    AND e.system_data ->> 'law_id' = l.id::text
    AND e.system_data ->> 'editor_id' <> l.text_author_id::text
);
UPDATE laws l SET addendum_author_id = NULL
WHERE EXISTS (
  SELECT 1 FROM scene_posts e
  WHERE e.game_id = l.game_id AND e.system_code = 'law.edited'
    AND e.system_data ->> 'law_id' = l.id::text
    AND e.system_data ->> 'editor_id' <> l.addendum_author_id::text
);
UPDATE rumors r SET author_id = NULL
WHERE EXISTS (
  SELECT 1 FROM scene_posts e
  WHERE e.game_id = r.game_id AND e.system_code = 'rumor.edited'
    AND e.system_data ->> 'rumor_id' = r.id::text
    AND e.system_data ->> 'editor_id' <> r.author_id::text
);

-- squawk-ignore ban-drop-view -- a temporary view this migration made; no client reads it
DROP VIEW pg_temp.demanded_plans;
-- squawk-ignore ban-drop-function -- a temporary function this migration made, likewise
DROP FUNCTION pg_temp.saved_state(TEXT, TEXT);
