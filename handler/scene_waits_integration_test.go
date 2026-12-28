//go:build integration

// handler/scene_waits_integration_test.go — who a turn scene waits on, through
// the routes and the reminder check (DECISIONS, "Who the scene waits on"). The
// rule itself is pinned without a database in scene_waits_test.go. Built on the
// chat-ping harness: seat 0 owns the scene, seat 1 plays Lord Bram, Old Wren is
// free and Sir Kestrel is the owner's.

package handler

import (
	"context"
	"log/slog"
	"net/http"
	"strconv"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"uneasy/db"
	dbgen "uneasy/db/gen"
	"uneasy/model"
)

func (ps *pingScene) waiting(t *testing.T) []int64 {
	t.Helper()
	rs, err := ComputeRowState(context.Background(), ps.q, ps.tg.Game.ID)
	require.NoError(t, err)
	require.Equal(t, model.RowStateSceneActive, rs.Kind)
	return rs.ActingPlayerIDs
}

func (ps *pingScene) answer(t *testing.T, seat int, answer string, on bool) int {
	t.Helper()
	path := ps.tablePath("/scenes/" + strconv.FormatInt(ps.activeSceneID(), 10) + "/answer")
	code, _ := ps.do("POST", seat, path, map[string]any{"answer": answer, "on": on})
	return code
}

// speak posts in character as asset, with an optional mention in the words.
func (ps *pingScene) speak(t *testing.T, seat int, asset dbgen.Asset, words string) int64 {
	t.Helper()
	code, out := ps.say(seat, map[string]any{"body": words, "speaking_as_asset_id": asset.ID})
	require.Equal(t, http.StatusCreated, code, "%v", out)
	return idOf(out)
}

func (ps *pingScene) talk(t *testing.T, seat int, words string) int64 {
	t.Helper()
	code, out := ps.say(seat, map[string]any{"body": words})
	require.Equal(t, http.StatusCreated, code, "%v", out)
	return idOf(out)
}

// One scene through presses, posts, a claim and an edit.
func TestSceneWaits_FollowsWhatPlayersDo(t *testing.T) {
	ps := newPingScene(t, 3)
	p0, p1, p2 := ps.pid(0), ps.pid(1), ps.pid(2)
	assert.ElementsMatch(t, []int64{p1, p2}, ps.waiting(t), "a new scene: its player, and who may claim")

	require.Equal(t, http.StatusOK, ps.answer(t, 2, "sit_out", true))
	require.Equal(t, http.StatusOK, ps.answer(t, 1, "nothing_to_add", true))
	assert.Equal(t, []int64{p0}, ps.waiting(t))
	require.Equal(t, http.StatusOK, ps.answer(t, 1, "nothing_to_add", false))
	assert.Equal(t, []int64{p1}, ps.waiting(t), "undone")
	require.Equal(t, http.StatusOK, ps.answer(t, 1, "nothing_to_add", false))
	assert.Equal(t, []int64{p1}, ps.waiting(t), "a second off changes nothing")

	ps.speak(t, 1, ps.claimed, "Aye.")
	assert.Equal(t, []int64{p0}, ps.waiting(t), "the last speaker waits for someone else")
	ps.talk(t, 2, "nice")
	assert.Equal(t, []int64{p0}, ps.waiting(t), "table-talk passes nothing")
	ps.speak(t, 0, ps.mine, "Hm.")
	assert.Equal(t, []int64{p1}, ps.waiting(t))

	ps.talk(t, 0, "your go? "+tokP(p2))
	assert.ElementsMatch(t, []int64{p1, p2}, ps.waiting(t), "a mention calls back a player sitting out")

	code, out := ps.do("POST", 2, ps.claimPath(ps.activeSceneID()), map[string]any{"peer_asset_id": ps.unclaimed.ID})
	require.Equal(t, http.StatusOK, code, "%v", out)
	assert.ElementsMatch(t, []int64{p1, p2}, ps.waiting(t), "claiming doesn't end their turn")

	require.Equal(t, http.StatusOK, ps.answer(t, 1, "nothing_to_add", true))
	ps.speak(t, 2, ps.unclaimed, "Well.")
	assert.Equal(t, []int64{p0}, ps.waiting(t))
	ps.speak(t, 1, ps.claimed, "Actually.")
	assert.ElementsMatch(t, []int64{p0, p2}, ps.waiting(t), "speaking takes a press back")

	// A mention added by an edit, of the last speaker.
	post := ps.talk(t, 0, "one more thing")
	code, out = ps.edit(0, post, map[string]any{"body": "one more thing " + tokP(p1)})
	require.Equal(t, http.StatusOK, code, "%v", out)
	assert.ElementsMatch(t, []int64{p0, p1, p2}, ps.waiting(t))
	code, out = ps.edit(0, post, map[string]any{"body": "one more thing"})
	require.Equal(t, http.StatusOK, code, "%v", out)
	assert.ElementsMatch(t, []int64{p0, p1, p2}, ps.waiting(t), "taking the mention away leaves the call")

	// The call outlasts a press and its undo, though they spoke last.
	require.Equal(t, http.StatusOK, ps.answer(t, 1, "nothing_to_add", true))
	assert.NotContains(t, ps.waiting(t), p1)
	require.Equal(t, http.StatusOK, ps.answer(t, 1, "nothing_to_add", false))
	assert.Contains(t, ps.waiting(t), p1)
}

