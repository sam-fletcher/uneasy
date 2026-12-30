package handler

// handler/plans.go — Plan creation: listing, eligibility, and preparing a
// plan (list, eligibility, prepare-plan). See plan_resolution.go for the
// resolve/make-choice/complete lifecycle once a plan is underway.
//
// Phase 3a plans:
//
//	Exchange Courtiers  (power,     delay 5) — plan_exchange_courtiers.go
//	Make Introductions  (knowledge, delay 3) — plan_make_introductions.go
//	Spread Propaganda   (esteem,    delay 3) — plan_spread_propaganda.go
//
// Phase 3b plans:
//
//	Seek Answers        (knowledge, delay 4) — plan_seek_answers.go
//	Spread Rumors       (esteem,    delay 4) — plan_spread_rumors.go
//	Chronicle Histories (knowledge, delay 5) — plan_chronicle_histories.go
//
// Resolution lifecycle:
//
//  1. Focus player calls prepare-plan → plan created at current_row + delay.
//  2. When current_row reaches the plan's row_number, the focus player calls
//     resolve → plan enters 'resolving'. h.OnResolve() is called; for most
//     plans a dice roll is created; for EC nil is returned (fair trade first).
//  3. Dice roll plays out via the existing roll endpoints, plus any plan-
//     specific extra routes registered by h.ExtraRoutes().
//  4. After the roll resolves, focus player calls make-choice; h.ApplyChoice()
//     applies server-side mechanical effects.
//  5. Focus player calls complete; h.CanComplete() guards any pending steps.

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"slices"

	"uneasy/db"
	dbgen "uneasy/db/gen"
	"uneasy/hub"
	"uneasy/model"
)

// The plan orchestration contract (PlanHandler, OnPreparer, PlanDeps,
// ValidationContext, the registry, saveResolutionData) lives in
// plan_contract.go; pure domain data types live in the game package and are
// re-exported via plan_registry.go.

// The DB-backed eligibility/ranking helpers (playerRankInCategory,
// playerHasPeers, checkPlanEligible, hasEsteemLockout) live in
// handler/eligibility.go — they query Postgres, so they belong in the shell.

// ── createPlanRoll ────────────────────────────────────────────────────────────

func createPlanRoll(
	ctx context.Context,
	q *dbgen.Queries,
	manager *hub.Manager,
	game *dbgen.Game,
	plan *dbgen.Plan,
	difficulty int16,
	actorID int64,
) (*dbgen.DiceRoll, error) {
	// Every read first (rollParticipantSeeds): a roll made and then left without its
	// participants is never resolved, and a retry would be told the dice are cast.
	seeds, err := rollParticipantSeeds(ctx, q, game.ID, actorID, new(plan.ID))
	if err != nil {
		return nil, err
	}
	roll, err := q.CreateDiceRoll(ctx, dbgen.CreateDiceRollParams{
		GameID:     game.ID,
		PlanID:     new(plan.ID),
		RowNumber:  new(game.CurrentRow),
		ActorID:    actorID,
		Difficulty: difficulty,
		Stage:      "decide_vote",
	})
	if err != nil {
		return nil, err
	}
	for range 2 {
		if _, err := q.CreateDiceRollDie(ctx, dbgen.CreateDiceRollDieParams{
			RollID:           roll.ID,
			PlayerID:         actorID,
			IsInterference:   false,
			LeveragedAssetID: nil,
		}); err != nil {
			return nil, err
		}
	}
	if err := insertRollParticipants(ctx, q, roll.ID, seeds); err != nil {
		return nil, err
	}
	announced, err := rollCreatedWhole(ctx, q, roll)
	if err != nil {
		return nil, err
	}
	broadcastEvent(ctx, manager, game.ID, model.EventRollCreated, announced)
	return &roll, nil
}

// rollCreatedWhole is a new roll's announcement with its dice and participants, read as rollAnswer reads
// them. Every cast is inside a transaction (castPlanRoll, or its route's own), so a read that fails here fails
// the whole cast, as the reads before the roll do.
func rollCreatedWhole(ctx context.Context, q *dbgen.Queries, roll dbgen.DiceRoll) (model.RollCreatedPayload, error) {
	dice, err := q.ListDiceByRoll(ctx, roll.ID)
	if err != nil {
		return model.RollCreatedPayload{}, fmt.Errorf("dice of a new roll: %w", err)
	}
	parts, err := q.ListParticipantsByRoll(ctx, roll.ID)
	if err != nil {
		return model.RollCreatedPayload{}, fmt.Errorf("participants of a new roll: %w", err)
	}
	return model.RollCreatedPayload{Roll: roll, Dice: dice, Participants: parts}, nil
}

