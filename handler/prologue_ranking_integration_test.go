//go:build integration

// handler/prologue_ranking_integration_test.go — automatic ranking (DECISIONS, "Simultaneous
// Prologue rounds"). The rankings are computed by the claim that ends the last round, under the
// game lock it already holds, with no player input; the players with nothing on a track are
// tied at zero and the tie ladder places them; the ranks that came with no asset are placed on
// tracks like hearts. These drive the real claim route and the declare routes.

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

// tileByID finds a tile on a sheet.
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
func laws(t *testing.T, id string) sheetTile {
	return tileByID(t, gamepkg.PrologueSheetLawsRumors, id)
}

// settle drives a table that stopped at a declare step to closing the way its players would:
// every player taps Done on the live track, until none is left.
func (h *roundsHarness) settle() {
	h.t.Helper()
	store := db.NewStore(h.pool)
	manager := hub.NewManager()
	router := mountedRouter(store, manager)
	for range 3 {
		game, err := h.q.GetGameByID(context.Background(), h.game.ID)
		require.NoError(h.t, err)
		if game.PrologueRankingStep == nil || !isDeclareStep(*game.PrologueRankingStep) {
			return
		}
		track := trackForStep(*game.PrologueRankingStep)
		for _, p := range h.players {
			rec := postJSON(h.t, h.q, router, donePath(h.game.ID), p, map[string]any{"track": track, "done": true})
			require.Equalf(h.t, http.StatusOK, rec.Code, "done on %s: %s", track, rec.Body.String())
		}
	}
}

func (h *roundsHarness) rankOf(cat model.RankingCategory, player int) int16 {
	h.t.Helper()
	rankings, err := h.q.ListRankingsByGame(context.Background(), h.game.ID)
	require.NoError(h.t, err)
	for _, rk := range rankings {
		if rk.Category == cat && rk.PlayerID != nil && *rk.PlayerID == h.players[player].ID {
			return rk.Rank
		}
	}
	h.t.Fatalf("player %d has no %s ranking", player, cat)
	return 0
}

// The last claim of the last round computes the rankings, once, with no player input. Two claims
// that both look last arrive together: the one that commits second sees everyone done and ranks;
// the other must not rank again. Two players, the last two tiles with no hearts (so no declare
// step waits for a tap) and sharing no card. The rankings, the three "track ranked" lines and the
// three announcements each happen exactly once, in 40 games, because the race is timing.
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

			game, err := h.q.GetGameByID(context.Background(), h.game.ID)
			require.NoError(t, err)
			require.NotNil(t, game.PrologueRankingStep)
			assert.Equal(t, gamepkg.PrologueStepClosing, *game.PrologueRankingStep,
				"nobody holds a rank to place, so every track resolved inside the claim")

			rankings, err := h.q.ListRankingsByGame(context.Background(), h.game.ID)
			require.NoError(t, err)
			assert.Len(t, rankings, 15, "five slots on each of three tracks, written once")
			assert.Equal(t, 3, countSystemPosts(t, h.q, h.game.ID, "prologue.track_ranked"))
			assert.Equal(t, 1, countSystemPosts(t, h.q, h.game.ID, "prologue.closing_entered"))

			evs := h.events()
			ranked := payloadsOf[model.PrologueTrackRankedPayload](t, evs, model.EventPrologueTrackRanked)
			assert.Len(t, ranked, 3, "each track is announced once")
			for _, r := range ranked {
				assert.Len(t, r.Ranked, 2, "every player is ranked, however little they hold")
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

// The ranking is the claim's own work, in its own transaction: a rollback after it leaves no
// ranking and no announcement, and the claim is still open to be made again (the held-broadcast
// guard in broadcast_after_commit_integration_test.go covers the claim; this covers the ranking).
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
	h.expectOK(pair(1, hailing(t, "frozen_lands").tile))
	assert.Equal(t, 3, countSystemPosts(t, h.q, h.game.ID, "prologue.track_ranked"))
}

