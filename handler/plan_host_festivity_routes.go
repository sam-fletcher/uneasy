package handler

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"slices"
	"strconv"

	dbgen "uneasy/db/gen"
	gamepkg "uneasy/game"
	"uneasy/model"
)

// ── insist-host-mar ──────────────────────────────────────────────────────────

// hfInsistHostMarHandler spends a make-rolling guest's IOU. The book (p.61) has
// the guest "insist that the host choose one option from the mar list", so the
// insist carries no option: it only queues an unchosen mar for the host, who
// picks which of the four to take via resolve-host-mar. The guest's leverage is
// *when* they insist, not what they get.
func hfInsistHostMarHandler(deps *PlanDeps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		plan, player, ok := requirePlanForExtraRoute(w, r, deps.Q, model.PlanHostFestivity)
		if !ok {
			return
		}
		ctx := r.Context()
		err := hfRunLocked(ctx, deps, plan.ID, func(tx *hfTx) error {
			return hfInsistInTx(ctx, tx, player.ID)
		})
		if err != nil {
			respondHTTPErr(w, r, err)
			return
		}
		broadcastEvent(ctx,
			deps.Manager,
			plan.GameID,
			model.EventFestivityInsistHostMar,
			model.FestivityInsistHostMarPayload{PlanID: plan.ID, InsisterID: player.ID},
		)
		broadcastRowState(ctx, deps.Q, deps.Manager, plan.GameID)
		respond(w, http.StatusOK, map[string]any{"plan_id": plan.ID})
	}
}

// hfInsistInTx is insist-host-mar's transaction (tx is on it, plan locked): the
// IOU is read and spent on the locked row, so two taps of Insist spend it once.
func hfInsistInTx(ctx context.Context, tx *hfTx, playerID int64) error {
	plan, state, q := tx.plan, tx.state, tx.deps.Q
	if err := tx.requireResolving("the event is over; mars can no longer be inflicted"); err != nil {
		return err
	}
	if err := hfRefusePaused(ctx, q, state); err != nil {
		return err
	}
	roster, err := hfRoster(ctx, q, plan.GameID)
	if err != nil {
		return fmt.Errorf("could not load roster: %w", err)
	}
	if err := hfRefuseActiveRoll(state, roster, playerID); err != nil {
		return err
	}
	// Without a mar to inflict there is nothing to insist on, whatever else is owed.
	if !slices.Contains(state.GuestIOUs, playerID) {
		return httpErr(http.StatusForbidden, "you have no mar to inflict (must have rolled a make)")
	}
	if err := hfRefuseMarOwed(state, roster, playerID); err != nil {
		return err
	}
	if !state.ConsumeIOU(playerID) {
		return httpErr(http.StatusForbidden, "you have no mar to inflict (must have rolled a make)")
	}
	state.UnchosenHostMars = append(state.UnchosenHostMars, playerID)

	if err := tx.save(ctx); err != nil {
		return fmt.Errorf("could not save insist: %w", err)
	}
	hfLog(ctx, tx.deps, plan, model.SeverityDefault, fmt.Sprintf(
		"%s insisted that %s take a mar — %s chooses which.",
		playerDisplayName(ctx, q, playerID),
		playerDisplayName(ctx, q, plan.PreparerID), playerDisplayName(ctx, q, plan.PreparerID)))
	return nil
}

// hfChosenMarPhrase is the chat-log fragment for the mar the host chose when
// answering a guest's insistence ("… chose <phrase> in answer to …").
func hfChosenMarPhrase(marOption string) string {
	switch marOption {
	case gamepkg.FestivityMarRumorAboutYou:
		return "to have a rumor spread about them"
	case gamepkg.FestivityMarDisagreement:
		return "to fall out with one of their peers"
	case gamepkg.FestivityMarAcceptDuels:
		return "to accept any duel challenge for the rest of the event"
	case gamepkg.FestivityMarBreakSelf:
		return "to break themselves"
	}
	return "a mar"
}

// hfSettleHostMar clears the obligation a resolve-host-mar call just met: the
// insistence leaves the unchosen queue and the mar is recorded as inflicted,
// logging the host's choice.
func hfSettleHostMar(
	ctx context.Context,
	deps *PlanDeps,
	plan *dbgen.Plan,
	state *gamepkg.FestivityResolutionData,
	insisterID int64,
	marOption string,
) {
	state.ConsumeUnchosenHostMar(insisterID)
	state.HostMarInsists = append(state.HostMarInsists, marOption)
	hfLog(ctx, deps, plan, model.SeverityDefault, fmt.Sprintf(
		"%s chose %s in answer to %s's insistence.",
		demandActor(ctx, deps.Q, plan, plan.PreparerID), hfChosenMarPhrase(marOption),
		playerDisplayName(ctx, deps.Q, insisterID)))
}

