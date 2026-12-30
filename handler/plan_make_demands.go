package handler

// handler/plan_make_demands.go — Make Demands plan handler (Phase 3d).
//
// Make Demands (power, variable delay) targets another unresolved plan. The
// demand lands on the *same* row as its target and slots in immediately
// before it (taking the target's row_order; the target and later plans on
// that row shift up by one), so the demand resolves first within the row.
// Difficulty is the target plan's baseline plus the demander's power-rank
// deficit vs. the target's preparer.
//
// On a made roll, the demander and target's preparer alternate drafting the
// four demand options — control_leverage, keep_or_change_target, keep_assets,
// perform_steps — in power-rank order (higher-ranked = lower rank number
// picks first). Winners are persisted on the demand plan's
// demand_option_winners column so the target plan's resolution can consult
// them without re-walking the demand.
//
// On a marred roll, the target of the demand may prepare a free counter-
// demand (Stage 5). Until that counter lands (or the target waives it) the
// demand plan is not marked complete.

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"

	dbgen "uneasy/db/gen"
	gamepkg "uneasy/game"
	"uneasy/model"
)

const (
	demandEventPrepared       = "demand.prepared"
	demandEventResolved       = "demand.resolved"
	demandEventDraftPick      = "demand.draft_pick"
	demandEventCounterPending = "demand.counter_pending"
	demandEventLeverageSet    = "demand.leverage_set"
	demandEventRetargeted     = "demand.retargeted"
	demandEventCounterPlaced  = "demand.counter_placed"
)

func init() {
	RegisterPlan(model.PlanMakeDemands, mdHandler{})
}

type mdHandler struct{}

func (mdHandler) Metadata() PlanMetadata {
	return PlanMetadata{Category: model.CategoryPower, Delay: -1}
}

// PreparedDescriptor names the plan being demanded (and whose it is) in the
// plan.prepared log — the generic line drops what the demand targets.
func (mdHandler) PreparedDescriptor(
	ctx context.Context,
	q *dbgen.Queries,
	plan dbgen.Plan,
	_ *ResolutionData,
) (string, bool) {
	if plan.TargetedPlanID == nil {
		return "", false
	}
	target, err := q.GetPlanByID(ctx, *plan.TargetedPlanID)
	if err != nil {
		return "", false
	}
	return fmt.Sprintf("prepared Make Demands on %s's %s%s",
		playerDisplayName(ctx, q, target.PreparerID), planLabel(target.PlanType), notesSuffix(plan)), true
}

func (mdHandler) ValidatePreparation(ctx context.Context, v *ValidationContext) (*int16, string) {
	if v.TargetPlanID == nil {
		return nil, "make_demands requires target_plan_id"
	}
	target, err := v.Q.GetPlanByID(ctx, *v.TargetPlanID)
	if err != nil {
		return nil, "target plan not found"
	}
	if target.GameID != v.Game.ID {
		return nil, "target plan is not in this game"
	}
	if target.Status == model.PlanResolved || target.Status == model.PlanCancelled {
		return nil, "target plan is already resolved or cancelled"
	}
	if target.Status == model.PlanResolving {
		return nil, "target plan is already resolving — a demand cannot slot in before it"
	}
	// Make War is excluded as a deliberate scope reduction, not a rules
	// deduction. The original reasoning ("roll-less, no numeric difficulty") does
	// not survive the unabridged rules: Clandestinely Liaise is both of those and
	// is explicitly named as a legal target. What actually keeps Make War out is
	// cost: it has no difficulty to build a demand on (nor a target-status to
	// borrow), its row is unknown until its reveal closes — the very state
	// ValidatePreparation refuses below — and three of the four drafted options
	// are inert against it. Owner's call, deferred; see MAKE_DEMANDS_AUDIT.md R1
	// and A5. If it is ever reversed, re-run that audit's §4 cascade-cancel
	// argument: Make War is the one plan type that can be cancelled.
	if target.PlanType == model.PlanMakeWar {
		return nil, "Make War cannot be the target of a demand"
	}
	// Demand-on-demand is legal in the tabletop rules but unsupported here:
	// the Stage-4 winner routes (demand-leverage, demand-retarget) reject a
	// make_demands mount point, and retargeting a demand would have to move
	// its row placement. Rejecting at prepare time keeps the game out of a
	// state those routes can't service.
	if target.PlanType == model.PlanMakeDemands {
		return nil, "demanding against another demand is not supported"
	}
	if target.PreparerID == v.Player.ID {
		return nil, "you cannot demand against your own plan"
	}
	existing, err := v.Q.GetPlansTargeting(ctx, &target.ID)
	if err != nil {
		return nil, "could not check existing demands"
	}
	if mdAlreadyDemanded(existing) {
		return nil, "another demand already targets that plan"
	}
	if target.RowNumber == nil {
		return nil, "target plan has not been assigned a row yet (its delay reveal is still open)"
	}
	row, _ := gamepkg.DemandPlacement(*target.RowNumber, target.RowOrder)
	return &row, ""
}

