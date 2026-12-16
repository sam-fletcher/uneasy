package handler

// handler/plan_access.go — Access and authorization helpers shared by the
// common plan lifecycle handlers (plans.go) and the per-plan extra-route
// handlers (plan_*.go). These resolve the plan from the URL, verify the caller
// belongs to the game / is the preparer, and guard plan type and status.

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"strconv"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"

	dbgen "uneasy/db/gen"
	"uneasy/game"
	"uneasy/model"
)

// requirePlanAccess parses planId and verifies the caller belongs to the plan's game.
func requirePlanAccess(
	w http.ResponseWriter,
	r *http.Request,
	q *dbgen.Queries,
) (*dbgen.Plan, *dbgen.Player, bool) {
	planID, err := strconv.ParseInt(chi.URLParam(r, "planId"), 10, 64)
	if err != nil {
		respondErr(w, http.StatusBadRequest, "invalid plan id")
		return nil, nil, false
	}
	plan, err := q.GetPlanByID(r.Context(), planID)
	if err != nil {
		respondLookup(r.Context(), w, err, http.StatusNotFound, "plan not found")
		return nil, nil, false
	}
	player, ok := requirePlayerInGame(w, r, q, plan.GameID)
	if !ok {
		return nil, nil, false
	}
	// A plan whose saved state isn't JSON can't be read, so nothing a route would
	// decide from it can be trusted — and a route that acts first and saves last
	// would leave its side effects behind when the save refuses. Fail here,
	// before anything changes, and say which plan. A field in an older shape
	// (a plan saved before it changed type) is not that: the rest decodes, as it
	// always did, so it is logged and the route goes on.
	if _, err := game.ParseResolutionData(plan.ResolutionData); err != nil {
		if errors.Is(err, game.ErrResolutionDataMalformed) {
			respondInternalErr(
				w,
				r,
				"this plan's saved state could not be read",
				fmt.Errorf("plan %d: %w", plan.ID, err),
			)
			return nil, nil, false
		}
		logResolutionDataProblem(&plan, err)
	}
	return &plan, player, true
}

// requirePlanPreparer returns the game and plan, verifying the caller is the
// plan's preparer and the game is in main_event phase. Per the rules each plan
// is resolved by its own preparer (the "actor"), not the current focus player —
// the focus player only sets scenes and prepares plans.
func requirePlanPreparer(
	w http.ResponseWriter,
	r *http.Request,
	q *dbgen.Queries,
) (*dbgen.Game, *dbgen.Plan, bool) {
	return requirePlanPreparerOrStandIn(w, r, q, "")
}

// requirePlanPreparerOrStandIn is requirePlanPreparer, except that on a plan of
// type standInFor ("" for none) the step is taken by the Make Demands winner of
// the perform option, standing in for the preparer, rather than by the preparer.
func requirePlanPreparerOrStandIn(
	w http.ResponseWriter,
	r *http.Request,
	q *dbgen.Queries,
	standInFor model.PlanType,
) (*dbgen.Game, *dbgen.Plan, bool) {
	plan, player, ok := requirePlanAccess(w, r, q)
	if !ok {
		return nil, nil, false
	}
	game, err := q.GetGameByID(r.Context(), plan.GameID)
	if err != nil {
		respondLookup(r.Context(), w, err, http.StatusNotFound, "table not found")
		return nil, nil, false
	}
	if game.Phase != model.PhaseMainEvent {
		respondErr(w, http.StatusConflict, "game is not in the main event phase")
		return nil, nil, false
	}
	// Chronicle Histories' "Wrap the scene" and Clandestinely Liaise's advance
	// are steps, not facts about whose plan it is, so the Make Demands winner of
	// the perform option presses them instead of the preparer (design principle
	// 9). Only those routes ask for this: the perform option is post-roll, so
	// starting the plan stays the preparer's.
	if standInFor != "" && plan.PlanType == standInFor {
		if acts, err := actsForPreparer(r.Context(), q, plan, player.ID); err != nil || !acts {
			respondLookup(r.Context(), w, err, http.StatusForbidden,
				"only the plan's preparer (or the Make Demands winner standing in for them) can do this")
			return nil, nil, false
		}
		return &game, plan, true
	}
	if player.ID != plan.PreparerID {
		respondErr(w, http.StatusForbidden, "only the plan's preparer can resolve it")
		return nil, nil, false
	}
	return &game, plan, true
}

