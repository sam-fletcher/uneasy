package handler

// handler/plan_clandestinely_liaise.go — Clandestinely Liaise plan handler (Phase 3c).
//
// Clandestinely Liaise (knowledge, delay: variable) is a multi-phase plan
// with no standard dice roll. Two players meet in secret, share secrets, and
// may schedule a future meeting.
//
// Variable Delay — Simultaneous Reveal:
//   When prepared, both the preparer and their chosen partner simultaneously
//   reveal a die face (1–6). delay = ceil(average). The plan's row_number is
//   set after both submit.
//
// Resolution phases (tracked in ResData.LiaisePhase):
//   "together_at_last"    — scene-setting posts; focus player advances when ready.
//   "secrets_we_keep"     — each player picks one of their own assets to hold
//                           the meeting's secret and writes the meeting on its
//                           underside. Submitted simultaneously via keep-secret;
//                           each pick (the asset) is public as it lands, the
//                           text is not.
//   "things_we_share"     — both players simultaneously choose one option each
//                           (look_at_secret, update_peer, break_peer, take_gift,
//                           leverage_partner). Submitted via share-choice.
//   "when_will_i_see_you_again" — optional re-delay reveal. Face 0 = cancel.
//
// OnResolve sets phase to "together_at_last" and returns nil (no dice roll).
//
// CanComplete: plan must have reached the "when_will_i_see_you_again" phase
//   and both redelay reveals must be complete (or both cancelled with face 0).
//
// Extra routes:
//   POST /api/plans/:planId/advance-liaise   Focus player advances to next phase.
//   POST /api/plans/:planId/keep-secret      Player commits their secret-bearing asset
//                                            and the meeting's text ({asset_id, text}).
//   POST /api/plans/:planId/share-choice     Player submits Things We Share choice.
//   POST /api/plans/:planId/redelay-reveal   Player submits re-delay face (0 = cancel).

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"slices"

	dbgen "uneasy/db/gen"
	"uneasy/game"
	"uneasy/model"
)

// Liaise phase aliases — re-export the typed enum from the game package
// so handler code can use the unqualified names.
const (
	LiaiseTogetherAtLast       = game.LiaisePhaseTogetherAtLast
	LiaiseSecretsWeKeep        = game.LiaisePhaseSecretsWeKeep
	LiaiseThingsWeShare        = game.LiaisePhaseThingsWeShare
	LiaiseWhenWillISeeYouAgain = game.LiaisePhaseWhenWillISeeYouAgain
	LiaiseDone                 = game.LiaisePhaseDone
)

// Things We Share choice values.
const (
	liaiseChoiceLookAtSecret    = "look_at_secret"
	liaiseChoiceUpdatePeer      = "update_peer"
	liaiseChoiceBreakPeer       = "break_peer"
	liaiseChoiceTakeGift        = "take_gift"
	liaiseChoiceLeveragePartner = "leverage_partner"
)

func init() {
	RegisterPlan(model.PlanClandestinelyLiaise, clHandler{})
}

type clHandler struct{}

func (clHandler) Metadata() PlanMetadata {
	// Delay -1 = variable; the actual delay is determined by simultaneous
	// reveal, and can never be less than 1 (see MinDelay doc comment).
	return PlanMetadata{Category: model.CategoryKnowledge, Delay: -1, MinDelay: 1}
}

// PreparedDescriptor names the two peers about to meet. The liaison itself is
// "secret" in the fiction, but it's more fun for the table to know a clandestine
// meeting is brewing (dramatic irony) — so the prepared log leans into it.
func (clHandler) PreparedDescriptor(
	ctx context.Context,
	q *dbgen.Queries,
	plan dbgen.Plan,
	resData *ResolutionData,
) (string, bool) {
	l := resData.Liaise
	if l == nil || l.PreparerPeerID == nil || l.PartnerPeerID == nil {
		return "", false
	}
	return fmt.Sprintf("prepared Clandestinely Liaise — a secret meeting between %s and %s%s",
		assetDisplayName(ctx, q, *l.PreparerPeerID),
		assetDisplayName(ctx, q, *l.PartnerPeerID),
		notesSuffix(plan)), true
}

// ResolvedDescriptor gives the liaison's always-make resolution a flavor line
// instead of the tautological "Clandestinely Liaise succeeded." — a liaison
// carries no roll and no failure path (see OnResolve), so it always "makes";
// the meeting simply happens. result is always makeOutcome here.
func (clHandler) ResolvedDescriptor(_ context.Context, _ *dbgen.Queries, _ dbgen.Plan, result string) (string, bool) {
	if result == makeOutcome {
		return "The clandestine meeting came to an end.", true
	}
	return "", false
}

