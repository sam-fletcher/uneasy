package handler

// handler/turn.go — Focus player turn structure actions (Phase 2d).
//
// Per-row loop (rules §"Steps For Each Row"):
//
//  1. (War step — skipped in Phase 2)
//  2. Resolve topmost pending plan on this row (Phase 2f).
//  3. Focus player sets a scene (EndScene marks it complete).
//  4. Roleplay; dice if needed; add summary.
//  5. Focus player prepares a plan or refreshes assets (RefreshAssets).
//  6. Pass the focus marker clockwise (PassFocus).
//  7. If pending plans remain on this row, repeat from step 2 (server
//     auto-checks inside PassFocus).
//  8. Advance the current-row marker; cross engrailed lines; end if past 13
//     (PassFocus auto-advances when no plans remain after step 6).
//
// PassFocus handles steps 6–8 and is the only way a row advances in play. It
// runs automatically (autoPassFocus) after the focus player's step-5 action, so
// the endpoint itself is a manual fallback for the rare case where that
// post-commit side effect is dropped.
//
// There is deliberately NO manual row-advance route. One existed
// (POST /tables/{id}/advance-row) and was removed — see
// adr/FACILITATOR_POWERS_AUDIT.md. It skipped the pending-plan check PassFocus
// performs below, so it could advance past another player's unresolved plan and
// strand it permanently (topPendingPlanOnRow matches row_number exactly, and
// nothing re-homes a plan left behind). Pushing a stalled table forward is a
// social matter, not a mechanical one; a genuinely dropped advance is retried by
// the next player's autoPassFocus. Tests that need to fast-forward the record
// use POST /api/dev/advance-row (dev-gated, see handler/dev.go).

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"slices"

	"github.com/jackc/pgx/v5"

	"uneasy/db"
	dbgen "uneasy/db/gen"
	gamepkg "uneasy/game"
	"uneasy/hub"
	"uneasy/model"
)

const (
	minPlayerCount       = 2
	maxPlayerCount       = 5
	publicRecordRowCount = 13
)

// requireFocusPlayer validates that the caller is the current focus player.
// Returns the game and player, or writes an error response.
func requireFocusPlayer(w http.ResponseWriter, r *http.Request, q *dbgen.Queries) (*dbgen.Game, *dbgen.Player, bool) {
	game, player, ok := parseGamePlayerGame(w, r, q)
	if !ok {
		return nil, nil, false
	}
	if game.FocusPlayerID == nil || *game.FocusPlayerID != player.ID {
		respondErr(w, http.StatusForbidden, "only the focus player can do this")
		return nil, nil, false
	}
	return &game, player, true
}

// rawNextFocusPlayer returns the raw next player by join order, wrapping around.
// It does not check whether the player is eligible to hold focus (has peers).
// Only "no rows" means there is nobody later: any other failed read is returned,
// or the marker would go to the first seat instead.
func rawNextFocusPlayer(r *http.Request, q *dbgen.Queries, gameID, currentFocusID int64) (*dbgen.Player, error) {
	next, err := q.GetNextFocusPlayer(r.Context(), dbgen.GetNextFocusPlayerParams{
		GameID: gameID,
		ID:     currentFocusID,
	})
	if err != nil {
		if !isNoRows(err) {
			return nil, err
		}
		// No later-joined player — wrap to the first.
		first, err2 := q.GetFirstFocusPlayer(r.Context(), gameID)
		if err2 != nil {
			return nil, err2
		}
		return &first, nil
	}
	return &next, nil
}

// nextFocusPlayer returns the next player in seat-order who has at least one
// non-destroyed peer asset. A player with no peers cannot be the focus player
// (they have no characters to act through).
//
// If the full rotation has no eligible players (everyone has lost all peers),
// it falls back to the raw next player so the game can still proceed.
func nextFocusPlayer(
	r *http.Request,
	q *dbgen.Queries,
	gameID, currentFocusID int64,
) (next *dbgen.Player, skipped []int64, err error) {
	candidateID := currentFocusID
	var fallback *dbgen.Player // raw next, used if nobody has peers

	// Iterate at most once through all players (max 6 in a game).
	for range maxPlayerCount {
		cand, rawErr := rawNextFocusPlayer(r, q, gameID, candidateID)
		if rawErr != nil {
			return nil, nil, rawErr
		}
		if fallback == nil {
			fallback = cand
		}
		// If we've looped back to the original focus player, no one has peers.
		if cand.ID == currentFocusID {
			break
		}

		hasPeers, peersErr := playerHasPeers(r.Context(), q, gameID, cand.ID)
		if peersErr != nil || hasPeers {
			return cand, skipped, peersErr
		}

		skipped = append(skipped, cand.ID)
		candidateID = cand.ID
	}

	// No eligible player found — return the raw next as a fallback so the
	// game can still proceed (facilitator must handle end state manually).
	return fallback, nil, nil
}

// isEngrailedLine reports whether advancing from oldRow to newRow crosses
// an engrailed line. Engrailed lines fall after rows 4, 8, and 12.
func isEngrailedLine(oldRow, newRow int16) bool {
	for _, line := range engrailedLines {
		if oldRow <= line && newRow > line {
			return true
		}
	}
	return false
}

// advanceRowInner performs the shared row-advance logic behind every path that
// ends a row. It increments current_row, broadcasts events, and transitions the
// game into the Shake-Up if past row 13. Returns the new row number, or 0 if the
// game ended.
//
// This is the UNCONDITIONAL advance: it adds one to whatever row the database
// holds now. Only a deliberate push wants that (the dev fast-forward). A caller
// that decided to advance from a row it read must use advanceRowFromRead, or a
// row that moved in between is advanced a second time, past a row whose plans
// never resolved.
//
// It takes a ctx rather than the *http.Request it only ever pulled a context
// out of, because not every caller has a request: the Explosive Finale's row 13
// has no turns, so the row that ends it is ended by broadcastRowState
// (finaleTerminalAdvance in finale.go), not by an HTTP handler.
//
// h may be nil when no clients are connected — all h.SendEvent calls
// are guarded by the nil check.
// Focus is NOT changed here — whoever holds it going in keeps it.
func advanceRowInner(
	ctx context.Context,
	q *dbgen.Queries,
	manager *hub.Manager,
	h *hub.Hub,
	game *dbgen.Game,
) (int16, bool, error) {
	newRow, err := q.AdvanceRow(ctx, game.ID)
	if err != nil {
		return 0, false, err
	}
	return finishRowAdvance(ctx, q, manager, h, game.ID, game.CurrentRow, newRow)
}

