package handler

// handler/plan_make_war_peace.go — Peace negotiation routes for Make War:
// /propose-peace, /vote-peace and /withdraw-peace. Splitting these off of
// plan_make_war.go isolates the unanimous-vote state machine from the payment routes.

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"

	dbgen "uneasy/db/gen"
	gamepkg "uneasy/game"
	"uneasy/model"
)

// mwProposePeaceHandler handles POST /api/plans/:planId/propose-peace.
//
// Only the active participant whose turn it is to pay cost of battle (first
// in reverse power order among outstanding payers) may propose peace, because
// the proposal is itself the caller's cost-of-battle choice for that pair of
// (payer, opponent). The proposer records no battle_cost row: if the terms are
// accepted the war ends (clearing all costs); if they are rejected, or the
// proposer withdraws them, the cost still has to be paid, and until then nobody
// already in the war pays (mwRefuseWhileTermsOpen).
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
		// One transaction under the war's lock, so two proposals, or a proposal and the
		// payment it stands in for, run one after the other.
		var proposalID int64
		if err := deps.InTx(ctx, func(tx *PlanDeps) error {
			var err error
			proposalID, err = mwProposePeaceInTx(ctx, tx, plan, player, war.ID, body.Terms)
			return err
		}); err != nil {
			respondHTTPErr(w, r, err)
			return
		}
		// An open proposal swaps who the cost-of-battle gate waits on — from the
		// payers to the voters (mwBattleCostWaitees) — so the bar must be
		// recomputed now, not at the next unrelated transition.
		broadcastRowState(ctx, deps.Q, deps.Manager, plan.GameID)
		respond(w, http.StatusOK, map[string]any{
			"proposal_id": proposalID,
			"war_id":      war.ID,
		})
	}
}

// mwProposePeaceInTx makes player's proposal under the war's lock: the checks, the
// proposal, the proposer's own accept and the line. tx is the transaction's deps.
func mwProposePeaceInTx(
	ctx context.Context, tx *PlanDeps, plan *dbgen.Plan, player *dbgen.Player, warID int64, terms string,
) (int64, error) {
	q := tx.Q
	if err := holdGameOpen(ctx, q, plan.GameID, warMovesClosed); err != nil {
		return 0, err
	}
	war, err := q.LockWarForPayment(ctx, warID)
	if err != nil {
		return 0, fmt.Errorf("lock war: %w", err)
	}
	if war.Status != warStatusActive {
		return 0, httpErr(http.StatusConflict, mwWarOverMsg)
	}
	// No open proposal is the way forward; a failed read is not "none": no unique
	// index would stop a second open one.
	if _, err := q.GetOpenPeaceProposal(ctx, war.ID); err == nil {
		return 0, httpErr(http.StatusConflict, "an open peace proposal already exists for this war")
	} else if !isNoRows(err) {
		return 0, failedErr(ctx, "could not check for an open peace proposal", err)
	}

	game, err := q.GetGameByID(ctx, plan.GameID)
	if err != nil {
		return 0, failedErr(ctx, "could not load game", err)
	}
	snap, err := mwSnapshotWar(ctx, q, war)
	if err != nil {
		return 0, failedErr(ctx, "could not load war participants", err)
	}
	ranks, err := mwPowerRanks(ctx, q, plan.GameID)
	if err != nil {
		return 0, failedErr(ctx, "could not load rankings", err)
	}
	missing, err := mwOutstandingCostsForWar(ctx, q, snap, ranks, game.CurrentRow)
	if err != nil {
		return 0, failedErr(ctx, "could not compute outstanding costs", err)
	}
	if err := mwRefuseWhileOlderWarOwes(ctx, q, war, game.CurrentRow); err != nil {
		return 0, err
	}
	if len(missing) == 0 || missing[0].PayerID != player.ID {
		return 0, httpErr(http.StatusConflict,
			"only the active participant whose turn it is to pay cost of battle may propose peace")
	}

	prop, err := q.CreatePeaceProposal(ctx, dbgen.CreatePeaceProposalParams{
		WarID:      war.ID,
		ProposerID: player.ID,
		Terms:      terms,
	})
	if err != nil {
		return 0, failedErr(ctx, "could not create peace proposal", err)
	}
	if err := q.UpsertPeaceVote(ctx, dbgen.UpsertPeaceVoteParams{
		ProposalID: prop.ID,
		PlayerID:   player.ID,
		Accepted:   true,
	}); err != nil {
		return 0, failedErr(ctx, "could not create peace proposal", err)
	}

	broadcastEvent(ctx, tx.Manager, plan.GameID, model.EventWarPeaceProposed, model.WarPeaceProposedPayload{
		WarID: war.ID, ProposalID: prop.ID,
		ProposerID: player.ID, Terms: terms,
	})
	mwLog(ctx, tx, plan, game, model.SeverityDefault,
		mwPeaceProposedBody(playerMark(player.ID, player.DisplayName), terms))
	return prop.ID, nil
}