// mdDemandBlocksTarget reports whether a demand plan pointing at some target
// uses up that target's single demand slot (design decision #5: one demand per
// target plan, which "dramatically simplifies state").
//
// A RESOLVED demand still counts. It used not to, which left a real hole: two
// plans sharing a row have a full focus-player turn between them (the rulebook's
// own step 7), so once the first demand resolved a third player could prepare a
// second one against the same still-pending target during that turn. Both would
// then be resolved+made, and DemandWinnersForTargetPlan — which takes the first
// match in id order — would honour the OLDER one, silently discarding four draft
// picks the second pair had just made (audit D4).
//
// A CANCELLED demand does not count: 'cancelled' means the plan never came
// together, so it never really claimed the slot. That branch is unreachable
// today (only an overflowing Make War / Clandestinely Liaise delay reveal
// cancels, and a demand always has a row), but it is the behaviour we want if
// that ever changes.
func mdDemandBlocksTarget(demand *dbgen.Plan) bool {
	return demand.Status != model.PlanCancelled
}

// mdAlreadyDemanded reports whether any of the demands targeting a plan holds
// its demand slot. demands is the GetPlansTargeting result for that plan.
func mdAlreadyDemanded(demands []dbgen.Plan) bool {
	for i := range demands {
		if mdDemandBlocksTarget(&demands[i]) {
			return true
		}
	}
	return false
}

// mdNoTargetReason is the reason PlanEligibility reports when Make Demands
// has nothing on the public record to demand against. Mirrored as a backstop
// empty-state message in MakeDemandsPanel.svelte — keep the two in sync.
const mdNoTargetReason = "no plan on the public record can be demanded against " +
	"right now (own plans, other demands, Make War, resolving/resolved, and " +
	"already-demanded plans are excluded)"

// CheckPrepEligibility (PrepEligibilityChecker) reports whether at least one
// plan on the public record is a valid demand target for playerID. The filter
// must stay in lockstep with the per-target checks in ValidatePreparation
// above: pending status, an assigned row, not Make War, not another demand,
// not the player's own, and not already holding a demand (mdDemandBlocksTarget).
func (mdHandler) CheckPrepEligibility(plans []dbgen.Plan, playerID int64) ineligibility {
	targeted := map[int64]struct{}{}
	for i := range plans {
		p := &plans[i]
		if p.PlanType != model.PlanMakeDemands || p.TargetedPlanID == nil {
			continue
		}
		if !mdDemandBlocksTarget(p) {
			continue
		}
		targeted[*p.TargetedPlanID] = struct{}{}
	}
	for _, p := range plans {
		if p.PlanType == model.PlanMakeWar || p.PlanType == model.PlanMakeDemands {
			continue
		}
		if p.PreparerID == playerID || p.Status != model.PlanPending || p.RowNumber == nil {
			continue
		}
		if _, taken := targeted[p.ID]; taken {
			continue
		}
		return ineligibility{}
	}
	return ineligibility{ineligibleNoTarget, mdNoTargetReason}
}

