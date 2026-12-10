package handler

// handler/prologue_committed_hearts.go — Endpoints for the
// "max-commitment" prologue ranking flow. This is the sole prologue
// ranking flow; the legacy count-based DeclareHearts / FinalizeTrackRanking
// path was removed once the frontend migrated.
//
// Players place ANY on the active track — a heart card, or a rank that came
// with no asset (prologue_slot_anys), which are worth the same — and toggle a
// per-track "Done" flag. When every player is Done, the server resolves
// the track: bright (necessary) ranks lock in; grey (wasted) ranks are
// refunded (a heart's committed row is deleted, a no-asset rank's track is
// cleared) so they're available for the next track. Everyone is ranked, the players
// with nothing on the track tied at zero (game/prologue_ranking_ladder.go).

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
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
	// CardID is the heart card's row, or, when Slot is set, the no-asset rank's row
	// (prologue_slot_anys): the two id spaces are separate.
	CardID int64 `json:"card_id"`
	Slot   bool  `json:"slot"`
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
		slotAnys, err := s.Q.ListPrologueSlotAnysByGame(ctx, gameID)
		if err != nil {
			respondInternalErr(w, r, "could not load ranks with no asset", err)
			return
		}
		commit := make([]CommittedHeartView, 0, len(committed)+len(slotAnys))
		for _, c := range committed {
			commit = append(commit, CommittedHeartView{
				PlayerID: c.PlayerID, Track: c.Track, CardID: c.CardID,
			})
		}
		for _, a := range slotAnys {
			if a.CommittedTrack != nil {
				commit = append(commit, CommittedHeartView{
					PlayerID: a.PlayerID, Track: *a.CommittedTrack, CardID: a.ID, Slot: true,
				})
			}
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

// commitBody is the committed-hearts request: the track, and the ANY to put on it.
type commitBody struct {
	Track      string  `json:"track"`
	CardIDs    []int64 `json:"card_ids"`
	SlotAnyIDs []int64 `json:"slot_any_ids"`
}

// CommitTrackHearts handles POST /api/tables/{id}/prologue/committed-hearts.
//
// Body: {"track": "power", "card_ids": [101, 102], "slot_any_ids": [7]}.
//
// Replaces the caller's placed ANY for the active track. card_ids are heart
// cards and slot_any_ids ranks that came with no asset (prologue_slot_anys); each
// must be the caller's and not already locked into a previously-resolved track.
// Adjusting commitments un-readies the caller (Done → false).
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
		var body commitBody
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			respondErr(w, http.StatusBadRequest, "invalid JSON")
			return
		}
		if !isDeclareableTrack(body.Track) {
			respondErr(w, http.StatusBadRequest, "invalid ranking")
			return
		}
		// Everything that reads or writes the placements runs under the game's row lock and
		// re-reads the step under it. The resolve (SetPrologueDone) takes the same lock, so a
		// commit that was queued behind the resolve finds the track already ranked and is
		// refused, where outside the lock it would have placed a rank on a track that is already
		// settled: locked in and lost. Broadcasts are held until the commit, so a refused commit
		// announces nothing.
		err := inTx(ctx, s, manager, func(tx *PlanDeps) error {
			return commitPlacementsTx(ctx, tx, gameID, player.ID, body)
		})
		if err != nil {
			respondHTTPErr(w, r, err)
			return
		}
		respond(w, http.StatusOK, map[string]any{
			"track": body.Track, "card_ids": body.CardIDs, "slot_any_ids": body.SlotAnyIDs,
		})
	}
}

// commitPlacementsTx is CommitTrackHearts's transaction: lock, re-read the step, validate every
// id, replace the player's placements on the track, announce.
func commitPlacementsTx(ctx context.Context, tx *PlanDeps, gameID, playerID int64, body commitBody) error {
	locked, err := tx.Q.LockGameForTurnEnd(ctx, gameID)
	if err != nil {
		return fmt.Errorf("could not lock the game: %w", err)
	}
	if locked.Phase != model.PhasePrologue || locked.PrologueRankingStep == nil ||
		*locked.PrologueRankingStep != declareStepFor(body.Track) {
		return httpErr(http.StatusConflict, "that ranking is not being declared now")
	}
	step := *locked.PrologueRankingStep
	slotAnys, err := validateSlotAnys(ctx, tx.Q, gameID, playerID, body.SlotAnyIDs, body.Track, step)
	if err != nil {
		return err
	}
	if err := validateHeartCards(ctx, tx.Q, gameID, playerID, body.CardIDs); err != nil {
		return err
	}
	// Reject re-committing cards already locked into a previously-resolved track (these stay in
	// the table after resolution).
	existing, err := tx.Q.ListCommittedHeartsByGame(ctx, gameID)
	if err != nil {
		return fmt.Errorf("could not load existing commitments: %w", err)
	}
	for _, ch := range existing {
		if inInt64s(body.CardIDs, ch.CardID) && ch.Track != body.Track && gamepkg.TrackResolved(ch.Track, step) {
			return httpErr(http.StatusConflict, "That ANY is already spent on a settled ranking.")
		}
	}
	if err := replaceTrackPlacements(ctx, tx.Q, gameID, playerID, body.Track, body.CardIDs,
		body.SlotAnyIDs, slotAnys.all, existing); err != nil {
		return err
	}
	broadcastEvent(tx.Manager, gameID, model.EventPrologueCommittedHeartsChg,
		model.PrologueCommittedHeartsChangedPayload{
			PlayerID: playerID, Track: body.Track, CardIDs: body.CardIDs, SlotAnyIDs: body.SlotAnyIDs,
		})
	broadcastEvent(tx.Manager, gameID, model.EventPrologueDoneChanged,
		model.PrologueDoneChangedPayload{PlayerID: playerID, Track: body.Track, Done: false})
	return nil
}