// requirePlanType writes a 400 and returns false if the plan isn't of the
// expected type. Used by plan-specific extra-route handlers to guard against
// a route being called with the wrong plan ID.
func requirePlanType(w http.ResponseWriter, plan *dbgen.Plan, want model.PlanType) bool {
	if plan.PlanType != want {
		respondErr(w, http.StatusBadRequest, "route is only for "+string(want)+" plans")
		return false
	}
	return true
}

// requirePlanResolving writes a 409 and returns false if the plan isn't in
// the resolving status. Several plans' extra routes fire only during the
// resolving phase.
func requirePlanResolving(w http.ResponseWriter, plan *dbgen.Plan) bool {
	if plan.Status != model.PlanResolving {
		respondErr(w, http.StatusConflict, "plan is not in resolving status")
		return false
	}
	return true
}

// actsForPreparer reports whether playerID may drive plan's make/mar resolution
// steps as the preparer-equivalent. Authority is the preparer's by default, but
// a resolved, made Make Demands "perform_steps" win TRANSFERS it to the winner:
// when the demander wins, they perform the steps and the preparer is locked out;
// when the preparer wins (or there's no demand) the preparer keeps it. This is
// the single source of truth for "who resolves this plan", shared by the
// standard make-choice path and the per-plan make-resolution routes.
func actsForPreparer(ctx context.Context, q *dbgen.Queries, plan *dbgen.Plan, playerID int64) (bool, error) {
	winner, err := performStepsWinner(ctx, q, plan)
	if err != nil {
		return false, err
	}
	return actsFor(plan, winner, playerID), nil
}

// actsFor is actsForPreparer with the plan's perform_steps winner (0 for none) already read.
func actsFor(plan *dbgen.Plan, standIn, playerID int64) bool {
	if standIn != 0 {
		return playerID == standIn
	}
	return playerID == plan.PreparerID
}

// requireResolutionActor is the route guard form of actsForPreparer: it writes a
// 403 and returns false when the caller may not drive this plan's resolution.
// Per-plan resolution routes use it in place of a bare preparer check so a
// perform_steps demand winner is honored uniformly.
func requireResolutionActor(
	w http.ResponseWriter,
	ctx context.Context,
	q *dbgen.Queries,
	plan *dbgen.Plan,
	playerID int64,
) bool {
	if acts, err := actsForPreparer(ctx, q, plan, playerID); err != nil || !acts {
		respondLookup(ctx, w, err, http.StatusForbidden, notResolutionActorMsg)
		return false
	}
	return true
}

const notResolutionActorMsg = "only the plan's preparer (or a demand's perform-steps winner) can do this"

// resolutionActorErr is requireResolutionActor for a move that decides inside the plan's
// lock: the refusal comes back as an error.
func resolutionActorErr(ctx context.Context, q *dbgen.Queries, plan *dbgen.Plan, playerID int64) error {
	if acts, err := actsForPreparer(ctx, q, plan, playerID); err != nil || !acts {
		return lookupErr(ctx, err, http.StatusForbidden, notResolutionActorMsg)
	}
	return nil
}

