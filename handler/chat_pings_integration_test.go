//go:build integration

// handler/chat_pings_integration_test.go — the server half of chat pings, a
// peer's Says/Does voice, editing a chat message, "Unread from here" and
// the typing line (owner rulings 2026-12-05, "Chat and the action log").

package handler

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"maps"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	webpush "github.com/SherClockHolmes/webpush-go"
	"github.com/coder/websocket"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"uneasy/db"
	dbgen "uneasy/db/gen"
	"uneasy/model"
)

// pingScene is a game with an active scene and three peers: one a player has
// claimed, one unclaimed, and one the focus player controls themselves.
type pingScene struct {
	*postsHarness

	claimed, unclaimed, mine dbgen.Asset // claimed by players[1]; nobody; players[0]
}

func newPingScene(t *testing.T, players int) *pingScene {
	t.Helper()
	h := newPostsHarness(t, players)
	code, out := h.do("POST", 0, h.tablePath("/scenes"), map[string]any{
		"situation":       "A quiet moment before the storm.",
		"location_custom": "The Mill", "time_elapsed": "moments",
	})
	require.Equal(t, http.StatusCreated, code, "%v", out)
	sceneID := int64(out["scene"].(map[string]any)["id"].(float64))

	ctx := context.Background()
	gid := h.tg.Game.ID
	ps := &pingScene{postsHarness: h}
	ps.claimed = createTestPeer(t, h.q, gid, h.tg.Players[0].ID, "Lord Bram", false)
	ps.unclaimed = createTestPeer(t, h.q, gid, h.tg.Players[0].ID, "Old Wren", false)
	ps.mine = createTestPeer(t, h.q, gid, h.tg.Players[0].ID, "Sir Kestrel", false)
	for _, pr := range []struct {
		a    dbgen.Asset
		ctrl *int64
	}{
		{ps.claimed, &h.tg.Players[1].ID},
		{ps.unclaimed, nil},
		{ps.mine, &h.tg.Players[0].ID},
	} {
		require.NoError(t, h.q.InsertScenePeer(ctx, dbgen.InsertScenePeerParams{
			SceneID: sceneID, PeerAssetID: pr.a.ID, ControllerPlayerID: pr.ctrl,
		}))
	}
	return ps
}

func (h *postsHarness) pid(i int) int64 { return h.tg.Players[i].ID }

func tokP(id int64) string { return fmt.Sprintf("<@p:%d>", id) }
func tokA(id int64) string { return fmt.Sprintf("<@a:%d>", id) }

// tokN is an asset named with `#`.
func tokN(id int64) string { return "#" + tokA(id) }

func (h *postsHarness) say(idx int, body map[string]any) (int, map[string]any) {
	return h.do("POST", idx, h.tablePath("/posts"), body)
}

func mentionedOf(t *testing.T, out map[string]any) []int64 {
	t.Helper()
	post := out["post"].(map[string]any)
	raw, ok := post["mentioned_player_ids"].([]any)
	require.True(t, ok, "mentioned_player_ids must be a JSON array, never null: %v", post["mentioned_player_ids"])
	ids := []int64{}
	for _, v := range raw {
		ids = append(ids, int64(v.(float64)))
	}
	return ids
}

func (h *postsHarness) mentionRows(postID int64) []dbgen.PostMention {
	h.t.Helper()
	rows, err := h.q.ListPostMentions(context.Background(), postID)
	require.NoError(h.t, err)
	return rows
}

func idOf(out map[string]any) int64 { return int64(out["post"].(map[string]any)["id"].(float64)) }

// ── Mentions on create ───────────────────────────────────────────────────────

func TestChatMentions_CreateResolvesTokens(t *testing.T) {
	ps := newPingScene(t, 3)
	p0, p1, p2 := ps.pid(0), ps.pid(1), ps.pid(2)

	cases := []struct {
		name string
		body string
		want []int64
	}{
		{"a player token pings that player", "hello " + tokP(p1), []int64{p1}},
		{"a claimed peer pings whoever speaks for it", "ahem " + tokA(ps.claimed.ID), []int64{p1}},
		{"an unclaimed peer pings nobody", "ahem " + tokA(ps.unclaimed.ID), []int64{}},
		{"pinging yourself pings nobody", "note to self " + tokP(p0), []int64{}},
		{"your own peer pings nobody", tokA(ps.mine.ID), []int64{}},
		{"each recipient once, however they are reached",
			tokP(p1) + tokA(ps.claimed.ID) + tokP(p1) + " " + tokP(p2), []int64{p1, p2}},
		{"text that only looks like a token is text", "<@p:abc> <@x:1>", []int64{}},
		{"an asset named with # pings nobody, though its peer is in the scene",
			"ahem " + tokN(ps.claimed.ID), []int64{}},
		{"named and pinged in one message still pings once",
			tokN(ps.claimed.ID) + " " + tokA(ps.claimed.ID) + tokN(ps.claimed.ID), []int64{p1}},
		{"pinged and then named still pings", tokA(ps.claimed.ID) + " " + tokN(ps.claimed.ID), []int64{p1}},
		{"a # before a player token changes nothing", "#" + tokP(p1), []int64{p1}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			code, out := ps.say(0, map[string]any{"body": tc.body})
			require.Equal(t, http.StatusCreated, code, "%v", out)
			assert.Equal(t, tc.want, mentionedOf(t, out))
			assert.Equal(t, tc.body, out["post"].(map[string]any)["body"], "the body is stored as typed")

			rows := ps.mentionRows(idOf(out))
			var got []int64
			for _, r := range rows {
				got = append(got, r.PlayerID)
				assert.False(t, r.AnnouncedAt.Valid, "a fresh ping is unannounced")
			}
			assert.ElementsMatch(t, tc.want, append([]int64{}, got...), "one post_mentions row per recipient")
		})
	}
}