// ── ListPlans ─────────────────────────────────────────────────────────────────

// ListPlans handles GET /api/tables/:id/plans. Every seated player gets every
// plan row whole, preparation_notes and resolution_data included, so neither
// may hold hidden text: a secret's text goes in a Secret (secrets.go), whose
// queries redact per viewer.
func ListPlans(s *db.Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		gameID, _, ok := parseGamePlayer(w, r, s.Q)
		if !ok {
			return
		}
		plans, err := s.Q.ListPlansByGame(r.Context(), gameID)
		if err != nil {
			respondInternalErr(w, r, "could not load plans", err)
			return
		}
		respond(w, http.StatusOK, map[string]any{"plans": plans})
	}
}

// ListPlanTokens handles GET /api/tables/:id/plan-tokens.
//
// Returns the plan tokens placed in the game — one per (plan_type, player)
// — so every client can render which players currently hold a token on each
// plan's shield. Tokens are placed when a player prepares a plan and cleared
// per-category at ranking updates, so this drives the prep-grid pips for all
// viewers (including read-only ones). Slimmed to the two fields the UI needs.
func ListPlanTokens(s *db.Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		gameID, _, ok := parseGamePlayer(w, r, s.Q)
		if !ok {
			return
		}
		tokens, err := s.Q.ListPlanTokensByGame(r.Context(), gameID)
		if err != nil {
			respondInternalErr(w, r, "could not load who has prepared which plan", err)
			return
		}
		type tokenEntry struct {
			PlanType model.PlanType `json:"plan_type"`
			PlayerID int64          `json:"player_id"`
		}
		out := make([]tokenEntry, len(tokens))
		for i, t := range tokens {
			out[i] = tokenEntry{PlanType: t.PlanType, PlayerID: t.PlayerID}
		}
		respond(w, http.StatusOK, map[string]any{"tokens": out})
	}
}

// ── PlanEligibility ───────────────────────────────────────────────────────────

// planIneligibilityReason runs the eligibility pipeline for one plan type:
// row room, esteem lockout, token/rank (checkPlanEligible), then the
// handler's optional PrepEligibilityChecker hook. Returns an ineligibility
// (code and developer reason) if the plan is ineligible, the zero value if
// not; then the target row to report (-1 for
// variable-delay plans) and whether preparing it would spend the player's
// Explosive Finale slot. This mirrors validatePlanPreparation so the prep
// grid greys out exactly the plans a prepare call would reject — prepare-time
// validation remains authoritative, and the overflow half of the mirror is a
// shared call into planOverflowOutcome rather than a second copy of the rules.
func planIneligibilityReason(
	board *eligibilityBoard,
	game *dbgen.Game,
	playerID int64,
	planType model.PlanType,
	h PlanHandler,
	esteemLocked bool,
) (why ineligibility, targetRow int16, finaleBonus bool) {
	meta := h.Metadata()

	// Row room. Variable-delay plans (Delay == -1) can't know their exact row
	// without player input, but a known MinDelay (Make War, Clandestinely
	// Liaise) still catches the case where even the best-case dice result has
	// no room left.
	deferredRow := meta.Delay == -1
	var overflows bool
	if deferredRow {
		targetRow = -1
		overflows = meta.MinDelay > 0 && game.CurrentRow+meta.MinDelay > publicRecordRowCount
	} else {
		targetRow = game.CurrentRow + meta.Delay
		overflows = targetRow > publicRecordRowCount
	}
	if overflows {
		outcome := planOverflowOutcome(board, game, playerID, deferredRow)
		switch {
		case outcome.ModeUnsettled:
			return ineligibility{ineligibleCantFit, "no room on the public record (would exceed row 13)"}, 0, false
		case outcome.Reason != "":
			return ineligibility{ineligibleCantFit, outcome.Reason}, 0, false
		case outcome.ClampToFinalRow:
			// Explosive Finale: the tile stays live, reports row 13, and is
			// marked so the grid can warn that picking it spends the one slot.
			targetRow = publicRecordRowCount
			finaleBonus = outcome.FinaleBonus
		}
		// Otherwise (a dice-delay plan under Explosive Finale with the slot
		// free) the tile stays live and unmarked at target_row -1: the reveal
		// decides whether it overflows, and the collapse spends the slot there.
	}

	if esteemLocked && meta.Category == model.CategoryEsteem {
		return ineligibility{ineligibleCensured, esteemLockoutReason}, 0, false
	}

	if why := board.checkPlanEligible(playerID, game.CurrentRow, planType, meta.Category); why.ineligible() {
		return why, 0, false
	}

	if checker, hasCheck := h.(PrepEligibilityChecker); hasCheck {
		if why := checker.CheckPrepEligibility(board.plans, playerID); why.ineligible() {
			return why, 0, false
		}
	}
	return ineligibility{}, targetRow, finaleBonus
}

