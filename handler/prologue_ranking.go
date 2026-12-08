package handler

// handler/prologue_ranking.go — Ranking sub-flow endpoints (Phase 4b).
//
// State machine driven by games.prologue_ranking_step:
//
//   declare_power → place_set_asides_power → declare_knowledge →
//   place_set_asides_knowledge → declare_esteem → place_set_asides_esteem →
//   closing → main_event
//
// place_set_asides_X is skipped automatically if a track has no set-aside
// players; track resolution (in prologue_committed_hearts.go) advances
// directly to the next declare step. Every player count converges on
// closing once ranking finishes.
//
// The main_event transition is no longer automatic on the last ranking
// action: closing is a gated step (handler/prologue_closing.go) where every
// player must ready up — main characters named, extra peers created in ≤3p
// games — before advanceToMainEvent runs.

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"strings"

	"uneasy/db"
	dbgen "uneasy/db/gen"
	gamepkg "uneasy/game"
	"uneasy/hub"
	"uneasy/model"
)

// trackForStep returns the ranking track ("power"/"knowledge"/"esteem")
// associated with a declare_X or place_set_asides_X step, or "" otherwise.
func trackForStep(step string) string {
	switch step {
	case gamepkg.PrologueStepDeclarePower, gamepkg.PrologueStepPlaceSetAsidesPower:
		return gamepkg.PrologueTrackPower
	case gamepkg.PrologueStepDeclareKnowledge, gamepkg.PrologueStepPlaceSetAsidesKnow:
		return gamepkg.PrologueTrackKnowledge
	case gamepkg.PrologueStepDeclareEsteem, gamepkg.PrologueStepPlaceSetAsidesEsteem:
		return gamepkg.PrologueTrackEsteem
	}
	return ""
}

// declareStepFor returns the declare step that puts `track` up for
// commitments.
func declareStepFor(track string) string {
	return "declare_" + track
}

// isDeclareStep reports whether `step` is one of the three declare steps — the
// only steps where players commit ANY cards, and so the only ones the
// nobody-can-act check applies to.
func isDeclareStep(step string) bool {
	track := trackForStep(step)
	return track != "" && step == declareStepFor(track)
}

// rankingRows converts sqlc's []dbgen.Ranking to []gamepkg.RankingRow, the
// dbgen-free view the game package's ranking helpers (TopOfTrackPlayer,
// ShakeUpTurnOrder, ...) operate on.
func rankingRows(rankings []dbgen.Ranking) []gamepkg.RankingRow {
	rows := make([]gamepkg.RankingRow, 0, len(rankings))
	for _, rk := range rankings {
		rows = append(rows, gamepkg.RankingRow{PlayerID: rk.PlayerID, Category: string(rk.Category), Rank: rk.Rank})
	}
	return rows
}

// modelCategoryForTrack converts a track string to the model.RankingCategory
// used by the rankings table.
func modelCategoryForTrack(track string) model.RankingCategory {
	switch track {
	case gamepkg.PrologueTrackPower:
		return model.CategoryPower
	case gamepkg.PrologueTrackKnowledge:
		return model.CategoryKnowledge
	case gamepkg.PrologueTrackEsteem:
		return model.CategoryEsteem
	}
	return ""
}

// nextDeclareStepAfter returns the next declare step after finishing track,
// or "" if there is no next track (i.e. esteem was the last).
func nextDeclareStepAfter(track string) string {
	switch track {
	case gamepkg.PrologueTrackPower:
		return gamepkg.PrologueStepDeclareKnowledge
	case gamepkg.PrologueTrackKnowledge:
		return gamepkg.PrologueStepDeclareEsteem
	}
	return ""
}

func placeSetAsidesStepFor(track string) string {
	switch track {
	case gamepkg.PrologueTrackPower:
		return gamepkg.PrologueStepPlaceSetAsidesPower
	case gamepkg.PrologueTrackKnowledge:
		return gamepkg.PrologueStepPlaceSetAsidesKnow
	case gamepkg.PrologueTrackEsteem:
		return gamepkg.PrologueStepPlaceSetAsidesEsteem
	}
	return ""
}

