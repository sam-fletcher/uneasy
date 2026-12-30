package handler

// handler/plan_propose_duel.go — Propose Duel plan handler (Phase 3d).
//
// Propose Duel (esteem, delay 5). The preparer challenges another player to
// a duel of arms or wits. Both sides stake peer assets with hidden dice;
// bouts compare dice until one side runs out of stakes; accumulated winning
// dice feed into the plan's standard dice roll.
//
// Phases (stored in ResolutionData.DuelPhase):
//
//	"setup"        Champions can be elected; both players submit stake counts.
//	               Advances to "staking" when both stake counts are in.
//	"staking"      Each player submits their specific staked asset IDs; server
//	               rolls and stores a hidden d6 under each. Advances to "bouts"
//	               once both players have staked their nominated counts.
//	"bouts"        Declarer/responder bout loop. Ends when one side is out of
//	               unresolved stakes; server creates the standard dice roll
//	               with accumulated dice pre-assigned, resolves it immediately
//	               (no leverage window — the bout dice are the whole roll), and
//	               advances to "roll". A declared bout's CALL (which stake,
//	               high/low) is public; its DICE are not until it resolves —
//	               see duelBoutView.
//	"roll"         The resolved roll shows in the standard dice panel; no dice
//	               can be added. The claim transfers assets and leverages all
//	               stakes. On a make it applies itself when the preparer's
//	               budget covers every stake the loser put up (nothing to
//	               choose — see AutoApplyChoiceOnRoll); otherwise the preparer
//	               submits make-choice with their pick. On a mar the opponent
//	               always decides, because the book's "may take" lets them
//	               spare the loser (pduelSpare): make-choice with their pick,
//	               or with ["spare"] to take nothing. Either way every stake
//	               is leveraged — the book's "Both players then leverage all
//	               staked assets" is not conditional on the take.
//	"done"         Stakes claimed. The plan resolves itself
//	               (AutoCompleteAfterChoice); there is no "Complete plan" step.
//
// Extra routes:
//
//	POST /api/plans/:planId/elect-champion   Elect a peer as champion (narrative).
//	POST /api/plans/:planId/stake-reveal     Submit stake count (simultaneous).
//	POST /api/plans/:planId/select-stakes    Submit specific staked assets.
//	POST /api/plans/:planId/bout-declare     Declarer picks stake + high/low.
//	POST /api/plans/:planId/bout-respond     Responder picks stake; bout resolves.

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"strconv"

	"github.com/jackc/pgx/v5/pgtype"

	"uneasy/db"
	dbgen "uneasy/db/gen"
	gamepkg "uneasy/game"
	"uneasy/hub"
	"uneasy/model"
)

const (
	duelPhaseSetup   = gamepkg.DuelPhaseSetup
	duelPhaseStaking = gamepkg.DuelPhaseStaking
	duelPhaseBouts   = gamepkg.DuelPhaseBouts
	duelPhaseRoll    = gamepkg.DuelPhaseRoll
	duelPhaseDone    = gamepkg.DuelPhaseDone
)

func init() {
	RegisterPlan(model.PlanProposeDuel, pduelHandler{})
}

type pduelHandler struct{}

func (pduelHandler) Metadata() PlanMetadata {
	return PlanMetadata{Category: model.CategoryEsteem, Delay: 5}
}

// PreparedDescriptor names the challenged player and the duel type (arms/wits)
// in the plan.prepared log, which the generic line drops.
func (pduelHandler) PreparedDescriptor(
	ctx context.Context,
	q *dbgen.Queries,
	plan dbgen.Plan,
	resData *ResolutionData,
) (string, bool) {
	if plan.TargetPlayerID == nil {
		return "", false
	}
	weapon := "a duel"
	if d := resData.Duel; d != nil && d.DuelType != "" {
		weapon = fmt.Sprintf("a duel of %s", d.DuelType)
	}
	return fmt.Sprintf("prepared Propose Duel, challenging %s to %s%s",
		playerDisplayName(ctx, q, *plan.TargetPlayerID), weapon, notesSuffix(plan)), true
}

func (pduelHandler) ValidatePreparation(_ context.Context, v *ValidationContext) (*int16, string) {
	if v.TargetPlayerID == nil {
		return nil, "propose_duel requires target_player_id (the challenged player)"
	}
	if v.Player != nil && *v.TargetPlayerID == v.Player.ID {
		return nil, "you cannot duel yourself"
	}
	if msg := pduelPlaceError(v.Notes); msg != "" {
		return nil, msg
	}
	return nil, ""
}

// pduelDuelTypeError is Propose Duel's check on the duel's type (arms or wits).
// Its preparation and a Host Festivity challenge (which also names the type and
// place, p.60) share it, so both refuse the same things in the same words.
func pduelDuelTypeError(duelType string) string {
	if duelType != "arms" && duelType != "wits" {
		return "duel_type must be 'arms' or 'wits'"
	}
	return ""
}

