package handler

// handler/plan_make_war.go — Make War plan handler (Phase 3d).
//
// Make War (power, delay: variable) declares war against one or more other
// players. All war participants simultaneously reveal a die; the plan's
// delay equals ceil(average) of the revealed faces.
//
// The plan's resolution is purely narrative (no dice roll, no make/mar)
// and auto-completes when the focus player clicks "Begin resolution" on
// the war-start row — the "Make War succeeded." chat log then signals the
// war's start and play moves straight to the follow scene. The war itself
// persists across rows in the `wars` table until peace is agreed or one
// side fully surrenders.
//
// Cost of battle — the recurring mechanic — is implemented in two places:
//   - turn.go's advanceRowInner gates row advance on unpaid costs.
//   - /pay-battle-cost and the peace routes are the endpoints players use to
//     resolve those costs and negotiate an ending.
//
// Extra routes:
//
//	POST /api/plans/:planId/join-war           — non-preparer joins a side (and,
//	                                              once war is under way, pays that
//	                                              row's cost in the same request).
//	POST /api/plans/:planId/pay-battle-cost    — pay one opponent's cost
//	                                              (optional surrender modifier).
//	POST /api/plans/:planId/take-surrender-asset — claim one asset from a
//	                                              surrendered opposing player.
//	POST /api/plans/:planId/propose-peace      — make the first peace offer.
//	POST /api/plans/:planId/answer-peace       — accept, accept with changes or
//	                                              refuse the offer that stands.
//	POST /api/plans/:planId/vote-peace         — accept or refuse it, from a
//	                                              screen that doesn't show prices.
//	POST /api/plans/:planId/final-peace        — the proposer's one final offer.
//	POST /api/plans/:planId/withdraw-peace     — the proposer takes it back.

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"strings"

	"github.com/jackc/pgx/v5"

	dbgen "uneasy/db/gen"
	gamepkg "uneasy/game"
	"uneasy/hub"
	"uneasy/model"
)

func init() {
	RegisterPlan(model.PlanMakeWar, mwHandler{})
}

type mwHandler struct{}

func (mwHandler) Metadata() PlanMetadata {
	return PlanMetadata{Category: model.CategoryPower, Delay: -1, MinDelay: 1}
}

// PreparedDescriptor names the declared enemies in the plan.prepared log — the
// generic "<Label>: <notes>" line drops who war was declared on.
func (mwHandler) PreparedDescriptor(
	ctx context.Context,
	q *dbgen.Queries,
	plan dbgen.Plan,
	resData *ResolutionData,
) (string, bool) {
	mw := resData.MakeWar
	if mw == nil || len(mw.EnemyPlayerIDs) == 0 {
		return "", false
	}
	names, err := playerMarks(ctx, q, plan.GameID, mw.EnemyPlayerIDs)
	if err != nil {
		return "", false
	}
	return fmt.Sprintf("prepared Make War, declaring war on %s%s",
		strings.Join(names, ", "), notesSuffix(plan)), true
}

func (mwHandler) ValidatePreparation(ctx context.Context, v *ValidationContext) (*int16, string) {
	if len(v.EnemyPlayerIDs) == 0 {
		return nil, "make_war requires at least one entry in enemy_player_ids"
	}
	// The roster resolves every declared enemy at once. The old loop asked
	// GetPlayerByID per id purely to compare GameID, which is exactly what
	// membership in this list means.
	roster, err := v.Q.GetPlayersByGame(ctx, v.Game.ID)
	if err != nil {
		return nil, "could not load the players in this game"
	}
	inGame := make(map[int64]bool, len(roster))
	for _, p := range roster {
		inGame[p.ID] = true
	}

	seen := map[int64]bool{v.Player.ID: true}
	for _, id := range v.EnemyPlayerIDs {
		if id == v.Player.ID {
			return nil, "cannot declare war on yourself"
		}
		if seen[id] {
			return nil, "enemy_player_ids contains duplicates"
		}
		seen[id] = true
		if !inGame[id] {
			return nil, fmt.Sprintf("enemy player %d is not in this game", id)
		}
	}
	// Row placeholder; the actual row_number is set after the delay reveal.
	return nil, ""
}

