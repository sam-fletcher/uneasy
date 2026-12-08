//go:build integration

// handler/tone_raise_integration_test.go — "anyone can raise a tone; only the
// player who raised it can lower it" (migration 072, owner 2026-12-07).
//
// Each player keeps their own setting for each topic and the tile shows the
// strictest. A write stores the caller's own setting; the tile is recomputed
// under a lock on the topic's row. What a viewer is sent is exactly three
// values (the tile, their own setting, their floor), and a game that already had
// tones set when 072 landed keeps them as a floor.
//
// The harness is the Tones one: three seats at a lobby table with seeded topics.

package handler

import (
	"context"
	"encoding/json"
	"net/http"
	"os"
	"strconv"
	"strings"
	"sync"
	"testing"

	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
	"uneasy/model"
)

// toneView is what one viewer is sent for one topic.
type toneView struct {
	ID          int64  `json:"id"`
	Status      string `json:"status"`
	OwnStatus   string `json:"own_status"`
	FloorStatus string `json:"floor_status"`
	Rev         int64  `json:"rev"`
}

// put writes seat idx's own setting and returns the status code and the view
// the writer got back (the PUT's own response).
func (h *lawsRumorsHarness) put(idx int, topicID int64, status string) (int, toneView) {
	h.t.Helper()
	code, body := h.do(
		http.MethodPut,
		idx,
		h.table("/tone/"+strconv.FormatInt(topicID, 10)),
		map[string]any{"status": status},
	)
	var v toneView
	_ = json.Unmarshal(body, &v)
	v.ID = topicID
	return code, v
}

// must is put that has to succeed.
func (h *lawsRumorsHarness) must(idx int, topicID int64, status string) toneView {
	h.t.Helper()
	code, v := h.put(idx, topicID, status)
	require.Equal(h.t, http.StatusOK, code)
	return v
}

// view is seat idx's own view of one topic, read through GET /tone.
func (h *lawsRumorsHarness) view(idx int, topicID int64) toneView {
	h.t.Helper()
	code, body := h.do(http.MethodGet, idx, h.table("/tone"), nil)
	require.Equal(h.t, http.StatusOK, code, string(body))
	var out struct {
		Topics []toneView `json:"topics"`
	}
	require.NoError(h.t, json.Unmarshal(body, &out))
	for _, v := range out.Topics {
		if v.ID == topicID {
			return v
		}
	}
	h.t.Fatalf("topic %d is not in seat %d's view", topicID, idx)
	return toneView{}
}

// stateView is the same view as the game-state bundle carries it.
func (h *lawsRumorsHarness) stateView(idx int, topicID int64) toneView {
	h.t.Helper()
	code, body := h.do(http.MethodGet, idx, h.table("/state"), nil)
	require.Equal(h.t, http.StatusOK, code, string(body))
	var out struct {
		Topics []toneView `json:"tone_topics"`
	}
	require.NoError(h.t, json.Unmarshal(body, &out))
	for _, v := range out.Topics {
		if v.ID == topicID {
			return v
		}
	}
	h.t.Fatalf("topic %d is not in seat %d's state bundle", topicID, idx)
	return toneView{}
}

// stored is the caller's row in tone_settings, "" when they have none.
func (h *lawsRumorsHarness) stored(idx int, topicID int64) string {
	h.t.Helper()
	var s string
	err := h.pool.QueryRow(context.Background(),
		`SELECT COALESCE((SELECT status FROM tone_settings WHERE topic_id = $1 AND player_id = $2), '')`,
		topicID, h.tg.Players[idx].ID).Scan(&s)
	require.NoError(h.t, err)
	return s
}

// toneFrames is the tone.updated frames among what a client has been sent (the
// hub opens every connection with a presence snapshot).
func toneFrames(all []string) []string {
	var out []string
	for _, f := range all {
		if strings.Contains(f, `"type":"`+model.EventToneUpdated+`"`) {
			out = append(out, f)
		}
	}
	return out
}

// tileStatus is the tile's stored status as a plain string.
func (h *lawsRumorsHarness) tileStatus(topicID int64) string {
	h.t.Helper()
	return string(h.tile(topicID).Status)
}