func (mdHandler) ComputeDifficulty(
	ctx context.Context,
	q *dbgen.Queries,
	plan *dbgen.Plan,
	_ *ResolutionData,
) (int16, error) {
	if plan.TargetedPlanID == nil {
		return 0, errors.New("make_demands plan has no targeted plan")
	}
	target, err := q.GetPlanByID(ctx, *plan.TargetedPlanID)
	if err != nil {
		return 0, fmt.Errorf("load target plan: %w", err)
	}
	targetHandler, ok := GetHandler(target.PlanType)
	if !ok {
		return 0, fmt.Errorf("no handler for target plan type %s", target.PlanType)
	}
	targetRes := loadResolutionData(target.ResolutionData)
	targetDiff, err := targetHandler.ComputeDifficulty(ctx, q, &target, &targetRes)
	if err != nil {
		return 0, fmt.Errorf("compute target difficulty: %w", err)
	}
	demanderRank, err := playerRankInCategory(ctx, q, plan.GameID, plan.PreparerID, model.CategoryPower)
	if err != nil {
		return 0, fmt.Errorf("load demander power rank: %w", err)
	}
	targetRank, err := playerRankInCategory(ctx, q, plan.GameID, target.PreparerID, model.CategoryPower)
	if err != nil {
		return 0, fmt.Errorf("load target power rank: %w", err)
	}
	return gamepkg.MakeDemandsDifficulty(targetDiff, demanderRank, targetRank), nil
}

// OnPrepare is a no-op beyond the broadcast: the targeted_plan_id column is
// populated by PreparePlan after the row is created.
func (mdHandler) OnPrepare(ctx context.Context, deps *PlanDeps, plan *dbgen.Plan) error {
	broadcastEvent(ctx, deps.Manager, plan.GameID, demandEventPrepared, model.PlanPayload{Plan: *plan})
	return nil
}

// OnResolve opens the demand's narration step and returns nil: no roll yet, unless
// the plan demanded against is no longer waiting to resolve, in which case the
// plan pauses for its demander to re-aim it first (plan_reaim.go). The re-aim check
// comes first because the roll's difficulty is built from the target, now read at
// narration time, as late as it can be.
//
// The plan then sits in 'resolving' until the demander says why they want control
// and what they are doing to take it; demand-narrate posts that for the table and
// opens the roll (plan_make_demands_narration.go). Nothing is written here: an
// absent flag is an open step (mdNarrationOpen), so re-running OnResolve after a
// re-aim changes nothing. No log entry: the standard plan.resolving post marks the
// start and demand-narrate posts the narration itself.
func (mdHandler) OnResolve(ctx context.Context, deps *PlanDeps, plan *dbgen.Plan) (*dbgen.DiceRoll, error) {
	if _, err := reaimHoldAtResolve(ctx, deps, plan, mdHandler{}); err != nil {
		return nil, err
	}
	return nil, nil
}

// AutoApplyChoiceOnRoll opts Make Demands into recording its outcome the moment
// the dice land, rather than waiting on a /make-choice call.
//
// A demand's post-roll step carries no option pick — a made demand opens the
// four-pick draft, a marred one opens the counter-demand window, and both flow
// through their own routes. So there is nothing for the demander to submit, and
// MakeDemandsPanel never calls /make-choice. Without this hook ApplyChoice was
// simply unreachable in normal play: the outcome went unrecorded and unlogged,
// and the demand.resolved broadcast never fired (audit D8).
func (mdHandler) AutoApplyChoiceOnRoll() bool {
	return true
}

// AutoCompleteAfterChoice resolves the demand once its post-roll sub-flow is done
// (CanComplete: all four options drafted, or the counter-demand placed/deferred).
// Both ends are fixed by then — the last draft pick is forced and a deferred
// counter leaves nothing to answer — so the demander's "Complete plan" click only
// agreed to what the server had checked, and on a mar it fell on the player who had
// just lost (design principle 3).
func (mdHandler) AutoCompleteAfterChoice(_ *dbgen.Plan, _ *ResolutionData) bool {
	return true
}

