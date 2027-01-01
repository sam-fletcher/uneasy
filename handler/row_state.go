package handler

import (
	"context"
	"errors"
	"maps"
	"slices"

	"github.com/jackc/pgx/v5"

	dbgen "uneasy/db/gen"
	gamepkg "uneasy/game"
	"uneasy/hub"
	appMiddleware "uneasy/middleware"
	"uneasy/model"
)

// ComputeRowState returns the single authoritative RowState for a game by
// reading the persisted state of plans, scenes, wars, and reveals.
//
// Precedence chain — the open-roll gate first, then rulebook step 1, then
// the in-row sequence:
//
//  1. Not main_event              → PhaseNotMainEvent
//  2. Open interactive dice roll  → AwaitDiceRoll              (top of the chain)
//     2.5. Endgame vote open      → AwaitEndgameVote           (row 7 → 8 gap)
//  3. Outstanding surrender claim → AwaitSurrenderClaim
//  4. Outstanding battle cost     → AwaitBattleCost            (rulebook step 1)
//  5. Plan resolving              → PlanResolving              (step 2, active)
//     5x. Player owes a replacement main character → AwaitMainCharacterChoice
//  6. Open delay-reveal plan      → AwaitDelayReveal           (Make War / CL)
//     6.5. Delayed newcomer due    → AwaitLateArrival           (as the row opens)
//  7. Follow-scene turn for a plan that just resolved on this row
//     → SceneSetting / SceneActive / PostSceneAction (followSceneGate)
//  8. Plan pending on current row → PlanPending                (step 2, queued)
//     8.5. Explosive Finale row 13 → FinaleRowComplete         (the row is over)
//  9. Focus player has a started, not-yet-ended turn-scene → SceneActive (step 4)
//  10. Focus player's turn-scene has ended_at set → PostSceneAction      (step 5)
//  11. Default                    → SceneSetting                        (step 3)
//
// The inline comments in rowStateFromReads carry these same numbers.
//
// Note on where the delay reveal sits: an open reveal is the preparer's step 5
// still in flight. Their turn is not over (they keep the marker until the faces
// are in), so nothing that belongs to a turn or to the next plan may show over
// it. Below the follow-scene gate it was hidden on every turn that follows a
// resolved plan: the table saw post_scene_action, nobody got the face picker and
// the preparer's every action was refused. Below the pending-plan step, the
// row's next plan would start in the middle of the reveal.
//
// Note on the roll gate: an open interactive roll (Shake-Up rolls are a
// separate mechanic, excluded by GetOpenRollByGame) blocks everything below
// it, including the war-conflict gates — this codifies the client-side
// override that has always taken precedence over the row state in the
// WaitingOnBar.
//
// Note on the endgame-vote gate: it sits this high because the flag it reads
// (games.ending_vote_open) can only be set by the row-advance gate, which runs
// its vote check after every other block — so when the flag is true, row 7 is
// finished and nothing is in flight underneath. It is deliberately NOT a mid-row
// condition on current_row >= 8: sitting below the plan gates, such a check would
// fire after a row-8 plan resolved on a board that had one and at the boundary on
// a board that didn't — two different beats depending on the state of play.
//
// Note on delay reveal vs. battle costs: a Make War plan that just finished
// its reveal puts an active war on a future row (or the current one). Battle
// costs only become due at the START of a row in which a war is active. So
// the two gates don't fight — costs precede a fresh reveal chronologically,
// and the reveal precedes the cost it eventually enables.
func ComputeRowState(ctx context.Context, q *dbgen.Queries, gameID int64) (model.RowState, error) {
	_, rs, err := gameAndRowState(ctx, q, gameID)
	return rs, err
}

// gameAndRowState is ComputeRowState with the game row it was worked out from.
func gameAndRowState(ctx context.Context, q *dbgen.Queries, gameID int64) (dbgen.Game, model.RowState, error) {
	game, err := q.GetGameByID(ctx, gameID)
	if err != nil {
		return dbgen.Game{}, model.RowState{}, err
	}
	rs, err := computeRowStateForGame(ctx, q, game)
	return game, rs, err
}

// computeRowStateForGame is ComputeRowState with the game row already in hand.
// It exists for the one caller that has just loaded it — ComputeWaitState, which
// dispatches on game.Phase and would otherwise pay a second GetGameByID for the
// row it is holding. That is once per main-event table on the profile page's
// list, which loads every table an account is in.
//
// Prefer ComputeRowState everywhere else: passing a game read earlier in a
// request is only safe because nothing between the two reads mutates it.
func computeRowStateForGame(ctx context.Context, q *dbgen.Queries, game dbgen.Game) (model.RowState, error) {
	if rs, ok := phaseGate(&game); ok {
		return rs, nil
	}

	// Every gate's first read, in one round trip. The gates below still run
	// in precedence order and still short-circuit; they just read from the
	// snapshot instead of each paying its own trip. Only a gate that FIRES
	// (an open roll, a war with costs owed, a plan mid-resolution) reads
	// further, and those are the rare states.
	reads, err := loadRowStateReads(ctx, q, &game)
	if err != nil {
		return model.RowState{}, err
	}
	rs, err := rowStateFromReads(ctx, q, &game, reads)
	if err != nil {
		return model.RowState{}, err
	}
	if err := fillSceneWaits(ctx, q, &rs, reads.RowScenes); err != nil {
		return model.RowState{}, err
	}
	setRowTitle(ctx, &rs, reads)
	rs.MainCharacterSwapOpen = mainCharacterSwapOpen(rs.Kind)
	return rs, nil
}

