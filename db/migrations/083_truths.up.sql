-- Seek Answers' truths join the Public Record's Rumors tab (owner's ruling,
-- 2026-12-13): what the preparer learned before the roll, each declared truth
-- and each truthful answer. Until now the first lived only as the preparer's
-- post, the others in the plan's resolution_data and as log lines.
--
-- A truth needs what a law or a rumor has: a `rev` from laws_rumors_rev_seq, so
-- the Rumors tab's "new" dot (migration 058) can light for it. resolution_data
-- is TEXT and nothing could make a rev in there mandatory, so truths get a table
-- of their own, where it is NOT NULL. resolution_data keeps its copy of the
-- declared truths and answers, which the plan's panel reads; a truth is never
-- edited, so the two cannot drift.
--
-- question is NULL except for a truthful answer, where it is the question asked
-- and text is the answer.
--
-- author_id is whoever typed the truth: the preparer for what was learned, the
-- preparer or a Make Demands winner declaring in their stead for a declared
-- truth, the answering player for an answer (owner, 2026-12-13). Nothing
-- shows it, and sqlc.yaml keeps it out of every response: a truth has no byline
-- (owner, 2026-12-13). It is stored so that a byline or editing, if ever added,
-- has it for old truths too, as rumors.source_player_id does for rumors.
-- Player rows are only removed with their game, which takes its truths with it.
-- SET NULL, where rumors cascade, so that if a row ever did go on its own a
-- truth the table knows would stay, without an author.
--
-- One-way door: the down migration drops the table. No truth is lost (each is
-- also in its plan's resolution_data or the preparer's post), but the dots'
-- record of them goes.

CREATE TABLE truths (
  id             BIGSERIAL   PRIMARY KEY,
  game_id        BIGINT      NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  origin_plan_id BIGINT      NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
  question       TEXT,
  text           TEXT        NOT NULL CHECK (text <> ''),
  author_id      BIGINT      REFERENCES players(id) ON DELETE SET NULL,
  rev            BIGINT      NOT NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- The list reads a game's truths in rev order.
CREATE INDEX truths_game_rev_idx ON truths (game_id, rev);

-- Truths from before this migration join too, numbered in plan order (no time
-- was stored for most), and within a plan: what was learned, then the declared
-- truths, then the answers. What was learned is the preparer's own post against
-- the plan: the cast route is the only thing that ever wrote one, and a chat
-- message never carries a plan. Each rev is drawn with nextval, one at a time:
-- during a rolling deploy the old server is still drawing from the sequence, so
-- reading it once and moving it afterwards could issue a rev twice or set it
-- backwards. A plan whose saved state is not JSON keeps only its post, rather
-- than stopping the server. Those posts predate the pre-roll's two fields, so
-- the research and the thing learned stay together, whole. The saved state does
-- not say who typed a declared truth, so these get the preparer even where a
-- stand-in did. An answer whose saved target is no player of the game gets no
-- author.
DO $$
DECLARE
  p        RECORD;
  saved    JSONB;
  entry    RECORD;
BEGIN
  FOR p IN
    SELECT id, game_id, preparer_id, resolution_data FROM plans
    WHERE plan_type = 'seek_answers'
    ORDER BY game_id, row_number, row_order, id
  LOOP
    BEGIN
      saved := p.resolution_data::jsonb -> 'seek_answers';
    EXCEPTION WHEN others THEN
      saved := NULL;
    END;

    FOR entry IN
      SELECT NULL::text AS question, sp.body AS words, p.preparer_id AS author, 0 AS kind, sp.id AS n
      FROM scene_posts sp
      WHERE sp.plan_id = p.id AND sp.author_id = p.preparer_id AND sp.system_code IS NULL
      UNION ALL
      SELECT NULL::text, d.value #>> '{}', p.preparer_id, 1, d.n
      FROM jsonb_array_elements(
             CASE WHEN jsonb_typeof(saved -> 'declared_truths') = 'array'
                  THEN saved -> 'declared_truths' ELSE '[]'::jsonb END
           ) WITH ORDINALITY AS d(value, n)
      UNION ALL
      SELECT a.value ->> 'question', a.value ->> 'answer',
             -- Compared as text, so a malformed id matches nobody instead of failing.
             (SELECT pl.id FROM players pl
               WHERE pl.game_id = p.game_id AND pl.id::text = a.value ->> 'target_id'),
             2, a.n
      FROM jsonb_array_elements(
             CASE WHEN jsonb_typeof(saved -> 'answered_questions') = 'array'
                  THEN saved -> 'answered_questions' ELSE '[]'::jsonb END
           ) WITH ORDINALITY AS a(value, n)
      ORDER BY kind, n
    LOOP
      CONTINUE WHEN entry.words IS NULL OR entry.words = '';
      INSERT INTO truths (game_id, origin_plan_id, question, text, author_id, rev)
      VALUES (p.game_id, p.id, entry.question, entry.words, entry.author,
              nextval('laws_rumors_rev_seq'));
    END LOOP;
  END LOOP;
END $$;

-- As migration 061 did for treaties: nobody gets a dot on deploy for a truth
-- declared weeks ago. A player who was caught up on rumors is moved past the
-- game's truths too. Someone with an unseen rumor keeps their marker, so that
-- rumor still shows; the old truths then show as new to them, which is true.
UPDATE player_laws_rumors_seen s
SET rumors_seen_rev = t.top
FROM players p
JOIN (SELECT game_id, max(rev) AS top FROM truths GROUP BY game_id) t ON t.game_id = p.game_id
WHERE s.player_id = p.id
  AND s.rumors_seen_rev >= COALESCE(
        (SELECT max(r.rev) FROM rumors r WHERE r.game_id = p.game_id AND r.is_active), 0)
  AND s.rumors_seen_rev < t.top;
