//go:build integration

package handler

import (
	"context"
	"net/http"
	"strconv"
	"testing"

	"github.com/go-chi/chi/v5"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"uneasy/db"
	dbgen "uneasy/db/gen"
	gamepkg "uneasy/game"
	"uneasy/hub"
	appMiddleware "uneasy/middleware"
	"uneasy/model"
)

// Auto-done: a player holding no ANY card they could still place has no move
// to make on a declare step — nothing to commit, nothing to retract — so the
// server never waits for their "I'm done" tap (allPlayersDoneForTrack), and
// resolves a track outright when nobody at the table can act
// (autoResolveIfNobodyCanDeclare). These tests cover all three ways into a
// declare step: the first entry at declare_power, and resolveTrack's own advance.

// ── Fixture helpers ──────────────────────────────────────────────────────────

// dealCard puts one card in a player's hand and returns its player_cards row.
func dealCard(t *testing.T, q *dbgen.Queries, gameID, playerID int64, suit, value string) dbgen.PlayerCard {
	t.Helper()
	ctx := context.Background()
	insertCardOK(t, ctx, q, dbgen.InsertPlayerCardParams{
		GameID: gameID, PlayerID: playerID, CardSuit: suit, CardValue: value,
	})
	rows, err := q.ListPlayerCardsByGame(ctx, gameID)
	require.NoError(t, err)
	for _, r := range rows {
		if r.PlayerID == playerID && r.CardSuit == suit && r.CardValue == value {
			return r
		}
	}
	t.Fatalf("dealt card %s%s to player %d but it isn't in the game's hands", value, suit, playerID)
	return dbgen.PlayerCard{}
}