// phaseGate answers for a game outside the Main Event, which has no row state.
func phaseGate(game *dbgen.Game) (model.RowState, bool) {
	if game.Phase != model.PhaseMainEvent {
		return model.RowState{Kind: model.RowStatePhaseNotMainEvent}, true
	}
	return model.RowState{}, false
}

// gatesToBattleCost is the top of the precedence chain, down to the cost of battle: the phase, an
// open roll, the endgame vote, an open surrender claim, then a war that owes. The row state runs it
// first. The war views run it on their own reads, to learn whether the row is held for the cost of
// battle (warJoinWindow) without working out the rest; a gate that fires above it reads what it
// needs through q.
func gatesToBattleCost(
	ctx context.Context,
	q *dbgen.Queries,
	wr warReader,
	game *dbgen.Game,
	openRoll *dbgen.DiceRoll,
	claims []dbgen.WarSurrenderClaim,
	wars []dbgen.War,
) (model.RowState, bool, error) {
	if rs, ok := phaseGate(game); ok {
		return rs, true, nil
	}

	// 2. Open interactive dice roll — top-of-chain gate, above everything else.
	if rs, ok, err := diceRollGate(ctx, q, openRoll); err != nil || ok {
		return rs, ok, err
	}

	// 2.5. Endgame vote open — the row 7 → 8 advance is paused while the table
	// votes on how the game ends.
	if rs, ok, err := endgameVoteGate(ctx, q, game); err != nil || ok {
		return rs, ok, err
	}

	// 3/4. War-conflict gates (open surrender claim, then outstanding battle
	// costs) — the highest-priority unresolved blocks, above plan resolution.
	return warConflictGate(ctx, wr, game.ID, game.CurrentRow, claims, wars)
}