func (h *lawsRumorsHarness) tile(topicID int64) dbgen.ToneTopic {
	h.t.Helper()
	for _, tt := range h.topics() {
		if tt.ID == topicID {
			return tt
		}
	}
	h.t.Fatalf("no topic %d", topicID)
	return dbgen.ToneTopic{}
}

// Raising someone else's tile: the tile moves up, the raiser's floor is the
// other player's setting, and the first player's floor is now the raiser's.
func TestToneRaise_RaisingSomeoneElsesTile(t *testing.T) {
	h := newTonesHarness(t)
	topic := h.topics()[0].ID

	a := h.must(0, topic, "avoid_detail")
	require.Equal(
		t,
		toneView{ID: topic, Status: "avoid_detail", OwnStatus: "avoid_detail", FloorStatus: "default", Rev: a.Rev},
		a,
	)

	b := h.must(1, topic, "never")
	require.Equal(t, "never", b.Status)
	require.Equal(t, "never", b.OwnStatus)
	require.Equal(t, "avoid_detail", b.FloorStatus, "the raiser's floor is the other player's setting")
	require.Greater(t, b.Rev, a.Rev, "the tile moved, so the rev did")

	// Each player's own view, in both places a view comes from.
	for _, read := range []func(int, int64) toneView{h.view, h.stateView} {
		first := read(0, topic)
		require.Equal(t, "never", first.Status)
		require.Equal(t, "avoid_detail", first.OwnStatus)
		require.Equal(t, "never", first.FloorStatus, "the first player now stands on the raiser's Never")
		third := read(2, topic)
		require.Equal(t, "never", third.Status)
		require.Equal(t, "default", third.OwnStatus)
		require.Equal(t, "never", third.FloorStatus)
	}
}

// Coming back down to the floor clears the player's own setting and leaves the
// tile at the floor. It never copies the floor's level into their row.
func TestToneRaise_ComingBackDownToTheFloorClearsYourOwnSetting(t *testing.T) {
	h := newTonesHarness(t)
	topic := h.topics()[0].ID

	h.must(0, topic, "avoid_detail")
	h.must(1, topic, "never")

	down := h.must(1, topic, "default") // the tap that wraps back to the floor
	require.Equal(t, "avoid_detail", down.Status, "the tile settles on the floor")
	require.Equal(t, "default", down.OwnStatus)
	require.Equal(t, "avoid_detail", down.FloorStatus)
	require.Equal(t, "default", h.stored(1, topic), "their row says No opinion, not the floor's level")

	// So the tile is still held by the first player alone, and drops when they do.
	require.Equal(t, "avoid_detail", h.tileStatus(topic))
	h.must(0, topic, "default")
	require.Equal(t, "default", h.tileStatus(topic), "no one holds it any more")
	require.Equal(t, "default", h.view(1, topic).Status)
}

// A setting at or under the floor is stored (the server refuses none for being
// low) and does not lower the tile: that is what makes "only the raiser can
// lower it" hold with no refusal in the way.
func TestToneRaise_ASettingUnderTheFloorIsStoredAndDoesNotLowerTheTile(t *testing.T) {
	h := newTonesHarness(t)
	topic := h.topics()[0].ID

	never := h.must(0, topic, "never")
	under := h.must(1, topic, "include")
	require.Equal(t, "include", h.stored(1, topic), "stored, not refused")
	require.Equal(t, "never", under.Status, "the tile did not move")
	require.Equal(t, "include", under.OwnStatus)
	require.Equal(t, "never", under.FloorStatus)
	require.Equal(t, never.Rev, under.Rev)

	// A write that tries to lower it outright: still stored, still the tile.
	h.must(1, topic, "default")
	require.Equal(t, "never", h.tileStatus(topic))

	// And the stored setting counts once the one above it comes down.
	h.must(1, topic, "include")
	h.must(0, topic, "default")
	require.Equal(t, "include", h.tileStatus(topic), "the lower setting shows once nothing is stricter")
}