func TestChatMentions_UnknownIdsAreRefused(t *testing.T) {
	ps := newPingScene(t, 2)
	other := newTestGame(t, ps.q, 2)
	otherAsset := createTestPeer(t, ps.q, other.Game.ID, other.Players[0].ID, "Elsewhere", false)

	for name, body := range map[string]string{
		"a player who does not exist":            tokP(987654321),
		"a player at another table":              tokP(other.Players[1].ID),
		"an asset that does not exist":           tokA(987654321),
		"an asset at another table":              tokA(otherAsset.ID),
		"an id too large to be one":              "<@p:99999999999999999999>",
		"one good token does not save a bad one": tokP(ps.pid(1)) + " " + tokP(987654321),
		"an asset at another table, only named":  tokN(otherAsset.ID),
	} {
		t.Run(name, func(t *testing.T) {
			code, out := ps.say(0, map[string]any{"body": body})
			require.Equal(t, http.StatusBadRequest, code)
			assert.Equal(t, errUnknownMention, out["error"])
		})
	}
	var n int
	require.NoError(t, ps.pool.QueryRow(context.Background(),
		`SELECT count(*) FROM scene_posts WHERE game_id = $1 AND author_id IS NOT NULL`, ps.tg.Game.ID).Scan(&n))
	assert.Zero(t, n, "a refused post leaves nothing behind")

	var many strings.Builder
	for i := 0; i <= maxMentionTokens; i++ {
		many.WriteString(tokP(int64(1000 + i)))
	}
	code, out := ps.say(0, map[string]any{"body": many.String()})
	assert.Equal(t, http.StatusBadRequest, code)
	assert.Equal(t, errTooManyMentions, out["error"])

	many.Reset()
	for i := 0; i <= maxMentionTokens; i++ {
		many.WriteString(tokN(int64(1000 + i)))
	}
	_, out = ps.say(0, map[string]any{"body": many.String()})
	assert.Equal(t, errTooManyMentions, out["error"], "named assets count towards the limit")
}

// The peer a ping reaches is exactly who validateSpeakingAs lets speak for it.
func TestChatMentions_PeerPingAgreesWithWhoCanSpeak(t *testing.T) {
	ps := newPingScene(t, 3)
	ctx := context.Background()
	scene, err := loadActiveScene(ctx, ps.q, ps.tg.Game.ID)
	require.NoError(t, err)

	// The focus player's main character is implicitly present, never a peer row.
	var mc dbgen.Asset
	mcID := int64(0)
	require.NoError(t, ps.pool.QueryRow(ctx,
		`SELECT id FROM assets WHERE game_id = $1 AND owner_id = $2 AND is_main_character`,
		ps.tg.Game.ID, ps.pid(0)).Scan(&mcID))
	mc, err = ps.q.GetAssetByID(ctx, mcID)
	require.NoError(t, err)
	destroyed := createTestPeer(t, ps.q, ps.tg.Game.ID, ps.pid(0), "Ghost", false)
	_, err = ps.pool.Exec(ctx, `UPDATE assets SET is_destroyed = true WHERE id = $1`, destroyed.ID)
	require.NoError(t, err)
	outside := createTestPeer(t, ps.q, ps.tg.Game.ID, ps.pid(2), "Not Here", false)

	for _, a := range []dbgen.Asset{ps.claimed, ps.unclaimed, ps.mine, mc, destroyed, outside} {
		asset, err := ps.q.GetAssetByID(ctx, a.ID)
		require.NoError(t, err)
		pinged, status, msg, err := resolveMentions(ctx, ps.q, ps.tg.Game.ID, ps.pid(2), scene, tokA(a.ID))
		require.NoError(t, err)
		require.Zero(t, status, msg)
		var spoken []int64
		for i := range ps.tg.Players {
			if code, _ := validateSpeakingAs(
				ctx,
				ps.q,
				ps.tg.Game.ID,
				ps.pid(i),
				a.ID,
				scene,
			); code == 0 &&
				!asset.IsDestroyed {
				spoken = append(spoken, ps.pid(i))
			}
		}
		assert.Len(t, pinged, len(spoken), "%s: pinged %v, may speak %v", a.Name, pinged, spoken)
		for i := range pinged {
			assert.Equal(t, spoken[i], pinged[i], "%s", a.Name)
		}
	}
}

func TestChatMentions_ListAndBroadcastCarryThem(t *testing.T) {
	ps := newPingScene(t, 2)
	watcher := connectGameWS(t, ps.router, ps.tg.Game.ID, ps.tokens[1])

	code, out := ps.say(0, map[string]any{"body": "psst " + tokP(ps.pid(1))})
	require.Equal(t, http.StatusCreated, code)
	id := idOf(out)
	ps.manager.GetOrCreate(ps.tg.Game.ID).SendChat(context.Background(), markerEvent, nil)

	var created *model.WSMessage
	for _, m := range watcher.framesUntilMarker(t) {
		if m.Type == model.EventScenePostCreated {
			m := m
			created = &m
		}
	}
	require.NotNil(t, created)
	raw, _ := json.Marshal(created.Payload)
	var env struct {
		Post struct {
			ID        int64   `json:"id"`
			Mentioned []int64 `json:"mentioned_player_ids"`
		} `json:"post"`
	}
	require.NoError(t, json.Unmarshal(raw, &env))
	assert.Equal(t, id, env.Post.ID)
	assert.Equal(t, []int64{ps.pid(1)}, env.Post.Mentioned)

	code, list := ps.do("GET", 1, ps.tablePath("/posts"), nil)
	require.Equal(t, http.StatusOK, code)
	found := false
	for _, p := range list["posts"].([]any) {
		pm := p.(map[string]any)
		arr, ok := pm["mentioned_player_ids"].([]any)
		require.True(
			t,
			ok,
			"every post in the list, system posts included, carries a mentioned_player_ids array: %v",
			pm,
		)
		if int64(pm["id"].(float64)) == id {
			found = true
			assert.Len(t, arr, 1)
		}
	}
	assert.True(t, found)
}

