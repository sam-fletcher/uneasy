package handler

// handler/prologue_committed_hearts.go — Endpoints for the
// "max-commitment" prologue ranking flow. This is the sole prologue
// ranking flow; the legacy count-based DeclareHearts / FinalizeTrackRanking
// path was removed once the frontend migrated.
//
// Players commit specific heart cards to the active track and toggle a
// per-track "Done" flag. When every player is Done, the server resolves
// the track: bright (necessary) hearts lock in; grey (wasted) hearts are
// refunded by deleting their committed-hearts rows so they're available
// for the next track. The set-aside flow (top-ranked player slotting in
// zero-suit players) is unchanged and still uses PlaceSetAsides.

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"slices"

	"uneasy/db"
	dbgen "uneasy/db/gen"
	gamepkg "uneasy/game"
	"uneasy/hub"
	"uneasy/model"
)

// CommittedHeartView is the JSON shape returned by ranking-state.
type CommittedHeartView struct {
	PlayerID int64  `json:"player_id"`
	Track    string `json:"track"`
	CardID   int64  `json:"card_id"`
	Value    string `json:"value"`
	Suit     string `json:"suit"`
}

type TrackDoneView struct {
	PlayerID int64  `json:"player_id"`
	Track    string `json:"track"`
	Done     bool   `json:"done"`
}

type ExtraPeerView struct {
	PlayerID int64  `json:"player_id"`
	TileID   string `json:"tile_id"` // the title's fixed tile id
	AssetID  int64  `json:"asset_id"`
}

type PrologueRankingState struct {
	Committed    []CommittedHeartView `json:"committed"`
	Done         []TrackDoneView      `json:"done"`
	ExtraPeers   []ExtraPeerView      `json:"extra_peers"`
	ClosingReady []ClosingReadyView   `json:"closing_ready"`
}

// GetPrologueRankingState handles GET /api/tables/{id}/prologue/ranking-state.
// Returns the full per-player commitment + Done state for the game.
func GetPrologueRankingState(s *db.Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		gameID, _, ok := parseGamePlayer(w, r, s.Q)
		if !ok {
			return
		}
		ctx := r.Context()
		committed, err := s.Q.ListCommittedHeartsByGame(ctx, gameID)
		if err != nil {
			respondInternalErr(w, r, "could not load committed hearts", err)
			return
		}
		done, err := s.Q.ListTrackDoneByGame(ctx, gameID)
		if err != nil {
			respondInternalErr(w, r, "could not load done flags", err)
			return
		}
		extras, err := s.Q.ListExtraPeersByGame(ctx, gameID)
		if err != nil {
			respondInternalErr(w, r, "could not load extra peers", err)
			return
		}
		closingReady, err := s.Q.ListClosingReadyByGame(ctx, gameID)
		if err != nil {
			respondInternalErr(w, r, "could not load closing-ready flags", err)
			return
		}
		commit := make([]CommittedHeartView, 0, len(committed))
		for _, c := range committed {
			commit = append(commit, CommittedHeartView{
				PlayerID: c.PlayerID, Track: c.Track, CardID: c.CardID,
				Value: c.CardValue, Suit: c.CardSuit,
			})
		}
		doneViews := make([]TrackDoneView, 0, len(done))
		for _, d := range done {
			doneViews = append(doneViews, TrackDoneView{
				PlayerID: d.PlayerID, Track: d.Track, Done: d.Done,
			})
		}
		extraViews := make([]ExtraPeerView, 0, len(extras))
		for _, e := range extras {
			extraViews = append(extraViews, ExtraPeerView{
				PlayerID: e.PlayerID, TileID: e.TileID, AssetID: e.AssetID,
			})
		}
		closingViews := make([]ClosingReadyView, 0, len(closingReady))
		for _, c := range closingReady {
			closingViews = append(closingViews, ClosingReadyView{PlayerID: c.PlayerID, Ready: c.Ready})
		}
		respond(w, http.StatusOK, PrologueRankingState{
			Committed: commit, Done: doneViews, ExtraPeers: extraViews, ClosingReady: closingViews,
		})
	}
}