// pduelPlaceError is Propose Duel's check on the duel's place, which its
// preparation notes carry. Shared with a Host Festivity challenge for the same
// reason as pduelDuelTypeError.
func pduelPlaceError(place string) string {
	if place == "" {
		return "propose_duel requires preparation_notes (location and type of duel)"
	}
	return ""
}

func (pduelHandler) ComputeDifficulty(
	ctx context.Context,
	q *dbgen.Queries,
	plan *dbgen.Plan,
	_ *ResolutionData,
) (int16, error) {
	if plan.TargetPlayerID == nil {
		return 0, errors.New("propose_duel plan has no target player")
	}
	rank, err := playerRankInCategory(ctx, q, plan.GameID, *plan.TargetPlayerID, model.CategoryEsteem)
	if err != nil {
		return 0, fmt.Errorf("could not determine target esteem rank: %w", err)
	}
	return gamepkg.ProposeDuelDifficulty(rank), nil
}

// OnResolve sets the initial phase and gives initiative to the player with
// the best (lowest rank = highest status) esteem standing.
func (pduelHandler) OnResolve(ctx context.Context, deps *PlanDeps, plan *dbgen.Plan) (*dbgen.DiceRoll, error) {
	if plan.TargetPlayerID == nil {
		return nil, errors.New("propose_duel plan has no target player")
	}
	resData := loadResolutionData(plan.ResolutionData)
	state := resData.EnsureDuel()
	state.Phase = duelPhaseSetup

	initiative, err := pduelInitiativeHolder(ctx, deps.Q, plan, *plan.TargetPlayerID)
	if err != nil {
		return nil, err
	}
	state.InitiativePlayerID = &initiative

	if err := saveResolutionData(ctx, deps.Q, plan.ID, resData); err != nil {
		return nil, fmt.Errorf("save duel setup: %w", err)
	}
	return nil, nil
}

// pduelInitiativeHolder says who declares first: whoever of the preparer and the
// opponent holds the higher esteem status (lower rank number), the preparer on a
// tie. It is a function of the opponent, so a Make Demands re-aim of the duel
// recomputes it (mdDemandRetargetHandler).
func pduelInitiativeHolder(ctx context.Context, q *dbgen.Queries, plan *dbgen.Plan, opponentID int64) (int64, error) {
	prepRank, err := playerRankInCategory(ctx, q, plan.GameID, plan.PreparerID, model.CategoryEsteem)
	if err != nil {
		return 0, fmt.Errorf("preparer esteem rank: %w", err)
	}
	targetRank, err := playerRankInCategory(ctx, q, plan.GameID, opponentID, model.CategoryEsteem)
	if err != nil {
		return 0, fmt.Errorf("target esteem rank: %w", err)
	}
	if targetRank < prepRank {
		return opponentID, nil
	}
	return plan.PreparerID, nil
}

// MaxChoices caps how many of the loser's staked assets the duel's victor may claim:
// "On make: take a number of opponent's staked assets equal to your result. On
// mar: opponent takes staked assets equal to the difficulty." The natural cap
// (you can only pick assets that were actually staked) is enforced separately in
// ApplyChoice.
func (pduelHandler) MaxChoices(result string, rollResult, difficulty int16) int {
	if result == makeOutcome {
		return int(rollResult)
	}
	return int(difficulty)
}

// AutoApplyChoiceOnRoll opts the duel into recording its result the moment the
// final roll lands. The claim is only sometimes decision-free, so ApplyChoice —
// not this flag — decides: it applies the result when the claimant has no real
// pick to make (see pduelForcedClaim) and no-ops when they do, leaving the
// claim to them. The duel's roll is created already-resolved at the end of the
// bouts (pduelCreateFinalRoll), so this is the first moment the outcome exists.
func (pduelHandler) AutoApplyChoiceOnRoll() bool {
	return true
}

// AutoCompleteAfterChoice resolves the duel without a separate "Complete plan"
// click. Once the stakes are claimed and leveraged the done view offers no
// decision and no information the action log doesn't already carry, and the
// click landed on the PREPARER — who, on a mar, is the player who just lost the
// duel and has nothing left to say about it (design principle 3).
func (pduelHandler) AutoCompleteAfterChoice(_ *dbgen.Plan, resData *ResolutionData) bool {
	return resData.Duel != nil && resData.Duel.Phase == duelPhaseDone
}

// pduelSpare is the make-choice value by which the opponent spares the loser of
// a mar duel instead of taking stakes. All or nothing: it is the only legal
// choice that takes none, and it travels alone.
const pduelSpare = "spare"

// pduelMarMayDecline reports whether this resolution is a mar whose opponent has
// stakes to take and so may instead spare the loser (p.60: "may take"). A make's
// take is mandatory, and a mar with nothing claimable offers no decision.
func pduelMarMayDecline(result string, claimable []int64) bool {
	return result != makeOutcome && len(claimable) > 0
}