// ── resolve-host-mar ──────────────────────────────────────────────────────────

// hfResolveHostMarHandler is where the host answers a guest's insistence. A
// guest's insist leaves an unchosen mar; the host picks which of the four mar
// options to take (insister_id names which insistence they are answering) and
// supplies whatever that option needs — rumor text, which peer falls out, which
// marginalia to tear. Host-only: a mar dealt to the host is the host's call.
// insister_id is required: a request without it is refused.
func hfResolveHostMarHandler(deps *PlanDeps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		plan, player, ok := requirePlanForExtraRoute(w, r, deps.Q, model.PlanHostFestivity)
		if !ok {
			return
		}
		// Settling a mar dealt to the host (which of the host's own assets to break
		// or which peer falls out) is the host's resolution step, so a Make Demands
		// perform_steps winner may drive it in the host's stead (locking them out).
		// The mar still lands on the host — hfApplyOption is passed plan.PreparerID.
		// Checked here for the early refusal and again on the locked row.
		if !requireResolutionActor(w, r.Context(), deps.Q, plan, player.ID) {
			return
		}
		var body hfResolveHostMarBody
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			respondErr(w, http.StatusBadRequest, "invalid JSON")
			return
		}
		if body.InsisterID == 0 {
			respondErr(
				w,
				http.StatusBadRequest,
				"insister_id is required: name the guest whose insistence you are answering",
			)
			return
		}
		if !gamepkg.IsValidFestivityMarOption(body.MarOption) {
			respondErr(w, http.StatusBadRequest, "invalid mar option")
			return
		}

		ctx := r.Context()
		var unchosen []int64
		err := hfRunLocked(ctx, deps, plan.ID, func(tx *hfTx) error {
			var inErr error
			unchosen, inErr = hfResolveHostMarInTx(ctx, tx, player.ID, body)
			return inErr
		})
		if err != nil {
			respondHTTPErr(w, r, err)
			return
		}
		hfBroadcastUpdated(ctx, deps, plan)
		broadcastRowState(ctx, deps.Q, deps.Manager, plan.GameID)
		respond(w, http.StatusOK, map[string]any{
			"plan_id":            plan.ID,
			"unchosen_host_mars": unchosen,
		})
	}
}

type hfResolveHostMarBody struct {
	InsisterID   int64  `json:"insister_id"`
	MarOption    string `json:"mar_option"`
	RumorText    string `json:"rumor_text"`
	MarginaliaID int64  `json:"marginalia_id"`
	AssetID      int64  `json:"asset_id"`
}

// hfResolveHostMarInTx is resolve-host-mar's transaction (tx is on it, plan
// locked): the insistence is looked up on the locked row, the mar is applied and
// the insistence leaves the queue in one commit, so two answers to one insistence
// inflict one mar. It returns the insistences still waiting.
func hfResolveHostMarInTx(ctx context.Context, tx *hfTx, playerID int64, body hfResolveHostMarBody) ([]int64, error) {
	plan, state, q := tx.plan, tx.state, tx.deps.Q
	if acts, err := actsForPreparer(ctx, q, plan, playerID); err != nil || !acts {
		return nil, lookupErr(ctx, err,
			http.StatusForbidden,
			"only the plan's preparer (or a demand's perform-steps winner) can do this",
		)
	}
	if err := tx.requireResolving("the event is over"); err != nil {
		return nil, err
	}
	if err := hfRefusePaused(ctx, q, state); err != nil {
		return nil, err
	}
	roster, err := hfRoster(ctx, q, plan.GameID)
	if err != nil {
		return nil, fmt.Errorf("could not load roster: %w", err)
	}
	if err := hfRefuseActiveRoll(state, roster, playerID); err != nil {
		return nil, err
	}
	if !slices.Contains(state.UnchosenHostMars, body.InsisterID) {
		return nil, httpErr(http.StatusConflict, "no insistence from that guest is waiting on your choice")
	}

	// A break_self the host's main character cannot take (none left, or nothing
	// left to tear) is refused with its reason, so the host picks another mar.
	// It is never passed: a passed mar would let the host skip one a guest
	// insisted on. A blank main character is breakable (D3), so it goes ahead.
	if body.MarOption == gamepkg.FestivityMarBreakSelf {
		reason, herr := hfBreakSelfRefusal(ctx, q, plan.GameID, plan.PreparerID)
		if herr != nil {
			return nil, fmt.Errorf("could not inspect host main character: %w", herr)
		}
		if err := hfReasonErr(reason); err != nil {
			return nil, err
		}
	}

	// The host is the actor and supplies the specifics themselves.
	if err := hfApplyOption(ctx, tx.deps, plan, &tx.resData, festivityOptionInput{
		ActingPlayerID: plan.PreparerID,
		AuthorID:       playerID,
		Choice:         body.MarOption,
		RumorText:      body.RumorText,
		AssetID:        body.AssetID,
		MarginaliaID:   body.MarginaliaID,
	}); err != nil {
		return nil, httpErr(http.StatusBadRequest, err.Error())
	}
	hfSettleHostMar(ctx, tx.deps, plan, state, body.InsisterID, body.MarOption)

	if err := tx.save(ctx); err != nil {
		return nil, fmt.Errorf("could not save resolved mar: %w", err)
	}
	return slices.Clone(state.UnchosenHostMars), nil
}