// OnPrepare creates the war row, enrols every participant on the correct
// side, and opens a simultaneous reveal for the delay. Enemy list is read
// from resolution_data (persisted by PreparePlan before this hook fires).
//
// The RowNumber guard is defensive. A war declaration is never given a row at
// preparation any more, including under Explosive Finale: whether it overflows
// is decided by the delay reveal, so it cannot be marked a bonus plan up front
// (adr/ENDGAME_VOTE_AND_FINALE_PLAN.md §4). An overflowing reveal collapses onto
// row 13 and spends the slot in applyMakeWarDelayResult instead. Skipping the
// reveal for a plan that somehow arrives with a row stays correct either way.
func (mwHandler) OnPrepare(ctx context.Context, deps *PlanDeps, plan *dbgen.Plan) error {
	resData := loadResolutionData(plan.ResolutionData)
	mw := resData.EnsureMakeWar()
	if len(mw.EnemyPlayerIDs) == 0 {
		return errors.New("make_war: missing enemy list in resolution_data")
	}

	war, err := deps.Q.CreateWar(ctx, dbgen.CreateWarParams{
		GameID:       plan.GameID,
		OriginPlanID: plan.ID,
		StartedAtRow: plan.PreparedAtRow,
	})
	if err != nil {
		return fmt.Errorf("create war: %w", err)
	}

	// Side 1: preparer.
	err = deps.Q.AddWarParticipant(ctx, dbgen.AddWarParticipantParams{
		WarID:       war.ID,
		PlayerID:    plan.PreparerID,
		Side:        gamepkg.WarSideDeclarer,
		JoinedAtRow: plan.PreparedAtRow,
	})
	if err != nil {
		return fmt.Errorf("enrol preparer: %w", err)
	}
	// Side 2: declared enemies.
	for _, enemyID := range mw.EnemyPlayerIDs {
		if err := deps.Q.AddWarParticipant(ctx, dbgen.AddWarParticipantParams{
			WarID:       war.ID,
			PlayerID:    enemyID,
			Side:        gamepkg.WarSideEnemy,
			JoinedAtRow: plan.PreparedAtRow,
		}); err != nil {
			return fmt.Errorf("enrol enemy %d: %w", enemyID, err)
		}
	}

	mw.WarID = &war.ID

	if plan.RowNumber == nil {
		// Open the simultaneous reveal (all participants submit a die face).
		reveal, errReveal := deps.Q.CreateSimultaneousReveal(ctx, dbgen.CreateSimultaneousRevealParams{
			GameID:     plan.GameID,
			PlanID:     &plan.ID,
			RevealType: revealTypeMakeWarDelay,
		})
		if errReveal != nil {
			return fmt.Errorf("create delay reveal: %w", errReveal)
		}
		all := append([]int64{plan.PreparerID}, mw.EnemyPlayerIDs...)
		for _, pid := range all {
			if err := deps.Q.CreateRevealEntry(ctx, dbgen.CreateRevealEntryParams{
				RevealID: reveal.ID,
				PlayerID: pid,
			}); err != nil {
				return fmt.Errorf("add reveal entry for %d: %w", pid, err)
			}
		}
		mw.DelayRevealID = &reveal.ID
	}

	if err := saveResolutionData(ctx, deps.Q, plan.ID, resData); err != nil {
		return fmt.Errorf("save war resolution data: %w", err)
	}
	return nil
}

func (mwHandler) ComputeDifficulty(
	_ context.Context,
	_ *dbgen.Queries,
	_ *dbgen.Plan,
	_ *ResolutionData,
) (int16, error) {
	// Make War has no dice roll; difficulty is N/A.
	return 0, nil
}

