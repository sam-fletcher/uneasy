//go:build integration

// handler/prologue_points_integration_test.go — the Prologue ranked by points (RULINGS, "Points
// replace the ANY bidding"). The claim that ends round 3 ranks all three tracks inside its own
// transaction, with no player input, and the game goes straight to the closing: no step where
// anyone declares or spends. These drive the real claim route; the rules themselves are pinned,
// player count by player count, by the case table in game/prologue_points_test.go.

package handler

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"uneasy/db"
	dbgen "uneasy/db/gen"
	gamepkg "uneasy/game"
	"uneasy/hub"
	"uneasy/model"
)

func tileByID(t *testing.T, sheet, id string) sheetTile {
	t.Helper()
	tile := gamepkg.FindPrologueChoiceByID(sheet, id)
	require.NotNilf(t, tile, "no tile %s on %s", id, sheet)
	return sheetTile{sheet: sheet, tile: *tile}
}

func hailing(t *testing.T, id string) sheetTile {
	return tileByID(t, gamepkg.PrologueSheetHailingFrom, id)
}
func titles(t *testing.T, id string) sheetTile { return tileByID(t, gamepkg.PrologueSheetTitles, id) }

func countSystemPosts(t *testing.T, q *dbgen.Queries, gameID int64, code string) int {
	t.Helper()
	posts, err := q.ListGamePosts(context.Background(), gameID)
	require.NoError(t, err)
	n := 0
	for _, p := range posts {
		if p.SystemCode != nil && *p.SystemCode == code {
			n++
		}
	}
	return n
}

func rankingStep(t *testing.T, q *dbgen.Queries, gameID int64) string {
	t.Helper()
	game, err := q.GetGameByID(context.Background(), gameID)
	require.NoError(t, err)
	if game.PrologueRankingStep == nil {
		return ""
	}
	return *game.PrologueRankingStep
}

// rankAt returns the player at `rank` on a track, or nil for a dummy slot.
func rankAt(t *testing.T, q *dbgen.Queries, gameID int64, cat model.RankingCategory, rank int16) *int64 {
	t.Helper()
	rankings, err := q.ListRankingsByGame(context.Background(), gameID)
	require.NoError(t, err)
	for _, rk := range rankings {
		if rk.Category == cat && rk.Rank == rank {
			return rk.PlayerID
		}
	}
	t.Fatalf("no ranking row for %s rank %d", cat, rank)
	return nil
}

// getClosingState reads GET /prologue/closing-state as a player.
func getClosingState(
	t *testing.T, q *dbgen.Queries, store *db.Store, gameID int64, p dbgen.Player,
) PrologueClosingState {
	t.Helper()
	router := mountedRouter(store, hub.NewManager())
	path := fmt.Sprintf("/api/tables/%d/prologue/closing-state", gameID)
	req := httptest.NewRequest(http.MethodGet, path, nil)
	req.AddCookie(&http.Cookie{Name: "player_token", Value: sessionCookie(t, q, p)})
	rec := httptest.NewRecorder()
	serveGuarded(t, router, rec, req)
	require.Equalf(t, http.StatusOK, rec.Code, "%s", rec.Body.String())
	var out PrologueClosingState
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &out))
	return out
}