// advanceRowFromRead is advanceRowInner for a caller that decided to advance
// from game.CurrentRow as it read it: the update only lands if the database
// still holds that row. advanced is false when it does not — someone else
// advanced the row first, so this call changes nothing, posts nothing and
// broadcasts nothing, and the caller must do nothing further either.
//
// Conditional on the row, not a lock on the games row (FOR UPDATE on games is
// banned here: it blocks the foreign-key inserts every other write makes).
// Two passes finishing together both read the same row and both pass their
// checks; the update lets exactly one through, so the row advances once and
// its "Row N begins" line is posted once.
func advanceRowFromRead(
	ctx context.Context,
	q *dbgen.Queries,
	manager *hub.Manager,
	h *hub.Hub,
	game *dbgen.Game,
) (newRow int16, ended, advanced bool, err error) {
	return advanceRowFromReadThen(ctx, q, manager, h, game, nil)
}

// advanceRowFromReadThen is advanceRowFromRead with a hook for a post that
// belongs to the row being LEFT and must be made once. afterClaim runs only when
// this call's conditional update landed, before the Shake-Up hand-off and the
// "Row N begins" post, so the line reads ahead of them; a call that lost the race
// never runs it. The post cannot be made before the claim (two runs would both
// make it) nor after the advance (the Shake-Up's own boundary post would read
// first). The hook must anchor its post to the row it read, game.CurrentRow, not
// to a fresh read: by the time it runs the database already holds the next row,
// and logRow drops the anchor at 14. A nil hook is advanceRowFromRead.
func advanceRowFromReadThen(
	ctx context.Context,
	q *dbgen.Queries,
	manager *hub.Manager,
	h *hub.Hub,
	game *dbgen.Game,
	afterClaim func(),
) (newRow int16, ended, advanced bool, err error) {
	newRow, err = q.AdvanceRowFrom(ctx, dbgen.AdvanceRowFromParams{ID: game.ID, CurrentRow: game.CurrentRow})
	if errors.Is(err, pgx.ErrNoRows) {
		return 0, false, false, nil
	}
	if err != nil {
		return 0, false, false, err
	}
	if afterClaim != nil {
		afterClaim()
	}
	newRow, ended, err = finishRowAdvance(ctx, q, manager, h, game.ID, game.CurrentRow, newRow)
	return newRow, ended, true, err
}

// finishRowAdvance is everything that follows the row update, shared by the two
// advance entry points: the Shake-Up hand-off past row 13, the ranking update
// across an engrailed line, the row.advanced event and the "Row N begins" post.
func finishRowAdvance(
	ctx context.Context,
	q *dbgen.Queries,
	manager *hub.Manager,
	h *hub.Hub,
	gameID int64,
	oldRow, newRow int16,
) (int16, bool, error) {
	var err error
	// Past row 13 — transition into the Shake-Up. From there, players spend
	// dice-rolled tokens across three categories before the game ends.
	if newRow > publicRecordRowCount {
		if err = BeginShakeUp(ctx, q, manager, gameID); err != nil {
			return 0, false, err
		}
		return newRow, true, nil
	}

	crossed := isEngrailedLine(oldRow, newRow)

	// Run the ranking update when crossing an engrailed line. The update
	// resolves between the old row and the new one, so its chat narration goes
	// (and the new rankings are broadcast) BEFORE the "Row N begins" boundary, so
	// the log reads in chronological order. runRankingUpdate lives in ranking.go.
	var lines []systemPostLine
	if crossed {
		updatedRankings, diff, rankErr := runRankingUpdate(ctx, q, gameID)
		if rankErr == nil {
			if h != nil {
				h.SendEvent(ctx, model.EventRankingsUpdated, model.RankingsUpdatedPayload{Rankings: updatedRankings})
			}
			lines = rankingUpdateLines(newRow, diff)
		}
	}
	lines = append(lines, systemPostLine{
		code:     rowAdvancedCode,
		severity: model.SeverityBoundary,
		body:     fmt.Sprintf("Row %d begins", newRow),
		data:     map[string]any{"row_number": newRow, "crossed_engrailed": crossed},
	})

	// One statement for every line, announced in the order the table has always
	// heard them: the ranking update's lines, the row.advanced event, then "Row N
	// begins".
	posts := writeSystemPosts(ctx, q, gameID, &newRow, lines)
	announceRow := func() {
		if h != nil {
			h.SendEvent(ctx, model.EventRowAdvanced, model.RowAdvancedPayload{
				RowNumber:        newRow,
				CrossedEngrailed: crossed,

				SecretRevisableUntil: secretRevisableUntil(model.PhaseMainEvent, newRow),
			})
		}
	}
	announced := false
	for _, post := range posts {
		if post.SystemCode != nil && *post.SystemCode == rowAdvancedCode {
			announceRow()
			announced = true
		}
		broadcastSystemPost(ctx, manager, gameID, post)
	}
	if !announced { // the line was dropped; the row still moved
		announceRow()
	}

	broadcastRowState(ctx, q, manager, gameID)
	return newRow, false, nil
}

// rowAdvancedCode is the system code of the "Row N begins" line.
const rowAdvancedCode = "row.advanced"

// errSceneAlreadyEnded is what a lost race to end a scene reports: another
// request (a double tap, a second tab) ended it between this one's read and its
// write.
var errSceneAlreadyEnded = errors.New("that scene has already ended")

// endSceneNeedsLine is what a request with no record line is told. It is worded
// for the one reader who can get it: a tab still on code from before the field
// existed, which sends none and shows the message as-is.
const endSceneNeedsLine = "Write a line for the Public Record to end the scene. " +
	"If you can't see that field, reload the page."