// ── Voice ────────────────────────────────────────────────────────────────────

func TestChatVoice_OptionalForAPeerRefusedOtherwise(t *testing.T) {
	ps := newPingScene(t, 2)
	as := func(extra map[string]any) map[string]any {
		m := map[string]any{"body": "Good evening.", "speaking_as_asset_id": ps.mine.ID}
		maps.Copy(m, extra)
		return m
	}

	// Until the client sends it, a peer post without a voice is a plain
	// in-character post, stored NULL like every post from before.
	code, bare := ps.say(0, as(nil))
	require.Equal(t, http.StatusCreated, code, "%v", bare)
	assert.Nil(t, bare["post"].(map[string]any)["voice"])
	assert.Equal(t, float64(ps.mine.ID), bare["post"].(map[string]any)["speaking_as_asset_id"])
	code, _ = ps.say(0, as(map[string]any{"voice": "shouts"}))
	assert.Equal(t, http.StatusBadRequest, code)
	code, _ = ps.say(0, map[string]any{"body": "table talk", "voice": "says"})
	assert.Equal(t, http.StatusBadRequest, code, "table-talk takes no voice")

	for _, v := range []string{"says", "does"} {
		code, out := ps.say(0, as(map[string]any{"voice": v, "body": `"Good evening," I said.`}))
		require.Equal(t, http.StatusCreated, code, "%v", out)
		post := out["post"].(map[string]any)
		assert.Equal(t, v, post["voice"])
		assert.Equal(
			t,
			`"Good evening," I said.`,
			post["body"],
			"quotes are the client's job: the body is stored as typed",
		)
	}

	code, out := ps.say(0, map[string]any{"body": "plain"})
	require.Equal(t, http.StatusCreated, code)
	assert.Nil(t, out["post"].(map[string]any)["voice"], "table-talk has a NULL voice")
	assert.Nil(t, out["post"].(map[string]any)["edited_at"])
}

// ── Edit ─────────────────────────────────────────────────────────────────────

func (h *postsHarness) edit(idx int, postID int64, body map[string]any) (int, map[string]any) {
	return h.do("PATCH", idx, h.tablePath(fmt.Sprintf("/posts/%d", postID)), body)
}

// Which messages may be changed, and when, is chat_revision_integration_test.go.
func TestChatEdit_AuthorOnly(t *testing.T) {
	ps := newPingScene(t, 2)
	_, b := ps.say(0, map[string]any{"body": "second"})
	_, c := ps.say(1, map[string]any{"body": "other player's"})

	code, out := ps.edit(0, idOf(b), map[string]any{"body": "second, reworded"})
	require.Equal(t, http.StatusOK, code, "%v", out)
	post := out["post"].(map[string]any)
	assert.Equal(t, "second, reworded", post["body"])
	assert.NotNil(t, post["edited_at"])
	assert.Equal(t, float64(idOf(b)), post["id"])

	code, _ = ps.edit(0, idOf(c), map[string]any{"body": "mine now"})
	assert.Equal(t, http.StatusNotFound, code, "someone else's message is not yours to edit")

	// System posts are not messages.
	sys := ps.createSystemPosts(1)[0]
	code, _ = ps.edit(0, sys.ID, map[string]any{"body": "forged"})
	assert.Equal(t, http.StatusNotFound, code)

	code, _ = ps.edit(0, idOf(b), map[string]any{"body": "   "})
	assert.Equal(t, http.StatusBadRequest, code)
	code, _ = ps.edit(0, 987654321, map[string]any{"body": "x"})
	assert.Equal(t, http.StatusNotFound, code)
}

// A plan's narration is posted as its author but is not a chat line: it cannot
// be edited, and it does not lock the chat line before it.
func TestChatEdit_PlanNarrationIsNotAChatMessage(t *testing.T) {
	ps := newPingScene(t, 2)
	_, a := ps.say(0, map[string]any{"body": "chat"})
	row := int16(1)
	narration, err := ps.q.CreatePlayerMessage(context.Background(), dbgen.CreatePlayerMessageParams{
		GameID: ps.tg.Game.ID, AuthorID: &ps.tg.Players[0].ID, Body: "I narrate", RowNumber: &row,
	})
	require.NoError(t, err)

	code, _ := ps.edit(0, narration.ID, map[string]any{"body": "rewritten"})
	assert.Equal(t, http.StatusNotFound, code)
	code, out := ps.edit(0, idOf(a), map[string]any{"body": "chat, reworded"})
	assert.Equal(t, http.StatusOK, code, "%v", out)
}

func TestChatEdit_PersonaNeverChangesVoiceMay(t *testing.T) {
	ps := newPingScene(t, 2)
	code, out := ps.say(0, map[string]any{"body": "Good evening.", "speaking_as_asset_id": ps.mine.ID, "voice": "says"})
	require.Equal(t, http.StatusCreated, code, "%v", out)
	id := idOf(out)

	code, refused := ps.edit(0, id, map[string]any{"body": "x", "voice": "says", "speaking_as_asset_id": ps.claimed.ID})
	assert.Equal(t, http.StatusBadRequest, code, "the persona is not accepted on an edit")
	assert.Equal(t, "only body and voice can be edited", refused["error"])
	code, _ = ps.edit(0, id, map[string]any{"body": "x", "voice": "shouts"})
	assert.Equal(t, http.StatusBadRequest, code)
	code, out = ps.edit(0, id, map[string]any{"body": "smiles warmly", "voice": "does"})
	require.Equal(t, http.StatusOK, code, "%v", out)
	post := out["post"].(map[string]any)
	assert.Equal(t, "does", post["voice"])
	assert.Equal(t, float64(ps.mine.ID), post["speaking_as_asset_id"])

	// An edit that omits voice keeps the stored one; it never nulls it.
	code, out = ps.edit(0, id, map[string]any{"body": "smiles again"})
	require.Equal(t, http.StatusOK, code, "%v", out)
	assert.Equal(t, "does", out["post"].(map[string]any)["voice"])
	assert.Equal(t, "smiles again", out["post"].(map[string]any)["body"])

	_, talk := ps.say(0, map[string]any{"body": "table talk"})
	code, _ = ps.edit(0, idOf(talk), map[string]any{"body": "x", "voice": "says"})
	assert.Equal(t, http.StatusBadRequest, code, "table-talk cannot gain a voice")
}