// ApplyChoice records the roll's outcome on the plan so CanComplete can gate on
// it, then announces it. The draft itself flows through /draft-choice; on a
// marred demand the counter-demand window opens and is consumed via
// /counter-demand (Stage 5).
//
// Idempotent, as the AutoApplyChoiceOnRoll contract requires: the recorded
// outcome doubles as the "already announced" flag, so a second call (a manual
// /make-choice after the automatic one) re-broadcasts nothing and re-logs
// nothing. resData is the caller's copy and is persisted by the caller.
func (mdHandler) ApplyChoice(
	ctx context.Context,
	deps *PlanDeps,
	plan *dbgen.Plan,
	resData *ResolutionData,
	_ []string,
	result string,
) error {
	md := resData.EnsureMakeDemands()
	if md.Outcome != "" {
		return nil
	}
	md.Outcome = result

	if h, ok := deps.Manager.Get(plan.GameID); ok {
		h.SendEvent(ctx, demandEventResolved, map[string]any{
			"plan_id": plan.ID,
			"result":  result,
		})
		if result == marOutcome {
			h.SendEvent(ctx, demandEventCounterPending, map[string]any{
				"plan_id": plan.ID,
			})
		}
	}

	demander := playerDisplayName(ctx, deps.Q, plan.PreparerID)
	targetName := mdTargetPlanLabel(ctx, deps.Q, plan)
	if result == makeOutcome {
		mdLog(ctx, deps, plan, model.SeverityImportant,
			fmt.Sprintf("%s's demand against %s succeeded — they now draft control of its resolution.",
				demander, targetName))
	} else {
		mdLog(ctx, deps, plan, model.SeverityImportant,
			fmt.Sprintf("%s's demand against %s was marred — the target may counter-demand.",
				demander, targetName))
	}
	return nil
}

// mdTargetPlanLabel renders a short human label for the plan a demand targets,
// e.g. "Bob's Exchange Courtiers". Falls back gracefully on lookup failure.
func mdTargetPlanLabel(ctx context.Context, q *dbgen.Queries, plan *dbgen.Plan) string {
	if plan.TargetedPlanID == nil {
		return "their target plan"
	}
	target, err := q.GetPlanByID(ctx, *plan.TargetedPlanID)
	if err != nil {
		return "their target plan"
	}
	return fmt.Sprintf("%s's %s", playerDisplayName(ctx, q, target.PreparerID), planLabel(target.PlanType))
}

// mdPersistDraftWinners builds the option→winner map from the four draft picks,
// persists it on the demand plan (so the target plan's resolution can consult
// it), and emits the draft-complete action-log entry.
func mdPersistDraftWinners(
	ctx context.Context,
	deps *PlanDeps,
	plan *dbgen.Plan,
	picks []gamepkg.DraftChoice,
) error {
	winners := gamepkg.DemandOptionWinners{}
	for _, c := range picks {
		winners[c.Option] = c.PlayerID
	}
	raw, err := json.Marshal(winners)
	if err != nil {
		return fmt.Errorf("encode option winners: %w", err)
	}
	if err := setDemandOptionWinners(ctx, deps.Q, dbgen.SetDemandOptionWinnersParams{
		ID:                  plan.ID,
		DemandOptionWinners: raw,
	}); err != nil {
		return fmt.Errorf("save option winners: %w", err)
	}
	mdLog(ctx, deps, plan, model.SeverityImportant,
		fmt.Sprintf("Demand draft complete: %s.", mdWinnersSummary(ctx, deps.Q, winners)))
	return nil
}

// mdDemandOptionLabels gives each draft option a short human label for the log.
var mdDemandOptionLabels = map[string]string{
	gamepkg.DemandOptionControlLeverage:    "leverage control",
	gamepkg.DemandOptionKeepOrChangeTarget: "keep/change target",
	gamepkg.DemandOptionKeepAssets:         "keep created assets",
	gamepkg.DemandOptionPerformSteps:       "perform make/mar steps",
}