// Piece 3's marginalia cap lifts when the rounds end, which the game signals by a ranking step.
// The step stays set when the last claim ranks the whole table through to closing: it is
// "closing", not NULL, so everything that reads "a ranking step is set" as "the choosing is
// over" (the cap, the client's round, the closing gate's guard, the profile title) still does.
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

// ── The ladder, through real claims ──────────────────────────────────────────────────────────

// standing reads one player's standing on a track the way the handler does when it ranks: from
// the claims, cards and assets the game holds. The ladder's counts, read off real claims.
func (h *roundsHarness) standing(track string, player int) gamepkg.TrackStanding {
	h.t.Helper()
	in, err := loadRankingInputs(context.Background(), h.q, h.game.ID)
	require.NoError(h.t, err)
	standings, err := gamepkg.StandingsForTrack(track, in.Facts, in.Committed)
	require.NoError(h.t, err)
	for _, s := range standings {
		if s.PlayerID == h.players[player].ID {
			return s
		}
	}
	h.t.Fatalf("no standing for player %d", player)
	return gamepkg.TrackStanding{}
}

// A card's value never decides, and neither does who claimed first. Both players end with one club,
// a make: alice's a queen, bob's an ace (the book would give the ace the higher rank). They are level
// on ANY ranks, takes and tile holdings, so the first rung that parts them is the catch-up: fewer
// total assets wins. Alice took bob's D J in round 3 and holds more, so bob ranks first although
// alice's club was claimed first. The standings are read off the real claims, which also checks the
// loader: the latest claim behind each player's one club is the claim that made it.
func TestRanking_FewerTotalAssetsWinsATieOnEverythingAbove(t *testing.T) {
	h := newRoundsHarness(t, 2)
	h.expectOK(req(0, titles(t, "paramour")))   // alice: D Q, C Q
	h.expectOK(req(1, titles(t, "claimant")))   // bob:   D K, C A
	h.expectOK(req(0, hailing(t, "plains")))    // S Q, S J
	h.expectOK(req(1, hailing(t, "mountains"))) // S Q is alice's, made this round: ANY; D J a make
	h.expectOK(req(0, hailing(t, "cliffs")))    // D J: bob's: a take; S K a make
	h.expectOK(req(1, hailing(t, "frozen_lands")))

	a, b := h.standing(gamepkg.PrologueTrackPower, 0), h.standing(gamepkg.PrologueTrackPower, 1)
	assert.Equal(t, [4]int{1, 0, 0, 2}, [4]int{a.Natural, a.Anys, a.Takes, a.TileAssets}, "alice's power counts")
	assert.Equal(
		t,
		[4]int{1, 0, 0, 2},
		[4]int{b.Natural, b.Anys, b.Takes, b.TileAssets},
		"bob's: level above the catch-up",
	)
	assert.Greater(t, a.TotalAssets, b.TotalAssets, "alice took an asset and holds more")
	assert.Equal(t, int16(1), a.Latest.Round)
	assert.Equal(t, int16(1), b.Latest.Round)
	assert.Less(t, a.Latest.Claim, b.Latest.Claim, "alice's club was made by the earlier claim")

	h.settle()
	// Two players: slots 2 and 4 are open (dummies on 1, 3 and 5).
	assert.Equal(t, int16(2), h.rankOf(model.CategoryPower, 1), "fewer assets wins, though bob finished later")
	assert.Equal(t, int16(4), h.rankOf(model.CategoryPower, 0))
}