// PlanEligibility handles GET /api/tables/:id/plan-eligibility.
//
// Returns which plan types the FOCUS player can prepare, and the computed
// target row for each eligible plan. Ineligible plans include a code (which the
// client words) and a developer reason.
//
// It answers for the focus player whoever asks: a watcher's read-only copy of
// the preparation step shows the focus player's rows, rank marks and reasons
// (owner's ruling, "Preparing a plan", 2026-11-29: a watcher sees a 1:1 copy).
// That discloses nothing the table can't already see: plans, tokens and ranks
// are public, and eligibility is a function of them. `player_id` says whose.

func PlanEligibility(s *db.Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		game, player, ok := parseGamePlayerGame(w, r, s.Q)
		if !ok {
			return
		}
		gameID := game.ID
		// Whose eligibility: the focus player's, falling back to the asker when
		// nobody holds focus. Only the id is used below, so no second player
		// lookup is needed (the query budget stays as it was).
		subjectID := player.ID
		if game.FocusPlayerID != nil {
			subjectID = *game.FocusPlayerID
		}
		if game.Phase != model.PhaseMainEvent {
			respond(w, http.StatusOK, map[string]any{
				"player_id":  subjectID,
				"eligible":   []any{},
				"ineligible": []any{},
			})
			return
		}

		type eligibleEntry struct {
			PlanType  model.PlanType        `json:"plan_type"`
			Category  model.RankingCategory `json:"category"`
			Delay     int16                 `json:"delay"`
			TargetRow int16                 `json:"target_row"`
			// FinaleBonus marks a tile whose preparation would spend the
			// player's one Explosive Finale plan — TargetRow already reads 13.
			// Make War / Clandestinely Liaise are never marked: they report
			// target_row -1 and whether they overflow is the reveal's business.
			FinaleBonus bool `json:"finale_bonus"`
			// RankMark is what preparing this plan does to the player's rank on
			// its track at the NEXT ranking update: "up" (RankShift places),
			// "down" (RankShift places, even so), "hold" (stops a fall they'd
			// otherwise take), or "" for nothing worth marking. Empty once no
			// update is ahead. See ranking_projection.go.
			RankMark  rankMark `json:"rank_mark"`
			RankShift int16    `json:"rank_shift"`
		}
		type ineligibleEntry struct {
			PlanType model.PlanType        `json:"plan_type"`
			Category model.RankingCategory `json:"category"`
			// Code is what the client words (see ineligibleCode); Reason is the
			// developer sentence, for logs and direct API callers.
			Code   ineligibleCode `json:"code"`
			Reason string         `json:"reason"`
		}

		var eligible []eligibleEntry
		var ineligible []ineligibleEntry

		ctx := r.Context()

		// A player with no peers cannot prepare any plans.
		hasPeers, err := playerHasPeers(ctx, s.Q, gameID, subjectID)
		if err != nil {
			respondInternalErr(w, r, "could not check peer assets", err)
			return
		}
		if !hasPeers {
			for planType, h := range AllHandlers() {
				meta := h.Metadata()
				ineligible = append(ineligible, ineligibleEntry{
					PlanType: planType,
					Category: meta.Category,
					Code:     ineligibleNoPeers,
					Reason:   "you have no peers — a player without peers cannot prepare plans",
				})
			}
			respond(w, http.StatusOK, map[string]any{
				"player_id":  subjectID,
				"eligible":   eligible,
				"ineligible": ineligible,
			})
			return
		}

		// One snapshot answers every per-plan question below (tokens, ranks,
		// fall-throughs, the esteem lockout, the finale slot): three reads in
		// one round trip, instead of four or five per plan type.
		board, err := loadEligibilityBoard(ctx, s.Q, gameID)
		if err != nil {
			respondInternalErr(w, r, "could not check eligibility", err)
			return
		}
		// Esteem lockout applies uniformly to every esteem plan, so check it
		// once up front.
		esteemLocked := board.hasEsteemLockout(subjectID)
		// One run of the next ranking update, from the plans already prepared:
		// the rank marks below are read from it (the Rankings sheet reads the
		// board itself, from /state and /rankings).
		projection := newRankingProjection(board, game.CurrentRow)

		for planType, h := range AllHandlers() {
			meta := h.Metadata()
			why, targetRow, finaleBonus := planIneligibilityReason(
				board, &game, subjectID, planType, h, esteemLocked)
			if why.ineligible() {
				ineligible = append(ineligible, ineligibleEntry{
					PlanType: planType,
					Category: meta.Category,
					Code:     why.Code,
					Reason:   why.Reason,
				})
				continue
			}
			entry := eligibleEntry{
				PlanType:    planType,
				Category:    meta.Category,
				Delay:       meta.Delay,
				TargetRow:   targetRow, // -1 when variable; depends on player input
				FinaleBonus: finaleBonus,
			}
			if projection != nil {
				entry.RankMark, entry.RankShift = projection.Mark(subjectID, planType, meta.Category)
			}
			eligible = append(eligible, entry)
		}

		respond(w, http.StatusOK, map[string]any{
			"player_id":  subjectID,
			"eligible":   eligible,
			"ineligible": ineligible,
		})
	}
}