// The last claim of the last round computes the rankings, once, with no player input. Two claims
// that both look last arrive together: the one that commits second sees everyone done and ranks;
// the other must not rank again. The rankings, the three "track ranked" lines and the
// announcements each happen exactly once, in 40 games, because the race is timing.
func TestRanking_TheLastClaimComputesTheRankingsOnce(t *testing.T) {
	last := []gamepkg.PrologueChoice{hailing(t, "woods").tile, hailing(t, "plains").tile}
	var seeded []gamepkg.PrologueChoice
	for _, tile := range hailingTiles() {
		if len(seeded) < 4 && tile.ID != last[0].ID && tile.ID != last[1].ID {
			seeded = append(seeded, tile)
		}
	}
	for i := range 40 {
		t.Run(fmt.Sprintf("game %d", i), func(t *testing.T) {
			h := newRoundsHarness(t, 2)
			h.seedClaim(0, 1, seeded[0].ID)
			h.seedClaim(1, 1, seeded[1].ID)
			h.seedClaim(0, 2, seeded[2].ID)
			h.seedClaim(1, 2, seeded[3].ID)
			h.events()

			results := h.claimTogether(pair(0, last[0]), pair(1, last[1]))
			for _, r := range results {
				require.Equal(t, http.StatusOK, r.code, r.body)
			}

			assert.Equal(t, gamepkg.PrologueStepClosing, rankingStep(t, h.q, h.game.ID),
				"the points ranked every track inside the claim, and the game went straight to the closing")
			rankings, err := h.q.ListRankingsByGame(context.Background(), h.game.ID)
			require.NoError(t, err)
			assert.Len(t, rankings, 15, "five slots on each of three tracks, written once")
			scores, err := h.q.ListPrologueScoresByGame(context.Background(), h.game.ID)
			require.NoError(t, err)
			assert.Len(t, scores, 6, "two players' points on three tracks, kept once")
			assert.Equal(t, 3, countSystemPosts(t, h.q, h.game.ID, "prologue.track_ranked"))
			assert.Equal(t, 1, countSystemPosts(t, h.q, h.game.ID, "prologue.closing_entered"))

			evs := h.events()
			ranked := payloadsOf[model.PrologueTrackRankedPayload](t, evs, model.EventPrologueTrackRanked)
			assert.Len(t, ranked, 3, "each track is announced once")
			for _, r := range ranked {
				assert.Len(t, r.Ranked, 2, "every player is ranked")
			}
			closings := 0
			for _, st := range payloadsOf[model.PrologueRankingStepChangedPayload](t, evs, model.EventPrologueRankingStepChanged) {
				if st.Step == gamepkg.PrologueStepClosing {
					closings++
				}
			}
			assert.Equal(t, 1, closings)
		})
	}
}

// The ranking is the claim's own work, in its own transaction: nothing is ranked before the last
// claim, and the last one ranks all three tracks.
func TestRanking_RankedInsideTheClaimsTransaction(t *testing.T) {
	h := newRoundsHarness(t, 2)
	for i, id := range []string{"woods", "mountains"} {
		h.seedClaim(0, int16(i+1), id)
	}
	for i, id := range []string{"desert", "cliffs"} {
		h.seedClaim(1, int16(i+1), id)
	}
	h.events()
	h.expectOK(pair(0, hailing(t, "plains").tile))
	assert.Equal(t, 0, countSystemPosts(t, h.q, h.game.ID, "prologue.track_ranked"), "the round is not over yet")
	assert.Empty(t, rankingStep(t, h.q, h.game.ID), "the choosing is still open")
	h.expectOK(pair(1, hailing(t, "frozen_lands").tile))
	assert.Equal(t, 3, countSystemPosts(t, h.q, h.game.ID, "prologue.track_ranked"))
}

// Piece 3's marginalia cap lifts when the rounds end, which the game signals by a ranking step.
// The step is "closing", not NULL, so everything that reads "a ranking step is set" as "the
// choosing is over" (the cap, the client's round, the closing gate's guard, the profile title) still does.
func TestRanking_TheChoosingIsOverOnceTheLastClaimRanks(t *testing.T) {
	card, a1, _, _, _ := aCardOnFourTiles(t)
	h := newRoundsHarness(t, 2)
	h.expectOK(req(0, a1))
	asset := h.cardAsset(card)
	h.finishRound()                              // round 1 done
	h.finishRound(0)                             // bob's round 2 claim
	h.expectOK(req(0, h.unclaimedHailingTile())) // alice's: round 2 done, both are on round 3
	round, _, _ := h.state()
	require.Equal(t, 3, round)
	require.Equal(t, http.StatusCreated, h.addNote(0, asset.ID, "one").code)
	require.Equal(t, http.StatusCreated, h.addNote(0, asset.ID, "two").code)
	require.Equal(t, http.StatusCreated, h.addNote(0, asset.ID, "three").code, "round 3 allows a third")
	require.Equal(t, http.StatusConflict, h.addNote(0, asset.ID, "four").code, "and not a fourth, yet")

	h.finishRound() // the last claims of the last round
	game, err := h.q.GetGameByID(context.Background(), h.game.ID)
	require.NoError(t, err)
	require.NotNil(t, game.PrologueRankingStep, "a ranking step is set the moment the choosing ends")
	assert.False(t, prologueChoosingOpen(&game), "so the choosing is over")
	assert.Equal(t, http.StatusCreated, h.addNote(0, asset.ID, "four").code, "and the cap lifts to four")
}