// EndScene handles POST /api/tables/{id}/end-scene.
//
// The focus player ends their turn-scene with a line for the Public Record
// ({"record_line": "..."}, required, at most maxRecordLineLen characters): the
// book's step 4 of each row, and the scene's whole entry on the record, which
// the chat also folds the finished scene to (DECISIONS, "Setting a scene:
// prompts and suggestions"). The entry is "Scene: " + the line, keeping the
// prefix the client's sceneSummary keys on so new and old entries read alike.
// A plan's own scene ends when the plan resolves (closePlanSceneIfAny) and keeps
// its automatic line.
//
// Ending is guarded against a second request: the UPDATE only matches a scene
// that is still active, and the entry is written in the same transaction only
// when it did, so a double tap makes one entry, one scene.ended post, and a 409
// for the other.
func EndScene(s *db.Store, manager *hub.Manager) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		game, player, ok := requireFocusPlayer(w, r, s.Q)
		if !ok {
			return
		}
		if game.Phase != model.PhaseMainEvent {
			respondErr(w, http.StatusConflict, "game is not in the main event phase")
			return
		}

		ctx := r.Context()
		activeScene, activeErr := loadActiveScene(ctx, s.Q, game.ID)
		if activeErr != nil {
			respondInternalErr(w, r, "could not load scene", activeErr)
			return
		}
		if activeScene == nil {
			respondErr(w, http.StatusConflict, "there is no scene to end")
			return
		}
		if activeScene.Kind == model.SceneKindPlan {
			respondErr(w, http.StatusConflict,
				"the active scene belongs to a resolving plan and can only end when that plan resolves")
			return
		}

		// A tab from before this field existed sends no body at all.
		var body struct {
			RecordLine string `json:"record_line"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil && !errors.Is(err, io.EOF) {
			respondErr(w, http.StatusBadRequest, "invalid JSON")
			return
		}
		line, ok := textField(w, "record_line", body.RecordLine, maxRecordLineLen)
		if !ok {
			return
		}
		if line == "" {
			respondErr(w, http.StatusBadRequest, endSceneNeedsLine)
			return
		}

		var entry dbgen.SceneEntry
		err := s.InTx(ctx, func(q *dbgen.Queries) error {
			n, err := q.EndSceneOnce(ctx, activeScene.ID)
			if err != nil {
				return err
			}
			if n == 0 {
				return errSceneAlreadyEnded
			}
			entry, err = q.CreateSceneEntry(ctx, dbgen.CreateSceneEntryParams{
				GameID:    game.ID,
				RowNumber: activeScene.RowNumber,
				AuthorID:  player.ID,
				Body:      "Scene: " + line,
			})
			return err
		})
		if errors.Is(err, errSceneAlreadyEnded) {
			respondErr(w, http.StatusConflict, "That scene has already ended.")
			return
		}
		if err != nil {
			respondInternalErr(w, r, "could not end scene", err)
			return
		}
		endedSceneID := activeScene.ID

		if h, ok := manager.Get(game.ID); ok {
			h.SendEvent(ctx, model.EventSceneEntryCreated, model.SceneEntryCreatedPayload{Entry: entry})
			h.SendEvent(ctx, model.EventSceneEnded, model.SceneEndedPayload{
				RowNumber: game.CurrentRow,
				PlayerID:  player.ID,
				SceneID:   endedSceneID,
			})
		}
		broadcastRowState(ctx, s.Q, manager, game.ID)
		// The line is the player's own words, but the record is public and the line
		// is stored for the chat to fold the scene to, so it rides in system_data
		// (not the body, which stays the plain "ends the scene").
		EmitSystemPost(ctx, s.Q, manager, game.ID, "scene.ended",
			model.SeverityImportant,
			fmt.Sprintf("%s ends the scene", playerMark(player.ID, player.DisplayName)),
			logRow(*game), nil, &endedSceneID,
			map[string]any{
				"row_number":  game.CurrentRow,
				"player_id":   player.ID,
				"scene_id":    endedSceneID,
				"record_line": line,
			})

		respond(w, http.StatusOK, map[string]any{
			"row_number": game.CurrentRow,
			"scene_id":   endedSceneID,
		})
	}
}

// validateRefreshTargets checks that every asset in ids exists, belongs to
// playerID and is currently leveraged, in one batched read. Returns the
// error to send, or nil when all may be refreshed.
func validateRefreshTargets(ctx context.Context, q *dbgen.Queries, playerID int64, ids []int64) error {
	if len(ids) == 0 {
		return nil
	}
	rows, err := q.ListAssetsByIDs(ctx, ids)
	if err != nil {
		return fmt.Errorf("could not load assets: %w", err)
	}
	byID := make(map[int64]dbgen.Asset, len(rows))
	for _, a := range rows {
		byID[a.ID] = a
	}
	for _, id := range ids {
		asset, found := byID[id]
		if !found {
			return httpErr(http.StatusBadRequest, "asset not found")
		}
		if asset.OwnerID != playerID {
			return httpErr(http.StatusForbidden, "you can only refresh your own assets")
		}
		if !asset.IsLeveraged {
			return httpErr(http.StatusBadRequest, fmt.Sprintf("asset %d is not leveraged", id))
		}
	}
	return nil
}

// RefreshAssets handles POST /api/tables/{id}/refresh-assets.
//
// The focus player refreshes up to current_row of their leveraged assets.
// Request body: {"asset_ids": [id1, id2, ...]}.
func RefreshAssets(s *db.Store, manager *hub.Manager) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		game, player, ok := requireFocusPlayer(w, r, s.Q)
		if !ok {
			return
		}
		if game.Phase != model.PhaseMainEvent {
			respondErr(w, http.StatusConflict, "game is not in the main event phase")
			return
		}

		// Refreshing is the other half of step 5, so it ends the turn — which a
		// player whose declaration is still waiting on its delay reveal has not
		// finished taking. Refuse until it settles, or the paused turn buys both
		// a plan and a refresh (and the deferred pass in passFocusAfterDelayReveal
		// would move a marker this call already moved).
		if plans, pErr := s.Q.ListPlansByGame(r.Context(), game.ID); pErr == nil {
			if dr := openDelayRevealPlanFor(plans, player.ID); dr != nil {
				respondErr(w, http.StatusConflict,
					"your "+planLabel(dr.PlanType)+" is still waiting on its delay reveal — "+
						"you cannot refresh assets until it settles")
				return
			}
		}

		var body struct {
			AssetIDs []int64 `json:"asset_ids"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			respondErr(w, http.StatusBadRequest, "invalid JSON")
			return
		}
		// An empty list is a valid "refresh nothing" action, and deliberately so:
		// it is the focus player's guaranteed way to end a turn in which they can
		// do nothing else (every plan tile greyed out, no leveraged assets), so
		// no board state can strand the table. The work is all in autoPassFocus
		// below. The UI surfaces it as the "Refresh 0 Assets" button.
		maxRefresh := int(game.CurrentRow)
		if len(body.AssetIDs) > maxRefresh {
			respondErr(w, http.StatusBadRequest,
				fmt.Sprintf("can only refresh up to %d assets on row %d", maxRefresh, game.CurrentRow))
			return
		}

		// The turn's log lines name the player; they are in hand already.
		ctx := withKnownPlayers(r.Context(), *player)
		r = r.WithContext(ctx)

		// Validate: all assets must be owned by the caller and currently
		// leveraged. One batched read for the lot (was one lookup per asset).
		if hErr := validateRefreshTargets(ctx, s.Q, player.ID, body.AssetIDs); hErr != nil {
			respondHTTPErr(w, r, hErr)
			return
		}
		// Refreshing ends the turn, so it opens from the same row states as a pass.
		// After the validation above, so a bad request is still told what is wrong
		// with it; before anything is written.
		if !requireTurnEndOpen(w, r, s.Q, game, stepFiveClosedMessage) {
			return
		}
		// One UPDATE ... RETURNING for every asset (was an UPDATE plus a
		// re-read per asset). An empty list refreshes nothing, and skips the
		// statement.
		// The refresh and the focus pass commit together (commitStepFive): a second
		// step-5 call from the same holder is refused rather than refreshing too.
		var refreshed []dbgen.Asset
		pass, err := commitStepFive(r, s, manager, game, player, func(tx *PlanDeps) (bool, error) {
			if len(body.AssetIDs) == 0 {
				return true, nil
			}
			var rErr error
			refreshed, rErr = tx.Q.RefreshAssetsByIDs(ctx, body.AssetIDs)
			if rErr != nil {
				return false, fmt.Errorf("could not refresh assets: %w", rErr)
			}
			return true, nil
		})
		if err != nil {
			respondHTTPErr(w, r, err)
			return
		}

		h, hasHub := manager.Get(game.ID)
		if hasHub {
			for _, a := range refreshed {
				h.SendEvent(ctx, model.EventAssetRefreshed, model.AssetIDPayload{AssetID: a.ID})
			}
		}
		if len(refreshed) > 0 {
			EmitAssetsRefreshedBatch(ctx, s.Q, manager, game.ID, player.ID, refreshed, game.CurrentRow)
		}

		// Refreshing assets is the focus player's step-5 action; pass the
		// focus marker automatically so refresh is a one-click commit. The
		// primary action has already committed, so a failure here is logged
		// and recovered via the manual /pass-focus endpoint rather than
		// failing the request.
		if pass != nil {
			if err := finishFocusPass(r, s, manager, pass.game, pass.next, pass.skipped); err != nil {
				loggerFromContext(ctx).ErrorContext(ctx, "auto pass-focus after refresh-assets", "err", err)
			}
		}

		respond(w, http.StatusOK, map[string]any{"refreshed": body.AssetIDs})
	}
}