// PlanSceneParticipants: the preparer and their partner (plan.TargetPlayerID),
// named at preparation. A Make Demands winner can change the partner before the
// meeting starts, and the scene is then recast from this (recastPlanScene). The meeting plays out
// publicly at the table like any other scene (secrecy is diegetic, gated at
// the choice level — see keep-secret — not the scene level).
func (clHandler) PlanSceneParticipants(_ context.Context, _ *dbgen.Queries, plan *dbgen.Plan) ([]int64, error) {
	if plan.TargetPlayerID == nil {
		return nil, nil
	}
	return []int64{plan.PreparerID, *plan.TargetPlayerID}, nil
}

func (clHandler) ValidatePreparation(ctx context.Context, v *ValidationContext) (*int16, string) {
	if v.TargetPlayerID == nil {
		return nil, "clandestinely_liaise requires target_player_id (the partner)"
	}
	if v.Player != nil && *v.TargetPlayerID == v.Player.ID {
		return nil, "you cannot liaise with yourself"
	}
	// A liaison is a meeting between two SPECIFIC peers, one from each player's
	// retinue, chosen at prep. Both are required and each must be a peer owned
	// by the respective player. (The preparer selects both for now; the prep UI
	// recommends coordinating the partner's pick in chat first.)
	if v.Player != nil {
		if msg := clValidateMeetingPeer(ctx, v.Q, v.Player.ID, v.PreparerPeerID,
			"your own"); msg != "" {
			return nil, msg
		}
	}
	if msg := clValidateMeetingPeer(ctx, v.Q, *v.TargetPlayerID, v.PartnerPeerID,
		"your partner's"); msg != "" {
		return nil, msg
	}
	// Row 0 is the placeholder value; the actual row is set after the delay reveal.
	// The row bounds check against row 13 happens in the reveal completion flow.
	return nil, ""
}

// clValidateMeetingPeer checks that peerID names a non-destroyed peer asset
// owned by ownerID. label ("your own" / "your partner's") personalises the
// error. Returns "" when valid.
func clValidateMeetingPeer(
	ctx context.Context,
	q *dbgen.Queries,
	ownerID int64,
	peerID *int64,
	label string,
) string {
	if peerID == nil {
		return fmt.Sprintf("pick %s peer to bring to the meeting", label)
	}
	asset, err := q.GetAssetByID(ctx, *peerID)
	if err != nil {
		return fmt.Sprintf("%s meeting peer not found", label)
	}
	if asset.OwnerID != ownerID {
		return fmt.Sprintf("%s meeting peer must be a peer you each own", label)
	}
	if asset.AssetType != model.AssetPeer {
		return fmt.Sprintf("%s meeting peer must be a peer asset", label)
	}
	if asset.IsDestroyed {
		return fmt.Sprintf("%s meeting peer is destroyed", label)
	}
	return ""
}

// ComputeDifficulty: CL has no dice roll so difficulty is not used in play.
// Returning 0 (N/A) for display purposes.
func (clHandler) ComputeDifficulty(
	_ context.Context,
	_ *dbgen.Queries,
	_ *dbgen.Plan,
	_ *ResolutionData,
) (int16, error) {
	return 0, nil
}

// OnResolve sets the plan phase to "together_at_last" and returns nil — CL
// does not use the standard dice roll mechanism.
func (clHandler) OnResolve(ctx context.Context, deps *PlanDeps, plan *dbgen.Plan) (*dbgen.DiceRoll, error) {
	resData := loadResolutionData(plan.ResolutionData)
	resData.EnsureLiaise().Phase = LiaiseTogetherAtLast

	if err := saveResolutionData(ctx, deps.Q, plan.ID, resData); err != nil {
		return nil, fmt.Errorf("could not set liaise phase: %w", err)
	}

	broadcastEvent(ctx, deps.Manager, plan.GameID, model.EventLiaisePhaseChanged, model.LiaisePhaseChangedPayload{
		PlanID: plan.ID,
		Phase:  string(LiaiseTogetherAtLast),
	})

	return nil, nil
}

// ApplyChoice: no standard make/mar in CL; all choices are through extra routes.
func (clHandler) ApplyChoice(
	_ context.Context,
	_ *PlanDeps,
	_ *dbgen.Plan,
	_ *ResolutionData,
	_ []string,
	_ string,
) error {
	return nil
}

// CanComplete verifies the plan has completed all phases, including that the
// redelay reveal (When Will I See You Again) has been resolved.
func (clHandler) CanComplete(_ *dbgen.Plan, resData *ResolutionData) error {
	ld := resData.EnsureLiaise()
	if ld.Phase != LiaiseDone {
		return fmt.Errorf("liaise is still in phase %q — all four phases must complete first", ld.Phase)
	}
	return nil
}