// A whole Prologue, claimed through the real route, scored by hand. Two players, so rank slots 2
// and 4 are open and alice, first in round 3, pays no lateness while bob pays 10.
//
//	round 1  alice: Monarch (C K, D K)            bob: General (C Q, C J)
//	round 2  alice: Plains (S Q, S J)             bob: Woods (D A, D Q)
//	round 3  alice: Cliffs (D J, S K)             bob: Seaside (H J, H A), both serving Power
//
// Alice: Power K + two holdings' own value; Knowledge K + J; Esteem Q + J + K + the title's own value
// (card faces from the values file). Bob: Power Q + J + two holdings' own value + the peers' J and A faces,
// less his lateness; Knowledge A + Q, less it; Esteem the title's own value, less it. Every number is read
// from the values file, so a retune does not edit this test. At the shipped values Power ranks bob first,
// and Knowledge and Esteem rank alice first.
func TestRanking_AWholePrologueScoredByHand(t *testing.T) {
	h := newRoundsHarness(t, 2)
	h.expectOK(req(0, titles(t, "monarch")))
	h.expectOK(req(1, titles(t, "general")))
	h.expectOK(req(0, hailing(t, "plains")))
	h.expectOK(req(1, hailing(t, "woods")))
	h.expectOK(req(0, hailing(t, "cliffs")))
	h.expectOK(req(1, hailing(t, "seaside")))

	assert.Equal(t, gamepkg.PrologueStepClosing, rankingStep(t, h.q, h.game.ID), "round 3 ends straight in the closing")
	alice, bob := h.players[0].ID, h.players[1].ID
	store := db.NewStore(h.pool)
	state := getClosingState(t, h.q, store, h.game.ID, h.players[0])
	got := map[[2]any]int{}
	for _, s := range state.Scores {
		got[[2]any{s.PlayerID, s.Track}] = s.Points
	}
	v := gamepkg.Values
	late := v.Lateness(1, 2) // bob claimed second in round 3, alice first
	assert.Equal(t, map[[2]any]int{
		{alice, "power"}:     v.CardFace["K"] + 2*v.OwnAsset,
		{alice, "knowledge"}: v.CardFace["K"] + v.CardFace["J"],
		{alice, "esteem"}:    v.CardFace["Q"] + v.CardFace["J"] + v.CardFace["K"] + v.OwnAsset,
		{bob, "power"}: v.CardFace["Q"] + v.CardFace["J"] + 2*v.OwnAsset + v.PeerFace["J"] + v.PeerFace["A"] -
			late,
		{bob, "knowledge"}: v.CardFace["A"] + v.CardFace["Q"] - late,
		{bob, "esteem"}:    v.OwnAsset - late,
	}, got)

	// Two players: slots 2 and 4 are open (dummies on 1, 3 and 5).
	assert.Equal(t, &bob, rankAt(t, h.q, h.game.ID, model.CategoryPower, 2))
	assert.Equal(t, &alice, rankAt(t, h.q, h.game.ID, model.CategoryPower, 4))
	assert.Equal(t, &alice, rankAt(t, h.q, h.game.ID, model.CategoryKnowledge, 2))
	assert.Equal(t, &alice, rankAt(t, h.q, h.game.ID, model.CategoryEsteem, 2))
	assert.Nil(t, rankAt(t, h.q, h.game.ID, model.CategoryPower, 1), "a dummy holds rank 1")

	// The cards live with the player from here on, not the asset.
	rows, err := h.q.ListAssetsByGame(context.Background(), h.game.ID)
	require.NoError(t, err)
	for _, a := range rows {
		assert.Nil(t, a.LinkedCardSuit, "once ranking is over the card links are cleared")
	}
}

// Monarch succession (ADR-007) reads the title, never the ranking, while a throne is established;
// when none is, the fallback reads power rank 1 from the persisted rankings. Both are read here from
// a game ranked by points.
//
// Throne established: alice claims the monarch, bob the general (two clubs to her one), so bob tops
// Power and alice reigns. currentMonarch must name alice, whatever the ranking.
func TestRanking_ThePersistedRankingFeedsTheSuccessionFallbackAndNotTheMonarch(t *testing.T) {
	h := newRoundsHarness(t, 2)
	h.expectOK(req(0, titles(t, "monarch")))
	h.expectOK(req(1, titles(t, "general")))
	h.expectOK(req(0, hailing(t, "plains")))
	h.expectOK(req(1, hailing(t, "woods")))
	h.expectOK(req(0, hailing(t, "cliffs")))
	h.expectOK(req(1, hailing(t, "seaside")))

	ctx := context.Background()
	alice, bob := h.players[0].ID, h.players[1].ID
	_, owner, ok, err := currentMonarch(ctx, h.q, h.game.ID)
	require.NoError(t, err)
	require.True(t, ok, "the throne was established by the monarch title")
	assert.Equal(t, alice, owner, "the monarch is the title's holder, not Power rank 1")

	// The fallback a vacant throne uses: the council member best on the persisted Power track.
	best, err := pdHighestPowerMember(ctx, h.q, h.game.ID, []int64{alice, bob})
	require.NoError(t, err)
	assert.Equal(t, bob, best, "power rank 1 as ranked by points")
	rank, err := playerRankInCategory(ctx, h.q, h.game.ID, bob, model.CategoryPower)
	require.NoError(t, err)
	assert.Equal(t, int16(2), rank)
}