// A claim takes back the claimer's press, and leaves a mention of them standing.
func TestSceneWaits_AClaim(t *testing.T) {
	claim := func(t *testing.T, ps *pingScene, seat int) {
		code, out := ps.do("POST", seat, ps.claimPath(ps.activeSceneID()),
			map[string]any{"peer_asset_id": ps.unclaimed.ID})
		require.Equal(t, http.StatusOK, code, "%v", out)
	}
	t.Run("after a press", func(t *testing.T) {
		ps := newPingScene(t, 2)
		require.Equal(t, http.StatusOK, ps.answer(t, 1, "nothing_to_add", true))
		assert.NotContains(t, ps.waiting(t), ps.pid(1))
		claim(t, ps, 1)
		assert.Contains(t, ps.waiting(t), ps.pid(1))
	})
	t.Run("after a mention", func(t *testing.T) {
		ps := newPingScene(t, 2)
		ps.speak(t, 1, ps.claimed, "Aye.")
		ps.talk(t, 0, "and? "+tokP(ps.pid(1)))
		claim(t, ps, 1)
		assert.Contains(t, ps.waiting(t), ps.pid(1), "they spoke last, and were asked")
	})
}

// The owner mentioning, as themselves or as a character, never calls themselves.
func TestSceneWaits_TheOwnersOwnMention(t *testing.T) {
	ps := newPingScene(t, 2)
	ps.talk(t, 0, "note "+tokP(ps.pid(0)))
	assert.Equal(t, []int64{ps.pid(1)}, ps.waiting(t))
	ps.speak(t, 0, ps.mine, "I, "+tokA(ps.mine.ID))
	assert.Equal(t, []int64{ps.pid(1)}, ps.waiting(t))
}

func TestSceneWaits_AnswerRefusals(t *testing.T) {
	ps := newPingScene(t, 3)
	assert.Equal(t, http.StatusConflict, ps.answer(t, 0, "nothing_to_add", true), "the owner")
	assert.Equal(t, http.StatusConflict, ps.answer(t, 2, "nothing_to_add", true), "no character")
	assert.Equal(t, http.StatusConflict, ps.answer(t, 1, "sit_out", true), "has a character")
	assert.Equal(t, http.StatusBadRequest, ps.answer(t, 1, "shrug", true))

	before := len(ps.systemPosts(t))
	require.Equal(t, http.StatusOK, ps.answer(t, 1, "nothing_to_add", true))
	assert.Len(t, ps.systemPosts(t), before, "a press posts nothing")

	sid := ps.activeSceneID()
	code, _ := ps.do("POST", 0, ps.endPath(), map[string]any{"record_line": "Done."})
	require.Equal(t, http.StatusOK, code)
	code, _ = ps.do("POST", 1, ps.tablePath("/scenes/"+strconv.FormatInt(sid, 10)+"/answer"),
		map[string]any{"answer": "nothing_to_add", "on": true})
	assert.Equal(t, http.StatusConflict, code, "the scene has ended")
}