// rowStateFromReads runs the precedence chain over a snapshot of the facts it
// reads. Split from computeRowStateForGame so the title is attached once,
// after any of the chain's many early returns.
func rowStateFromReads(
	ctx context.Context,
	q *dbgen.Queries,
	game *dbgen.Game,
	reads *rowStateReads,
) (model.RowState, error) {
	// 2 to 4. The top of the chain, down to the cost of battle.
	if rs, ok, gErr := gatesToBattleCost(ctx, q, q, game, reads.OpenRoll, reads.Claims, reads.Wars); gErr != nil {
		return model.RowState{}, gErr
	} else if ok {
		return rs, nil
	}

	plans := reads.Plans

	// 5. Plan currently resolving.
	if rs, ok := planResolvingGate(ctx, q, plans); ok {
		return rs, nil
	}

	// 5x. Replacement main character owed. A take/trade/payment (or a fatal
	// break) may have left a player with no main character. Every player must
	// always have exactly one, so the table pauses here until each such player
	// picks a replacement. Placed below the active plan-resolution gates above
	// (a resolution that *caused* the loss finishes first, including its
	// post-commit sub-flows) but above the follow-scene/pending/turn states, so
	// the obligation surfaces before any new turn or plan kickoff.
	if rs, ok := mainCharacterChoiceGate(reads.MissingMainCharacter); ok {
		return rs, nil
	}

	// 6. Open delay-reveal plan (Make War or Clandestinely Liaise).
	// The kind is the same for both: the client picks the panel from the plan
	// named by PlanID, and VotePlanType lets it read for that panel before it
	// has the plan. Above the follow-scene and
	// pending-plan steps: the preparer's turn is held open until the faces are
	// in (see the note on ComputeRowState).
	if dr := openDelayRevealPlan(plans); dr != nil {
		id := dr.ID
		ids, drErr := delayRevealPendingSubmitters(ctx, q, dr)
		if drErr != nil {
			return model.RowState{}, drErr
		}
		return model.RowState{
			Kind: model.RowStateAwaitDelayReveal, PlanID: &id, ActingPlayerIDs: ids, VotePlanType: &dr.PlanType,
		}, nil
	}

	// 6.5. A delayed newcomer due on this row (Make Introductions' mar, p.52). Every
	// gate above is either another moment (a roll, the vote before row 8, an open
	// reveal, which is still the previous turn) or comes first: the cost of battle is
	// step 1 of the row, and a main character it destroys is replaced before anything
	// new begins. Every step below is the row going on: no plan starts (the
	// auto-kickoff acts on plan_pending alone), no turn opens, and an Explosive
	// Finale's row 13 is not called complete, until the newcomer is finished. A plan
	// already resolving keeps the table; only a dev jump can put one over an arrival.
	if rs, ok := lateArrivalGate(reads.DueArrivals); ok {
		return rs, nil
	}

	// 7. Follow-scene turn for a plan that just resolved on this row.
	// When two plans share a row, the rulebook inserts a full focus-player
	// turn between them — set the scene (using the resolved plan's follow-on
	// prompt), roleplay, prepare/refresh, pass focus — before the next plan
	// resolves. Without this gate the pending-plan step below would win and
	// the next plan would be auto-kicked off the instant the first resolved,
	// skipping the scene/prepare/pass steps entirely. The gate only fires
	// while the resolved plan's follow-scene turn is still in progress (its
	// setter still holds focus); once they pass, it falls through to the
	// pending-plan step so the next plan resolves for the new focus player.
	if rs, ok := followSceneGate(game, reads.RecentResolved, reads.RowScenes); ok {
		return rs, nil
	}

	// 8. Plan pending on the current row. A brief pre-kickoff/recovery state;
	// same actor as resolution — the preparer owns it.
	if top := topPendingPlanOnRow(plans, game.CurrentRow); top != nil {
		id := top.ID
		return model.RowState{
			Kind:            model.RowStatePlanPending,
			PlanID:          &id,
			ActingPlayerIDs: []int64{top.PreparerID},
		}, nil
	}

	// 8.5. Explosive Finale, row 13 — no turns and no scenes. Every gate above
	// has stood down, so nothing is left to resolve and the row is over. The
	// three turn-scene states below are deliberately unreachable here;
	// broadcastRowState turns this kind into the advance that lands in the
	// Shake-Up.
	if finaleRowNoScenes(game) {
		return model.RowState{Kind: model.RowStateFinaleRowComplete}, nil
	}

	// 9/10/11. Turn-scene state for the focus player.
	if game.FocusPlayerID == nil {
		// No focus player set yet in main_event — treat as scene_setting
		// so clients render the most permissive empty state.
		return model.RowState{Kind: model.RowStateSceneSetting}, nil
	}
	turnScene := reads.turnScene
	if turnScene == nil {
		// 11. No turn-scene yet for this row & focus player.
		return model.RowState{Kind: model.RowStateSceneSetting, ActingPlayerIDs: focusActingIDs(game)}, nil
	}
	if !turnScene.EndedAt.Valid {
		// 9. Turn-scene started and still running.
		id := turnScene.ID
		// Who it waits on is filled in by fillSceneWaits.
		return model.RowState{Kind: model.RowStateSceneActive, SceneID: &id}, nil
	}
	// 10. Turn-scene ended → focus player is in post-scene action step.
	return model.RowState{Kind: model.RowStatePostSceneAction, ActingPlayerIDs: focusActingIDs(game)}, nil
}

// rowStateReads is the snapshot computeRowStateForGame's gates read from: the
// first read of every gate, fetched together (dbgen.RowStateReads), and the
// turn scene picked out of them.
type rowStateReads struct {
	dbgen.RowStateReads

	turnScene *dbgen.Scene // nil: no focus player, or no turn scene yet
}

// loadRowStateReads fetches the gates' reads in one batch, one round trip on a
// pool and inside a transaction alike. Before this the chain was eight to ten
// serial statements on every mutation, since broadcastRowState runs after each
// one; now it is the game row plus one round trip in the common case.
func loadRowStateReads(ctx context.Context, q *dbgen.Queries, game *dbgen.Game) (*rowStateReads, error) {
	reads, err := q.RowStateReads(ctx, game.ID, game.CurrentRow)
	if err != nil {
		return nil, err
	}
	out := &rowStateReads{RowStateReads: *reads}
	// The turn scene is the focus player's turn-kind scene on this row; both
	// are in RowScenes already, so no read of its own.
	if game.FocusPlayerID != nil {
		out.turnScene = findTurnScene(out.RowScenes, *game.FocusPlayerID)
	}
	return out, nil
}

// focusActingIDs returns the focus player as a one-element ActingPlayerIDs
// slice, or nil when no focus player is set yet — the same "no one named"
// semantics the client's focusWaitee fallback used before this field existed.
func focusActingIDs(game *dbgen.Game) []int64 {
	if game.FocusPlayerID == nil {
		return nil
	}
	return []int64{*game.FocusPlayerID}
}

// findFollowScene returns the follow-scene set for a resolved plan (the scene
// whose resolved_plan_id points at it), or nil if none exists yet. There is at
// most one per plan: CreateScene attaches resolved_plan_id to the scene set
// after a resolution, and only one such scene is allowed per resolved plan.
// The kind check is defense-in-depth: a plan-scene never sets resolved_plan_id
// (it's tied to the plan it belongs to via plan_id instead), so this could
// only matter if that invariant were ever violated.
func findFollowScene(scenes []dbgen.Scene, planID int64) *dbgen.Scene {
	for i := range scenes {
		if scenes[i].Kind == model.SceneKindTurn &&
			scenes[i].ResolvedPlanID != nil && *scenes[i].ResolvedPlanID == planID {
			return &scenes[i]
		}
	}
	return nil
}