func (clHandler) ExtraRoutes(deps *PlanDeps) map[string]http.HandlerFunc {
	return map[string]http.HandlerFunc{
		"advance-liaise": clAdvanceLiaiseHandler(deps),
		"keep-secret":    clKeepSecretHandler(deps),
		"share-choice":   clShareChoiceHandler(deps),
		"redelay-reveal": clRedelayRevealHandler(deps),
	}
}

// ── OnPrepare ─────────────────────────────────────────────────────────────────

// OnPrepare implements OnPreparer. Called immediately after the plan is created
// by PreparePlan. Sets up the simultaneous delay reveal between preparer and
// partner.
//
// The RowNumber guard is defensive. A liaison is never given a row at
// preparation any more, including under Explosive Finale: whether it overflows
// is decided by the delay reveal, so it cannot be marked a bonus plan up front
// (adr/ENDGAME_VOTE_AND_FINALE_PLAN.md §4). An overflowing reveal collapses onto
// row 13 and spends the slot in applyLiaiseDelayResult instead. Skipping the
// reveal for a plan that somehow arrives with a row stays correct either way.
func (clHandler) OnPrepare(ctx context.Context, deps *PlanDeps, plan *dbgen.Plan) error {
	if plan.TargetPlayerID == nil {
		return errors.New("clandestinely_liaise requires a target player (partner)")
	}
	partnerID := *plan.TargetPlayerID

	resData := loadResolutionData(plan.ResolutionData)
	ld := resData.EnsureLiaise()
	ld.PartnerID = &partnerID

	if plan.RowNumber == nil {
		// Create the simultaneous reveal row for the delay.
		reveal, err := deps.Q.CreateSimultaneousReveal(ctx, dbgen.CreateSimultaneousRevealParams{
			GameID:     plan.GameID,
			PlanID:     &plan.ID,
			RevealType: revealTypeLiaiseDelay,
		})
		if err != nil {
			return fmt.Errorf("could not create liaise delay reveal: %w", err)
		}

		// Register both participants.
		if err := deps.Q.CreateRevealEntry(ctx, dbgen.CreateRevealEntryParams{
			RevealID: reveal.ID,
			PlayerID: plan.PreparerID,
		}); err != nil {
			return fmt.Errorf("could not add preparer to reveal: %w", err)
		}
		if err := deps.Q.CreateRevealEntry(ctx, dbgen.CreateRevealEntryParams{
			RevealID: reveal.ID,
			PlayerID: partnerID,
		}); err != nil {
			return fmt.Errorf("could not add partner to reveal: %w", err)
		}

		ld.DelayRevealID = &reveal.ID
	}

	if err := saveResolutionData(ctx, deps.Q, plan.ID, resData); err != nil {
		return fmt.Errorf("could not save liaise resolution data: %w", err)
	}

	return nil
}

// ResolvingWaitees narrows a resolving Clandestinely Liaise during its
// collaborative submit phases so the WaitingOnBar names exactly who still owes
// a submission — never the focus player, who (unlike every other resolving
// plan) is often not even a participant, since the liaison was prepared on an
// earlier turn and resolves on its delayed row. together_at_last names the Make
// Demands winner who presses advance, when there is one; otherwise it and done
// return false and ride the generic plan_resolving case, which already names the
// resolving plan's preparer.
//
// It names whoever HOLDS each pending seat, which is not always the seat's own
// player: after a Make Demands perform_steps win the preparer's seat belongs to
// the winner, the preparer is locked out of it, and naming the preparer would
// point the table at the one person who cannot act (see clSeatsFor). Both seats
// held by one player (the demander is also the partner) name that player once.
func (clHandler) ResolvingWaitees(ctx context.Context, q *dbgen.Queries, plan *dbgen.Plan) (model.RowState, bool) {
	resData := loadPlanResolutionData(plan)
	ld := resData.Liaise
	if ld == nil || ld.PartnerID == nil {
		return model.RowState{}, false
	}
	participants := []int64{plan.PreparerID, *ld.PartnerID}
	preparerHolder := clPreparerSeatHolder(ctx, q, plan)
	holderOf := func(seat int64) int64 {
		if seat == plan.PreparerID {
			return preparerHolder
		}
		return seat
	}

	//nolint:exhaustive // done handled by default (rides generic)
	switch ld.Phase {
	case game.LiaisePhaseSecretsWeKeep:
		submitted := map[int64]bool{}
		for _, ks := range ld.KeptSecrets {
			submitted[ks.PlayerID] = true
		}
		return liaisePendingState(plan, participants, submitted, holderOf)
	case game.LiaisePhaseThingsWeShare:
		submitted := map[int64]bool{}
		for _, id := range ld.ShareSubmitterIDs {
			submitted[id] = true
		}
		return liaisePendingState(plan, participants, submitted, holderOf)
	case game.LiaisePhaseWhenWillISeeYouAgain:
		submitted := liaiseRedelaySubmitters(ctx, q, ld)
		return liaisePendingState(plan, participants, submitted, holderOf)
	case game.LiaisePhaseTogetherAtLast:
		// Moving the meeting on is the Make Demands winner's step, not the preparer's.
		if standIn := clStandInAdvancer(ctx, q, plan); standIn != 0 {
			return markStandIn(
				model.RowState{Kind: model.RowStatePlanResolving, ActingPlayerIDs: []int64{standIn}},
				plan,
				standIn,
			), true
		}
		return model.RowState{}, false
	default:
		return model.RowState{}, false
	}
}