// Two players writing one topic at once: the lock makes them take turns, so
// neither misses the other's row when it recomputes. Without it each one sees
// only its own row and the loser's recompute can store the lower tile.
func TestToneRaise_TwoPlayersWritingOneTopicAtOnce(t *testing.T) {
	h := newTonesHarness(t)
	topics := h.topics()
	rounds := min(len(topics), 40)

	for i := range rounds {
		topic := topics[i].ID
		// Alternate which seat raises the higher level, so neither ordering hides it.
		lowSeat, highSeat := 0, 1
		if i%2 == 1 {
			lowSeat, highSeat = 1, 0
		}
		var (
			wg                sync.WaitGroup
			start             = make(chan struct{})
			low, high         toneView
			lowCode, highCode int
		)
		wg.Add(2)
		go func() {
			defer wg.Done()
			<-start
			lowCode, low = h.put(lowSeat, topic, "include")
		}()
		go func() {
			defer wg.Done()
			<-start
			highCode, high = h.put(highSeat, topic, "never")
		}()
		close(start)
		wg.Wait()

		require.Equalf(t, http.StatusOK, lowCode, "round %d", i)
		require.Equalf(t, http.StatusOK, highCode, "round %d", i)
		require.Equalf(t, "never", h.tileStatus(topic), "round %d: the tile is the maximum of both rows", i)
		require.Equalf(t, "include", h.stored(lowSeat, topic), "round %d", i)
		require.Equalf(t, "never", h.stored(highSeat, topic), "round %d", i)
		// The rev on the topic is the last one drawn, and the writer that raised the
		// tile to Never holds it: the lower write can only have drawn an earlier one.
		require.Equalf(t, high.Rev, h.tile(topic).Rev, "round %d: the rev right after both", i)
		require.LessOrEqualf(t, low.Rev, high.Rev, "round %d", i)
		require.Equalf(t, "never", high.Status, "round %d", i)
	}
}

// A write hidden under a stricter setting still tells the table that someone
// touched the topic, because it moves other players' floors, but it draws no
// new rev, so it lights no Tones dot. A write that changes nothing sends nothing.
func TestToneRaise_AHiddenWriteBroadcastsWithoutMovingRev(t *testing.T) {
	h := newTonesHarness(t)
	topic := h.topics()[0].ID
	frames := captureFrames(t, h.manager, h.tg.Game.ID, h.tg.Players[2])

	never := h.must(0, topic, "never")
	require.Len(t, toneFrames(frames()), 1)

	hidden := h.must(1, topic, "include") // under seat 0's Never
	require.Equal(t, never.Rev, hidden.Rev, "the tile did not move, so no rev was drawn")
	require.Equal(t, never.Rev, h.tile(topic).Rev)

	got := toneFrames(frames())
	require.Len(t, got, 2, "the hidden write still broadcast")
	var msg struct {
		Type    string                     `json:"type"`
		Payload map[string]json.RawMessage `json:"payload"`
	}
	require.NoError(t, json.Unmarshal([]byte(got[1]), &msg))
	require.Equal(t, model.EventToneUpdated, msg.Type)
	require.JSONEq(t, `"never"`, string(msg.Payload["status"]), "the broadcast carries the tile, not the setting")
	require.JSONEq(t, strconv.FormatInt(never.Rev, 10), string(msg.Payload["rev"]))

	// The same setting again changes nothing: no row, no rev, no broadcast.
	h.must(1, topic, "include")
	h.must(1, topic, "include")
	require.Len(t, toneFrames(frames()), 2)
	// Nor does No opinion where the player has no row at all.
	h.must(2, topic, "default")
	require.Len(t, toneFrames(frames()), 2)
	require.Empty(t, h.stored(2, topic), "no row is made for No opinion")
}

