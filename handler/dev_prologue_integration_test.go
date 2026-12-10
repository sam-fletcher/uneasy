//go:build integration

// handler/dev_prologue_integration_test.go — the dev seeds for the middle of the
// Prologue (dev_prologue.go). Each is asked for over POST /api/dev/seed, as the
// Playwright specs and the design board ask, then read back through /state as a
// player at the table would see it. The seeds reach their state by running the
// claim route, so what these tests pin is that the fixed pick list still lands
// where the seed says it does, at every table size.

package handler

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"uneasy/db"
	dbgen "uneasy/db/gen"
	gamepkg "uneasy/game"
	appMiddleware "uneasy/middleware"
)

type devSeedHarness struct {
	t      *testing.T
	pool   *pgxpool.Pool
	q      *dbgen.Queries
	router http.Handler
}

func newDevSeedHarness(t *testing.T) *devSeedHarness {
	t.Helper()
	pool := openTestDB(t)
	store := db.NewStore(pool)
	router := chi.NewRouter()
	router.Use(appMiddleware.EnsureSession(store.Q))
	// Mounted as the app mounts it, inside a router of its own: the seed's in-process claims
	// must not inherit this request's route context (they once did, and found no route).
	router.Route("/api/dev", func(r chi.Router) { r.Post("/seed", DevSeed(store)) })
	router.Get("/api/tables/{id}/state", GetGameState(store))
	return &devSeedHarness{t: t, pool: pool, q: dbgen.New(pool), router: router}
}

var devSeedNames = []string{"alice", "bob", "carol", "dave", "erin"}

// seed posts the body and returns the game id and the seated players in seat order.
func (h *devSeedHarness) seed(body map[string]any) (int64, []dbgen.Player) {
	h.t.Helper()
	rec := h.seedRaw(body)
	require.Equal(h.t, http.StatusOK, rec.Code, rec.Body.String())
	var out struct {
		GameID  int64 `json:"game_id"`
		Players []struct {
			ID            int64  `json:"id"`
			DisplayName   string `json:"display_name"`
			IsFacilitator bool   `json:"is_facilitator"`
		} `json:"players"`
	}
	require.NoError(h.t, json.Unmarshal(rec.Body.Bytes(), &out))
	players, err := h.q.GetPlayersByGame(context.Background(), out.GameID)
	require.NoError(h.t, err)
	require.Len(h.t, out.Players, len(players))
	for i, p := range players {
		assert.Equal(h.t, p.ID, out.Players[i].ID, "the response lists the players in seat order")
		assert.Equal(h.t, i == 0, out.Players[i].IsFacilitator)
	}
	return out.GameID, players
}

func (h *devSeedHarness) seedRaw(body map[string]any) *httptest.ResponseRecorder {
	h.t.Helper()
	raw, err := json.Marshal(body)
	require.NoError(h.t, err)
	req := httptest.NewRequest(http.MethodPost, "/api/dev/seed", strings.NewReader(string(raw)))
	rec := httptest.NewRecorder()
	h.router.ServeHTTP(rec, req)
	return rec
}

// stateOf reads /state as the given player.
func (h *devSeedHarness) stateOf(
	gameID int64,
	p dbgen.Player,
) (step *string, round int, claimants []int64, claimsMade int) {
	h.t.Helper()
	req := httptest.NewRequest(http.MethodGet, fmt.Sprintf("/api/tables/%d/state", gameID), nil)
	req.AddCookie(&http.Cookie{Name: appMiddleware.SessionCookie, Value: sessionCookie(h.t, h.q, p)})
	rec := httptest.NewRecorder()
	h.router.ServeHTTP(rec, req)
	require.Equal(h.t, http.StatusOK, rec.Code, rec.Body.String())
	var out struct {
		Game struct {
			Phase               string  `json:"phase"`
			PrologueRankingStep *string `json:"prologue_ranking_step"`
		} `json:"game"`
		Round struct {
			Round       int     `json:"round"`
			ClaimantIDs []int64 `json:"claimant_ids"`
			ClaimsMade  int     `json:"claims_made"`
		} `json:"prologue_round_state"`
	}
	require.NoError(h.t, json.Unmarshal(rec.Body.Bytes(), &out))
	assert.Equal(h.t, "prologue", out.Game.Phase)
	return out.Game.PrologueRankingStep, out.Round.Round, out.Round.ClaimantIDs, out.Round.ClaimsMade
}

// round1AnyHolders is who kept a card slot as ANY, with no asset, in round 1.
func (h *devSeedHarness) round1AnyHolders(gameID int64) []int64 {
	h.t.Helper()
	anys, err := h.q.ListPrologueSlotAnysByGame(context.Background(), gameID)
	require.NoError(h.t, err)
	var out []int64
	for _, a := range anys {
		if a.Round == 1 {
			out = append(out, a.PlayerID)
		}
	}
	return out
}

func (h *devSeedHarness) claimCount(gameID int64) int {
	h.t.Helper()
	rows, err := h.q.CountPrologueChoicesByGameGrouped(context.Background(), gameID)
	require.NoError(h.t, err)
	n := 0
	for _, r := range rows {
		n += int(r.Taken)
	}
	return n
}

