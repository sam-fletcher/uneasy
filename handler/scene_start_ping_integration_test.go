//go:build integration

// handler/scene_start_ping_integration_test.go — a turn scene's start pings the
// players it involves (owner, 2026-12-07, DECISIONS "Setting a scene": "A scene's
// start pings the players it involves"). The ping rides the scene.started post:
// its mentioned_player_ids and post_mentions rows are written with it, and the
// reminder tick words the push at send time. Built on the chat-ping harness
// (chat_pings_integration_test.go).

package handler

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"sync"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
	"uneasy/model"
)

const startPingSituation = "A letter nobody was meant to read."

// startPingTable is a table whose seat 0 is the focus player and nothing else:
// no scene yet, so the test chooses the peers the scene begins with.
func startPingTable(t *testing.T, players int) *pingScene {
	t.Helper()
	return &pingScene{postsHarness: newPostsHarness(t, players)}
}

// peer makes a non-main peer owned by players[owner]. Owned by the focus player
// (0) it is unclaimed when a scene begins; owned by anyone else, they play it.
func (ps *pingScene) peer(t *testing.T, owner int, name string) dbgen.Asset {
	t.Helper()
	return createTestPeer(t, ps.q, ps.tg.Game.ID, ps.pid(owner), name, false)
}

// begin has the focus player begin a turn scene with peers present, returning
// the scene id and its scene.started post id.
func (ps *pingScene) begin(t *testing.T, peers ...dbgen.Asset) (sceneID, postID int64) {
	t.Helper()
	ids := make([]int64, len(peers))
	for i, p := range peers {
		ids[i] = p.ID
	}
	code, out := ps.do("POST", 0, ps.tablePath("/scenes"), map[string]any{
		"situation": startPingSituation, "location_custom": "The Mill",
		"time_elapsed": "moments", "present_peer_ids": ids,
	})
	require.Equal(t, http.StatusCreated, code, "%v", out)
	sceneID = int64(out["scene"].(map[string]any)["id"].(float64))
	return sceneID, ps.startPostOf(t, sceneID)
}

func (ps *pingScene) startPostOf(t *testing.T, sceneID int64) int64 {
	t.Helper()
	var id int64
	require.NoError(t, ps.pool.QueryRow(context.Background(),
		`SELECT id FROM scene_posts WHERE scene_id = $1 AND system_code = 'scene.started'`, sceneID).Scan(&id))
	return id
}

func (ps *pingScene) mentionedPlayers(t *testing.T, postID int64) []int64 {
	t.Helper()
	var ids []int64
	require.NoError(t, ps.pool.QueryRow(context.Background(),
		`SELECT mentioned_player_ids FROM scene_posts WHERE id = $1`, postID).Scan(&ids))
	return ids
}

func (ps *pingScene) mentionRowPlayers(postID int64) []int64 {
	ids := []int64{}
	for _, r := range ps.mentionRows(postID) {
		ids = append(ids, r.PlayerID)
	}
	return ids
}

func (ps *pingScene) name(i int) string { return ps.tg.Players[i].DisplayName }

// ── who is pinged ────────────────────────────────────────────────────────────

func TestSceneStartPing_OnlyThePlayersOfPresentPeersArePinged(t *testing.T) {
	// Four seats, so the track holds no dummy slot; the dummy case is below.
	ps := startPingTable(t, 4)
	_, post := ps.begin(t, ps.peer(t, 1, "Ser Ott"), ps.peer(t, 1, "Dame Orr"))

	assert.ElementsMatch(t, []int64{ps.pid(1)}, ps.mentionedPlayers(t, post),
		"the peers' player, once however many peers; not the focus player, not a bystander")
	assert.ElementsMatch(t, []int64{ps.pid(1)}, ps.mentionRowPlayers(post), "and a reminder row for each")
}

