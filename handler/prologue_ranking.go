package handler

// handler/prologue_ranking.go — Ranking sub-flow helpers (Phase 4b).
//
// State machine driven by games.prologue_ranking_step:
//
//   declare_power → declare_knowledge → declare_esteem → closing → main_event
//
// Ranking is automatic: when every player has finished with a track (or none can act on
// it), resolveTrack ranks everyone, the players with nothing on the track included, tied at
// zero and placed by the tie ladder (game/prologue_ranking_ladder.go). The book's step 6,
// where the top player orders those players, is gone, and so is its place_set_asides_X
// step. Every player count converges on closing once ranking finishes.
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
// associated with a declare_X step, or "" otherwise.
func trackForStep(step string) string {
	switch step {
	case gamepkg.PrologueStepDeclarePower:
		return gamepkg.PrologueTrackPower
	case gamepkg.PrologueStepDeclareKnowledge:
		return gamepkg.PrologueTrackKnowledge
	case gamepkg.PrologueStepDeclareEsteem:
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
// only steps where players place ANY ranks, and so the only ones the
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

// ── Place set-asides (gone) ──────────────────────────────────────────────────

// PlaceSetAsidesGone answers POST /api/tables/{id}/prologue/place-set-asides, the route
// behind the book's step 6, which no longer exists: ranking is automatic and the players
// with nothing on a track are tied at zero. A tab left open across the deploy can still
// post here, and gets a plain 410 saying why rather than a 404 that the single-page
// fallback could dress up as a page, or a 500.
func PlaceSetAsidesGone() http.HandlerFunc {
	return func(w http.ResponseWriter, _ *http.Request) {
		respondErr(w, http.StatusGone, "Rankings are set automatically now. Reload the page.")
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

// rankingInputs is what resolving, projecting or gating a track reads: the table's
// players, the facts the ranking sorts by, every rank held that came with no asset, and
// every ANY rank placed on a track (hearts and no-asset ranks alike).
type rankingInputs struct {
	PlayerIDs []int64
	Facts     gamepkg.TrackFacts
	Slots     []gamepkg.SlotAnyRank
	Committed []gamepkg.CommittedHeart
}

// loadRankingInputs reads the game's ranking inputs. The claims give each card's and each
// ANY rank's claim a place in the order (its round and id), and each player their last
// claim of all, which is the ladder's last rung for a player with nothing on a track. The
// assets give the rungs that count them (tile assets of the track's type, and every asset
// held but the main character).
func loadRankingInputs(ctx context.Context, q *dbgen.Queries, gameID int64) (rankingInputs, error) {
	players, err := q.GetPlayersByGame(ctx, gameID)
	if err != nil {
		return rankingInputs{}, err
	}
	ids := make([]int64, len(players))
	for i, p := range players {
		ids[i] = p.ID
	}
	claims, err := q.ListPrologueClaimOrderByGame(ctx, gameID)
	if err != nil {
		return rankingInputs{}, err
	}
	keyOf := make(map[int64]gamepkg.ClaimKey, len(claims))
	byTile := make(map[[2]string]gamepkg.ClaimKey, len(claims)) // a tile is claimed once
	last := map[int64]gamepkg.ClaimKey{}
	for _, c := range claims { // ordered by id, so a player's last row is their latest
		k := gamepkg.ClaimKey{Round: c.TurnNumber, Claim: c.ID}
		keyOf[c.ID] = k
		byTile[[2]string{c.SheetType, c.TileID}] = k
		last[c.PlayerID] = k
	}
	rows, err := q.ListPlayerCardsByGame(ctx, gameID)
	if err != nil {
		return rankingInputs{}, err
	}
	cards := make([]gamepkg.PlayerCard, 0, len(rows))
	anyClaim := map[int64]gamepkg.ClaimKey{}
	for _, r := range rows {
		if len(r.CardSuit) == 0 {
			continue
		}
		if r.MovedChoiceID != nil {
			anyClaim[gamepkg.AnyRankKey(false, r.ID)] = keyOf[*r.MovedChoiceID]
		}
		card := gamepkg.PlayerCard{
			PlayerID: r.PlayerID, Suit: rune(r.CardSuit[0]), Value: r.CardValue, ByTake: r.MovedByTake,
		}
		if r.MovedChoiceID != nil {
			card.Claim = keyOf[*r.MovedChoiceID]
		}
		cards = append(cards, card)
	}
	anys, err := q.ListPrologueSlotAnysByGame(ctx, gameID)
	if err != nil {
		return rankingInputs{}, err
	}
	hearts, err := q.ListCommittedHeartsByGame(ctx, gameID)
	if err != nil {
		return rankingInputs{}, err
	}
	assets, err := loadRankingAssets(ctx, q, gameID)
	if err != nil {
		return rankingInputs{}, err
	}
	in := rankingInputs{
		PlayerIDs: ids,
		Facts: gamepkg.TrackFacts{
			PlayerIDs: ids, Cards: cards, Assets: assets, LastClaim: last, AnyClaim: anyClaim,
		},
		Slots:     make([]gamepkg.SlotAnyRank, 0, len(anys)),
		Committed: make([]gamepkg.CommittedHeart, 0, len(hearts)+len(anys)),
	}
	for _, h := range hearts {
		in.Committed = append(in.Committed, gamepkg.CommittedHeart{
			PlayerID: h.PlayerID, Track: h.Track, CardID: h.CardID,
		})
	}
	for _, a := range anys {
		in.Slots = append(in.Slots, gamepkg.SlotAnyRank{PlayerID: a.PlayerID, ID: a.ID})
		in.Facts.AnyClaim[gamepkg.AnyRankKey(true, a.ID)] = byTile[[2]string{a.SheetType, a.TileID}]
		if a.CommittedTrack != nil {
			in.Committed = append(in.Committed, gamepkg.CommittedHeart{
				PlayerID: a.PlayerID, Track: *a.CommittedTrack, CardID: a.ID, Slot: true,
			})
		}
	}
	return in, nil
}

// loadRankingAssets reads every live asset the ladder counts: all but the main character,
// which everyone has exactly one of and so never parts anyone.
func loadRankingAssets(ctx context.Context, q *dbgen.Queries, gameID int64) ([]gamepkg.AssetFact, error) {
	rows, err := q.ListAssetsByGame(ctx, gameID)
	if err != nil {
		return nil, err
	}
	assets := make([]gamepkg.AssetFact, 0, len(rows))
	for _, a := range rows {
		if a.IsMainCharacter {
			continue
		}
		assets = append(
			assets,
			gamepkg.AssetFact{OwnerID: a.OwnerID, Type: a.AssetType, CardAsset: a.LinkedCardSuit != nil},
		)
	}
	return assets, nil
}

// persistTrackRanks writes the ranking (every player, highest first) to the open slots,
// skipping dummy positions. Existing rankings for this track are cleared first.
func persistTrackRanks(
	ctx context.Context,
	q *dbgen.Queries,
	gameID int64,
	track string,
	playerCount int,
	ranked []int64,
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
	if len(ranked) > len(open) {
		return errors.New("too many players for open ranks")
	}
	for i, pid := range ranked {
		pidPtr := pid
		if err := q.UpsertRanking(ctx, dbgen.UpsertRankingParams{
			GameID: gameID, PlayerID: &pidPtr, Category: cat, Rank: open[i],
		}); err != nil {
			return fmt.Errorf("set ranking: %w", err)
		}
	}
	return fillDummyRanks(ctx, q, gameID, cat, playerCount)
}

// fillDummyRanks writes nil-player_id rows for every rank slot that's not
// already occupied — covers dummy positions for <5-player games. Called
// after the ranking is written.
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
			continue // not a dummy slot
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

// SettleParkedRankings runs once at start-up. A declare step with no decision in it for
// anyone resolves itself when it is entered, but a game parked mid-ranking across a deploy
// that changed what counts as a decision (the ranks that came with no asset joined the
// hearts, and the set-aside step went) could be left on a track nobody can act on, waiting
// for a tap that will never come. autoResolveIfNobodyCanDeclare no-ops unless that is
// exactly the state, so running it over every game parked at a declare step is safe.
// Failures are returned per game; the caller logs them and starts anyway.
func SettleParkedRankings(ctx context.Context, s *db.Store, manager *hub.Manager) []error {
	ids, err := s.Q.ListGamesAtPrologueDeclareStep(ctx)
	if err != nil {
		return []error{err}
	}
	var errs []error
	for _, id := range ids {
		if err := inTx(ctx, s, manager, func(tx *PlanDeps) error {
			// Under the game lock like every other resolve, so a request landing on a game
			// while the server starts (a rolling deploy) queues behind it, not beside it.
			if _, lErr := tx.Q.LockGameForTurnEnd(ctx, id); lErr != nil {
				return lErr
			}
			return autoResolveIfNobodyCanDeclare(ctx, tx.Q, tx.Manager, id)
		}); err != nil {
			errs = append(errs, fmt.Errorf("game %d: %w", id, err))
		}
	}
	return errs
}
