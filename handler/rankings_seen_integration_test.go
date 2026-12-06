//go:build integration

// handler/rankings_seen_integration_test.go — the per-player marker behind the
// blue dot on the podium (migration 064): the route that moves it, the clamp to
// the game's latest rank update, one player's marker never moving another's, the
// derivation's boundaries as the server reads them, and the migration's backfill.

package handler

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
	"uneasy/model"
)

// rankingsMarker is the marker as GET /seen reports it: null (no update seen) is nil.
func (h *lawsRumorsHarness) rankingsMarker(idx int) *int16 {
	h.t.Helper()
	code, body := h.do(http.MethodGet, idx, h.table("/seen"), nil)
	require.Equal(h.t, http.StatusOK, code, string(body))
	var out struct {
		Rankings *int16 `json:"rankings"`
	}
	require.NoError(h.t, json.Unmarshal(body, &out))
	return out.Rankings
}

// markRankings PUTs seat idx's marker and returns the status and the stored value.
func (h *lawsRumorsHarness) markRankings(idx int, update int) (int, *int16) {
	h.t.Helper()
	code, body := h.do(http.MethodPut, idx, h.table("/seen/rankings"), map[string]any{"seen_update": update})
	var out struct {
		SeenUpdate *int16 `json:"seen_update"`
	}
	_ = json.Unmarshal(body, &out)
	return code, out.SeenUpdate
}

// stateRankingsMarker reads the marker the way /state carries it.
func (h *lawsRumorsHarness) stateRankingsMarker(idx int) *int16 {
	h.t.Helper()
	code, body := h.do(http.MethodGet, idx, h.table("/state"), nil)
	require.Equal(h.t, http.StatusOK, code, string(body))
	var state struct {
		Seen struct {
			Rankings *int16 `json:"rankings"`
		} `json:"laws_rumors_seen"`
	}
	require.NoError(h.t, json.Unmarshal(body, &state))
	return state.Seen.Rankings
}

func (h *lawsRumorsHarness) moveTo(phase model.GamePhase, row int16) {
	h.t.Helper()
	require.NoError(
		h.t,
		h.q.SetGamePhase(context.Background(), dbgen.SetGamePhaseParams{ID: h.tg.Game.ID, Phase: phase}),
	)
	require.NoError(
		h.t,
		h.q.SetCurrentRow(context.Background(), dbgen.SetCurrentRowParams{ID: h.tg.Game.ID, CurrentRow: row}),
	)
}

func TestRankingsSeen_AnUnmarkedSeatReadsNullEverywhere(t *testing.T) {
	h := newLawsRumorsHarness(t)
	h.moveTo(model.PhaseMainEvent, 5)
	require.Nil(t, h.rankingsMarker(1))
	require.Nil(t, h.stateRankingsMarker(1))
}

func TestMarkRankingsSeen_MonotonicClampedAndReturnsTheStoredValue(t *testing.T) {
	h := newLawsRumorsHarness(t)
	h.moveTo(model.PhaseMainEvent, 9) // the updates after rows 4 and 8 have run: latest is 8

	code, stored := h.markRankings(1, 0)
	require.Equal(t, http.StatusOK, code)
	require.Equal(t, new(int16(0)), stored, "0 is the Prologue's update, a value and not 'none'")
	require.Equal(t, new(int16(0)), h.rankingsMarker(1))

	_, stored = h.markRankings(1, 4)
	require.Equal(t, new(int16(4)), stored)

	_, stored = h.markRankings(1, 0)
	require.Equal(t, new(int16(4)), stored, "a late or replayed request never moves it back")

	_, stored = h.markRankings(1, 12)
	require.Equal(t, new(int16(8)), stored, "clamped to the game's latest update: 12 hasn't run")
	require.Equal(t, new(int16(8)), h.rankingsMarker(1))
	require.Equal(t, new(int16(8)), h.stateRankingsMarker(1), "GET /state carries the same marker")

	code, _ = h.do(http.MethodPut, 1, h.table("/seen/rankings"), map[string]any{"seen_update": -1})
	require.Equal(t, http.StatusBadRequest, code)
}

func TestMarkRankingsSeen_TwoDevicesAtOnceEndAtTheHigher(t *testing.T) {
	// The order two requests arrive in must not matter.
	for _, order := range [][2]int{{4, 8}, {8, 4}} {
		h := newLawsRumorsHarness(t)
		h.moveTo(model.PhaseMainEvent, 12)
		h.markRankings(1, order[0])
		h.markRankings(1, order[1])
		require.Equal(t, new(int16(8)), h.rankingsMarker(1), "order %v", order)
	}
}

func TestMarkRankingsSeen_OnePlayersMarkerNeverMovesAnothers(t *testing.T) {
	h := newLawsRumorsHarness(t)
	h.moveTo(model.PhaseMainEvent, 9)

	h.markRankings(1, 8)
	require.Equal(t, new(int16(8)), h.rankingsMarker(1))
	require.Nil(t, h.rankingsMarker(0), "the player whose turn it is has their own marker")
	require.Nil(t, h.rankingsMarker(2))
	require.Nil(t, h.stateRankingsMarker(0))

	// Seat 0 marking an older update leaves seat 1's alone, and vice versa.
	h.markRankings(0, 4)
	require.Equal(t, new(int16(4)), h.rankingsMarker(0))
	require.Equal(t, new(int16(8)), h.rankingsMarker(1))
	require.Nil(t, h.rankingsMarker(2))

	// The marker is the viewer's own: it is selected by the viewer's player id and
	// the body of GET /seen carries no player id or roster.
	_, raw := h.do(http.MethodGet, 2, h.table("/seen"), nil)
	var keys map[string]json.RawMessage
	require.NoError(t, json.Unmarshal(raw, &keys))
	require.Len(t, keys, 5, string(raw))
	require.Contains(t, keys, "rankings")
}

