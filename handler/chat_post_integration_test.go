//go:build integration

package handler

// A chat message is drawn from the tap, and the page keeps sending it until it sees a post with
// the request id it sent (chat_post.go; DECISIONS "Your own chat message, from the tap"). These
// cover where that id comes back, who gets it, and the refusals the message's row is built on.

import (
	"fmt"
	"log/slog"
	"net/http"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"uneasy/hub"
)

// listed is each post of a list read as seat idx, by id: its request id, "" for none.
func (h *planLifecycle) listed(idx int, query, field string) map[float64]string {
	h.t.Helper()
	code, out := h.send(idx, http.MethodGet, fmt.Sprintf("/api/tables/%d/posts%s", h.tg.Game.ID, query), "", "")
	require.Equalf(h.t, http.StatusOK, code, "%s: %v", query, out)
	posts, ok := out[field].([]any)
	require.Truef(h.t, ok, "%s: no %s in %v", query, field, out)
	ids := map[float64]string{}
	for _, p := range posts {
		post := p.(map[string]any)
		id, _ := post["request_id"].(string)
		ids[post["id"].(float64)] = id
	}
	return ids
}

func TestChatPost_ItsRequestIDComesBack(t *testing.T) {
	h := newPlanLifecycle(t, 2)
	path := fmt.Sprintf("/api/tables/%d/posts", h.tg.Game.ID)
	hb := h.manager.GetOrCreate(h.tg.Game.ID)
	other := hub.NewClient(hb, nil, h.tg.Players[1], slog.Default())
	require.True(t, hb.Register(other))

	code, first := h.send(0, http.MethodPost, path, repeatKey, `{"body":"mine"}`)
	require.Equalf(t, http.StatusCreated, code, "%v", first)
	mine := first["post"].(map[string]any)
	assert.Equal(t, repeatKey, mine["request_id"], "in the answer")
	id := mine["id"].(float64)

	var heard []string
	require.Eventually(t, func() bool {
		heard = append(heard, drainFrames(other)...)
		return strings.Contains(strings.Join(heard, "\n"), `"type":"scene_post.created"`)
	}, 5*time.Second, 10*time.Millisecond)
	assert.Contains(t, strings.Join(heard, "\n"), `"request_id":"`+repeatKey+`"`, "in the live message")

	code, again := h.send(0, http.MethodPost, path, repeatKey, `{"body":"mine"}`)
	require.Equalf(t, http.StatusOK, code, "%v", again)
	assert.Equal(t, repeatKey, again["post"].(map[string]any)["request_id"], "in a repeat's answer")

	code, keyless := h.send(1, http.MethodPost, path, "", `{"body":"theirs, no key"}`)
	require.Equalf(t, http.StatusCreated, code, "%v", keyless)
	assert.NotContains(t, keyless["post"], "request_id")
	code, second := h.send(1, http.MethodPost, path, repeatKeyOther, `{"body":"theirs"}`)
	require.Equalf(t, http.StatusCreated, code, "%v", second)
	theirs := second["post"].(map[string]any)["id"].(float64)

	at := strconv.FormatInt(int64(id), 10)
	for _, query := range []string{"", "?after=0", "?before=" + strconv.FormatInt(int64(theirs)+1, 10), "?around=" + at} {
		assert.Equalf(t, repeatKey, h.listed(0, query, "posts")[id], "%q: the poster's list", query)
		assert.Emptyf(t, h.listed(0, query, "posts")[theirs], "%q: never another player's", query)
		assert.Emptyf(t, h.listed(1, query, "posts")[id], "%q: nobody else gets it from a list", query)
	}

	// A message edited since the page last read comes in edited_posts.
	code, out := h.send(0, http.MethodPatch, path+"/"+at, "", `{"body":"mine, edited"}`)
	require.Equalf(t, http.StatusOK, code, "%v", out)
	missed := "?after=" + strconv.FormatInt(int64(theirs), 10) +
		"&edited_from=0&edited_since=" + time.Now().Add(-time.Hour).UTC().Format(time.RFC3339Nano)
	assert.Equal(t, repeatKey, h.listed(0, missed, "edited_posts")[id])
	assert.Empty(t, h.listed(1, missed, "edited_posts")[id])
}

// A login in another tab changes the cookie under a page still holding a message, and the new
// account may sit at this table too.
func TestChatPost_AnotherSeatsMessageIsRefused(t *testing.T) {
	h := newPlanLifecycle(t, 2)
	path := fmt.Sprintf("/api/tables/%d/posts", h.tg.Game.ID)
	written := fmt.Sprintf(`{"body":"ha","player_id":%d}`, h.tg.Players[0].ID)
	posts := func() int { return h.countWhere(`SELECT count(*) FROM scene_posts WHERE body='ha'`) }

	code, out := h.send(1, http.MethodPost, path, repeatKey, written)
	assert.Equalf(t, http.StatusUnauthorized, code, "%v", out)
	assert.Equal(t, 0, posts())

	code, out = h.send(0, http.MethodPost, path, repeatKey, written)
	require.Equalf(t, http.StatusCreated, code, "its own seat sends it: %v", out)

	code, out = h.send(1, http.MethodPost, path, repeatKey, written)
	assert.Equalf(t, http.StatusUnauthorized, code, "nor a second copy of a saved one: %v", out)
	assert.Equal(t, 1, posts())
}

func TestChatPost_RefusalsSayWhy(t *testing.T) {
	h := newPlanLifecycle(t, 2)
	path := fmt.Sprintf("/api/tables/%d/posts", h.tg.Game.ID)

	t.Run("no seat at the table carries a code", func(t *testing.T) {
		stranger := newTestGame(t, h.q, 2)
		code, out := h.send(
			0,
			http.MethodPost,
			fmt.Sprintf("/api/tables/%d/posts", stranger.Game.ID),
			"",
			`{"body":"ha"}`,
		)
		assert.Equalf(t, http.StatusForbidden, code, "%v", out)
		assert.Equal(t, codeNotMember, out["code"])
		assert.Equal(t, "You're not a member of this table.", out["error"])
	})
	t.Run("a message the page can't have meant", func(t *testing.T) {
		for body, words := range map[string]string{
			`{`:                            "That message couldn't be read.",
			`{"body":"  "}`:                "That message is empty.",
			`{"body":"ha","voice":"says"}`: "Only a message spoken as a character has a voice.",
		} {
			code, out := h.send(0, http.MethodPost, path, "", body)
			assert.Equalf(t, http.StatusBadRequest, code, "%s: %v", body, out)
			assert.Equal(t, words, out["error"], body)
		}
		_, msg := parseVoice("shouts", true)
		assert.Equal(t, `A voice is "says" or "does".`, msg)
	})
	t.Run("nobody signed in", func(t *testing.T) {
		token := h.tokens[1]
		h.tokens[1] = "gone"
		defer func() { h.tokens[1] = token }()
		code, out := h.send(1, http.MethodPost, path, "", `{"body":"ha"}`)
		assert.Equalf(t, http.StatusUnauthorized, code, "%v", out)
		assert.Equal(t, "Log in first.", out["error"])
	})
	t.Run("a character after the scene has ended", func(t *testing.T) {
		asset := h.seedPeer(0, "Lady Ysolde")
		code, out := h.send(0, http.MethodPost, path, "", fmt.Sprintf(`{"body":"ha","speaking_as_asset_id":%d}`, asset))
		assert.Equalf(t, http.StatusBadRequest, code, "%v", out)
		assert.Equal(t, "The scene has ended, so Lady Ysolde can't speak.", out["error"])
		assert.NotContains(t, out, "code")
	})
}
