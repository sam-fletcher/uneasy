package handler

// handler/plan_make_war_peace.go — the peace talks of a war: /propose-peace,
// /answer-peace, /vote-peace, /final-peace and /withdraw-peace (RULINGS, Make War,
// "Peace is one price per player, agreed in at most two rounds", owner 2026-12-31 and
// 2027-01-01). What a price asks and what carries it out are in plan_make_war_terms.go.
//
// An open offer is at one step (game.PeaceStep*), and who it waits on is
// game.PeaceAwaited. Every move is one transaction that takes the game's row FOR SHARE,
// then every war of the game (LockWarsByGame), then any assets it changes, reads the
// offer again under those locks, and decides from the step it finds.

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"slices"
	"strings"

	dbgen "uneasy/db/gen"
	gamepkg "uneasy/game"
	"uneasy/model"
)

// The refusals of a peace move. An open page can meet each that says to reload: it shows
// a step the talks have left, or can't show what it is asked to accept.
const (
	mwResolvedMsg      = "proposal is already resolved"
	mwFinalSentMsg     = "a final offer has been made: reload the page to read it and answer that"
	mwNoFinalYetMsg    = "no final offer has been made yet: reload the page"
	mwBlindAcceptMsg   = "these terms ask someone to pay something this screen doesn't show: reload the page, or refuse them"
	mwAnsweredMsg      = "you've already answered these terms, and an answer can't be changed: reload the page"
	mwRevisingMsg      = "the other answers are in and the final offer is being written: you'll accept or refuse that. Reload the page"
	mwFinalFixedMsg    = "the final offer can't be changed: accept it or refuse peace"
	mwOwnOfferMsg      = "you proposed these terms: withdraw them instead"
	mwOwnFinalMsg      = "you proposed these terms: send your final offer, or withdraw them"
	mwNotAllInMsg      = "not everyone has answered yet: the final offer comes once they have"
	mwFinalOnceMsg     = "your final offer has been sent and can't be changed: withdraw it, or wait for the answers"
	mwClaimsFirstMsg   = "spoils of war are still to be taken: peace can be offered once they are"
	mwRefusedBarredMsg = "your peace terms in this war were refused or withdrawn this row: " +
		"pay the cost of battle another way, and offer peace again on a later row"
)

// mwPeaceMove is the answer of a move on an offer that is still open afterwards or has
// just closed: the offer's status.
type mwPeaceMove struct{ status string }

// mwServePeaceMove is the frame of the routes that move an open offer: the plan and its
// war, the transaction, and after the commit the treaty and the row state.
func mwServePeaceMove[B any](
	deps *PlanDeps,
	proposalID func(B) int64,
	move func(ctx context.Context, tx *PlanDeps, plan *dbgen.Plan, player *dbgen.Player, warID int64, body B) (
		mwPeaceMove, error),
) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		plan, player, ok := requirePlanAccess(w, r, deps.Q)
		if !ok {
			return
		}
		if !requirePlanType(w, plan, model.PlanMakeWar) {
			return
		}
		var body B
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			respondErr(w, http.StatusBadRequest, "invalid JSON")
			return
		}
		ctx := r.Context()
		war, ok := mwLoadWar(ctx, w, deps.Q, plan)
		if !ok {
			return
		}
		var out mwPeaceMove
		if err := deps.InTx(ctx, func(tx *PlanDeps) error {
			var err error
			out, err = move(ctx, tx, plan, player, war.ID, body)
			return err
		}); err != nil {
			respondHTTPErr(w, r, err)
			return
		}
		// Read and sent after the commit: a failed read must not undo the move.
		resp := map[string]any{"proposal_id": proposalID(body), "status": out.status}
		if out.status == gamepkg.PeaceAccepted {
			broadcastTreaty(ctx, deps, plan.GameID, proposalID(body))
			resp["war_ended"] = true
		}
		// A move changes who the gate waits on; ending the war may clear it.
		broadcastRowState(ctx, deps.Q, deps.Manager, plan.GameID)
		respond(w, http.StatusOK, resp)
	}
}

