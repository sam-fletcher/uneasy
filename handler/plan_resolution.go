package handler

// handler/plan_resolution.go — Plan resolution: get, resolve, make-choice,
// and complete — the lifecycle a prepared plan goes through once
// current_row reaches it. See plans.go for creation/listing/eligibility and
// its doc comment for the full lifecycle narrative.

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"strconv"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"

	"uneasy/db"
	dbgen "uneasy/db/gen"
	"uneasy/hub"
	"uneasy/model"
)

// ── GetPlan ───────────────────────────────────────────────────────────────────

// GetPlan handles GET /api/plans/:planId.
func GetPlan(s *db.Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		plan, _, ok := requirePlanAccess(w, r, s.Q)
		if !ok {
			return
		}

		resData := loadResolutionData(plan.ResolutionData)

		var difficulty int16
		if h, supported := GetHandler(plan.PlanType); supported {
			difficulty, _ = h.ComputeDifficulty(r.Context(), s.Q, plan, &resData)
		}

		respond(w, http.StatusOK, map[string]any{
			"plan":            plan,
			"difficulty":      difficulty,
			"resolution_data": resData,
		})
	}
}

// ── ResolvePlan ───────────────────────────────────────────────────────────────

// errPlanAlreadyStarted is what startPlanResolution returns when another caller
// started the plan first. The /resolve route answers 409.
var errPlanAlreadyStarted = errors.New("plan has already started resolving")

// kickoffPlanResolution is the auto-kickoff's entry (broadcastRowState): it starts a
// pending plan with startPlanResolution, and treats a plan someone else already
// started as nothing to do — no roll, no error, no second OnResolve. Of two callers
// that both read the plan as pending, the one that loses the status flip just
// returns, and the caller recomputes the row state as for any kickoff.
func kickoffPlanResolution(
	ctx context.Context,
	q *dbgen.Queries,
	manager *hub.Manager,
	plan *dbgen.Plan,
) (*dbgen.DiceRoll, error) {
	roll, err := startPlanResolution(ctx, q, manager, plan)
	if errors.Is(err, errPlanAlreadyStarted) {
		return nil, nil //nolint:nilnil // nothing to do is not a failure, and no roll was made
	}
	return roll, err
}

// startPlanResolution flips a pending plan to 'resolving', broadcasts the
// plan.resolving event, and invokes the plan handler's OnResolve hook (which
// usually creates a dice roll, but for some plan types performs other
// initialization or even fully resolves the plan, e.g. Make War).
//
// Caller responsibilities:
//   - plan must be in 'pending' status with row_number == game.current_row.
//     Callers that come from a freshly-computed RowState (kind=plan_pending)
//     satisfy this by construction.
//   - The caller is responsible for any row_state broadcast that should
//     follow. Most callers go through broadcastRowState which handles both
//     the kickoff and the final broadcast in a single helper call.
//
// The flip is pending-only (SetPlanResolvingIfPending), so of two callers that both
// read the plan as pending — the auto-kickoff in broadcastRowState and a /resolve
// — exactly one starts it (the auto-kickoff goes through kickoffPlanResolution).
// The other gets errPlanAlreadyStarted and runs nothing: OnResolve twice is not
// caught by the one-open-roll index for a plan that resolves at kickoff (Make War,
// for one).
//
// Returns the dice roll if one was created, or nil. Errors are returned
// verbatim — the auto-kickoff path logs them; the HTTP endpoint surfaces them as
// 500, except errPlanAlreadyStarted (409). An OnResolve that fails leaves the
// plan 'resolving', not pending: the flip is not undone.
func startPlanResolution(
	ctx context.Context,
	q *dbgen.Queries,
	manager *hub.Manager,
	plan *dbgen.Plan,
) (*dbgen.DiceRoll, error) {
	h, supported := GetHandler(plan.PlanType)
	if !supported {
		return nil, fmt.Errorf("no handler for plan type %q", plan.PlanType)
	}

	started, err := setPlanResolvingIfPending(ctx, q, plan.ID)
	if err != nil {
		return nil, fmt.Errorf("set plan status: %w", err)
	}
	if !started {
		return nil, errPlanAlreadyStarted
	}
	// Refresh the local copy so the broadcast payload reflects the new status.
	plan.Status = model.PlanResolving

	if hub, hasHub := manager.Get(plan.GameID); hasHub {
		hub.BroadcastEvent(model.EventPlanResolving, model.PlanPayload{Plan: *plan})
	}
	EmitPlanResolving(ctx, q, manager, *plan)
	maybeOpenPlanScene(ctx, q, manager, plan)

	deps := &PlanDeps{Store: &db.Store{Q: q}, Manager: manager}
	return h.OnResolve(ctx, deps, plan)
}