// findTurnScene picks the focus player's turn-scene out of the row's scenes:
// their turn-kind scene with no resolved_plan_id (the one they set at the
// start of their turn), ended or not. It replaced a dedicated LIMIT 1 query;
// ListScenesForRow orders by started_at, so the first match is the same row
// that query returned.
func findTurnScene(scenes []dbgen.Scene, focusPlayerID int64) *dbgen.Scene {
	for i := range scenes {
		sc := &scenes[i]
		if sc.FocusPlayerID == focusPlayerID && sc.Kind == model.SceneKindTurn && sc.ResolvedPlanID == nil {
			return sc
		}
	}
	return nil
}

// followSceneGate reports the focus player's row-state when the most-recently
// resolved plan on the current row still owes (or is mid-) its follow-scene
// turn. It returns ok=false — deferring to the normal pending-plan precedence —
// when no plan has resolved on this row yet (we're at the row's first
// resolution, which the rulebook runs before any scene), or when the resolved
// plan's follow-scene turn is already complete (its setter has passed focus).
//
//   - no follow-scene yet          → SceneSetting   (focus owes the scene)
//   - follow-scene not ended       → SceneActive    (roleplaying it)
//   - follow-scene ended, setter still holds focus → PostSceneAction
//   - follow-scene ended, focus moved on → ok=false (turn done; next plan resolves)
func followSceneGate(game *dbgen.Game, recent *dbgen.Plan, scenes []dbgen.Scene) (model.RowState, bool) {
	// Explosive Finale, row 13: no scenes at all, so no plan there owes a
	// follow-scene turn. Standing down lets the chain fall through to the
	// pending-plan step, where broadcastRowState's auto-kickoff chains the next
	// plan straight off the back of the one that just resolved — which is what
	// "resolve plan after plan" means mechanically.
	if finaleRowNoScenes(game) {
		return model.RowState{}, false
	}
	if recent == nil {
		// No plan has resolved on this row → row start; resolve first.
		return model.RowState{}, false
	}

	follow := findFollowScene(scenes, recent.ID)
	if follow == nil {
		// The focus player owes the just-resolved plan's follow-scene.
		return model.RowState{Kind: model.RowStateSceneSetting, ActingPlayerIDs: focusActingIDs(game)}, true
	}
	if !follow.EndedAt.Valid {
		id := follow.ID
		return model.RowState{Kind: model.RowStateSceneActive, SceneID: &id}, true
	}
	// Follow-scene ended. If its setter still holds focus, they owe the
	// post-scene action (prepare a plan or refresh) before passing. Once
	// they've passed — focus has moved to another player — the turn is
	// complete and the next pending plan should resolve.
	if game.FocusPlayerID != nil && *game.FocusPlayerID == follow.FocusPlayerID {
		return model.RowState{Kind: model.RowStatePostSceneAction, ActingPlayerIDs: focusActingIDs(game)}, true
	}
	return model.RowState{}, false
}

// topPendingPlanOnRow returns the lowest-row_order pending plan on rowNumber,
// matching plansPendingOnRow in shared.ts. plans is assumed already ordered
// by (row_number, row_order) ascending — ListPlansByGame guarantees this.
func topPendingPlanOnRow(plans []dbgen.Plan, rowNumber int16) *dbgen.Plan {
	for i := range plans {
		p := &plans[i]
		if p.Status != model.PlanPending {
			continue
		}
		if p.RowNumber == nil || *p.RowNumber != rowNumber {
			continue
		}
		return p
	}
	return nil
}

// hasOpenDelayReveal is the predicate shared by every plan type whose
// landing row is set by a simultaneous reveal rather than a fixed delay:
// the plan is 'pending' and its row_number is still nil. Today that's
// Make War and Clandestinely Liaise; if a future plan type adopts the
// same pattern, this predicate will pick it up automatically.
func hasOpenDelayReveal(p *dbgen.Plan) bool {
	return p.Status == model.PlanPending && p.RowNumber == nil
}

// isDelayRevealPlanType reports whether plan_type uses a simultaneous
// reveal to set its landing row (DelayRevealPlan).
func isDelayRevealPlanType(t model.PlanType) bool {
	h, ok := GetHandler(t)
	if !ok {
		return false
	}
	_, delayed := h.(DelayRevealPlan)
	return delayed
}

// openDelayRevealPlan returns the first plan whose landing row is still
// being decided by an open simultaneous reveal (Make War or Clandestinely
// Liaise), if any. Both kinds block the row identically — every player
// watches the participants submit, and play resumes once the reveal
// completes and the plan's row_number is set.
func openDelayRevealPlan(plans []dbgen.Plan) *dbgen.Plan {
	for i := range plans {
		p := &plans[i]
		if !isDelayRevealPlanType(p.PlanType) {
			continue
		}
		if !hasOpenDelayReveal(p) {
			continue
		}
		return p
	}
	return nil
}