// mdWinnersSummary renders the drafted option winners as
// "Alice took leverage control & keep created assets; Bob took …".
func mdWinnersSummary(ctx context.Context, q *dbgen.Queries, winners gamepkg.DemandOptionWinners) string {
	byPlayer := map[int64][]string{}
	// Stable option order for readable output.
	order := []string{
		gamepkg.DemandOptionControlLeverage,
		gamepkg.DemandOptionKeepOrChangeTarget,
		gamepkg.DemandOptionKeepAssets,
		gamepkg.DemandOptionPerformSteps,
	}
	var playerOrder []int64
	for _, opt := range order {
		pid, ok := winners[opt]
		if !ok || pid == 0 {
			continue
		}
		if _, seen := byPlayer[pid]; !seen {
			playerOrder = append(playerOrder, pid)
		}
		byPlayer[pid] = append(byPlayer[pid], mdDemandOptionLabels[opt])
	}
	parts := make([]string, 0, len(playerOrder))
	for _, pid := range playerOrder {
		parts = append(parts, fmt.Sprintf("%s took %s",
			playerDisplayName(ctx, q, pid), strings.Join(byPlayer[pid], " & ")))
	}
	return strings.Join(parts, "; ")
}

// mdLog emits a Make Demands action-log entry anchored to the plan's row.
func mdLog(ctx context.Context, deps *PlanDeps, plan *dbgen.Plan, severity int32, body string) {
	planID := plan.ID
	EmitSystemPost(ctx, deps.Q, deps.Manager, plan.GameID, "plan.make_demands",
		severity, body, plan.RowNumber, &planID, nil,
		map[string]any{"plan_id": plan.ID})
}

// CanComplete gates the demand on its post-roll sub-flow: a made demand needs
// all four draft options picked, a marred one needs the counter-demand placed
// or deferred.
//
// It reads the outcome from resolution_data, NOT from plan.Result. plan.Result
// is nil for the whole of a plan's 'resolving' life — SetPlanResult writes it
// in the same statement that flips status to 'resolved' — so the old
// plan.Result gate could never pass and the demand could never be completed at
// all, stranding the row forever (audit D1). MakeDemandsResolutionData.Outcome
// is written by ApplyChoice when the dice land; see AutoApplyChoiceOnRoll.
func (mdHandler) CanComplete(_ *dbgen.Plan, resData *ResolutionData) error {
	md := resData.MakeDemands
	if md == nil || md.Outcome == "" {
		return errors.New("the demand's roll has not resolved yet")
	}
	switch md.Outcome {
	case makeOutcome:
		if len(md.DraftChoices) < 4 {
			return fmt.Errorf("draft incomplete: %d of 4 options picked", len(md.DraftChoices))
		}
	case marOutcome:
		if !md.CounterDemandPlaced {
			return errors.New("the target must place or defer their counter-demand before completing")
		}
	}
	return nil
}

func (mdHandler) ExtraRoutes(deps *PlanDeps) map[string]http.HandlerFunc {
	return map[string]http.HandlerFunc{
		"demand-narrate":  mdNarrateHandler(deps),
		"draft-choice":    mdDraftChoiceHandler(deps),
		"counter-demand":  mdCounterDemandHandler(deps),
		"demand-leverage": mdDemandLeverageHandler(deps),
		"demand-retarget": mdDemandRetargetHandler(deps),
	}
}

// ── helpers ──────────────────────────────────────────────────────────────────

// mdRollOutcome returns the resolved dice-roll outcome ("make"/"mar") for a
// Make Demands plan, or "" if no roll exists or it hasn't resolved. Used by
// the draft-choice and counter-demand handlers to gate by roll outcome —
// plan.Result isn't written until CompletePlan (which also flips status
// out of 'resolving'), so checking plan.Result here would be unreachable.
func mdRollOutcome(ctx context.Context, q *dbgen.Queries, planID int64) string {
	roll, err := q.GetDiceRollByPlanID(ctx, &planID)
	if err != nil || roll.Outcome == nil {
		return ""
	}
	return *roll.Outcome
}

func validDemandOption(s string) bool {
	switch s {
	case gamepkg.DemandOptionControlLeverage,
		gamepkg.DemandOptionKeepOrChangeTarget,
		gamepkg.DemandOptionKeepAssets,
		gamepkg.DemandOptionPerformSteps:
		return true
	}
	return false
}