// validateHeartCards checks the heart cards a commit names: each exists in this game, is the
// caller's, and is a heart.
func validateHeartCards(ctx context.Context, q *dbgen.Queries, gameID, playerID int64, ids []int64) error {
	for _, cid := range ids {
		card, err := q.GetPlayerCardByID(ctx, cid)
		if err != nil || card.GameID != gameID {
			return httpErr(http.StatusBadRequest, "That ANY is not in this game.")
		}
		if card.PlayerID != playerID {
			return httpErr(http.StatusForbidden, "That ANY is not yours.")
		}
		if card.CardSuit != "H" {
			return httpErr(http.StatusBadRequest, "Only ANY can be spent on a ranking.")
		}
	}
	return nil
}

// replaceTrackPlacements makes cardIDs (hearts) and slotAnyIDs (no-asset ranks) the
// player's whole set on the track: whatever they had there that is not named is taken
// back, what is named is placed, and their Done on the track is cleared. The caller has
// validated every id and passes the rows it read (allSlots, existing).
func replaceTrackPlacements(
	ctx context.Context,
	q *dbgen.Queries,
	gameID, playerID int64,
	track string,
	cardIDs, slotAnyIDs []int64,
	allSlots []dbgen.PrologueSlotAny,
	existing []dbgen.ListCommittedHeartsByGameRow,
) error {
	for _, a := range allSlots {
		if a.PlayerID == playerID && a.CommittedTrack != nil && *a.CommittedTrack == track &&
			!inInt64s(slotAnyIDs, a.ID) {
			if err := q.SetPrologueSlotAnyTrack(ctx, dbgen.SetPrologueSlotAnyTrackParams{
				GameID: gameID, ID: a.ID,
			}); err != nil {
				return errors.New("could not take back that ANY")
			}
		}
	}
	for _, id := range slotAnyIDs {
		placed := track
		if err := q.SetPrologueSlotAnyTrack(ctx, dbgen.SetPrologueSlotAnyTrackParams{
			GameID: gameID, ID: id, Track: &placed,
		}); err != nil {
			return errors.New("could not spend that ANY")
		}
	}
	for _, ch := range existing {
		if ch.PlayerID == playerID && ch.Track == track && !inInt64s(cardIDs, ch.CardID) {
			if err := q.UncommitHeart(ctx, dbgen.UncommitHeartParams{
				GameID: gameID, CardID: ch.CardID,
			}); err != nil {
				return errors.New("could not take back that ANY")
			}
		}
	}
	for _, cid := range cardIDs {
		if err := q.CommitHeart(ctx, dbgen.CommitHeartParams{
			GameID: gameID, PlayerID: playerID, Track: track, CardID: cid,
		}); err != nil {
			return errors.New("could not spend that ANY")
		}
	}
	if err := q.SetTrackDone(ctx, dbgen.SetTrackDoneParams{
		GameID: gameID, PlayerID: playerID, Track: track, Done: false,
	}); err != nil {
		return errors.New("could not reset done")
	}
	return nil
}

// slotAnyCheck is every no-asset rank of the game, read once for a commit.
type slotAnyCheck struct{ all []dbgen.PrologueSlotAny }