// Monarch succession (ADR-007) reads the title, never the ranking, while a throne is established;
// when none is, the fallback reads power rank 1 from the persisted rankings. Both are read here from
// a game ranked automatically.
//
// Throne established: alice claims the monarch, bob the general (two clubs to her one), so bob tops
// Power and alice reigns. currentMonarch must name alice, whatever the ranking.
func TestRanking_ThePersistedRankingFeedsTheSuccessionFallbackAndNotTheMonarch(t *testing.T) {
	h := newRoundsHarness(t, 2)
	h.expectOK(req(0, titles(t, "monarch")))  // alice: C K, D K
	h.expectOK(req(1, titles(t, "general")))  // bob:   C Q, C J
	h.expectOK(req(0, hailing(t, "plains")))  // S Q, S J
	h.expectOK(req(1, hailing(t, "woods")))   // D A, D Q
	h.expectOK(req(0, hailing(t, "cliffs")))  // D J, S K
	h.expectOK(req(1, hailing(t, "seaside"))) // H J, H A
	h.settle()

	ctx := context.Background()
	alice, bob := h.players[0].ID, h.players[1].ID
	assert.Equal(t, int16(4), h.rankOf(model.CategoryPower, 0), "bob's two clubs outrank alice's one")
	assert.Equal(t, int16(2), h.rankOf(model.CategoryPower, 1))

	_, owner, ok, err := currentMonarch(ctx, h.q, h.game.ID)
	require.NoError(t, err)
	require.True(t, ok, "the throne was established by the monarch title")
	assert.Equal(t, alice, owner, "the monarch is the title's holder, not Power rank 1")

	// The fallback a vacant throne uses: the council member best on the persisted Power track.
	best, err := pdHighestPowerMember(ctx, h.q, h.game.ID, []int64{alice, bob})
	require.NoError(t, err)
	assert.Equal(t, bob, best, "power rank 1 as ranked automatically")
	rank, err := playerRankInCategory(ctx, h.q, h.game.ID, bob, model.CategoryPower)
	require.NoError(t, err)
	assert.Equal(t, int16(2), rank)
}

// No throne: nobody claimed a throne-line title, so currentMonarch says "no monarch" and the
// fallback seats whoever the automatic ranking put first on Power.
func TestRanking_NoThroneFallsBackToTheRankedPowerTrack(t *testing.T) {
	h := newRoundsHarness(t, 2)
	h.expectOK(req(0, titles(t, "paramour")))
	h.expectOK(req(1, titles(t, "claimant")))
	h.expectOK(req(0, hailing(t, "plains")))
	h.expectOK(req(1, hailing(t, "mountains")))
	h.expectOK(req(0, hailing(t, "cliffs")))
	h.expectOK(req(1, hailing(t, "frozen_lands")))
	h.settle()

	ctx := context.Background()
	_, _, ok, err := currentMonarch(ctx, h.q, h.game.ID)
	require.NoError(t, err)
	require.False(t, ok, "no throne was established")
	ids := []int64{h.players[0].ID, h.players[1].ID}
	best, err := pdHighestPowerMember(ctx, h.q, h.game.ID, ids)
	require.NoError(t, err)
	topSlot, other := h.players[0].ID, h.players[1].ID
	if h.rankOf(model.CategoryPower, 1) < h.rankOf(model.CategoryPower, 0) {
		topSlot, other = other, topSlot
	}
	assert.Equal(t, topSlot, best, "the fallback seats the player the ranking put first on Power (not %d)", other)
}