// ── host-choice ──────────────────────────────────────────────────────────────

// The host spends one of their earned extra makes. These are the host's spoils
// (one for hosting, one per guest who marred or opted out), not debts owed to
// any particular guest — so there is no target to name for most options; the
// route just checks the host still has makes remaining and applies the option to
// the host themself. The one exception is challenge_duel, which names the guest
// being called out (target_player_id) and opens the same challenge a rolling
// guest's make would.
//

func hfHostChoiceHandler(deps *PlanDeps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		// No status check here: hfHostChoiceInTx makes it, after the step's.
		plan, player, ok := requirePlanAccess(w, r, deps.Q)
		if !ok || !requirePlanType(w, plan, model.PlanHostFestivity) {
			return
		}
		// Taking a host make is the host's (preparer's) resolution step, so a Make
		// Demands perform_steps winner may drive it in their stead (locking the host
		// out). The make's effects still land on the host — hfApplyOption is passed
		// plan.PreparerID below, not the caller. Checked here for the early refusal
		// and again on the locked row.
		if !requireResolutionActor(w, r.Context(), deps.Q, plan, player.ID) {
			return
		}
		var body hfHostChoiceBody
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			respondErr(w, http.StatusBadRequest, "invalid JSON")
			return
		}
		if !gamepkg.IsValidFestivityMakeOption(body.Choice) {
			respondErr(w, http.StatusBadRequest, "invalid make option for festivity")
			return
		}
		notes, ok := textField(w, "preparation_notes", body.Notes, maxNarrativeLen)
		if !ok {
			return
		}
		body.Notes = notes

		ctx := r.Context()
		var out hfHostChose
		err := hfRunLocked(ctx, deps, plan.ID, func(tx *hfTx) error {
			var inErr error
			out, inErr = hfHostChoiceInTx(ctx, tx, player.ID, body)
			return inErr
		})
		if err != nil {
			respondHTTPErr(w, r, err)
			return
		}
		if out.challenge != nil {
			hfAnnounceChallenge(ctx, deps, plan, out.challenge)
			respond(w, http.StatusCreated, map[string]any{
				"plan_id":         plan.ID,
				"choice":          gamepkg.FestivityMakeChallengeDuel,
				"challenger_id":   plan.PreparerID,
				"target_id":       out.challenge.targetID,
				"must_accept":     out.challenge.mustAccept,
				"makes_remaining": out.makesRemaining,
				"done":            out.makesTaken,
			})
			return
		}
		broadcastEvent(ctx, deps.Manager, plan.GameID, model.EventFestivityHostChose, model.FestivityHostChosePayload{
			PlanID: plan.ID, Choice: body.Choice,
		})
		broadcastRowState(ctx, deps.Q, deps.Manager, plan.GameID)
		respond(w, http.StatusOK, map[string]any{
			"plan_id": plan.ID, "choice": body.Choice,
			"makes_remaining": out.makesRemaining, "done": out.makesTaken,
		})
	}
}

type hfHostChoiceBody struct {
	Choice         string   `json:"choice"`
	RumorText      string   `json:"rumor_text"`
	PeerName       string   `json:"peer_name"`
	PeerMarginalia []string `json:"peer_marginalia"`
	AssetID        int64    `json:"asset_id"`
	DraftID        string   `json:"draft_id"`
	TargetPlayerID int64    `json:"target_player_id"`
	DuelType       string   `json:"duel_type"`
	Notes          string   `json:"preparation_notes"`
	Step           *int     `json:"step"`
}