// currentGamePhase re-reads a game's phase from the DB. Used after a row
// advance that crossed row 13, so the response reports what the game
// actually transitioned into rather than assuming; falls back to
// model.PhaseShakeUp (the only transition advanceRowInner performs today) if
// the reload fails.
//
// That fallback is the right answer, not a guess, and it stays an answer rather
// than a 500: both callers ask after the advance has committed, so a 500 would say
// the move failed when it hadn't, and the phase in the answer is the one the
// advance made. The failure is logged, which is how it is seen.
func currentGamePhase(ctx context.Context, q *dbgen.Queries, gameID int64) model.GamePhase {
	game, err := q.GetGameByID(ctx, gameID)
	if err != nil {
		logFailure(ctx, "answering the phase an advance reached without reading it", err, "game_id", gameID)
		return model.PhaseShakeUp
	}
	return game.Phase
}

// autoPassFocus runs steps 6–8 of the per-row loop as a side effect after the
// focus player's primary action (plan prep, asset refresh) has already
// succeeded. It is the same logic as PassFocus but writes no HTTP response.
//
// Returns an error only for hard failures (focus could not be moved, or row
// advance failed after focus moved). Expected soft conditions — pending plans
// remain on the row, or war costs / surrender claims block row advance — are
// not errors; the caller's primary action still committed. Focus has moved by
// then, so the old holder has nothing left to retry: the row advance is
// re-evaluated when the NEW holder's turn ends (their own autoPassFocus, or
// PassFocus from post_scene_action, the only state it opens from), or, for the
// endgame vote and an Explosive Finale's row 13, by that vote's or finale's own
// advance. PassFocus recovers only a pass that never moved the marker.
func autoPassFocus(r *http.Request, s *db.Store, manager *hub.Manager, game *dbgen.Game) error {
	if game.Phase != model.PhaseMainEvent || game.FocusPlayerID == nil {
		return nil
	}
	ctx := r.Context()

	next, skipped, err := nextFocusPlayer(r, s.Q, game.ID, *game.FocusPlayerID)
	if err != nil {
		return fmt.Errorf("determine next focus player: %w", err)
	}
	// Conditional on the holder still being the one this call read: two concurrent
	// passes both read the same holder, and only the first may move the marker, log
	// the pass and advance the row. Losing is a no-op, not an error: someone else
	// has already ended this turn.
	moved, err := s.Q.MoveFocusPlayer(ctx, dbgen.MoveFocusPlayerParams{
		ID:           game.ID,
		FromPlayerID: game.FocusPlayerID,
		ToPlayerID:   new(next.ID),
	})
	if err != nil {
		return fmt.Errorf("update focus player: %w", err)
	}
	if moved == 0 {
		loggerFromContext(ctx).InfoContext(ctx,
			"auto pass-focus: the marker had already moved; nothing to do", "game_id", game.ID)
		return nil
	}
	return finishFocusPass(r, s, manager, game, next, skipped)
}

