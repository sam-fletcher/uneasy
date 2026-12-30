package handler

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"

	dbgen "uneasy/db/gen"
	gamepkg "uneasy/game"
	"uneasy/model"
)

// ── Bout Declare ──────────────────────────────────────────────────────────────

// pduelBoutDeclareHandler: POST /api/plans/:planId/bout-declare
// Body: {"stake_id": N, "declaration": "high"|"low"}
// Only the player with initiative (the current declarer) may call this.
// Starts a new bout; the responder then completes it via bout-respond.
func pduelBoutDeclareHandler(deps *PlanDeps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		plan, player, ok := requirePlanForExtraRoute(w, r, deps.Q, model.PlanProposeDuel)
		if !ok {
			return
		}
		// The bouts come BEFORE the duel's roll (the book resolves the duel "as
		// though each player rolled dice they won in the bouts", p.60), and a Make
		// Demands perform_steps win is post-roll only, so the preparer plays them
		// and the winner has no seat here [owner, 2026-11-26; RULINGS, Make
		// Demands]. The winner's choices start once the roll resolves (make-choice).
		if !pduelIsParticipant(plan, player.ID) {
			respondErr(w, http.StatusForbidden, "only the duellists may declare bouts")
			return
		}
		seat := player.ID

		var body struct {
			StakeID     int64  `json:"stake_id"`
			Declaration string `json:"declaration"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			respondErr(w, http.StatusBadRequest, "invalid JSON")
			return
		}
		if body.Declaration != string(gamepkg.DeclHigh) && body.Declaration != string(gamepkg.DeclLow) {
			respondErr(w, http.StatusBadRequest, "declaration must be 'high' or 'low'")
			return
		}

		ctx := r.Context()
		// The bout row and the counter that numbers the next one are one step, under
		// the plan's row lock. Saved apart, a bout-respond that read the plan between
		// the two writes put the old counter back, and the next declare numbered a bout
		// that already existed (a 500 on the bout number's unique key); and two declares
		// at once both passed the "no bout in progress" check. Everything the checks read
		// is read under the lock.
		var declared pduelDeclared
		err := deps.InTx(ctx, func(tx *PlanDeps) error {
			var inErr error
			declared, inErr = pduelDeclareInTx(ctx, tx.Q, plan.ID, seat, body.StakeID, body.Declaration)
			return inErr
		})
		if err != nil {
			respondHTTPErr(w, r, err)
			return
		}
		boutNumber, stake := declared.boutNumber, declared.stake

		// The responder needs a duel event to refetch the bout list and render
		// the respond UI; broadcastRowState alone won't refresh their panel.
		// The call itself travels with it: the responder is choosing an answer
		// to it, so "which stake, high or low" is the one thing they must see.
		broadcastEvent(ctx, deps.Manager, plan.GameID, model.EventDuelBoutDeclared, model.DuelBoutDeclaredPayload{
			PlanID:          plan.ID,
			BoutNumber:      boutNumber,
			DeclarerID:      seat,
			DeclarerStakeID: body.StakeID,
			Declaration:     body.Declaration,
			ResponderID:     pduelOpponentID(plan, seat),
			View:            duelStateForTable(ctx, deps.Q, plan.ID),
		})
		// The declaration is spoken aloud at the table (rules: "Player with
		// initiative selects a staked asset and declares 'high' or 'low'"), so
		// it belongs in the shared record alongside the bout's resolution. The
		// declarer is named as the bout row records them.
		pduelLog(ctx, deps, plan, model.SeverityDefault, fmt.Sprintf(
			"Bout %d — %s opens with %s, calling %s. %s must answer.",
			boutNumber, playerDisplayName(ctx, deps.Q, seat),
			assetDisplayName(ctx, deps.Q, stake.AssetID), body.Declaration,
			playerDisplayName(ctx, deps.Q, pduelOpponentID(plan, seat))))
		broadcastRowState(ctx, deps.Q, deps.Manager, plan.GameID)
		respond(w, http.StatusOK, map[string]any{
			"plan_id":     plan.ID,
			"bout_number": boutNumber,
			"responder":   pduelOpponentID(plan, seat),
		})
	}
}

// pduelDeclared is what a committed declare leaves for the announcement.
type pduelDeclared struct {
	boutNumber int16
	stake      dbgen.DuelStakedAsset
}

// pduelDeclareInTx is bout-declare's transaction (q is on it): lock the plan, check
// the declare is still allowed on the row as it now stands, then create the bout and
// save the counter. A refusal comes back as an *httpError, which rolls back.
func pduelDeclareInTx(
	ctx context.Context, q *dbgen.Queries, planID, seat, stakeID int64, declaration string,
) (pduelDeclared, error) {
	plan, err := q.LockPlanForUpdate(ctx, planID)
	if err != nil {
		return pduelDeclared{}, fmt.Errorf("lock plan: %w", err)
	}
	if plan.Status != model.PlanResolving {
		return pduelDeclared{}, httpErr(http.StatusConflict, "plan is not in resolving status")
	}
	resData := loadResolutionData(plan.ResolutionData)
	state := resData.EnsureDuel()
	if state.Phase != duelPhaseBouts {
		return pduelDeclared{}, httpErr(http.StatusConflict, "bout-declare is only allowed in 'bouts' phase")
	}
	if state.InitiativePlayerID == nil || *state.InitiativePlayerID != seat {
		return pduelDeclared{}, httpErr(http.StatusForbidden, "only the player with initiative may declare")
	}

	// Ensure no unresolved bout exists.
	latest, latestErr := q.GetLatestDuelBout(ctx, plan.ID)
	if latestErr == nil && !latest.ResolvedAt.Valid {
		return pduelDeclared{}, httpErr(http.StatusConflict,
			"a bout is already in progress — responder must respond first")
	}

	stake, err := q.GetDuelStake(ctx, stakeID)
	if err != nil {
		return pduelDeclared{}, lookupErr(ctx, err, http.StatusNotFound, "stake not found")
	}
	if stake.PlanID != plan.ID || stake.PlayerID != seat {
		return pduelDeclared{}, httpErr(http.StatusForbidden, "that stake is not yours")
	}
	if stake.IsResolved {
		return pduelDeclared{}, httpErr(http.StatusConflict, "that stake has already been resolved")
	}

	boutNumber := state.CurrentBout + 1
	if _, err = q.CreateDuelBout(ctx, dbgen.CreateDuelBoutParams{
		PlanID:          plan.ID,
		BoutNumber:      boutNumber,
		DeclarerID:      seat,
		DeclarerStakeID: stakeID,
		ResponderID:     pduelOpponentID(&plan, seat),
		Declaration:     &declaration,
		DeclarerDie:     &stake.HiddenDie,
	}); err != nil {
		return pduelDeclared{}, fmt.Errorf("could not create bout: %w", err)
	}
	state.CurrentBout = boutNumber
	if err := saveResolutionData(ctx, q, plan.ID, resData); err != nil {
		return pduelDeclared{}, fmt.Errorf("could not save bout state: %w", err)
	}
	return pduelDeclared{boutNumber: boutNumber, stake: stake}, nil
}

// ── Bout Respond ──────────────────────────────────────────────────────────────

// pduelBoutRespondHandler: POST /api/plans/:planId/bout-respond
// Body: {"stake_id": N}
// The responder picks their stake. Server compares dice (via game.ResolveBout),
// records the outcome, swaps initiative, and — if this was the final bout —
// creates the standard dice roll with accumulated dice pre-assigned.
//
// The writes are one transaction under the plan's row lock (pduelRespondInTx), the last
// bout's roll and what its outcome does to the duel (the claim it records by itself, the
// close) included: the bout is wholly done or not at all, and the retry is the bout
// itself. The events wait for the commit.
func pduelBoutRespondHandler(deps *PlanDeps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		plan, player, ok := requirePlanForExtraRoute(w, r, deps.Q, model.PlanProposeDuel)
		if !ok {
			return
		}
		// Bouts are the duellists' own, even under a perform_steps demand (see
		// pduelBoutDeclareHandler).
		if !pduelIsParticipant(plan, player.ID) {
			respondErr(w, http.StatusForbidden, "only the duellists may respond")
			return
		}
		seat := player.ID

		var body struct {
			StakeID int64 `json:"stake_id"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			respondErr(w, http.StatusBadRequest, "invalid JSON")
			return
		}

		ctx := r.Context()
		var res pduelResponded
		err := deps.InTx(ctx, func(tx *PlanDeps) error {
			var inErr error
			res, inErr = pduelRespondInTx(ctx, tx, plan.ID, seat, body.StakeID)
			return inErr
		})
		if err != nil {
			respondHTTPErr(w, r, err)
			return
		}
		latest, winnerPtr, outcome := res.latest, res.winner, res.outcome

		// Broadcast only now: the swapped initiative is saved, so a client that
		// refetches the plan on this event reads the new state, not the old.
		if h, ok := deps.Manager.Get(plan.GameID); ok {
			winID := int64(0)
			if winnerPtr != nil {
				winID = *winnerPtr
			}
			h.SendEvent(ctx, model.EventDuelBoutResolved, model.DuelBoutResolvedPayload{
				PlanID:       plan.ID,
				BoutNumber:   latest.BoutNumber,
				DeclarerID:   latest.DeclarerID,
				ResponderID:  latest.ResponderID,
				DeclarerDie:  res.declDie,
				ResponderDie: res.respDie,
				WinnerID:     winID,
				IsMatch:      outcome.Match,
				View:         duelStateForTable(ctx, deps.Q, plan.ID),
			})
		}

		// A duel nested in a festivity frees it once the duel's close has committed,
		// in a transaction of its own (runAfterResolved).
		if res.closed != nil {
			runAfterResolved(context.WithoutCancel(ctx), deps.Q, deps.Manager, *res.closed)
		}
		broadcastRowState(ctx, deps.Q, deps.Manager, plan.GameID)
		respond(w, http.StatusOK, map[string]any{
			"plan_id":        plan.ID,
			"bout":           latest.BoutNumber,
			"winner_id":      winnerPtr,
			"is_match":       outcome.Match,
			"bouts_complete": res.final != nil,
		})
	}
}

