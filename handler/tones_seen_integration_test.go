//go:build integration

// handler/tones_seen_integration_test.go — the per-player marker behind the blue
// dot on the Tones row of the chat header (migration 068): a revision drawn when
// a tone really changes, the route that moves a player's marker, the clamp to the
// game's newest revision, one player's marker never reaching another's, the
// writer's marker staying put on their own write, and the backfill's promise
// that no running game lights the dot on deploy.

package handler

import (
	"context"
	"encoding/json"
	"net/http"
	"os"
	"strconv"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"

	"uneasy/db"
	dbgen "uneasy/db/gen"
	"uneasy/model"
)

// newTonesHarness is the Laws/Rumors harness with a game that has tone topics and
// is in a phase where tones can still be edited.
func newTonesHarness(t *testing.T) *lawsRumorsHarness {
	t.Helper()
	h := newLawsRumorsHarness(t)
	h.moveTo(model.PhaseLobby, 1)
	require.NoError(t, db.SeedDefaultToneTopics(context.Background(), h.q, h.tg.Game.ID))
	return h
}

// tonesMarker is the marker as GET /seen reports it.
func (h *lawsRumorsHarness) tonesMarker(idx int) int64 {
	h.t.Helper()
	code, body := h.do(http.MethodGet, idx, h.table("/seen"), nil)
	require.Equal(h.t, http.StatusOK, code, string(body))
	var out struct {
		Tones int64 `json:"tones"`
	}
	require.NoError(h.t, json.Unmarshal(body, &out))
	return out.Tones
}

// markTones PUTs seat idx's marker and returns the status and the stored value.
func (h *lawsRumorsHarness) markTones(idx int, rev int64) (int, int64) {
	h.t.Helper()
	code, body := h.do(http.MethodPut, idx, h.table("/seen/tones"), map[string]any{"seen_rev": rev})
	var out struct {
		SeenRev int64 `json:"seen_rev"`
	}
	_ = json.Unmarshal(body, &out)
	return code, out.SeenRev
}

// stateTonesMarker reads the marker the way /state carries it.
func (h *lawsRumorsHarness) stateTonesMarker(idx int) int64 {
	h.t.Helper()
	code, body := h.do(http.MethodGet, idx, h.table("/state"), nil)
	require.Equal(h.t, http.StatusOK, code, string(body))
	var state struct {
		Seen struct {
			Tones int64 `json:"tones"`
		} `json:"laws_rumors_seen"`
	}
	require.NoError(h.t, json.Unmarshal(body, &state))
	return state.Seen.Tones
}

// setTone cycles a topic to `status` as seat idx and returns the rev it came back with.
func (h *lawsRumorsHarness) setTone(idx int, topicID int64, status string) int64 {
	h.t.Helper()
	code, body := h.do(
		http.MethodPut,
		idx,
		h.table("/tone/"+strconv.FormatInt(topicID, 10)),
		map[string]any{"status": status},
	)
	require.Equal(h.t, http.StatusOK, code, string(body))
	var out struct {
		Rev int64 `json:"rev"`
	}
	require.NoError(h.t, json.Unmarshal(body, &out))
	return out.Rev
}

func (h *lawsRumorsHarness) topics() []dbgen.ToneTopic {
	h.t.Helper()
	topics, err := h.q.ListToneTopics(context.Background(), h.tg.Game.ID)
	require.NoError(h.t, err)
	require.GreaterOrEqual(h.t, len(topics), 3)
	return topics
}

func (h *lawsRumorsHarness) newestToneRev() int64 {
	var top int64
	for _, tt := range h.topics() {
		top = max(top, tt.Rev)
	}
	return top
}