// CommitTrackHearts handles POST /api/tables/{id}/prologue/committed-hearts.
//
// Body: {"track": "power", "card_ids": [101, 102]}.
//
// Replaces the caller's committed hearts for the active track. Each
// card must be a heart owned by the caller and not already locked into
// a previously-resolved track. Adjusting commitments un-readies the
// caller (Done → false).
//
//nolint:gocognit // Legitimate validation: track state, ownership, card suit, locking constraints
func CommitTrackHearts(s *db.Store, manager *hub.Manager) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		gameID, player, ok := parseGamePlayer(w, r, s.Q)
		if !ok {
			return
		}
		ctx := r.Context()
		game := loadGameForPrologue(w, ctx, s.Q, gameID)
		if game == nil {
			return
		}
		if game.Phase != model.PhasePrologue || game.PrologueRankingStep == nil {
			respondErr(w, http.StatusConflict, "ranking is not active")
			return
		}
		var body struct {
			Track   string  `json:"track"`
			CardIDs []int64 `json:"card_ids"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			respondErr(w, http.StatusBadRequest, "invalid JSON")
			return
		}
		if !isDeclareableTrack(body.Track) {
			respondErr(w, http.StatusBadRequest, "invalid ranking")
			return
		}
		if *game.PrologueRankingStep != declareStepFor(body.Track) {
			respondErr(w, http.StatusConflict, "that ranking is not being declared now")
			return
		}
		// Validate every card.
		for _, cid := range body.CardIDs {
			card, err := s.Q.GetPlayerCardByID(ctx, cid)
			if err != nil || card.GameID != gameID {
				respondErr(w, http.StatusBadRequest, "unknown card")
				return
			}
			if card.PlayerID != player.ID {
				respondErr(w, http.StatusForbidden, "card does not belong to you")
				return
			}
			if card.CardSuit != "H" {
				respondErr(w, http.StatusBadRequest, "only hearts may be committed")
				return
			}
		}
		// Reject re-committing cards already locked into a previously-
		// resolved track (these stay in the table after resolution).
		existing, err := s.Q.ListCommittedHeartsByGame(ctx, gameID)
		if err != nil {
			respondInternalErr(w, r, "could not load existing commitments", err)
			return
		}
		for _, ch := range existing {
			if !inInt64s(body.CardIDs, ch.CardID) {
				continue
			}
			if ch.Track != body.Track && gamepkg.TrackResolved(ch.Track, *game.PrologueRankingStep) {
				respondErr(w, http.StatusConflict, "card is locked into a ranking already settled")
				return
			}
		}

		// Replace this player's commitments on this track.
		keep := map[int64]bool{}
		for _, cid := range body.CardIDs {
			keep[cid] = true
		}
		err = s.InTx(ctx, func(q *dbgen.Queries) error {
			for _, ch := range existing {
				if ch.PlayerID == player.ID && ch.Track == body.Track && !keep[ch.CardID] {
					if uErr := q.UncommitHeart(ctx, dbgen.UncommitHeartParams{
						GameID: gameID, CardID: ch.CardID,
					}); uErr != nil {
						return errors.New("could not uncommit heart")
					}
				}
			}
			for _, cid := range body.CardIDs {
				if cErr := q.CommitHeart(ctx, dbgen.CommitHeartParams{
					GameID: gameID, PlayerID: player.ID, Track: body.Track, CardID: cid,
				}); cErr != nil {
					return errors.New("could not commit heart")
				}
			}
			if sErr := q.SetTrackDone(ctx, dbgen.SetTrackDoneParams{
				GameID: gameID, PlayerID: player.ID, Track: body.Track, Done: false,
			}); sErr != nil {
				return errors.New("could not reset done")
			}
			return nil
		})
		if err != nil {
			respondErr(w, http.StatusInternalServerError, err.Error())
			return
		}

		broadcastEvent(manager, gameID, model.EventPrologueCommittedHeartsChg,
			model.PrologueCommittedHeartsChangedPayload{
				PlayerID: player.ID, Track: body.Track, CardIDs: body.CardIDs,
			})
		broadcastEvent(manager, gameID, model.EventPrologueDoneChanged,
			model.PrologueDoneChangedPayload{
				PlayerID: player.ID, Track: body.Track, Done: false,
			})
		respond(w, http.StatusOK, map[string]any{"track": body.Track, "card_ids": body.CardIDs})
	}
}

// SetPrologueDone handles POST /api/tables/{id}/prologue/done.
//
// Body: {"track": "power", "done": true}. If setting done=true causes
// every player to be Done for the active track, the server resolves it
// (computes bright/grey, persists rankings, refunds grey, advances step).
func SetPrologueDone(s *db.Store, manager *hub.Manager) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		gameID, player, ok := parseGamePlayer(w, r, s.Q)
		if !ok {
			return
		}
		ctx := r.Context()
		game := loadGameForPrologue(w, ctx, s.Q, gameID)
		if game == nil {
			return
		}
		if game.Phase != model.PhasePrologue || game.PrologueRankingStep == nil {
			respondErr(w, http.StatusConflict, "ranking is not active")
			return
		}
		var body struct {
			Track string `json:"track"`
			Done  bool   `json:"done"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			respondErr(w, http.StatusBadRequest, "invalid JSON")
			return
		}
		if !isDeclareableTrack(body.Track) {
			respondErr(w, http.StatusBadRequest, "invalid ranking")
			return
		}
		if *game.PrologueRankingStep != declareStepFor(body.Track) {
			respondErr(w, http.StatusConflict, "that ranking is not being declared now")
			return
		}

		err := inTx(ctx, s, manager, func(tx *PlanDeps) error {
			if sErr := tx.Q.SetTrackDone(ctx, dbgen.SetTrackDoneParams{
				GameID: gameID, PlayerID: player.ID, Track: body.Track, Done: body.Done,
			}); sErr != nil {
				return errors.New("could not save done")
			}
			if body.Done {
				allDone, adErr := allPlayersDoneForTrack(ctx, tx.Q, gameID, body.Track)
				if adErr != nil {
					return adErr
				}
				if allDone {
					if rErr := resolveTrack(ctx, tx.Q, tx.Manager, game, body.Track); rErr != nil {
						return rErr
					}
				}
			}
			return nil
		})
		if err != nil {
			respondErr(w, http.StatusInternalServerError, err.Error())
			return
		}

		broadcastEvent(manager, gameID, model.EventPrologueDoneChanged,
			model.PrologueDoneChangedPayload{
				PlayerID: player.ID, Track: body.Track, Done: body.Done,
			})
		respond(w, http.StatusOK, map[string]any{"track": body.Track, "done": body.Done})
	}
}