func TestSceneStartPing_AnUnclaimedPeerPingsEveryNonFocusPlayer(t *testing.T) {
	// Three seats: the 2–3 player track holds dummy tokens, which are ranking slots
	// with no players row (migration 004), so they can't be pinged. Only the real
	// seats other than the focus player appear.
	ps := startPingTable(t, 3)
	_, post := ps.begin(t, ps.peer(t, 0, "Brother Aldric"))

	assert.ElementsMatch(t, []int64{ps.pid(1), ps.pid(2)}, ps.mentionedPlayers(t, post),
		"any of them may take the peer")
	assert.ElementsMatch(t, []int64{ps.pid(1), ps.pid(2)}, ps.mentionRowPlayers(post))
}

func TestSceneStartPing_NoPeersPingsNobody(t *testing.T) {
	ps := startPingTable(t, 3)
	_, post := ps.begin(t)

	assert.Empty(t, ps.mentionedPlayers(t, post))
	assert.Empty(t, ps.mentionRowPlayers(post))
}

func TestSceneStartPing_OneUnclaimedPeerAmongClaimedOnesWidensItToEveryNonFocusPlayer(t *testing.T) {
	ps := startPingTable(t, 3)
	// The focus player's own non-main peer is unclaimed (a peer they play is their main character,
	// which they never list), so it counts as free even beside a peer another player plays.
	_, post := ps.begin(t, ps.peer(t, 0, "Old Wren"), ps.peer(t, 1, "Ser Ott"))
	assert.ElementsMatch(t, []int64{ps.pid(1), ps.pid(2)}, ps.mentionedPlayers(t, post),
		"one unclaimed peer among the present widens it to every non-focus player")
}

// The post carries the ping on both paths the client reads it, the WebSocket
// broadcast and the feed fetch, so the red dot has its input either way.
func TestSceneStartPing_BroadcastAndFeedFetchCarryTheMention(t *testing.T) {
	ps := startPingTable(t, 3)
	watcher := connectGameWS(t, ps.router, ps.tg.Game.ID, ps.tokens[1])
	_, post := ps.begin(t, ps.peer(t, 1, "Ser Ott"))
	ps.manager.GetOrCreate(ps.tg.Game.ID).SendChat(context.Background(), markerEvent, nil)

	var live *model.WSMessage
	for _, m := range watcher.framesUntilMarker(t) {
		if m.Type == model.EventScenePostCreated {
			m := m
			var env struct {
				Post struct {
					ID         int64  `json:"id"`
					SystemCode string `json:"system_code"`
				} `json:"post"`
			}
			raw, _ := json.Marshal(m.Payload)
			require.NoError(t, json.Unmarshal(raw, &env))
			if env.Post.SystemCode == "scene.started" {
				live = &m
			}
		}
	}
	require.NotNil(t, live, "the scene.started post was broadcast")
	raw, _ := json.Marshal(live.Payload)
	var env struct {
		Post struct {
			ID        int64   `json:"id"`
			Mentioned []int64 `json:"mentioned_player_ids"`
		} `json:"post"`
	}
	require.NoError(t, json.Unmarshal(raw, &env))
	assert.Equal(t, post, env.Post.ID)
	assert.Equal(t, []int64{ps.pid(1)}, env.Post.Mentioned, "the broadcast carries who it pings")

	code, out := ps.do("GET", 1, ps.tablePath("/posts"), nil)
	require.Equal(t, http.StatusOK, code, "%v", out)
	var found bool
	for _, raw := range out["posts"].([]any) {
		p := raw.(map[string]any)
		if int64(p["id"].(float64)) == post {
			found = true
			assert.Equal(t, "scene.started", p["system_code"])
			assert.Nil(t, p["author_id"], "a system post has no author")
			assert.EqualValues(t, float64(model.SeverityImportant), p["severity"])
			assert.Equal(t, []any{float64(ps.pid(1))}, p["mentioned_player_ids"])
		}
	}
	require.True(t, found, "scene.started is in the feed")
}