// requirePrologueStep writes 409 and returns false unless the game is in the
// prologue phase at the expected ranking step.
func requirePrologueStep(w http.ResponseWriter, game *dbgen.Game, want string) bool {
	if game.Phase != model.PhasePrologue {
		respondErr(w, http.StatusConflict, "game is not in the prologue phase")
		return false
	}
	if game.PrologueRankingStep == nil || *game.PrologueRankingStep != want {
		respondErr(w, http.StatusConflict, "wrong ranking step")
		return false
	}
	return true
}

// loadGameForPrologue loads the game and returns nil on error (response
// already written).
func loadGameForPrologue(w http.ResponseWriter, ctx context.Context, q *dbgen.Queries, gameID int64) *dbgen.Game {
	game, err := q.GetGameByID(ctx, gameID)
	if err != nil {
		respondErr(w, http.StatusNotFound, "table not found")
		return nil
	}
	return &game
}

// ── Place set-asides ─────────────────────────────────────────────────────────

// PlaceSetAsides handles POST /api/games/{id}/prologue/place-set-asides.
//
// Body: {"ordering": [player_id, ...]}.
//
// Caller must be the top-ranked player on the current track. The ordering must
// be a permutation of the set-aside players (those not yet given a
// rankings.rank for this track). Server appends them to the rankings, then
// advances to the next declare step (or closing, once esteem is done).
//
//nolint:gocognit,gocyclo,cyclop,funlen // place set-asides validates auth, permutation, and advances the step machine
func PlaceSetAsides(s *db.Store, manager *hub.Manager) http.HandlerFunc {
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
		track := trackForStep(*game.PrologueRankingStep)
		if track == "" || *game.PrologueRankingStep != placeSetAsidesStepFor(track) {
			respondErr(w, http.StatusConflict, "not currently placing set-asides")
			return
		}

		// Caller must be the player at the top of this track. Per PROLOGUE_RULES
		// step 6, "the player at the top of each track adds the set-aside players"
		// — that's the highest-status *real* player, i.e. the non-dummy ranking
		// with the lowest rank number. We can't assume rank 1: in 2–3 player games
		// dummy tokens occupy rank 1 (see gamepkg.DummyRanks), so the top
		// player there sits at rank 2.
		rankings, err := s.Q.ListRankingsByGame(ctx, gameID)
		if err != nil {
			respondInternalErr(w, r, "could not load rankings", err)
			return
		}
		cat := modelCategoryForTrack(track)
		topPlayer := gamepkg.TopOfTrackPlayer(rankingRows(rankings), string(cat))
		if topPlayer == nil || *topPlayer != player.ID {
			respondErr(w, http.StatusForbidden, "only the top-ranked player in this ranking can place set-asides")
			return
		}

		// Set-asides = players in this game with no ranking on this track.
		players, err := s.Q.GetPlayersByGame(ctx, gameID)
		if err != nil {
			respondInternalErr(w, r, "could not load players", err)
			return
		}
		ranked := map[int64]bool{}
		for _, rk := range rankings {
			if rk.Category == cat && rk.PlayerID != nil {
				ranked[*rk.PlayerID] = true
			}
		}
		expected := []int64{}
		for _, p := range players {
			if !ranked[p.ID] {
				expected = append(expected, p.ID)
			}
		}

		var body struct {
			Ordering []int64 `json:"ordering"`
		}
		if err = json.NewDecoder(r.Body).Decode(&body); err != nil {
			respondErr(w, http.StatusBadRequest, "invalid JSON")
			return
		}
		if !isPermutation(body.Ordering, expected) {
			respondErr(w, http.StatusBadRequest, "ordering must be a permutation of the set-aside players")
			return
		}

		// Find which open ranks remain unassigned for this track.
		taken := map[int16]bool{}
		for _, rk := range rankings {
			if rk.Category == cat {
				taken[rk.Rank] = true
			}
		}
		open := []int16{}
		for _, rank := range gamepkg.OpenRanks(len(players)) {
			if !taken[rank] {
				open = append(open, rank)
			}
		}
		if len(open) != len(body.Ordering) {
			respondErr(w, http.StatusInternalServerError, "rank slot count mismatch")
			return
		}
		for i, pid := range body.Ordering {
			pidPtr := pid
			err = s.Q.UpsertRanking(ctx, dbgen.UpsertRankingParams{
				GameID: gameID, PlayerID: &pidPtr, Category: cat, Rank: open[i],
			})
			if err != nil {
				respondInternalErr(w, r, "could not set ranking", err)
				return
			}
		}

		// Insert dummy rows for any rank slot still empty (only happens
		// if the auto-ranked + set-aside count is still less than open
		// slots, which shouldn't, but kept here for safety).
		if err = fillDummyRanks(ctx, s.Q, gameID, cat, len(players)); err != nil {
			respondErr(w, http.StatusInternalServerError, err.Error())
			return
		}

		// Build the final ordering for broadcast.
		updated, _ := s.Q.ListRankingsByGame(ctx, gameID)
		final := make([]int64, 0, 5)
		for r := int16(1); r <= 5; r++ {
			for _, rk := range updated {
				if rk.Category == cat && rk.Rank == r && rk.PlayerID != nil {
					final = append(final, *rk.PlayerID)
				}
			}
		}
		broadcastEvent(manager, gameID, model.EventPrologueSetAsidesPlaced, model.PrologueSetAsidesPlacedPayload{
			Track: track, Ranked: final,
		})
		broadcastEvent(manager, gameID, model.EventRankingsUpdated, model.RankingsUpdatedPayload{Rankings: updated})
		EmitPrologueTrackRanked(ctx, s.Q, manager, gameID, track)

		// Advance step.
		nextStep := nextDeclareStepAfter(track)
		if nextStep == "" {
			nextStep = gamepkg.PrologueStepClosing
		}
		if err = setRankingStep(ctx, s.Q, gameID, nextStep); err != nil {
			respondErr(w, http.StatusInternalServerError, err.Error())
			return
		}
		broadcastEvent(manager, gameID, model.EventPrologueRankingStepChanged,
			model.PrologueRankingStepChangedPayload{Step: nextStep})
		if nextStep == gamepkg.PrologueStepClosing {
			EmitPrologueClosingEntered(ctx, s.Q, manager, gameID)
		}
		// The third way into a declare step, alongside enterPrologueRanking and
		// resolveTrack's own advance: it too can land on a track nobody can act
		// on, and would then wait forever for a Done that never comes.
		if err = autoResolveIfNobodyCanDeclare(ctx, s.Q, manager, gameID); err != nil {
			respondInternalErr(w, r, "could not settle a ranking no one can play", err)
			return
		}
		// Re-read rather than report `nextStep`: the check above may have run
		// the game on several steps further.
		if fresh, fErr := s.Q.GetGameByID(ctx, gameID); fErr == nil && fresh.PrologueRankingStep != nil {
			nextStep = *fresh.PrologueRankingStep
		}

		respond(w, http.StatusOK, map[string]any{"track": track, "next_step": nextStep})
	}
}

