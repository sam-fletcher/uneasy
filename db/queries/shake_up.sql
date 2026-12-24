-- sqlc query file for the Shake-Up (Phase 4c).

-- ── games (category/step state) ──────────────────────────────────────────────

-- name: SetShakeUpStep :exec
UPDATE games SET shake_up_category = $2, shake_up_step = $3 WHERE id = $1;

-- ── players.shake_up_tokens ──────────────────────────────────────────────────

-- name: ZeroShakeUpTokens :exec
UPDATE players SET shake_up_tokens = 0 WHERE game_id = $1;

-- name: AddShakeUpTokens :one
UPDATE players SET shake_up_tokens = shake_up_tokens + $2 WHERE id = $1
RETURNING shake_up_tokens;

-- name: SubShakeUpTokens :one
-- Never takes a pool below zero: with fewer than $2 tokens held no row matches and the call
-- fails with no rows, so "tokens are never negative" is the query's guarantee, not just what its
-- callers happen to check first.
UPDATE players SET shake_up_tokens = shake_up_tokens - $2 WHERE id = $1 AND shake_up_tokens >= $2
RETURNING shake_up_tokens;

-- name: GetShakeUpTokens :one
SELECT shake_up_tokens FROM players WHERE id = $1;

-- name: ListShakeUpTokensByGame :many
SELECT id, shake_up_tokens FROM players WHERE game_id = $1 ORDER BY id;

-- name: ListShakeUpActTokensByGame :many
-- What each player rolled for this act: the token gain of their resolved step-1 roll in the given
-- category (the pool only ever shrinks afterwards). The reaction screen draws a row of pips from
-- it, so a player who has run out still shows their spent pips. A player with no resolved roll
-- (a dev seed that grants tokens directly) has no row here.
SELECT actor_id, COALESCE(SUM(result), 0)::int AS act_tokens
FROM dice_rolls
WHERE game_id = $1 AND is_shake_up = TRUE AND shake_up_category = $2 AND resolved_at IS NOT NULL
GROUP BY actor_id;

-- ── shake_up_spends ──────────────────────────────────────────────────────────

-- name: CreateShakeUpSpend :one
INSERT INTO shake_up_spends (
  game_id, player_id, category, option_key, target_asset_id, target_marginalia_id, target_player_id,
  target_title_id, title_flavor, base_cost
) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
RETURNING *;

-- name: GetShakeUpSpend :one
SELECT * FROM shake_up_spends WHERE id = $1;

-- name: LockShakeUpSpend :one
-- Reads the spend under its row lock, held until the transaction ends. Pick, withdraw and
-- commit each take this first and decide from the row it returns, so a late pick and a
-- Pay (or the last two picks) run one after the other and the second sees what
-- the first committed: whether the reaction gate has closed is read here, never from a copy
-- taken before.
--
-- FOR NO KEY UPDATE, not FOR UPDATE: the pick and round inserts reference the spend and
-- take a KEY SHARE lock on this row, and FOR UPDATE would block them and can deadlock. FOR
-- NO KEY UPDATE conflicts with itself and with UPDATE shake_up_spends (commit, abandon), not
-- with KEY SHARE. The games row is no substitute for this lock: a pick and a withdraw
-- don't take it, and a commit takes it after this one, for another reason (LockGameForTurnEnd).
SELECT * FROM shake_up_spends WHERE id = $1 FOR NO KEY UPDATE;

-- name: GetOpenShakeUpSpend :one
SELECT * FROM shake_up_spends
WHERE game_id = $1 AND committed_at IS NULL AND abandoned_at IS NULL
ORDER BY created_at DESC
LIMIT 1;

-- name: CommitShakeUpSpend :exec
UPDATE shake_up_spends
SET final_cost = $2, committed_at = now(), applied = TRUE
WHERE id = $1;

-- name: AbandonShakeUpSpend :exec
-- The spend closes terminally with no effect applied: final_cost still
-- records the cost the auction settled at (for the ledger/log), but applied
-- stays FALSE — abandon means the mechanical effect never happens.
UPDATE shake_up_spends
SET final_cost = $2, abandoned_at = now()
WHERE id = $1;

-- name: GetLastResolvedShakeUpSpend :one
-- "Resolved" = committed OR abandoned — both consume the announcer's turn
-- (ADR-008), so turn-order derivation must see either as "the last actor".
SELECT * FROM shake_up_spends
WHERE game_id = $1 AND category = $2
  AND (committed_at IS NOT NULL OR abandoned_at IS NOT NULL)
ORDER BY COALESCE(committed_at, abandoned_at) DESC, id DESC
LIMIT 1;

-- name: OpenShakeUpRound :exec
-- A resolved round opened another: the cost the next round starts from is where this one ended.
UPDATE shake_up_spends SET round = round + 1, extra = $2 WHERE id = $1;

-- name: SetShakeUpSpendExtra :exec
-- The last round resolved and the window closed: the extra the spender pays is where it ended.
UPDATE shake_up_spends SET extra = $2 WHERE id = $1;

-- ── shake_up_picks ───────────────────────────────────────────────────────────
-- A pick is sealed until its round resolves: only the picker's own request may read the
-- contents of the open round (ListPicksForRound is for the resolution and the picker's own
-- view; the snapshot masks everyone else's).

-- name: CreateShakeUpPick :one
INSERT INTO shake_up_picks (spend_id, round, player_id, move)
VALUES ($1, $2, $3, $4)
RETURNING *;

-- name: ListPicksForRound :many
SELECT * FROM shake_up_picks WHERE spend_id = $1 AND round = $2 ORDER BY created_at, id;

-- name: ListPicksForSpend :many
SELECT * FROM shake_up_picks WHERE spend_id = $1 ORDER BY round, created_at, id;

-- name: DeleteShakeUpPick :execrows
DELETE FROM shake_up_picks WHERE spend_id = $1 AND round = $2 AND player_id = $3;

-- name: SetShakeUpPickSpent :exec
UPDATE shake_up_picks SET spent = $2 WHERE id = $1;

-- ── shake_up_rounds ──────────────────────────────────────────────────────────

-- name: CreateShakeUpRound :one
INSERT INTO shake_up_rounds (spend_id, round, start_extra, end_extra)
VALUES ($1, $2, $3, $4)
RETURNING *;

-- name: ListRoundsForSpend :many
SELECT * FROM shake_up_rounds WHERE spend_id = $1 ORDER BY round;