// A plan's own scene opens with scene.started too, but it has no situation and
// its people are the plan's, already acting: it pings no one.
func TestSceneStartPing_APlanScenePingsNoOne(t *testing.T) {
	ps := startPingTable(t, 3)
	ctx := context.Background()
	plan, err := ps.q.CreatePlan(ctx, dbgen.CreatePlanParams{
		GameID: ps.tg.Game.ID, PlanType: model.PlanChronicleHistories, Category: model.CategoryPower,
		PreparerID: ps.pid(0), RowNumber: new(int16(1)), PreparedAtRow: 1,
	})
	require.NoError(t, err)
	maybeOpenPlanScene(ctx, ps.q, ps.manager, &plan)

	var post int64
	var kind string
	require.NoError(t, ps.pool.QueryRow(ctx,
		`SELECT id, system_data->>'kind' FROM scene_posts WHERE game_id = $1 AND system_code = 'scene.started'`,
		ps.tg.Game.ID).Scan(&post, &kind))
	require.Equal(t, "plan", kind, "the plan scene did open")
	assert.Empty(t, ps.mentionedPlayers(t, post))
	assert.Empty(t, ps.mentionRowPlayers(post))
}

// ── the push ─────────────────────────────────────────────────────────────────

func TestSceneStartPing_OwnPeerWording(t *testing.T) {
	ps := startPingTable(t, 3)
	sent := ps.pingTick(t, 1, 2)
	_, post := ps.begin(t, ps.peer(t, 1, "Ser Ott"), ps.peer(t, 1, "Dame Orr"))

	ps.tick(t)
	assert.Empty(t, sent.all(), "a ping never sends at once")
	ps.age(t, post)
	ps.tick(t)

	got := sent.all()
	require.Len(t, got, 1, "only the peers' player is pinged")
	assert.Equal(t, "Uneasy — a scene with you", got[0].payload.Title)
	assert.Equal(t,
		ps.name(0)+" began a scene with Ser Ott and Dame Orr at the table with "+ps.name(0)+" and "+ps.name(2),
		got[0].payload.Body)
	assert.NotContains(t, got[0].payload.Body, startPingSituation, "never the situation's text")
	assert.Equal(t, subEndpoint(ps, 1), got[0].endpoint, "to players[1]'s subscription")
	assert.True(t, ps.announced(t, post, ps.pid(1)))

	ps.age(t, post)
	ps.tick(t)
	assert.Len(t, sent.all(), 1, "never resent")
}

func TestSceneStartPing_FreeToPlayWording(t *testing.T) {
	ps := startPingTable(t, 3)
	sent := ps.pingTick(t, 1, 2)
	_, post := ps.begin(t, ps.peer(t, 0, "Brother Aldric"))
	ps.age(t, post)
	ps.tick(t)

	got := sent.all()
	require.Len(t, got, 2, "every non-focus player is pinged")
	for _, g := range got {
		assert.Equal(t, sceneTitle, g.payload.Title)
		assert.Contains(
			t,
			g.payload.Body,
			ps.name(0)+" began a scene, with Brother Aldric free to play at the table with ",
		)
		assert.NotContains(t, g.payload.Body, startPingSituation)
	}
}

// A player with a peer of their own hears about it, not about the free one.
func TestSceneStartPing_OwnPeersBeatFreeOnes(t *testing.T) {
	ps := startPingTable(t, 3)
	sent := ps.pingTick(t, 1, 2)
	_, post := ps.begin(t, ps.peer(t, 0, "Brother Aldric"), ps.peer(t, 1, "Ser Ott"))
	ps.age(t, post)
	ps.tick(t)

	byEndpoint := map[string]string{}
	for _, g := range sent.all() {
		byEndpoint[g.endpoint] = g.payload.Body
	}
	require.Len(t, byEndpoint, 2)
	assert.Contains(t, byEndpoint[subEndpoint(ps, 1)], " began a scene with Ser Ott at the table with ")
	assert.Contains(t, byEndpoint[subEndpoint(ps, 2)], " began a scene, with Brother Aldric free to play")
}

// subEndpoint is the push endpoint pingTick gave players[i].
func subEndpoint(ps *pingScene, i int) string {
	return fmt.Sprintf("https://push.test/%d/%d", ps.tg.Game.ID, i)
}

