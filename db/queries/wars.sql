-- sqlc queries for Make War (Phase 3d).

-- ── Wars ──────────────────────────────────────────────────────────────

-- name: CreateWar :one
INSERT INTO wars (game_id, origin_plan_id, started_at_row)
VALUES ($1, $2, $3)
RETURNING *;

-- name: GetWarByOriginPlan :one
SELECT * FROM wars WHERE origin_plan_id = $1;

-- name: ListActiveWarsByGame :many
SELECT * FROM wars WHERE game_id = $1 AND status = 'active'
ORDER BY id;

-- name: ListActiveOrClaimedWarsByGame :many
-- What GET /wars lists: every active war, plus an ended war that still owes
-- its winners a surrender seizure (the claims keep the row blocked, see
-- ListOpenSurrenderClaimsByGame, so clients need the war to render the claim
-- form).
--
-- One statement on purpose. This used to be two queries (active, then ended
-- with open claims) appended together; a war that ended between them was in
-- both, the client held it twice, and a keyed {#each} over its plans threw.
-- Postgres gives one statement one snapshot, so a war is in this list once.
SELECT * FROM wars w
WHERE w.game_id = $1
  AND (
    w.status = 'active'
    OR (
      w.status = 'ended'
      AND EXISTS (
        SELECT 1 FROM war_surrender_claims c
        WHERE c.war_id = w.id AND c.fulfilled_at IS NULL
      )
    )
  )
ORDER BY w.id;

-- name: EndWar :exec
UPDATE wars
SET status = 'ended', ended_at_row = $2, end_reason = $3
WHERE id = $1;

-- ── War participants ──────────────────────────────────────────────────

-- name: AddWarParticipant :exec
INSERT INTO war_participants (war_id, player_id, side, joined_at_row)
VALUES ($1, $2, $3, $4)
ON CONFLICT DO NOTHING;

-- name: JoinWarParticipant :execrows
-- A join under way. Rows affected, unlike AddWarParticipant's silent ON CONFLICT:
-- a second join by the same player inserts nothing, and the caller aborts rather
-- than charging them twice.
INSERT INTO war_participants (war_id, player_id, side, joined_at_row)
VALUES ($1, $2, $3, $4)
ON CONFLICT DO NOTHING;

-- name: LockWarsByGame :many
-- Every war of the game, locked in id order. A move that can leave a player with no
-- asset (a cost of battle, a spoils take, a peace) may write any war they are in, so it
-- takes them all first: two such moves in two wars queue instead of each holding the
-- war the other wants next. The mode is LockWarForPayment's.
SELECT id FROM wars WHERE game_id = $1 ORDER BY id FOR NO KEY UPDATE;

-- name: LockWarForJoin :one
-- Serialises a join with every other writer of the war's cost ledger. Inserting a
-- war_battle_costs or war_participants row takes a KEY SHARE lock on its war, which
-- conflicts with this FOR UPDATE, so a payment that is mid-flight finishes before the
-- join reads the ledger, and a payment that starts after waits for the join. Returns the
-- war as it stands under the lock: it may have ended while the join waited.
SELECT * FROM wars WHERE id = $1 FOR UPDATE;

-- name: LockWarForPayment :one
-- Returns the war as it stands under the lock. Serialises a move in a war under way (paying
-- the cost of battle, proposing peace, voting on it, withdrawing it, taking a surrendered
-- asset) with the other writers of the same war's ledger, so what a move checks (who is next, whether the
-- war is still on) and what it writes are one step, and two taps of a button move once.
-- FOR NO KEY UPDATE, not FOR UPDATE: it conflicts with itself and with LockWarForJoin's
-- FOR UPDATE, but not with the KEY SHARE an insert referencing the war takes, so the
-- move's own ledger row and a post in the game go through. The games row is not the lock
-- for this. The move does take it first, FOR SHARE, to read the phase (holdGameOpen,
-- handler/ended.go): that lets posts and secret inserts through, which FOR UPDATE on the
-- games row would block.
SELECT * FROM wars WHERE id = $1 FOR NO KEY UPDATE;

-- name: GetWarParticipant :one
SELECT * FROM war_participants
WHERE war_id = $1 AND player_id = $2;

-- name: ListWarParticipants :many
SELECT * FROM war_participants
WHERE war_id = $1
ORDER BY side, player_id;

-- name: ListActiveWarParticipants :many
-- Active participants: joined and not surrendered.
SELECT * FROM war_participants
WHERE war_id = $1
  AND surrendered_at_row IS NULL
ORDER BY side, player_id;

-- name: SetWarParticipantSurrendered :exec
UPDATE war_participants
SET surrendered_at_row = $3
WHERE war_id = $1 AND player_id = $2;