// OnResolve fully resolves the plan in one step. Make War has no dice roll
// and no make/mar decision — the only thing the "Begin resolution" click
// signifies is the in-fiction moment the war breaks open. So we mark the
// plan resolved with result="make", emit plan.resolved (which produces the
// "Make War succeeded." chat log), and let the regular follow-scene flow
// take over. The war itself persists in the wars table and is unaffected.
func (mwHandler) OnResolve(ctx context.Context, deps *PlanDeps, plan *dbgen.Plan) (*dbgen.DiceRoll, error) {
	if err := resolvePlan(ctx, deps.Q, deps.Manager, plan, makeOutcome); err != nil {
		return nil, fmt.Errorf("resolve war plan: %w", err)
	}
	return nil, nil
}

// ApplyChoice is unused — Make War has no make/mar options.
func (mwHandler) ApplyChoice(
	_ context.Context,
	_ *PlanDeps,
	_ *dbgen.Plan,
	_ *ResolutionData,
	_ []string,
	_ string,
) error {
	return nil
}

// CanComplete is a no-op: OnResolve already finalised the plan, so /complete
// should never be reached. Kept to satisfy the handler interface.
func (mwHandler) CanComplete(_ *dbgen.Plan, _ *ResolutionData) error {
	return nil
}

func (mwHandler) ExtraRoutes(deps *PlanDeps) map[string]http.HandlerFunc {
	return map[string]http.HandlerFunc{
		"join-war":             mwJoinHandler(deps),
		"pay-battle-cost":      mwPayBattleCostHandler(deps),
		"take-surrender-asset": mwTakeSurrenderAssetHandler(deps),
		"propose-peace":        mwProposePeaceHandler(deps),
		"answer-peace":         mwAnswerPeaceHandler(deps),
		"final-peace":          mwFinalPeaceHandler(deps),
		"vote-peace":           mwVotePeaceHandler(deps),
		"withdraw-peace":       mwWithdrawPeaceHandler(deps),
	}
}

// errWarsClosedShakeUp is what a war move is refused with in the Shake-Up.
var errWarsClosedShakeUp = httpErr(http.StatusConflict,
	"The Shake-Up has begun, so nothing more can be done in this war.")

// warMovesClosed closes the moves in a war under way (paying the cost of battle, every move
// in the peace talks, taking a surrendered asset) once the Main Event is
// over (RULINGS, Make War). Nothing ends a war when the Main Event does, so the war rows
// stay active and only the phase can refuse the move. Each takes it first in its
// transaction, ahead of the wars' and the assets' locks (holdGameOpen). /join-war needs
// none: both of its windows are the Main Event's (mwJoinWindowOpen, and an open delay vote,
// which holds the row).
//
//nolint:exhaustive // a phase left out is one the move is open in
var warMovesClosed = closedPhases{
	model.PhaseShakeUp: errWarsClosedShakeUp,
	model.PhaseEnded:   errGameEnded,
}

// ── helpers ──────────────────────────────────────────────────────────────────

// mwLog writes a plan.make_war action-log post, anchored to the row being
// PLAYED (`game`), not to the war's own row.
//
// Make War is the one plan whose log outlives its row: the cost of battle
// falls every row until peace, and surrenders, seizures and peace terms follow
// it. Anchoring those to plan.RowNumber filed every later beat under the row
// war broke out on, so the Public Record's row-jump landed on the declaration
// however many rows ago it was. logRow also keeps a post off a row that cannot
// hold one — the prologue (0) and the Shake-Up (14), where an anchored post is
// silently dropped by the FK (see logRow). An unanchored post
// still reaches the feed; it just isn't a jump target, which is right when no
// row exists.
func mwLog(ctx context.Context, deps *PlanDeps, plan *dbgen.Plan, game dbgen.Game, severity int32, body string) {
	planID := plan.ID
	EmitSystemPost(ctx, deps.Q, deps.Manager, plan.GameID, "plan.make_war",
		severity, body, logRow(game), &planID, nil,
		map[string]any{"plan_id": plan.ID})
}

// mwSideLabel renders a war side for log bodies.
func mwSideLabel(side int16) string {
	if side == gamepkg.WarSideDeclarer {
		return "the declarers"
	}
	return "the enemies"
}