// ── PreparePlan ───────────────────────────────────────────────────────────────

// PreparePlanRequest is the request body for POST /api/tables/:id/prepare-plan.
type PreparePlanRequest struct {
	PlanType       model.PlanType `json:"plan_type"`
	TargetPlayerID *int64         `json:"target_player_id"`
	TargetAssetID  *int64         `json:"target_asset_id"`
	TargetPlanID   *int64         `json:"target_plan_id"`
	PeerCount      int16          `json:"peer_count"`
	EnemyPlayerIDs []int64        `json:"enemy_player_ids"`
	DuelType       string         `json:"duel_type"`
	// Clandestinely Liaise: the two SPECIFIC peers meeting — the preparer's own
	// peer and the partner's peer. Both required (see clHandler.ValidatePreparation).
	PreparerPeerID   *int64  `json:"preparer_peer_id"`
	PartnerPeerID    *int64  `json:"partner_peer_id"`
	PreparationNotes *string `json:"preparation_notes"`
	// SecretAssetID, when set on a Spread Rumors prep, marks "keep the rumor
	// secret for now": the rumor text is stored as a hidden Secret on this
	// (own) asset rather than the public plan note. See createPlanInTx.
	SecretAssetID *int64 `json:"secret_asset_id"`
}

// PreparePlan handles POST /api/tables/:id/prepare-plan.
//
// Request body:
//
//	{
//	  "plan_type":          "exchange_courtiers"|"make_introductions"|...,
//	  "target_player_id":   123,   // plan-type-specific; optional
//	  "target_asset_id":    456,   // plan-type-specific; optional
//	  "peer_count":         2,     // Make Introductions: number of peers (1–4)
//	  "preparation_notes":  "..."  // optional flavor text
//	}
func PreparePlan(s *db.Store, manager *hub.Manager) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		game, player, ok := requireFocusPlayer(w, r, s.Q)
		if !ok {
			return
		}
		if game.Phase != model.PhaseMainEvent {
			respondErr(w, http.StatusConflict, "game is not in the main event phase")
			return
		}

		var body PreparePlanRequest
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			respondErr(w, http.StatusBadRequest, "invalid JSON")
			return
		}

		// The turn's log lines name the player; they are in hand already.
		ctx := withKnownPlayers(r.Context(), *player)
		r = r.WithContext(ctx)

		notes := ""
		if body.PreparationNotes != nil {
			trimmed, ok := textField(w, "preparation_notes", *body.PreparationNotes, maxNarrativeLen)
			if !ok {
				return
			}
			notes = trimmed
			body.PreparationNotes = &trimmed
		}

		validation := validatePlanPreparation(
			ctx, s.Q, game, player,
			body.PlanType,
			body.TargetPlayerID,
			body.TargetAssetID,
			body.TargetPlanID,
			body.PeerCount,
			body.EnemyPlayerIDs,
			body.PreparerPeerID,
			body.PartnerPeerID,
			notes,
		)
		if validation.Status != http.StatusOK {
			if validation.EndgameChoiceRequired {
				respond(w, validation.Status, map[string]any{
					"error":                   validation.ErrMsg,
					"endgame_choice_required": true,
					"modes":                   []string{EndingModeSmoothLanding, EndingModeExplosiveFinale},
				})
				return
			}
			respondErr(w, validation.Status, validation.ErrMsg)
			return
		}

		// Preparing a plan ends the turn (autoPassFocus below), so it opens from the
		// same row states as a pass: the scene over, nothing else waiting. Without
		// this a raw call from a resolving plan, a roll or a scene not yet played
		// reached the row advance /pass-focus is gated against. It sits after the
		// validation, not before, so a refusal that names its own reason (a delay
		// reveal still open, the endgame vote, the Explosive Finale's choice) keeps
		// saying it; this one catches every other state, before anything is written.
		if !requireTurnEndOpen(w, r, s.Q, game, stepFiveClosedMessage) {
			return
		}

		// Refused early so we don't open a transaction for an avoidable
		// validation failure (PrepRequestChecker).
		if msg := prepRequestError(&body); msg != "" {
			respondErr(w, http.StatusBadRequest, msg)
			return
		}

		meta := validation.Meta
		// validation.TargetRow is nil for plans whose row is decided by a
		// post-prep simultaneous reveal (Make War, Clandestinely Liaise).
		// row_number stays NULL until the reveal closes (see
		// applyMakeWarDelayResult / reveals.go); row_order is fixed up then.
		targetRow := validation.TargetRow

		var plan dbgen.Plan
		// A counter-demand deferred to "the next plan you prepare" is answered by this one.
		pending, counter := pendingCounterDemandFor(ctx, s.Q, player.ID), (*heldCounter)(nil)
		// The plan, the lines that tell the table of it and the focus marker commit
		// together (commitStepFive): a preparation that fails or is stopped leaves
		// none of them, and a second step-5 call from the same holder is refused.
		pass, err := commitStepFive(r, s, manager, game, player, func(tx *PlanDeps) (bool, error) {
			prepared, stashed, passes, txErr := createPlanForTurn(
				ctx, tx.Q, tx.Store, game, player, &body, meta, targetRow, validation.FinaleBonus, tx.Manager)
			if txErr != nil {
				return false, txErr
			}
			// First: the counter moves the prepared plan down its row.
			plan, counter = answerPendingCounterDemand(ctx, tx, game, pending, prepared)
			if movedErr := announceMovedDown(ctx, tx, plan); movedErr != nil {
				return false, movedErr
			}
			announcePreparation(ctx, tx, plan, stashed, counter)
			return passes, nil
		})
		if err != nil {
			respondHTTPErr(w, r, err)
			return
		}

		// Only when the turn holds open. A pass broadcasts the row state itself,
		// after its pending-plan check: broadcastRowState auto-kicks-off a pending
		// plan, which would hide that plan from the check and let the row advance
		// past it.
		if pass == nil {
			broadcastRowState(ctx, s.Q, manager, game.ID)
		}

		// Preparing a plan is the focus player's step-5 action; the pass (moved
		// inside commitStepFive) is finished here so the prepare button is a
		// one-click commit rather than requiring a separate Pass Focus press. The
		// plan has already committed, so a failure here is logged and recovered
		// via the manual /pass-focus endpoint rather than failing the request.
		finishPrepareTurn(r, s, manager, &plan, pass)

		resp := map[string]any{"plan": plan}
		if counter != nil {
			resp["counter_demand_plan_id"] = counter.plan.ID
		}
		respond(w, http.StatusCreated, resp)
	}
}

