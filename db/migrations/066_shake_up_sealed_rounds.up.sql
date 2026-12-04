-- Migration 066: reacting to a Shake-Up spend is sealed rounds (owner, 2026-12-03, design
-- board r21; ADR-008's amendment).
--
-- Before: every other token-holder adjusted the cost one token at a time
-- (shake_up_cost_adjustments) or passed (shake_up_spend_passes), and any adjustment cleared
-- every pass. Now each round every token-holder picks once, unseen (shake_up_picks); the last
-- pick in resolves the round, spends only the tokens that took effect, and either closes the
-- window or opens the next round (shake_up_rounds records each resolved one).
--
-- shake_up_spends.extra is the cost above the base as it stands: it is the extra the current
-- round opened at while the window is open, and the extra the spender pays once it has closed.
-- It replaces SUM(shake_up_cost_adjustments.adjustment).
--
-- A spend that is open across this migration goes into round 1 with no picks. The adjustments
-- already made stay burned and stay in the cost (extra is their sum), and the passes are
-- dropped, so every player holding tokens is asked again from where the cost now stands. Every
-- other spend's extra is also filled from its adjustments, so final_cost = base_cost + extra
-- still holds for them.
ALTER TABLE shake_up_spends
  ADD COLUMN round SMALLINT NOT NULL DEFAULT 1 CHECK (round >= 1),
  ADD COLUMN extra SMALLINT NOT NULL DEFAULT 0 CHECK (extra >= 0);

UPDATE shake_up_spends s
SET extra = GREATEST(0, COALESCE((
  SELECT SUM(a.adjustment) FROM shake_up_cost_adjustments a WHERE a.spend_id = s.id
), 0));

-- One row per (spend, round, player): the pick is a signed stepper value, +n raise by n,
-- -n lower by n, 0 let it stand. Counteracts are the part of a move that runs past an end
-- of the line, so they are worked out from the move and the round's start (game.SplitShakeUpMove).
-- spent stays NULL while the round is open and the pick is sealed; resolving the round
-- fills it with the tokens burned (0 when nothing the pick offered took effect).
--
-- The UNIQUE constraint backs the handler's own check: the pick route answers a second pick
-- in a round with a 409, and a pick is never overwritten. Withdrawing a pick deletes the row.
-- Cascades straight through, as 045 and 041 do.
CREATE TABLE shake_up_picks (
  id         BIGSERIAL PRIMARY KEY,
  spend_id   BIGINT      NOT NULL REFERENCES shake_up_spends(id) ON DELETE CASCADE,
  round      SMALLINT    NOT NULL CHECK (round >= 1),
  player_id  BIGINT      NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  move       SMALLINT    NOT NULL,
  spent      SMALLINT    CHECK (spent IS NULL OR spent >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_shake_up_pick_per_round UNIQUE (spend_id, round, player_id)
);

-- One row per resolved round: where the extra stood when it opened and where it ended.
-- The picks of the round are public from the moment it resolves.
CREATE TABLE shake_up_rounds (
  spend_id    BIGINT      NOT NULL REFERENCES shake_up_spends(id) ON DELETE CASCADE,
  round       SMALLINT    NOT NULL CHECK (round >= 1),
  start_extra SMALLINT    NOT NULL CHECK (start_extra >= 0),
  end_extra   SMALLINT    NOT NULL CHECK (end_extra >= 0),
  resolved_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (spend_id, round)
);

DROP TABLE shake_up_spend_passes;
DROP TABLE shake_up_cost_adjustments;
