package handler

// handler/plan_make_war_peace.go — Peace negotiation routes for Make War:
// /propose-peace and /vote-peace. Splitting these off of plan_make_war.go
// isolates the unanimous-vote state machine from the payment routes.

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"

	"github.com/jackc/pgx/v5"

	dbgen "uneasy/db/gen"
	gamepkg "uneasy/game"
	"uneasy/model"
)

// mwProposePeaceHandler handles POST /api/plans/:planId/propose-peace.
//
// Only the active participant whose turn it is to pay cost of battle (first
// in reverse power order among outstanding payers) may propose peace, because
// the proposal is itself the caller's cost-of-battle choice for that pair of
// (payer, opponent). The proposer does not record a battle_cost row until the
// vote concludes: if accepted the war ends (clearing all costs); if rejected
// the proposer must still pay using break_asset or leverage_two.
//
// Body: {"terms": "..."}
func mwProposePeaceHandler(deps *PlanDeps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		plan, player, ok := requirePlanAccess(w, r, deps.Q)
		if !ok {
			return
		}
		if !requirePlanType(w, plan, model.PlanMakeWar) {
			return
		}
		var body struct {
			Terms string `json:"terms"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			respondErr(w, http.StatusBadRequest, "invalid JSON")
			return
		}
		terms, ok := textField(w, "terms", body.Terms, maxNarrativeLen)
		if !ok {
			return
		}
		body.Terms = terms
		if body.Terms == "" {
			respondErr(w, http.StatusBadRequest, "terms required")
			return
		}
		ctx := r.Context()
		war, ok := mwLoadWar(ctx, w, deps.Q, plan)
		if !ok {
			return
		}
		if war.Status != warStatusActive {
			respondErr(w, http.StatusConflict, "war is no longer active")
			return
		}
		// No open proposal is the way forward; a failed read is not "none": no unique
		// index would stop a second open one.
		if _, err := deps.Q.GetOpenPeaceProposal(ctx, war.ID); err == nil {
			respondErr(w, http.StatusConflict, "an open peace proposal already exists for this war")
			return
		} else if !errors.Is(err, pgx.ErrNoRows) {
			respondInternalErr(w, r, "could not check for an open peace proposal", err)
			return
		}

		game, err := deps.Q.GetGameByID(ctx, plan.GameID)
		if err != nil {
			respondInternalErr(w, r, "could not load game", err)
			return
		}
		snap, err := mwSnapshotWar(ctx, deps.Q, war)
		if err != nil {
			respondInternalErr(w, r, "could not load war participants", err)
			return
		}
		ranks, err := mwPowerRanks(ctx, deps.Q, plan.GameID)
		if err != nil {
			respondInternalErr(w, r, "could not load rankings", err)
			return
		}
		missing, err := mwOutstandingCostsForWar(ctx, deps.Q, snap, ranks, game.CurrentRow)
		if err != nil {
			respondInternalErr(w, r, "could not compute outstanding costs", err)
			return
		}
		if mwRefuseWhileOlderWarOwes(w, r, deps, war, game.CurrentRow) {
			return
		}
		if len(missing) == 0 || missing[0].PayerID != player.ID {
			respondErr(w, http.StatusConflict,
				"only the active participant whose turn it is to pay cost of battle may propose peace")
			return
		}

		prop, err := deps.Q.CreatePeaceProposal(ctx, dbgen.CreatePeaceProposalParams{
			WarID:      war.ID,
			ProposerID: player.ID,
			Terms:      body.Terms,
		})
		if err != nil {
			respondInternalErr(w, r, "could not create peace proposal", err)
			return
		}

		_ = deps.Q.UpsertPeaceVote(ctx, dbgen.UpsertPeaceVoteParams{
			ProposalID: prop.ID,
			PlayerID:   player.ID,
			Accepted:   true,
		})

		broadcastEvent(ctx, deps.Manager, plan.GameID, model.EventWarPeaceProposed, model.WarPeaceProposedPayload{
			WarID: war.ID, ProposalID: prop.ID,
			ProposerID: player.ID, Terms: body.Terms,
		})
		mwLog(ctx, deps, plan, game, model.SeverityDefault,
			mwPeaceProposedBody(playerMark(player.ID, player.DisplayName), body.Terms))
		// An open proposal swaps who the cost-of-battle gate waits on — from the
		// payers to the voters (mwBattleCostWaitees) — so the bar must be
		// recomputed now, not at the next unrelated transition.
		broadcastRowState(ctx, deps.Q, deps.Manager, plan.GameID)
		respond(w, http.StatusOK, map[string]any{
			"proposal_id": prop.ID,
			"war_id":      war.ID,
		})
	}
}

// mwVotePeaceHandler handles POST /api/plans/:planId/vote-peace.
//
// Body: {"proposal_id": int64, "accepted": bool}
//
// Any active participant may vote. A single "reject" closes the proposal; the
// proposer must then pay their cost with break_asset or leverage_two. Once
// every active participant has voted accept, the war ends with reason=peace.
//
//nolint:funlen // peace-vote tally and surrender bookkeeping
func mwVotePeaceHandler(deps *PlanDeps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		plan, player, ok := requirePlanAccess(w, r, deps.Q)
		if !ok {
			return
		}
		if !requirePlanType(w, plan, model.PlanMakeWar) {
			return
		}
		var body struct {
			ProposalID int64 `json:"proposal_id"`
			Accepted   bool  `json:"accepted"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			respondErr(w, http.StatusBadRequest, "invalid JSON")
			return
		}
		ctx := r.Context()
		war, ok := mwLoadWar(ctx, w, deps.Q, plan)
		if !ok {
			return
		}
		// A war that has ended can't be made peace in: a proposal left open when a
		// surrender emptied a side would otherwise be accepted later, write a treaty
		// for a war already over, and overwrite its end reason. Propose and pay
		// check this too.
		if war.Status != warStatusActive {
			respondErr(w, http.StatusConflict, "war is no longer active")
			return
		}
		game, err := deps.Q.GetGameByID(ctx, plan.GameID)
		if err != nil {
			respondInternalErr(w, r, "could not load game", err)
			return
		}
		prop, err := deps.Q.GetPeaceProposal(ctx, body.ProposalID)
		if err != nil || prop.WarID != war.ID {
			respondLookup(r.Context(), w, err, http.StatusNotFound, "peace proposal not found")
			return
		}
		if prop.Status != gamepkg.PeaceOpen {
			respondErr(w, http.StatusConflict, "proposal is already resolved")
			return
		}

		// A proposal left open in a younger war while an older one pays is not voted on
		// yet: the game waits on one war at a time, and Waiting On names only the older
		// war (mwBattleCostWaitees), so a vote here would be nobody's turn. Its voters are
		// named, and may vote, once the older war is settled.
		if mwRefuseWhileOlderWarOwes(w, r, deps, war, game.CurrentRow) {
			return
		}

		part, err := deps.Q.GetWarParticipant(ctx, dbgen.GetWarParticipantParams{
			WarID: war.ID, PlayerID: player.ID,
		})
		if err != nil {
			respondLookup(r.Context(), w, err, http.StatusForbidden, "you are not a participant in this war")
			return
		}
		if part.SurrenderedAtRow != nil {
			respondErr(w, http.StatusForbidden, "surrendered players cannot vote on peace")
			return
		}

		// Read before the upsert: a player who has already accepted (the proposer
		// does, when they propose) may press Accept again, and that must not post a
		// second "accepted" line.
		alreadyAccepted, err := mwHasAcceptedPeace(ctx, deps.Q, prop.ID, player.ID)
		if err != nil {
			respondInternalErr(w, r, "could not load votes", err)
			return
		}

		err = deps.Q.UpsertPeaceVote(ctx, dbgen.UpsertPeaceVoteParams{
			ProposalID: prop.ID,
			PlayerID:   player.ID,
			Accepted:   body.Accepted,
		})
		if err != nil {
			respondInternalErr(w, r, "could not record vote", err)
			return
		}
		broadcastEvent(ctx, deps.Manager, plan.GameID, model.EventWarPeaceVote, model.WarPeaceVotePayload{
			WarID: war.ID, ProposalID: prop.ID,
			PlayerID: player.ID, Accepted: body.Accepted,
		})

		// Both branches below log a line that names the proposer.
		proposer := playerDisplayName(ctx, deps.Q, prop.ProposerID)

		if !body.Accepted {
			_ = deps.Q.SetPeaceProposalStatus(ctx, dbgen.SetPeaceProposalStatusParams{
				ID:     prop.ID,
				Status: gamepkg.PeaceRejected,
			})
			// Without this a rejection was silent: the proposal just vanished
			// from the war panel and the proposer, who still owes the cost,
			// was never told why. Names both so the log reads as an exchange.
			mwLog(ctx, deps, plan, game, model.SeverityDefault, fmt.Sprintf(
				"%s rejected %s's peace terms — the cost of battle still has to be paid.",
				playerMark(player.ID, player.DisplayName), proposer))
			// The gate goes back to naming the outstanding payers.
			broadcastRowState(ctx, deps.Q, deps.Manager, plan.GameID)
			respond(w, http.StatusOK, map[string]any{
				"proposal_id": prop.ID,
				"status":      gamepkg.PeaceRejected,
			})
			return
		}

		// The other half of the rejection line above: a returning player can only
		// see who has agreed so far, and why peace arrives when it does, if each
		// acceptance is logged too. Logged for the last accepter as well, so the
		// run of lines ends on who closed it, ahead of "the war is over".
		if !alreadyAccepted {
			mwLog(ctx, deps, plan, game, model.SeverityDefault, fmt.Sprintf(
				"%s accepted %s's peace terms.",
				playerMark(player.ID, player.DisplayName), proposer))
		}

		unanimous, awaiting, errMsg, err := mwPeaceTally(ctx, deps.Q, war.ID, prop.ID)
		if err != nil {
			respondInternalErr(w, r, errMsg, err)
			return
		}
		if !unanimous {
			// This voter drops out of the Waiting On set.
			broadcastRowState(ctx, deps.Q, deps.Manager, plan.GameID)
			respond(w, http.StatusOK, map[string]any{
				"proposal_id": prop.ID,
				"status":      gamepkg.PeaceOpen,
				"awaiting":    awaiting,
			})
			return
		}

		if err = mwAgreePeace(ctx, deps, plan, game, war, prop); err != nil {
			// Two final accepts can race: both tally unanimous, one wins the accept
			// and the other finds the proposal no longer open. That is a conflict,
			// not a fault, and the war has been ended once by the winner.
			if errors.Is(err, pgx.ErrNoRows) {
				respondErr(w, http.StatusConflict, "proposal is already resolved")
				return
			}
			respondInternalErr(w, r, "could not accept peace proposal", err)
			return
		}
		// Ending the war may clear an AwaitBattleCost gate on future rows.
		broadcastRowState(ctx, deps.Q, deps.Manager, plan.GameID)
		respond(w, http.StatusOK, map[string]any{
			"proposal_id": prop.ID,
			"status":      gamepkg.PeaceAccepted,
			"war_ended":   true,
		})
	}
}

