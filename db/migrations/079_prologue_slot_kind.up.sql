-- 079_prologue_slot_kind.up.sql
-- A slot with no asset is stored by its kind, not by its score. Until now the row held the score
-- itself (prologue_slot_anys.points, 16 or 8, a CHECK pinning it), so retuning the points meant a
-- migration to convert the rows. The row now says what happened: "moved" (its card was made or taken
-- this round) or "held" (the claimer already held it). What each kind scores is the values file's to
-- say (game/prologue_points_values.json), read when the totals are computed, so a retune re-scores
-- every game in the Prologue with no migration (owner, 2026-12-11).
--
-- Existing rows convert once, by what they were worth under the values in force when they were
-- written: 16 is moved and 8 is held (11 and 3 were converted to those by migration 078). A row with
-- no recorded score (NULL: from before the score was kept) stays with no kind and scores nothing, as
-- it did. The kind is checked to be one of the two, and the old column and its CHECK go.
--
-- The server that wrote `points` would be refused by this: the owner accepted that the old and new
-- servers overlapping during the deploy is unlikely enough not to design for (2026-12-11).
ALTER TABLE prologue_slot_anys
  ADD COLUMN kind TEXT CHECK (kind IN ('moved', 'held'));

UPDATE prologue_slot_anys
SET kind = CASE points WHEN 16 THEN 'moved' WHEN 8 THEN 'held' END;

-- squawk-ignore ban-drop-column -- deliberate: every value is in kind now, and the server that read points is replaced by this deploy
ALTER TABLE prologue_slot_anys DROP COLUMN points;