// resolveTrack runs the bright/grey computation on the given track,
// persists the ranking, deletes grey commitments (refund), advances the
// step, and broadcasts events.
//
// Re-reads the game's prologue_ranking_step before doing any work so a
// concurrent SetPrologueDone request that already resolved this track
// is a no-op rather than a duplicate broadcast / persistence pass.
//
//nolint:funlen // Cohesive unit: recheck state, compute bright/grey, persist rankings, refund, advance step
func resolveTrack(
	ctx context.Context,
	q *dbgen.Queries,
	manager *hub.Manager,
	game *dbgen.Game,
	track string,
) error {
	fresh, err := q.GetGameByID(ctx, game.ID)
	if err != nil {
		return err
	}
	if fresh.PrologueRankingStep == nil || *fresh.PrologueRankingStep != declareStepFor(track) {
		// Another request already resolved this track. Nothing to do.
		return nil
	}
	players, err := q.GetPlayersByGame(ctx, game.ID)
	if err != nil {
		return err
	}
	ids := make([]int64, len(players))
	for i, p := range players {
		ids[i] = p.ID
	}
	cards, err := loadPrologueCards(ctx, q, game.ID)
	if err != nil {
		return err
	}
	committed, err := loadCommittedHearts(ctx, q, game.ID)
	if err != nil {
		return err
	}

	bright, err := gamepkg.ComputeBrightHearts(track, ids, cards, committed)
	if err != nil {
		return err
	}

	brightCommitted := make([]gamepkg.CommittedHeart, 0, len(committed))
	greyCardIDs := []int64{}
	for _, h := range committed {
		if h.Track != track {
			brightCommitted = append(brightCommitted, h)
			continue
		}
		if bright[h.PlayerID][h.CardID] {
			brightCommitted = append(brightCommitted, h)
		} else {
			greyCardIDs = append(greyCardIDs, h.CardID)
		}
	}
	ranked, setAside, err := gamepkg.ComputeTrackRankingFromCommitments(track, ids, cards, brightCommitted)
	if err != nil {
		return err
	}

	// Single set-aside has no decision to make — auto-place so the
	// top-ranked player isn't prompted for a trivial choice.
	autoPlaced := len(setAside) == 1
	persistedSetAside := []int64(nil)
	if autoPlaced {
		persistedSetAside = setAside
	}
	if err := persistTrackRanks(ctx, q, game.ID, track, len(players), ranked, persistedSetAside); err != nil {
		return err
	}
	if len(greyCardIDs) > 0 {
		if err := q.DeleteCommittedHeartsByCardIDs(ctx, dbgen.DeleteCommittedHeartsByCardIDsParams{
			GameID: game.ID, CardIds: greyCardIDs,
		}); err != nil {
			return err
		}
	}
	if err := q.ResetTrackDone(ctx, dbgen.ResetTrackDoneParams{
		GameID: game.ID, Track: track,
	}); err != nil {
		return err
	}

	broadcastEvent(manager, game.ID, model.EventPrologueTrackRanked, model.PrologueTrackRankedPayload{
		Track: track, Ranked: ranked, SetAside: setAside,
	})
	if updated, lerr := q.ListRankingsByGame(ctx, game.ID); lerr == nil {
		broadcastEvent(manager, game.ID, model.EventRankingsUpdated,
			model.RankingsUpdatedPayload{Rankings: updated})
	}

	var nextStep string
	switch {
	case len(setAside) > 1:
		nextStep = placeSetAsidesStepFor(track)
	default:
		// Either no set-asides or exactly one (auto-placed above).
		nextStep = nextDeclareStepAfter(track)
		if nextStep == "" {
			nextStep = gamepkg.PrologueStepClosing
		}
	}
	if err := setRankingStep(ctx, q, game.ID, nextStep); err != nil {
		return err
	}
	broadcastEvent(manager, game.ID, model.EventPrologueRankingStepChanged,
		model.PrologueRankingStepChangedPayload{Step: nextStep})
	// When the track is fully resolved here (no multi-player set-aside hand-off
	// to PlaceSetAsides), log its opening standing. The set-aside path logs it
	// instead, once the top-ranked player has slotted the remaining players in.
	if nextStep != placeSetAsidesStepFor(track) {
		EmitPrologueTrackRanked(ctx, q, manager, game.ID, track)
	}
	if nextStep == gamepkg.PrologueStepClosing {
		EmitPrologueClosingEntered(ctx, q, manager, game.ID)
	}
	// The track we just advanced INTO may hold no decision for anyone either
	// — the same hands that emptied this one carry over. Cascades from here.
	if isDeclareStep(nextStep) {
		return autoResolveIfNobodyCanDeclare(ctx, q, manager, game.ID)
	}
	return nil
}