// ResolvePlan handles POST /api/plans/:planId/resolve.
//
// Normally the kickoff happens automatically inside broadcastRowState whenever the
// table enters kind=plan_pending, so this route starts the plan the table is
// waiting on only when nobody got there first (a 409 says someone did). It is NOT a
// retry for a failed OnResolve, whatever it once claimed: the kickoff marks the plan
// 'resolving' before OnResolve runs, so after a failure the plan is no longer
// pending and this route refuses it. It has no recovery job (owner, 2026-12-02): a
// failed OnResolve is a database error that would mostly fail again, none has been
// seen, and the auto-kickoff logs one at error level. Making the kickoff atomic so
// this could retry was turned down: it would change every plan's OnResolve.
//
// Not the focus player: per the rules each plan is resolved by whoever prepared
// it, and the focus player only sets scenes and prepares plans. requirePlanPreparer
// (plan_access.go) is the single guard for that split — the caller is retrying
// their own plan, not pushing someone else's along.
func ResolvePlan(s *db.Store, manager *hub.Manager) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		game, plan, ok := requirePlanPreparer(w, r, s.Q)
		if !ok {
			return
		}
		if plan.Status != model.PlanPending {
			respondErr(w, http.StatusConflict, "plan is not in pending status")
			return
		}
		if plan.RowNumber == nil || *plan.RowNumber != game.CurrentRow {
			respondErr(w, http.StatusConflict, "plan is not scheduled for the current row")
			return
		}

		ctx := r.Context()
		// Only the plan the table is waiting to start may start. ComputeRowState is
		// the order the UI and the auto-kickoff follow: the next pending plan, with
		// no roll, war cost, plan mid-resolution or follow-scene turn ahead of it.
		// Checking status and row alone let a raw call start a second plan while
		// another resolved (a duel waiting on its take, say) or start one ahead of
		// its turn. An allowlist of one: every other row state refuses, so a state
		// added later starts shut.
		rs, err := ComputeRowState(ctx, s.Q, game.ID)
		if err != nil {
			respondInternalErr(w, r, "could not read the row state", err)
			return
		}
		if rs.Kind != model.RowStatePlanPending || rs.PlanID == nil || *rs.PlanID != plan.ID {
			respondErr(w, http.StatusConflict, "this plan is not the next one to resolve")
			return
		}

		roll, err := startPlanResolution(ctx, s.Q, manager, plan)
		if errors.Is(err, errPlanAlreadyStarted) {
			// Lost the race to the auto-kickoff (or another /resolve) after the
			// gate above passed.
			respondErr(w, http.StatusConflict, "this plan has already started resolving")
			return
		}
		if err != nil {
			respondInternalErr(w, r, "could not begin resolution", err)
			return
		}
		broadcastRowState(ctx, s.Q, manager, game.ID)

		resp := map[string]any{"plan_id": plan.ID}
		if roll != nil {
			resp["roll"] = roll
		}
		respond(w, http.StatusOK, resp)
	}
}

// ── MakeChoice ────────────────────────────────────────────────────────────────