// The broadcast has never named a player, and still doesn't: the topic, the tile
// and the rev, the same four keys as before the settings were per player.
func TestToneRaise_TheBroadcastStaysAnonymous(t *testing.T) {
	h := newTonesHarness(t)
	topic := h.topics()[0].ID
	frames := captureFrames(t, h.manager, h.tg.Game.ID, h.tg.Players[2])
	h.must(0, topic, "avoid_detail")

	got := toneFrames(frames())
	require.Len(t, got, 1)
	var msg struct {
		Payload map[string]json.RawMessage `json:"payload"`
	}
	require.NoError(t, json.Unmarshal([]byte(got[0]), &msg))
	keys := make([]string, 0, len(msg.Payload))
	for k := range msg.Payload {
		keys = append(keys, k)
	}
	require.ElementsMatch(t, []string{"topic_id", "topic", "status", "rev"}, keys)
}

// A viewer is sent three values per topic and nothing more. At three seats the
// floor is the strictest of the other TWO, so it shows that someone holds a
// level, never which of them or how many.
func TestToneRaise_ViewsCarryNoSettingBeyondYourFloor(t *testing.T) {
	h := newTonesHarness(t)
	topic := h.topics()[0].ID
	h.must(0, topic, "include")
	h.must(1, topic, "avoid_detail")

	// Seat 2 stands on Avoid detail: the Include under it is not visible.
	for name, v := range map[string]toneView{"GET /tone": h.view(2, topic), "state": h.stateView(2, topic)} {
		require.Equal(t, "avoid_detail", v.Status, name)
		require.Equal(t, "avoid_detail", v.FloorStatus, name)
		require.Equal(t, "default", v.OwnStatus, name)
	}
	// Seat 0 sees the strictest of the others, which is seat 1's.
	require.Equal(t, "avoid_detail", h.view(0, topic).FloorStatus)
	// Seat 1's floor is seat 0's Include, the only other setting held.
	require.Equal(t, "include", h.view(1, topic).FloorStatus)

	// Exactly these keys come back, from the list, the bundle and the write, and
	// nothing in any body names a player or counts how many hold a level.
	want := []string{"id", "game_id", "topic", "status", "rev", "own_status", "floor_status"}
	for name, body := range map[string][]byte{
		"GET /tone": func() []byte { _, b := h.do(http.MethodGet, 2, h.table("/tone"), nil); return b }(),
		"state":     func() []byte { _, b := h.do(http.MethodGet, 2, h.table("/state"), nil); return b }(),
	} {
		var wrapped map[string]json.RawMessage
		require.NoError(t, json.Unmarshal(body, &wrapped), name)
		key := "topics"
		if name == "state" {
			key = "tone_topics"
		}
		var rows []map[string]json.RawMessage
		require.NoError(t, json.Unmarshal(wrapped[key], &rows), name)
		require.NotEmpty(t, rows, name)
		for _, row := range rows {
			keys := make([]string, 0, len(row))
			for k := range row {
				keys = append(keys, k)
			}
			require.ElementsMatch(t, want, keys, name)
		}
	}
	_, putBody := h.do(
		http.MethodPut,
		2,
		h.table("/tone/"+strconv.FormatInt(topic, 10)),
		map[string]any{"status": "default"},
	)
	var put map[string]json.RawMessage
	require.NoError(t, json.Unmarshal(putBody, &put))
	putKeys := make([]string, 0, len(put))
	for k := range put {
		putKeys = append(putKeys, k)
	}
	require.ElementsMatch(t, []string{"topic_id", "status", "own_status", "floor_status", "rev"}, putKeys)
	for _, banned := range []string{"player", "count", "settings", "holders"} {
		require.NotContains(t, strings.ToLower(string(putBody)), banned)
	}
}

// A topic added after the game began has no settings yet.
func TestToneRaise_AnAddedTopicStartsWithNoFloor(t *testing.T) {
	h := newTonesHarness(t)
	code, body := h.do(http.MethodPost, 0, h.table("/tone"), map[string]any{"topic": "ferries"})
	require.Equal(t, http.StatusCreated, code, string(body))
	var added struct {
		Topic toneView `json:"topic"`
	}
	require.NoError(t, json.Unmarshal(body, &added))
	require.Equal(t, "default", added.Topic.Status)
	require.Equal(t, "default", added.Topic.OwnStatus)
	require.Equal(t, "default", added.Topic.FloorStatus)
}