// mdDraftPickers returns (firstPicker, secondPicker) by power rank. The
// higher-ranked (lower rank number) player picks first. Power ranks are
// unique per (game, category) via DB constraint, so no tiebreaker is needed.
func mdDraftPickers(
	ctx context.Context,
	q *dbgen.Queries,
	gameID, demanderID, targetPreparerID int64,
) (int64, int64, error) {
	demanderRank, err := playerRankInCategory(ctx, q, gameID, demanderID, model.CategoryPower)
	if err != nil {
		return 0, 0, fmt.Errorf("load demander power rank: %w", err)
	}
	targetRank, err := playerRankInCategory(ctx, q, gameID, targetPreparerID, model.CategoryPower)
	if err != nil {
		return 0, 0, fmt.Errorf("load target power rank: %w", err)
	}
	first, second := gamepkg.DemandDraftPickers(demanderID, targetPreparerID, demanderRank, targetRank)
	return first, second, nil
}

// ResolvingWaitees routes a resolving Make Demands plan to the right override:
// AwaitDemandDraftPick on a made roll while the four-pick draft is in progress,
// AwaitDemandCounter on a marred roll until the target counters or waives.
// Detection uses the dice roll outcome — plan.Result isn't written until the
// demand is completed, so the roll is the source of truth during resolution.
func (mdHandler) ResolvingWaitees(ctx context.Context, q *dbgen.Queries, plan *dbgen.Plan) (model.RowState, bool) {
	// The narration comes first and the demander alone owes it. The server refuses
	// every other player the route (requirePreRollOpen), and nothing else on a demand
	// can be acted on before its roll, so this names exactly the player who may act.
	// (A generic plan_resolving would name the same player; it is explicit so the one
	// step's wait is stated beside the step.)
	if rd := loadPlanResolutionData(plan); mdNarrationOpen(ctx, q, plan, &rd) {
		return model.RowState{Kind: model.RowStatePlanResolving, ActingPlayerIDs: []int64{plan.PreparerID}}, true
	}
	outcome := mdRollOutcome(ctx, q, plan.ID)
	if outcome == "" || plan.TargetedPlanID == nil {
		return model.RowState{}, false
	}
	target, err := q.GetPlanByID(ctx, *plan.TargetedPlanID)
	if err != nil {
		return model.RowState{}, false
	}
	resData := loadPlanResolutionData(plan)
	switch outcome {
	case makeOutcome:
		return demandDraftSubPhase(ctx, q, plan, &target, &resData)
	case marOutcome:
		if md := resData.MakeDemands; md != nil && md.CounterDemandPlaced {
			return model.RowState{}, false
		}
		actor := target.PreparerID
		return model.RowState{Kind: model.RowStateAwaitDemandCounter, ActingPlayerIDs: []int64{actor}}, true
	}
	return model.RowState{}, false
}

// demandDraftSubPhase returns AwaitDemandDraftPick when the four-pick draft is
// still in progress, with ActingPlayerIDs set to whoever owes the next pick
// (alternating starting with the higher-ranked player).
func demandDraftSubPhase(
	ctx context.Context,
	q *dbgen.Queries,
	plan *dbgen.Plan,
	target *dbgen.Plan,
	resData *ResolutionData,
) (model.RowState, bool) {
	picks := 0
	if md := resData.MakeDemands; md != nil {
		picks = len(md.DraftChoices)
	}
	if picks >= 4 {
		return model.RowState{}, false
	}
	first, second, err := mdDraftPickers(ctx, q, plan.GameID, plan.PreparerID, target.PreparerID)
	if err != nil {
		return model.RowState{}, false
	}
	actor := first
	if picks%2 == 1 {
		actor = second
	}
	return model.RowState{Kind: model.RowStateAwaitDemandDraftPick, ActingPlayerIDs: []int64{actor}}, true
}

// ── Re-aim (TargetReAimer) ───────────────────────────────────────────────────

