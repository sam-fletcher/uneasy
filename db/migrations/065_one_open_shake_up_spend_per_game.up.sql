-- Migration 065: at most one open Shake-Up spend per game.
--
-- "Open" is committed_at IS NULL AND abandoned_at IS NULL (migration 049). The whole
-- spending step is built around one open spend at a time: the table shows it, the
-- waitees and the snapshot read it, and GetOpenShakeUpSpend returns the newest by
-- created_at. ShakeUpAnnounce checked for an open spend and then inserted one with
-- nothing between the two, so a double-tap could create two (the second also burning
-- its base token) and strand the older. This index makes a second open spend
-- impossible at the source; the announce runs in one transaction, so the loser's
-- insert fails and rolls its token back, and the handler maps that to a 409
-- (ShakeUpAnnounce), the way migration 035 does for rolls.
--
-- It replaces shake_up_spends_open_idx: same column, same predicate, so every lookup
-- that used the plain index uses this one, and keeping both would only double the
-- write cost.
--
-- A game that already holds two open spends would make the CREATE fail and the
-- server's startup with it. So first close the extras the way the app already treats
-- them: the app only ever sees the newest open spend (created_at, then id), the older
-- ones are stranded, so each is abandoned (terminal, no effect applied, final_cost the
-- base cost it was announced at). abandoned_at is back-dated to the spend's own
-- created_at, not now(): GetLastResolvedShakeUpSpend orders by the resolution time, and
-- a closed-at-migration-time spend would sit at the head of that order. Both duplicates
-- were announced by the one player whose turn it was, so the turn order cannot shift
-- either way. The base token its spender burned stays burned: no refunds in the
-- Shake-Up. A fresh game never reaches this; the SELECT in the work note finds such games
-- before deploy.
UPDATE shake_up_spends s
SET abandoned_at = s.created_at,
    final_cost   = s.base_cost
WHERE s.committed_at IS NULL
  AND s.abandoned_at IS NULL
  AND EXISTS (
    SELECT 1 FROM shake_up_spends n
    WHERE n.game_id = s.game_id
      AND n.committed_at IS NULL
      AND n.abandoned_at IS NULL
      AND (n.created_at, n.id) > (s.created_at, s.id)
  );

DROP INDEX shake_up_spends_open_idx;
CREATE UNIQUE INDEX uq_one_open_shake_up_spend_per_game ON shake_up_spends (game_id)
  WHERE committed_at IS NULL AND abandoned_at IS NULL;