func loadCommittedHearts(ctx context.Context, q *dbgen.Queries, gameID int64) ([]gamepkg.CommittedHeart, error) {
	rows, err := q.ListCommittedHeartsByGame(ctx, gameID)
	if err != nil {
		return nil, err
	}
	out := make([]gamepkg.CommittedHeart, 0, len(rows))
	for _, r := range rows {
		out = append(out, gamepkg.CommittedHeart{
			PlayerID: r.PlayerID, Track: r.Track, CardID: r.CardID, Value: r.CardValue,
		})
	}
	return out, nil
}

// allPlayersDoneForTrack reports whether every player has finished with
// `track`.
//
// A player with no ANY card left to place never blocks: the declare step holds
// no other action for them, so a tap they have no reason to make is dead time
// in an async game (gamepkg.PlaceableHeartCount). That flag is DERIVED, never
// written — a persisted done row would outlive the hand that justified it, and
// the same rule has to hold at entry time (autoResolveIfNobodyCanDeclare),
// where there is no request to write a row from.
func allPlayersDoneForTrack(ctx context.Context, q *dbgen.Queries, gameID int64, track string) (bool, error) {
	players, err := q.GetPlayersByGame(ctx, gameID)
	if err != nil {
		return false, err
	}
	if len(players) == 0 {
		return false, errors.New("no players")
	}
	rows, err := q.ListTrackDoneByGame(ctx, gameID)
	if err != nil {
		return false, err
	}
	doneSet := map[int64]bool{}
	for _, r := range rows {
		if r.Track == track && r.Done {
			doneSet[r.PlayerID] = true
		}
	}
	cards, err := loadPrologueCards(ctx, q, gameID)
	if err != nil {
		return false, err
	}
	committed, err := loadCommittedHearts(ctx, q, gameID)
	if err != nil {
		return false, err
	}
	step := declareStepFor(track)
	for _, p := range players {
		if doneSet[p.ID] {
			continue
		}
		if gamepkg.PlaceableHeartCount(p.ID, track, step, cards, committed) == 0 {
			continue
		}
		return false, nil
	}
	return true, nil
}

