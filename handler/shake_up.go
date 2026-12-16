package handler

// handler/shake_up.go — Shake-Up endpoints (Phase 4c).
//
// Lifecycle:
//
//   BeginShakeUp (called from the row-13 / endgame trigger) →
//     phase=shake_up, category=esteem, step=1, all tokens zeroed.
//
//   For each category in [esteem, knowledge, power]:
//     Step 1 (rolling) — real dice rolls through the existing stage machine
//       (shakeUpOpenRollForRoller + the /api/rolls/:id/leverage + /ready
//       endpoints), one player at a time in reverse-rank turn order. Each
//       resolution grants tokens = distinct faces (finalizeShakeUpRoll) and
//       opens the next roller's roll; after the last player rolls, server
//       advances to step 2.
//     Step 2 (spending) — players take turns in reverse rank order.
//       On their turn:
//         - announce a spend (creates shake_up_spends, base_cost=1, tokens
//           charged immediately for the spender);
//         - the other players react in sealed rounds via ShakeUpPick
//           (shake_up_rounds.go): everyone holding tokens picks once, the last
//           pick resolves the round, and another round opens only if tokens
//           were spent on both sides;
//         - once the window has closed the spender commits via ShakeUpCommit,
//           which locks final_cost and applies the mechanical effect.
//       The category advances once every player's pool reaches 0.
//
//   After (power, 2): phase=ended, final rankings recorded.
//
// Cost-adjustment model: synchronous, no server timer. The spender's
// initial 1-token cost is paid at announce time. The reactors' rounds stand
// in for the rulebook's adjustment window, "play-by-post" style — the spirit
// of the rule ("once you commit, you must spend regardless of changes")
// is preserved because the announce step locks the spender in.

import (
	"context"
	"errors"
	"fmt"
	"net/http"

	"uneasy/db"
	dbgen "uneasy/db/gen"
	gamepkg "uneasy/game"
	"uneasy/hub"
	"uneasy/model"
)

// ── Snapshot ─────────────────────────────────────────────────────────────────

// GetShakeUp handles GET /api/tables/{id}/shake-up.
//
// Returns the current state machine, each player's token pool, and the open
// spend (if any) with its reaction rounds (openShakeUpSnapshot).
func GetShakeUp(s *db.Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		game, viewer, ok := parseGamePlayerGame(w, r, s.Q)
		if !ok {
			return
		}
		gameID := game.ID
		ctx := r.Context()
		tokens, err := s.Q.ListShakeUpTokensByGame(ctx, gameID)
		if err != nil {
			respondInternalErr(w, r, "could not load tokens", err)
			return
		}

		rows, err := shakeUpTokenRows(ctx, s.Q, gameID, game.ShakeUpCategory, tokens)
		if err != nil {
			respondInternalErr(w, r, "could not load act tokens", err)
			return
		}

		out := map[string]any{
			"phase":             game.Phase,
			"shake_up_category": game.ShakeUpCategory,
			"shake_up_step":     game.ShakeUpStep,
			"tokens":            rows,
			"options":           shakeUpOptionsForGame(game),
		}

		// The "Claim a new title" option (Power category) offers every title not
		// already claimed game-wide (ADR-007). Compute it server-side so the picker
		// can't offer a taken title.
		if claimable, cerr := claimableTitles(ctx, s.Q, gameID); cerr == nil {
			out["claimable_titles"] = claimable
		}

		// "Who must act" — single source of truth shared with ComputeWaitState
		// (handler/wait_state.go), so this snapshot and the notification
		// ticker never compute two different answers.
		waitees, _, err := computeShakeUpWaitees(ctx, s.Q, gameID, &game)
		if err != nil {
			respondInternalErr(w, r, "could not compute waitees", err)
			return
		}

		// Open spend (if any). While a spend is open no one may announce, so
		// current_actor is only meaningful when the spending step is awaiting
		// the next announce.
		open, err := s.Q.GetOpenShakeUpSpend(ctx, gameID)
		if err == nil {
			snap, sErr := openShakeUpSnapshot(ctx, s.Q, gameID, viewer.ID, open)
			if sErr != nil {
				respondInternalErr(w, r, "could not load the open spend", sErr)
				return
			}
			out["open_spend"] = snap
		} else if game.ShakeUpStep != nil && *game.ShakeUpStep == gamepkg.ShakeUpStepSpending &&
			game.ShakeUpCategory != nil && len(waitees) == 1 {
			out["current_actor"] = waitees[0]
		}

		// Step 1 (rolling): who's up, and the open roll id if the client wants to
		// fetch its full state (dice, participants) via getActiveRollForGame/getRoll.
		if game.ShakeUpStep != nil && *game.ShakeUpStep == gamepkg.ShakeUpStepRolling &&
			game.ShakeUpCategory != nil {
			if openRoll, rerr := s.Q.GetOpenShakeUpRollByGame(ctx, gameID); rerr == nil {
				out["open_roll_id"] = openRoll.ID
			}
			if len(waitees) == 1 {
				out["current_roller_id"] = waitees[0]
			}
		}
		respond(w, http.StatusOK, out)
	}
}