// finishFocusPass is the rest of a pass once the marker has moved from game's
// holder to next: the focus broadcast, the pass's log line, then the row advance.
// game still names the old holder. autoPassFocus calls it after its own move; a
// step-5 call calls it after commitStepFive has moved the marker inside its
// transaction, once that transaction has committed.
func finishFocusPass(
	r *http.Request,
	s *db.Store,
	manager *hub.Manager,
	game *dbgen.Game,
	next *dbgen.Player,
	skipped []int64,
) error {
	ctx := withKnownPlayers(r.Context(), *next)
	h, hasHub := manager.Get(game.ID)
	if hasHub {
		h.SendEvent(ctx, model.EventFocusChanged, model.FocusChangedPayload{
			PlayerID:    next.ID,
			DisplayName: next.DisplayName,
		})
	}

	// The pass's log line and the first reads of the row-advance checks need
	// nothing from each other, so they go out together: the table is waiting on
	// this chain for its next step. Everything below runs after the line is in,
	// so it still reads ahead of anything a row advance posts.
	var gate rowAdvanceReads
	run, wait := fanOut(s.Q)
	run(func() {
		EmitFocusPassed(ctx, s.Q, manager, *game, *game.FocusPlayerID, next.ID, skipped)
	})
	gate.load(ctx, s.Q, game.ID, run)
	wait()

	// Soft conditions that block row advance: pending plans, outstanding
	// war costs, or open surrender claims. Each check is conservative —
	// any DB error is treated as "skip row advance" so we never advance
	// past a state we couldn't verify is clear. Failures are logged but
	// not returned: focus has already moved, and the next player's own
	// autoPassFocus re-evaluates the advance from scratch.
	logger := loggerFromContext(ctx)

	// Decide row advance from the PRE-kickoff plan state. broadcastRowState
	// auto-kicks-off a pending plan (pending → resolving) as a side effect; if
	// we broadcast before this check, a freshly-kicked-off plan would no longer
	// count as "pending" and the row could advance past an unresolved plan.
	if err := gate.plansErr; err != nil {
		logger.WarnContext(ctx, "auto pass-focus: could not list pending plans; skipping row advance", "err", err)
		broadcastRowState(ctx, s.Q, manager, game.ID)
		return nil
	}
	if topPendingPlanOnRow(gate.plans, game.CurrentRow) != nil {
		// Plans remain — the new focus player resolves the next one. The
		// broadcast auto-kicks it off now that focus has moved on from the
		// just-resolved plan's follow-scene turn.
		broadcastRowState(ctx, s.Q, manager, game.ID)
		return nil
	}

	if rowAdvanceBlockFromReads(ctx, s.Q, manager, game, &gate) != "" {
		// Unpaid battle costs, open surrender claims, or the endgame vote just
		// opened — the row holds. The caller's primary action still committed and
		// focus has moved, so the advance is re-run when the new holder's turn ends
		// (the vote's own resolution performs the advance for the vote).
		broadcastRowState(ctx, s.Q, manager, game.ID)
		return nil
	}

	newRow, ended, advanced, err := advanceRowFromRead(ctx, s.Q, manager, h, game)
	if err != nil {
		// focus.changed has gone out, so the page still needs the state that goes
		// with it. The next turn's end tries the advance again.
		broadcastRowState(ctx, s.Q, manager, game.ID)
		return fmt.Errorf("advance row: %w", err)
	}
	if !advanced {
		// The row moved after the checks above read it, so those checks were about
		// a row that no longer is the current one. Whoever moved it owns the log
		// post and the row's events; this tail posts nothing and changes no focus.
		// It does recompute the row state: this pass has already broadcast
		// focus.changed, and if the mover's row-state broadcast went out before this
		// pass's marker move committed, clients hold a state naming the old holder.
		// A recompute changes nothing in the database, so it is safe on a lost race.
		broadcastRowState(ctx, s.Q, manager, game.ID)
		return nil
	}
	if !ended {
		mwBroadcastBattleCostsDue(ctx, s.Q, manager, game.ID, newRow)
	}
	return nil
}

// focusPassBody is the part of a pass's response every outcome carries.
func focusPassBody(next *dbgen.Player) map[string]any {
	return map[string]any{"focus_player_id": next.ID, "focus_player_name": next.DisplayName}
}

// passFocusOpenStates are the row states in which the focus player may end their
// turn: their scene is over and they owe only the step-5 action. Three routes end a
// turn and all open from this list and no other:
//
//   - PreparePlan and RefreshAssets, the step-5 action itself, which pass the marker
//     for the player (commitStepFive, which re-checks this list under the row lock);
//   - PassFocus, the recovery for when that automatic pass failed, which happens
//     from this same state.
//
// A turn is scene, then step 5, then pass: the book makes the scene a fixed step
// before step 5, so a call from scene_setting or scene_active would skip it. The
// owner keeps it shut (2026-12-02): a way round the scene would be software
// standing in for a player who won't set one.
//
// An allowlist, so a row state added later starts shut: a blocklist would let it
// through silently. (#177's mainCharacterSwapOpenStates is the same shape.) Not a
// switch or a map either: the exhaustive linter would demand every state be listed.
var passFocusOpenStates = []model.RowStateKind{
	model.RowStatePostSceneAction,
}

// passFocusClosedMessage is the one line a refused pass shows.
const passFocusClosedMessage = "the focus marker can only be passed once your turn's scene is over " +
	"and nothing else is waiting on the table"