func TestMarkRankingsSeen_NothingToSeeBeforeTheMainEvent(t *testing.T) {
	h := newLawsRumorsHarness(t)
	for _, phase := range []model.GamePhase{model.PhaseLobby, model.PhasePrologue} {
		h.moveTo(phase, 1)
		code, stored := h.markRankings(1, 12)
		require.Equal(t, http.StatusOK, code)
		require.Nil(t, stored, "%s: no update has landed, so nothing is stored", phase)
		require.Nil(t, h.rankingsMarker(1))
	}
}

func TestMarkRankingsSeen_TheServerReadsTheDerivationsBoundaries(t *testing.T) {
	// Each row's clamp is that row's latest update: row 4 is still the Prologue's,
	// the advance to row 5 runs the first update. (The pure table is in
	// ranking_latest_test.go; this is the route reading the game row.)
	cases := []struct {
		phase model.GamePhase
		row   int16
		want  int16
	}{
		{model.PhaseMainEvent, 1, 0},
		{model.PhaseMainEvent, 4, 0},
		{model.PhaseMainEvent, 5, 4},
		{model.PhaseMainEvent, 8, 4},
		{model.PhaseMainEvent, 9, 8},
		{model.PhaseMainEvent, 12, 8},
		{model.PhaseMainEvent, 13, 12},
		{model.PhaseShakeUp, 14, 12},
		{model.PhaseEnded, 14, 12},
	}
	for _, c := range cases {
		h := newLawsRumorsHarness(t)
		h.moveTo(c.phase, c.row)
		_, stored := h.markRankings(1, 12)
		require.Equal(t, new(c.want), stored, "%s row %d", c.phase, c.row)
	}
}

func TestMarkRankingsSeen_RefusesASignedOutCaller(t *testing.T) {
	h := newLawsRumorsHarness(t)
	h.moveTo(model.PhaseMainEvent, 5)
	h.tokens = append(h.tokens, "not-a-session")
	code, _ := h.do(http.MethodPut, len(h.tokens)-1, h.table("/seen/rankings"), map[string]any{"seen_update": 4})
	require.Equal(t, http.StatusUnauthorized, code)
}

// The backfill of migration 064 gives every player already in a running game the
// game's current latest update (so no game lights the dot on deploy) and leaves
// lobby and Prologue players at NULL. It also pins the migration's SQL CASE to
// latestRankingUpdate: the two are one table written twice.
func TestMigration064_BackfillsToEachGamesLatestUpdate(t *testing.T) {
	h := newLawsRumorsHarness(t)
	ctx := context.Background()

	raw, err := os.ReadFile("../db/migrations/064_rankings_seen.up.sql")
	require.NoError(t, err)
	_, backfill, found := strings.Cut(string(raw), "INSERT INTO player_laws_rumors_seen")
	require.True(t, found, "the migration holds the backfill statement")
	backfill = "INSERT INTO player_laws_rumors_seen" + backfill

	cases := []struct {
		phase model.GamePhase
		row   int16
	}{
		{model.PhaseLobby, 1}, {model.PhasePrologue, 1},
		{model.PhaseMainEvent, 1}, {model.PhaseMainEvent, 4}, {model.PhaseMainEvent, 5},
		{model.PhaseMainEvent, 8}, {model.PhaseMainEvent, 9}, {model.PhaseMainEvent, 12},
		{model.PhaseMainEvent, 13}, {model.PhaseShakeUp, 14}, {model.PhaseEnded, 14},
	}
	type seat struct {
		playerID int64
		want     *int16
		label    string
	}
	var seats []seat
	for _, c := range cases {
		// One game per case in this harness's database: a second harness would
		// truncate the first one's rows.
		tg := newTestGame(t, h.q, 2)
		require.NoError(t, h.q.SetGamePhase(ctx, dbgen.SetGamePhaseParams{ID: tg.Game.ID, Phase: c.phase}))
		require.NoError(t, h.q.SetCurrentRow(ctx, dbgen.SetCurrentRowParams{ID: tg.Game.ID, CurrentRow: c.row}))
		// The first seat already has a marker row (laws and rumors, NULL rankings),
		// as every player migration 058 backfilled does: the backfill must reach
		// it through ON CONFLICT. The second has none.
		_, err := h.pool.Exec(ctx,
			`INSERT INTO player_laws_rumors_seen (player_id, laws_seen_rev) VALUES ($1, 3)`, tg.Players[0].ID)
		require.NoError(t, err)
		game, err := h.q.GetGameByID(ctx, tg.Game.ID)
		require.NoError(t, err)
		var want *int16
		if u, ok := latestRankingUpdate(game); ok {
			want = new(u)
		}
		for _, p := range tg.Players {
			seats = append(seats, seat{p.ID, want, fmt.Sprintf("%s row %d", c.phase, c.row)})
		}
	}

	_, err = h.pool.Exec(ctx, backfill)
	require.NoError(t, err)

	for _, s := range seats {
		var got *int16
		err := h.pool.QueryRow(ctx,
			`SELECT (SELECT rankings_seen_update FROM player_laws_rumors_seen WHERE player_id = $1)`,
			s.playerID).Scan(&got)
		require.NoError(t, err)
		require.Equal(t, s.want, got, s.label)
	}
}