// The free peer was taken by someone else before the push: neither case fits, so
// the body is just who began it.
func TestSceneStartPing_AClaimedFreePeerLeavesThePlainWording(t *testing.T) {
	ps := startPingTable(t, 4)
	sent := ps.pingTick(t, 1, 2)
	free := ps.peer(t, 0, "Brother Aldric")
	scene, post := ps.begin(t, free)
	n, err := ps.q.ClaimScenePeer(context.Background(), dbgen.ClaimScenePeerParams{
		SceneID: scene, PeerAssetID: free.ID, ControllerPlayerID: new(ps.pid(3)),
	})
	require.NoError(t, err)
	require.EqualValues(t, 1, n)

	ps.age(t, post)
	ps.tick(t)
	byEndpoint := map[string]string{}
	for _, g := range sent.all() {
		byEndpoint[g.endpoint] = g.payload.Body
	}
	require.Len(t, byEndpoint, 2)
	assert.Equal(t,
		ps.name(0)+" began a scene at the table with "+ps.name(0)+", "+ps.name(2)+" and 1 other",
		byEndpoint[subEndpoint(ps, 1)], "players[1]: not theirs, no longer free")
	assert.Equal(t,
		ps.name(0)+" began a scene at the table with "+ps.name(0)+", "+ps.name(1)+" and 1 other",
		byEndpoint[subEndpoint(ps, 2)])
}

// ── merging into one push ────────────────────────────────────────────────────

func (ps *pingScene) dueWait(t *testing.T, i int, muted bool) {
	t.Helper()
	ctx := context.Background()
	require.NoError(t, ps.q.UpsertPendingNotification(ctx, dbgen.UpsertPendingNotificationParams{
		GameID: ps.tg.Game.ID, PlayerID: ps.pid(i), Slot: slotTime(time.Now()), DueAt: slotTime(time.Now()),
	}))
	if muted {
		n, err := ps.q.SetPendingNotificationMuted(ctx,
			dbgen.SetPendingNotificationMutedParams{Muted: true, PlayerID: ps.pid(i)})
		require.NoError(t, err)
		require.EqualValues(t, 1, n)
	}
	_, err := ps.pool.Exec(ctx,
		`UPDATE pending_notifications
		 SET first_waiting_at = now() - interval '61 minutes', due_at = now() - interval '1 minute'
		 WHERE player_id = $1`, ps.pid(i))
	require.NoError(t, err)
}

func TestSceneStartPing_ADueWaitWinsAndGainsASceneSuffix(t *testing.T) {
	ps := startPingTable(t, 3)
	sent := ps.pingTick(t, 1)
	_, post := ps.begin(t, ps.peer(t, 1, "Ser Ott"))
	ps.age(t, post)
	ps.dueWait(t, 1, false)
	ps.tick(t)

	got := sent.all()
	require.Len(t, got, 1, "one push, not a wait and a scene")
	assert.Equal(t, pushTitle, got[0].payload.Title, "the wait's title wins")
	assert.Equal(t,
		"Waiting on you for an hour at the table with "+ps.name(0)+" and "+ps.name(2)+
			" · "+ps.name(0)+" began a scene",
		got[0].payload.Body)
	assert.True(t, ps.announced(t, post, ps.pid(1)))
}

func TestSceneStartPing_AWaitAndAChatPingBothFollow(t *testing.T) {
	ps := startPingTable(t, 3)
	sent := ps.pingTick(t, 1)
	_, post := ps.begin(t, ps.peer(t, 1, "Ser Ott"))
	code, out := ps.say(0, map[string]any{"body": "psst " + tokP(ps.pid(1))})
	require.Equal(t, http.StatusCreated, code, "%v", out)
	ps.age(t, post)
	ps.age(t, idOf(out))
	ps.dueWait(t, 1, false)
	ps.tick(t)

	got := sent.all()
	require.Len(t, got, 1)
	assert.Equal(t, pushTitle, got[0].payload.Title)
	assert.Equal(t,
		"Waiting on you for an hour at the table with "+ps.name(0)+" and "+ps.name(2)+
			" · "+ps.name(0)+" began a scene · "+ps.name(0)+" mentioned you",
		got[0].payload.Body, "the scene's suffix, then the chat ping's")
}