// validateSlotAnys checks the no-asset ranks a commit names: each exists in this game,
// is the caller's, and is not locked into a track already settled. A rank that already
// sits on another, unsettled track simply moves, as a heart does.
func validateSlotAnys(
	ctx context.Context,
	q *dbgen.Queries,
	gameID, playerID int64,
	ids []int64,
	track, step string,
) (slotAnyCheck, error) {
	all, err := q.ListPrologueSlotAnysByGame(ctx, gameID)
	if err != nil {
		return slotAnyCheck{}, fmt.Errorf("could not load ranks with no asset: %w", err)
	}
	byID := make(map[int64]dbgen.PrologueSlotAny, len(all))
	for _, a := range all {
		byID[a.ID] = a
	}
	for _, id := range ids {
		a, ok := byID[id]
		if !ok {
			return slotAnyCheck{}, httpErr(http.StatusBadRequest, "That ANY is not in this game.")
		}
		if a.PlayerID != playerID {
			return slotAnyCheck{}, httpErr(http.StatusForbidden, "That ANY is not yours.")
		}
		if a.CommittedTrack != nil && *a.CommittedTrack != track && gamepkg.TrackResolved(*a.CommittedTrack, step) {
			return slotAnyCheck{}, httpErr(http.StatusConflict, "That ANY is already spent on a settled ranking.")
		}
	}
	return slotAnyCheck{all: all}, nil
}

// doneBody is the done request: the track, and whether the caller is finished with it.
type doneBody struct {
	Track string `json:"track"`
	Done  bool   `json:"done"`
}

// setDoneTx is SetPrologueDone's transaction: lock, re-read the step, record the flag, and when
// that makes everyone done, resolve the track.
func setDoneTx(ctx context.Context, tx *PlanDeps, game *dbgen.Game, playerID int64, body doneBody) error {
	locked, err := tx.Q.LockGameForTurnEnd(ctx, game.ID)
	if err != nil {
		return fmt.Errorf("could not lock the game: %w", err)
	}
	if locked.Phase != model.PhasePrologue || locked.PrologueRankingStep == nil ||
		*locked.PrologueRankingStep != declareStepFor(body.Track) {
		return httpErr(http.StatusConflict, "that ranking is not being declared now")
	}
	if err := tx.Q.SetTrackDone(ctx, dbgen.SetTrackDoneParams{
		GameID: game.ID, PlayerID: playerID, Track: body.Track, Done: body.Done,
	}); err != nil {
		return errors.New("could not save done")
	}
	broadcastEvent(tx.Manager, game.ID, model.EventPrologueDoneChanged,
		model.PrologueDoneChangedPayload{PlayerID: playerID, Track: body.Track, Done: body.Done})
	if !body.Done {
		return nil
	}
	allDone, err := allPlayersDoneForTrack(ctx, tx.Q, game.ID, body.Track)
	if err != nil || !allDone {
		return err
	}
	return resolveTrack(ctx, tx.Q, tx.Manager, game, body.Track)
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
		var body doneBody
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			respondErr(w, http.StatusBadRequest, "invalid JSON")
			return
		}
		if !isDeclareableTrack(body.Track) {
			respondErr(w, http.StatusBadRequest, "invalid ranking")
			return
		}
		// The game's row lock, taken first, makes the last two Dones queue: each then reads the
		// other's row, so exactly one sees "everyone is done" and resolves, where without it neither
		// transaction sees the other's uncommitted row and the track is never resolved. The step is
		// re-read under the lock, so a Done that was queued behind the resolve is refused, not applied
		// to the next track. Broadcasts are held until the commit.
		err := inTx(ctx, s, manager, func(tx *PlanDeps) error {
			return setDoneTx(ctx, tx, game, player.ID, body)
		})
		if err != nil {
			respondHTTPErr(w, r, err)
			return
		}
		respond(w, http.StatusOK, map[string]any{"track": body.Track, "done": body.Done})
	}
}