// A running game, a seated player and seeded topics all start with nothing new:
// seeded and pre-068 topics sit at rev 0, and so does every marker. This is the
// whole backfill (the migration adds columns that default to 0), so nothing lights
// on deploy. A topic row written the old way, with no rev at all, reads 0 too.
func TestTonesSeen_ExistingGamesStartWithoutADot(t *testing.T) {
	h := newTonesHarness(t)
	ctx := context.Background()

	_, err := h.pool.Exec(ctx,
		`INSERT INTO tone_topics (game_id, topic, status) VALUES ($1, 'an old row', 'never')`, h.tg.Game.ID)
	require.NoError(t, err)

	require.Zero(t, h.newestToneRev(), "seeded and pre-068 topics have not been changed")
	for i := range h.tg.Players {
		require.Zero(t, h.tonesMarker(i))
		require.Zero(t, h.stateTonesMarker(i))
	}

	// The migration itself adds the two columns at 0 and backfills nothing.
	raw, err := os.ReadFile("../db/migrations/068_tones_seen.up.sql")
	require.NoError(t, err)
	sql := string(raw)
	require.Contains(t, sql, "ADD COLUMN rev BIGINT NOT NULL DEFAULT 0")
	require.Contains(t, sql, "ADD COLUMN tones_seen_rev BIGINT NOT NULL DEFAULT 0")
	for line := range strings.SplitSeq(sql, "\n") {
		if strings.HasPrefix(strings.TrimSpace(line), "--") {
			continue
		}
		require.NotContains(t, strings.ToUpper(line), "UPDATE ", "a backfill would be a dot waiting to light")
	}
}

func TestTonesRev_DrawnOnARealChangeAndAddNeverOnANoOp(t *testing.T) {
	h := newTonesHarness(t)
	first := h.topics()[0]

	rev1 := h.setTone(0, first.ID, "include")
	require.Positive(t, rev1, "a real change draws a rev")
	require.Equal(t, rev1, h.newestToneRev())

	// Setting the status it already has is a no-op: the rev stays, so no dot lights.
	require.Equal(t, rev1, h.setTone(1, first.ID, "include"), "a no-op write returns the unchanged rev")
	require.Equal(t, rev1, h.newestToneRev())

	rev2 := h.setTone(1, first.ID, "never")
	require.Greater(t, rev2, rev1)

	// Adding a topic is a change too.
	code, body := h.do(http.MethodPost, 2, h.table("/tone"), map[string]any{"topic": "ferries"})
	require.Equal(t, http.StatusCreated, code, string(body))
	var added struct {
		Topic dbgen.ToneTopic `json:"topic"`
	}
	require.NoError(t, json.Unmarshal(body, &added))
	require.Greater(t, added.Topic.Rev, rev2)
	require.Equal(t, added.Topic.Rev, h.newestToneRev())
}

func TestMarkTonesSeen_MonotonicClampedAndReturnsTheStoredValue(t *testing.T) {
	h := newTonesHarness(t)
	topics := h.topics()
	a := h.setTone(1, topics[0].ID, "include")
	b := h.setTone(1, topics[1].ID, "never")
	require.Greater(t, b, a)

	code, stored := h.markTones(0, a)
	require.Equal(t, http.StatusOK, code)
	require.Equal(t, a, stored)
	require.Equal(t, a, h.tonesMarker(0))

	_, stored = h.markTones(0, 0)
	require.Equal(t, a, stored, "a late or replayed request never moves it back")

	_, stored = h.markTones(0, b+1000)
	require.Equal(
		t,
		b,
		stored,
		"clamped to the game's newest tone rev: a client can't mark changes that haven't happened",
	)
	require.Equal(t, b, h.tonesMarker(0))
	require.Equal(t, b, h.stateTonesMarker(0), "GET /state carries the same marker")

	code, _ = h.do(http.MethodPut, 0, h.table("/seen/tones"), map[string]any{"seen_rev": -1})
	require.Equal(t, http.StatusBadRequest, code)
}

func TestMarkTonesSeen_TwoDevicesAtOnceEndAtTheHigher(t *testing.T) {
	for _, order := range [][2]int{{0, 1}, {1, 0}} {
		h := newTonesHarness(t)
		topics := h.topics()
		revs := []int64{h.setTone(1, topics[0].ID, "include"), h.setTone(1, topics[1].ID, "never")}
		h.markTones(0, revs[order[0]])
		h.markTones(0, revs[order[1]])
		require.Equal(t, revs[1], h.tonesMarker(0), "order %v", order)
	}
}