// StaleAim: a demand slots in beside its target and takes the four drafted
// options over that plan's resolution, so it needs a target that has NOT yet
// resolved. ValidatePreparation already refuses a target that is resolved,
// cancelled or already resolving; the same test applied now says the target is
// still 'pending'. (The demand itself is resolving, so anything else on its row
// is either waiting its turn behind it or already past it.)
//
// The target plan's OWN aim — its target asset or player, the thing Make Demands'
// keep-or-change-target option edits — is not this plan's reference, and is not
// checked here: the target plan checks it itself when it comes up to resolve,
// after this demand has drafted, which is also when the keep-or-change winner has
// had their say.
func (mdHandler) StaleAim(ctx context.Context, q *dbgen.Queries, plan *dbgen.Plan) (AimLoss, error) {
	if plan.TargetedPlanID == nil {
		return AimLoss{}, nil
	}
	target, err := q.GetPlanByID(ctx, *plan.TargetedPlanID)
	if err != nil {
		if !isNoRows(err) {
			return AimLoss{}, err
		}
		const gone = "The plan this demand was made against no longer exists."
		return AimLoss{Plain: gone, Log: gone}, nil
	}
	if target.Status == model.PlanPending {
		return AimLoss{}, nil
	}
	return AimLoss{
		Plain: fmt.Sprintf("%s's %s is no longer waiting to resolve.",
			playerPlainName(ctx, q, target.PreparerID), planLabel(target.PlanType)),
		Log: fmt.Sprintf("%s's %s is no longer waiting to resolve.",
			playerDisplayName(ctx, q, target.PreparerID), planLabel(target.PlanType)),
	}, nil
}

// ReAimOptions: any plan ValidatePreparation would accept as a demand target AND
// that is still pending on this demand's own row. The row restriction is the one
// place this is stricter than preparation: the demand is already resolving here,
// so aiming it at a plan on a later row would mean carrying a half-resolved
// demand across rows. A plan still pending on this row resolves after the demand,
// which is exactly the slot a demand is meant to occupy.
func (mdHandler) ReAimOptions(ctx context.Context, q *dbgen.Queries, plan *dbgen.Plan) ([]ReAimOption, error) {
	if plan.RowNumber == nil {
		return nil, nil
	}
	game, err := q.GetGameByID(ctx, plan.GameID)
	if err != nil {
		return nil, err
	}
	demander, err := q.GetPlayerByID(ctx, plan.PreparerID)
	if err != nil {
		return nil, err
	}
	pending, err := q.ListPendingPlansByRow(ctx, dbgen.ListPendingPlansByRowParams{
		GameID: plan.GameID, RowNumber: plan.RowNumber,
	})
	if err != nil {
		return nil, err
	}
	var out []ReAimOption
	for i := range pending {
		cand := pending[i]
		if cand.ID == plan.ID {
			continue
		}
		vc := &ValidationContext{Q: q, Game: &game, Player: &demander, TargetPlanID: new(cand.ID)}
		if _, msg := (mdHandler{}).ValidatePreparation(ctx, vc); msg != "" {
			continue
		}
		out = append(out, ReAimOption{TargetPlanID: new(cand.ID)})
	}
	return out, nil
}

func (mdHandler) DescribeAim(ctx context.Context, q *dbgen.Queries, _ *dbgen.Plan, opt ReAimOption) string {
	if opt.TargetPlanID == nil {
		return "at another plan"
	}
	target, err := q.GetPlanByID(ctx, *opt.TargetPlanID)
	if err != nil {
		return "at another plan"
	}
	return fmt.Sprintf("at %s's %s",
		playerDisplayName(ctx, q, target.PreparerID), planLabel(target.PlanType))
}

// SavePrepData implements PrepDataSaver: the plan this demand is against.
func (mdHandler) SavePrepData(
	ctx context.Context, q *dbgen.Queries, plan *dbgen.Plan, body *PreparePlanRequest,
) (*dbgen.Asset, error) {
	if body.TargetPlanID == nil {
		return nil, nil
	}
	if err := setPlanTargetedPlan(ctx, q, dbgen.SetPlanTargetedPlanParams{
		ID:             plan.ID,
		TargetedPlanID: body.TargetPlanID,
	}); err != nil {
		return nil, failedErr(ctx, "could not persist demand target", err)
	}
	return nil, reloadPlan(ctx, q, plan)
}
