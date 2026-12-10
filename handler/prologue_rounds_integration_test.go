//go:build integration

// handler/prologue_rounds_integration_test.go — the Prologue is three rounds in
// which everyone claims at once, first come, first served (DECISIONS,
// "Simultaneous Prologue rounds"). These tests drive the real claim route: the
// round check, claims that arrive together, a refused claim that leaves nothing
// behind, and a game parked mid-Prologue when the rounds were deployed.

package handler

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"sync"
	"testing"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"uneasy/db"
	dbgen "uneasy/db/gen"
	gamepkg "uneasy/game"
	"uneasy/hub"
	appMiddleware "uneasy/middleware"
	"uneasy/model"
)

// roundsHarness is a Prologue game with n players, the claim routes, and a client
// listening to the table's events.
type roundsHarness struct {
	t       *testing.T
	pool    *pgxpool.Pool
	q       *dbgen.Queries
	game    dbgen.Game
	players []dbgen.Player
	router  http.Handler
	path    string
	client  *hub.Client
}

func newRoundsHarness(t *testing.T, n int) *roundsHarness {
	t.Helper()
	pool := openTestDB(t)
	q := dbgen.New(pool)
	game, players, _ := seedNPlayers(t, q, "rounds", n)
	store := db.NewStore(pool)
	manager := hub.NewManager()
	hb := manager.GetOrCreate(game.ID)
	client := hub.NewClient(hb, nil, players[0], slog.Default())
	require.True(t, hb.Register(client))
	return &roundsHarness{
		t: t, pool: pool, q: q, game: game, players: players,
		router: claimRouter(store, manager),
		path:   fmt.Sprintf("/api/tables/%d/prologue/choose", game.ID),
		client: client,
	}
}

// hailingTiles are the Hailing From tiles: they need no marginalia or law text.
func hailingTiles() []gamepkg.PrologueChoice {
	for _, s := range gamepkg.PrologueSheets {
		if s.Type == gamepkg.PrologueSheetHailingFrom {
			return s.Choices
		}
	}
	panic("no hailing_from sheet")
}

// sharedCard finds two Hailing From tiles that hold one card between them, and a
// third that shares nothing with either.
func sharedCard(t *testing.T) (a, b, apart gamepkg.PrologueChoice) {
	t.Helper()
	tiles := hailingTiles()
	has := func(x, y gamepkg.PrologueChoice) bool {
		for _, cx := range x.Cards {
			for _, cy := range y.Cards {
				if cx == cy {
					return true
				}
			}
		}
		return false
	}
	for i := range tiles {
		for j := i + 1; j < len(tiles); j++ {
			if !has(tiles[i], tiles[j]) {
				continue
			}
			for _, c := range tiles {
				if !has(c, tiles[i]) && !has(c, tiles[j]) {
					return tiles[i], tiles[j], c
				}
			}
		}
	}
	t.Fatal("no two Hailing From tiles share a card")
	return a, b, apart
}

// hailingClaimBody is the claim for a Hailing From tile, writing a name for each of its cards.
func hailingClaimBody(tile gamepkg.PrologueChoice) map[string]any {
	cards := make([]map[string]string, 0, len(tile.Cards))
	for _, c := range tile.Cards {
		cards = append(cards, map[string]string{
			"suit": string(c.Suit), "value": c.Value, "text": "Holding " + string(c.Suit) + c.Value,
		})
	}
	return map[string]any{
		"sheet_type": gamepkg.PrologueSheetHailingFrom, "tile_id": tile.ID,
		"asset_text": "Place of " + tile.ID, "asset_marginalia": []string{"A mark"},
		"card_assets": cards,
	}
}

func (h *roundsHarness) body(tile gamepkg.PrologueChoice) map[string]any {
	return hailingClaimBody(tile)
}

func (h *roundsHarness) claim(player int, tile gamepkg.PrologueChoice) *httpResult {
	rec := postJSON(h.t, h.q, h.router, h.path, h.players[player], h.body(tile))
	return &httpResult{code: rec.Code, body: rec.Body.String()}
}

type httpResult struct {
	code int
	body string
}

