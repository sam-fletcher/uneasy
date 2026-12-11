-- 077_prologue_points_peer_track.up.sql
-- Points replace the ANY bidding (owner, 2026-12-10; RULINGS "Points replace the ANY
-- bidding"). Two facts the claim now has to keep, because nothing could rebuild them later.
--
--   1. The track a peer serves on (player_cards.peer_track). The player who gains a peer
--      picks it on the claim sheet, and it is sealed from everyone else until the end of
--      the round it was picked in; player_cards.moved_round already says which round that
--      was. NULL for a card that is not a heart (only a heart is a peer), and for a heart
--      gained before this migration, which the ranking skips until it decides how such a
--      game scores. A take overwrites the track: whoever takes the peer picks again.
--
--   2. What a slot with no asset scored (prologue_slot_anys.points): 11 on every track when
--      its card moved this round, 3 when the claimer already held it. Written at claim time,
--      when the route knows which it was: a take later changes who holds the card, so the
--      two cases can't be told apart afterwards. NULL for a row from before this migration.
--
-- Additive only (two nullable columns), so the server still running during the deploy keeps
-- working: it writes neither, and every row it makes reads as a heart with no track and a
-- no-asset slot with no recorded score.

ALTER TABLE player_cards
  ADD COLUMN peer_track TEXT
    CHECK (peer_track IS NULL OR (peer_track IN ('power', 'knowledge', 'esteem') AND card_suit = 'H'));

ALTER TABLE prologue_slot_anys
  ADD COLUMN points SMALLINT CHECK (points IN (3, 11));