// mwPeaceTally reads the active participants and the votes and reports whether
// every active participant has accepted, and if not who is still awaited. On a
// read failure it returns the message to answer with.
func mwPeaceTally(
	ctx context.Context,
	q *dbgen.Queries,
	warID, proposalID int64,
) (unanimous bool, awaiting int64, errMsg string, err error) {
	active, err := q.ListActiveWarParticipants(ctx, warID)
	if err != nil {
		return false, 0, "could not load active participants", err
	}
	votes, err := q.ListPeaceVotes(ctx, proposalID)
	if err != nil {
		return false, 0, "could not load votes", err
	}
	accepted := map[int64]bool{}
	for _, v := range votes {
		if v.Accepted {
			accepted[v.PlayerID] = true
		}
	}
	activeIDs := make([]int64, len(active))
	for i, a := range active {
		activeIDs[i] = a.PlayerID
	}
	unanimous, awaiting = gamepkg.PeaceTally(activeIDs, accepted)
	return unanimous, awaiting, "", nil
}

// mwAgreePeace is the last accept of a peace proposal: the proposal becomes a
// treaty, the war ends, and the table is told. The only place a proposal is
// accepted.
//
// AcceptPeaceProposal draws the rev that lights the Laws tab's "new" dot (migration
// 061). It is not best-effort like the calls around it: without the rev there is
// no treaty, and the war must not end with its terms unkept. It returns
// pgx.ErrNoRows when the proposal is no longer open (another accept got there
// first), before it ends the war or says anything.
func mwAgreePeace(
	ctx context.Context, deps *PlanDeps, plan *dbgen.Plan, game dbgen.Game, war dbgen.War, prop dbgen.WarPeaceProposal,
) error {
	if _, err := deps.Q.AcceptPeaceProposal(ctx, prop.ID); err != nil {
		return err
	}
	_ = deps.Q.EndWar(ctx, dbgen.EndWarParams{
		ID:         war.ID,
		EndReason:  new(gamepkg.WarEndPeace),
		EndedAtRow: &game.CurrentRow,
	})
	broadcastEvent(ctx, deps.Manager, plan.GameID, model.EventWarEnded, model.WarEndedPayload{
		WarID: war.ID, Reason: gamepkg.WarEndPeace, RowNumber: game.CurrentRow,
	})
	// Peace terms are public record: every player at the table gets the treaty,
	// and the closing line quotes the terms so the log keeps them too, in curly
	// marks (curlyQuote). Terms stay words:
	// nothing here carries them out.
	broadcastTreaty(ctx, deps, plan.GameID, prop.ID)
	mwLog(ctx, deps, plan, game, model.SeverityImportant, fmt.Sprintf(
		"All active participants agreed to peace terms: %s — the war is over.", curlyQuote(prop.Terms)))
	return nil
}