// shakeUpTokenRow is one player's line of the snapshot's token list: the pool they hold now and
// what they rolled for the act (ActTokens, never below the pool), so the reaction screen can draw
// every token of the act, the spent ones faint.
type shakeUpTokenRow struct {
	ID            int64 `json:"id"`
	ShakeUpTokens int16 `json:"shake_up_tokens"`
	ActTokens     int32 `json:"act_tokens"`
}

// shakeUpTokenRows adds each player's act total to their pool. The total is the token gain of
// their resolved step-1 roll in the current category; a player with no such roll (a dev seed that
// grants tokens directly) falls back to the pool, which is all there is to show.
func shakeUpTokenRows(
	ctx context.Context, q *dbgen.Queries, gameID int64, category *string, pools []dbgen.ListShakeUpTokensByGameRow,
) ([]shakeUpTokenRow, error) {
	rolled := map[int64]int32{}
	if category != nil {
		acts, err := q.ListShakeUpActTokensByGame(ctx, dbgen.ListShakeUpActTokensByGameParams{
			GameID: gameID, ShakeUpCategory: category,
		})
		if err != nil {
			return nil, fmt.Errorf("list act tokens: %w", err)
		}
		for _, a := range acts {
			rolled[a.ActorID] = a.ActTokens
		}
	}
	out := make([]shakeUpTokenRow, 0, len(pools))
	for _, p := range pools {
		out = append(
			out,
			shakeUpTokenRow{
				ID:            p.ID,
				ShakeUpTokens: p.ShakeUpTokens,
				ActTokens:     max(rolled[p.ID], int32(p.ShakeUpTokens)),
			},
		)
	}
	return out, nil
}

// openShakeUpSnapshot is the open_spend object of GetShakeUp, as viewerID may see it.
//
// The open round's picks are sealed: everyone sees only who has picked (picked_ids), and a
// player sees the contents of their own pick alone (my_pick). A resolved round is public in
// full (rounds), and a window that has closed has no open round (round_open false: picked_ids
// is empty and the last round is in rounds). extra is the extra cost the open round opened at,
// or, once the window has closed, the extra the spender pays; cant_afford is the first extra
// the spender can't pay.
func openShakeUpSnapshot(
	ctx context.Context, q *dbgen.Queries, gameID, viewerID int64, open dbgen.ShakeUpSpend,
) (map[string]any, error) {
	pending, err := shakeUpPendingReactors(ctx, q, gameID, open)
	if err != nil {
		return nil, fmt.Errorf("check reactors: %w", err)
	}
	cant, err := shakeUpCantAfford(ctx, q, open)
	if err != nil {
		return nil, err
	}
	picks, err := q.ListPicksForSpend(ctx, open.ID)
	if err != nil {
		return nil, fmt.Errorf("load picks: %w", err)
	}
	roundRows, err := q.ListRoundsForSpend(ctx, open.ID)
	if err != nil {
		return nil, fmt.Errorf("load rounds: %w", err)
	}
	rounds := make([]model.ShakeUpRoundView, 0, len(roundRows))
	for _, rr := range roundRows {
		view := model.ShakeUpRoundView{
			Round: rr.Round, StartExtra: rr.StartExtra, EndExtra: rr.EndExtra, Picks: []model.ShakeUpPickView{},
		}
		for _, p := range picks {
			if p.Round == rr.Round {
				view.Picks = append(view.Picks, shakeUpPickView(p, int(rr.StartExtra), cant))
			}
		}
		rounds = append(rounds, view)
	}

	closed := shakeUpGateClosed(pending)
	pickedIDs := []int64{}
	var myPick *model.ShakeUpPickView
	if !closed {
		for _, p := range picks {
			if p.Round != open.Round {
				continue
			}
			pickedIDs = append(pickedIDs, p.PlayerID)
			if p.PlayerID == viewerID {
				v := shakeUpPickView(p, int(open.Extra), cant)
				myPick = &v
			}
		}
	}
	// A claim_title spend names its title, so the spender's pay screen can write it into the note
	// they pick to carry it (a peer whose four slots are full) without searching a list that
	// holds only the titles still unclaimed.
	var titleName *string
	if open.TargetTitleID != nil {
		if c := gamepkg.TitleChoiceByID(*open.TargetTitleID); c != nil {
			titleName = &c.Name
		}
	}
	return map[string]any{
		"spend":               open,
		"title_name":          titleName,
		"round":               open.Round,
		"round_open":          !closed,
		"extra":               open.Extra,
		"cant_afford":         cant,
		"rounds":              rounds,
		"picked_ids":          pickedIDs,
		"my_pick":             myPick,
		"pending_reactor_ids": pending,
		"commit_ready":        closed,
	}, nil
}