// prepRequestError is the plan's own last refusal of a prepare request
// (PrepRequestChecker), or "".
func prepRequestError(body *PreparePlanRequest) string {
	if h, ok := GetHandler(body.PlanType); ok {
		if c, checks := h.(PrepRequestChecker); checks {
			return c.CheckPrepRequest(body)
		}
	}
	return ""
}

// announcePreparation tells the table of a preparation, inside its transaction (tx):
// the lines commit with the plan, and every event waits for the commit. stashed is the
// asset a secret Spread Rumors was hidden on, counter the held counter-demand the
// plan answered; either may be nil.
func announcePreparation(
	ctx context.Context,
	tx *PlanDeps,
	plan dbgen.Plan,
	stashed *dbgen.Asset,
	counter *heldCounter,
) {
	broadcastEvent(ctx, tx.Manager, plan.GameID, model.EventPlanPrepared, model.PlanPayload{Plan: plan})
	// A delay-vote declaration says it is one; its preparation line waits for the row.
	EmitPlanDeclared(ctx, tx.Q, tx.Manager, plan)
	EmitPlanPrepared(ctx, tx.Q, tx.Manager, plan)
	if stashed != nil {
		announceSecret(ctx, tx.Q, tx.Manager, *stashed, plan.PreparerID,
			secretNotice{Row: plan.RowNumber, PlanID: &plan.ID})
	}
	counter.announce(ctx, tx)
}