// ── Extra peers (≤3 players) ─────────────────────────────────────────────────

// insertExtraPeerWithTitle creates the extra peer, records the extra-peer claim,
// and stamps the claimed title on a marginalia of the peer (ADR-007). The title
// lives on the marginalia so currentMonarch — which reads marginalia.title
// across all assets, not just main characters — can find an extra-peer
// monarch/heir in ≤3-player games. Claiming the monarch title trips the
// throne_established gate. Runs inside the caller's transaction.
//
// titleText is the player's freeform wording for that marginalia — the same
// split applyClaimTitle uses for the Shake-Up claim (the text is the player's,
// the title id is the immutable role). Empty falls back to the title's display
// name, which is what every extra peer carried before the wording was
// authorable.
func insertExtraPeerWithTitle(
	ctx context.Context,
	q *dbgen.Queries,
	gameID, playerID int64,
	choice *gamepkg.PrologueChoice, peerText, titleText string,
) (dbgen.Asset, dbgen.Marginalium, error) {
	asset, err := q.CreateAsset(ctx, dbgen.CreateAssetParams{
		GameID:    gameID,
		OwnerID:   playerID,
		CreatorID: playerID,
		AssetType: model.AssetPeer,
		Name:      peerText,
	})
	if err != nil {
		return dbgen.Asset{}, dbgen.Marginalium{}, errors.New("could not create extra peer")
	}
	if _, err := q.InsertExtraPeer(ctx, dbgen.InsertExtraPeerParams{
		GameID: gameID, PlayerID: playerID, TileID: choice.ID, AssetID: asset.ID,
	}); err != nil {
		return dbgen.Asset{}, dbgen.Marginalium{}, errors.New("could not record extra peer")
	}
	titleID := choice.ID
	text := choice.Name
	if strings.TrimSpace(titleText) != "" {
		text = strings.TrimSpace(titleText)
	}
	marg, err := q.CreateTitleMarginalia(ctx, dbgen.CreateTitleMarginaliaParams{
		AssetID:  asset.ID,
		Position: 1,
		Text:     text,
		Title:    &titleID,
	})
	if err != nil {
		return dbgen.Asset{}, dbgen.Marginalium{}, errors.New("could not stamp extra peer title")
	}
	if titleID == gamepkg.TitleMonarch {
		if err := q.EstablishThrone(ctx, gameID); err != nil {
			return dbgen.Asset{}, dbgen.Marginalium{}, errors.New("could not establish the throne")
		}
	}
	return asset, marg, nil
}