// pduelClaimable lists the loser's staked assets that can change hands. A stake
// destroyed before the claim is made is gone from play and can't (takeAssetEffect
// refuses it, after the leverage had applied), so it is neither claimable nor
// counted; it is still leveraged, harmlessly. This is a one-line net only: no
// in-turn action can destroy a staked asset while a take waits (a war joins only
// in the cost of battle, and a main character changes only in a scene or the plan
// step; the out-of-turn ruling of 2026-11-30), and the two routes that predate the
// row-state gates, plan resolve and pass-focus, now refuse in any state but the one
// the table is waiting on. Only the loser's own stakes may be claimed (the
// rules say "take a number of opponent's staked assets").
func pduelClaimable(
	ctx context.Context, q *dbgen.Queries, stakes []dbgen.DuelStakedAsset, loserID int64,
) ([]int64, map[int64]bool) {
	claimable := make([]int64, 0, len(stakes))
	ids := make(map[int64]bool)
	for _, s := range stakes {
		if s.PlayerID != loserID {
			continue
		}
		if a, err := q.GetAssetByID(ctx, s.AssetID); err == nil && a.IsDestroyed {
			continue
		}
		claimable = append(claimable, s.AssetID)
		ids[s.AssetID] = true
	}
	return claimable, ids
}

// pduelCheckSpare refuses a spare that isn't the lone choice of a mar's opponent
// with stakes to spare.
func pduelCheckSpare(result string, choices []string, claimable []int64) error {
	if result == makeOutcome || len(choices) != 1 {
		return httpErr(http.StatusUnprocessableEntity,
			"only the mar's opponent may spare, and sparing takes no assets")
	}
	if !pduelMarMayDecline(result, claimable) {
		return httpErr(http.StatusUnprocessableEntity, "there are no staked assets to spare")
	}
	return nil
}

// pduelCheckExactTake refuses a mar take that is not exactly the difficulty's
// worth of the loser's claimable stakes: wrong count, an id that doesn't parse, a
// repeat, or an asset the loser didn't stake. Sparing is the only way to take none.
func pduelCheckExactTake(
	ctx context.Context, q *dbgen.Queries, plan *dbgen.Plan, result string,
	choices []string, loserStakeIDs map[int64]bool, claimable int,
) error {
	want := claimable
	if budget, ok := pduelClaimBudget(ctx, q, plan, result); ok && budget < want {
		want = budget
	}
	seen := make(map[int64]bool, len(choices))
	for _, c := range choices {
		id, err := strconv.ParseInt(c, 10, 64)
		if err != nil || !loserStakeIDs[id] || seen[id] {
			return httpErr(http.StatusUnprocessableEntity,
				"choose stakes the loser put up, each once — or spare them")
		}
		seen[id] = true
	}
	if len(choices) != want {
		return httpErr(http.StatusUnprocessableEntity,
			fmt.Sprintf("take exactly %d staked asset(s), or spare the loser", want))
	}
	return nil
}

// pduelClaimBudget returns how many of the loser's staked assets the duel's victor may
// claim, read off the plan's resolved roll ("equal to your result" on a make,
// "equal to the difficulty" on a mar). ok=false when there is no resolved roll
// to read a budget from, in which case the caller must not synthesise a claim.
func pduelClaimBudget(ctx context.Context, q *dbgen.Queries, plan *dbgen.Plan, result string) (int, bool) {
	roll, err := q.GetDiceRollByPlanID(ctx, &plan.ID)
	if err != nil || roll.Result == nil {
		return 0, false
	}
	difficulty := roll.Difficulty
	if roll.AdjustedDifficulty != nil {
		difficulty = *roll.AdjustedDifficulty
	}
	return pduelHandler{}.MaxChoices(result, *roll.Result, difficulty), true
}