-- ── Battle costs ──────────────────────────────────────────────────────

-- name: CreateBattleCost :one
INSERT INTO war_battle_costs (
  war_id, row_number, payer_id, opponent_id, choice,
  asset_id_1, asset_id_2, surrendered, is_entry
) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
RETURNING *;

-- name: ListBattleCostsForRow :many
SELECT * FROM war_battle_costs
WHERE war_id = $1 AND row_number = $2
ORDER BY created_at;

-- name: ListBattleCostsByPayerForRow :many
SELECT * FROM war_battle_costs
WHERE war_id = $1 AND row_number = $2 AND payer_id = $3
ORDER BY created_at;

-- ── Peace proposals ───────────────────────────────────────────────────

-- name: CreatePeaceProposal :one
INSERT INTO war_peace_proposals (war_id, proposer_id, terms, row_number, prices)
VALUES ($1, $2, $3, $4, $5)
RETURNING *;

-- name: GetOpenPeaceProposal :one
SELECT * FROM war_peace_proposals
WHERE war_id = $1 AND status = 'open'
ORDER BY id DESC LIMIT 1;

-- name: GetPeaceProposal :one
SELECT * FROM war_peace_proposals WHERE id = $1;

-- name: ClosePeaceProposal :exec
-- Closing without agreement: a refusal or the proposer's withdrawal, both stored as
-- 'rejected' (handler.mwCloseUnagreed). Accepting goes through AcceptPeaceProposal,
-- which also draws the treaty's rev; the table's CHECK refuses an 'accepted' row without one.
-- row_number is set here too for an offer made before it was recorded: the proposer is
-- barred from offering again on the row the offer was closed on.
UPDATE war_peace_proposals
SET status = 'rejected', resolved_at = now(),
    row_number = COALESCE(row_number, sqlc.arg(row_number)::SMALLINT)
WHERE id = sqlc.arg(id);

-- name: SetPeaceStep :exec
UPDATE war_peace_proposals SET step = $2 WHERE id = $1;

-- name: SetPeaceFinalOffer :exec
UPDATE war_peace_proposals
SET step = 'final', final_terms = sqlc.arg(final_terms)::TEXT, final_prices = sqlc.arg(final_prices)
WHERE id = sqlc.arg(id);

