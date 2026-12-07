//go:build integration

// handler/scene_record_claim_integration_test.go — ending a scene with a line for
// the Public Record, and claiming a peer in chat (DECISIONS, "Setting a scene:
// prompts and suggestions"). Both are public log lines; both have a race.

package handler

import (
	"context"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// systemPostsOf returns the table's system posts with the given code, in order.
func (h *postsHarness) systemPostsOf(code string) []map[string]any {
	h.t.Helper()
	status, out := h.do("GET", 0, h.tablePath("/posts"), nil)
	require.Equal(h.t, http.StatusOK, status)
	var got []map[string]any
	for _, p := range out["posts"].([]any) {
		post := p.(map[string]any)
		if post["system_code"] == code {
			got = append(got, post)
		}
	}
	return got
}

func (h *postsHarness) sceneEntryBodies() []string {
	h.t.Helper()
	entries, err := h.q.ListSceneEntries(context.Background(), h.tg.Game.ID)
	require.NoError(h.t, err)
	bodies := make([]string, len(entries))
	for i, e := range entries {
		bodies[i] = e.Body
	}
	return bodies
}

func (h *postsHarness) endPath() string { return h.tablePath("/end-scene") }

// TestEndScene_TheLineIsRequired: no line, a blank one or a long one is a 400 that
// leaves the scene running and writes nothing. The refusal for no line is worded
// for a tab that predates the field, which shows the message as-is.
func TestEndScene_TheLineIsRequired(t *testing.T) {
	ps := newPingScene(t, 2)

	code, out := ps.do("POST", 0, ps.endPath(), nil)
	require.Equal(t, http.StatusBadRequest, code, "%v", out)
	assert.Equal(t,
		"Write a line for the Public Record to end the scene. If you can't see that field, reload the page.",
		out["error"])

	code, _ = ps.do("POST", 0, ps.endPath(), map[string]any{"record_line": "   "})
	assert.Equal(t, http.StatusBadRequest, code, "a blank line is no line")

	code, out = ps.do("POST", 0, ps.endPath(), map[string]any{"record_line": strings.Repeat("x", maxRecordLineLen+1)})
	assert.Equal(t, http.StatusBadRequest, code, "%v", out)

	active, err := loadActiveScene(context.Background(), ps.q, ps.tg.Game.ID)
	require.NoError(t, err)
	assert.NotNil(t, active, "a refused end leaves the scene running")
	assert.Empty(t, ps.sceneEntryBodies())
	assert.Empty(t, ps.systemPostsOf("scene.ended"))

	// Exactly at the cap is fine.
	code, out = ps.do("POST", 0, ps.endPath(), map[string]any{"record_line": strings.Repeat("x", maxRecordLineLen)})
	assert.Equal(t, http.StatusOK, code, "%v", out)
}

// TestEndScene_TheLineIsTheRecordEntry: the entry reads "Scene: <line>" (the prefix
// the client keys on), and the scene.ended post carries the line for the chat to
// fold the scene to.
func TestEndScene_TheLineIsTheRecordEntry(t *testing.T) {
	ps := newPingScene(t, 2)

	code, out := ps.do("POST", 0, ps.endPath(), map[string]any{"record_line": "  Ott refuses the crown.  "})
	require.Equal(t, http.StatusOK, code, "%v", out)

	assert.Equal(t, []string{"Scene: Ott refuses the crown."}, ps.sceneEntryBodies())
	ended := ps.systemPostsOf("scene.ended")
	require.Len(t, ended, 1)
	data := ended[0]["system_data"].(map[string]any)
	assert.Equal(t, "Ott refuses the crown.", data["record_line"])
	assert.NotContains(t, ended[0]["body"], "Ott refuses", "the body stays the plain 'ends the scene'")
}

// TestEndScene_DoubleTapMakesOneEntry: two requests racing to end one scene both see
// it active, but only one UPDATE matches, so one entry and one scene.ended post are
// written and the other request is a 409, never a second entry.
func TestEndScene_DoubleTapMakesOneEntry(t *testing.T) {
	for range 5 {
		ps := newPingScene(t, 2)
		codes := make([]int, 2)
		var wg sync.WaitGroup
		for i := range codes {
			wg.Go(func() {
				codes[i], _ = ps.do("POST", 0, ps.endPath(), map[string]any{"record_line": "The mill burns."})
			})
		}
		wg.Wait()
		ok, conflict := 0, 0
		for _, c := range codes {
			switch c {
			case http.StatusOK:
				ok++
			case http.StatusConflict:
				conflict++
			}
		}
		assert.Equal(t, 1, ok, "codes %v", codes)
		assert.Equal(t, 1, conflict, "codes %v: the loser is a 409", codes)
		assert.Len(t, ps.sceneEntryBodies(), 1, "one entry")
		assert.Len(t, ps.systemPostsOf("scene.ended"), 1, "one scene.ended post")
	}

	// And the sequential tap, once the scene has ended.
	ps := newPingScene(t, 2)
	code, _ := ps.do("POST", 0, ps.endPath(), map[string]any{"record_line": "One."})
	require.Equal(t, http.StatusOK, code)
	code, _ = ps.do("POST", 0, ps.endPath(), map[string]any{"record_line": "Two."})
	assert.Equal(t, http.StatusConflict, code)
	assert.Equal(t, []string{"Scene: One."}, ps.sceneEntryBodies())
}

func (h *postsHarness) claimPath(sceneID int64) string {
	return h.tablePath("/scenes/" + strconv.FormatInt(sceneID, 10) + "/claim-peer")
}

func (ps *pingScene) activeSceneID() int64 {
	ps.t.Helper()
	sc, err := loadActiveScene(context.Background(), ps.q, ps.tg.Game.ID)
	require.NoError(ps.t, err)
	require.NotNil(ps.t, sc)
	return sc.ID
}

// TestClaimScenePeer_PostsALogLine: a claim writes one public scene.peer_claimed
// post, at the Default tier so "Hide edits" leaves it showing, anchored to the scene.
func TestClaimScenePeer_PostsALogLine(t *testing.T) {
	ps := newPingScene(t, 3)
	sid := ps.activeSceneID()

	code, out := ps.do("POST", 1, ps.claimPath(sid), map[string]any{"peer_asset_id": ps.unclaimed.ID})
	require.Equal(t, http.StatusOK, code, "%v", out)

	posts := ps.systemPostsOf("scene.peer_claimed")
	require.Len(t, posts, 1)
	post := posts[0]
	assert.Equal(t, float64(50), post["severity"], "a player's notable action, not a trace")
	assert.Equal(t, float64(sid), post["scene_id"])
	assert.Contains(t, post["body"], " now plays **Old Wren**")
	assert.Contains(t, post["body"], "@@"+strconv.FormatInt(ps.pid(1), 10)+"|", "the player's mark")
	data := post["system_data"].(map[string]any)
	assert.Equal(t, float64(sid), data["scene_id"])
	assert.Equal(t, float64(ps.unclaimed.ID), data["peer_asset_id"])
	assert.Equal(t, float64(ps.pid(1)), data["player_id"])

	// A double tap by the same player is fine and announces nothing twice.
	code, _ = ps.do("POST", 1, ps.claimPath(sid), map[string]any{"peer_asset_id": ps.unclaimed.ID})
	assert.Equal(t, http.StatusOK, code)
	assert.Len(t, ps.systemPostsOf("scene.peer_claimed"), 1)
}

// TestClaimScenePeer_TwoClaimOneWins: two players tapping the same peer: one wins,
// the other gets the 409 the client shows as "Someone else just claimed them."
// and no second post. The focus player can't claim at all.
func TestClaimScenePeer_TwoClaimOneWins(t *testing.T) {
	for range 5 {
		ps := newPingScene(t, 3)
		sid := ps.activeSceneID()

		codes := make([]int, 2)
		errs := make([]any, 2)
		var wg sync.WaitGroup
		for i := range codes {
			wg.Go(func() {
				var out map[string]any
				codes[i], out = ps.do("POST", i+1, ps.claimPath(sid), map[string]any{"peer_asset_id": ps.unclaimed.ID})
				errs[i] = out["error"]
			})
		}
		wg.Wait()
		ok, loser := 0, -1
		for i, c := range codes {
			if c == http.StatusOK {
				ok++
			} else {
				loser = i
			}
		}
		require.Equal(t, 1, ok, "codes %v", codes)
		assert.Equal(t, http.StatusConflict, codes[loser])
		assert.Equal(t, "Someone else just claimed them.", errs[loser])
		assert.Len(t, ps.systemPostsOf("scene.peer_claimed"), 1, "the loser announces nothing")
	}

	ps := newPingScene(t, 3)
	sid := ps.activeSceneID()
	code, _ := ps.do("POST", 0, ps.claimPath(sid), map[string]any{"peer_asset_id": ps.unclaimed.ID})
	assert.Equal(t, http.StatusForbidden, code, "the focus player can't claim")
	assert.Empty(t, ps.systemPostsOf("scene.peer_claimed"))
}