// mwVotePeaceHandler handles POST /api/plans/:planId/vote-peace.
//
// Body: {"proposal_id": int64, "accepted": bool}
//
// Any active participant may vote. A single "reject" closes the proposal; the
// cost of battle then still has to be paid. Once every active participant has
// voted accept, the war ends with reason=peace. The proposer has accepted by
// proposing and can't reject: they take their terms back with /withdraw-peace.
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
		// One transaction under the war's lock: the vote, what it decides and the war's
		// end. Another vote, a surrender or a payment waits, then sees what this did.
		var out mwVoteOutcome
		if err := deps.InTx(ctx, func(tx *PlanDeps) error {
			var err error
			out, err = mwVotePeaceInTx(ctx, tx, plan, player, war.ID, body.ProposalID, body.Accepted)
			return err
		}); err != nil {
			respondHTTPErr(w, r, err)
			return
		}
		// Read and sent after the commit: a failed read must not undo the accept.
		if out.status == gamepkg.PeaceAccepted {
			broadcastTreaty(ctx, deps, plan.GameID, body.ProposalID)
		}
		// A vote changes who the gate waits on; ending the war may clear it.
		broadcastRowState(ctx, deps.Q, deps.Manager, plan.GameID)
		resp := map[string]any{"proposal_id": body.ProposalID, "status": out.status}
		switch out.status {
		case gamepkg.PeaceOpen:
			resp["awaiting"] = out.awaiting
		case gamepkg.PeaceAccepted:
			resp["war_ended"] = true
		}
		respond(w, http.StatusOK, resp)
	}
}

// mwVoteOutcome is what a vote left: the proposal's status and, while it is still
// open, how many have yet to accept.
type mwVoteOutcome struct {
	status   string
	awaiting int64
}