func (ps *pingScene) systemPosts(t *testing.T) []map[string]any {
	t.Helper()
	code, out := ps.do("GET", 0, ps.tablePath("/posts"), nil)
	require.Equal(t, http.StatusOK, code)
	var got []map[string]any
	for _, p := range out["posts"].([]any) {
		if post := p.(map[string]any); post["system_code"] != nil {
			got = append(got, post)
		}
	}
	return got
}

// A page hears of a post before the row state it caused, so the chat keeps its
// order; table-talk that mentions nobody sends no row state at all.
func TestSceneWaits_APostThenTheRowState(t *testing.T) {
	ps := newPingScene(t, 2)
	watcher := connectGameWS(t, ps.router, ps.tg.Game.ID, ps.tokens[0])
	types := func() []string {
		ps.manager.GetOrCreate(ps.tg.Game.ID).SendChat(context.Background(), markerEvent, nil)
		var got []string
		for _, m := range watcher.framesUntilMarker(t) {
			switch m.Type {
			case model.EventScenePostCreated, model.EventScenePostEdited, model.EventRowStateChanged:
				got = append(got, m.Type)
			}
		}
		return got
	}
	ps.talk(t, 1, "just talking")
	assert.Equal(t, []string{model.EventScenePostCreated}, types())
	spoken := ps.speak(t, 1, ps.claimed, "Aye.")
	assert.Equal(t, []string{model.EventScenePostCreated, model.EventRowStateChanged}, types())
	code, out := ps.edit(1, spoken, map[string]any{"body": "Aye!"})
	require.Equal(t, http.StatusOK, code, "%v", out)
	assert.Equal(t, []string{model.EventScenePostEdited}, types())
	code, out = ps.edit(1, spoken, map[string]any{"body": "Aye? " + tokP(ps.pid(0))})
	require.Equal(t, http.StatusOK, code, "%v", out)
	assert.Equal(t, []string{model.EventScenePostEdited, model.EventRowStateChanged}, types())
}

// Two posts mentioning each other's authors write each other's rows, so a post
// and an edit each take the scene's lock first: with it held, they wait for it.
func TestSceneWaits_AMentionWaitsForTheScene(t *testing.T) {
	ps := newPingScene(t, 2)
	ctx := context.Background()
	waitsFor := func(name string, want int, send func() int) {
		tx, err := ps.pool.Begin(ctx)
		require.NoError(t, err)
		defer func() { _ = tx.Rollback(ctx) }()
		_, err = ps.q.WithTx(tx).LockScene(ctx, ps.activeSceneID())
		require.NoError(t, err)
		done := make(chan int, 1)
		go func() { done <- send() }()
		select {
		case code := <-done:
			t.Fatalf("the %s did not wait for the scene's lock: %d", name, code)
		case <-time.After(500 * time.Millisecond):
		}
		require.NoError(t, tx.Commit(ctx))
		assert.Equal(t, want, <-done, name)
	}
	waitsFor("post", http.StatusCreated, func() int {
		code, _ := ps.say(1, map[string]any{"body": tokP(ps.pid(0))})
		return code
	})
	mine := ps.talk(t, 0, "and")
	waitsFor("edit", http.StatusOK, func() int {
		code, _ := ps.edit(0, mine, map[string]any{"body": "and " + tokP(ps.pid(1))})
		return code
	})
	line := ps.speak(t, 1, ps.claimed, "Aye.")
	waitsFor("delete", http.StatusOK, func() int {
		code, _ := ps.del(1, line)
		return code
	})
}