// pduelResponded is what a committed respond leaves for the announcements. final
// is set when this bout ended the duel: the roll is created and settled. closed is the
// duel itself when that roll's outcome closed it, for the hand-off after the commit.
type pduelResponded struct {
	plan    dbgen.Plan
	latest  dbgen.DuelBout
	declDie int16
	respDie int16
	outcome gamepkg.BoutOutcome
	winner  *int64
	final   *pduelFinalRoll
	closed  *dbgen.Plan
}

// pduelRespondInTx is bout-respond's transaction (tx is on it): lock the plan, check
// the respond is still allowed on the row as it now stands, record the bout and its
// stakes, swap initiative, post the bout's line, and either save the state or — on the
// last bout — create the final roll, settle it (settleRoll: the dice, the outcome
// applied to the duel, the close) and post the settled pools. A refusal or a failure
// anywhere comes back as an error, which rolls the whole bout back, final roll
// included, and the events it made are never sent: the retry is the bout.
//
//nolint:funlen // bout state machine (response/auto-advance/result)
func pduelRespondInTx(
	ctx context.Context, tx *PlanDeps, planID, seat, stakeID int64,
) (pduelResponded, error) {
	q := tx.Q
	plan, err := q.LockPlanForUpdate(ctx, planID)
	if err != nil {
		return pduelResponded{}, fmt.Errorf("lock plan: %w", err)
	}
	if plan.Status != model.PlanResolving {
		return pduelResponded{}, httpErr(http.StatusConflict, "plan is not in resolving status")
	}
	resData := loadResolutionData(plan.ResolutionData)
	state := resData.EnsureDuel()
	if state.Phase != duelPhaseBouts {
		return pduelResponded{}, httpErr(http.StatusConflict, "bout-respond is only allowed in 'bouts' phase")
	}

	latest, err := q.GetLatestDuelBout(ctx, plan.ID)
	if err != nil {
		return pduelResponded{}, lookupErr(ctx, err, http.StatusConflict, "no bout in progress")
	}
	if latest.ResolvedAt.Valid {
		return pduelResponded{}, httpErr(http.StatusConflict, "most recent bout is already resolved")
	}
	if latest.ResponderID != seat {
		return pduelResponded{}, httpErr(http.StatusForbidden, "you are not the responder for this bout")
	}

	respStake, err := q.GetDuelStake(ctx, stakeID)
	if err != nil {
		return pduelResponded{}, lookupErr(ctx, err, http.StatusNotFound, "stake not found")
	}
	if respStake.PlanID != plan.ID || respStake.PlayerID != seat {
		return pduelResponded{}, httpErr(http.StatusForbidden, "that stake is not yours")
	}
	if respStake.IsResolved {
		return pduelResponded{}, httpErr(http.StatusConflict, "that stake has already been resolved")
	}

	decSide := pduelSide(&plan, latest.DeclarerID)
	declDie := int16(0)
	if latest.DeclarerDie != nil {
		declDie = *latest.DeclarerDie
	}
	outcome, err := gamepkg.ResolveBout(
		decSide, gamepkg.Declaration(*latest.Declaration), declDie, respStake.HiddenDie,
	)
	if err != nil {
		return pduelResponded{}, fmt.Errorf("could not resolve bout: %w", err)
	}

	winnerPtr := gamepkg.BoutWinnerID(outcome, decSide, latest.DeclarerID, latest.ResponderID)

	if err = q.ResolveDuelBout(ctx, dbgen.ResolveDuelBoutParams{
		ID:               latest.ID,
		ResponderStakeID: &respStake.ID,
		ResponderDie:     &respStake.HiddenDie,
		WinnerID:         winnerPtr,
		IsMatch:          outcome.Match,
	}); err != nil {
		return pduelResponded{}, fmt.Errorf("could not resolve bout: %w", err)
	}

	// Mark both stakes resolved. Track is_winner per stake only when a
	// stake's die ended up in the winner's accumulated pool. A failed write now
	// aborts the whole transaction (it used to be ignored): the bout would otherwise
	// commit resolved with a stake still open.
	declarerIsWinner := winnerPtr != nil && *winnerPtr == latest.DeclarerID
	responderIsWinner := winnerPtr != nil && *winnerPtr == latest.ResponderID
	if err = q.SetDuelStakeResolved(ctx, dbgen.SetDuelStakeResolvedParams{
		ID: latest.DeclarerStakeID, IsWinner: &declarerIsWinner,
	}); err != nil {
		return pduelResponded{}, fmt.Errorf("could not resolve the declarer's stake: %w", err)
	}
	if err = q.SetDuelStakeResolved(ctx, dbgen.SetDuelStakeResolvedParams{
		ID: respStake.ID, IsWinner: &responderIsWinner,
	}); err != nil {
		return pduelResponded{}, fmt.Errorf("could not resolve the responder's stake: %w", err)
	}

	// Swap initiative to the other side.
	nextInit := pduelOpponentID(&plan, latest.DeclarerID)
	state.InitiativePlayerID = &nextInit

	// Check remaining stakes — the duel is over once either side runs out.
	prepLeft, err := q.CountUnresolvedDuelStakes(ctx, dbgen.CountUnresolvedDuelStakesParams{
		PlanID: plan.ID, PlayerID: plan.PreparerID,
	})
	if err != nil {
		return pduelResponded{}, fmt.Errorf("could not count stakes: %w", err)
	}
	var targLeft int64
	if plan.TargetPlayerID != nil {
		targLeft, err = q.CountUnresolvedDuelStakes(ctx, dbgen.CountUnresolvedDuelStakesParams{
			PlanID: plan.ID, PlayerID: *plan.TargetPlayerID,
		})
		if err != nil {
			return pduelResponded{}, fmt.Errorf("could not count stakes: %w", err)
		}
	}

	res := pduelResponded{
		plan: plan, latest: latest, declDie: declDie, respDie: respStake.HiddenDie,
		outcome: outcome, winner: winnerPtr,
	}
	boutsOver := prepLeft == 0 || targLeft == 0
	if boutsOver {
		// Bouts complete — create the standard roll with accumulated dice.
		res.final, err = pduelCreateFinalRoll(ctx, q, &plan, &resData, state)
		if err != nil {
			return pduelResponded{}, fmt.Errorf("could not create final roll: %w", err)
		}
	} else if err = saveResolutionData(ctx, q, plan.ID, resData); err != nil {
		return pduelResponded{}, fmt.Errorf("could not save state: %w", err)
	}
	pduelLogBoutResult(ctx, tx, &plan, &latest, res.respDie, outcome.Match, winnerPtr, boutsOver)
	if boutsOver {
		if res.closed, err = pduelSettleFinalRoll(ctx, tx, &plan, res.final); err != nil {
			return pduelResponded{}, fmt.Errorf("could not settle the final roll: %w", err)
		}
	}
	return res, nil
}