// openDelayRevealPlanFor is openDelayRevealPlan narrowed to one preparer: the
// plan whose landing row this player is still waiting on. Used by PassFocus,
// which must refuse while the caller's own declaration is unsettled.
func openDelayRevealPlanFor(plans []dbgen.Plan, preparerID int64) *dbgen.Plan {
	for i := range plans {
		p := &plans[i]
		if p.PreparerID != preparerID {
			continue
		}
		if !isDelayRevealPlanType(p.PlanType) || !hasOpenDelayReveal(p) {
			continue
		}
		return p
	}
	return nil
}

// planResolvingWaitees asks the resolving plan's handler whether it wants to
// override the generic preparer case with a narrower RowState (table blocked on
// a player other than the focus player, or a wait the WaitingOnBar would
// otherwise mis-attribute). Returns the narrower RowState with Kind and
// ActingPlayerIDs set; the caller fills in PlanID.
//
// Each plan owns this logic via the optional ResolvingWaitees capability
// (defined next to its OnResolve / CanComplete). Plans without the capability
// (the linear single-step plans) ride the generic preparer case. There is no
// central per-type switch any more — adding a plan's waiting-on no longer means
// editing this file; this is just the type-assertion seam.
func planResolvingWaitees(ctx context.Context, q *dbgen.Queries, plan *dbgen.Plan) (model.RowState, bool) {
	h, ok := GetHandler(plan.PlanType)
	if !ok {
		return model.RowState{}, false
	}
	// A plan paused for a re-aim waits on its preparer and nobody else — see
	// reaimWaitees for why the plan's own answer is not consulted.
	if rs, owed := reaimWaitees(plan); owed {
		return rs, true
	}
	if rw, isRW := h.(ResolvingWaitees); isRW {
		return rw.ResolvingWaitees(ctx, q, plan)
	}
	return model.RowState{}, false
}

// oldestWarID returns the lowest war id in m: the older war, whose cost of
// battle is paid first (RULINGS, Make War). A war row is created when its war
// starts, so ids rise with age, and two wars begun on the same row get ids in the
// order they resolved. The game waits on one war at a time, so
// the row state names it, not whichever the map happens to yield first.
func oldestWarID[V any](m map[int64]V) (int64, bool) {
	if len(m) == 0 {
		return 0, false
	}
	return slices.Min(slices.Collect(maps.Keys(m))), true
}

// isNoRows reports whether err is pgx's "no such row". Matched by identity, not
// by the words in its text, so a wrapped one still matches and an error that
// merely mentions "no rows" does not. Anything else, nil included, is not "no
// such row": a failed read must not be read as an empty one (read_failed.go).
func isNoRows(err error) bool {
	return errors.Is(err, pgx.ErrNoRows)
}

// broadcastRowState recomputes the RowState for a game and sends a
// row_state.changed event. Called by every handler whose action could
// change the result of ComputeRowState.
//
// Auto-kickoff: if the computed state is kind=plan_pending, the helper
// immediately calls kickoffPlanResolution and recomputes. In normal play,
// plan_pending is a transient state the table never lingers in — there is
// no decision to make at step 2 of the row sequence (the rulebook mandates
// the plan must resolve before the scene), so the manual "Begin resolution"
// click was just gating a foregone conclusion. The plan is now driven
// straight from pending → resolving without operator action.
//
// If the kickoff fails before it marks the plan resolving, the plan stays
// pending, and the next row-state broadcast or a call to /resolve kicks it off
// again. If OnResolve fails after that, the plan is already resolving and
// nothing retries it: /resolve only starts a pending plan (see ResolvePlan).
// Either way the error is logged but not returned — broadcast helpers must not
// interrupt the mutation that triggered them.
//
// Errors from ComputeRowState or the broadcast are swallowed silently — a
// missed broadcast self-heals on the next legitimate transition or on the
// next snapshot fetch (loadGameState includes row_state).
// warConflictGate reports the two war-conflict gates that preempt plan
// resolution: an open surrender claim (rulebook step 1), then any outstanding
// battle cost on the current row. ok is false when neither applies. Split out of
// ComputeRowState to keep it short.
//
// For a battle cost, ActingPlayerIDs is the older war's next payer alone: payment
// is strictly ordered, and with two wars owing the older one goes first
// (battleCostWaitees) — except that a war with an open peace offer
// contributes who its talks wait on instead (game.PeaceAwaited), because that war is
// waiting on them, not on a payment.
func warConflictGate(
	ctx context.Context,
	q warReader,
	gameID int64,
	currentRow int16,
	claims []dbgen.WarSurrenderClaim,
	wars []dbgen.War,
) (model.RowState, bool, error) {
	// Every open claim has something to take, so none is filtered here: none is
	// opened on a player with nothing, and a war move that leaves them with nothing
	// closes the rest (mwWithdrawEmptied). No other game move can take an asset while a
	// claim is open, because the claim holds every plan. A move added later that can
	// must close that player's claims too.
	if len(claims) > 0 {
		id := claims[0].ID
		return model.RowState{
			Kind:            model.RowStateAwaitSurrenderClaim,
			ClaimID:         &id,
			ActingPlayerIDs: uniqueClaimantIDs(claims),
		}, true, nil
	}

	outstanding, err := outstandingCostsForWars(ctx, q, gameID, wars, currentRow)
	if err != nil {
		return model.RowState{}, false, err
	}
	if warID, ok := oldestWarID(outstanding); ok {
		// Who is owed depends on the war, not just the ledger: a war under an
		// open peace offer waits on its talks, not its payers.
		waitees, wErr := battleCostWaitees(ctx, q, outstanding)
		if wErr != nil {
			return model.RowState{}, false, wErr
		}
		return model.RowState{
			Kind:            model.RowStateAwaitBattleCost,
			WarID:           &warID,
			ActingPlayerIDs: waitees,
		}, true, nil
	}
	return model.RowState{}, false, nil
}