// resolveTrack runs the bright/grey computation on the given track,
// persists the ranking, refunds grey ranks, advances the step, and
// broadcasts events.
//
// Re-reads the game's prologue_ranking_step before doing any work so a
// concurrent SetPrologueDone request that already resolved this track
// is a no-op rather than a duplicate broadcast / persistence pass.
//
// Everyone is ranked. The players with nothing on the track are tied at
// zero and the tie ladder places them (game/prologue_ranking_ladder.go), so
// there is no step where the top player orders them (book step 6, gone).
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
	in, err := loadRankingInputs(ctx, q, game.ID)
	if err != nil {
		return err
	}

	bright, err := gamepkg.ComputeBrightHearts(track, in.Facts, in.Committed)
	if err != nil {
		return err
	}

	brightCommitted := make([]gamepkg.CommittedHeart, 0, len(in.Committed))
	var greyHearts, greySlots []int64
	for _, h := range in.Committed {
		switch {
		case h.Track != track || bright[h.PlayerID][h.Key()]:
			brightCommitted = append(brightCommitted, h)
		case h.Slot:
			greySlots = append(greySlots, h.CardID)
		default:
			greyHearts = append(greyHearts, h.CardID)
		}
	}
	ranked, err := gamepkg.ComputeTrackRankingFromCommitments(track, in.Facts, brightCommitted)
	if err != nil {
		return err
	}

	if err := persistTrackRanks(ctx, q, game.ID, track, len(in.PlayerIDs), ranked); err != nil {
		return err
	}
	if err := refundGreyRanks(ctx, q, game.ID, greyHearts, greySlots); err != nil {
		return err
	}
	if err := q.ResetTrackDone(ctx, dbgen.ResetTrackDoneParams{
		GameID: game.ID, Track: track,
	}); err != nil {
		return err
	}

	broadcastEvent(manager, game.ID, model.EventPrologueTrackRanked, model.PrologueTrackRankedPayload{
		Track: track, Ranked: ranked,
	})
	if updated, lerr := q.ListRankingsByGame(ctx, game.ID); lerr == nil {
		broadcastEvent(manager, game.ID, model.EventRankingsUpdated,
			model.RankingsUpdatedPayload{Rankings: updated})
	}

	nextStep := nextDeclareStepAfter(track)
	if nextStep == "" {
		nextStep = gamepkg.PrologueStepClosing
	}
	if err := setRankingStep(ctx, q, game.ID, nextStep); err != nil {
		return err
	}
	broadcastEvent(manager, game.ID, model.EventPrologueRankingStepChanged,
		model.PrologueRankingStepChangedPayload{Step: nextStep})
	EmitPrologueTrackRanked(ctx, q, manager, game.ID, track)
	if nextStep == gamepkg.PrologueStepClosing {
		// Ranking is over, so the ladder no longer needs to tell a card asset from a tile's:
		// the cards live with the player from here on, not the asset.
		if err := q.ClearAssetLinkedCards(ctx, game.ID); err != nil {
			return fmt.Errorf("detach card links: %w", err)
		}
		EmitPrologueClosingEntered(ctx, q, manager, game.ID)
	}
	// The track we just advanced INTO may hold no decision for anyone either
	// — the same hands that emptied this one carry over. Cascades from here.
	if isDeclareStep(nextStep) {
		return autoResolveIfNobodyCanDeclare(ctx, q, manager, game.ID)
	}
	return nil
}

// refundGreyRanks gives back the ranks a track did not need: the grey hearts' placements are
// deleted and the grey no-asset ranks lose their track, so both are in the hand again.
func refundGreyRanks(ctx context.Context, q *dbgen.Queries, gameID int64, hearts, slots []int64) error {
	if len(hearts) > 0 {
		if err := q.DeleteCommittedHeartsByCardIDs(ctx, dbgen.DeleteCommittedHeartsByCardIDsParams{
			GameID: gameID, CardIds: hearts,
		}); err != nil {
			return err
		}
	}
	if len(slots) > 0 {
		if err := q.ClearPrologueSlotAnyTracks(ctx, dbgen.ClearPrologueSlotAnyTracksParams{
			GameID: gameID, AnyIds: slots,
		}); err != nil {
			return err
		}
	}
	return nil
}

// allPlayersDoneForTrack reports whether every player has finished with
// `track`.
//
// A player with no ANY left to place never blocks: the declare step holds
// no other action for them, so a tap they have no reason to make is dead time
// in an async game (gamepkg.PlaceableAnyCount). That flag is DERIVED, never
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
	in, err := loadRankingInputs(ctx, q, gameID)
	if err != nil {
		return false, err
	}
	step := declareStepFor(track)
	for _, p := range players {
		if doneSet[p.ID] {
			continue
		}
		if gamepkg.PlaceableAnyCount(p.ID, track, step, in.Facts.Cards, in.Slots, in.Committed) == 0 {
			continue
		}
		return false, nil
	}
	return true, nil
}

// autoResolveIfNobodyCanDeclare resolves the live declare step immediately when
// no player holds ANY they could still place on it.
//
// Resolution is otherwise only ever reached through a Done POST landing in
// allPlayersDoneForTrack. 16 of the 36 prologue tiles carry no ANY at all,
// and bright hearts lock permanently at resolution while grey ones refund, so
// "nobody has one left" is an ordinary board state — most likely on esteem, the
// last track. Without this check such a step would wait forever on a POST
// nothing will ever send.
//
// Safe at any step: it no-ops unless a declare step is live, which is what lets
// its entry points (the claim that ends the last round, resolveTrack's advance, and
// the server's start-up settle) call it unconditionally. resolveTrack calls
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
		return nil // past ranking: a real decision is pending, or none
	}
	track := trackForStep(step)
	in, err := loadRankingInputs(ctx, q, gameID)
	if err != nil {
		return err
	}
	if len(in.PlayerIDs) == 0 {
		return nil
	}
	if gamepkg.AnyPlayerCanDeclare(in.PlayerIDs, track, step, in.Facts.Cards, in.Slots, in.Committed) {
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