func shakeUpOptionsForGame(game dbgen.Game) []gamepkg.ShakeUpOptionInfo {
	if game.ShakeUpCategory == nil {
		return nil
	}
	return gamepkg.ShakeUpOptionsForCategory(*game.ShakeUpCategory)
}

// claimableTitleInfo is one title the Shake-Up "Claim a new title" picker may
// offer: a stable id, its display name + description, and whether it sits in the
// line of succession (so the UI can flag throne-line titles with a crown).
type claimableTitleInfo struct {
	ID           string `json:"id"`
	Name         string `json:"name"`
	Description  string `json:"description"`
	InSuccession bool   `json:"in_succession"`
}

// claimableTitles returns every title not yet claimed anywhere in the game, in
// the titles-sheet order, for the claim-title picker.
func claimableTitles(ctx context.Context, q *dbgen.Queries, gameID int64) ([]claimableTitleInfo, error) {
	claimedIDs, err := q.ListClaimedTitleIDsByGame(ctx, gameID)
	if err != nil {
		return nil, err
	}
	claimed := make(map[string]bool, len(claimedIDs))
	for _, c := range claimedIDs {
		if c != nil {
			claimed[*c] = true
		}
	}
	out := make([]claimableTitleInfo, 0, len(gamepkg.TitlesSheet()))
	for _, t := range gamepkg.TitlesSheet() {
		if claimed[t.ID] {
			continue
		}
		_, inLine := gamepkg.SuccessionRank(t.ID)
		out = append(out, claimableTitleInfo{
			ID:           t.ID,
			Name:         t.Name,
			Description:  t.Description,
			InSuccession: inLine,
		})
	}
	return out, nil
}

// ── Begin trigger ────────────────────────────────────────────────────────────

// BeginShakeUp transitions a game from main_event into shake_up. Idempotent
// for callers that double-fire on the same trigger.
func BeginShakeUp(ctx context.Context, q *dbgen.Queries, manager *hub.Manager, gameID int64) error {
	game, err := q.GetGameByID(ctx, gameID)
	if err != nil {
		return fmt.Errorf("load game: %w", err)
	}
	if game.Phase == model.PhaseShakeUp || game.Phase == model.PhaseEnded {
		return nil
	}
	if game.Phase != model.PhaseMainEvent {
		return errors.New("shake-up can only begin from main_event")
	}
	// Remember which assets were leveraged: the refresh below is the rules'
	// opening act (every player refreshes what they leveraged), and the table
	// should see whose board it changed.
	leveraged, err := leveragedAssets(ctx, q, gameID)
	if err != nil {
		return fmt.Errorf("load leveraged assets: %w", err)
	}
	if err = q.RefreshAllAssets(ctx, gameID); err != nil {
		return fmt.Errorf("refresh assets: %w", err)
	}
	if err = q.ZeroShakeUpTokens(ctx, gameID); err != nil {
		return fmt.Errorf("zero tokens: %w", err)
	}
	cat := gamepkg.ShakeUpCategoryEsteem
	step := gamepkg.ShakeUpStepRolling
	err = q.SetShakeUpStep(ctx, dbgen.SetShakeUpStepParams{
		ID: gameID, ShakeUpCategory: &cat, ShakeUpStep: &step,
	})
	if err != nil {
		return fmt.Errorf("set initial step: %w", err)
	}
	err = q.SetGamePhase(ctx, dbgen.SetGamePhaseParams{
		ID: gameID, Phase: model.PhaseShakeUp,
	})
	if err != nil {
		return fmt.Errorf("set phase: %w", err)
	}
	broadcastPhaseChange(ctx, q, manager, gameID, model.PhaseShakeUp)
	broadcastEvent(ctx, manager, gameID, model.EventShakeUpStepChanged, model.ShakeUpStepChangedPayload{
		Category: cat, Step: step,
	})
	for _, a := range leveraged {
		broadcastEvent(ctx, manager, gameID, model.EventAssetRefreshed, model.AssetIDPayload{AssetID: a.ID})
	}
	// The phase flip is the one board change with no row-advance post behind it
	// (advanceRowInner returns before "Row N begins"), so the Esteem boundary
	// and the opening refresh are written here. Both carry no row anchor: the
	// game's current_row is 14, which the FK would silently drop.
	EmitShakeUpCategory(ctx, q, manager, gameID, cat)
	EmitShakeUpBegan(ctx, q, manager, gameID, leveraged)

	roller, err := shakeUpNextRoller(ctx, q, gameID, cat)
	if err != nil {
		return fmt.Errorf("determine first roller: %w", err)
	}
	if roller != 0 {
		if err := shakeUpOpenRollForRoller(ctx, q, manager, gameID, cat, roller); err != nil {
			return fmt.Errorf("create first roll: %w", err)
		}
	}
	return nil
}