// Deleting your last in-character line puts "who spoke last" back to the line
// before it, or to the scene's owner.
func TestSceneWaits_DeletingALine(t *testing.T) {
	ps := newPingScene(t, 2)
	p0, p1 := ps.pid(0), ps.pid(1)
	watcher := connectGameWS(t, ps.router, ps.tg.Game.ID, ps.tokens[0])
	rowStates := func() (n int) {
		ps.manager.GetOrCreate(ps.tg.Game.ID).SendChat(context.Background(), markerEvent, nil)
		for _, m := range watcher.framesUntilMarker(t) {
			if m.Type == model.EventRowStateChanged {
				n++
			}
		}
		return n
	}
	remove := func(seat int, post int64) {
		code, out := ps.del(seat, post)
		require.Equal(t, http.StatusOK, code, "%v", out)
	}

	only := ps.speak(t, 1, ps.claimed, "Aye.")
	assert.Equal(t, []int64{p0}, ps.waiting(t))
	rowStates()
	remove(1, only)
	assert.Equal(t, 1, rowStates(), "who is waited on changed")
	assert.Equal(t, []int64{p1}, ps.waiting(t), "nobody has spoken: the owner counts as last")

	ps.speak(t, 0, ps.mine, "Well?")
	second := ps.speak(t, 1, ps.claimed, "Nay.")
	assert.Equal(t, []int64{p0}, ps.waiting(t))
	remove(1, second)
	assert.Equal(t, []int64{p1}, ps.waiting(t), "the owner's line is the last again")

	talk := ps.talk(t, 1, "brb")
	rowStates()
	remove(1, talk)
	assert.Equal(t, 0, rowStates(), "table-talk passes nothing")
}

// Speaking takes a player's row away, and with it a mention of them: deleting
// the line must not lose a question they haven't answered.
func TestSceneWaits_DeletingALineKeepsAQuestion(t *testing.T) {
	remove := func(t *testing.T, ps *pingScene, post int64) {
		code, out := ps.del(1, post)
		require.Equal(t, http.StatusOK, code, "%v", out)
	}
	t.Run("asked since the line that is now their last", func(t *testing.T) {
		ps := newPingScene(t, 2)
		ps.speak(t, 1, ps.claimed, "Aye.")
		ps.talk(t, 0, "and? "+tokP(ps.pid(1)))
		answer := ps.speak(t, 1, ps.claimed, "Well.")
		assert.NotContains(t, ps.waiting(t), ps.pid(1))
		remove(t, ps, answer)
		assert.Contains(t, ps.waiting(t), ps.pid(1))
	})
	t.Run("asked before it", func(t *testing.T) {
		ps := newPingScene(t, 2)
		ps.talk(t, 0, "and? "+tokP(ps.pid(1)))
		ps.speak(t, 1, ps.claimed, "Well.")
		second := ps.speak(t, 1, ps.claimed, "Also.")
		remove(t, ps, second)
		assert.NotContains(t, ps.waiting(t), ps.pid(1), "the line that is left answered it")
	})
	t.Run("a call already standing stays", func(t *testing.T) {
		ps := newPingScene(t, 2)
		old := ps.talk(t, 0, "hm")
		ps.speak(t, 1, ps.claimed, "Aye.")
		second := ps.speak(t, 1, ps.claimed, "Also.")
		code, out := ps.edit(0, old, map[string]any{"body": "hm " + tokP(ps.pid(1))})
		require.Equal(t, http.StatusOK, code, "%v", out)
		remove(t, ps, second)
		assert.Contains(t, ps.waiting(t), ps.pid(1))
	})
	t.Run("a press stays", func(t *testing.T) {
		ps := newPingScene(t, 2)
		line := ps.speak(t, 1, ps.claimed, "Aye.")
		require.Equal(t, http.StatusOK, ps.answer(t, 1, "nothing_to_add", true))
		remove(t, ps, line)
		assert.NotContains(t, ps.waiting(t), ps.pid(1))
	})
}