// pduelLogBoutResult narrates a resolved bout — both dice are public by now. A
// match sets the dice aside for the next bout's winner (p.60; see
// AccumulateDuelDice). On the final bout there is no next winner, so the line
// says the dice are lost rather than that "the stakes rise".
func pduelLogBoutResult(
	ctx context.Context,
	deps *PlanDeps,
	plan *dbgen.Plan,
	bout *dbgen.DuelBout,
	respDie int16,
	match bool,
	winnerPtr *int64,
	boutsOver bool,
) {
	declDie := int16(0)
	if bout.DeclarerDie != nil {
		declDie = *bout.DeclarerDie
	}
	declName := playerDisplayName(ctx, deps.Q, bout.DeclarerID)
	respName := playerDisplayName(ctx, deps.Q, bout.ResponderID)
	rolls := fmt.Sprintf("Bout %d: %s rolled %d, %s rolled %d", bout.BoutNumber, declName, declDie, respName, respDie)
	switch {
	case match && boutsOver:
		pduelLog(ctx, deps, plan, model.SeverityDefault,
			rolls+" — an even match, and with no bout left, nobody wins the dice.")
	case match:
		pduelLog(ctx, deps, plan, model.SeverityDefault, rolls+" — an even match. The stakes rise.")
	default:
		winName := declName
		if winnerPtr != nil && *winnerPtr == bout.ResponderID {
			winName = respName
		}
		pduelLog(ctx, deps, plan, model.SeverityDefault, rolls+fmt.Sprintf(" — %s takes the exchange.", winName))
	}
}