-- name: ListRefusedPeaceProposersByGame :many
-- Who can't offer peace in which war again on the row being played: their offer there
-- was refused or withdrawn on it. Per war (the coordinator's reading of the ruling, not
-- the owner's words): a refusal in one war doesn't close talks with the players of another.
SELECT DISTINCT p.war_id, p.proposer_id
FROM war_peace_proposals p
JOIN wars w ON w.id = p.war_id
JOIN games g ON g.id = w.game_id
WHERE w.game_id = $1 AND p.status = 'rejected' AND p.row_number = g.current_row
ORDER BY p.war_id, p.proposer_id;

-- name: AcceptPeaceProposal :one
-- The proposal becomes a treaty (migration 061). It draws a rev from the laws
-- and rumors sequence, so the Laws tab's "new" dot lights for everyone whose
-- marker is behind it, exactly as for a new law. Only an open proposal can be
-- accepted: a second call gets no row.
UPDATE war_peace_proposals
SET status = 'accepted', resolved_at = now(), rev = nextval('laws_rumors_rev_seq')
WHERE id = $1 AND status = 'open'
RETURNING *;

-- name: ListTreaties :many
-- A game's agreed peace terms, oldest agreement first, with the players who
-- agreed. Public to the whole table, like the laws they sit under: the terms
-- were posted to the log when proposed. agreed_by is the players whose accepts
-- closed the vote, the proposer's included (proposing is an acceptance): the
-- accepting votes of the war's ACTIVE participants, the same set the vote's
-- tally counts (ListActiveWarParticipants). A player who accepted and then
-- surrendered before the vote closed was no longer a party to the peace.
-- ended_at_row is the row the war ended on, which the Laws tab prints after the
-- names; the origin plan's row is when the war began.
SELECT p.id, p.war_id, w.origin_plan_id, w.ended_at_row,
       -- The words agreed to: the final offer's, if one was sent.
       COALESCE(p.final_terms, p.terms)::TEXT AS terms, COALESCE(p.rev, 0)::BIGINT AS rev, p.resolved_at,
       COALESCE(array_agg(v.player_id ORDER BY v.player_id)
                FILTER (WHERE v.accepted AND wp.player_id IS NOT NULL), '{}')::BIGINT[] AS agreed_by
FROM war_peace_proposals p
JOIN wars w ON w.id = p.war_id
LEFT JOIN war_peace_votes v ON v.proposal_id = p.id
LEFT JOIN war_participants wp
  ON wp.war_id = p.war_id AND wp.player_id = v.player_id
 AND wp.surrendered_at_row IS NULL
WHERE w.game_id = $1 AND p.status = 'accepted'
GROUP BY p.id, w.origin_plan_id, w.ended_at_row
ORDER BY p.rev ASC;

-- name: UpsertPeaceVote :exec
INSERT INTO war_peace_votes (proposal_id, player_id, accepted)
VALUES ($1, $2, $3)
ON CONFLICT (proposal_id, player_id) DO UPDATE
SET accepted = EXCLUDED.accepted, created_at = now();

-- name: ListPeaceVotes :many
SELECT * FROM war_peace_votes
WHERE proposal_id = $1
ORDER BY player_id;

-- name: DeletePeaceVotes :exec
-- At the final offer, ahead of writing who has already said yes to it.
DELETE FROM war_peace_votes WHERE proposal_id = $1;

-- name: CreatePeaceAnswer :exec
-- A player's one answer to the first offer. Never changed once written.
INSERT INTO war_peace_answers (proposal_id, player_id, kind, prices)
VALUES ($1, $2, $3, $4)
ON CONFLICT (proposal_id, player_id) DO NOTHING;

-- name: ListPeaceAnswers :many
SELECT * FROM war_peace_answers
WHERE proposal_id = $1
ORDER BY player_id;

-- ── Surrender claims ──────────────────────────────────────────────────

-- name: CreateSurrenderClaim :exec
-- Idempotent: if this (surrendered_id, claimant_id) pair already has an open
-- claim, do nothing (e.g. a player tried to surrender twice).
INSERT INTO war_surrender_claims (war_id, surrendered_id, claimant_id)
VALUES ($1, $2, $3)
ON CONFLICT DO NOTHING;

-- name: GetSurrenderClaim :one
SELECT * FROM war_surrender_claims
WHERE war_id = $1 AND surrendered_id = $2 AND claimant_id = $3;

-- name: FulfillSurrenderClaim :exec
UPDATE war_surrender_claims
SET asset_id = $2, fulfilled_at = now()
WHERE id = $1;

-- name: CloseSurrenderClaimsAgainst :many
-- The player has nothing left to take, in any war: close every untaken claim against
-- them for good. Closed with no asset_id, because nothing was taken. Returns who held
-- each, for the log line.
UPDATE war_surrender_claims
SET fulfilled_at = now()
WHERE surrendered_id = $1 AND fulfilled_at IS NULL
RETURNING claimant_id;

-- name: ListOpenSurrenderClaimsByWar :many
SELECT * FROM war_surrender_claims
WHERE war_id = $1 AND fulfilled_at IS NULL
ORDER BY id;

-- name: ListOpenSurrenderClaimsByGame :many
SELECT c.* FROM war_surrender_claims c
JOIN wars w ON w.id = c.war_id
WHERE w.game_id = $1 AND c.fulfilled_at IS NULL
ORDER BY c.id;

-- The war views load a whole game's war tables at once (db/gen/warbatch.go). Each of these reads for
-- every war of the game what a query above reads for one, in the same order within a war (costs
-- made at the same instant now in id order): ListWarParticipants, the costs of ListBattleCostsForRow
-- on every row, GetOpenPeaceProposal and ListPeaceVotes.

-- name: ListWarParticipantsByGame :many
SELECT p.* FROM war_participants p
JOIN wars w ON w.id = p.war_id
WHERE w.game_id = $1
ORDER BY p.war_id, p.side, p.player_id;

-- name: ListBattleCostsByGame :many
SELECT c.* FROM war_battle_costs c
JOIN wars w ON w.id = c.war_id
WHERE w.game_id = $1
ORDER BY c.war_id, c.created_at, c.id;

-- name: ListOpenPeaceProposalsByGame :many
SELECT p.* FROM war_peace_proposals p
JOIN wars w ON w.id = p.war_id
WHERE w.game_id = $1 AND p.status = 'open'
ORDER BY p.id DESC;

-- name: ListPeaceAnswersByGame :many
-- The answers to the game's open offers.
SELECT a.* FROM war_peace_answers a
JOIN war_peace_proposals p ON p.id = a.proposal_id
JOIN wars w ON w.id = p.war_id
WHERE w.game_id = $1 AND p.status = 'open'
ORDER BY a.proposal_id, a.player_id;

-- name: ListPeaceVotesByGame :many
SELECT v.* FROM war_peace_votes v
JOIN war_peace_proposals p ON p.id = v.proposal_id
JOIN wars w ON w.id = p.war_id
WHERE w.game_id = $1
ORDER BY v.proposal_id, v.player_id;