// hfHostChose is what a committed host-choice leaves for the response: the makes
// the host has left and, for a challenge_duel, the challenge to announce.
type hfHostChose struct {
	makesRemaining int
	makesTaken     int
	challenge      *hfChallengeOpened
}

// hfHostChoiceInTx is host-choice's transaction (tx is on it, plan locked): the
// "makes left" count is read on the locked row, so a double tap on the host's last
// make spends it once; the option's effect and the spent make commit together.
func hfHostChoiceInTx(ctx context.Context, tx *hfTx, playerID int64, body hfHostChoiceBody) (hfHostChose, error) {
	plan, state, q := tx.plan, tx.state, tx.deps.Q
	if acts, err := actsForPreparer(ctx, q, plan, playerID); err != nil || !acts {
		return hfHostChose{}, lookupErr(ctx, err,
			http.StatusForbidden,
			"only the plan's preparer (or a demand's perform-steps winner) can do this",
		)
	}
	// The festivity keeps no words of a make to compare, so a step already passed is
	// always refused (move_step.go). Only the host's own makes are counted.
	if _, err := stepLanded(body.Step, len(state.HostMakesTaken), nil); err != nil {
		return hfHostChose{}, err
	}
	if err := tx.requireResolving(errPlanNotResolving.Msg); err != nil {
		return hfHostChose{}, err
	}
	if err := hfRefusePaused(ctx, q, state); err != nil {
		return hfHostChose{}, err
	}
	roster, err := hfRoster(ctx, q, plan.GameID)
	if err != nil {
		return hfHostChose{}, fmt.Errorf("could not load roster: %w", err)
	}
	if err := hfRefuseActiveRoll(state, roster, playerID); err != nil {
		return hfHostChose{}, err
	}
	if state.RemainingHostMakes(roster) <= 0 {
		return hfHostChose{}, httpErr(http.StatusConflict, "the host has no extra makes left to take")
	}

	if body.Choice == gamepkg.FestivityMakeChallengeDuel {
		opened, err := hfHostChallengeDuelInTx(ctx, tx, roster, body.TargetPlayerID, body.DuelType, body.Notes)
		if err != nil {
			return hfHostChose{}, err
		}
		return hfHostChose{
			makesRemaining: state.RemainingHostMakes(roster), makesTaken: len(state.HostMakesTaken),
			challenge: opened,
		}, nil
	}

	// The make benefits the HOST: host-choice is make-only, so no marginalia
	// asset-tear (break is a mar option) — MarginaliaID stays 0. peer_marginalia
	// is only consumed by the introduce_peer option.
	if err := hfApplyOption(ctx, tx.deps, plan, &tx.resData, festivityOptionInput{
		ActingPlayerID: plan.PreparerID,
		AuthorID:       playerID,
		Choice:         body.Choice,
		RumorText:      body.RumorText,
		PeerName:       body.PeerName,
		PeerMarginalia: body.PeerMarginalia,
		AssetID:        body.AssetID,
		DraftID:        body.DraftID,
		IsMake:         true,
	}); err != nil {
		return hfHostChose{}, httpErr(http.StatusBadRequest, err.Error())
	}
	state.HostMakesTaken = append(state.HostMakesTaken, body.Choice)

	if err := tx.save(ctx); err != nil {
		return hfHostChose{}, fmt.Errorf("could not save host make: %w", err)
	}
	return hfHostChose{makesRemaining: state.RemainingHostMakes(roster), makesTaken: len(state.HostMakesTaken)}, nil
}

// hfHostChallengeDuelInTx is the host spending an earned make on challenge_duel. The
// host is the challenger (the nested Propose Duel is theirs, even when a
// perform_steps winner chose the target for them) and, like a guest's, the make
// is spent whether or not the target accepts. The caller has already checked, on
// the locked row, that the host has a make left and that no roll-and-choice or
// challenge is in flight.
func hfHostChallengeDuelInTx(
	ctx context.Context,
	tx *hfTx,
	roster []int64,
	targetID int64,
	duelType, notes string,
) (*hfChallengeOpened, error) {
	plan, state := tx.plan, tx.state
	if targetID == 0 {
		return nil, httpErr(http.StatusBadRequest, "target_player_id required")
	}
	if targetID == plan.PreparerID {
		return nil, httpErr(http.StatusBadRequest, "cannot duel yourself")
	}
	if !slices.Contains(roster, targetID) {
		return nil, httpErr(http.StatusBadRequest, "challenge target must be a guest")
	}
	if msg := hfChallengeTermsError(duelType, notes); msg != "" {
		return nil, httpErr(http.StatusBadRequest, msg)
	}
	// Both duellists stake, so a challenge with a stakeless side stalls for good.
	if err := hfRefuseChallenge(ctx, tx.deps.Q, plan, plan.PreparerID, targetID); err != nil {
		return nil, err
	}
	state.HostMakesTaken = append(state.HostMakesTaken, gamepkg.FestivityMakeChallengeDuel)
	return hfOpenChallengeInTx(ctx, tx, plan.PreparerID, targetID, duelType, notes)
}