// pduelLogSettled announces the final roll's pools. When a tie on the final bout
// left dice unclaimed it says where they went, so a short pool isn't a mystery.
func pduelLogSettled(
	ctx context.Context, deps *PlanDeps, plan *dbgen.Plan, oppID int64, prepDice, targDice []int16, unclaimed int,
) {
	body := fmt.Sprintf(
		"The bouts are settled — %s carries %d dice into the final roll, %s carries %d.",
		playerDisplayName(ctx, deps.Q, plan.PreparerID), len(prepDice),
		playerDisplayName(ctx, deps.Q, oppID), len(targDice))
	if unclaimed > 0 {
		body += fmt.Sprintf(" The %d dice set aside by the final tie were won by nobody and drop out.", unclaimed)
	}
	pduelLog(ctx, deps, plan, model.SeverityImportant, body+" Now fate decides.")
}

// pduelFinalRoll is the duel's final roll as created inside the respond's
// transaction: the roll row and its pre-faced dice are saved and the duel is in its
// roll phase, but nothing has been announced or resolved.
type pduelFinalRoll struct {
	roll     dbgen.DiceRoll
	prepDice []int16
	targDice []int16
	views    []gamepkg.DuelBoutView
}

// pduelCreateFinalRoll accumulates winning dice by side and creates the
// plan's standard dice roll with dice pre-assigned, and saves the duel's roll
// phase. Preparer's accumulated dice become actor dice; target's accumulated
// dice become interference. It runs inside the respond's transaction (q is on it)
// and announces nothing: pduelSettleFinalRoll does that in the same transaction, and
// its events wait for the commit, so a rolled-back respond leaves no roll on the table.
func pduelCreateFinalRoll(
	ctx context.Context,
	q *dbgen.Queries,
	plan *dbgen.Plan,
	resData *ResolutionData,
	state *gamepkg.DuelResolutionData,
) (*pduelFinalRoll, error) {
	bouts, err := q.ListDuelBoutsByPlan(ctx, plan.ID)
	if err != nil {
		return nil, fmt.Errorf("list bouts: %w", err)
	}
	// Build the domain snapshot (chronological bout views) and let the pure
	// rule accumulate winning dice, including tied-bout carry-over. See
	// game.AccumulateDuelDice for the carry-over semantics.
	views := make([]gamepkg.DuelBoutView, 0, len(bouts))
	for _, bt := range bouts {
		var winnerIsPrep *bool
		if bt.WinnerID != nil {
			v := *bt.WinnerID == plan.PreparerID
			winnerIsPrep = &v
		}
		views = append(views, gamepkg.DuelBoutView{
			DeclarerDie:      bt.DeclarerDie,
			ResponderDie:     bt.ResponderDie,
			IsMatch:          bt.IsMatch,
			WinnerIsPreparer: winnerIsPrep,
		})
	}
	prepDice, targDice := gamepkg.AccumulateDuelDice(views)

	game, err := q.GetGameByID(ctx, plan.GameID)
	if err != nil {
		return nil, fmt.Errorf("load game: %w", err)
	}
	difficulty, err := pduelHandler{}.ComputeDifficulty(ctx, q, plan, resData)
	if err != nil {
		return nil, fmt.Errorf("compute difficulty: %w", err)
	}

	// Create the roll without the default 2 actor dice (createPlanRoll adds 2).
	// Here we create the roll row directly and add one die per accumulated face.
	rollRow, err := q.CreateDiceRoll(ctx, dbgen.CreateDiceRollParams{
		GameID:     game.ID,
		PlanID:     &plan.ID,
		RowNumber:  &game.CurrentRow,
		ActorID:    plan.PreparerID,
		Difficulty: difficulty,
		Stage:      "leverage",
	})
	if err != nil {
		return nil, fmt.Errorf("create roll: %w", err)
	}

	for _, face := range prepDice {
		die, err := q.CreateDiceRollDie(ctx, dbgen.CreateDiceRollDieParams{
			RollID: rollRow.ID, PlayerID: plan.PreparerID, IsInterference: false,
		})
		if err != nil {
			return nil, err
		}
		f := face
		if err := q.SetDieFace(ctx, dbgen.SetDieFaceParams{ID: die.ID, Face: &f}); err != nil {
			return nil, err
		}
	}
	for _, face := range targDice {
		oppID := plan.PreparerID
		if plan.TargetPlayerID != nil {
			oppID = *plan.TargetPlayerID
		}
		die, err := q.CreateDiceRollDie(ctx, dbgen.CreateDiceRollDieParams{
			RollID: rollRow.ID, PlayerID: oppID, IsInterference: true,
		})
		if err != nil {
			return nil, err
		}
		f := face
		if err := q.SetDieFace(ctx, dbgen.SetDieFaceParams{ID: die.ID, Face: &f}); err != nil {
			return nil, err
		}
	}

	state.Phase = duelPhaseRoll
	if err := saveResolutionData(ctx, q, plan.ID, *resData); err != nil {
		return nil, err
	}
	return &pduelFinalRoll{roll: rollRow, prepDice: prepDice, targDice: targDice, views: views}, nil
}