// finishPrepareTurn finishes a committed prepare-plan's turn: the focus pass that
// commitStepFive moved (pass), or, when pass is nil, the line saying focus is held
// until the plan's delay reveal settles.
func finishPrepareTurn(
	r *http.Request,
	s *db.Store,
	manager *hub.Manager,
	plan *dbgen.Plan,
	pass *turnPass,
) {
	ctx := r.Context()
	if pass == nil {
		loggerFromContext(ctx).InfoContext(ctx,
			"prepare-plan: holding focus until the delay reveal settles",
			"plan_id", plan.ID, "preparer_id", plan.PreparerID)
		return
	}
	// The plan has already committed, so a failure here is logged and recovered via
	// the manual /pass-focus endpoint rather than failing the request.
	if err := finishFocusPass(r, s, manager, pass.game, pass.next, pass.skipped); err != nil {
		loggerFromContext(ctx).ErrorContext(ctx, "auto pass-focus after prepare-plan", "err", err)
	}
}

// createPlanForTurn is PreparePlan's write, run inside commitStepFive's transaction.
// It creates the plan and reports whether the plan passes the focus marker.
//
// A plan still waiting on its delay reveal (Make War, Clandestinely Liaise) does not
// pass it: the plan is not prepared yet — it has no row, and the reveal may yet land it
// past row 13, in which case it falls through and never happened at all. Passing now
// would spend the turn on a plan that may not exist, so the pass waits for the reveal
// (finalizeReveal makes it once the plan lands, and not if it doesn't). The preparer
// keeps focus meanwhile, but can't spend it: the row state is await_delay_reveal, and
// prepare/refresh/pass all refuse them.
func createPlanForTurn(
	ctx context.Context,
	q *dbgen.Queries,
	s *db.Store,
	game *dbgen.Game,
	player *dbgen.Player,
	body *PreparePlanRequest,
	meta PlanMetadata,
	targetRow *int16,
	finaleBonus bool,
	manager *hub.Manager,
) (dbgen.Plan, *dbgen.Asset, bool, error) {
	plan, stashed, err := createPlanInTx(ctx, q, s, game, player, body, meta, targetRow, finaleBonus, manager)
	if err != nil {
		return dbgen.Plan{}, nil, false, err
	}
	holdsTurn := hasOpenDelayReveal(&plan) && isDelayRevealPlanType(plan.PlanType)
	return plan, stashed, !holdsTurn, nil
}

// takeRowOrder is the place on targetRow of the plan being prepared, under the game's
// lock (commitStepFive). A plan is appended to its row: no reveal can be placing one
// meanwhile, since preparing opens only when nothing else is waiting on the table. A
// count that fails is not a count of none. targetRow nil (a delay reveal still to
// come) has no place yet.
//
// Make Demands is the exception: it slots in immediately *before* its target so it
// resolves first, taking the target's row_order and shifting the target and any later
// plans on that row up by one (see game.DemandPlacement). Whoever takes a place this
// way sends the moved plans again (announceMovedDown).
func takeRowOrder(
	ctx context.Context,
	q *dbgen.Queries,
	game *dbgen.Game,
	body *PreparePlanRequest,
	targetRow *int16,
) (int16, error) {
	if targetRow == nil {
		return 0, nil
	}
	if body.PlanType == model.PlanMakeDemands && body.TargetPlanID != nil {
		target, err := q.GetPlanByID(ctx, *body.TargetPlanID)
		if err != nil {
			return 0, lookupErr(ctx, err, http.StatusBadRequest, "demand target not found")
		}
		if err := q.ShiftRowOrderAtOrAfter(ctx, dbgen.ShiftRowOrderAtOrAfterParams{
			GameID:    game.ID,
			RowNumber: targetRow,
			RowOrder:  target.RowOrder,
		}); err != nil {
			return 0, fmt.Errorf("could not shift row order: %w", err)
		}
		return target.RowOrder, nil
	}
	count, err := q.CountPlansOnRow(ctx, dbgen.CountPlansOnRowParams{GameID: game.ID, RowNumber: targetRow})
	if err != nil {
		return 0, failedErr(ctx, "could not prepare the plan", err)
	}
	return int16(count), nil
}