func TestChatEdit_MentionsAreRecomputed(t *testing.T) {
	ps := newPingScene(t, 4)
	p1, p2, p3 := ps.pid(1), ps.pid(2), ps.pid(3)
	ctx := context.Background()

	code, out := ps.say(0, map[string]any{"body": "to " + tokP(p1)})
	require.Equal(t, http.StatusCreated, code)
	id := idOf(out)
	require.Len(t, ps.mentionRows(id), 1)

	// p2 has read past this message; p3 has not.
	_, err := ps.q.UpdateReadMarker(
		ctx,
		dbgen.UpdateReadMarkerParams{RequestedID: id, GameID: ps.tg.Game.ID, PlayerID: p2},
	)
	require.NoError(t, err)

	code, out = ps.edit(0, id, map[string]any{"body": "to " + tokP(p2) + " and " + tokP(p3)})
	require.Equal(t, http.StatusOK, code, "%v", out)
	assert.Equal(t, []int64{p2, p3}, mentionedOf(t, out), "the post's list is the recomputed one")
	rows := ps.mentionRows(id)
	require.Len(t, rows, 1, "p1's unannounced ping is withdrawn; p2 has read past so gets no row; p3 gets one")
	assert.Equal(t, p3, rows[0].PlayerID)

	// An announced ping stays when the edit drops it: it was sent.
	_, err = ps.pool.Exec(ctx, `UPDATE post_mentions SET announced_at = now() WHERE post_id = $1`, id)
	require.NoError(t, err)
	code, out = ps.edit(0, id, map[string]any{"body": "no pings now"})
	require.Equal(t, http.StatusOK, code)
	assert.Equal(t, []int64{}, mentionedOf(t, out))
	rows = ps.mentionRows(id)
	require.Len(t, rows, 1)
	assert.True(t, rows[0].AnnouncedAt.Valid)

	// Keeping the mention does not re-arm an announced one.
	code, _ = ps.edit(0, id, map[string]any{"body": "again " + tokP(p3)})
	require.Equal(t, http.StatusOK, code)
	rows = ps.mentionRows(id)
	require.Len(t, rows, 1)
	assert.True(t, rows[0].AnnouncedAt.Valid, "an edit never re-arms a ping that was already sent")

	code, out = ps.edit(0, id, map[string]any{"body": "bad " + tokP(987654321)})
	assert.Equal(t, http.StatusBadRequest, code)
	assert.Equal(t, errUnknownMention, out["error"])
}

// A peer token resolves against the scene the post was written in, so fixing a
// typo after that scene has ended neither withdraws the ping nor drops the
// recipient. Only the author changing the tokens changes who is pinged.
func TestChatEdit_PeerPingSurvivesTheSceneEnding(t *testing.T) {
	ps := newPingScene(t, 3)
	p1 := ps.pid(1)

	code, out := ps.say(0, map[string]any{"body": "Lord Bram " + tokA(ps.claimed.ID) + ", a word?"})
	require.Equal(t, http.StatusCreated, code, "%v", out)
	id := idOf(out)
	require.Equal(t, []int64{p1}, mentionedOf(t, out))

	code, endOut := ps.do(
		"POST",
		0,
		ps.tablePath("/end-scene"),
		map[string]any{"record_line": "The mill is talked over."},
	)
	require.Equal(t, http.StatusOK, code, "%v", endOut)
	// Ending a scene posts a system line, which is not a later message of yours.

	code, out = ps.edit(0, id, map[string]any{"body": "Lord Bram " + tokA(ps.claimed.ID) + ", a word? (typo fixed)"})
	require.Equal(t, http.StatusOK, code, "%v", out)
	assert.Equal(t, []int64{p1}, mentionedOf(t, out), "the ping to the peer's speaker survives a scene that has ended")
	rows := ps.mentionRows(id)
	require.Len(t, rows, 1, "the reminder row was not withdrawn")
	assert.Equal(t, p1, rows[0].PlayerID)

	// The author can still withdraw it by removing the token.
	code, out = ps.edit(0, id, map[string]any{"body": "never mind"})
	require.Equal(t, http.StatusOK, code)
	assert.Equal(t, []int64{}, mentionedOf(t, out))
	assert.Empty(t, ps.mentionRows(id))

	// A post written outside any scene had no peers to resolve, and still has none.
	code, out = ps.say(0, map[string]any{"body": "outside " + tokA(ps.claimed.ID)})
	require.Equal(t, http.StatusCreated, code, "%v", out)
	assert.Equal(t, []int64{}, mentionedOf(t, out))
	code, out = ps.edit(0, idOf(out), map[string]any{"body": "outside, edited " + tokA(ps.claimed.ID)})
	require.Equal(t, http.StatusOK, code, "%v", out)
	assert.Equal(t, []int64{}, mentionedOf(t, out))
}

func TestChatEdit_BroadcastsScenePostEdited(t *testing.T) {
	ps := newPingScene(t, 2)
	_, out := ps.say(0, map[string]any{"body": "draft"})
	watcher := connectGameWS(t, ps.router, ps.tg.Game.ID, ps.tokens[1])

	code, _ := ps.edit(0, idOf(out), map[string]any{"body": "final"})
	require.Equal(t, http.StatusOK, code)
	ps.manager.GetOrCreate(ps.tg.Game.ID).SendChat(context.Background(), markerEvent, nil)

	var edited []model.WSMessage
	for _, m := range watcher.framesUntilMarker(t) {
		if m.Type == model.EventScenePostEdited {
			edited = append(edited, m)
		}
	}
	require.Len(t, edited, 1)
	raw, _ := json.Marshal(edited[0].Payload)
	var env struct {
		Post struct {
			ID       int64   `json:"id"`
			Body     string  `json:"body"`
			EditedAt *string `json:"edited_at"`
		} `json:"post"`
	}
	require.NoError(t, json.Unmarshal(raw, &env))
	assert.Equal(t, idOf(out), env.Post.ID)
	assert.Equal(t, "final", env.Post.Body)
	assert.NotNil(t, env.Post.EditedAt)
}

