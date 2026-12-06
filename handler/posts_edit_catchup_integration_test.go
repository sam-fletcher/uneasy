//go:build integration

// handler/posts_edit_catchup_integration_test.go — the reconnect catch-up
// (GET /posts?after=) also returns the posts a client already holds that were
// edited since it last synced. Without it a player who was offline during an
// edit sees the old words until a full reload: the edit was announced by a
// WebSocket event they never received.

package handler

import (
	"context"
	"fmt"
	"net/http"
	"net/url"
	"strconv"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"uneasy/db"
	dbgen "uneasy/db/gen"
)

// catchUp is what the client's reconnectResync asks: posts after `after`, and
// the edits since `since` among the window's posts from `from`.
func (h *postsHarness) catchUp(idx int, after, from int64, since string) (int, map[string]any) {
	q := url.Values{"after": {strconv.FormatInt(after, 10)}}
	if since != "" {
		q.Set("edited_since", since)
		q.Set("edited_from", strconv.FormatInt(from, 10))
	}
	return h.do("GET", idx, h.tablePath("/posts?"+q.Encode()), nil)
}

func editedIDs(t *testing.T, out map[string]any) []int64 {
	t.Helper()
	raw, ok := out["edited_posts"].([]any)
	require.True(t, ok, "edited_posts must be an array: %v", out["edited_posts"])
	ids := []int64{}
	for _, v := range raw {
		ids = append(ids, int64(v.(map[string]any)["id"].(float64)))
	}
	return ids
}

func TestCatchUp_ReturnsAnEditMadeBetweenTwoCatchUps(t *testing.T) {
	h := newPostsHarness(t, 2)

	// alice's older message (to be left alone), then bob's, which will be edited.
	_, a := h.say(0, map[string]any{"body": "alice, untouched"})
	_, b := h.say(1, map[string]any{"body": "bob, first draft"})
	aID, bID := idOf(a), idOf(b)

	// bob's player is offline from here: his first catch-up gives him a baseline.
	code, first := h.catchUp(1, bID, aID, "1970-01-01T00:00:00Z")
	require.Equal(t, http.StatusOK, code, "%v", first)
	serverTime, ok := first["server_time"].(string)
	require.True(t, ok, "the catch-up gives back the server's clock: %v", first["server_time"])
	assert.Empty(t, editedIDs(t, first), "nothing has been edited yet")

	// bob edits, then alice (a different player) catches up from her own baseline.
	code, out := h.edit(1, bID, map[string]any{"body": "bob, final words"})
	require.Equal(t, http.StatusOK, code, "%v", out)

	code, second := h.catchUp(0, bID, aID, serverTime)
	require.Equal(t, http.StatusOK, code, "%v", second)
	require.Equal(t, []int64{bID}, editedIDs(t, second), "the edited post comes back, the unedited one does not")
	edited := second["edited_posts"].([]any)[0].(map[string]any)
	assert.Equal(t, "bob, final words", edited["body"])
	assert.NotNil(t, edited["edited_at"])
	assert.Equal(t, false, second["edited_has_more"])

	// A catch-up from the clock the second one returned has nothing to say.
	// (The overlap re-sends a very recent edit, so look at a time well past it.)
	later := time.Now().Add(time.Minute).UTC().Format(time.RFC3339Nano)
	code, third := h.catchUp(0, bID, aID, later)
	require.Equal(t, http.StatusOK, code)
	assert.Empty(t, editedIDs(t, third))
}

func TestCatchUp_EditWindowIsTheClients(t *testing.T) {
	h := newPostsHarness(t, 2)
	_, a := h.say(0, map[string]any{"body": "old, outside the window"})
	_, b := h.say(1, map[string]any{"body": "inside"})
	aID, bID := idOf(a), idOf(b)
	// A newer post than the client's newest (it arrives in `posts`, not `edited_posts`).
	_, c := h.say(0, map[string]any{"body": "newer than the window"})
	cID := idOf(c)
	_, ed := h.edit(0, cID, map[string]any{"body": "newer, edited"})
	require.NotNil(t, ed["post"])
	// An edit on the oldest post is not allowed once alice has a later message, so edit via SQL.
	_, err := h.pool.Exec(context.Background(), `UPDATE scene_posts SET edited_at = now() WHERE id = $1`, aID)
	require.NoError(t, err)

	// The window is [bID, bID]: alice's old post is below it, c above.
	code, out := h.catchUp(1, bID, bID, "1970-01-01T00:00:00Z")
	require.Equal(t, http.StatusOK, code, "%v", out)
	assert.Empty(t, editedIDs(t, out), "neither an edit below the window nor one after it belongs in edited_posts")
	posts := out["posts"].([]any)
	require.Len(t, posts, 1)
	assert.Equal(
		t,
		"newer, edited",
		posts[0].(map[string]any)["body"],
		"the newer post arrives in posts, already edited",
	)
}