// mwHasAcceptedPeace reports whether playerID already has an accepting vote on
// the proposal. The proposer does from the moment they propose.
func mwHasAcceptedPeace(ctx context.Context, q *dbgen.Queries, proposalID, playerID int64) (bool, error) {
	votes, err := q.ListPeaceVotes(ctx, proposalID)
	if err != nil {
		return false, err
	}
	for _, v := range votes {
		if v.PlayerID == playerID && v.Accepted {
			return true, nil
		}
	}
	return false, nil
}

// broadcastTreaty sends the table the treaty a just-accepted proposal became, so
// the Laws tab shows it (and its "new" dot lights) without a reload. Best effort:
// a missed frame is repaired by the next state load, which carries every treaty.
func broadcastTreaty(ctx context.Context, deps *PlanDeps, gameID, proposalID int64) {
	treaties, err := deps.Q.ListTreaties(ctx, gameID)
	if err != nil {
		return
	}
	for _, t := range treaties {
		if t.ID == proposalID {
			broadcastEvent(ctx, deps.Manager, gameID, model.EventTreatyAgreed, model.TreatyAgreedPayload{Treaty: t})
			return
		}
	}
}

// mwPeaceProposedBody is the action-log line for a peace proposal. The terms are
// the proposer's own words, so they are quoted in curly marks and fenced: the
// chat shows them as typed.
func mwPeaceProposedBody(proposer, terms string) string {
	return fmt.Sprintf("%s proposed peace terms: %s", proposer, curlyQuote(terms))
}