// hfNestedDuelInProgress reports whether a duel spawned from this festivity is
// still unresolved. A finished duel's id is cleared from state as a side effect
// (the caller persists it with its own write), so a spent duel never blocks the
// next challenge or roll.
func hfNestedDuelInProgress(ctx context.Context, q *dbgen.Queries, state *gamepkg.FestivityResolutionData) bool {
	if state.PendingDuelPlanID == nil {
		return false
	}
	if dp, err := q.GetPlanByID(ctx, *state.PendingDuelPlanID); err == nil && dp.Status != model.PlanResolved {
		return true
	}
	state.PendingDuelPlanID = nil
	return false
}

// hfChallengeTermsError is the check on a challenge's terms, the duel's type
// and place. The challenger names both as a Propose Duel's preparation does
// (the make skips the delay, not the preparation; RULINGS, Host Festivity,
// 2026-11-26), so it uses the same checks and wording.
func hfChallengeTermsError(duelType, place string) string {
	if msg := pduelDuelTypeError(duelType); msg != "" {
		return msg
	}
	return pduelPlaceError(place)
}

// hfStampDuelType records the challenger's duel type on a spawned Propose Duel
// (an empty type leaves it as Propose Duel prepares it) and returns the plan as
// stored, so its prepared line and heading see the type.
func hfStampDuelType(ctx context.Context, q *dbgen.Queries, duelPlan dbgen.Plan, duelType string) (dbgen.Plan, error) {
	if duelType == "" {
		return duelPlan, nil
	}
	duelRes := loadResolutionData(duelPlan.ResolutionData)
	duelRes.EnsureDuel().DuelType = duelType
	if err := saveResolutionData(ctx, q, duelPlan.ID, duelRes); err != nil {
		return duelPlan, err
	}
	return q.GetPlanByID(ctx, duelPlan.ID)
}

// hfChallengeOpened is what an opened challenge leaves to announce once its
// transaction has committed.
type hfChallengeOpened struct {
	challengerID, targetID int64
	mustAccept             bool
}

// hfOpenChallengeInTx records a duel challenge awaiting the target's response —
// pausing every other festivity action until they accept or decline — then
// persists it and logs it. The caller has already recorded the challenger's spent
// make (a guest's choice or a host make), which is spent whatever the target
// answers. The terms are checked by the caller (hfChallengeTermsError) before any
// state changes. The announcement waits for the commit (hfAnnounceChallenge).
func hfOpenChallengeInTx(
	ctx context.Context,
	tx *hfTx,
	challengerID, targetID int64,
	duelType, notes string,
) (*hfChallengeOpened, error) {
	state := tx.state
	state.PendingChallenge = &gamepkg.PendingChallenge{
		ChallengerID: challengerID,
		TargetID:     targetID,
		DuelType:     duelType,
		Notes:        notes,
	}
	if err := tx.save(ctx); err != nil {
		return nil, fmt.Errorf("could not save challenge state: %w", err)
	}
	hfLog(ctx, tx.deps, tx.plan, model.SeverityImportant, fmt.Sprintf(
		"%s threw down a challenge across the hall, calling out %s to a duel.",
		demandActor(ctx, tx.deps.Q, tx.plan, challengerID),
		playerDisplayName(ctx, tx.deps.Q, targetID)))
	return &hfChallengeOpened{
		challengerID: challengerID, targetID: targetID, mustAccept: state.HasAcceptDuels(targetID),
	}, nil
}

// hfAnnounceChallenge tells the table a challenge was issued, after the
// transaction that recorded it has committed.
func hfAnnounceChallenge(ctx context.Context, deps *PlanDeps, plan *dbgen.Plan, c *hfChallengeOpened) {
	broadcastEvent(ctx,
		deps.Manager,
		plan.GameID,
		model.EventFestivityChallengeIssued,
		model.FestivityChallengeIssuedPayload{
			PlanID:       plan.ID,
			ChallengerID: c.challengerID,
			TargetID:     c.targetID,
			MustAccept:   c.mustAccept,
		},
	)
	broadcastRowState(ctx, deps.Q, deps.Manager, plan.GameID)
}