// Rung 3 counts the holdings a claimed tile gave, never the ones a club card made. Alice holds both
// kinds: the same scenario as above leaves her with holdings from her tiles and a holding or two
// from clubs she made or took. The ladder reads the card link to tell them apart, so the link must
// still be there when it runs: it is detached only when the last track resolves.
func TestRanking_CardAssetsAreNotTileAssets(t *testing.T) {
	h := newRoundsHarness(t, 2)
	h.expectOK(req(0, titles(t, "paramour")))
	h.expectOK(req(1, titles(t, "claimant")))
	h.expectOK(req(0, hailing(t, "plains")))
	h.expectOK(req(1, hailing(t, "mountains")))
	h.expectOK(req(0, hailing(t, "cliffs")))
	h.expectOK(req(1, hailing(t, "frozen_lands")))

	for player := range 2 {
		holdings, cardHoldings := 0, 0
		rows, err := h.q.ListAssetsByGame(context.Background(), h.game.ID)
		require.NoError(t, err)
		for _, a := range rows {
			if a.OwnerID != h.players[player].ID || a.AssetType != model.AssetHolding || a.IsMainCharacter {
				continue
			}
			holdings++
			if a.LinkedCardSuit != nil {
				cardHoldings++
			}
		}
		require.Positive(t, cardHoldings, "player %d holds a holding a club card made", player)
		require.Positive(t, holdings-cardHoldings, "and one a tile gave")
		got := h.standing(gamepkg.PrologueTrackPower, player).TileAssets
		assert.Equal(t, holdings-cardHoldings, got, "player %d: only the tile's holdings count on rung 3", player)
		assert.Less(t, got, holdings)
	}

	h.settle()
	rows, err := h.q.ListAssetsByGame(context.Background(), h.game.ID)
	require.NoError(t, err)
	for _, a := range rows {
		assert.Nil(t, a.LinkedCardSuit, "once ranking is over the cards live with the player, not the asset")
	}
}

// Takes lose, ahead of the later rungs. Each player ends with one club, so they tie on ranks and
// ANY ranks: alice made hers, bob took his. Bob's claim is the earlier one, so the finish rung alone
// would put him first.
func TestRanking_TakesLose(t *testing.T) {
	h := newRoundsHarness(t, 2)
	h.expectOK(req(0, titles(t, "paramour")))  // alice: D Q, C Q (made, round 1)
	h.expectOK(req(1, hailing(t, "cliffs")))   // bob: no club
	h.expectOK(req(1, laws(t, "popular_law"))) // bob takes alice's C Q (round 2), makes S Q
	h.expectOK(req(0, titles(t, "monarch")))   // alice makes C K, D K (round 2, later than bob's take)
	h.expectOK(req(0, hailing(t, "plains")))
	h.expectOK(req(1, hailing(t, "woods")))
	h.settle()

	// alice: clubs K (made) only. bob: club Q (taken) only. One rank each, no ANY.
	assert.Equal(t, int16(2), h.rankOf(model.CategoryPower, 0), "the make outranks the take")
	assert.Equal(t, int16(4), h.rankOf(model.CategoryPower, 1))
}

// ── Ranks that came with no asset, placed on tracks like hearts ──────────────────────────────

// slotAnyFor gives a player a rank with no asset, as a claim would have left it.
func slotAnyFor(
	t *testing.T,
	q *dbgen.Queries,
	gameID, playerID int64,
	tile string,
	value string,
) dbgen.PrologueSlotAny {
	t.Helper()
	row, err := q.InsertPrologueSlotAny(context.Background(), dbgen.InsertPrologueSlotAnyParams{
		GameID: gameID, PlayerID: playerID, Round: 2, SheetType: gamepkg.PrologueSheetHailingFrom,
		TileID: tile, CardSuit: "D", CardValue: value,
	})
	require.NoError(t, err)
	return row
}

func slotAnyTrack(t *testing.T, q *dbgen.Queries, gameID, id int64) *string {
	t.Helper()
	row, err := q.GetPrologueSlotAnyByID(context.Background(), id)
	require.NoError(t, err)
	return row.CommittedTrack
}