// uniqueClaimantIDs returns the deduped claimant ids across every open
// surrender claim in the game (the query is already game-scoped, so this
// naturally unions across every war with an open claim).
func uniqueClaimantIDs(claims []dbgen.WarSurrenderClaim) []int64 {
	seen := make(map[int64]bool, len(claims))
	var ids []int64
	for _, c := range claims {
		if !seen[c.ClaimantID] {
			seen[c.ClaimantID] = true
			ids = append(ids, c.ClaimantID)
		}
	}
	return ids
}

// planSuspendedByNested reports whether plan is paused for a plan it spawned that is
// itself still resolving (NestedPlanHost). The waiting bar must then name the inner
// plan's actors. Everything that has to pick "the" resolving plan (this, and the play
// area via activeResolvingPlan in the frontend) uses the same rule.
func planSuspendedByNested(plan *dbgen.Plan, plans []dbgen.Plan) bool {
	h, ok := GetHandler(plan.PlanType)
	if !ok {
		return false
	}
	host, hosts := h.(NestedPlanHost)
	return hosts && host.SuspendedByNested(plan, plans)
}

// planResolvingGate reports the row-state for the plan currently in 'resolving'
// status, if any. Some plan types have sub-phases that block on a *different*
// player than the focus player (e.g. Make Demands' counter-demand window blocks
// on the target). When that's the case it returns the narrower kind so the
// WaitingOnBar can name the actual decision-maker. ok is false when no plan is
// resolving. Split out of ComputeRowState to keep it short.
func planResolvingGate(ctx context.Context, q *dbgen.Queries, plans []dbgen.Plan) (model.RowState, bool) {
	for i := range plans {
		if plans[i].Status != model.PlanResolving {
			continue
		}
		plan := &plans[i]
		if planSuspendedByNested(plan, plans) {
			continue // the nested plan is the one the table is playing
		}
		id := plan.ID
		// Pre-roll cross-player gates: a Make Demands keep_or_change_target or
		// control_leverage winner owes a decision on this (target) plan's still-open
		// roll — or, for a keep_or_change_target winner on a Propose Duel or
		// Clandestinely Liaise (no roll of the preparer's), before the plan's first
		// step. Either holds the plan, so name them rather than
		// letting a sub-phase override or the generic preparer case mis-attribute
		// the wait. These are the pre-roll mirror of the post-roll perform_steps
		// handoff handled below.
		//
		// Retarget is checked first: where the plan is aimed is the earlier beat,
		// and it is what the leverage winner sizes their commitment against. When
		// both are outstanding the roll's own AwaitDiceRoll gate (top of the chain)
		// names them both anyway — both are seeded unready on it.
		if chooser := pendingDemandRetargetChooserShown(ctx, q, plan); chooser != 0 {
			return markStandIn(model.RowState{
				Kind:            model.RowStateAwaitDemandRetarget,
				PlanID:          &id,
				ActingPlayerIDs: []int64{chooser},
			}, plan, chooser), true
		}
		if chooser := pendingControlLeverageChooserShown(ctx, q, plan); chooser != 0 {
			return markStandIn(model.RowState{
				Kind:            model.RowStateAwaitDemandLeverage,
				PlanID:          &id,
				ActingPlayerIDs: []int64{chooser},
			}, plan, chooser), true
		}
		if override, ok := planResolvingWaitees(ctx, q, plan); ok {
			override.PlanID = &id
			return override, true
		}
		// Generic resolution: the plan is resolved by its preparer (never the
		// focus player — a delayed plan routinely resolves on a row whose focus
		// is someone else). Name the preparer authoritatively so the client
		// needs no focus/preparer proxy of its own.
		//
		// Exception: a Make Demands "perform_steps" winner drives this (target)
		// plan's post-roll make-choice in the preparer's stead. While that choice
		// is outstanding the bar names the winner, not the preparer. This handoff
		// is cross-plan (the chooser isn't a participant of *this* plan's type) so
		// it can't live in a per-plan ResolvingWaitees; it belongs here.
		actor := plan.PreparerID
		if chooser, ok := pendingPerformStepsChooser(ctx, q, plan); ok {
			actor = chooser
		}
		return markStandIn(model.RowState{
			Kind:            model.RowStatePlanResolving,
			PlanID:          &id,
			ActingPlayerIDs: []int64{actor},
		}, plan, actor), true
	}
	return model.RowState{}, false
}

