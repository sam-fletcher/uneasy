package handler

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"

	dbgen "uneasy/db/gen"
	gamepkg "uneasy/game"
	"uneasy/model"
)

// ── draft-choice ─────────────────────────────────────────────────────────────
//
// Demander and target-plan preparer alternate draft picks. Body:
//
//	{"option": "control_leverage" | "keep_or_change_target" |
//	           "keep_assets"      | "perform_steps"}
//

func mdDraftChoiceHandler(deps *PlanDeps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		plan, player, ok := requirePlanAccess(w, r, deps.Q)
		if !ok {
			return
		}
		if !requirePlanType(w, plan, model.PlanMakeDemands) {
			return
		}
		if plan.Status != model.PlanResolving {
			respondErr(w, http.StatusConflict, "plan is not in resolving status")
			return
		}
		ctx := r.Context()
		if outcome := mdRollOutcome(ctx, deps.Q, plan.ID); outcome != makeOutcome {
			respondErr(w, http.StatusConflict, "draft is only open after a made demand")
			return
		}
		if plan.TargetedPlanID == nil {
			respondInternalErr(w, r, "demand has no targeted plan", fmt.Errorf("plan %d has none", plan.ID))
			return
		}

		var body struct {
			Option string `json:"option"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			respondErr(w, http.StatusBadRequest, "invalid JSON")
			return
		}
		if !validDemandOption(body.Option) {
			respondErr(w, http.StatusBadRequest, "unknown draft option")
			return
		}

		target, err := deps.Q.GetPlanByID(ctx, *plan.TargetedPlanID)
		if err != nil {
			respondInternalErr(w, r, "could not load target plan", err)
			return
		}
		if player.ID != plan.PreparerID && player.ID != target.PreparerID {
			respondErr(w, http.StatusForbidden, "only the demander or target preparer may draft")
			return
		}

		// Ranks cannot change while a plan resolves, so who picks first is read before the
		// lock. So are the names the fourth pick's lines use.
		first, second, err := mdDraftPickers(ctx, deps.Q, plan.GameID, plan.PreparerID, target.PreparerID)
		if err != nil {
			respondHTTPErr(w, r, err)
			return
		}
		players, err := deps.Q.GetPlayersByGame(ctx, plan.GameID)
		if err != nil {
			respondReadFailed(ctx, w, "could not load the players", err)
			return
		}
		ctx = withKnownPlayers(ctx, players...)

		// The pick, its lines, and after the fourth the winners and the plan's close are one
		// commit under the demand's lock: a second request (a double tap, a second tab) waits,
		// then sees this pick and is refused.
		var picks int
		closed, err := updatePlanLockedClosing(ctx, deps, plan.ID,
			func(tx *PlanDeps, locked *dbgen.Plan, resData *ResolutionData) error {
				expected := first
				if len(resData.EnsureMakeDemands().DraftChoices)%2 == 1 {
					expected = second
				}
				var pickErr error
				picks, pickErr = mdDraftPick(ctx, tx, locked, resData, player.ID, expected, body.Option)
				return pickErr
			})
		if err != nil {
			respondHTTPErr(w, r, err)
			return
		}
		// Each pick alternates the acting player. A close sends the row state itself.
		if closed == nil {
			broadcastRowState(ctx, deps.Q, deps.Manager, plan.GameID)
		}

		respond(w, http.StatusOK, map[string]any{
			"plan_id":        plan.ID,
			"option":         body.Option,
			"picks_done":     picks,
			"draft_complete": picks == 4,
		})
	}
}

// mdDraftPick takes option for playerID on the locked demand, expected being whose turn
// it is, and returns how many picks have now been made. The fourth stores the winners.
func mdDraftPick(
	ctx context.Context,
	tx *PlanDeps,
	demand *dbgen.Plan,
	resData *ResolutionData,
	playerID, expected int64,
	option string,
) (int, error) {
	md := resData.EnsureMakeDemands()
	if len(md.DraftChoices) >= 4 {
		return 0, httpErr(http.StatusConflict, "all four options have already been drafted")
	}
	for _, c := range md.DraftChoices {
		if c.Option == option {
			return 0, httpErr(http.StatusConflict, "that option has already been picked")
		}
	}
	if playerID != expected {
		return 0, httpErr(http.StatusConflict, "it is not your turn to pick")
	}

	md.DraftChoices = append(md.DraftChoices, gamepkg.DraftChoice{PlayerID: playerID, Option: option})
	picks := len(md.DraftChoices)
	broadcastEvent(ctx, tx.Manager, demand.GameID, demandEventDraftPick, map[string]any{
		"plan_id":    demand.ID,
		"player_id":  playerID,
		"option":     option,
		"pick_index": picks,
	})
	// A draft is spoken aloud pick by pick; the summary only appears once the
	// fourth lands, so a draft left half-finished would otherwise be silent.
	mdLog(ctx, tx, demand, model.SeverityDefault, fmt.Sprintf(
		"%s drafted %s.", playerDisplayName(ctx, tx.Q, playerID), mdDemandOptionLabels[option]))

	// All four placed: keep the winners on the demand plan, where the target
	// plan's resolution reads them. The lock's own save and close follow, so a
	// finished draft resolves the demand in this same commit.
	if picks == 4 {
		return picks, mdPersistDraftWinners(ctx, tx, demand, md.DraftChoices)
	}
	return picks, nil
}

// ── counter-demand (Stage 5) ─────────────────────────────────────────────────
//
// Mounted on the *demand* plan: POST /api/plans/:demandPlanId/counter-demand
// with body {"target_plan_id": int64 | null}. Callable only by the target of a
// marred demand (= the preparer of the plan the demand targeted).
//
//   - If target_plan_id is set, synthesizes a free Make Demands plan targeting
//     that plan immediately, bypassing token / eligibility / peer checks. It is
//     placed like any other demand — same row as its target, taking the
//     target's row_order so it resolves first (see game.DemandPlacement).
//   - If target_plan_id is null, records a pending_counter_demands row. The
//     original demander's next PreparePlan will consume it and synthesize the
//     counter then.
//
// Either path marks the demand's CounterDemandPlaced flag, and the demand resolves
// with it.
func mdCounterDemandHandler(deps *PlanDeps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		plan, player, ok := requirePlanAccess(w, r, deps.Q)
		if !ok {
			return
		}
		if !requirePlanType(w, plan, model.PlanMakeDemands) {
			return
		}
		if plan.Status != model.PlanResolving {
			respondErr(w, http.StatusConflict, "demand is not in resolving status")
			return
		}
		ctx := r.Context()
		if outcome := mdRollOutcome(ctx, deps.Q, plan.ID); outcome != marOutcome {
			respondErr(w, http.StatusConflict, "counter-demand is only open after a marred demand")
			return
		}
		if plan.TargetedPlanID == nil {
			respondInternalErr(w, r, "demand has no targeted plan", fmt.Errorf("plan %d has none", plan.ID))
			return
		}

		targetOfDemand, err := deps.Q.GetPlanByID(ctx, *plan.TargetedPlanID)
		if err != nil {
			respondInternalErr(w, r, "could not load target plan", err)
			return
		}
		if player.ID != targetOfDemand.PreparerID {
			respondErr(w, http.StatusForbidden, "only the target of the demand may counter-demand")
			return
		}

		resData := loadResolutionData(plan.ResolutionData)
		if resData.EnsureMakeDemands().CounterDemandPlaced {
			respondErr(w, http.StatusConflict, mdCounterAlreadyMsg)
			return
		}

		var body struct {
			TargetPlanID *int64 `json:"target_plan_id"`
		}
		if err = json.NewDecoder(r.Body).Decode(&body); err != nil {
			respondErr(w, http.StatusBadRequest, "invalid JSON")
			return
		}

		// What cannot change about the counter's target is checked before any lock, so the
		// locks are held for less.
		var counterTargetID *int64
		if body.TargetPlanID != nil {
			counterTarget, checkErr := checkCounterTarget(
				ctx, deps.Q, plan.GameID, player.ID, plan.PreparerID, *body.TargetPlanID)
			if checkErr != nil {
				respondHTTPErr(w, r, checkErr)
				return
			}
			counterTargetID = &counterTarget.ID
		}
		players, err := deps.Q.GetPlayersByGame(ctx, plan.GameID)
		if err != nil {
			respondReadFailed(ctx, w, "could not load the players", err)
			return
		}
		ctx = withKnownPlayers(ctx, players...)

		// The counter (or the pending row), the demand's flag, the lines and the demand's
		// close are one commit under the demand's lock.
		var counterPlanID *int64
		closed, err := updatePlanLockedClosing(ctx, deps, plan.ID,
			func(tx *PlanDeps, locked *dbgen.Plan, resData *ResolutionData) error {
				md := resData.EnsureMakeDemands()
				if md.CounterDemandPlaced {
					return httpErr(http.StatusConflict, mdCounterAlreadyMsg)
				}
				md.CounterDemandPlaced = true

				if counterTargetID == nil {
					return mdDeferCounterDemand(ctx, tx, locked, player.ID)
				}
				counter, placeErr := mdPlaceCounterDemand(ctx, tx, locked, player.ID, *counterTargetID)
				if placeErr != nil {
					return placeErr
				}
				counterPlanID = &counter.ID
				return nil
			})
		if err != nil {
			respondHTTPErr(w, r, err)
			return
		}
		// The demand is no longer waiting on its counter. A close sends the row state itself.
		if closed == nil {
			broadcastRowState(ctx, deps.Q, deps.Manager, plan.GameID)
		}

		respond(w, http.StatusOK, map[string]any{
			"plan_id":         plan.ID,
			"counter_plan_id": counterPlanID,
			"deferred":        body.TargetPlanID == nil,
		})
	}
}

// mdCounterAlreadyMsg is the 409 for a second answer to a marred demand.
const mdCounterAlreadyMsg = "counter-demand has already been placed or deferred"

// mdDeferCounterDemand records that counterer's demand waits for the demander's next
// plan. tx holds the demand's lock.
func mdDeferCounterDemand(ctx context.Context, tx *PlanDeps, demand *dbgen.Plan, countererID int64) error {
	pending, err := tx.Q.CreatePendingCounterDemand(ctx, dbgen.CreatePendingCounterDemandParams{
		GameID:            demand.GameID,
		DemandingPlayerID: demand.PreparerID,
		TargetPlayerID:    countererID,
		OriginPlanID:      demand.ID,
	})
	if err != nil {
		return fmt.Errorf("record pending counter-demand: %w", err)
	}
	broadcastEvent(ctx, tx.Manager, demand.GameID, demandEventCounterPending, map[string]any{
		"plan_id":          demand.ID,
		"pending_id":       pending.ID,
		"demanding_player": demand.PreparerID,
		"target_player":    countererID,
	})
	mdLog(ctx, tx, demand, model.SeverityDefault,
		fmt.Sprintf("%s deferred their counter-demand to their next plan.",
			playerDisplayName(ctx, tx.Q, countererID)))
	return nil
}

// mdPlaceCounterDemand places the counter-demand now. tx holds the demand's lock and
// takes the game's here, the one move that changes a second plan's row under its own:
// the demand, then the game, then the rows the shift moves (ShiftRowOrderAtOrAfter).
// The target's status, row and order are read under the game's lock, which every other
// shift holds too.
func mdPlaceCounterDemand(
	ctx context.Context, tx *PlanDeps, demand *dbgen.Plan, countererID, targetPlanID int64,
) (*dbgen.Plan, error) {
	game, err := tx.Q.LockGameForTurnEnd(ctx, demand.GameID)
	if err != nil {
		return nil, fmt.Errorf("lock the game: %w", err)
	}
	target, err := tx.Q.GetPlanByID(ctx, targetPlanID)
	if err != nil {
		return nil, lookupErr(ctx, err, http.StatusBadRequest, "target plan not found")
	}
	counter, err := createCounterDemand(ctx, tx.Q, &game, countererID, &target)
	if err != nil {
		return nil, err
	}
	// The counter took the target's place, moving it and every later plan on the row down
	// one. Each is sent again, as the held counter's preparation sends the plan it moved:
	// an open page would otherwise hold two plans at one place and list the counter after
	// its target.
	onRow, err := tx.Q.ListPlansByRow(ctx, dbgen.ListPlansByRowParams{
		GameID: counter.GameID, RowNumber: counter.RowNumber,
	})
	if err != nil {
		return nil, fmt.Errorf("read the plans moved down the row: %w", err)
	}
	for _, p := range onRow {
		if p.RowOrder > counter.RowOrder {
			broadcastEvent(ctx, tx.Manager, p.GameID, model.EventPlanPrepared, model.PlanPayload{Plan: p})
		}
	}
	announceCounterDemand(ctx, tx, counter)
	broadcastEvent(ctx, tx.Manager, demand.GameID, demandEventCounterPlaced, map[string]any{
		"plan_id":         demand.ID,
		"counter_plan_id": counter.ID,
	})
	mdLog(ctx, tx, demand, model.SeverityImportant,
		fmt.Sprintf("%s answered the marred demand with a counter-demand.",
			playerDisplayName(ctx, tx.Q, countererID)))
	return &counter, nil
}

// checkCounterTarget applies the parts of a counter-demand's rules that cannot change
// while the demand resolves, and the one that the unique index backs.
//
// demanderID is the player who made the demand that was marred — the ONLY
// player whose plans a counter may be aimed at. The rules are explicit: "They
// may immediately prepare Make Demands on one of YOUR plans on the public
// record, or elect to Make Demands on the next plan you prepare"
// (MAKE_DEMANDS_ALL_RULES.md §Mar). MakeDemandsPanel has always filtered its
// picker to that player's plans, but the server accepted any plan in the game,
// so a hand-rolled POST could counter an uninvolved third party (audit D3).
func checkCounterTarget(
	ctx context.Context,
	q *dbgen.Queries,
	gameID, countererID, demanderID, targetPlanID int64,
) (*dbgen.Plan, error) {
	target, err := q.GetPlanByID(ctx, targetPlanID)
	if err != nil {
		return nil, lookupErr(ctx, err, http.StatusBadRequest, "target plan not found")
	}
	if target.GameID != gameID {
		return nil, httpErr(http.StatusBadRequest, "target plan is not in this game")
	}
	if target.PreparerID != demanderID {
		return nil, httpErr(http.StatusBadRequest,
			"a counter-demand may only target a plan prepared by "+playerPlainName(ctx, q, demanderID))
	}
	if target.PlanType == model.PlanMakeWar {
		return nil, httpErr(http.StatusBadRequest, "Make War cannot be the target of a demand")
	}
	// Same restriction as ValidatePreparation: the Stage-4 winner routes
	// cannot service a demand whose target is itself a demand.
	if target.PlanType == model.PlanMakeDemands {
		return nil, httpErr(http.StatusBadRequest, "demanding against another demand is not supported")
	}
	// Unreachable while demanderID != countererID (the counterer is the target of
	// the demand, who by ValidatePreparation is never its preparer), so the
	// demander check above already implies this. Kept as a cheap invariant guard
	// with a clearer message if that ever stops holding.
	if target.PreparerID == countererID {
		return nil, httpErr(http.StatusBadRequest, "you cannot demand against your own plan")
	}
	existing, err := q.GetPlansTargeting(ctx, &target.ID)
	if err != nil {
		return nil, fmt.Errorf("check existing demands: %w", err)
	}
	if mdAlreadyDemanded(existing) {
		return nil, httpErr(http.StatusConflict, "another demand already targets that plan")
	}
	return &target, nil
}

// createCounterDemand writes a Make Demands plan owned by preparerID against target,
// bypassing token / eligibility / peer checks, and slots it in before target on its row.
// The caller holds the game's row lock and read target under it (or made target itself,
// uncommitted). It only writes rows: the caller announces (announceCounterDemand).
func createCounterDemand(
	ctx context.Context,
	q *dbgen.Queries,
	game *dbgen.Game,
	preparerID int64,
	target *dbgen.Plan,
) (dbgen.Plan, error) {
	var none dbgen.Plan
	switch target.Status {
	case model.PlanResolved, model.PlanCancelled:
		return none, httpErr(http.StatusConflict, "target plan is already resolved or cancelled")
	case model.PlanResolving:
		return none, httpErr(http.StatusConflict,
			"target plan is already resolving — a counter-demand cannot slot in before it")
	case model.PlanPending:
	}
	if target.RowNumber == nil {
		return none, httpErr(http.StatusConflict,
			"target plan has not been assigned a row yet (its delay reveal is still open)")
	}
	row, rowOrder := gamepkg.DemandPlacement(*target.RowNumber, target.RowOrder)
	if row > publicRecordRowCount {
		return none, httpErr(http.StatusConflict, "counter-demand would be placed past row 13")
	}
	if err := q.ShiftRowOrderAtOrAfter(ctx, dbgen.ShiftRowOrderAtOrAfterParams{
		GameID:    game.ID,
		RowNumber: new(row),
		RowOrder:  rowOrder,
	}); err != nil {
		return none, fmt.Errorf("shift row order: %w", err)
	}
	plan, err := q.CreatePlan(ctx, dbgen.CreatePlanParams{
		GameID:         game.ID,
		PlanType:       model.PlanMakeDemands,
		Category:       model.CategoryPower,
		PreparerID:     preparerID,
		RowNumber:      new(row),
		RowOrder:       rowOrder,
		PreparedAtRow:  game.CurrentRow,
		TargetedPlanID: &target.ID,
	})
	if err != nil {
		return none, fmt.Errorf("create counter-demand plan: %w", err)
	}
	return plan, nil
}

// announceCounterDemand tells the table of a counter-demand plan, as a preparation
// would: deps is the transaction's inside one, and the server's after one.
func announceCounterDemand(ctx context.Context, deps *PlanDeps, counter dbgen.Plan) {
	broadcastEvent(ctx, deps.Manager, counter.GameID, model.EventPlanPrepared, model.PlanPayload{Plan: counter})
	broadcastEvent(ctx, deps.Manager, counter.GameID, demandEventPrepared, model.PlanPayload{Plan: counter})
	EmitPlanPrepared(ctx, deps.Q, deps.Manager, counter)
}

// ── the held counter-demand ──────────────────────────────────────────────────

// heldCounter is a pending counter-demand that a preparation has just answered.
type heldCounter struct {
	plan         dbgen.Plan // the counter-demand it placed
	originPlanID int64      // the marred demand that owed it
	preparedID   int64      // the plan it landed on
}

// announce tells the table of it, after the preparation's own events and lines. A nil
// counter (nothing was held) says nothing.
func (c *heldCounter) announce(ctx context.Context, deps *PlanDeps) {
	if c == nil {
		return
	}
	announceCounterDemand(ctx, deps, c.plan)
	broadcastEvent(ctx, deps.Manager, c.plan.GameID, demandEventCounterPlaced, map[string]any{
		"plan_id":         c.originPlanID,
		"counter_plan_id": c.plan.ID,
		"triggered_by":    c.preparedID,
	})
}

// pendingCounterDemandFor returns the oldest counter-demand waiting for playerID's next
// plan, or nil. It is read before the preparation's transaction, so a preparation with
// nothing held costs no more inside it. A failed read is logged and answers nil: the
// row stays open for the plan after, and the preparation is not lost to it.
func pendingCounterDemandFor(ctx context.Context, q *dbgen.Queries, playerID int64) *dbgen.PendingCounterDemand {
	pending, err := q.ConsumePendingCounterDemand(ctx, playerID)
	if err != nil {
		if !isNoRows(err) {
			logFailure(ctx, "could not look for a held counter-demand", err, "player_id", playerID)
		}
		return nil
	}
	return &pending
}

// errCounterAnswered is what the savepoint finds when the pending row was answered
// between the preparation's read of it and its write.
var errCounterAnswered = errors.New("the held counter-demand has already been answered")

// answerPendingCounterDemand places, inside the preparation's own transaction (tx, which
// holds the game's lock), the counter-demand held for the plan just prepared: the deferred
// target of a marred demand takes their free counter on it. It returns the prepared plan
// as it now stands (the counter moved it down its row) and the counter, or plan unchanged
// and nil (pending may be nil: nothing is held). Nothing here is announced; the caller does
// that in the same transaction, after the prepared plan's own line.
//
// It never fails the preparation. Its writes are a savepoint of tx, so a failure undoes
// them alone and leaves the row open. That holds only for an error that is returned: a
// failed statement that is swallowed would leave the savepoint unreleasable and take the
// whole preparation with it. So the savepoint holds row writes and reads whose errors
// are all returned, and no log line or name lookup.
func answerPendingCounterDemand(
	ctx context.Context,
	tx *PlanDeps,
	game *dbgen.Game,
	pending *dbgen.PendingCounterDemand,
	plan dbgen.Plan,
) (dbgen.Plan, *heldCounter) {
	// A plan with no row yet (a delay reveal still open), a war and a demand can't be
	// demanded against here: the counter stays for the next plan.
	if pending == nil || plan.RowNumber == nil ||
		plan.PlanType == model.PlanMakeWar || plan.PlanType == model.PlanMakeDemands {
		return plan, nil
	}
	prepared, counter := plan, dbgen.Plan{}
	err := tx.InTx(ctx, func(sp *PlanDeps) error {
		var err error
		// The pending row is keyed on the demander and it is their plan that just
		// landed, so the demander restriction holds by construction.
		if counter, err = createCounterDemand(ctx, sp.Q, game, pending.TargetPlayerID, &plan); err != nil {
			return err
		}
		n, err := sp.Q.ResolvePendingCounterDemand(ctx, dbgen.ResolvePendingCounterDemandParams{
			ID:             pending.ID,
			ResolvedPlanID: &counter.ID,
		})
		if err != nil {
			return fmt.Errorf("mark the counter-demand answered: %w", err)
		}
		if n == 0 {
			return errCounterAnswered
		}
		if prepared, err = sp.Q.GetPlanByID(ctx, plan.ID); err != nil {
			return fmt.Errorf("reload the prepared plan: %w", err)
		}
		return nil
	})
	if err != nil {
		logFailure(ctx, "could not place the held counter-demand; it waits for the next plan", err,
			"plan_id", plan.ID, "pending_id", pending.ID, "game_id", game.ID)
		return plan, nil
	}
	return prepared, &heldCounter{plan: counter, originPlanID: pending.OriginPlanID, preparedID: plan.ID}
}