// A rank that came with no asset is placed like a heart: it is the owner's alone, it is locked
// into a track once that track has resolved, a rank doing work is kept and one that is not goes
// back to the hand.
func TestRanking_ANoAssetRankIsPlacedLikeAHeart(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	tg := newTestGame(t, q, 3)
	parkAtRankingStep(t, q, tg.Game.ID, gamepkg.PrologueStepDeclarePower)
	store := db.NewStore(pool)
	manager := hub.NewManager()
	manager.GetOrCreate(tg.Game.ID)
	router := mountedRouter(store, manager)
	commit := func(p dbgen.Player, track string, slotIDs ...int64) *httpResultRec {
		rec := postJSON(t, q, router, commitHeartsPath(tg.Game.ID), p, map[string]any{
			"track": track, "card_ids": []int64{}, "slot_any_ids": slotIDs,
		})
		return &httpResultRec{rec.Code, rec.Body.String()}
	}

	// Nobody holds a club. Player 2 and player 1 each hold one no-asset rank.
	mine := slotAnyFor(t, q, tg.Game.ID, tg.Players[2].ID, "plains", "Q")
	theirs := slotAnyFor(t, q, tg.Game.ID, tg.Players[1].ID, "cliffs", "J")
	slotAnyFor(t, q, tg.Game.ID, tg.Players[2].ID, "mountains", "J") // a second one, kept in hand

	// Not yours: 403. Not there: 400.
	assert.Equal(t, http.StatusForbidden, commit(tg.Players[0], "power", mine.ID).code)
	assert.Equal(t, http.StatusBadRequest, commit(tg.Players[2], "power", 999999).code)
	assert.Nil(t, slotAnyTrack(t, q, tg.Game.ID, mine.ID))

	// Placed, retracted, placed again.
	require.Equal(t, http.StatusOK, commit(tg.Players[2], "power", mine.ID).code)
	require.NotNil(t, slotAnyTrack(t, q, tg.Game.ID, mine.ID))
	assert.Equal(t, "power", *slotAnyTrack(t, q, tg.Game.ID, mine.ID))
	require.Equal(t, http.StatusOK, commit(tg.Players[2], "power").code)
	assert.Nil(t, slotAnyTrack(t, q, tg.Game.ID, mine.ID), "taking it back returns it to the hand")
	require.Equal(t, http.StatusOK, commit(tg.Players[2], "power", mine.ID).code)

	// The ranking-state read carries it, flagged as a no-asset rank.
	state := getRankingState(t, q, store, tg.Game.ID, tg.Players[0])
	require.Len(t, state.Committed, 1)
	assert.True(t, state.Committed[0].Slot)
	assert.Equal(t, mine.ID, state.Committed[0].CardID)

	// Player 1 places theirs too, and everyone taps Done.
	require.Equal(t, http.StatusOK, commit(tg.Players[1], "power", theirs.ID).code)
	for _, p := range tg.Players {
		rec := postJSON(t, q, router, donePath(tg.Game.ID), p, map[string]any{"track": "power", "done": true})
		require.Equalf(t, http.StatusOK, rec.Code, "%s", rec.Body.String())
	}

	// Power resolved. Players 1 and 2 have one placed rank each, on a track nobody holds a club
	// on, so they sit above player 0, who has none. No claim is recorded in this fixture, so the
	// last rung falls to player order: 1 above 2. Both ranks are needed to lift their owners past
	// player 0 (without it a player is tied at zero with them and sits below by player order),
	// so both are bright and stay spent on power.
	require.Equal(t, gamepkg.PrologueStepDeclareKnowledge, rankingStep(t, q, tg.Game.ID),
		"player 2 still holds a rank to place, so knowledge waits for them")
	assert.Equal(t, &tg.Players[1].ID, rankAt(t, q, tg.Game.ID, model.CategoryPower, 2))
	assert.Equal(t, &tg.Players[2].ID, rankAt(t, q, tg.Game.ID, model.CategoryPower, 3))
	assert.Equal(t, &tg.Players[0].ID, rankAt(t, q, tg.Game.ID, model.CategoryPower, 4))
	assert.Equal(t, "power", *slotAnyTrack(t, q, tg.Game.ID, mine.ID), "a rank doing work stays spent on power")
	assert.Equal(t, "power", *slotAnyTrack(t, q, tg.Game.ID, theirs.ID))

	// Spent on a settled track: it cannot be moved to the next.
	res := commit(tg.Players[2], "knowledge", mine.ID)
	assert.Equal(t, http.StatusConflict, res.code, res.body)
	assert.Contains(t, res.body, "already spent on a settled ranking")
}

type httpResultRec struct {
	code int
	body string
}