// ── Helpers ──────────────────────────────────────────────────────────────────

// leveragedAssets returns the game's live assets that are currently leveraged.
func leveragedAssets(ctx context.Context, q *dbgen.Queries, gameID int64) ([]dbgen.Asset, error) {
	all, err := q.ListAssetsByGame(ctx, gameID)
	if err != nil {
		return nil, err
	}
	var out []dbgen.Asset
	for _, a := range all {
		if a.IsLeveraged {
			out = append(out, a)
		}
	}
	return out, nil
}

func inShakeUpStep(w http.ResponseWriter, game *dbgen.Game, want int16) bool {
	if game.Phase != model.PhaseShakeUp {
		respondErr(w, http.StatusConflict, "game is not in the shake-up phase")
		return false
	}
	if game.ShakeUpStep == nil || *game.ShakeUpStep != want {
		respondErr(w, http.StatusConflict, "wrong shake-up step")
		return false
	}
	return true
}

// maybeAdvanceShakeUpCategory checks whether every player has 0 tokens. If
// so, advances to the next category's step 1 (or ends the game if power
// just finished).
func maybeAdvanceShakeUpCategory(
	ctx context.Context,
	q *dbgen.Queries,
	manager *hub.Manager,
	gameID int64,
) error {
	tokens, err := q.ListShakeUpTokensByGame(ctx, gameID)
	if err != nil {
		return fmt.Errorf("load tokens: %w", err)
	}
	for _, t := range tokens {
		if t.ShakeUpTokens > 0 {
			return nil // not all empty yet
		}
	}
	game, err := q.GetGameByID(ctx, gameID)
	if err != nil {
		return fmt.Errorf("load game: %w", err)
	}
	if game.ShakeUpCategory == nil {
		return nil
	}
	next := gamepkg.NextShakeUpCategory(*game.ShakeUpCategory)
	if next == "" {
		// Power just finished — end the game.
		if err = q.SetGamePhase(ctx, dbgen.SetGamePhaseParams{
			ID: gameID, Phase: model.PhaseEnded,
		}); err != nil {
			return fmt.Errorf("end game: %w", err)
		}
		broadcastEvent(ctx, manager, gameID, model.EventShakeUpEnded, model.ShakeUpEndedPayload{})
		broadcastPhaseChange(ctx, q, manager, gameID, model.PhaseEnded)
		EmitShakeUpEnded(ctx, q, manager, gameID)
		return nil
	}
	step := gamepkg.ShakeUpStepRolling
	if err = q.SetShakeUpStep(ctx, dbgen.SetShakeUpStepParams{
		ID: gameID, ShakeUpCategory: &next, ShakeUpStep: &step,
	}); err != nil {
		return fmt.Errorf("advance category: %w", err)
	}
	broadcastEvent(ctx, manager, gameID, model.EventShakeUpStepChanged,
		model.ShakeUpStepChangedPayload{Category: next, Step: step})
	EmitShakeUpCategory(ctx, q, manager, gameID, next)

	roller, err := shakeUpNextRoller(ctx, q, gameID, next)
	if err != nil {
		return fmt.Errorf("determine first roller: %w", err)
	}
	if roller != 0 {
		if err := shakeUpOpenRollForRoller(ctx, q, manager, gameID, next, roller); err != nil {
			return fmt.Errorf("create first roll: %w", err)
		}
	}
	return nil
}