// The guard is the WHERE clause of one UPDATE, so once the row has moved, a
// message that lands between the handler's read and its write still turns the
// edit away.
func TestChatEdit_LaterPostRefusesTheEdit(t *testing.T) {
	ps := newPingScene(t, 2)
	_, out := ps.say(0, map[string]any{"body": "draft"})
	id := idOf(out)
	ps.setGame(model.PhaseMainEvent, 2)
	_, err := ps.q.CreatePlayerMessage(context.Background(), dbgen.CreatePlayerMessageParams{
		GameID: ps.tg.Game.ID, AuthorID: &ps.tg.Players[0].ID, Body: "landed first",
	})
	require.NoError(t, err)
	_, err = ps.q.EditPlayerMessage(context.Background(), dbgen.EditPlayerMessageParams{
		PostID: id, GameID: ps.tg.Game.ID, AuthorID: ps.pid(0), Body: "too late",
	})
	require.Error(t, err, "zero rows: the statement itself refuses")

	// And end to end: posts and edits fired at once never leave an edit on a
	// message that already had a successor.
	var wg sync.WaitGroup
	for range 6 {
		wg.Add(2)
		go func() { defer wg.Done(); ps.say(0, map[string]any{"body": "more"}) }()
		go func() { defer wg.Done(); ps.edit(0, id, map[string]any{"body": "racing"}) }()
	}
	wg.Wait()
	var body string
	require.NoError(
		t,
		ps.pool.QueryRow(context.Background(), `SELECT body FROM scene_posts WHERE id = $1`, id).Scan(&body),
	)
	assert.Equal(t, "draft", body, "message %d had a successor before any of these edits began", id)
}

// ── Ping reminders ───────────────────────────────────────────────────────────

type sentPush struct {
	endpoint string
	payload  pushPayload
}

type pushCapture struct {
	mu   sync.Mutex
	sent []sentPush
}

func (c *pushCapture) all() []sentPush {
	c.mu.Lock()
	defer c.mu.Unlock()
	return append([]sentPush{}, c.sent...)
}

// pingTick captures pushes and gives players[idx] a push subscription.
func (ps *pingScene) pingTick(t *testing.T, subscribe ...int) *pushCapture {
	t.Helper()
	capture := capturePushes(t)
	for _, i := range subscribe {
		subscribeDevice(t, ps.q, ps.tg.Players[i].AccountID, fmt.Sprintf("https://push.test/%d/%d", ps.tg.Game.ID, i))
	}
	return capture
}

// capturePushes wires VAPID keys and records every push instead of sending it.
func capturePushes(t *testing.T) *pushCapture {
	t.Helper()
	priv, pub, err := webpush.GenerateVAPIDKeys()
	require.NoError(t, err)
	SetVAPIDKeys(pub, priv, "mailto:test@example.com")
	capture := &pushCapture{}
	old, wait := sendPushFunc, savedPushWait
	savedPushWait = func(time.Duration) {} // don't sit through it
	sendPushFunc = func(_ context.Context, endpoint, _, _ string, payload []byte) (bool, error) {
		var p pushPayload
		require.NoError(t, json.Unmarshal(payload, &p))
		capture.mu.Lock()
		capture.sent = append(capture.sent, sentPush{endpoint, p})
		capture.mu.Unlock()
		return false, nil
	}
	t.Cleanup(func() {
		waitForPushes() // a save's push is still out after its request
		sendPushFunc, savedPushWait = old, wait
		SetVAPIDKeys("", "", "")
	})
	return capture
}

// waitForPushes waits for the pushes sent after their requests were answered.
func waitForPushes() { WaitForPushes(context.Background()) }

func subscribeDevice(t *testing.T, q *dbgen.Queries, accountID int64, endpoint string) {
	t.Helper()
	_, err := q.UpsertPushSubscription(context.Background(), dbgen.UpsertPushSubscriptionParams{
		AccountID: accountID, Endpoint: endpoint, P256dh: "k", Auth: "a",
	})
	require.NoError(t, err)
}

// setNotifications sets the account-wide flag directly. No screen turns it off
// any more: it is off only for an account that switched it off before, until it
// turns a device on.
func setNotifications(t *testing.T, pool *pgxpool.Pool, accountID int64, on bool) {
	t.Helper()
	_, err := pool.Exec(context.Background(),
		`UPDATE accounts SET notifications_on = $2 WHERE id = $1`, accountID, on)
	require.NoError(t, err)
}

func (ps *pingScene) tick(t *testing.T) {
	t.Helper()
	sendDueNotifications(context.Background(), db.NewStore(ps.pool), slog.Default(), noUse, time.Now())
}

// age makes every mention of the post fall due.
func (ps *pingScene) age(t *testing.T, postID int64) {
	t.Helper()
	_, err := ps.pool.Exec(context.Background(),
		`UPDATE post_mentions SET created_at = now() - interval '25 hours' WHERE post_id = $1`, postID)
	require.NoError(t, err)
}

func (ps *pingScene) announced(t *testing.T, postID, playerID int64) bool {
	t.Helper()
	for _, r := range ps.mentionRows(postID) {
		if r.PlayerID == playerID {
			return r.AnnouncedAt.Valid
		}
	}
	t.Fatalf("no mention row for player %d on post %d", playerID, postID)
	return false
}