// endgameVoteGate reports the endgame-vote gate (RowStateAwaitEndgameVote) while
// games.ending_vote_open is set: the row 7 → 8 advance is paused and the table is
// deciding how the game ends. ok is false at every other moment in the game.
//
// The flag — not game.CurrentRow — is the discriminator, because current_row
// stays at endgameVoteRow for the vote's whole duration (the advance is what's
// paused). ActingPlayerIDs names every seated player who still owes a vote;
// there is no way past this gate but for all of them to vote. Split out of
// ComputeRowState to keep it short, like the gates below.
func endgameVoteGate(ctx context.Context, q *dbgen.Queries, game *dbgen.Game) (model.RowState, bool, error) {
	if !game.EndingVoteOpen {
		return model.RowState{}, false, nil
	}
	ids, err := endingVotePendingVoters(ctx, q, game.ID)
	if err != nil {
		return model.RowState{}, false, err
	}
	return model.RowState{Kind: model.RowStateAwaitEndgameVote, ActingPlayerIDs: ids}, true, nil
}

// mainCharacterChoiceGate reports the replacement-main-character gate
// (RowStateAwaitMainCharacterChoice) when any player has lost their main
// character — taken, traded, or destroyed — and has none. ok is false when
// every player still has one. Split out of ComputeRowState to keep it short.
func mainCharacterChoiceGate(missing []int64) (model.RowState, bool) {
	if len(missing) == 0 {
		return model.RowState{}, false
	}
	return model.RowState{
		Kind:            model.RowStateAwaitMainCharacterChoice,
		ActingPlayerIDs: missing,
	}, true
}

func broadcastRowState(ctx context.Context, q *dbgen.Queries, manager *hub.Manager, gameID int64) {
	if manager == nil {
		return
	}
	// Each computation takes a ticket before it reads, so that an older answer is
	// never sent after a newer one (hub/row_order.go). Nothing is locked across
	// this function: it starts plans and ends the finale row, and may re-enter.
	ticket := manager.RowStateTicket(gameID)
	game, state, err := gameAndRowState(ctx, q, gameID)
	if err != nil {
		return
	}
	recompute := func() {
		next := manager.RowStateTicket(gameID)
		if g, recomputed, rerr := gameAndRowState(ctx, q, gameID); rerr == nil {
			game, state, ticket = g, recomputed, next
		}
	}
	// If the row has reached a pending plan, auto-kick off resolution and
	// recompute — regardless of whether a hub exists for this game yet. The
	// state transition (pending -> resolving) must happen even if nobody is
	// currently connected (async play-by-post), not only when there happens
	// to be a live broadcast to piggyback on; otherwise the plan is stuck
	// pending until some other action incidentally re-triggers this function
	// while a client is online. The kickoff itself broadcasts plan.resolving
	// (a no-op if no hub exists); we'll then broadcast the recomputed
	// row_state below (kind=plan_resolving, or later if OnResolve fully
	// resolved the plan synchronously, e.g. Make War) — but only if there's
	// actually a hub to broadcast to.
	if state.Kind == model.RowStatePlanPending && state.PlanID != nil {
		plan, perr := q.GetPlanByID(ctx, *state.PlanID)
		if perr == nil {
			if _, kerr := kickoffPlanResolution(ctx, q, manager, &plan); kerr != nil {
				loggerFromContext(ctx).ErrorContext(ctx, "auto-kickoff failed",
					"plan_id", plan.ID, "game_id", gameID, "err", kerr)
			} else {
				recompute()
			}
		}
	}

	// Terminal advance, the Explosive Finale's counterpart to the kickoff above:
	// row 13 under that mode has no turns, so no PassFocus will ever fire and
	// nothing else would move the game on once its last plan resolved. The row
	// ends itself, which lands in the Shake-Up. Like the kickoff, this must run
	// whether or not anyone is connected — an async table cannot be left sitting
	// on a finished row until somebody happens to open a tab.
	if state.Kind == model.RowStateFinaleRowComplete && finaleTerminalAdvance(ctx, q, manager, gameID) {
		recompute()
	}

	fillPlanEligibility(ctx, q, &state, &game)
	noteRowStateBroadcast(ctx, gameID)
	appMiddleware.MarkRowState(ctx)
	manager.SendRowState(ctx, gameID, ticket,
		model.EventRowStateChanged, model.RowStateChangedPayload{RowState: state})
}