// stepFiveClosedMessage is the line a refused prepare-plan or refresh-assets shows.
const stepFiveClosedMessage = "you can only prepare a plan or refresh assets once your turn's scene is over " +
	"and nothing else is waiting on the table"

// requireTurnEndOpen writes the refusal and returns false unless the table is in a
// row state a turn may end from (passFocusOpenStates). It reads ComputeRowState, as
// the UI and the auto-kickoff do, so a raw call cannot move the marker, and so
// advance the row, under a plan that is still resolving, a roll, a battle cost or a
// surrender claim. closedMessage is what the refusal says.
//
// Still a read outside a transaction, and so it keeps out a call made from the wrong
// state, not two calls made at once. The step-5 routes re-check the same states under
// the game's row lock in commitStepFive, which is what stops two of those.
func requireTurnEndOpen(
	w http.ResponseWriter,
	r *http.Request,
	q *dbgen.Queries,
	game *dbgen.Game,
	closedMessage string,
) bool {
	// From the game this request loaded to get here: it has written nothing since,
	// and the writes that follow (a conditional move of the marker, step five's
	// re-check under the game's row lock) are what decide a race.
	rs, err := computeRowStateForGame(r.Context(), q, *game)
	if err != nil {
		respondInternalErr(w, r, "could not read the row state", err)
		return false
	}
	if !slices.Contains(passFocusOpenStates, rs.Kind) {
		respondErr(w, http.StatusConflict, closedMessage)
		return false
	}
	return true
}

// turnPass is a step-5 call's pass of the focus marker. commitStepFive moves the
// marker inside its transaction and returns this; the caller makes the rest of the
// pass (finishFocusPass) once the transaction has committed.
type turnPass struct {
	// game is the game row as the call locked it, before the move: the holder it
	// names is the one who passed, and its row is the row the pass ends.
	game    *dbgen.Game
	next    *dbgen.Player
	skipped []int64
}