// parkAtRankingStep moves a seeded game into the prologue at the given ranking
// step (pass "" to leave the step NULL, i.e. still choosing).
func parkAtRankingStep(t *testing.T, q *dbgen.Queries, gameID int64, step string) {
	t.Helper()
	ctx := context.Background()
	require.NoError(t, q.SetGamePhase(ctx, dbgen.SetGamePhaseParams{
		ID: gameID, Phase: model.PhasePrologue,
	}))
	var ptr *string
	if step != "" {
		ptr = &step
	}
	require.NoError(t, q.SetPrologueRankingStep(ctx, dbgen.SetPrologueRankingStepParams{
		ID: gameID, PrologueRankingStep: ptr,
	}))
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

func donePath(gameID int64) string {
	return "/api/tables/" + strconv.FormatInt(gameID, 10) + "/prologue/done"
}

func commitHeartsPath(gameID int64) string {
	return "/api/tables/" + strconv.FormatInt(gameID, 10) + "/prologue/committed-hearts"
}

// declareRouter mounts the endpoints a declare step is driven through.
func declareRouter(store *db.Store, manager *hub.Manager) http.Handler {
	router := chi.NewRouter()
	router.Use(appMiddleware.EnsureSession(store.Q))
	router.Post("/api/tables/{id}/prologue/done", SetPrologueDone(store, manager))
	router.Post("/api/tables/{id}/prologue/committed-hearts", CommitTrackHearts(store, manager))
	return router
}

// ── (a) Only the card-holders' Done taps are waited for ──────────────────────

// TestSetPrologueDone_ResolvesOnceOnlyCardHoldersAreDone: two of four players
// hold an ANY card. The track must wait for both of THEM — and for neither of
// the other two, who have nothing to spend and so nothing to say. Their
// auto-done is derived, never written: no track_done row appears for them.
func TestSetPrologueDone_ResolvesOnceOnlyCardHoldersAreDone(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	ctx := context.Background()
	tg := newTestGame(t, q, 4)
	parkAtRankingStep(t, q, tg.Game.ID, gamepkg.PrologueStepDeclarePower)

	// Clubs feed power, so every player is ranked on it naturally. Only
	// players 0 and 1 also hold an ANY card.
	clubs := []string{"K", "A", "Q", "J"}
	for i, p := range tg.Players {
		dealCard(t, q, tg.Game.ID, p.ID, "C", clubs[i])
	}
	dealCard(t, q, tg.Game.ID, tg.Players[0].ID, "H", "K")
	dealCard(t, q, tg.Game.ID, tg.Players[1].ID, "H", "Q")

	store := db.NewStore(pool)
	manager := hub.NewManager()
	manager.GetOrCreate(tg.Game.ID)
	router := declareRouter(store, manager)

	// Player 0 alone is not enough: player 1 still holds a card and a choice.
	rec := postJSON(t, q, router, donePath(tg.Game.ID), tg.Players[0], map[string]any{
		"track": "power", "done": true,
	})
	require.Equalf(t, http.StatusOK, rec.Code, "body: %s", rec.Body.String())
	assert.Equal(t, gamepkg.PrologueStepDeclarePower, rankingStep(t, q, tg.Game.ID),
		"a player who can still act has not been asked yet")

	doneRows, err := q.ListTrackDoneByGame(ctx, tg.Game.ID)
	require.NoError(t, err)
	require.Len(t, doneRows, 1, "the two empty-handed players must not get fabricated done rows")
	assert.Equal(t, tg.Players[0].ID, doneRows[0].PlayerID)

	// Player 1 is the last player who COULD act, so their tap resolves the
	// track — the two empty-handed players are never asked.
	rec = postJSON(t, q, router, donePath(tg.Game.ID), tg.Players[1], map[string]any{
		"track": "power", "done": true,
	})
	require.Equalf(t, http.StatusOK, rec.Code, "body: %s", rec.Body.String())

	assert.Equal(t, gamepkg.PrologueStepDeclareKnowledge, rankingStep(t, q, tg.Game.ID),
		"power resolves on the last card-holder's Done; knowledge still has two ANY cards in play")
	// One club each, so the ladder decides, and with no claims recorded in this fixture
	// it falls to player order. (A card is a name: the ace of clubs gets no say.)
	assert.Equal(t, &tg.Players[0].ID, rankAt(t, q, tg.Game.ID, model.CategoryPower, 1),
		"the ladder places a four-way tie on one club each")
	assert.Equal(t, 1, countSystemPosts(t, q, tg.Game.ID, "prologue.track_ranked"))
}

// ── (b) Entry-time resolution, and the halt at a real decision ───────────────

// TestEnterPrologueRanking_NoAnyRanksResolvesOnEntry: the table finished
// choosing without a single ANY rank between them — 16 of the 36 tiles carry
// none, so this is an ordinary deal, not a freak one. Nobody can act on any
// track, and no Done POST is ever coming, so entry itself must resolve all
// three, with no player input at all: the players with nothing on power are
// tied at zero and the ladder places them (there is no step to order them by hand).
func TestEnterPrologueRanking_NoAnyRanksResolvesOnEntry(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	ctx := context.Background()
	tg := newTestGame(t, q, 4)
	parkAtRankingStep(t, q, tg.Game.ID, "") // choosing: no ranking step yet

	// No ANY ranks anywhere. Players 2 and 3 hold no clubs, so power ranks them tied at
	// zero, below the two who do.
	dealCard(t, q, tg.Game.ID, tg.Players[0].ID, "C", "A")
	dealCard(t, q, tg.Game.ID, tg.Players[1].ID, "C", "K")
	diamonds := []string{"A", "K", "Q", "J"}
	spades := []string{"A", "K", "Q", "J"}
	for i, p := range tg.Players {
		dealCard(t, q, tg.Game.ID, p.ID, "D", diamonds[i])
		dealCard(t, q, tg.Game.ID, p.ID, "S", spades[i])
	}

	store := db.NewStore(pool)
	manager := hub.NewManager()
	manager.GetOrCreate(tg.Game.ID)

	require.NoError(t, enterPrologueRanking(ctx, store, manager, tg.Game.ID))

	assert.Equal(t, gamepkg.PrologueStepClosing, rankingStep(t, q, tg.Game.ID),
		"every track resolved without a single Done POST or a player's decision")
	assert.Equal(t, model.PhasePrologue, rankingPhase(t, q, tg.Game.ID),
		"closing is a gated step, not an instant advance to the main event")
	// A four-player track has its dummy at rank 3.
	assert.Equal(t, &tg.Players[0].ID, rankAt(t, q, tg.Game.ID, model.CategoryPower, 1))
	assert.Equal(t, &tg.Players[1].ID, rankAt(t, q, tg.Game.ID, model.CategoryPower, 2))
	assert.Equal(t, &tg.Players[2].ID, rankAt(t, q, tg.Game.ID, model.CategoryPower, 4),
		"the player with nothing on power is tied at zero and placed by the ladder")
	assert.Equal(t, &tg.Players[3].ID, rankAt(t, q, tg.Game.ID, model.CategoryPower, 5))

	doneRows, err := q.ListTrackDoneByGame(ctx, tg.Game.ID)
	require.NoError(t, err)
	assert.Empty(t, doneRows, "nobody was asked to be done, so nothing was recorded")
	assert.Equal(t, 3, countSystemPosts(t, q, tg.Game.ID, "prologue.track_ranked"))
}

// ── (c) One tap cascading through every remaining track ──────────────────────

// TestSetPrologueDone_CascadesThroughEmptyTracksToClosing: the last ANY card at
// the table locks in on power (it is bright, so it does not refund), leaving
// nobody able to act on knowledge or esteem. One player's Done must therefore
// carry the game through both of them and into closing, inside a single
// request — with each track's ranking persisted and each one's standing logged
// on the way past.
func TestSetPrologueDone_CascadesThroughEmptyTracksToClosing(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	ctx := context.Background()
	tg := newTestGame(t, q, 4)
	parkAtRankingStep(t, q, tg.Game.ID, gamepkg.PrologueStepDeclarePower)

	// Player 3 holds the table's only ANY rank and no clubs, and only player 0 holds a club,
	// so committing it to power is load-bearing (bright): without it player 3 is tied at zero
	// with players 1 and 2 and sits last by the ladder (the latest in player order here),
	// and with it they are on one rank, above both. Bright ranks lock at resolution rather
	// than refunding, which is what empties their hand for the rest of the ranking.
	wild := dealCard(t, q, tg.Game.ID, tg.Players[3].ID, "H", "K")
	clubs := []string{"A", "", "", ""}
	diamonds := []string{"A", "K", "Q", "J"}
	spades := []string{"A", "K", "Q", "J"}
	for i, p := range tg.Players {
		if clubs[i] != "" {
			dealCard(t, q, tg.Game.ID, p.ID, "C", clubs[i])
		}
		dealCard(t, q, tg.Game.ID, p.ID, "D", diamonds[i])
		dealCard(t, q, tg.Game.ID, p.ID, "S", spades[i])
	}

	store := db.NewStore(pool)
	manager := hub.NewManager()
	manager.GetOrCreate(tg.Game.ID)
	router := declareRouter(store, manager)

	rec := postJSON(t, q, router, commitHeartsPath(tg.Game.ID), tg.Players[3], map[string]any{
		"track": "power", "card_ids": []int64{wild.ID},
	})
	require.Equalf(t, http.StatusOK, rec.Code, "body: %s", rec.Body.String())

	// Player 3 is the only player with a rank to spend, so this is the only
	// tap the whole ranking stage needs.
	rec = postJSON(t, q, router, donePath(tg.Game.ID), tg.Players[3], map[string]any{
		"track": "power", "done": true,
	})
	require.Equalf(t, http.StatusOK, rec.Code, "body: %s", rec.Body.String())

	assert.Equal(t, gamepkg.PrologueStepClosing, rankingStep(t, q, tg.Game.ID),
		"knowledge and esteem hold no decision for anyone, so the request runs them through to closing")
	assert.Equal(t, model.PhasePrologue, rankingPhase(t, q, tg.Game.ID))

	// The ANY card stayed spent on power: it was bright, so no refund.
	committed, err := q.ListCommittedHeartsByGame(ctx, tg.Game.ID)
	require.NoError(t, err)
	require.Len(t, committed, 1)
	assert.Equal(t, gamepkg.PrologueTrackPower, committed[0].Track)
	assert.Equal(t, wild.ID, committed[0].CardID)

	// All three tracks ranked, with player 3's second power slot bought by that rank.
	assert.Equal(t, &tg.Players[0].ID, rankAt(t, q, tg.Game.ID, model.CategoryPower, 1))
	assert.Equal(t, &tg.Players[3].ID, rankAt(t, q, tg.Game.ID, model.CategoryPower, 2))
	assert.Equal(t, &tg.Players[0].ID, rankAt(t, q, tg.Game.ID, model.CategoryKnowledge, 1))
	assert.Equal(t, &tg.Players[0].ID, rankAt(t, q, tg.Game.ID, model.CategoryEsteem, 1))

	assert.Equal(t, 3, countSystemPosts(t, q, tg.Game.ID, "prologue.track_ranked"),
		"every track the cascade passed through logs its opening standing")
	assert.Equal(t, 1, countSystemPosts(t, q, tg.Game.ID, "prologue.closing_entered"))

	doneRows, err := q.ListTrackDoneByGame(ctx, tg.Game.ID)
	require.NoError(t, err)
	assert.Empty(t, doneRows, "resolution clears the flags it passed, and none were fabricated")
}

// rankingPhase is a small readability wrapper for the phase assertions above.
func rankingPhase(t *testing.T, q *dbgen.Queries, gameID int64) model.GamePhase {
	t.Helper()
	game, err := q.GetGameByID(context.Background(), gameID)
	require.NoError(t, err)
	return game.Phase
}