// ApplyChoice transfers assets and leverages all staked assets after the
// standard dice roll resolves. choices is the list of asset IDs the claimant
// chose to take (as stringified int64s), each one of the loser's own staked
// assets; on a mar it may instead be the single value "spare".
//
// A make's claimant (the preparer) is only *asked* which stakes to take when that
// is a real question. Their budget often covers every stake the loser put up —
// "take a number equal to your result" is mandatory, not a maximum — and then the
// one legal answer is filled in by the server, whether it got here from the roll
// resolving (AutoApplyChoiceOnRoll, choices nil) or from a client posting
// make-choice. When the budget is smaller than the pile there IS a decision, and
// an empty claim means it hasn't been made yet: ApplyChoice leaves the duel
// untouched rather than silently resolving it for nothing.
//
// On a mar the opponent is always asked, because the book's "may take" lets them
// spare the loser (see pduelSpare). So a mar with stakes on the table never
// applies itself; AutoApplyChoiceOnRoll no-ops until they answer. Their take is
// then exactly the difficulty (capped by what is claimable), never fewer.
//
//nolint:funlen // one linear claim/leverage/transfer/log sequence
func (pduelHandler) ApplyChoice(
	ctx context.Context,
	deps *PlanDeps,
	plan *dbgen.Plan,
	resData *ResolutionData,
	choices []string,
	result string,
) error {
	// Idempotent: the manual make-choice route stays mounted after the roll has
	// already auto-applied its outcome.
	if d := resData.Duel; d != nil && d.Phase == duelPhaseDone {
		return nil
	}

	stakes, err := deps.Q.ListDuelStakesByPlan(ctx, plan.ID)
	if err != nil {
		return fmt.Errorf("list stakes: %w", err)
	}

	// Determine victor/loser: make → preparer wins (takes from target);
	// mar → target wins (takes from preparer).
	var winnerID, loserID int64
	if result == makeOutcome {
		winnerID = plan.PreparerID
		if plan.TargetPlayerID != nil {
			loserID = *plan.TargetPlayerID
		}
	} else {
		if plan.TargetPlayerID == nil {
			return errors.New("propose_duel plan has no target player")
		}
		winnerID = *plan.TargetPlayerID
		loserID = plan.PreparerID
	}
	// The victor's takings go to takerID, who under a Make Demands keep_assets
	// winner is someone else.
	takerID, err := pduelTaker(ctx, deps.Q, plan, result, winnerID)
	if err != nil {
		return fmt.Errorf("resolve asset recipient: %w", err)
	}

	// Only the loser's own staked assets may be claimed (the rules say "take a
	// number of opponent's staked assets").
	claimable, loserStakeIDs := pduelClaimable(ctx, deps.Q, stakes, loserID)

	// A rejected request must leave no effect, so refuse a malformed spare
	// before anything below can apply.
	spared := slices.Contains(choices, pduelSpare)
	if spared {
		if err := pduelCheckSpare(result, choices, claimable); err != nil {
			return err
		}
		choices = nil
	}

	if !spared && pduelMarMayDecline(result, claimable) {
		// A mar's take is exactly the difficulty (capped by what is claimable) or
		// nothing at all: the count is not a maximum. Until the opponent answers,
		// nothing applies, not even the leverage.
		if len(choices) == 0 {
			return nil
		}
		if err := pduelCheckExactTake(ctx, deps.Q, plan, result, choices, loserStakeIDs, len(claimable)); err != nil {
			return err
		}
	} else if !spared {
		var decided bool
		choices, decided = pduelResolveClaim(ctx, deps.Q, plan, result, choices, claimable)
		if !decided {
			// A decision the make's claimant still owes — which stakes to take.
			// (A mar never reaches here with stakes: it asked above.) Nothing
			// applies, not even the leverage, which the rules hang off the same
			// moment.
			return nil
		}
	}
	// Record what is actually being applied, so the stored choices match the
	// transfers even when the server filled them in.
	resData.ChoiceSubmitted = true
	resData.MakeMarChoices = make([]Choice, len(choices))
	for i, c := range choices {
		resData.MakeMarChoices[i] = Choice{Option: c}
	}

	// Validate the whole claim before touching anything: each choice is a stake
	// asset ID staked by the loser. Checking up front means a rejected claim
	// leaves no half-applied state (stakes leveraged, duel still in 'roll').
	claim := make([]int64, 0, len(choices))
	for _, c := range choices {
		var assetID int64
		if _, err := fmt.Sscanf(c, "%d", &assetID); err != nil || assetID == 0 {
			continue
		}
		if !loserStakeIDs[assetID] {
			return httpErr(http.StatusUnprocessableEntity,
				fmt.Sprintf("asset %d is not one of the losing side's staked assets", assetID))
		}
		if _, err := deps.Q.GetAssetByID(ctx, assetID); err != nil {
			return fmt.Errorf("asset %d not found: %w", assetID, err)
		}
		claim = append(claim, assetID)
	}

	// Leverage every staked asset (both sides, per spec).
	for _, s := range stakes {
		_ = deps.Q.SetAssetLeveraged(ctx, dbgen.SetAssetLeveragedParams{
			ID:          s.AssetID,
			IsLeveraged: true,
		})
		broadcastEvent(ctx, deps.Manager, plan.GameID, model.EventAssetLeveraged, model.AssetIDPayload{
			AssetID: s.AssetID, PlayerID: s.PlayerID,
		})
	}

	taken := 0
	takenNames := make([]string, 0, len(claim))
	for _, assetID := range claim {
		a, err := takeAssetEffect(ctx, deps.Q, deps.Manager, plan.GameID, assetID, loserID, takerID)
		if err != nil {
			return fmt.Errorf("transfer asset %d: %w", assetID, err)
		}
		takenNames = append(takenNames, assetMark(a.ID, a.Name))
		taken++
	}

	winnerName := playerDisplayName(ctx, deps.Q, winnerID)
	loserName := playerDisplayName(ctx, deps.Q, loserID)
	assetWord := "assets"
	if taken == 1 {
		assetWord = "asset"
	}
	// The stakes were masked until now; the settlement is where the table learns
	// which assets changed hands, so name them rather than counting them.
	claimed := ""
	if taken > 0 {
		claimed = ": " + joinWithAnd(takenNames)
	}
	if spared {
		// Mercy is a public act (design principle 6), so the log
		// says so rather than reporting a take of zero.
		pduelLog(ctx, deps, plan, model.SeverityImportant, fmt.Sprintf(
			"%s won the duel and spared %s, taking none of the staked assets; all staked assets are leveraged.",
			winnerName, loserName))
		resData.EnsureDuel().Phase = duelPhaseDone
		return nil
	}
	pduelLog(ctx, deps, plan, model.SeverityImportant, pduelClaimLine(
		winnerName, playerDisplayName(ctx, deps.Q, takerID), loserName,
		takerID == winnerID, takerID == loserID,
		fmt.Sprintf("%d staked %s", taken, assetWord), claimed))

	resData.EnsureDuel().Phase = duelPhaseDone
	return nil
}