// commitStepFive runs a step-5 action's write (write: the new plan, the refreshed
// assets) and its focus pass in one transaction. It returns the pass for the caller
// to finish once the transaction has committed, or nil when write holds the turn open
// (a plan still waiting on its delay reveal does not pass the marker).
//
// Two step-5 calls from one holder each pass the route's row-state gate on their own
// read, before either writes, so the gate alone lets both through. This is what stops
// the second: it takes the game's row lock and re-checks the holder and the row state
// under it. It waits for the first call to commit and is then refused, with nothing
// written. The conditional move is the last check: a call that still finds the marker
// elsewhere rolls its write back.
//
// commitStepFive itself posts and broadcasts nothing: the pass's line and events
// follow the commit (finishFocusPass). write is handed the transaction's deps, so
// the lines it posts commit with the move and what it announces is held until the
// commit: a refused or failed call leaves none of either.
func commitStepFive(
	r *http.Request,
	s *db.Store,
	manager *hub.Manager,
	game *dbgen.Game,
	player *dbgen.Player,
	write func(tx *PlanDeps) (passes bool, err error),
) (*turnPass, error) {
	ctx := r.Context()
	var pass *turnPass
	err := inTx(ctx, s, manager, func(tx *PlanDeps) error {
		q := tx.Q
		locked, err := q.LockGameForTurnEnd(ctx, game.ID)
		if err != nil {
			return fmt.Errorf("could not lock the game: %w", err)
		}
		if locked.Phase != model.PhaseMainEvent {
			return httpErr(http.StatusConflict, "game is not in the main event phase")
		}
		if locked.FocusPlayerID == nil || *locked.FocusPlayerID != player.ID {
			return httpErr(http.StatusConflict, "the focus marker has already moved")
		}
		rs, err := computeRowStateForGame(ctx, q, locked)
		if err != nil {
			return fmt.Errorf("could not read the row state: %w", err)
		}
		if !slices.Contains(passFocusOpenStates, rs.Kind) {
			return httpErr(http.StatusConflict, stepFiveClosedMessage)
		}

		passes, err := write(tx)
		if err != nil {
			return err
		}
		if !passes {
			return nil
		}

		next, skipped, err := nextFocusPlayer(r, q, game.ID, player.ID)
		if err != nil {
			return fmt.Errorf("determine next focus player: %w", err)
		}
		moved, err := q.MoveFocusPlayer(ctx, dbgen.MoveFocusPlayerParams{
			ID:           game.ID,
			FromPlayerID: locked.FocusPlayerID,
			ToPlayerID:   new(next.ID),
		})
		if err != nil {
			return fmt.Errorf("update focus player: %w", err)
		}
		if moved == 0 {
			return httpErr(http.StatusConflict, "the focus marker has already moved")
		}
		pass = &turnPass{game: &locked, next: next, skipped: skipped}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return pass, nil
}

// requirePassFocusOpen writes the refusal and returns false when the caller may
// not pass the marker now: their own delay reveal is still open, or the row is in
// a state outside passFocusOpenStates.
func requirePassFocusOpen(
	w http.ResponseWriter,
	r *http.Request,
	q *dbgen.Queries,
	game *dbgen.Game,
	player *dbgen.Player,
) bool {
	// A caller whose own delay reveal is still open must not pass focus. The
	// reveal decides whether their declaration lands on a row at all, and if
	// it falls through (adr/ENDGAME_VOTE_AND_FINALE_PLAN.md §6) the preparer
	// is owed the chance to prepare something else — which a pass would have
	// spent. The row-advance gate already holds the ROW for an open reveal;
	// this holds the TURN.
	if plans, pErr := q.ListPlansByGame(r.Context(), game.ID); pErr == nil {
		if dr := openDelayRevealPlanFor(plans, player.ID); dr != nil {
			respondErr(w, http.StatusConflict,
				"your "+planLabel(dr.PlanType)+" is still waiting on its delay reveal — "+
					"you cannot pass focus until it settles")
			return false
		}
	}

	return requireTurnEndOpen(w, r, q, game, passFocusClosedMessage)
}

// PassFocus handles POST /api/tables/{id}/pass-focus.
//
// Implements rules steps 6–8 of the per-row loop:
//
//  6. Pass the focus marker clockwise → broadcasts focus.changed.
//  7. Check if pending plans remain on this row.
//  8. If none remain, advance the row automatically → broadcasts row.advanced
//     (and rankings.updated at engrailed lines, phase.changed if the game ends).
//
// Focus does NOT change again on the row advance — whoever receives it in
// step 6 carries it into the next row.
func PassFocus(s *db.Store, manager *hub.Manager) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		game, player, ok := requireFocusPlayer(w, r, s.Q)
		if !ok {
			return
		}
		if game.Phase != model.PhaseMainEvent {
			respondErr(w, http.StatusConflict, "game is not in the main event phase")
			return
		}
		if game.FocusPlayerID == nil {
			respondErr(w, http.StatusConflict, "no focus player set")
			return
		}

		ctx := r.Context()

		if !requirePassFocusOpen(w, r, s.Q, game, player) {
			return
		}

		// Step 6: pass focus to the next player clockwise.
		next, skipped, err := nextFocusPlayer(r, s.Q, game.ID, *game.FocusPlayerID)
		if err != nil {
			respondInternalErr(w, r, "could not determine next focus player", err)
			return
		}

		// Conditional on the holder still being the caller: of two concurrent
		// passes only the first moves the marker, so only it logs the pass and
		// advances the row. The other finds the marker gone and is refused.
		moved, err := s.Q.MoveFocusPlayer(ctx, dbgen.MoveFocusPlayerParams{
			ID:           game.ID,
			FromPlayerID: game.FocusPlayerID,
			ToPlayerID:   new(next.ID),
		})
		if err != nil {
			respondInternalErr(w, r, "could not update focus player", err)
			return
		}
		if moved == 0 {
			respondErr(w, http.StatusConflict, "the focus marker has already moved")
			return
		}

		h, hasHub := manager.Get(game.ID)
		if hasHub {
			h.SendEvent(ctx, model.EventFocusChanged, model.FocusChangedPayload{
				PlayerID:    next.ID,
				DisplayName: next.DisplayName,
			})
		}
		EmitFocusPassed(ctx, s.Q, manager, *game, *game.FocusPlayerID, next.ID, skipped)

		// Step 7: are there pending plans still on this row? Check BEFORE
		// broadcasting row state: broadcastRowState auto-kicks-off a pending
		// plan (pending → resolving) as a side effect, which would otherwise
		// hide it from this check and let the row advance past an unresolved
		// plan.
		pending, err := s.Q.ListPendingPlansByRow(ctx, dbgen.ListPendingPlansByRowParams{
			GameID:    game.ID,
			RowNumber: new(game.CurrentRow),
		})
		if err != nil {
			// Non-fatal: pass focus succeeded; the row simply holds and the
			// next player's pass re-evaluates it. Log so a persistent DB
			// issue here doesn't silently stall row advance forever.
			loggerFromContext(
				ctx,
			).WarnContext(ctx, "pass-focus: could not list pending plans; skipping row advance", "err", err)
			broadcastRowState(ctx, s.Q, manager, game.ID)
			respond(w, http.StatusOK, map[string]any{
				"focus_player_id":   next.ID,
				"focus_player_name": next.DisplayName,
			})
			return
		}

		if len(pending) > 0 {
			// Plans remain — new focus player will resolve the next one. The
			// broadcast auto-kicks it off now that focus has moved on from the
			// just-resolved plan's follow-scene turn. No row advance yet.
			broadcastRowState(ctx, s.Q, manager, game.ID)
			respond(w, http.StatusOK, map[string]any{
				"focus_player_id":   next.ID,
				"focus_player_name": next.DisplayName,
			})
			return
		}

		// Step 8: no plans remain — advance the row automatically, unless an
		// active war still has unpaid battle costs for the current row, an
		// open surrender claim, or (at the row 7 → 8 boundary) the endgame vote
		// this pass opens. rowAdvanceBlockReason is conservative on a DB error:
		// it reports the row as blocked rather than advancing it on state we
		// could not verify.
		if reason := rowAdvanceBlockReason(ctx, s.Q, manager, game); reason != "" {
			broadcastRowState(ctx, s.Q, manager, game.ID)
			respond(w, http.StatusOK, map[string]any{
				"focus_player_id":   next.ID,
				"focus_player_name": next.DisplayName,
				"advance_blocked":   reason,
			})
			return
		}

		// Focus stays with `next` (they carry it into the new row).
		newRow, ended, advanced, err := advanceRowFromRead(ctx, s.Q, manager, h, game)
		if err != nil {
			// Row advance failed after focus already moved — not ideal, but
			// focus.changed was already broadcast so respond with what we have.
			broadcastRowState(ctx, s.Q, manager, game.ID)
			body := focusPassBody(next)
			body["advance_error"] = "could not advance the row; it will retry when the next turn ends"
			respond(w, http.StatusOK, body)
			return
		}

		if !advanced { // the row moved since the checks read it; same reasoning as finishFocusPass
			broadcastRowState(ctx, s.Q, manager, game.ID)
			respond(w, http.StatusOK, focusPassBody(next))
			return
		}

		if ended {
			// "ended" means the row advance crossed row 13 — today that
			// always lands in Shake-Up (see advanceRowInner), never a true
			// game-over state, so report the game's actual current phase
			// rather than assuming.
			respond(w, http.StatusOK, map[string]any{
				"focus_player_id":   next.ID,
				"focus_player_name": next.DisplayName,
				"phase":             currentGamePhase(ctx, s.Q, game.ID),
			})
			return
		}

		mwBroadcastBattleCostsDue(ctx, s.Q, manager, game.ID, newRow)
		respond(w, http.StatusOK, map[string]any{
			"focus_player_id":   next.ID,
			"focus_player_name": next.DisplayName,
			"row_number":        newRow,
			"crossed_engrailed": isEngrailedLine(game.CurrentRow, newRow),
		})
	}
}