func TestPingTick_SendsOnceAnHourOn(t *testing.T) {
	ps := newPingScene(t, 3)
	sent := ps.pingTick(t, 1)
	_, out := ps.say(0, map[string]any{"body": "psst " + tokP(ps.pid(1))})
	id := idOf(out)

	ps.tick(t)
	assert.Empty(t, sent.all(), "a ping never sends at once: it waits an hour")
	assert.False(t, ps.announced(t, id, ps.pid(1)))

	ps.age(t, id)
	ps.tick(t)
	got := sent.all()
	require.Len(t, got, 1)
	assert.Equal(t, "Uneasy — you were mentioned", got[0].payload.Title)
	assert.Equal(
		t,
		fmt.Sprintf("game-%d", ps.tg.Game.ID),
		got[0].payload.Tag,
		"same tag as the wait reminder: replaces, never stacks",
	)
	assert.Equal(t, fmt.Sprintf("/table/%d", ps.tg.Game.ID), got[0].payload.URL)
	assert.NotContains(t, got[0].payload.Body, "psst", "a push never quotes the message")
	assert.True(
		t,
		strings.HasPrefix(got[0].payload.Body, ps.tg.Players[0].DisplayName+" mentioned you at the table with "),
		"body %q names the pinging player, not a peer",
		got[0].payload.Body,
	)
	assert.True(t, ps.announced(t, id, ps.pid(1)))

	ps.tick(t)
	ps.age(t, id)
	ps.tick(t)
	assert.Len(t, sent.all(), 1, "never resent")

	// A later ping arms it again, once the day since that push is over
	// (push_ping_repeat_integration_test.go).
	_, err := ps.pool.Exec(context.Background(),
		`UPDATE players SET ping_pushed_at = now() - interval '25 hours' WHERE id = $1`, ps.pid(1))
	require.NoError(t, err)
	_, out2 := ps.say(0, map[string]any{"body": "psst again " + tokP(ps.pid(1))})
	ps.age(t, idOf(out2))
	ps.tick(t)
	assert.Len(t, sent.all(), 2)
}

func TestPingTick_OnePushForManyPingsAndNamesAtMostTwo(t *testing.T) {
	ps := newPingScene(t, 5)
	sent := ps.pingTick(t, 4)
	for i := range 4 {
		// Players 0-3 each ping player 4, twice for player 0.
		_, out := ps.say(i, map[string]any{"body": tokP(ps.pid(4))})
		ps.age(t, idOf(out))
	}
	_, again := ps.say(0, map[string]any{"body": tokP(ps.pid(4))})
	ps.age(t, idOf(again))
	ps.tick(t)

	got := sent.all()
	require.Len(t, got, 1, "one push per player however many pings")
	n0, n1 := ps.tg.Players[0].DisplayName, ps.tg.Players[1].DisplayName
	assert.True(t, strings.HasPrefix(got[0].payload.Body, fmt.Sprintf("%s, %s and 2 others mentioned you", n0, n1)),
		"body %q", got[0].payload.Body)
}

func TestPingTick_ReadBeforeDueIsNeverSent(t *testing.T) {
	ps := newPingScene(t, 2)
	sent := ps.pingTick(t, 1)
	_, out := ps.say(0, map[string]any{"body": tokP(ps.pid(1))})
	id := idOf(out)

	_, err := ps.q.UpdateReadMarker(context.Background(), dbgen.UpdateReadMarkerParams{
		RequestedID: id, GameID: ps.tg.Game.ID, PlayerID: ps.pid(1)})
	require.NoError(t, err)
	ps.age(t, id)
	ps.tick(t)
	assert.Empty(t, sent.all())
	assert.False(t, ps.announced(t, id, ps.pid(1)), "left unannounced; it is simply never selected")
}

func TestPingTick_IgnoresAMutedWaitAndLeavesTheWaitAlone(t *testing.T) {
	ps := newPingScene(t, 2)
	sent := ps.pingTick(t, 1)
	ctx := context.Background()
	// players[1] is now the one the game waits on, and has muted that wait.
	require.NoError(
		t,
		ps.q.SetFocusPlayer(ctx, dbgen.SetFocusPlayerParams{ID: ps.tg.Game.ID, FocusPlayerID: &ps.tg.Players[1].ID}),
	)
	require.NoError(t, ps.q.EndScene(ctx, mustActiveSceneID(t, ps)))
	require.NoError(t, reconcileWaitees(ctx, ps.q, ps.tg.Game.ID, time.Now()))
	muteSeat(t, ps.q, ps.pid(1), time.Now().Add(72*time.Hour))

	_, out := ps.say(0, map[string]any{"body": tokP(ps.pid(1))})
	ps.age(t, idOf(out))
	_, err := ps.pool.Exec(
		ctx,
		`UPDATE pending_notifications
		 SET first_waiting_at = now() - interval '61 minutes', due_at = now() - interval '1 minute'
		 WHERE player_id = $1`,
		ps.pid(1),
	)
	require.NoError(t, err)
	before, err := ps.q.GetPendingNotification(ctx, ps.pid(1))
	require.NoError(t, err)
	ps.tick(t)

	got := sent.all()
	require.Len(t, got, 1, "the muted wait sends nothing; the ping still gets through")
	assert.Equal(t, mentionTitle, got[0].payload.Title)
	after, err := ps.q.GetPendingNotification(ctx, ps.pid(1))
	require.NoError(t, err)
	seat, err := ps.q.GetPlayerByID(ctx, ps.pid(1))
	require.NoError(t, err)
	assert.True(t, seat.MutedUntil.Time.After(time.Now()), "the ping leaves the mute running")
	assert.Equal(t, before.DueAt, after.DueAt, "a muted wait's timer is untouched by a ping")
}

func mustActiveSceneID(t *testing.T, ps *pingScene) int64 {
	t.Helper()
	sc, err := loadActiveScene(context.Background(), ps.q, ps.tg.Game.ID)
	require.NoError(t, err)
	require.NotNil(t, sc)
	return sc.ID
}