// mwCostVerb renders a battle-cost choice as a past-tense clause for logs.
func mwCostVerb(choice string) string {
	if choice == gamepkg.WarCostLeverageTwo {
		return "leveraged two assets"
	}
	return "broke an asset"
}

// mwLoadWar resolves the war for a Make War plan. Returns 404 if no war row
// exists for this plan (the plan was cancelled before the delay resolved, or
// called on a malformed plan), 500 on any other DB error.
func mwLoadWar(
	ctx context.Context,
	w http.ResponseWriter,
	q *dbgen.Queries,
	plan *dbgen.Plan,
) (dbgen.War, bool) {
	war, err := q.GetWarByOriginPlan(ctx, plan.ID)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			respondErr(w, http.StatusNotFound, "no war exists for this plan")
		} else {
			respondErr(w, failedStatus(ctx, "could not load war", err), "could not load war")
		}
		return dbgen.War{}, false
	}
	return war, true
}

// ── applyMakeWarDelayResult ──────────────────────────────────────────────────

// mwAnnounceDelayReveal logs the simultaneous reveal that fixes when the war
// breaks out: every participant's face, how they average, and the row that
// lands on. The faces were hidden until the last one went in, so by the time
// this fires they are public — the table has watched a vote it could not see
// the answer to, and was never told what came of it. Before this the only trace
// was the later "War breaks out" post, which says neither what was revealed nor
// why the war lands where it does.
//
// Posted against the row being played (the reveal happens now), not against the
// war's future row. A war that overflows row 13 is still announced here: the
// collapse / fall-through posts that follow explain the consequence.
func mwAnnounceDelayReveal(
	ctx context.Context,
	q *dbgen.Queries,
	manager *hub.Manager,
	plan dbgen.Plan,
	game dbgen.Game,
	mw *MakeWarResolutionData,
	resultDelay, targetRow int16,
) {
	if mw.DelayRevealID == nil {
		return
	}
	entries, err := q.ListRevealEntries(ctx, *mw.DelayRevealID)
	if err != nil || len(entries) == 0 {
		return
	}
	faces := make([]string, 0, len(entries))
	for _, e := range entries {
		if e.Face == nil {
			continue
		}
		faces = append(faces, fmt.Sprintf("%s showed %d",
			playerDisplayName(ctx, q, e.PlayerID), *e.Face))
	}
	if len(faces) == 0 {
		return
	}

	landing := fmt.Sprintf("so the war lands on row %d", targetRow)
	if targetRow > publicRecordRowCount {
		landing = fmt.Sprintf("which reaches for row %d, past the end of the record", targetRow)
	}
	planID := plan.ID
	EmitSystemPost(ctx, q, manager, plan.GameID, "plan.make_war",
		model.SeverityDefault,
		fmt.Sprintf("The delay is revealed: %s. Averaged and rounded up, that is a delay of %d, %s.",
			strings.Join(faces, ", "), resultDelay, landing),
		logRow(game), &planID, nil,
		map[string]any{"plan_id": plan.ID, "result_delay": resultDelay})
}