func TestDevSeed_PrologueChoosing(t *testing.T) {
	cases := []struct {
		name            string
		players, round  int
		claims          *int // nil: the default (one)
		wantClaimsRound int  // claims made in the open round
	}{
		{"default is round 1, one claim in", 3, 0, nil, 1},
		{"round 1 before any claim", 3, 1, new(0), 0},
		{"round 2, mid-round", 3, 2, new(1), 1},
		{"round 3, all but the last", 3, 3, new(2), 2},
		{"two players, round 2", 2, 2, new(1), 1},
		{"five players, round 3", 5, 3, new(3), 3},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			h := newDevSeedHarness(t)
			body := map[string]any{"phase": "prologue_choosing", "players": devSeedNames[:c.players]}
			round := 1
			if c.round != 0 {
				body["round"], round = c.round, c.round
			}
			if c.claims != nil {
				body["claims"] = *c.claims
			}
			gameID, players := h.seed(body)

			step, gotRound, claimants, claimsMade := h.stateOf(gameID, players[0])
			assert.Nil(t, step, "still choosing: the ranking step is not open")
			assert.Equal(t, round, gotRound)
			assert.Equal(t, (round-1)*c.players+c.wantClaimsRound, claimsMade)
			assert.Len(
				t,
				claimants,
				c.players-c.wantClaimsRound,
				"everyone who has not claimed in the round still owes one",
			)
			assert.Equal(t, claimsMade, h.claimCount(gameID))
			// The claims came from the front of the order, and the game is parked on the rest.
			for i := range c.players {
				owes := i >= c.wantClaimsRound
				assert.Equal(t, owes, containsID(claimants, players[i].ID), "seat %d owes a claim: %v", i+1, owes)
			}
			// Round 1 is complete in every case but the first, and it left seat 2 holding the ANY.
			if round >= 2 {
				assert.Equal(t, []int64{players[1].ID}, h.round1AnyHolders(gameID),
					"seat 2 alone kept a slot as ANY in round 1")
			}
			// The seats start as a table does: the facilitator is seat one.
			game, err := h.q.GetGameByID(context.Background(), gameID)
			require.NoError(t, err)
			require.NotNil(t, game.FacilitatorID)
			assert.Equal(t, players[0].ID, *game.FacilitatorID)
		})
	}
}

func TestDevSeed_PrologueRanking(t *testing.T) {
	for n := 2; n <= 5; n++ {
		t.Run(fmt.Sprintf("%d players", n), func(t *testing.T) {
			h := newDevSeedHarness(t)
			gameID, players := h.seed(map[string]any{"phase": "prologue_ranking", "players": devSeedNames[:n]})

			step, _, _, _ := h.stateOf(gameID, players[0])
			require.NotNil(t, step, "the ranking step is open")
			assert.Contains(t, []string{
				gamepkg.PrologueStepDeclarePower,
				gamepkg.PrologueStepDeclareKnowledge,
				gamepkg.PrologueStepDeclareEsteem,
			}, *step, "a declare step is open, not closing: there is ANY to place")
			assert.Equal(t, 3*n, h.claimCount(gameID), "every claim of every round is made")

			// A player holds ANY: seat 2's Hailing From tile shared a card with the
			// title seat 1 made in the same round.
			anys, err := h.q.ListPrologueSlotAnysByGame(context.Background(), gameID)
			require.NoError(t, err)
			require.NotEmpty(t, anys, "a card slot kept as ANY with no asset")
			assert.Equal(
				t,
				[]int64{players[1].ID},
				h.round1AnyHolders(gameID),
				"seat 2 alone kept a slot as ANY in round 1",
			)
		})
	}
}

// The seeds refuse what they have no use for and what is out of range, with a 400 that
// says so, and leave no game behind.
func TestDevSeed_PrologueRefusals(t *testing.T) {
	cases := []struct {
		name string
		body map[string]any
		want string
	}{
		{
			"round too high",
			map[string]any{"phase": "prologue_choosing", "players": devSeedNames[:3], "round": 4},
			"round 4 out of range",
		},
		{
			"round zero",
			map[string]any{"phase": "prologue_choosing", "players": devSeedNames[:3], "round": 0},
			"round 0 out of range",
		},
		{
			"claims fill the round",
			map[string]any{"phase": "prologue_choosing", "players": devSeedNames[:3], "claims": 3},
			"claims 3 out of range",
		},
		{"one player", map[string]any{"phase": "prologue_choosing", "players": devSeedNames[:1]}, "need 2..5"},
		{
			"round on the ranking seed",
			map[string]any{"phase": "prologue_ranking", "players": devSeedNames[:3], "round": 2},
			"for prologue_choosing",
		},
		{
			"round on another phase",
			map[string]any{"phase": "main_event", "players": devSeedNames[:3], "round": 2},
			"for prologue_choosing",
		},
		{
			"an option of another seed",
			map[string]any{"phase": "prologue_ranking", "players": devSeedNames[:3], "laws": []string{}},
			"takes only phase and players",
		},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			h := newDevSeedHarness(t)
			rec := h.seedRaw(c.body)
			assert.Equal(t, http.StatusBadRequest, rec.Code, rec.Body.String())
			assert.Contains(t, rec.Body.String(), c.want)
			var n int
			require.NoError(t, h.pool.QueryRow(context.Background(), `SELECT count(*) FROM games`).Scan(&n))
			assert.Zero(t, n, "a refused seed leaves no game")
		})
	}
}

func containsID(ids []int64, id int64) bool {
	return slices.Contains(ids, id)
}