func TestPingTick_ASameTickWaitAndPingShareOnePush(t *testing.T) {
	ps := newPingScene(t, 2)
	sent := ps.pingTick(t, 1)
	ctx := context.Background()
	require.NoError(
		t,
		ps.q.SetFocusPlayer(ctx, dbgen.SetFocusPlayerParams{ID: ps.tg.Game.ID, FocusPlayerID: &ps.tg.Players[1].ID}),
	)
	require.NoError(t, ps.q.EndScene(ctx, mustActiveSceneID(t, ps)))
	require.NoError(t, reconcileWaitees(ctx, ps.q, ps.tg.Game.ID, time.Now()))

	_, out := ps.say(0, map[string]any{"body": tokP(ps.pid(1))})
	ps.age(t, idOf(out))
	_, err := ps.pool.Exec(
		ctx,
		`UPDATE pending_notifications
		 SET first_waiting_at = now() - interval '61 minutes', due_at = now() - interval '1 minute'
		 WHERE player_id = $1`,
		ps.pid(1),
	)
	require.NoError(t, err)
	before, err := ps.q.GetPendingNotification(ctx, ps.pid(1))
	require.NoError(t, err)

	ps.tick(t)
	got := sent.all()
	require.Len(t, got, 1, "one push, not a wait and a ping")
	assert.Equal(t, pushTitle, got[0].payload.Title, "the wait's title")
	name := ps.tg.Players[0].DisplayName
	assert.Equal(
		t,
		"Waiting on you for an hour at the table with "+name+" · "+name+" mentioned you",
		got[0].payload.Body,
	)
	assert.True(t, ps.announced(t, idOf(out), ps.pid(1)))
	after, err := ps.q.GetPendingNotification(ctx, ps.pid(1))
	require.NoError(t, err)
	assert.True(t, after.DueAt.Time.After(before.DueAt.Time), "the wait moved up its ladder as usual")
}

func TestPingTick_NotificationsOffSendsNothingAndLosesNothing(t *testing.T) {
	ps := newPingScene(t, 2)
	sent := ps.pingTick(t, 1)
	setNotifications(t, ps.pool, ps.tg.Players[1].AccountID, false)
	_, out := ps.say(0, map[string]any{"body": tokP(ps.pid(1))})
	ps.age(t, idOf(out))
	ps.tick(t)
	assert.Empty(t, sent.all())
	assert.False(t, ps.announced(t, idOf(out), ps.pid(1)))

	setNotifications(t, ps.pool, ps.tg.Players[1].AccountID, true)
	ps.tick(t)
	assert.Len(t, sent.all(), 1, "switching reminders back on delivers what was pending")
}

func TestPingTick_EndedGameSendsNothing(t *testing.T) {
	ps := newPingScene(t, 2)
	sent := ps.pingTick(t, 1)
	_, out := ps.say(0, map[string]any{"body": tokP(ps.pid(1))})
	ps.age(t, idOf(out))
	require.NoError(
		t,
		ps.q.SetGamePhase(context.Background(), dbgen.SetGamePhaseParams{ID: ps.tg.Game.ID, Phase: "ended"}),
	)
	ps.tick(t)
	assert.Empty(t, sent.all())
}

func TestPingTick_TwoTicksAtOnceSendOnce(t *testing.T) {
	ps := newPingScene(t, 2)
	sent := ps.pingTick(t, 1)
	_, out := ps.say(0, map[string]any{"body": tokP(ps.pid(1))})
	ps.age(t, idOf(out))
	var wg sync.WaitGroup
	for range 4 {
		wg.Go(func() { ps.tick(t) })
	}
	wg.Wait()
	assert.Len(t, sent.all(), 1, "a mention is claimed by exactly one tick")
}

// ── "Unread from here" ───────────────────────────────────────────────────────

func TestRewindReadMarker(t *testing.T) {
	h := newPostsHarness(t, 2)
	posts := h.createSystemPosts(6)
	ctx := context.Background()
	marker := func() int64 {
		p, err := h.q.GetPlayerByID(ctx, h.pid(1))
		require.NoError(t, err)
		return p.LastReadPostID
	}
	unread := func() int64 {
		rows, err := h.q.CountUnreadPostsByAccount(ctx, dbgen.CountUnreadPostsByAccountParams{
			MinSeverity: model.SeverityDefault, AccountID: h.tg.Players[1].AccountID})
		require.NoError(t, err)
		for _, r := range rows {
			if r.ViewerID == h.pid(1) {
				return r.UnreadCount
			}
		}
		return -1
	}

	code, _ := h.do("PUT", 1, h.tablePath("/read-marker"), map[string]any{"last_read_post_id": posts[5].ID})
	require.Equal(t, http.StatusOK, code)
	require.Equal(t, posts[5].ID, marker())
	require.Zero(t, unread())

	code, out := h.do("POST", 1, h.tablePath("/read-marker/rewind"), map[string]any{"post_id": posts[2].ID})
	require.Equal(t, http.StatusOK, code, "%v", out)
	assert.Equal(t, float64(posts[2].ID-1), out["last_read_post_id"])
	assert.Equal(t, posts[2].ID-1, marker())
	assert.Equal(
		t,
		int64(4),
		unread(),
		"posts 2..5 count as unread again: the server rule holds with a marker that moved back",
	)

	// The monotonic route still refuses to go back.
	code, out = h.do("PUT", 1, h.tablePath("/read-marker"), map[string]any{"last_read_post_id": posts[0].ID})
	require.Equal(t, http.StatusOK, code)
	assert.Equal(t, float64(posts[2].ID-1), out["last_read_post_id"])

	// Rewinding to a post at or after the marker lowers nothing.
	code, out = h.do("POST", 1, h.tablePath("/read-marker/rewind"), map[string]any{"post_id": posts[4].ID})
	require.Equal(t, http.StatusOK, code)
	assert.Equal(t, float64(posts[2].ID-1), out["last_read_post_id"])
	assert.Equal(t, posts[2].ID-1, marker())

	// A post at another table, a missing one, and a missing field.
	other := newTestGame(t, h.q, 2)
	code_, err := h.q.CreateSystemPost(ctx, dbgen.CreateSystemPostParams{
		GameID: other.Game.ID, Body: "elsewhere", Severity: model.SeverityDefault, SystemCode: new("test.post")})
	require.NoError(t, err)
	code, _ = h.do("POST", 1, h.tablePath("/read-marker/rewind"), map[string]any{"post_id": code_.ID})
	assert.Equal(t, http.StatusNotFound, code)
	code, _ = h.do("POST", 1, h.tablePath("/read-marker/rewind"), map[string]any{"post_id": 987654321})
	assert.Equal(t, http.StatusNotFound, code)
	code, _ = h.do("POST", 1, h.tablePath("/read-marker/rewind"), map[string]any{})
	assert.Equal(t, http.StatusBadRequest, code)
	assert.Equal(t, posts[2].ID-1, marker())
}