func TestCatchUp_OldEditsAreNotResent(t *testing.T) {
	h := newPostsHarness(t, 2)
	_, a := h.say(0, map[string]any{"body": "x"})
	aID := idOf(a)
	_, err := h.pool.Exec(context.Background(),
		`UPDATE scene_posts SET edited_at = now() - interval '1 hour' WHERE id = $1`, aID)
	require.NoError(t, err)

	since := time.Now().UTC().Format(time.RFC3339Nano)
	_, out := h.catchUp(0, aID, aID, since)
	assert.Empty(t, editedIDs(t, out), "an edit from before the client's last sync is not sent again")

	// But one just inside the overlap is: edited_at is a transaction's start, so
	// an edit that began before the list was read and committed after it must
	// still be found.
	_, err = h.pool.Exec(context.Background(),
		`UPDATE scene_posts SET edited_at = now() - interval '3 seconds' WHERE id = $1`, aID)
	require.NoError(t, err)
	_, out = h.catchUp(0, aID, aID, since)
	assert.Equal(t, []int64{aID}, editedIDs(t, out))
}

func TestCatchUp_AdditiveForOldClients(t *testing.T) {
	h := newPostsHarness(t, 2)
	_, a := h.say(0, map[string]any{"body": "x"})
	code, out := h.catchUp(1, idOf(a)-1, 0, "")
	require.Equal(t, http.StatusOK, code, "%v", out)
	assert.NotContains(t, out, "edited_posts", "a catch-up that doesn't ask gets no edited_posts")
	for _, k := range []string{"posts", "has_more_before", "has_more_after", "last_read_post_id"} {
		assert.Contains(t, out, k, "the original envelope is intact")
	}
	assert.Contains(t, out, "server_time")

	_, initial := h.do("GET", 1, h.tablePath("/posts"), nil)
	assert.Contains(t, initial, "server_time", "the initial window gives the first baseline")
}

func TestCatchUp_RefusesWhatThePostListRefuses(t *testing.T) {
	h := newPostsHarness(t, 2)
	_, a := h.say(0, map[string]any{"body": "x"})
	aID := idOf(a)

	// Not a member of the game: same refusal as the list itself, edits or not.
	other := newTestGame(t, h.q, 2)
	tok, err := db.NewCookieToken()
	require.NoError(t, err)
	_, err = h.q.CreateSession(context.Background(), dbgen.CreateSessionParams{
		Token: tok, AccountID: other.Players[0].AccountID,
	})
	require.NoError(t, err)
	path := h.tablePath(fmt.Sprintf("/posts?after=0&edited_since=1970-01-01T00:00:00Z&edited_from=%d", aID))
	h.tokens = append(h.tokens, tok)
	plain, _ := h.do("GET", 2, h.tablePath("/posts?after=0"), nil)
	withEdits, body := h.do("GET", 2, path, nil)
	assert.NotEqual(t, http.StatusOK, plain)
	assert.Equal(t, plain, withEdits, "asking for edits changes nothing about who may read")
	assert.NotContains(t, body, "edited_posts")

	// Malformed asks are 400s, not a silently empty answer.
	for _, q := range []string{
		"after=0&edited_since=yesterday&edited_from=1",
		"after=0&edited_since=1970-01-01T00:00:00Z",
		"after=0&edited_since=1970-01-01T00:00:00Z&edited_from=x",
	} {
		code, _ := h.do("GET", 0, h.tablePath("/posts?"+q), nil)
		assert.Equal(t, http.StatusBadRequest, code, q)
	}
}

func TestCatchUp_TooManyEditsAskTheClientToReWindow(t *testing.T) {
	h := newPostsHarness(t, 2)
	posts := h.createSystemPosts(catchUpCap + 5)
	_, err := h.pool.Exec(context.Background(),
		`UPDATE scene_posts SET edited_at = now() WHERE game_id = $1`, h.tg.Game.ID)
	require.NoError(t, err)

	first, last := posts[0].ID, posts[len(posts)-1].ID
	code, out := h.catchUp(0, last, first, "1970-01-01T00:00:00Z")
	require.Equal(t, http.StatusOK, code)
	assert.Len(t, editedIDs(t, out), catchUpCap)
	assert.Equal(t, true, out["edited_has_more"])
}