// applyMakeWarDelayResult is invoked by submitDelayFace when the make_war_delay
// simultaneous reveal completes. It sets the plan's row_number to
// current_row + resultDelay. If the target exceeds row 13, an Explosive Finale
// with the declarer's bonus slot still free collapses it onto row 13 (spending
// that slot); otherwise the plan falls through — status 'cancelled', which means
// the declaration never came together, not that anyone cancelled it — and the
// nascent war ends with it. Broadcasts war.declared either way.
//
// Like applyLiaiseDelayResult it runs inside the transaction that closed the reveal,
// on its tx, and returns its errors so a failed placement rolls the last face back.
func applyMakeWarDelayResult(
	ctx context.Context,
	tx *PlanDeps,
	planID int64,
	resultDelay int16,
) error {
	q, manager := tx.Q, tx.Manager
	plan, err := q.GetPlanByID(ctx, planID)
	if err != nil {
		return fmt.Errorf("load plan: %w", err)
	}
	game, err := q.GetGameByID(ctx, plan.GameID)
	if err != nil {
		return fmt.Errorf("load game: %w", err)
	}

	targetRow := game.CurrentRow + resultDelay

	resData := loadResolutionData(plan.ResolutionData)
	mw := resData.EnsureMakeWar()

	// Say what was revealed before anything acts on it, so the collapse /
	// fall-through posts below read as consequences rather than non sequiturs.
	mwAnnounceDelayReveal(ctx, q, manager, plan, game, mw, resultDelay, targetRow)

	if targetRow > publicRecordRowCount {
		collapses, oErr := delayRevealOverflow(ctx, q, manager, &game, &plan)
		if oErr != nil {
			return oErr
		}
		if !collapses {
			// The war never breaks out: no row exists for the declaration to
			// land on, so the plan and the nascent war end together.
			if mw.WarID != nil {
				if err = q.EndWar(ctx, dbgen.EndWarParams{
					ID:         *mw.WarID,
					EndReason:  new(gamepkg.WarEndPeace),
					EndedAtRow: &game.CurrentRow,
				}); err != nil {
					return fmt.Errorf("end the nascent war: %w", err)
				}
			}
			return planFellThrough(ctx, q, manager, plan)
		}
		targetRow = publicRecordRowCount
	}

	// The war's own post below is anchored on the row the plan landed on.
	if plan, err = placePlanOnRow(ctx, tx, plan, targetRow); err != nil {
		return err
	}

	if mw.WarID == nil {
		return nil
	}

	parts, err := q.ListWarParticipants(ctx, *mw.WarID)
	if err != nil {
		return fmt.Errorf("list war participants: %w", err)
	}
	infos := make([]model.WarParticipantInfo, 0, len(parts))
	var declarers, enemies []string
	for _, p := range parts {
		infos = append(infos, model.WarParticipantInfo{PlayerID: p.PlayerID, Side: p.Side})
		name := playerDisplayName(ctx, q, p.PlayerID)
		if p.Side == gamepkg.WarSideDeclarer {
			declarers = append(declarers, name)
		} else {
			enemies = append(enemies, name)
		}
	}
	broadcastEvent(ctx, manager, plan.GameID, model.EventWarDeclared, model.WarDeclaredPayload{
		PlanID:       planID,
		WarID:        *mw.WarID,
		Participants: infos,
		TargetRow:    targetRow,
	})
	mwPlanID := planID
	EmitSystemPost(ctx, q, manager, plan.GameID, "plan.make_war",
		model.SeverityImportant,
		fmt.Sprintf("War breaks out: %s vs %s. The cost of battle falls each row until peace.",
			strings.Join(declarers, " & "), strings.Join(enemies, " & ")),
		plan.RowNumber, &mwPlanID, nil,
		map[string]any{"plan_id": planID, "war_id": *mw.WarID})
	return nil
}

// DelayRevealType implements DelayRevealPlan.
func (mwHandler) DelayRevealType() string { return revealTypeMakeWarDelay }

// ApplyDelayResult implements DelayRevealPlan.
func (mwHandler) ApplyDelayResult(ctx context.Context, tx *PlanDeps, planID int64, resultDelay int16) error {
	return applyMakeWarDelayResult(ctx, tx, planID, resultDelay)
}

// SavePrepData implements PrepDataSaver: the declared enemies.
func (mwHandler) SavePrepData(
	ctx context.Context, q *dbgen.Queries, plan *dbgen.Plan, body *PreparePlanRequest,
) (*dbgen.Asset, error) {
	resData := loadResolutionData(plan.ResolutionData)
	resData.EnsureMakeWar().EnemyPlayerIDs = body.EnemyPlayerIDs
	if err := saveResolutionData(ctx, q, plan.ID, resData); err != nil {
		return nil, failedErr(ctx, "could not save war enemies", err)
	}
	return nil, reloadPlan(ctx, q, plan)
}