func TestMarkTonesSeen_OnePlayersMarkerNeverReachesAnother(t *testing.T) {
	h := newTonesHarness(t)
	topics := h.topics()
	a := h.setTone(2, topics[0].ID, "include")
	b := h.setTone(2, topics[1].ID, "never")

	h.markTones(1, b)
	require.Equal(t, b, h.tonesMarker(1))
	require.Zero(t, h.tonesMarker(0), "another player's marker is their own")
	require.Zero(t, h.stateTonesMarker(0))

	h.markTones(0, a)
	require.Equal(t, a, h.tonesMarker(0))
	require.Equal(t, b, h.tonesMarker(1))

	// The one new key on GET /seen is the viewer's own number: nobody else's marker
	// or player id rides along. (The count is pinned in seen_markers_integration_test.)
	_, raw := h.do(http.MethodGet, 0, h.table("/seen"), nil)
	var keys map[string]json.RawMessage
	require.NoError(t, json.Unmarshal(raw, &keys))
	require.Contains(t, keys, "tones")
}

// An author catch-up on the server would move the writer's marker to their own
// rev and swallow other players' earlier changes the writer never saw. So the
// server does not catch the writer up: the sheet reports what it shows instead.
func TestTonesSeen_ASeatsOwnWriteDoesNotMoveItsMarker(t *testing.T) {
	h := newTonesHarness(t)
	topics := h.topics()
	h.setTone(1, topics[0].ID, "include") // someone else, unseen by seat 0
	h.setTone(0, topics[1].ID, "never")   // seat 0's own change, after it

	require.Zero(t, h.tonesMarker(0), "the writer's marker stays: the earlier change is still unseen")
	require.Zero(t, h.tonesMarker(1))
	require.Zero(t, h.tonesMarker(2))
}

// Tones are anonymous by design: the topic rows (in /state) and the tone.updated
// payload carry a bare counter and nothing that names a player. A viewer's row
// adds their own setting and their floor (migration 072), and no one else's:
// tone_raise_integration_test.go pins what those two may and may not reveal.
func TestTonesSeen_NoAuthorAnywhereInTheTopicList(t *testing.T) {
	h := newTonesHarness(t)
	h.setTone(1, h.topics()[0].ID, "include")

	code, body := h.do(http.MethodGet, 0, h.table("/state"), nil)
	require.Equal(t, http.StatusOK, code)
	var state struct {
		Topics []map[string]json.RawMessage `json:"tone_topics"`
	}
	require.NoError(t, json.Unmarshal(body, &state))
	require.NotEmpty(t, state.Topics)
	for _, row := range state.Topics {
		keys := make([]string, 0, len(row))
		for k := range row {
			keys = append(keys, k)
		}
		require.ElementsMatch(
			t,
			[]string{"id", "game_id", "topic", "status", "rev", "own_status", "floor_status"},
			keys,
		)
	}

	// The broadcast the handlers send: the payload's JSON keys, exactly.
	payload, err := json.Marshal(model.ToneUpdatedPayload{TopicID: 1, Topic: "x", Status: model.ToneNever, Rev: 5})
	require.NoError(t, err)
	var wire map[string]json.RawMessage
	require.NoError(t, json.Unmarshal(payload, &wire))
	wireKeys := make([]string, 0, len(wire))
	for k := range wire {
		wireKeys = append(wireKeys, k)
	}
	require.ElementsMatch(t, []string{"topic_id", "topic", "status", "rev"}, wireKeys)
}

func TestMarkTonesSeen_RefusesANonMemberAndASignedOutCaller(t *testing.T) {
	h := newTonesHarness(t)

	outsider := newTestGame(t, h.q, 2)
	tok, err := db.NewCookieToken()
	require.NoError(t, err)
	_, err = h.q.CreateSession(context.Background(), dbgen.CreateSessionParams{
		Token: tok, AccountID: outsider.Players[0].AccountID,
	})
	require.NoError(t, err)

	h.tokens = append(h.tokens, tok)
	code, _ := h.do(http.MethodPut, len(h.tokens)-1, h.table("/seen/tones"), map[string]any{"seen_rev": 1})
	require.Equal(t, http.StatusForbidden, code, "someone with no seat at this table")

	h.tokens = append(h.tokens, "not-a-session")
	code, _ = h.do(http.MethodPut, len(h.tokens)-1, h.table("/seen/tones"), map[string]any{"seen_rev": 1})
	require.Equal(t, http.StatusUnauthorized, code, "no session")
}