// claimTogether fires one claim per entry at the same instant and returns each
// result in the order given. A claim is {player, tile}.
func (h *roundsHarness) claimTogether(claims ...struct {
	player int
	tile   gamepkg.PrologueChoice
},
) []*httpResult {
	h.t.Helper()
	tokens := make([]string, len(claims))
	raws := make([][]byte, len(claims))
	for i, c := range claims {
		tokens[i] = sessionCookie(h.t, h.q, h.players[c.player])
		raw, err := json.Marshal(h.body(c.tile))
		require.NoError(h.t, err)
		raws[i] = raw
	}
	out := make([]*httpResult, len(claims))
	start := make(chan struct{})
	var wg sync.WaitGroup
	for i := range claims {
		wg.Go(func() {
			<-start
			rec := sendJSON(h.t, h.router, h.path, tokens[i], raws[i])
			out[i] = &httpResult{code: rec.Code, body: rec.Body.String()}
		})
	}
	close(start)
	wg.Wait()
	return out
}

// seedClaim records a claim directly, as the state a game was parked in.
func (h *roundsHarness) seedClaim(player int, turn int16, tileID string) {
	h.t.Helper()
	_, err := h.q.CreatePrologueChoice(context.Background(), dbgen.CreatePrologueChoiceParams{
		GameID: h.game.ID, PlayerID: h.players[player].ID, TurnNumber: turn,
		SheetType: gamepkg.PrologueSheetHailingFrom, TileID: tileID,
	})
	require.NoError(h.t, err)
}

// events drains the frames the table's client has been sent, one string per frame.
func (h *roundsHarness) events() []string {
	var out []string
	for {
		select {
		case msg := <-h.client.Outbox():
			out = append(out, string(msg))
		default:
			return out
		}
	}
}

// payloadsOf decodes the payload of every frame of one event type, in order.
func payloadsOf[T any](t *testing.T, frames []string, eventType string) []T {
	t.Helper()
	var out []T
	for _, f := range frames {
		var msg struct {
			Type    string          `json:"type"`
			Payload json.RawMessage `json:"payload"`
		}
		require.NoError(t, json.Unmarshal([]byte(f), &msg))
		if msg.Type != eventType {
			continue
		}
		var p T
		require.NoError(t, json.Unmarshal(msg.Payload, &p))
		out = append(out, p)
	}
	return out
}

func (h *roundsHarness) claimCount() int {
	var n int
	require.NoError(h.t, h.pool.QueryRow(context.Background(),
		`SELECT count(*) FROM prologue_choices WHERE game_id=$1`, h.game.ID).Scan(&n))
	return n
}

func (h *roundsHarness) assetCount() int {
	var n int
	require.NoError(h.t, h.pool.QueryRow(context.Background(),
		`SELECT count(*) FROM assets WHERE game_id=$1`, h.game.ID).Scan(&n))
	return n
}

func (h *roundsHarness) postCount() int {
	var n int
	require.NoError(h.t, h.pool.QueryRow(context.Background(),
		`SELECT count(*) FROM scene_posts WHERE game_id=$1`, h.game.ID).Scan(&n))
	return n
}

// state reads the round state off GET .../prologue/sheets, as a client does.
func (h *roundsHarness) state() (round int, claimants []int64, firstID *int64) {
	h.t.Helper()
	rec := getAs(h.t, h.q, h.router, fmt.Sprintf("/api/tables/%d/prologue/sheets", h.game.ID), h.players[0])
	require.Equal(h.t, http.StatusOK, rec.Code, rec.Body.String())
	var resp struct {
		Round       int     `json:"round"`
		ClaimantIDs []int64 `json:"claimant_ids"`
		CurrentID   *int64  `json:"current_player_id"`
	}
	require.NoError(h.t, json.Unmarshal(rec.Body.Bytes(), &resp))
	return resp.Round, resp.ClaimantIDs, resp.CurrentID
}

func ids(players ...dbgen.Player) []int64 {
	out := make([]int64, len(players))
	for i, p := range players {
		out[i] = p.ID
	}
	return out
}

type pair = struct {
	player int
	tile   gamepkg.PrologueChoice
}