// mwLockPeace takes a peace move's locks, in order, and returns the war and the game as
// they stand under them. Every war is locked, not the offer's alone: a peace can take a
// player out of their other wars (mwWithdrawEmptied).
func mwLockPeace(ctx context.Context, q *dbgen.Queries, plan *dbgen.Plan, warID int64) (dbgen.War, dbgen.Game, error) {
	var war dbgen.War
	var game dbgen.Game
	if err := holdGameOpen(ctx, q, plan.GameID, warMovesClosed); err != nil {
		return war, game, err
	}
	if _, err := q.LockWarsByGame(ctx, plan.GameID); err != nil {
		return war, game, fmt.Errorf("lock wars: %w", err)
	}
	war, err := q.LockWarForPayment(ctx, warID)
	if err != nil {
		return war, game, fmt.Errorf("lock war: %w", err)
	}
	game, err = q.GetGameByID(ctx, plan.GameID)
	if err != nil {
		return war, game, failedErr(ctx, "could not load game", err)
	}
	return war, game, nil
}

// mwProposal reads the offer a move names, refusing one that is not this war's.
func mwProposal(ctx context.Context, q *dbgen.Queries, war dbgen.War, id int64) (dbgen.WarPeaceProposal, error) {
	prop, err := q.GetPeaceProposal(ctx, id)
	if err != nil || prop.WarID != war.ID {
		return prop, lookupErr(ctx, err, http.StatusNotFound, "peace proposal not found")
	}
	return prop, nil
}

// mwTerms is the written terms of an offer as they are stored: trimmed, required and within
// the limit of any narrative.
func mwTerms(text string) (string, error) {
	terms := strings.TrimSpace(text)
	if terms == "" {
		return "", httpErr(http.StatusBadRequest, "terms required")
	}
	if len([]rune(terms)) > maxNarrativeLen {
		return "", httpErr(http.StatusBadRequest, fmt.Sprintf("terms must be at most %d characters", maxNarrativeLen))
	}
	return terms, nil
}

// ── Offering ─────────────────────────────────────────────────────────────────