// liaisePendingState names the players who still owe a submission in a
// collaborative liaise sub-phase: for each seat in participants that hasn't
// submitted, whoever holds it (holderOf), once each. All three submit phases
// auto-advance the moment both seats are in (no preparer "Advance" click), so
// when nobody is pending the row rides the generic plan_resolving case (returns
// false) — the transient both-in state is never the table's resting state.
//
// A holder of the preparer's seat who is not the preparer is acting under the demand, and only
// while that seat is the pending one: a Make Demands winner who is also the partner reads
// "demanded from" for the preparer's seat and not once only the partner's own is owed.
func liaisePendingState(
	plan *dbgen.Plan,
	participants []int64,
	submitted map[int64]bool,
	holderOf func(seat int64) int64,
) (model.RowState, bool) {
	var pending, preparerSeat []int64
	for _, seat := range participants {
		if submitted[seat] {
			continue
		}
		holder := holderOf(seat)
		if !slices.Contains(pending, holder) {
			pending = append(pending, holder)
		}
		if seat == plan.PreparerID {
			preparerSeat = append(preparerSeat, holder)
		}
	}
	if len(pending) == 0 {
		return model.RowState{}, false
	}
	return markStandIn(
		model.RowState{Kind: model.RowStateLiaiseResolving, ActingPlayerIDs: pending},
		plan,
		preparerSeat...), true
}

// liaiseRedelaySubmitters returns the set of participants who have submitted a
// face in the when-will-I-see-you-again redelay reveal.
func liaiseRedelaySubmitters(ctx context.Context, q *dbgen.Queries, ld *game.LiaiseResolutionData) map[int64]bool {
	submitted := map[int64]bool{}
	if ld.RedelayRevealID == nil {
		return submitted
	}
	entries, err := q.ListRevealEntries(ctx, *ld.RedelayRevealID)
	if err != nil {
		return submitted
	}
	for _, e := range entries {
		if e.Face != nil {
			submitted[e.PlayerID] = true
		}
	}
	return submitted
}

// AimLocked implements AimLocker. A liaison that has not started resolving has no
// phase yet, so an empty phase means "not begun", and so does the opening "together
// at last", where nobody has moved.
func (clHandler) AimLocked(
	_ context.Context, _ *dbgen.Queries, _ *dbgen.Plan, resData *ResolutionData,
) (bool, error) {
	l := resData.Liaise
	return l != nil && l.Phase != "" && l.Phase != LiaiseTogetherAtLast, nil
}

// DelayRevealType implements DelayRevealPlan.
func (clHandler) DelayRevealType() string { return revealTypeLiaiseDelay }

// ApplyDelayResult implements DelayRevealPlan.
func (clHandler) ApplyDelayResult(ctx context.Context, tx *PlanDeps, planID int64, resultDelay int16) error {
	return applyLiaiseDelayResult(ctx, tx, planID, resultDelay)
}

// SavePrepData implements PrepDataSaver: the two meeting peers. OnPrepare has no
// access to the request body, so they are stored here; it then loads and augments
// this resolution_data with the partner pointer and delay reveal.
func (clHandler) SavePrepData(
	ctx context.Context, q *dbgen.Queries, plan *dbgen.Plan, body *PreparePlanRequest,
) (*dbgen.Asset, error) {
	resData := loadResolutionData(plan.ResolutionData)
	ld := resData.EnsureLiaise()
	ld.PreparerPeerID = body.PreparerPeerID
	ld.PartnerPeerID = body.PartnerPeerID
	if err := saveResolutionData(ctx, q, plan.ID, resData); err != nil {
		return nil, failedErr(ctx, "could not save liaise meeting peers", err)
	}
	return nil, reloadPlan(ctx, q, plan)
}