// marChoiceTargetRole returns true if the caller is a non-preparer who the plan
// text hands a make-choice on a *mar* outcome — independent of any demand. The
// mar of these plans is target-driven by design, so the target/victim drives it
// (not the preparer, and not a perform_steps winner):
//
//   - Propose Duel target — picks which staked assets to claim from the preparer.
//   - Exchange Courtiers target — chooses fair_trade / riposte / forfeit.
//   - Spread Rumors target-asset owner — drives the counter-rumor options.
//
// A failed read is an error, never "not the target": that answer lets the preparer
// choose a mar that is the target's to choose.
func marChoiceTargetRole(
	ctx context.Context,
	q *dbgen.Queries,
	plan *dbgen.Plan,
	player *dbgen.Player,
) (bool, error) {
	var isTarget bool
	switch plan.PlanType { //nolint:exhaustive // only the target-driven-mar plans have a target role
	case model.PlanProposeDuel, model.PlanExchangeCourtiers:
		isTarget = plan.TargetPlayerID != nil && *plan.TargetPlayerID == player.ID
	case model.PlanSpreadRumors:
		if plan.TargetAssetID == nil {
			return false, nil
		}
		asset, err := q.GetAssetByID(ctx, *plan.TargetAssetID)
		if errors.Is(err, pgx.ErrNoRows) {
			return false, nil
		}
		if err != nil {
			return false, err
		}
		isTarget = asset.OwnerID == player.ID
	default:
		return false, nil
	}
	if !isTarget {
		return false, nil
	}
	return planRollIsMar(ctx, q, plan)
}

// planMarIsTargetDriven reports whether the plan's *mar* outcome is resolved by
// the target/victim rather than the preparer — the plans whose mar is handed to
// a non-preparer in marChoiceTargetRole. Neither the preparer (whose plan just
// failed) nor a Make Demands perform_steps winner (who stands in for the
// PREPARER one-to-one, never a third party) reaches that mar; makeChoiceAuthorized
// uses this to fence both out while still letting them drive the make.
func planMarIsTargetDriven(plan *dbgen.Plan) bool {
	//nolint:exhaustive // only the target-driven-mar plans need listing; the rest default to false
	switch plan.PlanType {
	case model.PlanProposeDuel, model.PlanExchangeCourtiers, model.PlanSpreadRumors:
		return true
	default:
		return false
	}
}

// makeChoiceAuthorized reports whether player may submit plan's make-choice. This
// is the route's half of the Waiting On bar's promise — the bar names whoever
// this lets act, so the two must agree:
//
//   - On a plan whose mar is target-driven, once the roll has marred, ONLY the
//     target role (marChoiceTargetRole) may choose. The preparer is refused along
//     with any perform_steps winner: the bar names the target, and a preparer who
//     could still pick the option for them was the one player it did not name.
//   - Everywhere else the plan's resolution actor drives it — normally the
//     preparer, but a Make Demands perform_steps win transfers that to the winner
//     (locking out the preparer); see actsForPreparer.
func makeChoiceAuthorized(
	ctx context.Context,
	q *dbgen.Queries,
	plan *dbgen.Plan,
	player *dbgen.Player,
) (bool, error) {
	if planMarIsTargetDriven(plan) {
		isMar, err := planRollIsMar(ctx, q, plan)
		if err != nil {
			return false, err
		}
		if isMar {
			return marChoiceTargetRole(ctx, q, plan, player)
		}
	}
	return actsForPreparer(ctx, q, plan, player.ID)
}

// performStepsStillOwed reports the Make Demands perform_steps winner the Waiting
// On bar should name for a plan whose committed make/mar still owes steps. The
// winner stands in for the preparer on every post-commit step and the server
// refuses the preparer all of them (requireResolutionActor), so the generic
// plan_resolving case — which names the preparer — would point the table at the
// one player who cannot act.
//
// owed=false means: no winner, or the winner IS the preparer, or nothing is
// committed yet (the pre-commit window is pendingPerformStepsChooser's), or
// canComplete passes (nothing left, so completion is next — the preparer's on
// every plan but Chronicle Histories, where the Make Demands winner wraps the scene). Plans whose steps are NOT routed through requireResolutionActor must not
// call this: it would name a winner the server then refuses.
func performStepsStillOwed(
	ctx context.Context,
	q *dbgen.Queries,
	plan *dbgen.Plan,
	resData *ResolutionData,
	canComplete func(*dbgen.Plan, *ResolutionData) error,
) (winner int64, owed bool) {
	winner = performStepsWinnerShown(ctx, q, plan)
	if winner == 0 || winner == plan.PreparerID || !resData.ChoicesCommitted() {
		return 0, false
	}
	if canComplete(plan, resData) == nil {
		return 0, false
	}
	return winner, true
}