// extraPeerClaimAvailable reports whether playerID may still claim titleID as
// their extra peer: one extra peer per player, and one claim per title across
// both the choosing-phase and extra-peer flows. Writes the 409 (or 500) and
// returns false when not. These are pre-transaction reads — the durable
// guarantees are the extra_peers table's own constraints.
func extraPeerClaimAvailable(
	w http.ResponseWriter,
	r *http.Request,
	q *dbgen.Queries,
	gameID, playerID int64,
	titleID string,
) bool {
	ctx := r.Context()
	alreadyDone, err := q.ExtraPeerExistsForPlayer(ctx, dbgen.ExtraPeerExistsForPlayerParams{
		GameID: gameID, PlayerID: playerID,
	})
	if err != nil {
		respondInternalErr(w, r, "could not check player status", err)
		return false
	}
	if alreadyDone {
		respondErr(w, http.StatusConflict, "you have already created your extra peer")
		return false
	}
	choosingClaimed, err := q.PrologueChoiceClaimed(ctx, dbgen.PrologueChoiceClaimedParams{
		GameID: gameID, SheetType: gamepkg.PrologueSheetTitles, TileID: titleID,
	})
	if err != nil {
		respondInternalErr(w, r, "could not check title status", err)
		return false
	}
	extraClaimed, err := q.ExtraPeerTitleClaimed(ctx, dbgen.ExtraPeerTitleClaimedParams{
		GameID: gameID, TileID: titleID,
	})
	if err != nil {
		respondInternalErr(w, r, "could not check title status", err)
		return false
	}
	if choosingClaimed || extraClaimed {
		respondErr(w, http.StatusConflict, "title is already claimed")
		return false
	}
	return true
}