// Round 1, nobody has claimed: every player can claim, in any order, and the
// claim passes nothing on. A claimed player waits for the rest; the round turns
// over once the last one has claimed.
func TestPrologueRounds_EveryoneClaimsInAnyOrderThenTheRoundTurnsOver(t *testing.T) {
	h := newRoundsHarness(t, 3)
	tiles := hailingTiles()

	round, claimants, first := h.state()
	assert.Equal(t, 1, round)
	assert.Equal(t, ids(h.players...), claimants, "round 1: all three are owed")
	assert.Equal(t, h.players[0].ID, *first, "current_player_id is the first of them, for an old tab")

	// The last joiner goes first: there is no order.
	require.Equal(t, http.StatusOK, h.claim(2, tiles[0]).code)
	round, claimants, first = h.state()
	assert.Equal(t, 1, round)
	assert.Equal(t, ids(h.players[0], h.players[1]), claimants)
	assert.Equal(t, h.players[0].ID, *first)

	// Claiming again in the round is refused, and nothing is made.
	assets, posts := h.assetCount(), h.postCount()
	h.events()
	res := h.claim(2, tiles[3])
	assert.Equal(t, http.StatusConflict, res.code, res.body)
	assert.Contains(t, res.body, "already claimed in this round")
	assert.Equal(t, 1, h.claimCount(), "a refused claim records nothing")
	assert.Equal(t, assets, h.assetCount(), "a refused claim makes no asset")
	assert.Equal(t, posts, h.postCount(), "a refused claim writes no chat line")
	assert.Empty(t, eventTypes(t, h.events()), "a refused claim broadcasts nothing")

	require.Equal(t, http.StatusOK, h.claim(0, tiles[1]).code)
	res = h.claim(1, tiles[2])
	require.Equal(t, http.StatusOK, res.code, res.body)

	// The last claim of the round turned it over: the reply says so.
	var reply struct {
		Round       int     `json:"round"`
		ClaimantIDs []int64 `json:"claimant_ids"`
		ClaimsMade  int     `json:"claims_made"`
		CurrentID   *int64  `json:"current_player_id"`
	}
	require.NoError(t, json.Unmarshal([]byte(res.body), &reply))
	assert.Equal(t, 2, reply.Round)
	assert.Equal(t, ids(h.players...), reply.ClaimantIDs, "round 2 is open to everyone")
	assert.Equal(t, 3, reply.ClaimsMade)
	assert.Equal(t, h.players[0].ID, *reply.CurrentID)

	// The claim's own turn number is the round it was made in.
	var turns []int
	rows, err := h.pool.Query(context.Background(),
		`SELECT turn_number FROM prologue_choices WHERE game_id=$1`, h.game.ID)
	require.NoError(t, err)
	for rows.Next() {
		var n int
		require.NoError(t, rows.Scan(&n))
		turns = append(turns, n)
	}
	rows.Close()
	assert.Equal(t, []int{1, 1, 1}, turns)
}

// A game parked in the old one-at-a-time order, with claim counts [2,1,1]: when
// the rounds deploy, it is in round 2 and the two players on one claim can both
// claim, at once. The first player, already on two, waits for them.
func TestPrologueRounds_AParkedGameConvertsWithNoDataChange(t *testing.T) {
	h := newRoundsHarness(t, 3)
	tiles := hailingTiles()
	// Old order: p0, p1, p2 took turn 1; p0 then took turn 2.
	h.seedClaim(0, 1, tiles[0].ID)
	h.seedClaim(1, 1, tiles[1].ID)
	h.seedClaim(2, 1, tiles[2].ID)
	h.seedClaim(0, 2, tiles[3].ID)

	round, claimants, first := h.state()
	assert.Equal(t, 2, round)
	assert.Equal(t, ids(h.players[1], h.players[2]), claimants)
	assert.Equal(t, h.players[1].ID, *first)

	// The player already on two claims in this round is refused ...
	res := h.claim(0, tiles[4])
	assert.Equal(t, http.StatusConflict, res.code, res.body)

	// ... and the other two claim at the same moment.
	results := h.claimTogether(pair{1, tiles[5]}, pair{2, tiles[6]})
	for _, r := range results {
		assert.Equal(t, http.StatusOK, r.code, r.body)
	}
	round, claimants, _ = h.state()
	assert.Equal(t, 3, round, "everyone has two claims: round 3 is open")
	assert.Equal(t, ids(h.players...), claimants)
}

// Two claims for one tile at the same instant: one wins, the other is told the
// tile is taken. Run on many games, because without the game lock the second
// one reaches the unique index and is a 500.
func TestPrologueRounds_TwoClaimsForOneTileAtOnce(t *testing.T) {
	tile := hailingTiles()[0]
	for i := range 15 {
		t.Run(fmt.Sprintf("game %d", i), func(t *testing.T) {
			h := newRoundsHarness(t, 2)
			results := h.claimTogether(pair{0, tile}, pair{1, tile})
			codes := []int{results[0].code, results[1].code}
			assert.ElementsMatch(t, []int{http.StatusOK, http.StatusConflict}, codes,
				"one claim wins and one is refused as taken: %v / %v", results[0].body, results[1].body)
			assert.Equal(t, 1, h.claimCount())
			// The tile's own asset and its two cards: made once, never twice.
			assert.Equal(t, 2+1+2, h.assetCount(), "two main characters, the tile's asset and two cards")
		})
	}
}