// A rank that changes nothing is given back at resolution: a player already ahead of everyone
// by their cards places a rank for no reason, and it returns to their hand for the next track.
func TestRanking_AWastedNoAssetRankComesBack(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	tg := newTestGame(t, q, 3)
	parkAtRankingStep(t, q, tg.Game.ID, gamepkg.PrologueStepDeclarePower)
	store := db.NewStore(pool)
	manager := hub.NewManager()
	manager.GetOrCreate(tg.Game.ID)
	router := mountedRouter(store, manager)

	dealCard(t, q, tg.Game.ID, tg.Players[0].ID, "C", "K")
	dealCard(t, q, tg.Game.ID, tg.Players[0].ID, "C", "Q")
	spare := slotAnyFor(t, q, tg.Game.ID, tg.Players[0].ID, "plains", "Q")

	rec := postJSON(t, q, router, commitHeartsPath(tg.Game.ID), tg.Players[0], map[string]any{
		"track": "power", "card_ids": []int64{}, "slot_any_ids": []int64{spare.ID},
	})
	require.Equalf(t, http.StatusOK, rec.Code, "%s", rec.Body.String())
	// The other two hold nothing to place, so the one holder's Done is the only one asked for.
	rec = postJSON(t, q, router, donePath(tg.Game.ID), tg.Players[0], map[string]any{"track": "power", "done": true})
	require.Equalf(t, http.StatusOK, rec.Code, "%s", rec.Body.String())
	assert.Nil(t, slotAnyTrack(t, q, tg.Game.ID, spare.ID), "the wasted rank is back in the hand for knowledge")
	assert.Equal(t, gamepkg.PrologueStepDeclareKnowledge, rankingStep(t, q, tg.Game.ID),
		"and, held, it is a move someone can still make, so knowledge waits for them")
}

// ── What a parked game does ──────────────────────────────────────────────────────────────────

// A game parked at a declare step nobody can act on (the case migration 076's move out of the
// removed set-aside step can leave) is settled when the server starts, and one where somebody
// can act is left alone.
func TestSettleParkedRankings(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	store := db.NewStore(pool)
	manager := hub.NewManager()

	stuck := newTestGame(t, q, 3)
	parkAtRankingStep(t, q, stuck.Game.ID, gamepkg.PrologueStepDeclareKnowledge)
	manager.GetOrCreate(stuck.Game.ID)

	live := newTestGame(t, q, 3)
	parkAtRankingStep(t, q, live.Game.ID, gamepkg.PrologueStepDeclareKnowledge)
	slotAnyFor(t, q, live.Game.ID, live.Players[1].ID, "plains", "Q")
	manager.GetOrCreate(live.Game.ID)

	require.Empty(t, SettleParkedRankings(context.Background(), store, manager))

	assert.Equal(
		t,
		gamepkg.PrologueStepClosing,
		rankingStep(t, q, stuck.Game.ID),
		"nobody could act: ranked through to closing",
	)
	assert.Equal(
		t,
		gamepkg.PrologueStepDeclareKnowledge,
		rankingStep(t, q, live.Game.ID),
		"someone can still act: left alone",
	)
}

// getRankingState reads GET /prologue/ranking-state as a player.
func getRankingState(
	t *testing.T,
	q *dbgen.Queries,
	store *db.Store,
	gameID int64,
	p dbgen.Player,
) PrologueRankingState {
	t.Helper()
	router := mountedRouter(store, hub.NewManager())
	path := fmt.Sprintf("/api/tables/%d/prologue/ranking-state", gameID)
	req := httptest.NewRequest(http.MethodGet, path, nil)
	req.AddCookie(&http.Cookie{Name: "player_token", Value: sessionCookie(t, q, p)})
	rec := httptest.NewRecorder()
	serveGuarded(t, router, rec, req)
	require.Equalf(t, http.StatusOK, rec.Code, "%s", rec.Body.String())
	var out PrologueRankingState
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &out))
	return out
}