// hfSpendChallengeMake records a guest's make as challenge_duel, once. The make
// is spent when the challenge is issued, whatever the target answers, and an
// earlier record is left as it is.
func hfSpendChallengeMake(state *gamepkg.FestivityResolutionData, playerID int64) {
	ck := strconv.FormatInt(playerID, 10)
	if state.Outcomes == nil {
		state.Outcomes = map[string]string{}
	}
	if state.GuestMakes == nil {
		state.GuestMakes = map[string]string{}
	}
	if _, already := state.GuestMakes[ck]; already {
		return
	}
	state.Outcomes[ck] = gamepkg.FestivityOutcomeMake
	state.GuestMakes[ck] = gamepkg.FestivityMakeChallengeDuel
	state.GuestIOUs = append(state.GuestIOUs, playerID)
}

// ── challenge-duel ───────────────────────────────────────────────────────────

// A guest who rolled make uses this route (instead of guest-choice) to invoke
// the challenge_duel option. (The host spends an earned make on a duel through
// host-choice instead — see hfHostChallengeDuelInTx.) The target is anyone in the guest list — they may
// accept or decline via /respond-challenge. Targets who have taken the
// accept_duels mar cannot decline (the UI should disable that option). The
// challenger's make is spent on challenge_duel regardless of the target's
// response. All festivity game actions pause while PendingChallenge is set.
func hfChallengeDuelHandler(deps *PlanDeps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		plan, player, ok := requirePlanForExtraRoute(w, r, deps.Q, model.PlanHostFestivity)
		if !ok {
			return
		}
		var body struct {
			TargetPlayerID int64  `json:"target_player_id"`
			DuelType       string `json:"duel_type"`
			Notes          string `json:"preparation_notes"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.TargetPlayerID == 0 {
			respondErr(w, http.StatusBadRequest, "target_player_id required")
			return
		}
		notes, ok := textField(w, "preparation_notes", body.Notes, maxNarrativeLen)
		if !ok {
			return
		}
		body.Notes = notes
		if body.TargetPlayerID == player.ID {
			respondErr(w, http.StatusBadRequest, "cannot duel yourself")
			return
		}

		ctx := r.Context()
		var opened *hfChallengeOpened
		err := hfRunLocked(ctx, deps, plan.ID, func(tx *hfTx) error {
			var inErr error
			opened, inErr = hfChallengeDuelInTx(ctx, tx, player.ID, body.TargetPlayerID, body.DuelType, body.Notes)
			return inErr
		})
		if err != nil {
			respondHTTPErr(w, r, err)
			return
		}
		hfAnnounceChallenge(ctx, deps, plan, opened)
		respond(w, http.StatusCreated, map[string]any{
			"plan_id":       plan.ID,
			"challenger_id": player.ID,
			"target_id":     body.TargetPlayerID,
			"must_accept":   opened.mustAccept,
		})
	}
}

// hfChallengeDuelInTx is challenge-duel's transaction (tx is on it, plan locked):
// the guest's resolved roll, the pause, the stakes and the spent make are all read
// on the locked row, and the challenge is recorded with the make it spends.
func hfChallengeDuelInTx(
	ctx context.Context, tx *hfTx, playerID, targetID int64, duelType, notes string,
) (*hfChallengeOpened, error) {
	plan, state, q := tx.plan, tx.state, tx.deps.Q
	if err := tx.requireResolving("the festivity is over"); err != nil {
		return nil, err
	}
	// The challenger is a guest by construction (every player attends); the
	// target just has to be a real player at the table.
	roster, err := hfRoster(ctx, q, plan.GameID)
	if err != nil {
		return nil, fmt.Errorf("could not load roster: %w", err)
	}
	// The challenger concluding their own roll-and-choice is exempt; a
	// different guest mid-roll-and-choice blocks this.
	if err := hfRefuseActiveRoll(state, roster, playerID); err != nil {
		return nil, err
	}
	if err := hfRefuseMarOwed(state, roster, playerID); err != nil {
		return nil, err
	}
	if !slices.Contains(roster, targetID) {
		return nil, httpErr(http.StatusBadRequest, "challenge target must be a guest")
	}
	// Caller must have rolled a make and not yet spent it. A guest reaches
	// challenge_duel mid roll-and-choice: their roll has resolved to make, but
	// state.Outcomes[ck] is only written once the make is spent (here, or via
	// guest-choice). So an existing Outcomes entry means they have already
	// acted; otherwise the authority for "rolled make" is the resolved roll.
	ck := strconv.FormatInt(playerID, 10)
	if _, acted := state.Outcomes[ck]; acted {
		return nil, httpErr(http.StatusConflict, "you have already submitted your choice")
	}
	rollID, ok := state.GuestRollIDs[ck]
	if !ok {
		return nil, httpErr(http.StatusForbidden, "challenge_duel requires rolling a make")
	}
	roll, err := q.GetDiceRollByID(ctx, rollID)
	if err != nil {
		return nil, fmt.Errorf("could not load roll: %w", err)
	}
	if roll.Outcome == nil {
		return nil, httpErr(http.StatusConflict, "your roll has not resolved yet")
	}
	if *roll.Outcome != makeOutcome {
		return nil, httpErr(http.StatusForbidden, "challenge_duel requires rolling a make")
	}
	if err := hfRefusePaused(ctx, q, state); err != nil {
		return nil, err
	}
	if msg := hfChallengeTermsError(duelType, notes); msg != "" {
		return nil, httpErr(http.StatusBadRequest, msg)
	}
	// Both duellists stake: refuse a challenger or target with nothing to stake
	// (a stale picker can send this after the target lost their last peer).
	if err := hfRefuseChallenge(ctx, q, plan, playerID, targetID); err != nil {
		return nil, err
	}

	// Record the challenger's make pick up front: challenge_duel is spent
	// whether or not the target accepts (per house rule).
	hfSpendChallengeMake(state, playerID)
	return hfOpenChallengeInTx(ctx, tx, playerID, targetID, duelType, notes)
}

// ── respond-challenge ────────────────────────────────────────────────────────

// hfChallengeResponse is what a committed respond-challenge leaves to announce:
// a decline, or the duel an accept spawned.
type hfChallengeResponse struct {
	challengerID int64
	duelPlan     *dbgen.Plan // nil for a decline
}

// Body: {"accept": true|false, "challenger_id": N}. Only the challenge's target may call. The
// challenger is who the page showed (absent from an older tab), so a late tap doesn't answer
// someone else's challenge. A second one from the same player is not told apart.
// Decline is refused if the target has the accept_duels mar.
func hfRespondChallengeHandler(deps *PlanDeps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		plan, player, ok := requirePlanForExtraRoute(w, r, deps.Q, model.PlanHostFestivity)
		if !ok {
			return
		}
		var body struct {
			Accept       bool   `json:"accept"`
			ChallengerID *int64 `json:"challenger_id"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			respondErr(w, http.StatusBadRequest, "invalid JSON")
			return
		}

		ctx := r.Context()
		var resp hfChallengeResponse
		err := hfRunLocked(ctx, deps, plan.ID, func(tx *hfTx) error {
			var inErr error
			resp, inErr = hfRespondChallengeInTx(ctx, tx, player.ID, body.Accept, body.ChallengerID)
			return inErr
		})
		if err != nil {
			respondHTTPErr(w, r, err)
			return
		}

		if resp.duelPlan == nil {
			broadcastEvent(ctx,
				deps.Manager,
				plan.GameID,
				model.EventFestivityChallengeDeclined,
				model.FestivityChallengeDeclinedPayload{
					PlanID: plan.ID, ChallengerID: resp.challengerID, TargetID: player.ID,
				},
			)
			broadcastRowState(ctx, deps.Q, deps.Manager, plan.GameID)
			respond(w, http.StatusOK, map[string]any{"plan_id": plan.ID, "accepted": false})
			return
		}
		if h, ok := deps.Manager.Get(plan.GameID); ok {
			h.SendEvent(ctx, model.EventFestivityDuelTriggered, model.FestivityDuelTriggeredPayload{
				PlanID: plan.ID, DuelPlanID: resp.duelPlan.ID,
			})
			h.SendEvent(ctx, model.EventPlanResolving, model.PlanPayload{Plan: *resp.duelPlan})
		}
		broadcastRowState(ctx, deps.Q, deps.Manager, plan.GameID)
		respond(w, http.StatusCreated, map[string]any{
			"plan_id": plan.ID, "duel_plan_id": resp.duelPlan.ID, "accepted": true,
		})
	}
}