// autoResolveIfNobodyCanDeclare resolves the live declare step immediately when
// no player holds an ANY card they could still place on it.
//
// Resolution is otherwise only ever reached through a Done POST landing in
// allPlayersDoneForTrack. 16 of the 36 prologue tiles carry no ANY card at all,
// and bright hearts lock permanently at resolution while grey ones refund, so
// "nobody has one left" is an ordinary board state — most likely on esteem, the
// last track. Without this check such a step would wait forever on a POST
// nothing will ever send.
//
// Safe at any step: it no-ops unless a declare step is live, which is what lets
// the three entry points (enterPrologueRanking, resolveTrack's advance,
// PlaceSetAsides's advance) all call it unconditionally. resolveTrack calls
// back into it after advancing, so a table that has run dry can cascade
// knowledge → esteem → closing inside one request; the mutual recursion is
// bounded by the step machine, which only ever moves forward.
func autoResolveIfNobodyCanDeclare(
	ctx context.Context,
	q *dbgen.Queries,
	manager *hub.Manager,
	gameID int64,
) error {
	game, err := q.GetGameByID(ctx, gameID)
	if err != nil {
		return err
	}
	if game.Phase != model.PhasePrologue || game.PrologueRankingStep == nil {
		return nil
	}
	step := *game.PrologueRankingStep
	if !isDeclareStep(step) {
		return nil // placing set-asides, or past ranking: a real decision is pending
	}
	track := trackForStep(step)
	players, err := q.GetPlayersByGame(ctx, gameID)
	if err != nil {
		return err
	}
	if len(players) == 0 {
		return nil
	}
	cards, err := loadPrologueCards(ctx, q, gameID)
	if err != nil {
		return err
	}
	committed, err := loadCommittedHearts(ctx, q, gameID)
	if err != nil {
		return err
	}
	ids := make([]int64, len(players))
	for i, p := range players {
		ids[i] = p.ID
	}
	if gamepkg.AnyPlayerCanDeclare(ids, track, step, cards, committed) {
		return nil
	}
	return resolveTrack(ctx, q, manager, &game, track)
}

func isDeclareableTrack(t string) bool {
	return t == gamepkg.PrologueTrackPower ||
		t == gamepkg.PrologueTrackKnowledge ||
		t == gamepkg.PrologueTrackEsteem
}

func inInt64s(xs []int64, v int64) bool {
	return slices.Contains(xs, v)
}