// rowAdvanceBlockReason reports why the current row cannot advance yet, or ""
// when it is clear to advance. A non-empty result is a player-facing message
// for the "advance_blocked" response field. A war must have all battle costs
// for the current row paid and all surrender claims taken before the row may
// advance. DB-check failures are logged and treated conservatively (the row is
// reported as blocked) rather than advancing the row on unverified state; the
// pass that ends the next turn re-runs these checks.
//
// The endgame-vote check comes LAST and is the one branch here with a side
// effect: it OPENS the vote (see endingVoteBlockReason). Running it after every
// other check is what makes ComputeRowState's near-top vote gate safe — the flag
// can only be set on a row with nothing else in flight. game is passed by
// pointer because that branch updates it in place.
//
// Its callers — autoPassFocus, PassFocus and finaleTerminalAdvance (an Explosive
// Finale's row 13, which has no turn to pass) — pick this up automatically; the
// ending vote's own resolution performs the advance its opening deferred without
// re-running it. There is no other row-advance path in production. (POST /tables/{id}/advance-row was
// removed per adr/FACILITATOR_POWERS_AUDIT.md; the dev-only DevAdvanceRow
// deliberately skips these gates as a test fast-forward, so a dev-seeded game
// parked past row 8 simply has ending_mode null and the finale rules inert.)
func rowAdvanceBlockReason(
	ctx context.Context,
	q *dbgen.Queries,
	manager *hub.Manager,
	game *dbgen.Game,
) string {
	var reads rowAdvanceReads
	run, wait := fanOut(q)
	reads.load(ctx, q, game.ID, run)
	wait()
	return rowAdvanceBlockFromReads(ctx, q, manager, game, &reads)
}

// rowAdvanceReads is the first read of each row-advance check, fetched together
// (one round trip). Each keeps its own error: a check that could not read holds
// the row, with its own reason.
type rowAdvanceReads struct {
	plans       []dbgen.Plan
	plansErr    error
	wars        []dbgen.War
	warsErr     error
	claims      []dbgen.WarSurrenderClaim
	claimsErr   error
	arrivals    []dbgen.LateArrival // every one of the game's, arrived or not
	arrivalsErr error
}

// load queues the reads on run, a fanOut runner; reads is complete once its
// wait returns.
func (reads *rowAdvanceReads) load(ctx context.Context, q *dbgen.Queries, gameID int64, run func(func())) {
	run(func() { reads.plans, reads.plansErr = q.ListPlansByGame(ctx, gameID) })
	run(func() { reads.wars, reads.warsErr = q.ListActiveWarsByGame(ctx, gameID) })
	run(func() { reads.claims, reads.claimsErr = q.ListOpenSurrenderClaimsByGame(ctx, gameID) })
	run(func() { reads.arrivals, reads.arrivalsErr = q.ListLateArrivalsByGame(ctx, gameID) })
}

// rowAdvanceBlockFromReads is rowAdvanceBlockReason for a caller that has made
// the checks' reads already. Only a check with something to look at (an active
// war, an open claim) reads further.
func rowAdvanceBlockFromReads(
	ctx context.Context,
	q *dbgen.Queries,
	manager *hub.Manager,
	game *dbgen.Game,
	reads *rowAdvanceReads,
) string {
	logger := loggerFromContext(ctx)
	gameID, currentRow := game.ID, game.CurrentRow

	// An open delay reveal (Make War / Clandestinely Liaise) holds the row
	// until every participant has submitted their die. Such a plan has a NULL
	// row_number, so it is invisible to the pending-plan check the callers run
	// before this gate — without this branch the row advances straight past the
	// vote, dropping the declaration's delay roll.
	if reads.plansErr != nil {
		logger.WarnContext(
			ctx,
			"row-advance gate: could not list plans for delay reveal check; skipping advance",
			"err",
			reads.plansErr,
		)
		return "could not verify delay reveals; the row holds until the next pass"
	}
	if openDelayRevealPlan(reads.plans) != nil {
		return "a pending war declaration or liaison is still awaiting its delay reveal"
	}
	// A plan still resolving holds the row. PassFocus's row-state allowlist and
	// ComputeRowState's own order already keep this from being reached, but the
	// gate is shared with autoPassFocus and the finale's advance, and a plan
	// mid-resolution (a duel waiting on its take) can still hold a stake that a
	// battle cost, due on the next row, would then break.
	resolving := func(p dbgen.Plan) bool { return p.Status == model.PlanResolving }
	if slices.ContainsFunc(reads.plans, resolving) {
		return "a plan is still resolving"
	}

	var outstanding map[int64][]gamepkg.BattleCostKey
	err := reads.warsErr
	if err == nil {
		outstanding, err = mwOutstandingCostsForWars(ctx, q, gameID, reads.wars, currentRow)
	}
	if err != nil {
		logger.WarnContext(ctx, "row-advance gate: could not check outstanding war costs; skipping advance", "err", err)
		return "could not verify war costs; the row holds until the next pass"
	}
	if len(outstanding) > 0 {
		return "outstanding battle costs must be paid before the row can advance"
	}

	if reads.claimsErr != nil {
		logger.WarnContext(ctx, "row-advance gate: could not check surrender claims; skipping advance",
			"err", reads.claimsErr)
		return "could not verify surrender claims; the row holds until the next pass"
	}
	if len(reads.claims) > 0 {
		return "opposing players must take an asset from each surrendered player before the row can advance"
	}

	// A delayed newcomer still to be finished holds the row too. The row state does not
	// let a turn end over one, so nothing reaches this in play; like the resolving plan
	// above, it is here because the gate is shared. Before the vote's check, which opens
	// the vote.
	if reads.arrivalsErr != nil {
		logger.WarnContext(ctx, "row-advance gate: could not check delayed newcomers; skipping advance",
			"err", reads.arrivalsErr)
		return "could not verify delayed newcomers; the row holds until the next pass"
	}
	if slices.ContainsFunc(reads.arrivals, func(a dbgen.LateArrival) bool {
		return a.AssetID == nil && a.RowNumber <= currentRow
	}) {
		return "a delayed newcomer must be described before the row can advance"
	}

	return endingVoteBlockReason(ctx, q, manager, game)
}