// mwVotePeaceInTx casts player's vote under the war's lock and applies what it
// decides. tx is the transaction's deps.
func mwVotePeaceInTx(
	ctx context.Context,
	tx *PlanDeps,
	plan *dbgen.Plan,
	player *dbgen.Player,
	warID, proposalID int64,
	accepted bool,
) (mwVoteOutcome, error) {
	var none mwVoteOutcome
	q := tx.Q
	if err := holdGameOpen(ctx, q, plan.GameID, warMovesClosed); err != nil {
		return none, err
	}
	war, err := q.LockWarForPayment(ctx, warID)
	if err != nil {
		return none, fmt.Errorf("lock war: %w", err)
	}
	prop, err := q.GetPeaceProposal(ctx, proposalID)
	if err != nil || prop.WarID != war.ID {
		return none, lookupErr(ctx, err, http.StatusNotFound, "peace proposal not found")
	}
	// Ahead of the war's status, so a second tap of the accept that ended the war is
	// told its proposal is resolved.
	if prop.Status != gamepkg.PeaceOpen {
		return none, httpErr(http.StatusConflict, "proposal is already resolved")
	}
	// A war that has ended can't be made peace in: a proposal left open when a
	// surrender emptied a side would otherwise be accepted later, write a treaty
	// for a war already over, and overwrite its end reason.
	if war.Status != warStatusActive {
		return none, httpErr(http.StatusConflict, mwWarOverMsg)
	}
	game, err := q.GetGameByID(ctx, plan.GameID)
	if err != nil {
		return none, failedErr(ctx, "could not load game", err)
	}
	// A proposal left open in a younger war while an older one pays is not voted on
	// yet: the game waits on one war at a time, and Waiting On names only the older
	// war (mwBattleCostWaitees), so a vote here would be nobody's turn. Its voters are
	// named, and may vote, once the older war is settled.
	if err := mwRefuseWhileOlderWarOwes(ctx, q, war, game.CurrentRow); err != nil {
		return none, err
	}

	part, err := q.GetWarParticipant(ctx, dbgen.GetWarParticipantParams{WarID: war.ID, PlayerID: player.ID})
	if err != nil {
		return none, lookupErr(ctx, err, http.StatusForbidden, "you are not a participant in this war")
	}
	if part.SurrenderedAtRow != nil {
		return none, httpErr(http.StatusForbidden, "surrendered players cannot vote on peace")
	}
	// A proposer's "reject" is a withdrawal, which has its own route and its own words in
	// the log (RULINGS, Make War, owner 2026-12-24).
	if !accepted && player.ID == prop.ProposerID {
		return none, httpErr(http.StatusConflict, "you proposed these terms: withdraw them instead")
	}

	// Read before the upsert: a player who has already accepted (the proposer
	// does, when they propose) may press Accept again, and that must not post a
	// second "accepted" line. It still runs the tally below.
	alreadyAccepted, err := mwHasAcceptedPeace(ctx, q, prop.ID, player.ID)
	if err != nil {
		return none, failedErr(ctx, "could not load votes", err)
	}
	if err := q.UpsertPeaceVote(ctx, dbgen.UpsertPeaceVoteParams{
		ProposalID: prop.ID,
		PlayerID:   player.ID,
		Accepted:   accepted,
	}); err != nil {
		return none, failedErr(ctx, "could not record vote", err)
	}
	broadcastEvent(ctx, tx.Manager, plan.GameID, model.EventWarPeaceVote, model.WarPeaceVotePayload{
		WarID: war.ID, ProposalID: prop.ID,
		PlayerID: player.ID, Accepted: accepted,
	})

	// Both branches below log a line that names the proposer.
	proposer := playerDisplayName(ctx, q, prop.ProposerID)

	if !accepted {
		if err := mwCloseUnagreed(ctx, q, prop.ID); err != nil {
			return none, failedErr(ctx, "could not record vote", err)
		}
		// Without this a rejection was silent: the proposal just vanished
		// from the war panel and the proposer, who still owes the cost,
		// was never told why. Names both so the log reads as an exchange.
		mwLog(ctx, tx, plan, game, model.SeverityDefault, fmt.Sprintf(
			"%s rejected %s's peace terms — the cost of battle still has to be paid.",
			playerMark(player.ID, player.DisplayName), proposer))
		return mwVoteOutcome{status: gamepkg.PeaceRejected}, nil
	}

	// The other half of the rejection line above: a returning player can only
	// see who has agreed so far, and why peace arrives when it does, if each
	// acceptance is logged too. Logged for the last accepter as well, so the
	// run of lines ends on who closed it, ahead of "the war is over".
	if !alreadyAccepted {
		mwLog(ctx, tx, plan, game, model.SeverityDefault, fmt.Sprintf(
			"%s accepted %s's peace terms.",
			playerMark(player.ID, player.DisplayName), proposer))
	}

	unanimous, awaiting, err := mwPeaceTally(ctx, q, war.ID, prop.ID)
	if err != nil {
		return none, failedErr(ctx, "could not count the votes", err)
	}
	if !unanimous {
		return mwVoteOutcome{status: gamepkg.PeaceOpen, awaiting: awaiting}, nil
	}
	if err := mwAgreePeace(ctx, tx, plan, game, war, prop); err != nil {
		return none, failedErr(ctx, "could not accept peace proposal", err)
	}
	return mwVoteOutcome{status: gamepkg.PeaceAccepted}, nil
}

// mwCloseUnagreed closes a proposal that did not become a treaty. A withdrawal is stored
// as 'rejected' too: only 'open' and 'accepted' are ever read, and a value of its own would
// need a migration of the column's CHECK. So a 'rejected' row does not mean a voter said
// no, and nothing may count rejections from it: the action log line is the only record that
// terms were withdrawn.
func mwCloseUnagreed(ctx context.Context, q *dbgen.Queries, proposalID int64) error {
	return q.SetPeaceProposalStatus(ctx, dbgen.SetPeaceProposalStatusParams{
		ID:     proposalID,
		Status: gamepkg.PeaceRejected,
	})
}

// mwWithdrawPeaceHandler handles POST /api/plans/:planId/withdraw-peace.
//
// Body: {"proposal_id": int64}
//
// The proposer takes their terms back until the vote closes (RULINGS, Make War, owner
// 2026-12-24). The step goes back to paying the cost, lowest power first, which is usually
// the proposer. The id is sent so that a late tap can't take back a newer proposal.
func mwWithdrawPeaceHandler(deps *PlanDeps) http.HandlerFunc {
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
		// One transaction under the war's lock, so a withdrawal and the last accept, or two
		// taps of Withdraw, close the proposal once.
		if err := deps.InTx(ctx, func(tx *PlanDeps) error {
			return mwWithdrawPeaceInTx(ctx, tx, plan, player, war.ID, body.ProposalID)
		}); err != nil {
			respondHTTPErr(w, r, err)
			return
		}
		// The war waits on the next payer again, not on the voters.
		broadcastRowState(ctx, deps.Q, deps.Manager, plan.GameID)
		respond(w, http.StatusOK, map[string]any{
			"proposal_id": body.ProposalID,
			"status":      gamepkg.PeaceRejected,
		})
	}
}