// pduelTaker is who receives what the duel's victor takes. It is read in the
// claim's own transaction.
//
// A host who wins a duel fought at their own festivity is gaining by the
// festivity, so its keeper takes the stakes, whether the host challenged (a make)
// or was challenged (a mar). A guest's winnings never move. Otherwise a make's
// takings follow the duel's own demand and a mar's stay with the opponent.
// RULINGS, Host Festivity (2026-12-22). The client's planActors and duelTakerID
// (plans/shared.ts) mirror this.
func pduelTaker(
	ctx context.Context, q *dbgen.Queries, duel *dbgen.Plan, result string, victorID int64,
) (int64, error) {
	festivity, err := hfFestivityAwaitingDuel(ctx, q, duel)
	if err != nil {
		return 0, err
	}
	if festivity != nil && festivity.PreparerID == victorID {
		return AssetRecipientForPlan(ctx, q, festivity)
	}
	if result == makeOutcome {
		return AssetRecipientForPlan(ctx, q, duel)
	}
	return victorID, nil
}

// pduelClaimLine words a settled claim. The duel's victor and the player who takes
// the stakes differ under a Make Demands keep_assets winner, who won no duel; when
// that winner is the loser, the claimed stakes are their own and go nowhere.
// stakes is the count with its noun, claimed the colon and the asset names.
func pduelClaimLine(
	victor, taker, loser string, victorTakes, takerIsLoser bool, stakes, claimed string,
) string {
	switch {
	case victorTakes:
		return fmt.Sprintf("%s won the duel and took %s from %s%s; all staked assets are leveraged.",
			victor, stakes, loser, claimed)
	case takerIsLoser:
		return fmt.Sprintf("%s won the duel; %s keeps the %s claimed%s; all staked assets are leveraged.",
			victor, taker, stakes, claimed)
	default:
		return fmt.Sprintf("%s won the duel; %s takes %s from %s%s; all staked assets are leveraged.",
			victor, taker, stakes, loser, claimed)
	}
}

// pduelResolveClaim decides which of the loser's staked assets the make's preparer takes.
//
// It returns the claim to apply and decided=true when the answer is settled —
// either because the claimant's budget covers the whole pile (so "take all" is
// the one legal answer and whatever the caller passed is beside the point), or
// because there is nothing to take at all. It returns decided=false only for
// the case worth a gate: the budget is smaller than the pile, so the claimant
// genuinely chooses a subset, and hasn't yet.
//
// A claim that was explicitly posted is honoured as-is; the per-asset
// "was it staked by the loser?" and over-budget checks still run on it
// (ApplyChoice and enforceChoiceBudget respectively).
func pduelResolveClaim(
	ctx context.Context,
	q *dbgen.Queries,
	plan *dbgen.Plan,
	result string,
	choices []string,
	claimable []int64,
) ([]string, bool) {
	budget, ok := pduelClaimBudget(ctx, q, plan, result)
	if !ok {
		// No resolved roll to size the claim against — fall back to whatever
		// the caller supplied rather than inventing one.
		return choices, len(choices) > 0
	}
	switch {
	case budget >= len(claimable):
		// Every stake changes hands. One legal answer, so don't ask.
		all := make([]string, len(claimable))
		for i, id := range claimable {
			all[i] = strconv.FormatInt(id, 10)
		}
		return all, true
	case budget == 0:
		// Nothing to take (a made roll with result 0); the leverage still applies.
		return nil, true
	default:
		return choices, len(choices) > 0
	}
}

// pduelLog writes a plan.propose_duel action-log post.
func pduelLog(ctx context.Context, deps *PlanDeps, plan *dbgen.Plan, severity int32, body string) {
	planID := plan.ID
	EmitSystemPost(ctx, deps.Q, deps.Manager, plan.GameID, "plan.propose_duel",
		severity, body, plan.RowNumber, &planID, nil,
		map[string]any{"plan_id": plan.ID})
}

func (pduelHandler) CanComplete(_ *dbgen.Plan, resData *ResolutionData) error {
	if d := resData.Duel; d == nil || d.Phase != duelPhaseDone {
		return errors.New("duel has not completed: make-choice must be submitted after the roll resolves")
	}
	return nil
}

func (pduelHandler) ExtraRoutes(deps *PlanDeps) map[string]http.HandlerFunc {
	return map[string]http.HandlerFunc{
		"elect-champion": pduelElectChampionHandler(deps),
		"select-stakes":  pduelSelectStakesHandler(deps),
		"bout-declare":   pduelBoutDeclareHandler(deps),
		"bout-respond":   pduelBoutRespondHandler(deps),
	}
}

// ── Get Duel State ────────────────────────────────────────────────────────────