// No throne: nobody claimed a throne-line title, so currentMonarch says "no monarch" and the
// fallback seats whoever the ranking put first on Power.
func TestRanking_NoThroneFallsBackToTheRankedPowerTrack(t *testing.T) {
	h := newRoundsHarness(t, 2)
	h.expectOK(req(0, titles(t, "paramour")))
	h.expectOK(req(1, titles(t, "claimant")))
	h.expectOK(req(0, hailing(t, "plains")))
	h.expectOK(req(1, hailing(t, "mountains")))
	h.expectOK(req(0, hailing(t, "cliffs")))
	h.expectOK(req(1, hailing(t, "frozen_lands")))

	ctx := context.Background()
	_, _, ok, err := currentMonarch(ctx, h.q, h.game.ID)
	require.NoError(t, err)
	require.False(t, ok, "no throne was established")
	ids := []int64{h.players[0].ID, h.players[1].ID}
	best, err := pdHighestPowerMember(ctx, h.q, h.game.ID, ids)
	require.NoError(t, err)
	topSlot := h.players[0].ID
	rankings, err := h.q.ListRankingsByGame(ctx, h.game.ID)
	require.NoError(t, err)
	var topRank int16 = 99
	for _, rk := range rankings {
		if rk.Category == model.CategoryPower && rk.PlayerID != nil && rk.Rank < topRank {
			topRank, topSlot = rk.Rank, *rk.PlayerID
		}
	}
	assert.Equal(t, topSlot, best, "the fallback seats the player the ranking put first on Power")
}

// ── A game parked when the points deploy ─────────────────────────────────────────────────────

func parkAtRankingStep(t *testing.T, q *dbgen.Queries, gameID int64, step string) {
	t.Helper()
	ctx := context.Background()
	require.NoError(t, q.SetGamePhase(ctx, dbgen.SetGamePhaseParams{ID: gameID, Phase: model.PhasePrologue}))
	var ptr *string
	if step != "" {
		ptr = &step
	}
	require.NoError(t, q.SetPrologueRankingStep(ctx, dbgen.SetPrologueRankingStepParams{
		ID: gameID, PrologueRankingStep: ptr,
	}))
}

// heldCard gives a player a card and the asset it made, linked the way a claim links them.
func heldCard(t *testing.T, q *dbgen.Queries, gameID, playerID int64, suit, value string, assetType model.AssetType) {
	t.Helper()
	ctx := context.Background()
	insertCardOK(t, ctx, q, dbgen.InsertPlayerCardParams{
		GameID: gameID, PlayerID: playerID, CardSuit: suit, CardValue: value,
	})
	_, err := q.CreateAssetWithLinkedCard(ctx, dbgen.CreateAssetWithLinkedCardParams{
		GameID: gameID, OwnerID: playerID, CreatorID: playerID, AssetType: assetType,
		Name: suit + value, LinkedCardSuit: &suit, LinkedCardValue: &value,
	})
	require.NoError(t, err)
}