// A deleted line is not a fresh wait: no scene's-start words again, and the
// reminders carry on from the step they had reached.
func TestSceneReminders_DeletingALine(t *testing.T) {
	t.Run("the only line", func(t *testing.T) {
		ps := newPingScene(t, 2)
		ctx := context.Background()
		_, err := ps.pool.Exec(ctx, `UPDATE accounts SET notifications_on = true`)
		require.NoError(t, err)
		line := ps.speak(t, 1, ps.claimed, "Aye.")
		code, out := ps.del(1, line)
		require.Equal(t, http.StatusOK, code, "%v", out)
		require.NoError(t, reconcileWaitees(ctx, ps.q, ps.tg.Game.ID, time.Now()))
		var opening bool
		require.NoError(t, ps.pool.QueryRow(ctx,
			`SELECT scene_opening FROM pending_notifications WHERE player_id = $1`, ps.pid(1)).Scan(&opening))
		assert.False(t, opening)
	})
	t.Run("the ladder", func(t *testing.T) {
		ps := newPingScene(t, 2)
		g := ps.ladder(t)
		line := ps.speak(t, 1, ps.claimed, "Aye.")
		ps.speak(t, 0, ps.mine, "And?")
		require.Len(t, g.walk("13 10:15", "13 11:15"), 1)
		step := g.row().Step
		code, out := ps.del(1, line)
		require.Equal(t, http.StatusOK, code, "%v", out)
		g.tick(g.at("13 11:45"))
		assert.Equal(t, step, g.row().Step, "deleting isn't speaking")

		ps.speak(t, 1, ps.claimed, "Again.")
		ps.speak(t, 0, ps.mine, "Well?")
		g.tick(g.at("13 12:15"))
		assert.EqualValues(t, 0, g.row().Step, "speaking still starts them afresh")
	})
}

// A player with two characters is waited on once, and speaking as either passes it.
func TestSceneWaits_TwoCharacters(t *testing.T) {
	ps := newPingScene(t, 3)
	code, out := ps.do("POST", 1, ps.claimPath(ps.activeSceneID()), map[string]any{"peer_asset_id": ps.unclaimed.ID})
	require.Equal(t, http.StatusOK, code, "%v", out)
	assert.Equal(t, []int64{ps.pid(1)}, ps.waiting(t), "once, and nobody else: no character is free")
	ps.speak(t, 1, ps.unclaimed, "As the second.")
	assert.Equal(t, []int64{ps.pid(0)}, ps.waiting(t))
}

// An edit in a scene that has since ended calls nobody back.
func TestSceneWaits_AnEditAfterTheSceneEnded(t *testing.T) {
	ps := newPingScene(t, 2)
	post := ps.talk(t, 0, "before the end")
	code, _ := ps.do("POST", 0, ps.endPath(), map[string]any{"record_line": "Done."})
	require.Equal(t, http.StatusOK, code)
	code, out := ps.edit(0, post, map[string]any{"body": "after " + tokP(ps.pid(1))})
	require.Equal(t, http.StatusOK, code, "%v", out)
	assert.Zero(t, ps.answerRows(t))
}

func (ps *pingScene) answerRows(t *testing.T) (n int) {
	t.Helper()
	require.NoError(t, ps.pool.QueryRow(context.Background(), `SELECT count(*) FROM scene_answers`).Scan(&n))
	return n
}

// A plan's own scene is left as it was: no answers, no row state from its chat.
func TestSceneWaits_APlanSceneIsUntouched(t *testing.T) {
	h := newPostsHarness(t, 3)
	ps := &pingScene{postsHarness: h}
	ctx := context.Background()
	plan, err := h.q.CreatePlan(ctx, dbgen.CreatePlanParams{
		GameID: h.tg.Game.ID, PlanType: model.PlanChronicleHistories, Category: model.CategoryPower,
		PreparerID: ps.pid(0), RowNumber: new(int16(1)), PreparedAtRow: 1,
	})
	require.NoError(t, err)
	maybeOpenPlanScene(ctx, h.q, h.manager, &plan)
	sid := ps.activeSceneID()

	watcher := connectGameWS(t, h.router, h.tg.Game.ID, h.tokens[0])
	ps.talk(t, 1, "a word "+tokP(ps.pid(2)))
	h.manager.GetOrCreate(h.tg.Game.ID).SendChat(ctx, markerEvent, nil)
	for _, m := range watcher.framesUntilMarker(t) {
		assert.NotEqual(t, model.EventRowStateChanged, m.Type)
	}
	code, _ := ps.do("POST", 1, ps.tablePath("/scenes/"+strconv.FormatInt(sid, 10)+"/answer"),
		map[string]any{"answer": "nothing_to_add", "on": true})
	assert.Equal(t, http.StatusConflict, code)
	assert.Zero(t, ps.answerRows(t))
}