// ── Typing names the peer ────────────────────────────────────────────────────

func TestTyping_RelaysTheSpeakingAsAsset(t *testing.T) {
	ps := newPingScene(t, 2)
	dial := func(idx int) (*websocket.Conn, <-chan model.WSMessage) {
		srv := httptest.NewServer(ps.router)
		ctx, cancel := context.WithCancel(context.Background())
		conn, _, err := websocket.Dial(ctx, "ws"+strings.TrimPrefix(srv.URL, "http")+
			"/api/tables/"+itoa(ps.tg.Game.ID)+"/ws", &websocket.DialOptions{
			HTTPHeader: http.Header{"Cookie": []string{"player_token=" + ps.tokens[idx]}},
		})
		require.NoError(t, err)
		t.Cleanup(func() { cancel(); _ = conn.CloseNow(); srv.Close() })
		out := make(chan model.WSMessage, 64)
		go func() {
			for {
				_, b, err := conn.Read(ctx)
				if err != nil {
					return
				}
				var m model.WSMessage
				if json.Unmarshal(b, &m) == nil && m.Type == model.EventTypingUpdate {
					out <- m
				}
			}
		}()
		return conn, out
	}
	typer, _ := dial(0)
	_, seen := dial(1)
	// Dial returns at the handshake, before the server registers the client with
	// the hub; a frame typed in that gap would go to nobody. Online presence is
	// counted at registration, so both seats showing online is the signal.
	for _, p := range ps.tg.Players {
		require.Eventually(t, func() bool { return ps.manager.IsAccountOnline(p.AccountID) },
			10*time.Second, 5*time.Millisecond, "player %d's socket was never registered with the hub", p.ID)
	}

	send := func(msg string) {
		require.NoError(t, typer.Write(context.Background(), websocket.MessageText, []byte(msg)))
	}
	next := func() map[string]any {
		select {
		case m := <-seen:
			raw, _ := json.Marshal(m.Payload)
			var p map[string]any
			require.NoError(t, json.Unmarshal(raw, &p))
			return p
		case <-time.After(5 * time.Second):
			t.Fatal("no typing.update")
			return nil
		}
	}

	send(fmt.Sprintf(`{"type":"typing.start","payload":{"speaking_as_asset_id":%d}}`, ps.claimed.ID))
	p := next()
	assert.Equal(t, true, p["typing"])
	assert.Equal(t, float64(ps.claimed.ID), p["speaking_as_asset_id"])

	send(`{"type":"typing.start"}`)
	p = next()
	assert.Equal(t, true, p["typing"])
	assert.Nil(t, p["speaking_as_asset_id"], "an old client's bare typing.start still works")

	send(`{"type":"typing.start","payload":"nonsense"}`)
	assert.Equal(t, true, next()["typing"], "a payload that does not parse is treated as absent")
}

// A ping that goes dates the retinue's "Notified …" line even when no ladder
// reminder was due, which is the only thing that stamped it before (owner,
// 2026-12-20: a ping one day ago showed as notified two days ago).
func TestPingTick_ADeliveredPingDatesTheWait(t *testing.T) {
	ps := newPingScene(t, 3)
	sent := ps.pingTick(t, 1)
	ctx := context.Background()
	_, err := ps.pool.Exec(ctx,
		`INSERT INTO pending_notifications (player_id, game_id, due_at) VALUES ($1, $2, now() + interval '5 hours')`,
		ps.pid(1), ps.tg.Game.ID)
	require.NoError(t, err)
	_, out := ps.say(0, map[string]any{"body": "psst " + tokP(ps.pid(1))})
	ps.age(t, idOf(out))

	ps.tick(t)

	require.Len(t, sent.all(), 1)
	row, err := ps.q.GetPendingNotification(ctx, ps.pid(1))
	require.NoError(t, err)
	assert.True(t, row.LastSentAt.Valid, "the ping that went is the last time they were notified")
	assert.EqualValues(t, 0, row.Step, "and it moved no reminder up its ladder")
}

// Nothing went, so nothing is dated: a player with no device was not notified.
func TestPingTick_APingWithNoDeviceDatesNothing(t *testing.T) {
	ps := newPingScene(t, 3)
	sent := ps.pingTick(t)
	ctx := context.Background()
	_, err := ps.pool.Exec(ctx,
		`INSERT INTO pending_notifications (player_id, game_id, due_at) VALUES ($1, $2, now() + interval '5 hours')`,
		ps.pid(1), ps.tg.Game.ID)
	require.NoError(t, err)
	_, out := ps.say(0, map[string]any{"body": "psst " + tokP(ps.pid(1))})
	ps.age(t, idOf(out))

	ps.tick(t)

	assert.Empty(t, sent.all())
	row, err := ps.q.GetPendingNotification(ctx, ps.pid(1))
	require.NoError(t, err)
	assert.False(t, row.LastSentAt.Valid)
}