// pduelSettleFinalRoll is the duel's final roll, in the respond's transaction: log the
// settled dice, announce the new roll, and resolve it at once. It returns the duel if
// the roll's outcome closed it.
//
// Unlike a normal plan roll, the duel's final roll has no leverage window:
// the rules resolve it "using accumulated bout dice" with nothing else added
// ("Both leverage all staked assets" consumes the stakes afterwards in
// ApplyChoice — it does not add leverage dice here). Every die's face is
// already known from the bouts, so we announce roll.created (to mount the
// panel) and then settle the roll immediately. settleRoll preserves pre-set
// faces (see rollAndCancelDice) and lands the roll at stage='resolved', so
// players see the outcome in the standard dice panel with nothing to do. The
// events all wait for the commit, in the order made, so clients receive
// roll.created before roll.resolved.
func pduelSettleFinalRoll(
	ctx context.Context,
	tx *PlanDeps,
	plan *dbgen.Plan,
	fr *pduelFinalRoll,
) (*dbgen.Plan, error) {
	rollRow, prepDice, targDice, views := fr.roll, fr.prepDice, fr.targDice, fr.views
	oppID := plan.PreparerID
	if plan.TargetPlayerID != nil {
		oppID = *plan.TargetPlayerID
	}
	// Dice set aside by a tie on the final bout have no later winner to go to.
	pduelLogSettled(ctx, tx, plan, oppID, prepDice, targDice, gamepkg.UnclaimedDuelDice(views))

	if h, ok := tx.Manager.Get(plan.GameID); ok {
		h.SendEvent(ctx, model.EventRollCreated, model.RollCreatedPayload{Roll: rollRow})
		h.SendEvent(ctx, model.EventDuelBoutsComplete, model.DuelBoutsCompletePayload{
			PlanID:       plan.ID,
			PreparerDice: prepDice,
			OpponentDice: targDice,
			RollID:       rollRow.ID,
		})
	}

	// The take-stakes make-choice flow then reads the outcome (phase stays 'roll'
	// until ApplyChoice advances it to 'done').
	settled, err := settleRoll(ctx, tx, &rollRow)
	if err != nil {
		return nil, fmt.Errorf("resolve duel roll: %w", err)
	}
	return settled.closed, nil
}
