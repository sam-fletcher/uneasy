package handler

// handler/prologue_ranking.go — How the Prologue is ranked, and what follows it.
//
// State machine driven by games.prologue_ranking_step:
//
//   NULL (choosing, three rounds) → closing → main_event
//
// Points rank everyone (game/prologue_points.go). There is no step where players declare or
// spend anything: the claim that ends round 3 ranks all three tracks inside its own
// transaction and the game goes straight to the closing. The book's step 6, where the top
// player orders the players with nothing on a track, is gone too, so players level on a track are
// parted by whose last claim came first.
//
// The closing is a gated step (handler/prologue_closing.go) where every player must ready up —
// main characters named, extra peers created in ≤3p games — before advanceToMainEvent runs.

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

// rankingRows converts sqlc's []dbgen.Ranking to []gamepkg.RankingRow, the
// dbgen-free view the game package's ranking helpers (ShakeUpTurnOrder, ...) operate on.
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
		respondLookup(ctx, w, err, http.StatusNotFound, "table not found")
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

// ── Declaring, committed hearts and the ranking read (gone) ─────────────────

// PrologueDeclarationGone answers the three routes the points ranking removed: POST
// .../committed-hearts, POST .../done and GET .../ranking-state. Nothing is declared or spent
// any more, so there is no state to read or commit. A tab opened before the deploy still calls
// them (its reload() always reads ranking-state), and a bare 404 would reach the player as a
// JSON-parse error or the single-page fallback's page, so it gets the same plain 410 as
// place-set-asides.
func PrologueDeclarationGone() http.HandlerFunc {
	return func(w http.ResponseWriter, _ *http.Request) {
		respondErr(w, http.StatusGone, "The Prologue is ranked by points now. Reload the page.")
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
		return dbgen.Asset{}, dbgen.Marginalium{}, fmt.Errorf("could not create extra peer: %w", err)
	}
	if _, err := q.InsertExtraPeer(ctx, dbgen.InsertExtraPeerParams{
		GameID: gameID, PlayerID: playerID, TileID: choice.ID, AssetID: asset.ID,
	}); err != nil {
		return dbgen.Asset{}, dbgen.Marginalium{}, fmt.Errorf("could not record extra peer: %w", err)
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
		return dbgen.Asset{}, dbgen.Marginalium{}, fmt.Errorf("could not stamp extra peer title: %w", err)
	}
	if titleID == gamepkg.TitleMonarch {
		if err := q.EstablishThrone(ctx, gameID); err != nil {
			return dbgen.Asset{}, dbgen.Marginalium{}, fmt.Errorf("could not establish the throne: %w", err)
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
			respondHTTPErr(w, r, err)
			return
		}
		broadcastEvent(ctx,
			manager,
			gameID,
			model.EventAssetCreated,
			model.AssetPayload{Asset: assetWithMarginalia{Asset: asset, Marginalia: []dbgen.Marginalium{titleMarg}}},
		)
		EmitAssetCreated(ctx, s.Q, manager, gameID, asset, []dbgen.Marginalium{titleMarg}, nil)
		broadcastEvent(ctx, manager, gameID, model.EventPrologueExtraPeerCreated,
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

// loadPointsFacts reads everything the points read (game.PointsFacts): the table's players, the
// cards held, the slots that brought no asset, the takes, the assets held and the claims in the order
// they were made. The open round is worked out from those claims (game.OpenRoundOf).
func loadPointsFacts(ctx context.Context, q *dbgen.Queries, gameID int64) (gamepkg.PointsFacts, error) {
	players, err := q.GetPlayersByGame(ctx, gameID)
	if err != nil {
		return gamepkg.PointsFacts{}, err
	}
	facts := gamepkg.PointsFacts{}
	for _, p := range players {
		facts.Players = append(facts.Players, p.ID)
	}
	// The claims are read before the cards, so a card newer than them can only be one gained in a
	// round that is still open by these claims: it stays sealed. Read the other way round, a peer
	// could count before its round had ended. (The claim route reads under the game lock and GET
	// /prologue/cards in one REPEATABLE READ transaction, so neither sees a newer card at all; the
	// order is the second guard.)
	claims, err := q.ListPrologueClaimOrderByGame(ctx, gameID) // ordered by id: the order made
	if err != nil {
		return gamepkg.PointsFacts{}, err
	}
	for _, c := range claims {
		facts.Claims = append(facts.Claims, gamepkg.PointsClaim{PlayerID: c.PlayerID, Round: int(c.TurnNumber)})
	}
	facts.OpenRound = gamepkg.OpenRoundOf(facts.Players, facts.Claims)
	rows, err := q.ListPlayerCardsByGame(ctx, gameID)
	if err != nil {
		return gamepkg.PointsFacts{}, err
	}
	for _, r := range rows {
		if len(r.CardSuit) == 0 {
			continue
		}
		card := gamepkg.PointsCard{
			PlayerID: r.PlayerID, Suit: rune(r.CardSuit[0]), Value: r.CardValue, MovedByTake: r.MovedByTake,
		}
		if r.PeerTrack != nil {
			card.PeerTrack = *r.PeerTrack
		}
		if r.MovedRound != nil {
			card.MovedRound = int(*r.MovedRound)
		}
		facts.Cards = append(facts.Cards, card)
	}
	anys, err := q.ListPrologueSlotAnysByGame(ctx, gameID)
	if err != nil {
		return gamepkg.PointsFacts{}, err
	}
	for _, a := range anys {
		// A row with no recorded kind is from before the kind was kept (migration 079 leaves it
		// NULL): the values file prices no kind for it, so it scores nothing rather than a guess.
		kind := ""
		if a.Kind != nil {
			kind = *a.Kind
		}
		facts.Slots = append(facts.Slots, gamepkg.PointsSlot{PlayerID: a.PlayerID, Kind: kind})
	}
	takes, err := q.ListPrologueTakesByGame(ctx, gameID)
	if err != nil {
		return gamepkg.PointsFacts{}, err
	}
	for _, t := range takes {
		facts.Takes = append(facts.Takes, gamepkg.PointsTake{FromID: t.FromPlayerID})
	}
	facts.Assets, err = loadPointsAssets(ctx, q, gameID, claims)
	if err != nil {
		return gamepkg.PointsFacts{}, err
	}
	return facts, nil
}

// loadPointsAssets reads every live asset the points count: all but the main character, which
// everyone has exactly one of. The ones no card made are a tile's own, and each of those adds 7 to
// its type's track.
//
// Which ones are a tile's own comes from the claims, never from the card links: a game that main's
// server parked at a declare step had its links cleared on entering it, so the links would call every
// card-made asset a tile's own too. Each claim makes one asset of its sheet's type for the claimant,
// and a tile's own asset can't be taken, so an owner holds as many tile assets of a type as they made
// claims on sheets of that type (capped by the assets they hold). The points are the same either way: only
// the count of each type matters, so which asset is called the tile's own makes no difference.
func loadPointsAssets(
	ctx context.Context, q *dbgen.Queries, gameID int64, claims []dbgen.ListPrologueClaimOrderByGameRow,
) ([]gamepkg.PointsAsset, error) {
	rows, err := q.ListAssetsByGame(ctx, gameID)
	if err != nil {
		return nil, err
	}
	type ownerType struct {
		owner int64
		typ   string
	}
	tileLeft := map[ownerType]int{}
	for _, c := range claims {
		if typ := gamepkg.AssetTypeForSheet(c.SheetType); typ != "" {
			tileLeft[ownerType{c.PlayerID, typ}]++
		}
	}
	assets := make([]gamepkg.PointsAsset, 0, len(rows))
	for _, a := range rows {
		if a.IsMainCharacter {
			continue
		}
		key := ownerType{a.OwnerID, string(a.AssetType)}
		own := tileLeft[key] > 0
		if own {
			tileLeft[key]--
		}
		assets = append(assets, gamepkg.PointsAsset{OwnerID: a.OwnerID, Type: key.typ, CardAsset: !own})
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

// rankPrologue ranks every player on all three tracks by points, writes the rankings and each
// player's scores, and moves the game to the closing. It runs inside the transaction of the
// claim that ends round 3, under the game's row lock, so it happens once however many claims
// were in flight; the events it makes are held until that commit.
//
// The assets lose their card links here, once the points have read them: the cards live with the
// player from now on, not the asset.
func rankPrologue(ctx context.Context, q *dbgen.Queries, manager *hub.Manager, gameID int64) error {
	facts, err := loadPointsFacts(ctx, q, gameID)
	if err != nil {
		return err
	}
	// Every peer counts at the ranking, whatever the claims say (a game parked at an old ranking step).
	facts.OpenRound = gamepkg.ClosedRound
	ranked := gamepkg.RankTracks(facts)
	points := gamepkg.TrackPoints(facts)
	for _, track := range gamepkg.PointsTracks {
		if err := persistTrackRanks(ctx, q, gameID, track, len(facts.Players), ranked[track]); err != nil {
			return err
		}
		for _, id := range facts.Players {
			if err := q.SetPrologueScore(ctx, dbgen.SetPrologueScoreParams{
				GameID: gameID, PlayerID: id, Track: track, Points: int16(points[id][track]),
			}); err != nil {
				return fmt.Errorf("keep the score: %w", err)
			}
		}
		broadcastEvent(ctx, manager, gameID, model.EventPrologueTrackRanked,
			model.PrologueTrackRankedPayload{Track: track, Ranked: ranked[track]})
	}
	if updated, lerr := q.ListRankingsByGame(ctx, gameID); lerr == nil {
		broadcastEvent(
			ctx,
			manager,
			gameID,
			model.EventRankingsUpdated,
			model.RankingsUpdatedPayload{Rankings: updated},
		)
	}
	if err := setRankingStep(ctx, q, gameID, gamepkg.PrologueStepClosing); err != nil {
		return err
	}
	broadcastEvent(ctx, manager, gameID, model.EventPrologueRankingStepChanged,
		model.PrologueRankingStepChangedPayload{Step: gamepkg.PrologueStepClosing})
	for _, track := range gamepkg.PointsTracks {
		EmitPrologueTrackRanked(ctx, q, manager, gameID, track)
	}
	if err := q.ClearAssetLinkedCards(ctx, gameID); err != nil {
		return fmt.Errorf("detach card links: %w", err)
	}
	EmitPrologueClosingEntered(ctx, q, manager, gameID)
	return nil
}

// SettleParkedRankings runs once at start-up. A game parked at one of the steps the Prologue used
// to rank by (a declare step, or the book's set-aside step) has no screen left to leave it by: the
// rankings are points now, and nothing can be declared or spent. Each such game is ranked by points
// here and moved to the closing, in one transaction under the game lock like every other ranking,
// so a request landing on a game while the server starts (a rolling deploy) queues behind it.
// Its old placements are ignored: a heart it spent counts as the peer it is, and a heart with no
// track scores nothing. A game that reaches such a step on the old server after
// this has run is settled by the next start-up. Failures are returned per game; the caller logs
// them and starts anyway.
func SettleParkedRankings(ctx context.Context, s *db.Store, manager *hub.Manager) []error {
	ids, err := s.Q.ListGamesParkedAtOldRanking(ctx)
	if err != nil {
		return []error{err}
	}
	var errs []error
	for _, id := range ids {
		if err := inTx(ctx, s, manager, func(tx *PlanDeps) error {
			locked, lErr := tx.Q.LockGameForTurnEnd(ctx, id)
			if lErr != nil {
				return lErr
			}
			// Re-read under the lock: a game another request already moved on is left alone.
			step := locked.PrologueRankingStep
			if locked.Phase != model.PhasePrologue || step == nil ||
				(!strings.HasPrefix(*step, "declare_") && !strings.HasPrefix(*step, "place_set_asides_")) {
				return nil
			}
			return rankPrologue(ctx, tx.Q, tx.Manager, id)
		}); err != nil {
			errs = append(errs, fmt.Errorf("game %d: %w", id, err))
		}
	}
	return errs
}
