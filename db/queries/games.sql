-- sqlc query file for games.

-- name: CreateGame :one
INSERT INTO games (join_code) VALUES ($1) RETURNING *;

-- name: SetFacilitator :exec
UPDATE games SET facilitator_id = $1 WHERE id = $2;

-- name: GetGameByID :one
SELECT * FROM games WHERE id = $1;

-- name: LockGameForTurnEnd :one
-- Reads the game under its row lock, held until the transaction ends. A step-5
-- call (prepare-plan, refresh-assets) takes it first, then re-checks the holder
-- and the row state, so two of them from one holder run one after the other: the
-- second sees what the first committed. Plain GetGameByID takes no lock.
--
-- FOR NO KEY UPDATE, not FOR UPDATE. Every insert into a table with a foreign key
-- to games (posts, war costs, secrets, marginalia, assets, ...) takes a KEY SHARE
-- lock on that games row. FOR UPDATE conflicts with KEY SHARE, so it would block
-- every such insert on the game while a step-5 call held it, and could deadlock
-- against a transaction that locks an owner's assets and then inserts such a row.
-- FOR NO KEY UPDATE conflicts with the mode UPDATE games takes (the move, the
-- row advance), so step-5 calls still serialise, and it lets KEY SHARE through.
--
-- A Shake-Up commit takes it too, before its first effect, so that no write holding
-- the row SHARE (LockGameForChange) overlaps the commit that ends the game. So does
-- the settling of a Shake-Up roll, before its first write (finalizeShakeUpRoll).
SELECT * FROM games WHERE id = $1 FOR NO KEY UPDATE;

-- name: LockGameForChange :one
-- The game's phase, read under a shared lock on its row held until the transaction
-- ends: the first lock of a write that a finished game refuses (handler/ended.go).
-- FOR SHARE is the weakest mode that waits for, and holds off, the FOR NO KEY UPDATE
-- of the commit that ends the game; KEY SHARE would let it through. Holders of SHARE
-- don't block each other, or the inserts that reference the game. They do wait behind,
-- and delay, a transaction that locks or updates the row (step 5, a Prologue claim, a
-- Shake-Up commit, a row advance) for as long as that one transaction lasts.
SELECT phase FROM games WHERE id = $1 FOR SHARE;

-- name: ListGamesWithActivity :many
-- The games, each with when it was last played and whether that makes it
-- ARCHIVED. This query is the one definition of an archived table: anything
-- else that has to leave archived tables alone calls it with its own game ids
-- rather than writing the rule again.
--
-- Archived (owner, 2026-12-12): not ended, and nobody has moved or posted in
-- chat for model.ArchiveAfterDays. Every state change posts to the action log
-- and chat shares that feed, so the table's latest scene_posts row is the last
-- of either. A lobby nobody has posted in falls back on the day it was made.
-- The LATERAL subquery reads that one row per game off scene_posts_game_id
-- (game_id, id), however long the feed is.
--
-- Also the profile page's batched form of GetGameByID: it needs the full game
-- row per table (ComputeWaitState dispatches on phase and reads current_row /
-- focus_player_id / shake_up_step), and ListPlayersByAccount's join carries only
-- join_code and phase.
--
-- Callers must handle a short result: an id that matches no row is absent.
SELECT sqlc.embed(g),
       a.last_active_at,
       (g.phase <> 'ended'
        AND a.last_active_at < now() - make_interval(days => sqlc.arg(archive_after_days)::INTEGER)
       )::BOOLEAN AS archived
FROM games g
CROSS JOIN LATERAL (
  SELECT COALESCE(
    (SELECT sp.created_at FROM scene_posts sp WHERE sp.game_id = g.id ORDER BY sp.id DESC LIMIT 1),
    g.created_at
  )::TIMESTAMPTZ AS last_active_at
) a
WHERE g.id = ANY(sqlc.arg(game_ids)::BIGINT[])
ORDER BY g.id;

-- name: GetGameByJoinCode :one
SELECT * FROM games WHERE join_code = $1;

-- name: SetGamePhase :exec
UPDATE games SET phase = $2 WHERE id = $1;

-- name: SetFocusPlayer :exec
UPDATE games SET focus_player_id = $2 WHERE id = $1;

-- name: MoveFocusPlayer :execrows
-- Passes the focus marker from the holder the caller read (from_player_id) to
-- to_player_id, and only while that holder still has it. Zero rows means someone
-- else moved it first, so the caller must not log a pass or advance the row. Two
-- concurrent passes both read the same holder; an unconditional write let both
-- through.
UPDATE games SET focus_player_id = sqlc.arg(to_player_id)
WHERE id = sqlc.arg(id) AND focus_player_id = sqlc.arg(from_player_id);

-- name: SetCurrentRow :exec
UPDATE games SET current_row = $2 WHERE id = $1;

-- name: AdvanceRow :one
UPDATE games SET current_row = current_row + 1 WHERE id = $1 RETURNING current_row;

-- name: AdvanceRowFrom :one
-- Advances only if the row is still the one the caller's checks were made
-- against. No row returned means someone else advanced it first.
UPDATE games SET current_row = current_row + 1
WHERE id = $1 AND current_row = $2 RETURNING current_row;

-- name: CountPlayersInGame :one
SELECT count(*) FROM players WHERE game_id = $1;

-- name: SetEndingMode :exec
UPDATE games SET ending_mode = $2 WHERE id = $1;

-- name: SetEndingVoteOpen :exec
-- Opens or closes the endgame-vote window. Set true by the row-advance gate
-- when the row 7 -> 8 advance is otherwise clear and no ending mode is settled;
-- set false again by the tally the moment every seated player has voted. It is
-- the single authority on whether a vote is accepted — there is no separate
-- early-voting period, which keeps the vote a discrete beat rather than an
-- ambient state hanging over row 7.
UPDATE games SET ending_vote_open = $2 WHERE id = $1;

-- name: SettleEndingVote :one
-- Closes the endgame vote and records the mode it settled on, in one statement,
-- but only while the vote is still open. No row returned means another resolution
-- closed it first: the caller must then do nothing further, so the table's
-- settled-mode line, its event and the deferred row advance happen once however
-- many final votes arrive together. The mode and the close are one write so a
-- failure cannot leave a closed vote with no mode.
UPDATE games SET ending_mode = $2, ending_vote_open = false
WHERE id = $1 AND ending_vote_open RETURNING id;

-- name: EstablishThrone :exec
-- Trips the throne_established gate the first time a monarch title is claimed
-- (ADR-007). Idempotent and one-way: it never flips back to false, so a later
-- destroy of the monarch's asset can't erase that the throne ever existed.
UPDATE games SET throne_established = TRUE WHERE id = $1;

-- name: ListGamesNeedingNotificationReconcile :many
-- Every game the Session 3 notification ticker reconciles each tick: all
-- non-ended games (ComputeWaitState may name waitees), PLUS any ended game
-- that still has pending_notifications rows left over from before it ended —
-- reconcileWaitees correctly clears those (ComputeWaitState returns
-- WaitKindNobody for 'ended'), but only if the tick still visits the game.
-- Without the union, an ended game's stale rows are never revisited and
-- their owners get pinged forever.
SELECT id FROM games WHERE phase != 'ended'
UNION
SELECT DISTINCT game_id FROM pending_notifications
ORDER BY id;