// enforceChoiceBudget writes a 422 and returns false if the submitted choices
// violate the plan's per-result option rules. Handlers opt in via ChoiceLimiter
// (a simple count cap) or ChoiceValidator (full validation — level cap +
// single-select, e.g. Exchange Courtiers); ChoiceValidator wins if both exist.
// Rules are only applied when the roll's result is internally consistent with
// the claimed outcome (make ⇒ result ≥ difficulty), so a forced/legacy roll
// carrying a placeholder result never trips a spurious limit. Returns true
// (proceed) when there's no limiter/validator, no usable roll, or the rules pass.
func enforceChoiceBudget(
	w http.ResponseWriter,
	h PlanHandler,
	roll *dbgen.DiceRoll,
	result string,
	choices []string,
) bool {
	if roll == nil || roll.Result == nil {
		return true
	}
	diff := roll.Difficulty
	if roll.AdjustedDifficulty != nil {
		diff = *roll.AdjustedDifficulty
	}
	res := *roll.Result
	consistent := (result == makeOutcome && res >= diff) || (result == marOutcome && res < diff)
	if !consistent {
		return true
	}
	// A full validator (level cap + single-select for Exchange Courtiers) takes
	// precedence over the simple count cap; handlers implement one or the other.
	if v, ok := h.(ChoiceValidator); ok {
		if err := v.ValidateChoices(result, res, diff, choices); err != nil {
			respondErr(w, http.StatusUnprocessableEntity, err.Error())
			return false
		}
		return true
	}
	lim, ok := h.(ChoiceLimiter)
	if !ok {
		return true
	}
	maxChoices := lim.MaxChoices(result, res, diff)
	if maxChoices >= 0 && len(choices) > maxChoices {
		respondErr(w, http.StatusUnprocessableEntity,
			fmt.Sprintf("you may choose at most %d option(s) for this %s result", maxChoices, result))
		return false
	}
	return true
}

// planRollIsMar reports whether plan has a resolved dice roll whose outcome is mar. No
// roll is "not a mar"; a failed read is an error, never "not a mar": that answer would
// let the preparer do the target's mar steps and count a mar self-flaw as a make-list pick.
func planRollIsMar(ctx context.Context, q *dbgen.Queries, plan *dbgen.Plan) (bool, error) {
	roll, err := q.GetDiceRollByPlanID(ctx, &plan.ID)
	if errors.Is(err, pgx.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	return roll.Outcome != nil && *roll.Outcome == marOutcome, nil
}

// planRollIsMarShown is planRollIsMar for what a player is shown (the Waiting On bar),
// where a failed read answers "not a mar": a best-effort line, and nothing is written.
func planRollIsMarShown(ctx context.Context, q *dbgen.Queries, plan *dbgen.Plan) bool {
	isMar, err := planRollIsMar(ctx, q, plan)
	return err == nil && isMar
}

// requirePlanForExtraRoute combines requirePlanAccess + requirePlanType +
// requirePlanResolving — the preamble of most plan extra-route handlers.
// Returns the plan and caller's player on success; writes the appropriate
// HTTP error and returns false otherwise.
func requirePlanForExtraRoute(
	w http.ResponseWriter,
	r *http.Request,
	q *dbgen.Queries,
	wantType model.PlanType,
) (*dbgen.Plan, *dbgen.Player, bool) {
	plan, player, ok := requirePlanAccess(w, r, q)
	if !ok {
		return nil, nil, false
	}
	if !requirePlanType(w, plan, wantType) {
		return nil, nil, false
	}
	if !requirePlanResolving(w, plan) {
		return nil, nil, false
	}
	if !requireDemandAimSettled(w, r, q, plan) {
		return nil, nil, false
	}
	return plan, player, true
}