// A game parked at a declare step (or the book's set-aside step) when the points deploy has no
// screen left to leave it by, so the start-up settle ranks it by points and moves it to the
// closing. A heart with no track (made before tracks were picked) scores nothing on any track,
// with no error. A game that is not parked is left alone, and so is a second run.
func TestSettleParkedRankings_RanksAParkedGameByPoints(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	store := db.NewStore(pool)
	manager := hub.NewManager()
	ctx := context.Background()

	parked := newTestGame(t, q, 3)
	parkAtRankingStep(t, q, parked.Game.ID, "declare_knowledge")
	manager.GetOrCreate(parked.Game.ID)
	a, b, c := parked.Players[0].ID, parked.Players[1].ID, parked.Players[2].ID
	heldCard(t, q, parked.Game.ID, a, "C", "K", model.AssetHolding)
	heldCard(t, q, parked.Game.ID, c, "H", "Q", model.AssetPeer) // no track: scores nothing
	// A game main's server parked looks like this: every player made one asset from each sheet (the
	// test game's three per player stand for them), and entering the declare step had already cleared
	// every card link (main's enterPrologueRanking runs ClearAssetLinkedCards). Reading the tile's own
	// assets from the links would call a's card-made holding a tile's own too, the own-asset value on Power on top of its
	// face; they come from the claims.
	for i, p := range parked.Players {
		for j, sheet := range []string{
			gamepkg.PrologueSheetTitles, gamepkg.PrologueSheetHailingFrom, gamepkg.PrologueSheetLawsRumors,
		} {
			_, err := q.CreatePrologueChoice(ctx, dbgen.CreatePrologueChoiceParams{
				GameID: parked.Game.ID, PlayerID: p.ID, TurnNumber: int16(j + 1), SheetType: sheet,
				TileID: fmt.Sprintf("tile-%d-%d", i, j),
			})
			require.NoError(t, err)
		}
	}
	require.NoError(t, q.ClearAssetLinkedCards(ctx, parked.Game.ID))

	setAside := newTestGame(t, q, 2)
	parkAtRankingStep(t, q, setAside.Game.ID, "place_set_asides_power")
	manager.GetOrCreate(setAside.Game.ID)

	choosing := newTestGame(t, q, 2)
	parkAtRankingStep(t, q, choosing.Game.ID, "")
	closing := newTestGame(t, q, 2)
	parkAtRankingStep(t, q, closing.Game.ID, gamepkg.PrologueStepClosing)

	require.Empty(t, SettleParkedRankings(ctx, store, manager))

	assert.Equal(t, gamepkg.PrologueStepClosing, rankingStep(t, q, parked.Game.ID), "ranked through to the closing")
	assert.Equal(t, gamepkg.PrologueStepClosing, rankingStep(t, q, setAside.Game.ID), "the set-aside step too")
	assert.Empty(t, rankingStep(t, q, choosing.Game.ID), "a game still choosing is left alone")
	assert.Equal(t, gamepkg.PrologueStepClosing, rankingStep(t, q, closing.Game.ID))
	scored, err := q.ListPrologueScoresByGame(ctx, choosing.Game.ID)
	require.NoError(t, err)
	assert.Empty(t, scored, "and scored by nobody")

	// Three players: slots 2, 3 and 4 are open. Each player holds the test game's three tile assets,
	// one of each type, so each one's own value is on one track: that on every track. They were made in
	// round 3 in the order a, b, c, so lateness takes the 0th, 1st and 2nd step off them. a's club adds
	// its face on Power; c's heart has no track and adds nothing.
	power := []model.RankingCategory{model.CategoryPower, model.CategoryKnowledge, model.CategoryEsteem}
	assert.Equal(t, &a, rankAt(t, q, parked.Game.ID, power[0], 2))
	assert.Equal(t, &b, rankAt(t, q, parked.Game.ID, power[0], 3))
	assert.Equal(t, &c, rankAt(t, q, parked.Game.ID, power[0], 4))
	assert.Equal(
		t,
		&a,
		rankAt(t, q, parked.Game.ID, power[1], 2),
		"a leads b by the lateness that b's later round-3 claim pays",
	)
	assert.Equal(t, &b, rankAt(t, q, parked.Game.ID, power[1], 3))
	assert.Equal(t, &c, rankAt(t, q, parked.Game.ID, power[1], 4))

	state := getClosingState(t, q, store, parked.Game.ID, parked.Players[0])
	got := map[[2]any]int{}
	for _, s := range state.Scores {
		got[[2]any{s.PlayerID, s.Track}] = s.Points
	}
	v := gamepkg.Values
	assert.Equal(t, v.CardFace["K"]+v.OwnAsset, got[[2]any{a, "power"}],
		"the card-made holding scores its face, plus the one tile's own value")
	assert.Equal(
		t,
		v.OwnAsset-v.Lateness(2, 3),
		got[[2]any{c, "power"}],
		"a heart with no track scores nothing, so c has its tile's own value less the lateness of being last in round 3",
	)
	assert.Equal(t, v.OwnAsset-v.Lateness(1, 3), got[[2]any{b, "esteem"}])

	posts := countSystemPosts(t, q, parked.Game.ID, "prologue.track_ranked")
	require.Empty(t, SettleParkedRankings(ctx, store, manager), "a second start-up finds nothing parked")
	assert.Equal(t, posts, countSystemPosts(t, q, parked.Game.ID, "prologue.track_ranked"), "and ranks nothing twice")
}