func TestSceneStartPing_AChatPingWithNoWaitFollowsTheSceneBody(t *testing.T) {
	ps := startPingTable(t, 3)
	sent := ps.pingTick(t, 1)
	_, post := ps.begin(t, ps.peer(t, 1, "Ser Ott"))
	code, out := ps.say(2, map[string]any{"body": "psst " + tokP(ps.pid(1))})
	require.Equal(t, http.StatusCreated, code, "%v", out)
	ps.age(t, post)
	ps.age(t, idOf(out))
	ps.tick(t)

	got := sent.all()
	require.Len(t, got, 1)
	assert.Equal(t, sceneTitle, got[0].payload.Title, "the scene's title, not the chat ping's")
	assert.Equal(t,
		ps.name(0)+" began a scene with Ser Ott at the table with "+ps.name(0)+" and "+ps.name(2)+
			" · "+ps.name(2)+" mentioned you",
		got[0].payload.Body)
}

// Several scenes fall due together: the latest names itself, once.
func TestSceneStartPing_SeveralDueScenesUseTheLatest(t *testing.T) {
	ps := startPingTable(t, 3)
	sent := ps.pingTick(t, 1)
	first, post1 := ps.begin(t, ps.peer(t, 1, "Ser Ott"))
	require.NoError(t, ps.q.EndScene(context.Background(), first))
	_, post2 := ps.begin(t, ps.peer(t, 1, "Dame Orr"))
	ps.age(t, post1)
	ps.age(t, post2)
	ps.tick(t)

	got := sent.all()
	require.Len(t, got, 1)
	assert.Contains(t, got[0].payload.Body, "began a scene with Dame Orr ")
	assert.NotContains(t, got[0].payload.Body, "Ser Ott")
}

// The wait's mute stops the wait, not a person speaking to you: it goes out once,
// as a ping, with the scene's own title.
func TestSceneStartPing_GetsThroughAMutedWait(t *testing.T) {
	ps := startPingTable(t, 3)
	sent := ps.pingTick(t, 1)
	_, post := ps.begin(t, ps.peer(t, 1, "Ser Ott"))
	ps.age(t, post)
	ps.dueWait(t, 1, true)
	ps.tick(t)

	got := sent.all()
	require.Len(t, got, 1, "the muted wait sends nothing; the scene's ping does")
	assert.Equal(t, sceneTitle, got[0].payload.Title)
	ps.age(t, post)
	ps.tick(t)
	assert.Len(t, sent.all(), 1, "once")
}

func TestSceneStartPing_ReadingPastTheStartBeforeItIsDueSendsNothing(t *testing.T) {
	ps := startPingTable(t, 3)
	sent := ps.pingTick(t, 1)
	_, post := ps.begin(t, ps.peer(t, 1, "Ser Ott"))
	_, err := ps.q.UpdateReadMarker(context.Background(), dbgen.UpdateReadMarkerParams{
		RequestedID: post, GameID: ps.tg.Game.ID, PlayerID: ps.pid(1)})
	require.NoError(t, err)
	ps.age(t, post)
	ps.tick(t)
	assert.Empty(t, sent.all())
	assert.False(t, ps.announced(t, post, ps.pid(1)))
}