// duelStakeView is the wire shape of a duel stake. HiddenDie is only populated
// when the caller is allowed to see it: either they own the stake, or the
// stake has been resolved (its die is already public via the bout record).
type duelStakeView struct {
	ID         int64  `json:"id"`
	PlanID     int64  `json:"plan_id"`
	PlayerID   int64  `json:"player_id"`
	AssetID    int64  `json:"asset_id"`
	IsResolved bool   `json:"is_resolved"`
	IsWinner   *bool  `json:"is_winner"`
	HiddenDie  *int16 `json:"hidden_die"`
}

// duelBoutView is the wire shape of a duel bout, and exists for the same
// reason duelStakeView does: dbgen.DuelBout carries both dice with json tags,
// and the bout row is written at DECLARE time with the declarer's die already
// in it (see pduelBoutDeclareHandler). Handing the raw row back would let the
// responder — whose whole job is to answer blind — read the die they are about
// to answer. The two dice are masked exactly as a stake's is: the owning side
// sees their own, and both become public the moment the bout resolves.
//
// Everything else about a declared bout IS public: which stake was opened
// with, and whether the declarer called high or low. That is the call the
// responder is answering, so it ships unmasked (rules: "Player with initiative
// selects a staked asset and declares 'high' or 'low.'").
type duelBoutView struct {
	ID               int64              `json:"id"`
	PlanID           int64              `json:"plan_id"`
	BoutNumber       int16              `json:"bout_number"`
	DeclarerID       int64              `json:"declarer_id"`
	DeclarerStakeID  int64              `json:"declarer_stake_id"`
	ResponderID      int64              `json:"responder_id"`
	ResponderStakeID *int64             `json:"responder_stake_id"`
	Declaration      *string            `json:"declaration"`
	DeclarerDie      *int16             `json:"declarer_die"`
	ResponderDie     *int16             `json:"responder_die"`
	WinnerID         *int64             `json:"winner_id"`
	IsMatch          bool               `json:"is_match"`
	CreatedAt        pgtype.Timestamptz `json:"created_at"`
	ResolvedAt       pgtype.Timestamptz `json:"resolved_at"`
}

// duelBoutViews masks each bout's dice for viewerID. A bout's dice are public
// once it has resolved (ResolvedAt set) — that is the reveal the whole minigame
// turns on — and before that each side sees only its own. This is the same rule
// GetDuelState applies to stakes (owner, or resolved), keyed on the bout's
// recorded combatants.
func duelBoutViews(bouts []dbgen.DuelBout, viewerID int64) []duelBoutView {
	views := make([]duelBoutView, 0, len(bouts))
	for _, b := range bouts {
		resolved := b.ResolvedAt.Valid
		v := duelBoutView{
			ID:               b.ID,
			PlanID:           b.PlanID,
			BoutNumber:       b.BoutNumber,
			DeclarerID:       b.DeclarerID,
			DeclarerStakeID:  b.DeclarerStakeID,
			ResponderID:      b.ResponderID,
			ResponderStakeID: b.ResponderStakeID,
			Declaration:      b.Declaration,
			WinnerID:         b.WinnerID,
			IsMatch:          b.IsMatch,
			CreatedAt:        b.CreatedAt,
			ResolvedAt:       b.ResolvedAt,
		}
		if resolved || b.DeclarerID == viewerID {
			v.DeclarerDie = b.DeclarerDie
		}
		if resolved || b.ResponderID == viewerID {
			v.ResponderDie = b.ResponderDie
		}
		views = append(views, v)
	}
	return views
}

// duelStateView is a duel's stakes and bouts as one viewer may see them: what GET duel-state answers, and,
// for a viewer who is nobody, what the duel's events carry to the whole table.
type duelStateView struct {
	PlanID int64           `json:"plan_id"`
	Stakes []duelStakeView `json:"stakes"`
	Bouts  []duelBoutView  `json:"bouts"`
}

// duelStateFor reads plan's duel as viewerID may see it: both collections with their hidden dice masked for
// unresolved rows the viewer doesn't own. Neither may be handed back raw — see duelStakeView and
// duelBoutView. Player ids start at 1, so viewer 0 is nobody and is shown only what everyone may see.
func duelStateFor(ctx context.Context, q *dbgen.Queries, plan *dbgen.Plan, viewerID int64) (duelStateView, error) {
	stakes, err := q.ListDuelStakesByPlan(ctx, plan.ID)
	if err != nil {
		return duelStateView{}, fmt.Errorf("could not load stakes: %w", err)
	}
	bouts, err := q.ListDuelBoutsByPlan(ctx, plan.ID)
	if err != nil {
		return duelStateView{}, fmt.Errorf("could not load bouts: %w", err)
	}

	// During setup (before both duellists have committed) a player's stakes —
	// and even their count — stay hidden from the opponent, preserving the
	// rules' simultaneous blind reveal. The viewer always sees their own.
	duelState := gamepkg.LoadDuelData(plan.ResolutionData)
	inSetup := duelState.Phase == gamepkg.DuelPhaseSetup || duelState.Phase == ""

	views := make([]duelStakeView, 0, len(stakes))
	for _, s := range stakes {
		if inSetup && s.PlayerID != viewerID {
			continue
		}
		v := duelStakeView{
			ID:         s.ID,
			PlanID:     s.PlanID,
			PlayerID:   s.PlayerID,
			AssetID:    s.AssetID,
			IsResolved: s.IsResolved,
			IsWinner:   s.IsWinner,
		}
		// Only reveal the hidden die to its owner, or when the stake has
		// been resolved in a bout (at which point the die is public).
		if s.PlayerID == viewerID || s.IsResolved {
			face := s.HiddenDie
			v.HiddenDie = &face
		}
		views = append(views, v)
	}
	return duelStateView{PlanID: plan.ID, Stakes: views, Bouts: duelBoutViews(bouts, viewerID)}, nil
}