// announceMovedDown sends again, as they now stand, the plans a Make Demands slotted in
// ahead of moved down its row: its target and every plan after it
// (ShiftRowOrderAtOrAfter). A page told only of the demand holds two plans at one place
// and lists the target first, as though it resolved before the demand against it. Any
// other plan is appended to its row, and this sends nothing for it.
//
// Call it inside the transaction that placed the demand (tx), which holds the messages
// until the commit, and before the demand's own plan.prepared. The last on the row goes
// first: a page places each as it arrives, so sent from the top, a plan not yet heard
// of would for a moment sort ahead of one that had moved into its place.
//
// Each is noted as changed as well, so this request reads it again after the commit and
// takes a ticket for it (hub/plan_order.go): another request's older copy of it can then
// not put the old order back.
//
// The held counter-demand (answerPendingCounterDemand) does not need it: the one plan it
// moves is the plan being prepared, whose own plan.prepared carries the new place.
func announceMovedDown(ctx context.Context, tx *PlanDeps, demand dbgen.Plan) error {
	if demand.PlanType != model.PlanMakeDemands || demand.RowNumber == nil {
		return nil
	}
	onRow, err := tx.Q.ListPlansByRow(ctx, dbgen.ListPlansByRowParams{
		GameID: demand.GameID, RowNumber: demand.RowNumber,
	})
	if err != nil {
		return failedErr(ctx, "could not read the plans moved down the row", err)
	}
	for _, p := range slices.Backward(onRow) {
		if p.RowOrder > demand.RowOrder {
			broadcastEvent(ctx, tx.Manager, p.GameID, model.EventPlanPrepared, model.PlanPayload{Plan: p})
			notePlanChanged(ctx, p.ID)
		}
	}
	return nil
}