// Two tiles that share a card, claimed at the same instant by two players: both
// are accepted, one after the other, and the shared card is held by exactly one
// of them with one asset behind it. Without the lock both claims make the card
// and one fails on the hand's unique key.
func TestPrologueRounds_TwoTilesSharingACardAtOnce(t *testing.T) {
	a, b, _ := sharedCard(t)
	for i := range 15 {
		t.Run(fmt.Sprintf("game %d", i), func(t *testing.T) {
			h := newRoundsHarness(t, 2)
			results := h.claimTogether(pair{0, a}, pair{1, b})
			for _, r := range results {
				assert.Equal(t, http.StatusOK, r.code, r.body)
			}
			var cardRows, linked int
			require.NoError(t, h.pool.QueryRow(context.Background(),
				`SELECT count(*) FROM player_cards WHERE game_id=$1`, h.game.ID).Scan(&cardRows))
			require.NoError(t, h.pool.QueryRow(
				context.Background(),
				`SELECT count(*) FROM assets WHERE game_id=$1 AND linked_card_suit IS NOT NULL`,
				h.game.ID,
			).Scan(&linked))
			// Three distinct cards between the two tiles (one is shared).
			assert.Equal(t, 3, cardRows, "each card is held once")
			assert.Equal(t, 3, linked, "each card has one asset")
			assert.Equal(t, 2, h.claimCount())
		})
	}
}

// One player taps twice in one round: the second is refused and nothing is
// created twice.
func TestPrologueRounds_ADoubleTapByOnePlayer(t *testing.T) {
	tiles := hailingTiles()
	for i := range 10 {
		t.Run(fmt.Sprintf("game %d", i), func(t *testing.T) {
			h := newRoundsHarness(t, 3)
			results := h.claimTogether(pair{0, tiles[0]}, pair{0, tiles[0]})
			assert.ElementsMatch(t, []int{http.StatusOK, http.StatusConflict},
				[]int{results[0].code, results[1].code}, "%v / %v", results[0].body, results[1].body)
			assert.Equal(t, 1, h.claimCount())
			assert.Equal(t, 3+1+2, h.assetCount(), "three main characters, one tile asset, two cards")
		})
	}
	// The same player, two different tiles, at once: still only one counts.
	h := newRoundsHarness(t, 3)
	results := h.claimTogether(pair{0, tiles[0]}, pair{0, tiles[4]})
	assert.ElementsMatch(t, []int{http.StatusOK, http.StatusConflict},
		[]int{results[0].code, results[1].code}, "%v / %v", results[0].body, results[1].body)
	assert.Equal(t, 1, h.claimCount())
}

// The last two claims of the last round arrive together. Each reads "everyone is
// done" only after the other has committed, so exactly one enters the ranking:
// the game is at declare_power or beyond, and the step change is announced once.
func TestPrologueRounds_TheLastTwoClaimsEnterRankingOnce(t *testing.T) {
	tiles := hailingTiles()
	// Many games: the race is a matter of timing, and one in ten shows it without the lock.
	for i := range 40 {
		t.Run(fmt.Sprintf("game %d", i), func(t *testing.T) {
			h := newRoundsHarness(t, 2)
			// Rounds 1 and 2 are over; both players are on round 3.
			h.seedClaim(0, 1, tiles[0].ID)
			h.seedClaim(1, 1, tiles[1].ID)
			h.seedClaim(0, 2, tiles[2].ID)
			h.seedClaim(1, 2, tiles[3].ID)
			h.events()

			results := h.claimTogether(pair{0, tiles[4]}, pair{1, tiles[5]})
			for _, r := range results {
				require.Equal(t, http.StatusOK, r.code, r.body)
			}

			game, err := h.q.GetGameByID(context.Background(), h.game.ID)
			require.NoError(t, err)
			require.NotNil(t, game.PrologueRankingStep, "the game entered the ranking")
			assert.Equal(t, 6, h.claimCount())

			evs := h.events()
			steps := payloadsOf[model.PrologueRankingStepChangedPayload](t, evs, model.EventPrologueRankingStepChanged)
			declarePower := 0
			for _, st := range steps {
				if st.Step == gamepkg.PrologueStepDeclarePower {
					declarePower++
				}
			}
			assert.Equal(t, 1, declarePower, "declare_power is announced once, not once per claim")
			// Both round markers went out, one per claim. The two events can leave in either
			// order (nothing orders one transaction's release against the next one's), so
			// they are told apart by claims_made, as a client does. The later one says the
			// choosing is over.
			markers := payloadsOf[model.PrologueTurnAdvancedPayload](t, evs, model.EventPrologueTurnAdvanced)
			require.Len(t, markers, 2)
			byClaims := map[int]model.PrologueTurnAdvancedPayload{}
			for _, m := range markers {
				byClaims[m.ClaimsMade] = m
			}
			require.Contains(t, byClaims, 5)
			require.Contains(t, byClaims, 6)
			assert.Equal(t, 3, byClaims[5].Round)
			assert.Len(t, byClaims[5].ClaimantIDs, 1, "after the fifth claim one player is still owed")
			assert.Equal(t, 0, byClaims[6].Round)
			assert.NotNil(t, byClaims[6].ClaimantIDs, "an empty list on the wire, not null")
			assert.Empty(t, byClaims[6].ClaimantIDs)
		})
	}
}