// A swap mid-scene must not hand the owner's character to a free or claimed
// place: they still speak as them, and nobody can claim them.
func TestSceneWaits_TheOwnersNewMainCharacter(t *testing.T) {
	ps := newPingScene(t, 2)
	ctx := context.Background()
	sid := ps.activeSceneID()
	_, err := ps.pool.Exec(ctx, `UPDATE assets SET is_main_character = false WHERE owner_id = $1`, ps.pid(0))
	require.NoError(t, err)
	main := createTestPeer(t, ps.q, ps.tg.Game.ID, ps.pid(0), "The New Face", true)

	repointScenePeerToNewMainCharacter(ctx, ps.q, ps.manager, ps.tg.Game.ID, ps.pid(0), main.ID)
	peers, err := ps.q.ListScenePeers(ctx, sid)
	require.NoError(t, err)
	for _, p := range peers {
		assert.NotEqual(t, main.ID, p.PeerAssetID, "no peer row was taken over")
	}
	ps.speak(t, 0, main, "Still me.")

	// Even where a row for them exists, it is theirs, and not a free character.
	code, out := ps.do("POST", 1, ps.claimPath(sid), map[string]any{"peer_asset_id": ps.unclaimed.ID})
	require.Equal(t, http.StatusOK, code, "%v", out)
	require.NoError(t, ps.q.InsertScenePeer(ctx, dbgen.InsertScenePeerParams{SceneID: sid, PeerAssetID: main.ID}))
	rs, err := ComputeRowState(ctx, ps.q, ps.tg.Game.ID)
	require.NoError(t, err)
	assert.False(t, rs.SceneTurn.CharacterFree)
	code, out = ps.do("POST", 1, ps.claimPath(sid), map[string]any{"peer_asset_id": main.ID})
	assert.Equal(t, http.StatusForbidden, code, "%v", out)
	ps.speak(t, 0, main, "Still me.")
}

// A character destroyed mid-scene is no longer held, and someone is still waited on.
func TestSceneWaits_CharactersLost(t *testing.T) {
	ps := newPingScene(t, 2)
	lose := func(ids ...int64) {
		_, err := ps.pool.Exec(context.Background(),
			`UPDATE assets SET is_destroyed = true WHERE id = ANY($1)`, ids)
		require.NoError(t, err)
	}
	lose(ps.claimed.ID)
	assert.Equal(t, []int64{ps.pid(1)}, ps.waiting(t), "one is still free to claim")
	lose(ps.unclaimed.ID, ps.mine.ID)
	assert.Equal(t, []int64{ps.pid(0)}, ps.waiting(t), "nobody left in it: the owner")
}

// ladder follows seat 1's reminders over the scene.
func (ps *pingScene) ladder(t *testing.T) *ladderGame {
	t.Helper()
	g := &ladderGame{
		t: t, pool: ps.pool, q: ps.q, store: db.NewStore(ps.pool), tg: ps.tg,
		sent: capturePushes(t), london: zoneNamed(t, "Europe/London"), used: fakeUse{},
	}
	g.watch(ps.tg.Players[1])
	g.movedAt("01 21:00")
	return g
}