// duelStateForTable is the view a duel's event carries (model.DuelBoutDeclaredPayload and its neighbours),
// read after the move's commit, or nil when it can't be read: each page then reads the duel itself, as it
// does anyway for its own dice.
func duelStateForTable(ctx context.Context, q *dbgen.Queries, planID int64) any {
	plan, err := q.GetPlanByID(ctx, planID)
	if err == nil {
		var view duelStateView
		if view, err = duelStateFor(ctx, q, &plan, 0); err == nil {
			return view
		}
	}
	loggerFromContext(ctx).WarnContext(ctx, "duel announce: could not read the duel", "plan_id", planID, "err", err)
	return nil
}

// GetDuelState returns the full duel state a caller is allowed to see (duelStateFor).
// GET /api/plans/:planId/duel-state.
func GetDuelState(s *db.Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		plan, player, ok := requirePlanAccess(w, r, s.Q)
		if !ok {
			return
		}
		if plan.PlanType != model.PlanProposeDuel {
			respondErr(w, http.StatusBadRequest, "plan is not a propose_duel")
			return
		}

		view, err := duelStateFor(r.Context(), s.Q, plan, player.ID)
		if err != nil {
			respondInternalErr(w, r, "could not load the duel", err)
			return
		}
		respond(w, http.StatusOK, view)
	}
}

// ── Helpers ───────────────────────────────────────────────────────────────────

func pduelIsParticipant(plan *dbgen.Plan, playerID int64) bool {
	if playerID == plan.PreparerID {
		return true
	}
	if plan.TargetPlayerID != nil && *plan.TargetPlayerID == playerID {
		return true
	}
	return false
}

func pduelOpponentID(plan *dbgen.Plan, playerID int64) int64 {
	if playerID == plan.PreparerID && plan.TargetPlayerID != nil {
		return *plan.TargetPlayerID
	}
	return plan.PreparerID
}

func pduelSide(plan *dbgen.Plan, playerID int64) gamepkg.DuelSide {
	if playerID == plan.PreparerID {
		return gamepkg.DuelSidePreparer
	}
	return gamepkg.DuelSideTarget
}

// ResolvingWaitees returns the narrower RowState for a resolving Propose Duel
// plan. setup/staking are simultaneous-submit; ActingPlayerIDs lists whoever
// still owes a submission. 'bouts' blocks on a single player — the responder if
// a declared bout is unresolved, otherwise the declarer (InitiativePlayerID).
// Always a duellist: a Make Demands perform_steps winner never holds a seat.
// 'roll' and 'done' return false and ride the generic PlanResolving case (roll
// is the standard dice flow; done is terminal).
func (pduelHandler) ResolvingWaitees(ctx context.Context, q *dbgen.Queries, plan *dbgen.Plan) (model.RowState, bool) {
	state := gamepkg.LoadDuelData(plan.ResolutionData)
	switch state.Phase {
	case gamepkg.DuelPhaseSetup, gamepkg.DuelPhaseStaking:
		ids := duelStakingActors(ctx, q, plan)
		if len(ids) == 0 {
			// Both duellists have submitted; the phase is about to advance.
			// Ride the generic resolution case (which names the preparer)
			// rather than naming both duellists — naming everyone when no one
			// owes anything is the over-attribution class this whole audit set
			// out to remove. Mirrors the liaise "all in → preparer" convention.
			return model.RowState{}, false
		}
		return model.RowState{Kind: model.RowStateAwaitDuelStaking, ActingPlayerIDs: ids}, true
	case gamepkg.DuelPhaseBouts:
		seat := duelBoutActor(ctx, q, plan, &state)
		if seat == 0 {
			return model.RowState{}, false
		}
		// The bar names the duellist themselves, even under a Make Demands
		// perform_steps win: the bouts come before the roll, and perform-steps is
		// post-roll only, so the preparer still plays them [RULINGS, Make Demands].
		return model.RowState{
			Kind:            model.RowStateAwaitDuelBout,
			ActingPlayerIDs: []int64{seat},
		}, true
	case gamepkg.DuelPhaseRoll:
		// A marred roll hands the asset-claim make-choice to the *target* (the
		// mar's opponent): they pick which of the preparer's staked assets to take.
		// Until ApplyChoice advances the phase to 'done', the bar must name the
		// target, not the preparer. A made roll is claimed by the preparer, so it
		// rides the generic case. planRollIsMar is false until the roll resolves,
		// so the pre-roll window (preparer owns the roll) also stays generic.
		if plan.TargetPlayerID != nil && planRollIsMarShown(ctx, q, plan) {
			return model.RowState{
				Kind:            model.RowStatePlanResolving,
				ActingPlayerIDs: []int64{*plan.TargetPlayerID},
			}, true
		}
		return model.RowState{}, false
	case gamepkg.DuelPhaseDone:
		return model.RowState{}, false
	}
	return model.RowState{}, false
}