// The table's title says "Prologue · Round 2" while the choosing is open, on the table's own
// state and on the profile list, from one place: the claim counts. Each surface sends the round
// itself and the client builds the words (frontend/src/lib/tableTitle.ts). A game parked part
// way through is in the round its counts say, and once the choosing is over nothing names one.
func TestPrologueRounds_TheRoundIsSentWhereATableIsTitled(t *testing.T) {
	h := newRoundsHarness(t, 3)
	ctx := t.Context()
	store := db.NewStore(h.pool)
	stateRouter := chi.NewRouter()
	stateRouter.Use(appMiddleware.EnsureSession(h.q))
	stateRouter.Get("/api/tables/{id}/state", GetGameState(store))
	tiles := hailingTiles()

	// roundOnEachSurface reads the round three ways: the wait state the profile list is built
	// from, the table's own state, and the list itself (-1 where a surface sends no round).
	roundOnEachSurface := func() (wait, state, list int) {
		t.Helper()
		ws, err := ComputeWaitState(ctx, h.q, h.game.ID)
		require.NoError(t, err)
		rec := getAs(t, h.q, stateRouter, fmt.Sprintf("/api/tables/%d/state", h.game.ID), h.players[0])
		require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
		var resp struct {
			RoundState *struct {
				Round int `json:"round"`
			} `json:"prologue_round_state"`
		}
		require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &resp))
		state = -1
		if resp.RoundState != nil {
			state = resp.RoundState.Round
		}
		listed, ok := titleRowsFor(t, h.q, store, h.players[0].AccountID)[h.game.ID]
		require.True(t, ok, "the table must be listed")
		return ws.PrologueRound, state, listed.PrologueRound
	}
	expect := func(want int, why string) {
		t.Helper()
		wait, state, list := roundOnEachSurface()
		assert.Equal(t, []int{want, want, want}, []int{wait, state, list}, why+" (wait state, table state, list)")
	}

	expect(1, "round 1, nobody has claimed")
	h.seedClaim(0, 1, tiles[0].ID)
	expect(1, "round 1 stays open for the two who have not claimed")
	h.seedClaim(1, 1, tiles[1].ID)
	h.seedClaim(2, 1, tiles[2].ID)
	expect(2, "the last claim of round 1 opens round 2")

	// Everyone on two claims is in round 3.
	h.seedClaim(0, 2, tiles[3].ID)
	h.seedClaim(1, 2, tiles[4].ID)
	h.seedClaim(2, 2, tiles[5].ID)
	expect(3, "everyone on two claims is in round 3")

	for p := range h.players {
		h.seedClaim(p, 3, tiles[6+p].ID)
	}
	wait, state, list := roundOnEachSurface()
	assert.Equal(t, []int{0, 0, 0}, []int{wait, state, list}, "all three rounds claimed: no round is open")

	step := gamepkg.PrologueStepDeclarePower
	require.NoError(t, h.q.SetPrologueRankingStep(ctx, dbgen.SetPrologueRankingStepParams{
		ID: h.game.ID, PrologueRankingStep: &step,
	}))
	wait, state, list = roundOnEachSurface()
	assert.Equal(t, []int{0, -1, 0}, []int{wait, state, list},
		"in the ranking no round is named, and the table's state sends none")
}