func TestSceneReminders(t *testing.T) {
	ps := newPingScene(t, 2)
	g := ps.ladder(t)
	alice, bob := ps.tg.Players[0].DisplayName, ps.tg.Players[1].DisplayName
	last := func() pushPayload { all := g.sent.all(); return all[len(all)-1].payload }

	require.Len(t, g.walk("13 10:15", "13 11:15"), 1)
	assert.Equal(t, sceneTitle, last().Title, "a wait that began with the scene")
	assert.Equal(t, alice+" began a scene with Lord Bram at the table with "+alice, last().Body)

	require.Len(t, g.walk("13 11:45", "13 20:15"), 1)
	assert.Contains(t, last().Body, " in "+alice+"'s scene at the table with "+alice)

	// Table-talk leaves the ladder where it is.
	ps.talk(t, 1, "brb")
	g.tick(g.at("13 20:45"))
	assert.EqualValues(t, 2, g.row().Step)

	// They speak and are waited on again between two checks: a new wait.
	ps.speak(t, 1, ps.claimed, "Aye.")
	ps.speak(t, 0, ps.mine, "And?")
	g.tick(g.at("13 21:15"))
	assert.EqualValues(t, 0, g.row().Step, "reminders start afresh")
	require.Len(t, g.walk("14 08:15", "14 08:15"), 1)
	assert.Equal(t, "Uneasy — your move", last().Title, "not the scene's opening words again")
	assert.Contains(t, last().Body, "in "+alice+"'s scene")

	// A new scene, with a row left spent from the last one.
	g.exec(`UPDATE pending_notifications SET step = 5 WHERE player_id = $1`, g.waitee.ID)
	// A round of turns between, with no check in it.
	step := func(seat int, path string, body map[string]any) {
		code, out := ps.do("POST", seat, ps.tablePath(path), body)
		require.Less(t, code, 300, "%s: %v", path, out)
	}
	step(0, "/end-scene", map[string]any{"record_line": "Done."})
	step(0, "/pass-focus", nil)
	step(1, "/scenes", map[string]any{
		"situation": "Elsewhere.", "location_custom": "The Mill", "time_elapsed": "moments",
	})
	step(1, "/end-scene", map[string]any{"record_line": "Done too."})
	step(1, "/pass-focus", nil)
	code, out := ps.do("POST", 0, ps.tablePath("/scenes"), map[string]any{
		"situation": "Later.", "location_custom": "The Mill", "time_elapsed": "moments",
		"present_peer_ids": []int64{ps.claimed.ID},
	})
	require.Equal(t, http.StatusCreated, code, "%v", out)
	// Muted since their own turn in that round, which would have ended a mute.
	muteSeat(t, g.q, g.waitee.ID, g.at("15 10:30"))
	g.tick(g.at("15 10:15"))
	row := g.row()
	assert.EqualValues(t, 0, row.Step)
	seat, err := g.q.GetPlayerByID(context.Background(), g.waitee.ID)
	require.NoError(t, err)
	assert.True(t, seat.MutedUntil.Valid, "a new scene remakes the row, which drops no mute")

	// The owner's own reminders name the scene as theirs.
	g.watch(ps.tg.Players[0])
	code, out = ps.do("POST", 1, ps.claimPath(ps.activeSceneID()), map[string]any{"peer_asset_id": ps.claimed.ID})
	require.Equal(t, http.StatusOK, code, "%v", out)
	require.Equal(t, http.StatusOK, ps.answer(t, 1, "nothing_to_add", true))
	require.NotEmpty(t, g.walk("15 10:45", "15 11:45"))
	assert.Equal(t, "Uneasy — your move", last().Title)
	assert.Contains(t, last().Body, " in your scene at the table with "+bob)
}

// The opening words go to a wait that began with the scene: a mention before the
// first check doesn't lose them, and a press does, even once a claim cleared it.
func TestSceneReminders_TheOpeningWords(t *testing.T) {
	ps := newPingScene(t, 3)
	ctx := context.Background()
	_, err := ps.pool.Exec(ctx, `UPDATE accounts SET notifications_on = true`)
	require.NoError(t, err)
	ps.talk(t, 0, "your go? "+tokP(ps.pid(1)))
	require.Equal(t, http.StatusOK, ps.answer(t, 2, "sit_out", true))
	require.Equal(t, http.StatusOK, ps.answer(t, 2, "sit_out", false))
	code, out := ps.do("POST", 2, ps.claimPath(ps.activeSceneID()),
		map[string]any{"peer_asset_id": ps.unclaimed.ID})
	require.Equal(t, http.StatusOK, code, "%v", out)

	require.NoError(t, reconcileWaitees(ctx, ps.q, ps.tg.Game.ID, time.Now()))
	opening := func(seat int) (got bool) {
		require.NoError(t, ps.pool.QueryRow(ctx,
			`SELECT scene_opening FROM pending_notifications WHERE player_id = $1`, ps.pid(seat)).Scan(&got))
		return got
	}
	assert.True(t, opening(1), "mentioned, and yet to act")
	assert.False(t, opening(2), "they sat out, took it back, then claimed")
}