// CreateExtraPeer handles POST /api/games/{id}/prologue/extra-peer.
//
// Body: {"tile_id": "...", "peer_text": "...", "title_text": "..."}. tile_id is the
// title's fixed tile id (game.PrologueChoice.ID on the titles sheet); required.
// Creates one additional peer asset for the caller under an unused title from
// the titles sheet: peer_text is the peer's name, title_text the wording of
// the title marginalia the peer is stamped with (optional; defaults to the
// title's display name). Each player may create exactly one extra peer; each
// title may only be claimed once (across both the choosing-phase and
// extra-peer flows). Available only during the closing step, and only in games
// of 3 or fewer players (the closing checklist's "create an extra peer" item).
func CreateExtraPeer(s *db.Store, manager *hub.Manager) http.HandlerFunc {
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
		if !requirePrologueStep(w, game, gamepkg.PrologueStepClosing) {
			return
		}
		players, err := s.Q.GetPlayersByGame(ctx, gameID)
		if err != nil {
			respondInternalErr(w, r, "could not load players", err)
			return
		}
		if len(players) > 3 {
			respondErr(w, http.StatusConflict, "extra peers are only created in games of 3 or fewer players")
			return
		}

		var body struct {
			TileID    string `json:"tile_id"`
			PeerText  string `json:"peer_text"`
			TitleText string `json:"title_text"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			respondErr(w, http.StatusBadRequest, "invalid JSON")
			return
		}
		peerText, ok := textField(w, "peer_text", body.PeerText, maxAssetNameLen)
		if !ok {
			return
		}
		body.PeerText = peerText
		// A marginalia, so it takes the marginalia cap — not the name cap the
		// peer's own text is held to.
		titleText, ok := textField(w, "title_text", body.TitleText, maxMarginaliaLen)
		if !ok {
			return
		}
		body.TitleText = titleText
		if body.PeerText == "" {
			respondErr(w, http.StatusBadRequest, "peer_text is required")
			return
		}
		if body.TileID == "" {
			respondErr(w, http.StatusBadRequest, "tile_id is required")
			return
		}
		choice := gamepkg.FindPrologueChoiceByID(gamepkg.PrologueSheetTitles, body.TileID)
		if choice == nil {
			respondErr(w, http.StatusBadRequest, "unknown title")
			return
		}
		if !extraPeerClaimAvailable(w, r, s.Q, gameID, player.ID, choice.ID) {
			return
		}

		var asset dbgen.Asset
		var titleMarg dbgen.Marginalium
		err = s.InTx(ctx, func(q *dbgen.Queries) error {
			var iErr error
			asset, titleMarg, iErr = insertExtraPeerWithTitle(
				ctx,
				q,
				gameID,
				player.ID,
				choice,
				body.PeerText,
				body.TitleText,
			)
			return iErr
		})
		if err != nil {
			respondErr(w, http.StatusInternalServerError, err.Error())
			return
		}
		broadcastEvent(
			manager,
			gameID,
			model.EventAssetCreated,
			model.AssetPayload{Asset: assetWithMarginalia{Asset: asset, Marginalia: []dbgen.Marginalium{titleMarg}}},
		)
		EmitAssetCreated(ctx, s.Q, manager, gameID, asset, []dbgen.Marginalium{titleMarg}, nil)
		broadcastEvent(manager, gameID, model.EventPrologueExtraPeerCreated,
			model.PrologueExtraPeerCreatedPayload{
				PlayerID: player.ID, TileID: choice.ID, AssetID: asset.ID,
			})

		// Creating the last missing extra peer can complete the all-ready
		// condition (everyone else already readied up) — run the same
		// all-ready check the closing-ready endpoint uses.
		if err := maybeAdvanceFromClosing(ctx, s.Q, manager, gameID); err != nil {
			respondInternalErr(w, r, "could not advance to main event", err)
			return
		}

		respond(w, http.StatusOK, map[string]any{
			"asset": assetWithMarginalia{Asset: asset, Marginalia: []dbgen.Marginalium{titleMarg}},
		})
	}
}

// ── Helpers ──────────────────────────────────────────────────────────────────

func loadPrologueCards(ctx context.Context, q *dbgen.Queries, gameID int64) ([]gamepkg.PlayerCard, error) {
	rows, err := q.ListPlayerCardsByGame(ctx, gameID)
	if err != nil {
		return nil, err
	}
	out := make([]gamepkg.PlayerCard, 0, len(rows))
	for _, r := range rows {
		if len(r.CardSuit) == 0 {
			continue
		}
		out = append(out, gamepkg.PlayerCard{
			PlayerID: r.PlayerID,
			Suit:     rune(r.CardSuit[0]),
			Value:    r.CardValue,
		})
	}
	return out, nil
}

// persistTrackRanks writes auto-ranked players to the open slots (skipping
// dummy positions). If setAside is non-nil, it's appended after the
// auto-ranked portion. Existing rankings for this track are cleared first.
func persistTrackRanks(
	ctx context.Context,
	q *dbgen.Queries,
	gameID int64,
	track string,
	playerCount int,
	autoRanked, setAside []int64,
) error {
	cat := modelCategoryForTrack(track)
	// Clear existing track rankings before writing — easier than reasoning
	// about partial upserts and the only "track-only" cleanup we need.
	if err := q.DeleteRankingsByCategory(ctx, dbgen.DeleteRankingsByCategoryParams{
		GameID: gameID, Category: cat,
	}); err != nil {
		return fmt.Errorf("clear ranking: %w", err)
	}

	open := gamepkg.OpenRanks(playerCount)
	all := append([]int64(nil), autoRanked...)
	all = append(all, setAside...)
	if len(all) > len(open) {
		return errors.New("too many players for open ranks")
	}
	for i, pid := range all {
		pidPtr := pid
		if err := q.UpsertRanking(ctx, dbgen.UpsertRankingParams{
			GameID: gameID, PlayerID: &pidPtr, Category: cat, Rank: open[i],
		}); err != nil {
			return fmt.Errorf("set ranking: %w", err)
		}
	}
	if err := fillDummyRanks(ctx, q, gameID, cat, playerCount); err != nil {
		return err
	}
	return nil
}

// fillDummyRanks writes nil-player_id rows for every rank slot that's not
// already occupied — covers dummy positions for <5-player games. Called
// after the auto-ranked + set-aside writes are done.
func fillDummyRanks(
	ctx context.Context,
	q *dbgen.Queries,
	gameID int64,
	cat model.RankingCategory,
	playerCount int,
) error {
	rankings, err := q.ListRankingsByGame(ctx, gameID)
	if err != nil {
		return fmt.Errorf("load rankings: %w", err)
	}
	taken := map[int16]bool{}
	for _, rk := range rankings {
		if rk.Category == cat {
			taken[rk.Rank] = true
		}
	}
	dummies := gamepkg.DummyRanks(playerCount)
	for r := int16(1); r <= 5; r++ {
		if taken[r] {
			continue
		}
		if !slices.Contains(dummies, r) {
			continue // not a dummy slot, leave empty (caller fills with set-asides)
		}
		err = q.UpsertRanking(ctx, dbgen.UpsertRankingParams{
			GameID: gameID, PlayerID: nil, Category: cat, Rank: r,
		})
		if err != nil {
			return fmt.Errorf("set dummy ranking: %w", err)
		}
	}
	return nil
}

// setRankingStep writes step (or NULL if step == "") to
// games.prologue_ranking_step.
func setRankingStep(ctx context.Context, q *dbgen.Queries, gameID int64, step string) error {
	var ptr *string
	if step != "" {
		ptr = &step
	}
	err := q.SetPrologueRankingStep(ctx, dbgen.SetPrologueRankingStepParams{
		ID: gameID, PrologueRankingStep: ptr,
	})
	if err != nil {
		return fmt.Errorf("set ranking step: %w", err)
	}
	return nil
}

// isPermutation returns true when xs is a reordering of ys (same multiset).
func isPermutation(xs, ys []int64) bool {
	if len(xs) != len(ys) {
		return false
	}
	count := map[int64]int{}
	for _, v := range ys {
		count[v]++
	}
	for _, v := range xs {
		count[v]--
		if count[v] < 0 {
			return false
		}
	}
	return true
}