// hfRespondChallengeInTx is respond-challenge's transaction (tx is on it, plan
// locked). The pending challenge is read on the locked row, so a double tap on
// Accept finds it gone the second time. An accept creates the nested Propose Duel
// (plan row, prepared post, status, setup) in the same transaction as the
// festivity's pause on it, so a failure can't leave a duel the festivity does not
// know about, or a pause on a duel that does not exist.
func hfRespondChallengeInTx(
	ctx context.Context, tx *hfTx, playerID int64, accept bool, shown *int64,
) (hfChallengeResponse, error) {
	plan, state, q := tx.plan, tx.state, tx.deps.Q
	if err := tx.requireResolving("the festivity is over"); err != nil {
		return hfChallengeResponse{}, err
	}
	pc := state.PendingChallenge
	if pc == nil || (shown != nil && *shown != pc.ChallengerID) {
		return hfChallengeResponse{}, httpErr(http.StatusConflict, "no challenge is awaiting a response")
	}
	if playerID != pc.TargetID {
		return hfChallengeResponse{}, httpErr(http.StatusForbidden, "only the challenged player may respond")
	}
	if !accept && state.HasAcceptDuels(playerID) {
		return hfChallengeResponse{}, httpErr(http.StatusConflict,
			"you have taken the accept_duels mar and cannot decline")
	}
	challengerID := pc.ChallengerID

	if !accept {
		// Challenger's make is already spent; just clear the challenge.
		state.PendingChallenge = nil
		if err := tx.save(ctx); err != nil {
			return hfChallengeResponse{}, fmt.Errorf("could not save decline: %w", err)
		}
		hfLog(ctx, tx.deps, plan, model.SeverityDefault, fmt.Sprintf(
			"%s waved off %s's challenge, and the moment passed.",
			playerDisplayName(ctx, q, playerID),
			playerDisplayName(ctx, q, challengerID)))
		return hfChallengeResponse{challengerID: challengerID}, nil
	}

	// Accept: spawn the nested duel plan and advance it to resolving.
	game, err := q.GetGameByID(ctx, plan.GameID)
	if err != nil {
		return hfChallengeResponse{}, fmt.Errorf("could not load game: %w", err)
	}
	notes := pc.Notes
	if notes == "" {
		notes = "Duel triggered by festivity"
	}
	duelPlan, err := q.CreatePlan(ctx, dbgen.CreatePlanParams{
		GameID:           plan.GameID,
		PlanType:         model.PlanProposeDuel,
		Category:         model.CategoryEsteem,
		PreparerID:       challengerID,
		TargetPlayerID:   &playerID,
		RowNumber:        new(game.CurrentRow),
		RowOrder:         0,
		PreparedAtRow:    game.CurrentRow,
		PreparationNotes: &notes,
	})
	if err != nil {
		return hfChallengeResponse{}, fmt.Errorf("could not create nested duel: %w", err)
	}
	// The challenger's type goes on the duel before its prepared line is
	// posted, so the line and the duel's heading name it ("a duel of arms").
	duelPlan, err = hfStampDuelType(ctx, q, duelPlan, pc.DuelType)
	if err != nil {
		return hfChallengeResponse{}, fmt.Errorf("could not save nested duel type: %w", err)
	}
	hfLog(ctx, tx.deps, plan, model.SeverityImportant, fmt.Sprintf(
		"%s took up %s's challenge — steel will settle it.",
		playerDisplayName(ctx, q, playerID),
		playerDisplayName(ctx, q, challengerID)))
	// The nested duel is created directly (not via PreparePlan), so emit its
	// "prepared" post by hand — otherwise the spawned duel would surface in
	// the log only at resolution, with no opening beat.
	EmitPlanPrepared(ctx, q, tx.deps.Manager, duelPlan)
	if err := setPlanStatus(ctx, q, dbgen.SetPlanStatusParams{
		ID: duelPlan.ID, Status: model.PlanResolving,
	}); err != nil {
		return hfChallengeResponse{}, fmt.Errorf("could not resolve nested duel: %w", err)
	}
	// The duel starts here, not through PlanResolution, so it posts its own
	// "is resolving" line: the Public Record's tap for it jumps to that post.
	duelPlan.Status = model.PlanResolving
	EmitPlanResolving(ctx, q, tx.deps.Manager, duelPlan)
	if h, ok := GetHandler(model.PlanProposeDuel); ok {
		refreshed, _ := q.GetPlanByID(ctx, duelPlan.ID)
		if _, err := h.OnResolve(ctx, tx.deps, &refreshed); err != nil {
			return hfChallengeResponse{}, fmt.Errorf("duel setup failed: %w", err)
		}
	}

	state.PendingChallenge = nil
	state.PendingDuelPlanID = &duelPlan.ID
	if err := tx.save(ctx); err != nil {
		return hfChallengeResponse{}, fmt.Errorf("could not save accept: %w", err)
	}
	return hfChallengeResponse{challengerID: challengerID, duelPlan: &duelPlan}, nil
}