// What a scene's first reminder says about its characters.
func TestSceneNames(t *testing.T) {
	ps := newPingScene(t, 3)
	ctx := context.Background()
	sid := ps.activeSceneID()
	// The owner's main character in an unclaimed row, as a swap can leave it.
	_, err := ps.pool.Exec(ctx, `UPDATE assets SET is_main_character = false WHERE owner_id = $1`, ps.pid(0))
	require.NoError(t, err)
	main := createTestPeer(t, ps.q, ps.tg.Game.ID, ps.pid(0), "The New Face", true)
	require.NoError(t, ps.q.InsertScenePeer(ctx, dbgen.InsertScenePeerParams{SceneID: sid, PeerAssetID: main.ID}))

	focus, own, free := sceneNames(ctx, ps.q, slog.Default(), ps.pid(2), sid)
	assert.Equal(t, ps.tg.Players[0].DisplayName, focus)
	assert.Empty(t, own)
	assert.Equal(t, []string{ps.unclaimed.Name}, free, "never the owner's main character")

	focus, own, free = sceneNames(ctx, ps.q, slog.Default(), ps.pid(2), sid+1000)
	assert.Empty(t, focus)
	assert.Empty(t, own)
	assert.Empty(t, free)
}

// An older server stored a ping on the scene.started post. It is claimed and
// sends nothing.
func TestSceneReminders_AStoredSceneStartPingSendsNothing(t *testing.T) {
	ps := newPingScene(t, 2)
	ctx := context.Background()
	sent := ps.pingTick(t, 1)
	var post int64
	require.NoError(t, ps.pool.QueryRow(ctx,
		`SELECT id FROM scene_posts WHERE game_id = $1 AND system_code = 'scene.started'`, ps.tg.Game.ID).Scan(&post))
	_, err := ps.q.InsertPostMentions(ctx, dbgen.InsertPostMentionsParams{PostID: post, PlayerIds: []int64{ps.pid(1)}})
	require.NoError(t, err)
	ps.age(t, post)

	sendDueNotifications(ctx, db.NewStore(ps.pool), slog.Default(), noUse, time.Now())

	assert.Empty(t, sent.all())
	assert.True(t, ps.announced(t, post, ps.pid(1)))
}

// Naming an asset with `#`, on a send or an edit, pings nobody and calls nobody back, though the
// asset is a peer in the scene (decisions "Naming an asset in chat").
func TestSceneWaits_NamingAnAssetCallsNobody(t *testing.T) {
	ps := newPingScene(t, 3)
	p0, p1 := ps.pid(0), ps.pid(1)
	require.Equal(t, http.StatusOK, ps.answer(t, 2, "sit_out", true))
	ps.speak(t, 1, ps.claimed, "Aye.")
	require.Equal(t, []int64{p0}, ps.waiting(t))

	post := ps.talk(t, 0, "about "+tokN(ps.claimed.ID))
	assert.Equal(t, []int64{p0}, ps.waiting(t), "sending a named peer calls nobody back")
	assert.Empty(t, ps.mentionRows(post))

	edit := func(body string) []int64 {
		code, out := ps.edit(0, post, map[string]any{"body": body})
		require.Equal(t, http.StatusOK, code, "%v", out)
		return mentionedOf(t, out)
	}
	assert.Empty(t, edit("about "+tokN(ps.unclaimed.ID)+" and "+tokN(ps.claimed.ID)), "adding or changing a #")
	assert.Equal(t, []int64{p0}, ps.waiting(t))
	assert.Empty(t, edit("about nothing"), "taking a # away")
	assert.Equal(t, []int64{p0}, ps.waiting(t))

	// The same asset with @ does ping, and turning it back into # withdraws the unsent ping.
	assert.Equal(t, []int64{p1}, edit("about "+tokA(ps.claimed.ID)))
	require.Len(t, ps.mentionRows(post), 1)
	assert.Empty(t, edit("about "+tokN(ps.claimed.ID)))
	assert.Empty(t, ps.mentionRows(post))
}