// duelStakingActors returns the duellists who still owe a stake commit during
// setup — anyone who hasn't placed their stakes yet. A commit creates all of a
// duellist's stake rows atomically, so "has any stake row" == "has committed".
// We derive this from the stake rows rather than from a count in resolution_data
// so the opponent's commit (and count) never leaks before both are in. The
// result may be empty (both committed, phase about to advance to bouts); the
// caller then rides the generic preparer case rather than naming both — see
// ResolvingWaitees.
func duelStakingActors(ctx context.Context, q *dbgen.Queries, plan *dbgen.Plan) []int64 {
	participants := []int64{plan.PreparerID}
	if plan.TargetPlayerID != nil {
		participants = append(participants, *plan.TargetPlayerID)
	}

	stakes, err := q.ListDuelStakesByPlan(ctx, plan.ID)
	if err != nil {
		return participants
	}
	committed := map[int64]bool{}
	for i := range stakes {
		committed[stakes[i].PlayerID] = true
	}

	var pending []int64
	for _, p := range participants {
		if !committed[p] {
			pending = append(pending, p)
		}
	}
	return pending
}

// duelBoutActor returns the duellist who owes the next bout action: the
// responder if a declared bout is unresolved, else the declarer (=
// InitiativePlayerID). Returns 0 if neither can be determined.
func duelBoutActor(ctx context.Context, q *dbgen.Queries, plan *dbgen.Plan, state *gamepkg.DuelResolutionData) int64 {
	latest, err := q.GetLatestDuelBout(ctx, plan.ID)
	if err == nil && !latest.ResolvedAt.Valid {
		return latest.ResponderID
	}
	if state.InitiativePlayerID != nil {
		return *state.InitiativePlayerID
	}
	return 0
}

// AimLocked implements AimLocker. A duel that has not started resolving has no phase
// yet (the struct exists from preparation, the phase is set in OnResolve), so an
// empty phase means "not begun". A stake already laid also locks it, even though the
// duel stays in setup until both sides have staked and champion election is
// optional: re-aiming then would strand that stake.
func (pduelHandler) AimLocked(
	ctx context.Context, q *dbgen.Queries, plan *dbgen.Plan, resData *ResolutionData,
) (bool, error) {
	d := resData.Duel
	if d == nil {
		return false, nil
	}
	if (d.Phase != "" && d.Phase != duelPhaseSetup) || d.PreparerChampionDeclared || d.TargetChampionDeclared {
		return true, nil
	}
	stakes, err := q.ListDuelStakesByPlan(ctx, plan.ID)
	return len(stakes) > 0, err
}

// ChoiceDecided implements ChoiceDecider. A duel's make-choice with an empty claim
// records the choice with nothing decided (the claimant still owes which stakes to
// take), so the choice is made only when the duel is done.
func (pduelHandler) ChoiceDecided(resData *ResolutionData) bool {
	return resData.Duel != nil && resData.Duel.Phase == duelPhaseDone
}

// AfterResolved implements AfterResolver. A festivity that spawned this duel is paused
// on it, and a duel strips its players. It opens a transaction of its own that locks
// the festivity (hfFestivityAfterDuel), so it runs after the duel's close has
// committed, never inside it: the duel's transaction would hold the duel's lock while
// taking the festivity's.
func (pduelHandler) AfterResolved(ctx context.Context, q *dbgen.Queries, manager *hub.Manager, plan dbgen.Plan) {
	if err := hfFestivityAfterDuel(ctx, q, manager, plan); err != nil {
		loggerFromContext(ctx).WarnContext(ctx,
			"could not refresh the festivity a duel resolved inside",
			"duel_plan_id", plan.ID, "err", err)
	}
}

// CheckPrepRequest implements PrepRequestChecker.
func (pduelHandler) CheckPrepRequest(body *PreparePlanRequest) string {
	return pduelDuelTypeError(body.DuelType)
}

// SavePrepData implements PrepDataSaver: the duel's type.
func (pduelHandler) SavePrepData(
	ctx context.Context, q *dbgen.Queries, plan *dbgen.Plan, body *PreparePlanRequest,
) (*dbgen.Asset, error) {
	resData := loadResolutionData(plan.ResolutionData)
	resData.EnsureDuel().DuelType = body.DuelType
	if err := saveResolutionData(ctx, q, plan.ID, resData); err != nil {
		return nil, failedErr(ctx, "could not save duel type", err)
	}
	return nil, reloadPlan(ctx, q, plan)
}