// createPlanInTx handles the database transaction for plan creation, including
// plan-specific initialization (resolution data, tokens, handler hooks).
//
// targetRow is nil for plans whose row is decided by a post-prep reveal
// (Make War, Clandestinely Liaise); the row stays NULL on creation and is
// filled in when the reveal closes.
//
// finaleBonus marks the plan as the preparer's one Explosive Finale plan —
// validatePlanPreparation sets it when it clamps an overflowing plan onto row
// 13. Persisting it is the slot accounting (adr/ENDGAME_VOTE_AND_FINALE_PLAN.md
// §3); nothing else may set it at preparation time.
//
// each branch is a sibling stash block (war enemies, liaise peers, duel type,
// demand target, secret rumor) and splitting the sequence obscures the order.
//
//nolint:funlen // a flat per-plan-type dispatch of ordered prep steps;
func createPlanInTx(
	ctx context.Context,
	q *dbgen.Queries,
	s *db.Store,
	game *dbgen.Game,
	player *dbgen.Player,
	body *PreparePlanRequest,
	meta PlanMetadata,
	targetRow *int16,
	finaleBonus bool,
	manager *hub.Manager,
) (dbgen.Plan, *dbgen.Asset, error) {
	var stashed *dbgen.Asset
	rowOrder, err := takeRowOrder(ctx, q, game, body, targetRow)
	if err != nil {
		return dbgen.Plan{}, nil, err
	}

	plan, err := q.CreatePlan(ctx, dbgen.CreatePlanParams{
		GameID:           game.ID,
		PlanType:         body.PlanType,
		Category:         meta.Category,
		PreparerID:       player.ID,
		TargetPlayerID:   body.TargetPlayerID,
		TargetAssetID:    body.TargetAssetID,
		RowNumber:        targetRow,
		RowOrder:         rowOrder,
		PreparedAtRow:    game.CurrentRow,
		PreparationNotes: body.PreparationNotes,
		// Spends the preparer's Explosive Finale slot when this plan was
		// clamped onto row 13. Written here rather than as a follow-up update
		// so the row is never briefly visible without the flag, and so the
		// plan.prepared broadcast carries it to clients that see nothing else.
		IsFinaleBonus: finaleBonus,
	})
	if err != nil {
		return dbgen.Plan{}, nil, fmt.Errorf("could not create plan: %w", err)
	}

	if body.PlanType == model.PlanMakeIntroductions {
		if err = miStoreResData(ctx, q, plan.ID, body.PeerCount); err != nil {
			return dbgen.Plan{}, nil, failedErr(ctx, "could not save plan data", err)
		}
	}

	if body.PlanType == model.PlanMakeWar {
		resData := loadResolutionData(plan.ResolutionData)
		resData.EnsureMakeWar().EnemyPlayerIDs = body.EnemyPlayerIDs
		if err = saveResolutionData(ctx, q, plan.ID, resData); err != nil {
			return dbgen.Plan{}, nil, failedErr(ctx, "could not save war enemies", err)
		}
		if err = reloadPlan(ctx, q, &plan); err != nil {
			return dbgen.Plan{}, nil, err
		}
	}

	if body.PlanType == model.PlanClandestinelyLiaise {
		// Stash the two meeting peers before OnPrepare runs (OnPrepare has no
		// access to the request body, so structured prep data is stored here —
		// same pattern as Make War's enemy list above). OnPrepare then loads and
		// augments this resolution_data with the partner pointer + delay reveal.
		resData := loadResolutionData(plan.ResolutionData)
		ld := resData.EnsureLiaise()
		ld.PreparerPeerID = body.PreparerPeerID
		ld.PartnerPeerID = body.PartnerPeerID
		if err = saveResolutionData(ctx, q, plan.ID, resData); err != nil {
			return dbgen.Plan{}, nil, failedErr(ctx, "could not save liaise meeting peers", err)
		}
		if err = reloadPlan(ctx, q, &plan); err != nil {
			return dbgen.Plan{}, nil, err
		}
	}

	if body.PlanType == model.PlanProposeDuel {
		resData := loadResolutionData(plan.ResolutionData)
		resData.EnsureDuel().DuelType = body.DuelType
		if err = saveResolutionData(ctx, q, plan.ID, resData); err != nil {
			return dbgen.Plan{}, nil, failedErr(ctx, "could not save duel type", err)
		}
		if err = reloadPlan(ctx, q, &plan); err != nil {
			return dbgen.Plan{}, nil, err
		}
	}

	// Spread Rumors "keep it secret for now": move the rumor text into a hidden
	// Secret on one of the preparer's own assets (see stashSecretRumor) so other
	// players can't read it until a Make publishes it.
	if body.PlanType == model.PlanSpreadRumors && body.SecretAssetID != nil {
		if stashed, err = stashSecretRumor(ctx, q, game.ID, player.ID, *body.SecretAssetID, &plan); err != nil {
			return dbgen.Plan{}, nil, err
		}
	}

	if body.PlanType == model.PlanMakeDemands && body.TargetPlanID != nil {
		if err = setPlanTargetedPlan(ctx, q, dbgen.SetPlanTargetedPlanParams{
			ID:             plan.ID,
			TargetedPlanID: body.TargetPlanID,
		}); err != nil {
			return dbgen.Plan{}, nil, failedErr(ctx, "could not persist demand target", err)
		}
		if err = reloadPlan(ctx, q, &plan); err != nil {
			return dbgen.Plan{}, nil, err
		}
	}

	h, _ := GetHandler(body.PlanType)
	if preparer, ok := h.(OnPreparer); ok {
		deps := &PlanDeps{Store: s.WithQ(q), Manager: manager}
		if err := preparer.OnPrepare(ctx, deps, &plan); err != nil {
			return dbgen.Plan{}, nil, fmt.Errorf("could not initialise plan: %w", err)
		}
		// OnPrepare writes additional resolution_data directly to the DB (e.g.
		// liaise partner_id + delay_reveal_id, make_war delay_reveal_id) without
		// touching the in-memory struct. Refresh so the plan.prepared broadcast
		// carries the complete resolution_data — otherwise non-preparer clients,
		// which rely solely on that event, render with the fields missing.
		if err = reloadPlan(ctx, q, &plan); err != nil {
			return dbgen.Plan{}, nil, err
		}
	}

	if _, err = q.CreatePlanToken(ctx, dbgen.CreatePlanTokenParams{
		GameID:   game.ID,
		PlanType: body.PlanType,
		PlayerID: player.ID,
		PlanID:   plan.ID,
	}); err != nil {
		return dbgen.Plan{}, nil, failedErr(ctx, "could not prepare the plan", err)
	}
	return plan, stashed, nil
}

// reloadPlan reads plan back after a step of its preparation has written to it. The
// answer, the plan.prepared event and the log line are made from this copy, so a
// failed read fails the preparation.
func reloadPlan(ctx context.Context, q *dbgen.Queries, plan *dbgen.Plan) error {
	refreshed, err := q.GetPlanByID(ctx, plan.ID)
	if err != nil {
		return failedErr(ctx, "could not prepare the plan", err)
	}
	*plan = refreshed
	return nil
}