// mwWithdrawPeaceInTx takes back player's proposal under the war's lock. There is no wait
// on an older war, unlike a vote (mwRefuseWhileOlderWarOwes): withdrawing asks nobody to
// act. tx is the transaction's deps.
func mwWithdrawPeaceInTx(
	ctx context.Context, tx *PlanDeps, plan *dbgen.Plan, player *dbgen.Player, warID, proposalID int64,
) error {
	q := tx.Q
	if err := holdGameOpen(ctx, q, plan.GameID, warMovesClosed); err != nil {
		return err
	}
	war, err := q.LockWarForPayment(ctx, warID)
	if err != nil {
		return fmt.Errorf("lock war: %w", err)
	}
	prop, err := q.GetPeaceProposal(ctx, proposalID)
	if err != nil || prop.WarID != war.ID {
		return lookupErr(ctx, err, http.StatusNotFound, "peace proposal not found")
	}
	if prop.ProposerID != player.ID {
		return httpErr(http.StatusForbidden, "only the player who proposed these terms can withdraw them")
	}
	if prop.Status != gamepkg.PeaceOpen {
		return httpErr(http.StatusConflict, "proposal is already resolved")
	}
	if war.Status != warStatusActive {
		return httpErr(http.StatusConflict, mwWarOverMsg)
	}
	game, err := q.GetGameByID(ctx, plan.GameID)
	if err != nil {
		return failedErr(ctx, "could not load game", err)
	}
	if err := mwCloseUnagreed(ctx, q, prop.ID); err != nil {
		return failedErr(ctx, "could not withdraw the peace terms", err)
	}
	// The vote's event, as the proposer's "no": every client reads the war again on it.
	broadcastEvent(ctx, tx.Manager, plan.GameID, model.EventWarPeaceVote, model.WarPeaceVotePayload{
		WarID: war.ID, ProposalID: prop.ID,
		PlayerID: player.ID, Accepted: false,
	})
	mwLog(ctx, tx, plan, game, model.SeverityDefault, fmt.Sprintf(
		"%s withdrew their peace terms — the cost of battle still has to be paid.",
		playerMark(player.ID, player.DisplayName)))
	return nil
}

// mwPeaceTally reads the active participants and the votes and reports whether
// every active participant has accepted, and if not who is still awaited.
func mwPeaceTally(
	ctx context.Context,
	q *dbgen.Queries,
	warID, proposalID int64,
) (unanimous bool, awaiting int64, err error) {
	active, err := q.ListActiveWarParticipants(ctx, warID)
	if err != nil {
		return false, 0, fmt.Errorf("load active participants: %w", err)
	}
	votes, err := q.ListPeaceVotes(ctx, proposalID)
	if err != nil {
		return false, 0, fmt.Errorf("load votes: %w", err)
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
	return unanimous, awaiting, nil
}

// mwAgreePeace is the last accept of a peace proposal: the proposal becomes a
// treaty, the war ends, and the table is told. The only place a proposal is
// accepted. deps is the vote's transaction; the treaty itself is sent after the
// commit (broadcastTreaty).
//
// AcceptPeaceProposal draws the rev that lights the Laws tab's "new" dot (migration
// 061). Without the rev there is no treaty. It returns pgx.ErrNoRows when the
// proposal is no longer open, before it ends the war or says anything.
func mwAgreePeace(
	ctx context.Context, deps *PlanDeps, plan *dbgen.Plan, game dbgen.Game, war dbgen.War, prop dbgen.WarPeaceProposal,
) error {
	if _, err := deps.Q.AcceptPeaceProposal(ctx, prop.ID); err != nil {
		return err
	}
	if err := deps.Q.EndWar(ctx, dbgen.EndWarParams{
		ID:         war.ID,
		EndReason:  new(gamepkg.WarEndPeace),
		EndedAtRow: &game.CurrentRow,
	}); err != nil {
		return err
	}
	broadcastEvent(ctx, deps.Manager, plan.GameID, model.EventWarEnded, model.WarEndedPayload{
		WarID: war.ID, Reason: gamepkg.WarEndPeace, RowNumber: game.CurrentRow,
	})
	// Peace terms are public record: the closing line quotes them so the log keeps
	// them too, in curly marks (curlyQuote). Terms stay words:
	// nothing here carries them out.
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

// broadcastTreaty sends the table the treaty a just-accepted proposal became (peace
// terms are public record), so the Laws tab shows it (and its "new" dot lights) without a reload. Best effort:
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