// MakeChoice handles POST /api/plans/:planId/make-choice.
//
// Called after the dice roll resolves. Records the make/mar option choices
// and executes any server-side mechanical effects via h.ApplyChoice().
//
// Request body:
//
//	{
//	  "choices": ["legal"],  // option key strings (plan-specific)
//	  "result": "make"       // "make" or "mar" — must match the roll outcome
//	}
func MakeChoice(s *db.Store, manager *hub.Manager) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		plan, player, ok := requirePlanAccess(w, r, s.Q)
		if !ok {
			return
		}
		game, err := s.Q.GetGameByID(r.Context(), plan.GameID)
		if err != nil {
			respondLookup(r.Context(), w, err, http.StatusNotFound, "table not found")
			return
		}
		if game.Phase != model.PhaseMainEvent {
			respondErr(w, http.StatusConflict, "game is not in the main event phase")
			return
		}
		// The plan's resolution actor drives make-choice — normally the preparer,
		// but a Make Demands perform_steps win transfers that to the winner (and
		// locks out the preparer). A perform_steps winner does NOT inherit a
		// target-driven mar, and a few plans hand the mar to their target/victim
		// regardless — makeChoiceAuthorized encodes both carve-outs.
		if may, err := makeChoiceAuthorized(r.Context(), s.Q, plan, player); err != nil || !may {
			respondLookup(r.Context(), w, err, http.StatusForbidden, "only the plan's preparer can do this")
			return
		}
		if plan.Status != model.PlanResolving {
			respondErr(w, http.StatusConflict, "plan is not in resolving status")
			return
		}

		var body struct {
			Choices []string `json:"choices"`
			Result  string   `json:"result"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			respondErr(w, http.StatusBadRequest, "invalid JSON")
			return
		}
		if body.Result != makeOutcome && body.Result != marOutcome {
			respondErr(w, http.StatusBadRequest, "result must be 'make' or 'mar'")
			return
		}

		// Spread Rumors' "take asset" is consent-gated and must go through
		// request-take-consent (which names the specific assets and asks the
		// victim). A direct make-choice carrying it would commit the other
		// choices without ever obtaining consent, so reject it here.
		if plan.PlanType == model.PlanSpreadRumors && slices.Contains(body.Choices, "take_asset") {
			respondErr(w, http.StatusBadRequest,
				"take_asset requires the target's consent; use request-take-consent")
			return
		}

		ctx := r.Context()

		roll, rollErr := s.Q.GetDiceRollByPlanID(ctx, &plan.ID)
		var rollPtr *dbgen.DiceRoll
		if rollErr == nil {
			rollPtr = &roll
		}
		if !checkChoiceMatchesRoll(w, rollPtr, body.Result) {
			return
		}

		h, supported := GetHandler(plan.PlanType)
		if !supported {
			respondInternalErr(w, r, "no handler for this plan type", fmt.Errorf("plan %d: %q", plan.ID, plan.PlanType))
			return
		}

		if !enforceChoiceBudget(w, h, rollPtr, body.Result, body.Choices) {
			return
		}

		// The answers above are early ones, from the copy read before any lock. The choice
		// itself is made under the plan's row lock (updatePlanLocked): two requests for one
		// plan (a double tap, two tabs, a retry after a slow answer) run one after the
		// other, and the second finds the choice made and is refused. Before that, both
		// passed the same checks on the same copy and both applied their effects: a duel's
		// winner took more stakes than the budget allowed, Exchange Courtiers forfeited and
		// traded at once, a mar's rumor or counter-propaganda plan was made twice.
		deps := &PlanDeps{Store: s, Manager: manager}
		resData, locked, closed, err := makeChoiceLocked(
			ctx,
			deps,
			h,
			plan.ID,
			player,
			rollPtr,
			body.Result,
			body.Choices,
		)
		if err != nil {
			respondChoiceErr(w, r, deps, plan.ID, err)
			return
		}
		plan = &locked

		// When the choice leaves nothing further to decide, plans that opt into
		// auto-completion (Exchange Courtiers) resolved themselves in the choice's own
		// transaction (closeIfDone), so there is no "Complete plan" click to wait on and
		// no moment between the choice and the close for a stopped server to strand.
		resolved := closed != nil

		// make-choice can mutate shared resolution state that other players are
		// watching (e.g. the duel's phase flips to 'done' once the winner claims
		// stakes). Only the acting client gets this HTTP response, so nudge
		// everyone else to refetch the plan — otherwise their panel stays on the
		// pre-choice "waiting" state until a manual page refresh. Skip when we
		// auto-resolved: the resolved broadcast already triggers a refetch.
		if !resolved {
			broadcastEvent(manager, plan.GameID, model.EventPlanChoiceApplied, model.PlanChoiceAppliedPayload{
				PlanID: plan.ID,
			})
		}

		respond(w, http.StatusOK, map[string]any{
			"plan_id":              plan.ID,
			"choices":              body.Choices,
			"result":               body.Result,
			"resolved":             resolved,
			"messy_break_required": resData.ExchangeCourtiers != nil && resData.ExchangeCourtiers.MessyBreakRequired,
		})
	}
}

// makeChoiceLocked makes a plan's make/mar choice under the plan's row lock: the checks that
// guard it, the picks as the plan's record, and the plan's effects (ApplyChoice), all through
// the transaction and saved with it. A plan that owes nothing after the choice is closed in
// the same transaction (updatePlanLockedClosing). It returns the plan's state and row as
// saved, and the closed plan (nil while it is still open).
func makeChoiceLocked(
	ctx context.Context,
	deps *PlanDeps,
	h PlanHandler,
	planID int64,
	player *dbgen.Player,
	roll *dbgen.DiceRoll,
	result string,
	choices []string,
) (saved ResolutionData, plan dbgen.Plan, closed *dbgen.Plan, err error) {
	closed, err = updatePlanLockedClosing(
		ctx,
		deps,
		planID,
		func(tx *PlanDeps, lp *dbgen.Plan, rd *ResolutionData) error {
			if rd.ChoiceAutoApplied {
				return errChoiceAutoApplied
			}
			if choiceAlreadyMade(h, rd) {
				return errChoiceAlreadyMade
			}
			// A take the victim has not answered holds the row on them (await_take_consent): a choice
			// made around it would leave their answer to a request nothing waits for, and an Agree
			// that could only be refused.
			if rd.SpreadRumors != nil && rd.SpreadRumors.PendingTakeConsent != nil {
				return errTakeConsentOpen
			}
			if gErr := choiceGateErr(ctx, tx.Q, h, lp, player, rd, roll, result); gErr != nil {
				return gErr
			}
			rd.ChoiceSubmitted = true
			rd.MakeMarChoices = make([]Choice, len(choices))
			for i, opt := range choices {
				rd.MakeMarChoices[i] = Choice{Option: opt}
			}
			if err := h.ApplyChoice(ctx, tx, lp, rd, choices, result); err != nil {
				return err
			}
			saved, plan = *rd, *lp
			return nil
		},
	)
	if errors.Is(err, errPlanNotResolving) {
		err = refusalOfAClosedChoice(ctx, deps, h, planID, err)
	}
	return saved, plan, closed, err
}

// refusalOfAClosedChoice words the refusal of a choice sent to a plan that is no longer resolving. When
// the plan closed BECAUSE its choice was made (the move that made it closed the plan in the same
// transaction: a duel's claim, Exchange Courtiers' choice), the second choice is refused as the plan
// always refused it, "already chosen" (or "applied automatically"), not as a plan in the wrong status.
// Any other reason the plan is no longer resolving keeps its own words (notResolving).
func refusalOfAClosedChoice(
	ctx context.Context,
	deps *PlanDeps,
	h PlanHandler,
	planID int64,
	notResolving error,
) error {
	plan, err := deps.Q.GetPlanByID(ctx, planID)
	if err != nil || plan.Status != model.PlanResolved {
		return notResolving
	}
	rd := loadResolutionData(plan.ResolutionData)
	switch {
	case rd.ChoiceAutoApplied:
		return errChoiceAutoApplied
	case choiceAlreadyMade(h, &rd):
		return errChoiceAlreadyMade
	}
	return notResolving
}

// checkChoiceMatchesRoll refuses a make-choice the plan's roll cannot back: there
// is no roll yet, the roll is still in the air (deciding, voting, leveraging — it
// has no outcome yet), or it settled the other way. roll is nil when the plan has
// none.
//
// Both refusals are for every plan, not an opt-in. With no outcome to compare
// against, the checks were silently skipped, so a stale or hand-built client could
// commit a mar (and its effects) — or a make — ahead of the dice. No plan chooses
// options without a settled roll: the ones that resolve with no roll at all (Make
// War, Host Festivity, Clandestinely Liaise) and Exchange Courtiers' accepted fair
// trade finish through their own routes, never this one. A plan's ChoiceGate runs
// after this, so it can rely on a settled roll existing.
func checkChoiceMatchesRoll(w http.ResponseWriter, roll *dbgen.DiceRoll, result string) bool {
	if roll == nil {
		respondErr(w, http.StatusConflict, errNoRollYet.Error())
		return false
	}
	if roll.Outcome == nil {
		respondErr(w, http.StatusConflict, errDiceNotSettled.Error())
		return false
	}
	if *roll.Outcome != result {
		respondErr(w, http.StatusConflict,
			fmt.Sprintf("result '%s' does not match roll outcome '%s'", result, *roll.Outcome))
		return false
	}
	return true
}

// errChoiceAutoApplied refuses a choice for an outcome that applied itself when the dice
// landed (ForcedChoicer): a second submission would apply its effects again.
var errChoiceAutoApplied = httpErr(http.StatusConflict,
	"this outcome was applied automatically — it has nothing left to choose")

// errChoiceAlreadyMade refuses a choice for a plan whose make/mar choice was already
// made: a second would apply its effects again (a second rumor, a second counter-
// propaganda plan, stakes past the budget) or replace the record of what was picked.
var errChoiceAlreadyMade = httpErr(http.StatusConflict, "this plan's options are already chosen")

// errTakeConsentOpen refuses a choice while a request to take an asset waits for its owner.
var errTakeConsentOpen = httpErr(http.StatusConflict,
	"a request to take an asset is waiting for its owner's answer")

// choiceAlreadyMade reports whether a make/mar choice has already been made on the plan,
// read on the locked row. "Made" is the plan's own word for decided, which is not always
// ChoiceSubmitted: a duel's make-choice with an empty claim sets it with nothing decided
// (the claimant still owes which stakes to take), so that plan is made only when the duel
// is done. Every other plan's choice is made the moment it is recorded.
func choiceAlreadyMade(h PlanHandler, rd *ResolutionData) bool {
	if _, isDuel := h.(pduelHandler); isDuel {
		return rd.Duel != nil && rd.Duel.Phase == duelPhaseDone
	}
	return rd.ChoicesCommitted()
}

// respondChoiceErr answers a choice that failed under the plan's lock: a refusal that is
// an *httpError says so, anything else is a 500.
//
// A choice refused as already made first closes the plan if nothing is owed. It is the
// repair for a plan stranded before the close moved into the choice's own transaction
// (closeIfDone): a server that stopped between the choice's save and the plan's close left
// a plan whose choice is made and which nobody can finish, and the retry the player's next
// tap sends is the only thing that comes back to it. A bare 409 would leave it stranded.
// If that close fails the answer is a 500, so the client retries.
func respondChoiceErr(w http.ResponseWriter, r *http.Request, deps *PlanDeps, planID int64, err error) {
	if errors.Is(err, errChoiceAlreadyMade) {
		if cerr := autoCompleteIfDone(r.Context(), deps.Q, deps.Manager, planID); cerr != nil {
			respondInternalErr(w, r, "could not auto-complete plan", cerr)
			return
		}
	}
	if _, isHTTP := errors.AsType[*httpError](err); isHTTP {
		respondHTTPErr(w, r, err)
		return
	}
	respondInternalErr(w, r, "could not apply plan effects", err)
}

// choiceGateErr consults the plan's optional ChoiceGate precondition: its own refusal when
// it is an *httpError, else a 409; nil when the plan has no gate or the gate passes.
func choiceGateErr(
	ctx context.Context,
	q *dbgen.Queries,
	h PlanHandler,
	plan *dbgen.Plan,
	player *dbgen.Player,
	resData *ResolutionData,
	roll *dbgen.DiceRoll,
	result string,
) error {
	gate, ok := h.(ChoiceGate)
	if !ok {
		return nil
	}
	gErr := gate.CheckChoice(ctx, q, plan, player, resData, roll, result)
	if gErr == nil {
		return nil
	}
	if _, isHTTP := errors.AsType[*httpError](gErr); !isHTTP {
		gErr = httpErr(http.StatusConflict, gErr.Error())
	}
	return gErr
}

// ── CompletePlan ──────────────────────────────────────────────────────────────

// CompletePlan handles POST /api/plans/:planId/complete.
//
// Marks the plan as resolved. Calls h.CanComplete() to check for any pending
// prerequisites (e.g. EC messy break). The result is taken from the linked
// dice roll's outcome; if no roll exists the result is read from the plan's
// stored result field (e.g. EC fair trade accept path).
//
// Like every move it decides under the plan's row lock and closes in the same transaction:
// the status, CanComplete and the result are all checked again on the locked row, the close
// (result, plan.resolved, the "resolved" line, the scene's end) and Chronicle's wrap line are
// stored with it, and the table is told after the commit. Two Completes at once, or a Complete
// and the plan's last sub-step, close the plan once: the one that comes second finds it closed.
// The only check made before the lock is the status, which costs nothing and only answers sooner.
func CompletePlan(s *db.Store, manager *hub.Manager) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		game, plan, ok := requirePlanPreparerOrStandIn(w, r, s.Q, model.PlanChronicleHistories)
		if !ok {
			return
		}
		if plan.Status != model.PlanResolving {
			respondErr(w, http.StatusConflict, errPlanNotResolving.Error())
			return
		}

		h, supported := GetHandler(plan.PlanType)
		if !supported {
			respondInternalErr(w, r, "no handler for this plan type", fmt.Errorf("plan %d: %q", plan.ID, plan.PlanType))
			return
		}

		ctx := r.Context()
		deps := &PlanDeps{Store: s, Manager: manager}
		var closed *dbgen.Plan
		var resultStr string
		err := deps.InTx(ctx, func(tx *PlanDeps) error {
			locked, err := tx.Q.LockPlanForUpdate(ctx, plan.ID)
			if err != nil {
				return fmt.Errorf("lock plan: %w", err)
			}
			if locked.Status != model.PlanResolving {
				return errPlanNotResolving
			}
			resData := loadResolutionData(locked.ResolutionData)

			// Who wrapped it: a Make Demands winner wrapping a Chronicle scene in the preparer's
			// stead is the one completion not made by the preparer (requirePlanPreparerOrStandIn
			// has already refused anyone else). The line is worded before the close, while the plan
			// still reads as it did when they pressed it: "At bob's demand, alice wrapped the scene."
			wrapLine := ""
			if locked.PlanType == model.PlanChronicleHistories {
				// A failed read is the move's failure here, not "no stand-in named": the line would be
				// lost with the close committed.
				winner, werr := performStepsWinner(ctx, tx.Q, &locked)
				if werr != nil {
					return fmt.Errorf("read the stand-in: %w", werr)
				}
				if winner != locked.PreparerID && winner != 0 {
					wrapLine = fmt.Sprintf("%s wrapped the scene.", demandActor(ctx, tx.Q, &locked, locked.PreparerID))
				}
			}

			if closed, resultStr, err = closeCompletedInTx(ctx, tx, h, &locked, &resData); err != nil {
				return err
			}
			// Posted after the plan's "resolved" line, where it has always read, and in the same
			// transaction: a stop cannot keep the close and lose the line, and a line that fails
			// takes the close with it, so the Complete the player still has works again.
			if wrapLine != "" {
				planID := locked.ID
				EmitSystemPost(ctx, tx.Q, tx.Manager, locked.GameID, "plan.chronicle_histories",
					model.SeverityDefault, wrapLine,
					logRow(*game), &planID, nil, map[string]any{"plan_id": locked.ID})
			}
			return nil
		})
		if err != nil {
			if _, isHTTP := errors.AsType[*httpError](err); isHTTP {
				respondHTTPErr(w, r, err)
				return
			}
			respondInternalErr(w, r, "could not complete plan", err)
			return
		}
		afterPlanClosed(ctx, deps, closed)

		respond(w, http.StatusOK, map[string]any{
			"plan_id": plan.ID,
			"result":  resultStr,
		})
	}
}

// closeCompletedInTx is the Complete button's close, inside its transaction, on the plan as the lock
// returned it. It makes every test closeIfDone makes but the handler's opt-in (AutoCompleter): Complete
// is how a plan that does not close itself is finished. CanComplete must pass, and there must be an
// outcome to store, read from the roll or the plan's stored result. It returns the plan as closed and
// the result stored.
func closeCompletedInTx(
	ctx context.Context, tx *PlanDeps, h PlanHandler, plan *dbgen.Plan, resData *ResolutionData,
) (*dbgen.Plan, string, error) {
	if err := h.CanComplete(plan, resData); err != nil {
		return nil, "", httpErr(http.StatusConflict, "cannot complete plan: "+err.Error())
	}
	// Determine result from roll outcome or existing plan result (fair trade).
	resultStr, err := completionResult(ctx, tx.Q, plan)
	if err != nil {
		return nil, "", err
	}
	if resultStr == "" {
		return nil, "", httpErr(http.StatusConflict, "cannot complete plan: no roll outcome and no stored result")
	}
	closed, err := storeCloseInTx(ctx, tx, plan, resultStr)
	if err != nil {
		return nil, "", err
	}
	if closed == nil {
		return nil, "", errPlanNotResolving
	}
	return closed, resultStr, nil
}

// completionResult is planResultString for a close (the Complete button's and a locked move's), where a
// read that fails must not read as "no roll": only a plan with no roll (pgx.ErrNoRows) falls back to its
// stored result, and any other error is returned, so it is logged and answered as a 500 and the
// transaction rolls back. (Elsewhere, in the closes that are a step of their own, a failed read of the
// roll still reads as none: the close then simply does not happen yet.)
func completionResult(ctx context.Context, q *dbgen.Queries, plan *dbgen.Plan) (string, error) {
	roll, err := q.GetDiceRollByPlanID(ctx, &plan.ID)
	switch {
	case err == nil:
		if roll.Outcome != nil {
			return *roll.Outcome, nil
		}
	case !errors.Is(err, pgx.ErrNoRows):
		return "", fmt.Errorf("read the plan's roll: %w", err)
	}
	if plan.Result != nil {
		return *plan.Result, nil
	}
	return "", nil
}

// planResultString resolves a plan's outcome from its linked dice roll, falling
// back to the stored plan.Result (set by roll-less paths like the EC fair-trade
// accept). Returns "" when neither is available.
func planResultString(ctx context.Context, q *dbgen.Queries, plan *dbgen.Plan) string {
	if roll, err := q.GetDiceRollByPlanID(ctx, &plan.ID); err == nil && roll.Outcome != nil {
		return *roll.Outcome
	}
	if plan.Result != nil {
		return *plan.Result
	}
	return ""
}

// finalizePlanResolution marks a resolving plan resolved and fans out the
// resolution events — the close as a step of its own, for the callers the closers guard
// still lists (maybeAutoComplete, and the arrival and delayed-arrival routes of Make Introductions).
// CompletePlan and the locked moves close through storeCloseInTx instead, in their own transaction. Assumes CanComplete has
// already passed and resultStr is non-empty ("make"/"mar"/"cancelled").
//
// It reports whether this call closed the plan. Two requests that each land the last
// step of a plan both get here, and the plan row decides which: the close is a
// conditional update (still resolving), so the loser announces nothing.
func finalizePlanResolution(
	ctx context.Context, q *dbgen.Queries, manager *hub.Manager, plan *dbgen.Plan, resultStr string,
) (bool, error) {
	closed, err := setPlanResultIfResolving(ctx, q, dbgen.SetPlanResultIfResolvingParams{
		ID: plan.ID, Result: storedPlanResult(resultStr),
	})
	if err != nil || !closed {
		return false, err
	}
	// The conditional update was the one store, so a retry that finds the plan
	// resolved cannot be the one to announce it: whatever the announcement misses is
	// missed. The announcement is owed whether or not the request is still there, so
	// it and the row state after it run on a context that outlives it
	// (announceStoredResolution). What no context saves, a server stopped between the
	// store and the announcement, leaves a resolved plan unannounced; a festivity the
	// duel was nested in is then left naming a duel that has resolved, which the
	// festivity's own checks and its panel ignore (hfNestedDuelInProgress).
	ctx = context.WithoutCancel(ctx)
	announceStoredResolution(ctx, q, manager, plan, resultStr)
	broadcastRowState(ctx, q, manager, plan.GameID)
	return true, nil
}

// storedPlanResult is the value the plan's result column takes for an outcome: a fizzled
// plan keeps NULL (the column only admits make/mar).
func storedPlanResult(result string) *string {
	if result == fizzledOutcome {
		return nil
	}
	return &result
}

// resolvePlan is the one way a plan closes with a result: it stores the result,
// reloads the plan into *plan, and announces the resolution. Every plan that
// resolves itself — the shared completion path, Make War's one-step resolve,
// the liaison, the festivity, a fizzled re-aim — goes through it, so the
// stored result, the WebSocket event and the action-log line can't drift apart.
//
// result is "make", "mar", or fizzledOutcome. A fizzled plan keeps a NULL
// result column (the column only admits make/mar, and no roll was made).
func resolvePlan(
	ctx context.Context, q *dbgen.Queries, manager *hub.Manager, plan *dbgen.Plan, result string,
) error {
	if err := setPlanResult(
		ctx,
		q,
		dbgen.SetPlanResultParams{ID: plan.ID, Result: storedPlanResult(result)},
	); err != nil {
		return err
	}
	announceStoredResolution(ctx, q, manager, plan, result)
	return nil
}

// announceStoredResolution is the tail of every close, after the result is stored:
// reload the plan into *plan and announce the resolution. The result is stored, so
// the plan is resolved whatever happens next: a failed reload must not skip the
// announcement, or the table would hold a resolved plan nobody was told about.
// Announce with the plan as we have it.
//
// It runs on a context that outlives the request, as reveals.go does for its focus
// pass: the result is stored, so the announcement is owed to the table whether or not
// the player who closed the plan is still connected. A phone that drops just after the
// store cancels the request's context, and the reload, the festivity a duel was nested
// in (left naming a duel that has resolved, with nothing to end the event) and the
// "resolved" line would all fail on it.
func announceStoredResolution(
	ctx context.Context, q *dbgen.Queries, manager *hub.Manager, plan *dbgen.Plan, result string,
) {
	ctx = context.WithoutCancel(ctx)
	refreshed, err := q.GetPlanByID(ctx, plan.ID)
	if err != nil {
		loggerFromContext(ctx).WarnContext(ctx,
			"resolved plan could not be reloaded; announcing the stale copy",
			"plan_id", plan.ID, "err", err)
		refreshed = *plan
	}
	*plan = refreshed
	announcePlanResolved(ctx, q, manager, refreshed, result)
}

// announcePlanResolved tells the clients and the action log that a plan has
// resolved (or, for a fall-through, been cancelled). resolvePlan is the usual
// way in; callers that store the result themselves — Exchange Courtiers,
// which logs its two asset transfers first — or never set one (a cancelled
// plan) call this directly. The client event carries "" for a fizzled plan, to
// match its NULL result column, so a live client and a reload agree.
func announcePlanResolved(
	ctx context.Context, q *dbgen.Queries, manager *hub.Manager, plan dbgen.Plan, result string,
) {
	// Owed to the table whatever became of the request (see announceStoredResolution);
	// the callers that store the result themselves reach it directly.
	ctx = context.WithoutCancel(ctx)
	broadcastPlanResolved(manager, plan, result)
	// A duel a festivity spawned strips its players, and the festivity sits paused
	// on it until now: refresh the festivity's answers and clear the pending duel.
	handOffFromDuel(ctx, q, manager, plan)
	EmitPlanResolved(ctx, q, manager, plan, result)
}

// broadcastPlanResolved sends the plan.resolved event. The event carries "" for a
// fizzled plan, to match its NULL result column, so a live client and a reload agree.
func broadcastPlanResolved(manager *hub.Manager, plan dbgen.Plan, result string) {
	eventResult := result
	if result == fizzledOutcome {
		eventResult = ""
	}
	broadcastEvent(manager, plan.GameID, model.EventPlanResolved, model.PlanResolvedPayload{
		PlanID: plan.ID,
		Result: eventResult,
	})
}

// handOffFromDuel frees the festivity a resolved duel was nested in: a duel strips
// its players, and the festivity sits paused on it until the duel resolves. It opens
// a transaction of its own that locks the festivity (hfFestivityAfterDuel), so it
// runs after the duel's close has committed, never inside it: the duel's
// transaction would hold the duel's lock while taking the festivity's.
func handOffFromDuel(ctx context.Context, q *dbgen.Queries, manager *hub.Manager, plan dbgen.Plan) {
	if plan.PlanType != model.PlanProposeDuel {
		return
	}
	if err := hfFestivityAfterDuel(ctx, q, manager, plan); err != nil {
		loggerFromContext(ctx).WarnContext(ctx,
			"could not refresh the festivity a duel resolved inside",
			"duel_plan_id", plan.ID, "err", err)
	}
}

// readyToAutoComplete is the test every auto-completion makes: the handler opts in
// (AutoCompleter) and what it owes is paid (CanComplete), and there is an outcome to
// store. A still-owed sub-step (CanComplete error) just means "not ready to resolve
// yet", not a failure — the actor finishes via the plan's sub-step route, which
// comes back here once it lands on the terminal phase.
func readyToAutoComplete(
	h PlanHandler, plan *dbgen.Plan, resData *ResolutionData, resultStr string,
) bool {
	return resultStr != "" && autoCompletes(h, plan, resData)
}

// autoCompletes is readyToAutoComplete without the outcome: the handler opts in and nothing it
// owes is left. It reads only the plan's state, so a move that must decide whether to close can ask
// it before spending a query on the roll's outcome.
func autoCompletes(h PlanHandler, plan *dbgen.Plan, resData *ResolutionData) bool {
	ac, ok := h.(AutoCompleter)
	return ok && ac.AutoCompleteAfterChoice(plan, resData) && h.CanComplete(plan, resData) == nil
}

// choiceSettled reports whether the plan's make/mar choice is behind it. A plan that
// has not had its choice made owes more than its sub-steps (CanComplete passes
// vacuously before any pick is committed), so it is never resolved on the strength
// of a pre-roll or pre-choice route. A plan that records its outcome itself when
// the dice land has no choice to wait for: its own CanComplete is the whole gate.
func choiceSettled(h PlanHandler, resData *ResolutionData) bool {
	_, selfRecording := h.(AutoApplyChoiceOnRoll)
	return selfRecording || resData.ChoicesCommitted()
}

// closeIfDone closes the plan inside the move's own transaction when it owes
// nothing, and reports the plan it closed (nil when it is still open). It is the
// close autoCompleteIfDone makes after the fact, decided on the locked row the move
// has just saved. plan and resData are the locked row and the state just saved.
func closeIfDone(
	ctx context.Context, tx *PlanDeps, plan *dbgen.Plan, resData *ResolutionData,
) (*dbgen.Plan, error) {
	h, ok := GetHandler(plan.PlanType)
	if !ok || !choiceSettled(h, resData) {
		return nil, nil
	}
	// Whether the plan owes nothing is decided from its state, before the roll's outcome is read:
	// most moves do not finish their plan, and this runs under the plan's lock on every one of them
	// (about 25 ms a query in production).
	if !autoCompletes(h, plan, resData) {
		return nil, nil
	}
	// A read that fails is the move's failure, never "no outcome": that would save the last
	// step and leave the plan open, with no Complete button on some plans to finish it.
	resultStr, err := completionResult(ctx, tx.Q, plan)
	if err != nil {
		return nil, err
	}
	return closeInTx(ctx, tx, h, plan, resData, resultStr)
}

// closeInTx closes a resolving plan that readyToAutoComplete passes, through the
// move's transaction: the result, the plan.resolved event and the "resolved" line
// (with its scene's end), all held until the commit. It returns the plan as closed,
// or nil when the plan is not ready or another request closed it first.
//
// What waits for the commit is afterPlanClosed's: the festivity a duel was nested in
// (its own transaction, so a lock the duel's does not hold) and the row state (which
// starts the next plan). The "Next: …" in the line is read from the wait state as this
// transaction sees it: the duel is resolved, so the festivity it paused is no longer
// suspended (planSuspendedByNested), and its waitees do not read the pending-duel id the
// hand-off clears, so the line is the one the old order produced.
func closeInTx(
	ctx context.Context, tx *PlanDeps, h PlanHandler, plan *dbgen.Plan, resData *ResolutionData, resultStr string,
) (*dbgen.Plan, error) {
	if !readyToAutoComplete(h, plan, resData, resultStr) {
		return nil, nil
	}
	return storeCloseInTx(ctx, tx, plan, resultStr)
}

// storeCloseInTx is the close itself, through the move's transaction: the conditional store of the
// result, then the plan.resolved event and the "resolved" line (with the scene's end), held until the
// commit. The callers decide that the plan may close (closeInTx for a plan that closes itself,
// closeCompletedInTx for the Complete button). It returns the plan as closed, and nil when it was no
// longer resolving.
func storeCloseInTx(ctx context.Context, tx *PlanDeps, plan *dbgen.Plan, resultStr string) (*dbgen.Plan, error) {
	closed, err := setPlanResultIfResolving(ctx, tx.Q, dbgen.SetPlanResultIfResolvingParams{
		ID: plan.ID, Result: storedPlanResult(resultStr),
	})
	if err != nil || !closed {
		return nil, err
	}
	refreshed, err := tx.Q.GetPlanByID(ctx, plan.ID)
	if err != nil {
		return nil, fmt.Errorf("reload the closed plan: %w", err)
	}
	*plan = refreshed
	broadcastPlanResolved(tx.Manager, refreshed, resultStr)
	EmitPlanResolved(ctx, tx.Q, tx.Manager, refreshed, resultStr)
	return &refreshed, nil
}

// afterPlanClosed is what a close that committed still owes the table: free the
// festivity a duel was nested in, then send the row state (it starts the next plan).
// It runs on a context that outlives the request, as every announcement after a store
// does: the plan is closed whether or not the player is still connected.
//
// If the server stops between the commit and this, the plan is whole in the database
// (resolved, its line posted) and the table learns of it on its next fetch; a festivity
// is left naming a duel that has resolved, which its own checks and panel ignore
// (hfNestedDuelInProgress); the next plan starts at the next row-state broadcast.
func afterPlanClosed(ctx context.Context, deps *PlanDeps, closed *dbgen.Plan) {
	ctx = context.WithoutCancel(ctx)
	handOffFromDuel(ctx, deps.Q, deps.Manager, *closed)
	broadcastRowState(ctx, deps.Q, deps.Manager, closed.GameID)
}

// maybeAutoComplete resolves a plan in place when its handler opts into
// auto-completion (AutoCompleter) and no sub-step remains owed (CanComplete).
// It is called at a plan's terminal transitions — the make/mar choice and any
// post-choice sub-step route — so a plan whose ending view holds no decision or
// information (Exchange Courtiers) resolves itself instead of stranding the
// preparer on a no-op "Complete" click. Returns true if it resolved the plan;
// a no-op (false, nil) for handlers that don't opt in or still owe a step.
func maybeAutoComplete(
	ctx context.Context, q *dbgen.Queries, manager *hub.Manager,
	h PlanHandler, plan *dbgen.Plan, resData *ResolutionData, resultStr string,
) (bool, error) {
	if !readyToAutoComplete(h, plan, resData, resultStr) {
		return false, nil
	}
	return finalizePlanResolution(ctx, q, manager, plan, resultStr)
}

// autoCompleteIfDone is the tail of a plan's terminal sub-step route: it reloads
// the plan (the route has just saved resolution_data) and resolves it when its
// handler opts into auto-completion and nothing is still owed. A no-op for a plan
// that isn't resolving, has no roll outcome or stored result yet, or still owes a
// step.
//
// It runs on a context that outlives the request: the step that called it has
// committed, so the plan is finished whether or not the player is still connected, and
// a phone that drops just then would otherwise leave it waiting for a Complete nothing
// owes.
func autoCompleteIfDone(ctx context.Context, q *dbgen.Queries, manager *hub.Manager, planID int64) error {
	ctx = context.WithoutCancel(ctx)
	plan, err := q.GetPlanByID(ctx, planID)
	if err != nil {
		return err
	}
	if plan.Status != model.PlanResolving {
		return nil
	}
	h, ok := GetHandler(plan.PlanType)
	if !ok {
		return nil
	}
	resData := loadResolutionData(plan.ResolutionData)
	if !choiceSettled(h, &resData) {
		return nil
	}
	_, err = maybeAutoComplete(ctx, q, manager, h, &plan, &resData, planResultString(ctx, q, &plan))
	return err
}

// withAutoComplete wraps a plan's extra routes so that a route which succeeded and
// left nothing owed resolves the plan on the spot — for the plans (Spread
// Propaganda, Spread Rumors) whose every post-choice step is a sub-flow route, so
// "the last step landed" is not one place but any of them. The route's own response is
// written first; the resolution reaches everyone by the resolved broadcast and the
// plan's "resolved" line. Plans with an embedded scene do NOT use this: they stay open
// until the players have finished playing it out.
//
// This is the close after the move, in a step of its own, which a stopped server can
// strand. A route that runs in updatePlanLocked already closed the plan in its own
// transaction (closeIfDone) and this finds it resolved; Spread Propaganda's and Spread
// Rumors' routes not yet moved onto the lock (docs/work/next/plan-state-routes-double-tap-unlocked.md,
// step 2) still depend on it. It goes with the last of them.
func withAutoComplete(deps *PlanDeps, routes map[string]http.HandlerFunc) map[string]http.HandlerFunc {
	out := make(map[string]http.HandlerFunc, len(routes))
	for name, next := range routes {
		out[name] = func(w http.ResponseWriter, r *http.Request) {
			rec := &statusRecorder{ResponseWriter: w, status: http.StatusOK}
			next(rec, r)
			if rec.status >= http.StatusMultipleChoices {
				return
			}
			planID, err := strconv.ParseInt(chi.URLParam(r, "planId"), 10, 64)
			if err != nil {
				return
			}
			if err := autoCompleteIfDone(r.Context(), deps.Q, deps.Manager, planID); err != nil {
				loggerFromContext(r.Context()).ErrorContext(r.Context(), "plan auto-complete failed",
					"plan_id", planID, "err", err)
			}
		}
	}
	return out
}

// statusRecorder remembers the status a handler wrote, so a wrapper can tell a
// route that succeeded from one that was refused.
type statusRecorder struct {
	http.ResponseWriter

	status int
}

func (s *statusRecorder) WriteHeader(code int) {
	s.status = code
	s.ResponseWriter.WriteHeader(code)
}

// applyForcedChoice applies a ForcedChoicer plan's only legal outcome. It
// reports applied=false (nothing done) when the plan doesn't opt in or the actor
// has a real decision at this margin. The picks are recorded as the committed
// choices, exactly as make-choice would have, plus the ChoiceAutoApplied marker;
// resData is the caller's copy and is persisted by the caller.
func applyForcedChoice(
	ctx context.Context, deps *PlanDeps, h PlanHandler, plan *dbgen.Plan, resData *ResolutionData, roll *dbgen.DiceRoll,
) (applied bool, err error) {
	fc, ok := h.(ForcedChoicer)
	if !ok || roll.Result == nil || roll.Outcome == nil {
		return false, nil
	}
	difficulty := roll.Difficulty
	if roll.AdjustedDifficulty != nil {
		difficulty = *roll.AdjustedDifficulty
	}
	choices, forced := fc.ForcedChoice(*roll.Outcome, *roll.Result, difficulty)
	if !forced {
		return false, nil
	}
	resData.ChoiceAutoApplied = true
	resData.MakeMarChoices = make([]Choice, len(choices))
	for i, c := range choices {
		resData.MakeMarChoices[i] = Choice{Option: c}
	}
	return true, h.ApplyChoice(ctx, deps, plan, resData, choices, *roll.Outcome)
}

// applyAutoChoiceOnRoll records a resolved roll's outcome automatically for
// plans that opt in via AutoApplyChoiceOnRoll — those whose post-roll
// make-choice carries no decision (the outcome is fixed by the dice). It mirrors
// the MakeChoice handler's ApplyChoice → save → close tail, minus the option-pick
// budget (there are no options). It is a no-op for rolls not tied to such a plan,
// and — because the handler's ApplyChoice is idempotent — safe to call even if the
// outcome was already applied.
//
// It runs in the roll's transaction (deps is on it; finalizeRoll and the duel's last
// bout both hand it theirs), so the dice, the outcome applied to the plan, the saved
// state and the close are one commit, and the plan row is locked here as everywhere
// (a second lock of a row the transaction already holds is no wait). It returns the
// plan if this closed it, for the caller to announce after the commit.
//
// Called from settleRoll so the result is recorded server-side the moment the
// dice land, rather than waiting for the actor to open the page and click "pass"
// (which would stall the async play-by-post sub-flow on a no-op gate).
func applyAutoChoiceOnRoll(
	ctx context.Context, deps *PlanDeps, roll *dbgen.DiceRoll,
) (*dbgen.Plan, error) {
	if roll.PlanID == nil || roll.Outcome == nil {
		return nil, nil
	}
	plan, err := deps.Q.LockPlanForUpdate(ctx, *roll.PlanID)
	if err != nil {
		return nil, err
	}
	if plan.Status != model.PlanResolving {
		return nil, nil
	}
	h, ok := GetHandler(plan.PlanType)
	if !ok {
		return nil, nil
	}
	resData := loadResolutionData(plan.ResolutionData)

	if applier, ok := h.(AutoApplyChoiceOnRoll); ok && applier.AutoApplyChoiceOnRoll() {
		if err := h.ApplyChoice(ctx, deps, &plan, &resData, nil, *roll.Outcome); err != nil {
			return nil, err
		}
	} else if applied, err := applyForcedChoice(ctx, deps, h, &plan, &resData, roll); err != nil {
		return nil, err
	} else if !applied {
		return nil, nil
	}
	if err := saveResolutionData(ctx, deps.Q, plan.ID, resData); err != nil {
		return nil, err
	}
	// A decision-free outcome can leave the plan terminally finished (e.g. a plan
	// with no post-choice sub-flow); close it if so. Plans with sub-steps
	// (Propose Decree) fail CanComplete here, so this is a safe no-op for them.
	return closeInTx(ctx, deps, h, &plan, &resData, *roll.Outcome)
}