// 072's backfill, run against a game that was set up the old way. The statement
// is read out of the migration file, so the test runs the migration's own SQL.
func TestToneRaise_AToneSetBeforeTheMigrationIsAFloorUnderEveryPlayer(t *testing.T) {
	h := newTonesHarness(t)
	ctx := context.Background()
	topics := h.topics()
	old, soft, untouched := topics[0].ID, topics[1].ID, topics[2].ID

	// The game as it was before 072: statuses with no player behind them.
	_, err := h.pool.Exec(ctx, `DELETE FROM tone_settings WHERE topic_id = ANY($1)`, []int64{old, soft, untouched})
	require.NoError(t, err)
	_, err = h.pool.Exec(ctx, `UPDATE tone_topics SET status = 'never' WHERE id = $1`, old)
	require.NoError(t, err)
	_, err = h.pool.Exec(ctx, `UPDATE tone_topics SET status = 'include' WHERE id = $1`, soft)
	require.NoError(t, err)
	revBefore := h.tile(old).Rev

	// Another table, already past the lobby: its tiles are left alone.
	locked := newTestGame(t, h.q, 2)
	require.NoError(t, h.q.SetGamePhase(ctx, dbgen.SetGamePhaseParams{ID: locked.Game.ID, Phase: model.PhaseMainEvent}))
	_, err = h.pool.Exec(
		ctx,
		`INSERT INTO tone_topics (game_id, topic, status) VALUES ($1, 'sealed', 'never')`,
		locked.Game.ID,
	)
	require.NoError(t, err)

	raw, err := os.ReadFile("../db/migrations/072_tone_settings.up.sql")
	require.NoError(t, err)
	sql := string(raw)
	at := strings.Index(sql, "\nINSERT INTO tone_settings")
	require.Positive(t, at, "the backfill statement is in the migration")
	_, err = h.pool.Exec(ctx, sql[at:])
	require.NoError(t, err)

	for seat := range h.tg.Players {
		require.Equal(t, "never", h.stored(seat, old), "every seated player holds a copy")
		v := h.view(seat, old)
		require.Equal(t, "never", v.Status)
		require.Equal(t, "never", v.OwnStatus)
		// Every copy is a tie (the floor equals each player's own), so the client
		// draws no arrow on anyone's sheet and a tap takes it down.
		require.Equal(t, "never", v.FloorStatus, "each player stands on everyone else's copy")
		require.Empty(t, h.stored(seat, untouched), "No opinion makes no rows")
	}
	require.Equal(t, revBefore, h.tile(old).Rev, "the backfill leaves rev alone, or every dot lights on deploy")
	var n int
	require.NoError(t, h.pool.QueryRow(ctx,
		`SELECT count(*) FROM tone_settings s JOIN tone_topics t ON t.id = s.topic_id WHERE t.game_id = $1`,
		locked.Game.ID).Scan(&n))
	require.Zero(t, n, "a locked game shows only the tile, which does not change")

	// It drops only once every holder has come back down, each by the tap the
	// client sends for a Never over a floor of Never: store No opinion (a tie at
	// the top wraps, it is not stuck).
	h.must(0, old, "default")
	first := h.view(0, old)
	require.Equal(t, "never", first.Status, "one player cannot lower it alone")
	require.Equal(t, "default", first.OwnStatus)
	require.Equal(t, "never", first.FloorStatus, "now the others hold it above theirs: the arrow, and nothing higher")
	h.must(1, old, "default")
	require.Equal(t, "never", h.tileStatus(old))
	last := h.view(2, old)
	require.Equal(t, "never", last.OwnStatus, "the last holder is alone on it")
	require.Equal(t, "default", last.FloorStatus, "nobody stands under theirs, so their tap takes the tile down")
	h.must(2, old, "default")
	require.Equal(t, "default", h.tileStatus(old))
	require.Greater(t, h.tile(old).Rev, revBefore, "and the drop is a change like any other")

	// A softer old tone works the same way.
	h.must(0, soft, "default")
	h.must(1, soft, "default")
	require.Equal(t, "include", h.tileStatus(soft))
	h.must(2, soft, "default")
	require.Equal(t, "default", h.tileStatus(soft))
}