// mwProposePeaceHandler handles POST /api/plans/:planId/propose-peace.
//
// Only the active participant whose turn it is to pay cost of battle (first in reverse
// power order among outstanding payers) may propose peace, because the offer is itself
// the caller's cost-of-battle choice for that pair of (payer, opponent). The proposer
// records no battle_cost row: if the terms are agreed the war ends (clearing all costs);
// if they are refused, or the proposer withdraws them, the cost still has to be paid, and
// until then nobody already in the war pays (mwRefuseWhileTermsOpen).
//
// Body: {"terms": "...", "prices": [game.PeacePrice, …]}; no prices is nothing from anyone.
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
			Terms  string               `json:"terms"`
			Prices []gamepkg.PeacePrice `json:"prices"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			respondErr(w, http.StatusBadRequest, "invalid JSON")
			return
		}
		terms, err := mwTerms(body.Terms)
		if err != nil {
			respondHTTPErr(w, r, err)
			return
		}
		ctx := r.Context()
		war, ok := mwLoadWar(ctx, w, deps.Q, plan)
		if !ok {
			return
		}
		var proposalID int64
		if err := deps.InTx(ctx, func(tx *PlanDeps) error {
			var err error
			proposalID, err = mwProposePeaceInTx(ctx, tx, plan, player, war.ID,
				mwOffer{Terms: terms, Prices: body.Prices})
			return err
		}); err != nil {
			respondHTTPErr(w, r, err)
			return
		}
		// An open offer swaps who the cost-of-battle gate waits on, from the payers to
		// those answering (battleCostWaitees), so the bar must be recomputed now.
		broadcastRowState(ctx, deps.Q, deps.Manager, plan.GameID)
		respond(w, http.StatusOK, map[string]any{
			"proposal_id": proposalID,
			"war_id":      war.ID,
		})
	}
}

// mwProposePeaceInTx makes player's offer under the wars' locks: the checks, the offer,
// the proposer's own yes and the line. tx is the transaction's deps.
func mwProposePeaceInTx(
	ctx context.Context, tx *PlanDeps, plan *dbgen.Plan, player *dbgen.Player, warID int64, offer mwOffer,
) (int64, error) {
	q := tx.Q
	war, game, err := mwLockPeace(ctx, q, plan, warID)
	if err != nil {
		return 0, err
	}
	if war.Status != warStatusActive {
		return 0, httpErr(http.StatusConflict, mwWarOverMsg)
	}
	// No open offer is the way forward; a failed read is not "none": no unique index
	// would stop a second open one.
	if _, err := q.GetOpenPeaceProposal(ctx, war.ID); err == nil {
		return 0, httpErr(http.StatusConflict, "an open peace proposal already exists for this war")
	} else if !isNoRows(err) {
		return 0, failedErr(ctx, "could not check for an open peace proposal", err)
	}
	// A promised asset stays put until the talks end, so none opens while spoils, which
	// could take one, are still to be taken (RULINGS, Make War).
	claims, err := q.ListOpenSurrenderClaimsByGame(ctx, plan.GameID)
	if err != nil {
		return 0, failedErr(ctx, "could not check for spoils still to be taken", err)
	}
	if len(claims) > 0 {
		return 0, httpErr(http.StatusConflict, mwClaimsFirstMsg)
	}

	snap, err := snapshotWar(ctx, q, war)
	if err != nil {
		return 0, failedErr(ctx, "could not load war participants", err)
	}
	ranks, err := warPowerRanks(ctx, q, plan.GameID)
	if err != nil {
		return 0, failedErr(ctx, "could not load rankings", err)
	}
	missing, err := outstandingCostsForWar(ctx, q, snap, ranks, game.CurrentRow)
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
	barred, err := mwPeaceBarred(ctx, q, plan.GameID, war.ID)
	if err != nil {
		return 0, failedErr(ctx, "could not check this row's peace terms", err)
	}
	if slices.Contains(barred, player.ID) {
		return 0, httpErr(http.StatusConflict, mwRefusedBarredMsg)
	}
	active, err := mwActiveInWar(ctx, q, war.ID)
	if err != nil {
		return 0, failedErr(ctx, "could not load war participants", err)
	}
	stored, err := mwCheckOffer(ctx, q, active, offer.Prices)
	if err != nil {
		return 0, err
	}

	prop, err := q.CreatePeaceProposal(ctx, dbgen.CreatePeaceProposalParams{
		WarID:      war.ID,
		ProposerID: player.ID,
		Terms:      offer.Terms,
		RowNumber:  &game.CurrentRow,
		Prices:     stored,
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
		ProposerID: player.ID, Terms: offer.Terms,
	})
	// The one line of the talks until they are settled: the written terms (DECISIONS,
	// "Peace talks").
	mwLog(ctx, tx, plan, game, model.SeverityDefault,
		mwPeaceProposedBody(playerMark(player.ID, player.DisplayName), offer.Terms))
	return prop.ID, nil
}

// ── Answering ────────────────────────────────────────────────────────────────

// mwAnswer is one player's answer to the offer that stands.
type mwAnswer struct {
	proposalID int64
	// offer is which offer is answered: 1 the first, 2 the final. An answer to the first
	// that arrives after the final one was sent is refused, never counted for it. 0 is none
	// named, which only a blind refusal sends.
	offer  int
	kind   string // gamepkg.PeaceAnswer*
	prices []gamepkg.PeacePrice
	// blind: sent by a screen that doesn't draw prices (vote-peace), which may not accept
	// an offer that has any.
	blind bool
}

type mwVoteBody struct {
	ProposalID int64 `json:"proposal_id"`
	Accepted   bool  `json:"accepted"`
	Offer      int   `json:"offer"` // left out: an accept is of the first, a refusal of whichever stands
}

// mwVotePeaceHandler handles POST /api/plans/:planId/vote-peace: accept or refuse, from a
// screen that shows the words of an offer and not its prices. A refusal that names no offer
// counts against whichever stands, so that a page which can't tell them apart can still end
// the talks; an accept of one it may not have shown is refused.
//
// Body: {"proposal_id": int64, "accepted": bool, "offer": 1|2}
func mwVotePeaceHandler(deps *PlanDeps) http.HandlerFunc {
	return mwServePeaceMove(deps,
		func(b mwVoteBody) int64 { return b.ProposalID },
		func(ctx context.Context, tx *PlanDeps, plan *dbgen.Plan, player *dbgen.Player, warID int64, b mwVoteBody) (
			mwPeaceMove, error,
		) {
			a := mwAnswer{
				proposalID: b.ProposalID,
				offer:      b.Offer,
				kind:       gamepkg.PeaceAnswerRefuse,
				blind:      true,
			}
			if b.Accepted {
				a.kind, a.offer = gamepkg.PeaceAnswerAccept, max(b.Offer, 1)
			}
			return mwAnswerPeaceInTx(ctx, tx, plan, player, warID, a)
		})
}

type mwAnswerBody struct {
	ProposalID int64                `json:"proposal_id"`
	Offer      int                  `json:"offer"`
	Answer     string               `json:"answer"`
	Prices     []gamepkg.PeacePrice `json:"prices"`
}

// mwAnswerPeaceHandler handles POST /api/plans/:planId/answer-peace.
//
// Body: {"proposal_id": int64, "offer": 1|2, "answer": "accept"|"changes"|"refuse",
// "prices": […]}. prices is the whole list the player suggests, for "changes" only, which
// only the first offer takes.
func mwAnswerPeaceHandler(deps *PlanDeps) http.HandlerFunc {
	return mwServePeaceMove(deps,
		func(b mwAnswerBody) int64 { return b.ProposalID },
		func(ctx context.Context, tx *PlanDeps, plan *dbgen.Plan, player *dbgen.Player, warID int64, b mwAnswerBody) (
			mwPeaceMove, error,
		) {
			switch b.Answer {
			case gamepkg.PeaceAnswerAccept, gamepkg.PeaceAnswerChanges, gamepkg.PeaceAnswerRefuse:
			default:
				return mwPeaceMove{}, httpErr(http.StatusBadRequest, "answer must be accept, changes or refuse")
			}
			return mwAnswerPeaceInTx(ctx, tx, plan, player, warID,
				mwAnswer{proposalID: b.ProposalID, offer: b.Offer, kind: b.Answer, prices: b.Prices})
		})
}

// mwAnswerPeaceInTx records player's answer under the wars' locks and applies what it
// decides: a refusal closes the talks; the last answer to the first offer makes peace or
// passes to the proposer; the last yes to the final offer makes peace. The same answer
// sent twice changes nothing and answers as the first did. tx is the transaction's deps.
func mwAnswerPeaceInTx(
	ctx context.Context, tx *PlanDeps, plan *dbgen.Plan, player *dbgen.Player, warID int64, a mwAnswer,
) (mwPeaceMove, error) {
	var none mwPeaceMove
	q := tx.Q
	war, game, err := mwLockPeace(ctx, q, plan, warID)
	if err != nil {
		return none, err
	}
	prop, err := mwProposal(ctx, q, war, a.proposalID)
	if err != nil {
		return none, err
	}
	// Ahead of the war's status, so a second tap of the accept that ended the war is
	// told its offer is resolved.
	if prop.Status != gamepkg.PeaceOpen {
		return none, httpErr(http.StatusConflict, mwResolvedMsg)
	}
	// A war that has ended can't be made peace in.
	if war.Status != warStatusActive {
		return none, httpErr(http.StatusConflict, mwWarOverMsg)
	}
	part, err := q.GetWarParticipant(ctx, dbgen.GetWarParticipantParams{WarID: war.ID, PlayerID: player.ID})
	if err != nil {
		return none, lookupErr(ctx, err, http.StatusForbidden, "you are not a participant in this war")
	}
	if part.SurrenderedAtRow != nil {
		return none, httpErr(http.StatusForbidden, "surrendered players cannot vote on peace")
	}
	standing, err := loadPeaceStanding(ctx, q, prop)
	if err != nil {
		return none, failedErr(ctx, "could not load the answers", err)
	}
	open := mwPeaceMove{status: gamepkg.PeaceOpen}
	if player.ID == prop.ProposerID {
		if err := mwProposerAnswer(standing, a); err != nil {
			return none, err
		}
		return open, nil
	}
	offer, err := mwStandingOffer(prop)
	if err != nil {
		return none, failedErr(ctx, "could not read the terms", err)
	}
	suggested, err := mwCheckAnswer(ctx, q, war, prop, offer, &a)
	if err != nil {
		return none, err
	}
	again, err := mwRecordAnswer(ctx, q, standing, player.ID, a, suggested)
	if err != nil {
		return none, err
	}
	if again {
		return open, nil
	}
	broadcastEvent(ctx, tx.Manager, plan.GameID, model.EventWarPeaceVote, model.WarPeaceVotePayload{
		WarID: war.ID, ProposalID: prop.ID,
		PlayerID: player.ID, Accepted: a.kind == gamepkg.PeaceAnswerAccept,
	})

	// Answers and suggested changes post nothing: the play area shows them (DECISIONS,
	// "Peace talks", owner 2027-01-01). A refusal ends the talks and posts its line.
	if a.kind == gamepkg.PeaceAnswerRefuse {
		if err := mwCloseUnagreed(ctx, q, prop.ID, game.CurrentRow); err != nil {
			return none, failedErr(ctx, "could not record your answer", err)
		}
		body, err := mwRefusalBody(ctx, q, player, prop, offer)
		if err != nil {
			return none, failedErr(ctx, "could not record your answer", err)
		}
		mwLog(ctx, tx, plan, game, model.SeverityDefault, body)
		return mwPeaceMove{status: gamepkg.PeaceRejected}, nil
	}
	return mwSettlePeace(ctx, tx, plan, game, war, prop)
}

// mwProposerAnswer is the proposer answering their own offer. Their yes is the offer
// itself, so sent again it changes nothing; anything else is refused. A "no" from them is
// a withdrawal, which has its own route and its own words in the log (RULINGS, Make War,
// owner 2026-12-24).
func mwProposerAnswer(standing peaceStanding, a mwAnswer) error {
	switch {
	case a.kind == gamepkg.PeaceAnswerRefuse:
		return httpErr(http.StatusConflict, mwOwnOfferMsg)
	case a.kind == gamepkg.PeaceAnswerAccept && a.offer == mwOfferNumber(standing.prop) &&
		standing.agreed[standing.prop.ProposerID]:
		return nil
	}
	return httpErr(http.StatusConflict, mwOwnFinalMsg)
}

// mwCheckAnswer refuses an answer that doesn't fit the offer on the table, and returns a
// "changes" answer's prices as stored. Suggesting the offer itself is accepting it, so it
// rewrites a.kind.
func mwCheckAnswer(
	ctx context.Context, q *dbgen.Queries, war dbgen.War, prop dbgen.WarPeaceProposal, offer mwOffer, a *mwAnswer,
) ([]byte, error) {
	switch {
	case a.offer == mwOfferNumber(prop):
	case a.blind && a.offer == 0: // a refusal naming none (mwVotePeaceHandler)
	case prop.Step == gamepkg.PeaceStepFinal:
		return nil, httpErr(http.StatusConflict, mwFinalSentMsg)
	default:
		return nil, httpErr(http.StatusConflict, mwNoFinalYetMsg)
	}
	// Refused before the repeat check: a screen that can't draw the prices accepts nothing
	// with any.
	if a.blind && a.kind == gamepkg.PeaceAnswerAccept && len(offer.Prices) > 0 {
		return nil, httpErr(http.StatusConflict, mwBlindAcceptMsg)
	}
	if a.kind != gamepkg.PeaceAnswerChanges {
		return nil, nil
	}
	if prop.Step == gamepkg.PeaceStepFinal {
		return nil, httpErr(http.StatusConflict, mwFinalFixedMsg)
	}
	if gamepkg.SamePrices(a.prices, offer.Prices) {
		a.kind = gamepkg.PeaceAnswerAccept
		return nil, nil
	}
	active, err := mwActiveInWar(ctx, q, war.ID)
	if err != nil {
		return nil, failedErr(ctx, "could not load war participants", err)
	}
	return mwCheckOffer(ctx, q, active, a.prices)
}

// mwRecordAnswer writes player's answer: to the first offer, their one answer and, unless
// it suggests changes (which is neither yes nor no), their vote; to the final one, their
// vote. again means it is already on record, so there is nothing more to do; a different
// one is refused.
func mwRecordAnswer(
	ctx context.Context, q *dbgen.Queries, standing peaceStanding, playerID int64, a mwAnswer, suggested []byte,
) (again bool, err error) {
	prop := standing.prop
	if prop.Step != gamepkg.PeaceStepFinal {
		again, err = mwRecordFirstAnswer(ctx, q, standing, playerID, a, suggested)
		if err != nil || again {
			return again, err
		}
	} else if standing.agreed[playerID] {
		if a.kind == gamepkg.PeaceAnswerAccept {
			return true, nil
		}
		return false, httpErr(http.StatusConflict, mwAnsweredMsg)
	}
	if a.kind == gamepkg.PeaceAnswerChanges {
		return false, nil
	}
	if err := q.UpsertPeaceVote(ctx, dbgen.UpsertPeaceVoteParams{
		ProposalID: prop.ID, PlayerID: playerID, Accepted: a.kind == gamepkg.PeaceAnswerAccept,
	}); err != nil {
		return false, failedErr(ctx, "could not record your answer", err)
	}
	return false, nil
}

// mwRecordFirstAnswer stores a player's one answer to the first offer. again and the
// refusals are mwRecordAnswer's.
func mwRecordFirstAnswer(
	ctx context.Context, q *dbgen.Queries, standing peaceStanding, playerID int64, a mwAnswer, suggested []byte,
) (again bool, err error) {
	same, answered, err := standing.alreadyAnswered(playerID, a.kind, a.prices)
	if err != nil {
		return false, failedErr(ctx, "could not read the answers", err)
	}
	if answered {
		if same {
			return true, nil
		}
		return false, httpErr(http.StatusConflict, mwAnsweredMsg)
	}
	// A player who joined after the others answered: the final offer is theirs to answer.
	if standing.prop.Step == gamepkg.PeaceStepRevising {
		return false, httpErr(http.StatusConflict, mwRevisingMsg)
	}
	if err := q.CreatePeaceAnswer(ctx, dbgen.CreatePeaceAnswerParams{
		ProposalID: standing.prop.ID, PlayerID: playerID, Kind: a.kind, Prices: suggested,
	}); err != nil {
		return false, failedErr(ctx, "could not record your answer", err)
	}
	return false, nil
}

// mwSettlePeace does what the answers or the final offer now on record decide: peace once
// everyone has said yes to the offer that stands, and the proposer's turn once everyone
// has answered the first and somebody hasn't. The caller holds every war's lock.
func mwSettlePeace(
	ctx context.Context, tx *PlanDeps, plan *dbgen.Plan, game dbgen.Game, war dbgen.War, prop dbgen.WarPeaceProposal,
) (mwPeaceMove, error) {
	var none mwPeaceMove
	q := tx.Q
	// Read again: the move's own answer, and a step it moved the offer to.
	prop, err := q.GetPeaceProposal(ctx, prop.ID)
	if err != nil {
		return none, failedErr(ctx, "could not load the terms", err)
	}
	standing, err := loadPeaceStanding(ctx, q, prop)
	if err != nil {
		return none, failedErr(ctx, "could not count the answers", err)
	}
	if gamepkg.PeaceAllAgreed(standing.active, standing.agreed) {
		offer, err := mwStandingOffer(prop)
		if err != nil {
			return none, failedErr(ctx, "could not read the terms", err)
		}
		if err := mwAgreePeace(ctx, tx, plan, game, war, prop, offer); err != nil {
			return none, err
		}
		return mwPeaceMove{status: gamepkg.PeaceAccepted}, nil
	}
	if prop.Step == gamepkg.PeaceStepAnswering && len(standing.awaited()) == 0 {
		if err := q.SetPeaceStep(ctx, dbgen.SetPeaceStepParams{
			ID: prop.ID, Step: gamepkg.PeaceStepRevising,
		}); err != nil {
			return none, failedErr(ctx, "could not record your answer", err)
		}
	}
	return mwPeaceMove{status: gamepkg.PeaceOpen}, nil
}

// ── The final offer ──────────────────────────────────────────────────────────

type mwFinalBody struct {
	ProposalID int64                `json:"proposal_id"`
	Terms      string               `json:"terms"`
	Prices     []gamepkg.PeacePrice `json:"prices"`
}

// mwFinalPeaceHandler handles POST /api/plans/:planId/final-peace: the proposer's one
// final offer, made once everyone has answered.
//
// Body: {"proposal_id": int64, "terms": "...", "prices": […]}
func mwFinalPeaceHandler(deps *PlanDeps) http.HandlerFunc {
	return mwServePeaceMove(deps,
		func(b mwFinalBody) int64 { return b.ProposalID },
		mwFinalPeaceInTx)
}

// mwFinalPeaceInTx sends the final offer under the wars' locks. Everyone whose own answer
// is exactly it, words included, has already said yes (RULINGS, Make War); if that is
// everyone, it is peace now. The same offer sent twice changes nothing. tx is the
// transaction's deps.
func mwFinalPeaceInTx(
	ctx context.Context, tx *PlanDeps, plan *dbgen.Plan, player *dbgen.Player, warID int64, b mwFinalBody,
) (mwPeaceMove, error) {
	var none mwPeaceMove
	q := tx.Q
	war, game, err := mwLockPeace(ctx, q, plan, warID)
	if err != nil {
		return none, err
	}
	prop, err := mwProposal(ctx, q, war, b.ProposalID)
	if err != nil {
		return none, err
	}
	if prop.ProposerID != player.ID {
		return none, httpErr(http.StatusForbidden, "only the player who proposed these terms can make the final offer")
	}
	terms, err := mwTerms(b.Terms)
	if err != nil {
		return none, err
	}
	sent, err := mwFinalOffer(prop)
	if err != nil {
		return none, failedErr(ctx, "could not read the terms", err)
	}
	if sent != nil && prop.Status != gamepkg.PeaceRejected &&
		sent.Terms == terms && gamepkg.SamePrices(sent.Prices, b.Prices) {
		return mwPeaceMove{status: prop.Status}, nil
	}
	if prop.Status != gamepkg.PeaceOpen {
		return none, httpErr(http.StatusConflict, mwResolvedMsg)
	}
	if war.Status != warStatusActive {
		return none, httpErr(http.StatusConflict, mwWarOverMsg)
	}
	switch prop.Step {
	case gamepkg.PeaceStepAnswering:
		return none, httpErr(http.StatusConflict, mwNotAllInMsg)
	case gamepkg.PeaceStepFinal:
		return none, httpErr(http.StatusConflict, mwFinalOnceMsg)
	}
	active, err := mwActiveInWar(ctx, q, war.ID)
	if err != nil {
		return none, failedErr(ctx, "could not load war participants", err)
	}
	stored, err := mwCheckOffer(ctx, q, active, b.Prices)
	if err != nil {
		return none, err
	}
	if err := mwRecordFinal(ctx, q, prop, terms, stored); err != nil {
		return none, failedErr(ctx, "could not send the final offer", err)
	}
	broadcastEvent(ctx, tx.Manager, plan.GameID, model.EventWarPeaceVote, model.WarPeaceVotePayload{
		WarID: war.ID, ProposalID: prop.ID,
		PlayerID: player.ID, Accepted: true,
	})
	// No line: the final offer is read in the play area (DECISIONS, "Peace talks").
	return mwSettlePeace(ctx, tx, plan, game, war, prop)
}

// mwRecordFinal stores the final offer and rebuilds who has said yes to the offer that
// now stands: the proposer, and everyone whose own answer is exactly it.
func mwRecordFinal(
	ctx context.Context, q *dbgen.Queries, prop dbgen.WarPeaceProposal, terms string, prices []byte,
) error {
	standing, err := loadPeaceStanding(ctx, q, prop)
	if err != nil {
		return err
	}
	// An accept cast before answers were kept has only its vote, which is about to go:
	// record it as the accept of the first offer it was.
	for _, p := range standing.active {
		if p != prop.ProposerID && standing.agreed[p] {
			if err := q.CreatePeaceAnswer(ctx, dbgen.CreatePeaceAnswerParams{
				ProposalID: prop.ID, PlayerID: p, Kind: gamepkg.PeaceAnswerAccept,
			}); err != nil {
				return err
			}
		}
	}
	if standing, err = loadPeaceStanding(ctx, q, prop); err != nil {
		return err
	}
	final, err := mwDecodePrices(prices)
	if err != nil {
		return err
	}
	yes := []int64{prop.ProposerID}
	for _, ans := range standing.answers {
		own, err := mwAnswerPrices(prop, ans)
		if err != nil {
			return err
		}
		if terms == prop.Terms && gamepkg.SamePrices(own, final) {
			yes = append(yes, ans.PlayerID)
		}
	}
	if err := q.SetPeaceFinalOffer(ctx, dbgen.SetPeaceFinalOfferParams{
		ID: prop.ID, FinalTerms: terms, FinalPrices: prices,
	}); err != nil {
		return err
	}
	if err := q.DeletePeaceVotes(ctx, prop.ID); err != nil {
		return err
	}
	for _, p := range yes {
		if err := q.UpsertPeaceVote(ctx, dbgen.UpsertPeaceVoteParams{
			ProposalID: prop.ID, PlayerID: p, Accepted: true,
		}); err != nil {
			return err
		}
	}
	return nil
}

// ── Withdrawing ──────────────────────────────────────────────────────────────

// mwCloseUnagreed closes an offer that did not become a treaty. A withdrawal is stored as
// 'rejected' too: only 'open' and 'accepted' are ever shown, and a value of its own would
// need a migration of the column's CHECK. So a 'rejected' row does not mean a player said
// no, and nothing may count refusals from it: the action log line is the only record that
// terms were withdrawn. Either way the proposer can't offer again in this war on this row
// (ListRefusedPeaceProposersByGame).
func mwCloseUnagreed(ctx context.Context, q *dbgen.Queries, proposalID int64, row int16) error {
	return q.ClosePeaceProposal(ctx, dbgen.ClosePeaceProposalParams{ID: proposalID, RowNumber: row})
}

type mwWithdrawBody struct {
	ProposalID int64 `json:"proposal_id"`
}

// mwWithdrawPeaceHandler handles POST /api/plans/:planId/withdraw-peace.
//
// Body: {"proposal_id": int64}
//
// The proposer takes their terms back until the talks end (RULINGS, Make War, owner
// 2026-12-24), which counts as a refusal: they pay this row (owner 2027-01-01). The id is
// sent so that a late tap can't take back a newer offer.
func mwWithdrawPeaceHandler(deps *PlanDeps) http.HandlerFunc {
	return mwServePeaceMove(deps,
		func(b mwWithdrawBody) int64 { return b.ProposalID },
		mwWithdrawPeaceInTx)
}

// mwWithdrawPeaceInTx takes back player's offer under the wars' locks. tx is the
// transaction's deps.
func mwWithdrawPeaceInTx(
	ctx context.Context, tx *PlanDeps, plan *dbgen.Plan, player *dbgen.Player, warID int64, b mwWithdrawBody,
) (mwPeaceMove, error) {
	var none mwPeaceMove
	q := tx.Q
	war, game, err := mwLockPeace(ctx, q, plan, warID)
	if err != nil {
		return none, err
	}
	prop, err := mwProposal(ctx, q, war, b.ProposalID)
	if err != nil {
		return none, err
	}
	if prop.ProposerID != player.ID {
		return none, httpErr(http.StatusForbidden, "only the player who proposed these terms can withdraw them")
	}
	if prop.Status != gamepkg.PeaceOpen {
		return none, httpErr(http.StatusConflict, mwResolvedMsg)
	}
	if war.Status != warStatusActive {
		return none, httpErr(http.StatusConflict, mwWarOverMsg)
	}
	if err := mwCloseUnagreed(ctx, q, prop.ID, game.CurrentRow); err != nil {
		return none, failedErr(ctx, "could not withdraw the peace terms", err)
	}
	// The vote's event, as the proposer's "no": every client reads the war again on it.
	broadcastEvent(ctx, tx.Manager, plan.GameID, model.EventWarPeaceVote, model.WarPeaceVotePayload{
		WarID: war.ID, ProposalID: prop.ID,
		PlayerID: player.ID, Accepted: false,
	})
	mwLog(ctx, tx, plan, game, model.SeverityDefault, fmt.Sprintf(
		"%s withdrew their peace terms — the cost of battle still has to be paid.",
		playerMark(player.ID, player.DisplayName)))
	return mwPeaceMove{status: gamepkg.PeaceRejected}, nil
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