// Two taps on Begin Scene: one scene, so one post and one set of pings.
func TestSceneStartPing_ADoubleTapMakesOnePostAndOnePing(t *testing.T) {
	for range 5 {
		ps := startPingTable(t, 3)
		peer := ps.peer(t, 1, "Ser Ott")
		body := map[string]any{
			"situation": startPingSituation, "location_custom": "The Mill",
			"time_elapsed": "moments", "present_peer_ids": []int64{peer.ID},
		}
		codes := make([]int, 2)
		var wg sync.WaitGroup
		for i := range codes {
			wg.Go(func() { codes[i], _ = ps.do("POST", 0, ps.tablePath("/scenes"), body) })
		}
		wg.Wait()
		created := 0
		for _, c := range codes {
			if c == http.StatusCreated {
				created++
			}
		}
		require.Equal(t, 1, created, "codes %v", codes)

		var posts, mentions int
		require.NoError(t, ps.pool.QueryRow(context.Background(),
			`SELECT count(*) FROM scene_posts WHERE game_id = $1 AND system_code = 'scene.started'`,
			ps.tg.Game.ID).Scan(&posts))
		require.NoError(t, ps.pool.QueryRow(context.Background(),
			`SELECT count(*) FROM post_mentions pm JOIN scene_posts sp ON sp.id = pm.post_id WHERE sp.game_id = $1`,
			ps.tg.Game.ID).Scan(&mentions))
		assert.Equal(t, 1, posts, "one scene.started post")
		assert.Equal(t, 1, mentions, "one reminder row for the one player involved")
	}
}

// ── a scene that can't be named ──────────────────────────────────────────────

// A scene that can't be read (gone, or its focus player's name missing) still
// sends the scene's own title with a plain body. It must never fall back to the
// chat ping's copy with nobody to name ("you were mentioned", " mentioned you").
func TestSceneStartPing_AnUnreadableSceneStillWordsAScenePush(t *testing.T) {
	ps := startPingTable(t, 3)
	ctx := context.Background()
	gone := int64(987654321)
	g := &pingGroup{playerID: ps.pid(1), gameID: ps.tg.Game.ID, sceneID: &gone}
	others := tablematesOf(ctx, ps.q, slog.Default(), ps.tg.Game.ID, ps.pid(1))
	table := ps.name(0) + " and " + ps.name(2)
	push := func(move *pushMove) pushPayload {
		return composePush([]pushTable{
			{gameID: ps.tg.Game.ID, others: others, move: move, ping: pingWords(ctx, ps.q, slog.Default(), g)},
		})
	}

	got := push(nil)
	assert.Equal(t, sceneTitle, got.Title)
	assert.Equal(t, "A scene began at the table with "+table, got.Body)
	assert.NotContains(t, got.Body, "mentioned")

	g.authors = []string{ps.name(2)}
	assert.Equal(t,
		"A scene began at the table with "+table+" · "+ps.name(2)+" mentioned you",
		push(nil).Body)

	g.authors = nil
	assert.Equal(t,
		"Waiting on you for an hour at the table with "+table+" · a scene began",
		push(&pushMove{waited: time.Hour, count: 1, reminded: true}).Body)
}

// The focus player's name comes from their player row, not the roster, so the
// roster failing to load can't empty it.
func TestSceneStartPing_FocusNameDoesNotDependOnTheRoster(t *testing.T) {
	ps := startPingTable(t, 3)
	scene, _ := ps.begin(t, ps.peer(t, 1, "Ser Ott"))
	assert.Equal(t, ps.name(0), sceneFocusName(context.Background(), ps.q, slog.Default(), scene))
}

// A due mention on a system post that is neither a scene's start nor written by
// a player has no one to name: it makes no push at all (and no empty name).
func TestSceneStartPing_AnAuthorlessNonScenePostSendsNothing(t *testing.T) {
	ps := startPingTable(t, 3)
	sent := ps.pingTick(t, 1)
	ctx := context.Background()
	code := "plan.prepared"
	post, err := ps.q.CreateSystemPost(ctx, dbgen.CreateSystemPostParams{
		GameID: ps.tg.Game.ID, Body: "A plan was prepared.", Severity: model.SeverityImportant,
		SystemCode: &code, MentionedPlayerIds: []int64{ps.pid(1)},
	})
	require.NoError(t, err)
	require.NoError(t, ps.q.InsertPostMentions(ctx, dbgen.InsertPostMentionsParams{
		PostID: post.ID, PlayerIds: []int64{ps.pid(1)},
	}))
	ps.age(t, post.ID)
	ps.tick(t)
	assert.Empty(t, sent.all())
}