// diceRollGate reports the open-interactive-roll gate (RowStateAwaitDiceRoll):
// an open roll blocks everything else in the row until it resolves. ok is
// false when no interactive roll is open (GetOpenRollByGame already excludes
// Shake-Up rolls, a separate mechanic).
func diceRollGate(ctx context.Context, q *dbgen.Queries, roll *dbgen.DiceRoll) (model.RowState, bool, error) {
	if roll == nil {
		return model.RowState{}, false, nil
	}
	ids, err := diceRollActingPlayerIDs(ctx, q, roll)
	if err != nil {
		return model.RowState{}, false, err
	}
	id := roll.ID
	rs := model.RowState{
		Kind:            model.RowStateAwaitDiceRoll,
		RollID:          &id,
		ActingPlayerIDs: ids,
	}
	return demandChoosersFirst(ctx, q, roll, rs), true, nil
}

// demandChoosersFirst puts the players who still owe a Make Demands choice on the open roll's
// plan (where the plan is aimed, then the leverage) at the front of the roll's acting set, and
// marks them as acting under the demand. Without it the roll lists everyone not ready in the
// roll's own order, so the Make Demands winner could sit under "and others" while the roll waits
// on their choice. Only while the choice is owed: once made the winner is an ordinary
// participant and takes the roll's order again. The order is decided here and nowhere else;
// the client takes the acting set as given.
func demandChoosersFirst(
	ctx context.Context,
	q *dbgen.Queries,
	roll *dbgen.DiceRoll,
	rs model.RowState,
) model.RowState {
	// Only at the leverage stage: that is where the roll waits on the choice. While players vote
	// on the difficulty the acting set is everyone who hasn't voted, and what an unvoted chooser
	// owes then is a vote, not the demand's choice.
	if roll.Stage != stageLeverage || roll.PlanID == nil || len(rs.ActingPlayerIDs) < 1 {
		return rs
	}
	plan, err := q.GetPlanByID(ctx, *roll.PlanID)
	if err != nil {
		logFailure(ctx, "read failed", err, "otherwise", "no demand choice named")
		return rs
	}
	var choosers []int64
	for _, c := range []int64{
		pendingDemandRetargetChooserShown(ctx, q, &plan),
		pendingControlLeverageChooserShown(ctx, q, &plan),
	} {
		if c != 0 && slices.Contains(rs.ActingPlayerIDs, c) && !slices.Contains(choosers, c) {
			choosers = append(choosers, c)
		}
	}
	if len(choosers) == 0 {
		return rs
	}
	ordered := slices.Clone(choosers)
	for _, id := range rs.ActingPlayerIDs {
		if !slices.Contains(ordered, id) {
			ordered = append(ordered, id)
		}
	}
	rs.ActingPlayerIDs = ordered
	return markStandIn(rs, &plan, choosers...)
}

// diceRollActingPlayerIDs names whoever the roll's current stage blocks on,
// mirroring rollWaitingOn in waitingOn.ts: decide_vote → the actor; voting →
// players who haven't yet cast a difficulty vote; leverage → participants
// who aren't ready.
func diceRollActingPlayerIDs(ctx context.Context, q *dbgen.Queries, roll *dbgen.DiceRoll) ([]int64, error) {
	switch roll.Stage {
	case stageDecideVote:
		return []int64{roll.ActorID}, nil
	case stageVoting:
		players, err := q.GetPlayersByGame(ctx, roll.GameID)
		if err != nil {
			return nil, err
		}
		votes, err := q.ListVotesByRoll(ctx, roll.ID)
		if err != nil {
			return nil, err
		}
		voted := make(map[int64]bool, len(votes))
		for _, v := range votes {
			voted[v.PlayerID] = true
		}
		var ids []int64
		for _, p := range players {
			if !voted[p.ID] {
				ids = append(ids, p.ID)
			}
		}
		return ids, nil
	case stageLeverage:
		parts, err := q.ListParticipantsByRoll(ctx, roll.ID)
		if err != nil {
			return nil, err
		}
		var ids []int64
		for _, p := range parts {
			if !p.IsReady {
				ids = append(ids, p.PlayerID)
			}
		}
		return ids, nil
	default:
		return nil, nil
	}
}

// delayRevealPendingSubmitters names the participants who still owe a hidden
// die in plan's open delay reveal (Make War or Clandestinely Liaise),
// mirroring the client's delayRevealPendingSubmitterIDs derivation. Returns
// nil when the plan has no delay-reveal id yet — a transient beat between
// plan preparation and the reveal's creation.
func delayRevealPendingSubmitters(ctx context.Context, q *dbgen.Queries, plan *dbgen.Plan) ([]int64, error) {
	var revealID *int64
	//nolint:exhaustive // openDelayRevealPlan only calls this for the two delay-reveal plan types below
	switch plan.PlanType {
	case model.PlanMakeWar:
		revealID = gamepkg.LoadMakeWarData(plan.ResolutionData).DelayRevealID
	case model.PlanClandestinelyLiaise:
		revealID = gamepkg.LoadLiaiseData(plan.ResolutionData).DelayRevealID
	}
	if revealID == nil {
		return nil, nil
	}
	entries, err := q.ListRevealEntries(ctx, *revealID)
	if err != nil {
		return nil, err
	}
	var ids []int64
	for _, e := range entries {
		if !e.RevealedAt.Valid {
			ids = append(ids, e.PlayerID)
		}
	}
	return ids, nil
}
