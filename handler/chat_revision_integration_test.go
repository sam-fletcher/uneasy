//go:build integration

// handler/chat_revision_integration_test.go — editing and deleting a chat
// message by row (owner ruling 2026-12-23, DECISIONS "Editing a chat message"),
// through the routes. Built on the chat-ping harness.

package handler

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
	"uneasy/model"
)

// setGame moves the game to a phase and row, as play would.
func (h *postsHarness) setGame(phase model.GamePhase, row int16) {
	h.t.Helper()
	ctx := context.Background()
	require.NoError(h.t, h.q.SetGamePhase(ctx, dbgen.SetGamePhaseParams{ID: h.tg.Game.ID, Phase: phase}))
	require.NoError(h.t, h.q.SetCurrentRow(ctx, dbgen.SetCurrentRowParams{ID: h.tg.Game.ID, CurrentRow: row}))
}

func (h *postsHarness) note(idx int, words string) int64 {
	h.t.Helper()
	code, out := h.say(idx, map[string]any{"body": words})
	require.Equal(h.t, http.StatusCreated, code, "%v", out)
	return idOf(out)
}

func (h *postsHarness) del(idx int, postID int64) (int, map[string]any) {
	return h.do("DELETE", idx, h.tablePath(fmt.Sprintf("/posts/%d", postID)), nil)
}

// assertChange edits then deletes postID, expecting each to work (open) or be refused.
func (h *postsHarness) assertChange(idx int, postID int64, open bool) {
	h.t.Helper()
	code, out := h.edit(idx, postID, map[string]any{"body": "reworded"})
	if open {
		assert.Equal(h.t, http.StatusOK, code, "edit: %v", out)
	} else {
		assert.Equal(h.t, http.StatusConflict, code, "edit: %v", out)
		assert.Equal(h.t, editWindowClosed, out["error"])
	}
	code, out = h.del(idx, postID)
	if open {
		assert.Equal(h.t, http.StatusOK, code, "delete: %v", out)
	} else {
		assert.Equal(h.t, http.StatusConflict, code, "delete: %v", out)
		assert.Equal(h.t, deleteWindowClosed, out["error"])
	}
}

// Any message of yours this row; after it, only the latest, and only to edit.
func TestChatRevision_ByRow(t *testing.T) {
	h := newPostsHarness(t, 2)
	h.setGame(model.PhaseMainEvent, 3)
	a, b, c := h.note(0, "a"), h.note(0, "b"), h.note(0, "c")
	h.note(1, "another player's later line locks nothing of mine")

	code, out := h.edit(0, a, map[string]any{"body": "a, reworded"})
	require.Equal(t, http.StatusOK, code, "%v", out)
	code, out = h.del(0, b)
	require.Equal(t, http.StatusOK, code, "%v", out)

	h.setGame(model.PhaseMainEvent, 4)
	h.assertChange(0, a, false)
	code, out = h.edit(0, c, map[string]any{"body": "c, reworded"})
	assert.Equal(t, http.StatusOK, code, "the latest is always editable: %v", out)
	code, out = h.del(0, c)
	assert.Equal(t, http.StatusConflict, code, "the exception is for editing only")
	assert.Equal(t, deleteWindowClosed, out["error"])

	h.note(0, "d")
	code, out = h.edit(0, c, map[string]any{"body": "too late"})
	assert.Equal(t, http.StatusConflict, code, "no longer the latest: %v", out)
}

// A deleted message still counts as your newest, and is never edited.
func TestChatRevision_DeletingTheNewestReopensNothing(t *testing.T) {
	h := newPostsHarness(t, 2)
	h.setGame(model.PhaseMainEvent, 1)
	a := h.note(0, "a")
	h.setGame(model.PhaseMainEvent, 2)
	b := h.note(0, "b")
	code, out := h.del(0, b)
	require.Equal(t, http.StatusOK, code, "%v", out)

	code, out = h.edit(0, a, map[string]any{"body": "reopened?"})
	assert.Equal(t, http.StatusConflict, code)
	assert.Equal(t, editWindowClosed, out["error"])
	h.setGame(model.PhaseMainEvent, 3)
	code, out = h.edit(0, b, map[string]any{"body": "back again"})
	assert.Equal(t, http.StatusConflict, code)
	assert.Equal(t, editDeleted, out["error"])
}

// Each window: where a message was written, where the game is now, and whether
// an older message of its author's may still be changed.
func TestChatRevision_Windows(t *testing.T) {
	type at struct {
		phase model.GamePhase
		row   int16
	}
	lobby, prologue := at{model.PhaseLobby, 0}, at{model.PhasePrologue, 0}
	row := func(n int16) at { return at{model.PhaseMainEvent, n} }
	shakeUp, ended := at{model.PhaseShakeUp, 14}, at{model.PhaseEnded, 14}
	cases := []struct {
		name         string
		written, now at
		open         bool
	}{
		{"the lobby into the Prologue", lobby, prologue, true},
		{"the Prologue into Row 1", prologue, row(1), true},
		{"Row 1 into Row 2", row(1), row(2), false},
		{"Row 13 into the Shake-Up", row(13), shakeUp, false},
		{"the Shake-Up is one window", shakeUp, shakeUp, true},
		{"the Shake-Up into the end", shakeUp, ended, false},
		{"mid-game into the end", row(5), ended, false},
		{"after the end", ended, ended, true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			h := newPostsHarness(t, 2)
			h.setGame(tc.written.phase, tc.written.row)
			older, latest := h.note(0, "older"), h.note(0, "latest")
			h.setGame(tc.now.phase, tc.now.row)
			h.assertChange(0, older, tc.open)
			code, out := h.edit(0, latest, map[string]any{"body": "latest, reworded"})
			assert.Equal(t, http.StatusOK, code, "the latest stays editable: %v", out)
		})
	}
}

// A message with no window (written before this, or by the old server mid-deploy)
// can't be deleted, and is editable only as the latest.
func TestChatRevision_NoWindow(t *testing.T) {
	h := newPostsHarness(t, 2)
	older, latest := h.note(0, "older"), h.note(0, "latest")
	_, err := h.pool.Exec(context.Background(), `UPDATE scene_posts SET chat_window = NULL`)
	require.NoError(t, err)
	// No row need have started for these, so the refusals don't say one has.
	code, out := h.edit(0, older, map[string]any{"body": "new"})
	assert.Equal(t, http.StatusConflict, code)
	assert.Equal(t, "This message is from before older messages could be changed or deleted.", out["error"])
	code, out = h.del(0, older)
	assert.Equal(t, http.StatusConflict, code)
	assert.Equal(t, "This message is from before messages could be deleted.", out["error"])
	code, _ = h.edit(0, latest, map[string]any{"body": "still"})
	assert.Equal(t, http.StatusOK, code)
	code, out = h.del(0, latest)
	assert.Equal(t, http.StatusConflict, code)
	assert.Equal(t, "This message is from before messages could be deleted.", out["error"])
}

func TestChatDelete_OnlyYourOwnChatLines(t *testing.T) {
	h := newPostsHarness(t, 2)
	ctx := context.Background()
	theirs := h.note(1, "theirs")
	plan, err := h.q.CreatePlan(ctx, dbgen.CreatePlanParams{
		GameID: h.tg.Game.ID, PlanType: model.PlanSeekAnswers, Category: model.CategoryKnowledge,
		PreparerID: h.tg.Players[0].ID, RowNumber: new(int16(1)), PreparedAtRow: 1,
	})
	require.NoError(t, err)
	me := h.tg.Players[0].ID
	narration, err := h.q.CreatePlayerMessage(ctx, dbgen.CreatePlayerMessageParams{
		GameID: h.tg.Game.ID, AuthorID: &me, Body: "what I learned", PlanID: &plan.ID,
	})
	require.NoError(t, err)
	system := h.createSystemPosts(1)[0]

	for name, id := range map[string]int64{
		"another player's": theirs, "a plan's narration": narration.ID,
		"a system line": system.ID, "no such post": 987654321,
	} {
		code, _ := h.del(0, id)
		assert.Equal(t, http.StatusNotFound, code, name)
	}
}

func TestChatDelete_LeavesALineWithNoWords(t *testing.T) {
	ps := newPingScene(t, 3)
	ctx := context.Background()
	code, out := ps.say(1, map[string]any{
		"body":                 "you, " + tokP(ps.pid(0)) + " and " + tokP(ps.pid(2)),
		"speaking_as_asset_id": ps.claimed.ID, "voice": "says",
	})
	require.Equal(t, http.StatusCreated, code, "%v", out)
	id := idOf(out)
	// One ping has been sent already: it stays, and leads to the line that is left.
	_, err := ps.pool.Exec(ctx,
		`UPDATE post_mentions SET announced_at = now() WHERE post_id = $1 AND player_id = $2`, id, ps.pid(2))
	require.NoError(t, err)

	code, out = ps.del(1, id)
	require.Equal(t, http.StatusOK, code, "%v", out)
	post := out["post"].(map[string]any)
	assert.Equal(t, float64(id), post["id"])
	assert.Equal(t, float64(ps.pid(1)), post["author_id"])
	assert.Empty(t, post["body"])
	assert.Nil(t, post["voice"])
	assert.Nil(t, post["speaking_as_asset_id"])
	assert.Equal(t, []any{}, post["mentioned_player_ids"])
	assert.NotNil(t, post["deleted_at"])
	assert.NotNil(t, post["edited_at"], "catch-up finds it by this")
	assert.NotNil(t, post["scene_id"])

	rows := ps.mentionRows(id)
	require.Len(t, rows, 1, "the unsent ping is withdrawn")
	assert.Equal(t, ps.pid(2), rows[0].PlayerID)
}

// The database itself refuses words on a deleted row: the server from before
// this rule, still up during a deploy, edits without looking at deleted_at.
func TestChatDelete_TheWordsCannotBeWrittenBack(t *testing.T) {
	h := newPostsHarness(t, 2)
	id := h.note(0, "oops")
	code, out := h.del(0, id)
	require.Equal(t, http.StatusOK, code, "%v", out)
	_, err := h.pool.Exec(context.Background(), `UPDATE scene_posts SET body = 'back' WHERE id = $1`, id)
	require.ErrorContains(t, err, "scene_posts_deleted_blank_chk")
}

// A repeat changes nothing, says it worked and tells the table nothing.
func TestChatDelete_ARepeat(t *testing.T) {
	h := newPostsHarness(t, 2)
	id := h.note(0, "oops")
	watcher := connectGameWS(t, h.router, h.tg.Game.ID, h.tokens[1])
	edits := func() (n int) {
		h.manager.GetOrCreate(h.tg.Game.ID).SendChat(context.Background(), markerEvent, nil)
		for _, m := range watcher.framesUntilMarker(t) {
			if m.Type == model.EventScenePostEdited {
				n++
			}
		}
		return n
	}
	code, first := h.del(0, id)
	require.Equal(t, http.StatusOK, code, "%v", first)
	assert.Equal(t, 1, edits())

	h.setGame(model.PhaseMainEvent, 9)
	code, again := h.del(0, id)
	require.Equal(t, http.StatusOK, code, "a repeat succeeds even once the row has moved: %v", again)
	assert.Equal(t, first["post"], again["post"])
	assert.Equal(t, 0, edits())
}

// The delete blanks the persona, so the check comes before voice is read against it.
func TestChatEdit_OfADeletedPeerPostSaysSo(t *testing.T) {
	ps := newPingScene(t, 2)
	code, out := ps.say(1, map[string]any{"body": "Aye.", "speaking_as_asset_id": ps.claimed.ID, "voice": "says"})
	require.Equal(t, http.StatusCreated, code, "%v", out)
	id := idOf(out)
	code, out = ps.del(1, id)
	require.Equal(t, http.StatusOK, code, "%v", out)
	code, out = ps.edit(1, id, map[string]any{"body": "Nay.", "voice": "does"})
	assert.Equal(t, http.StatusConflict, code, "%v", out)
	assert.Equal(t, editDeleted, out["error"])
}

// A Send whose answer was lost is retried with its key: the words don't come back.
func TestChatDelete_ARepeatedSendAnswersWithTheDeletedPost(t *testing.T) {
	h := newPostsHarness(t, 2)
	send := func() (int, map[string]any) {
		buf, err := json.Marshal(map[string]any{"body": "the words"})
		require.NoError(t, err)
		req := httptest.NewRequest(http.MethodPost, h.tablePath("/posts"), bytes.NewReader(buf))
		req.AddCookie(&http.Cookie{Name: "player_token", Value: h.tokens[0]})
		req.Header.Set("Idempotency-Key", repeatKey)
		rec := httptest.NewRecorder()
		h.router.ServeHTTP(rec, req)
		out := map[string]any{}
		require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &out))
		return rec.Code, out
	}
	code, first := send()
	require.Equal(t, http.StatusCreated, code, "%v", first)
	code, _ = h.del(0, idOf(first))
	require.Equal(t, http.StatusOK, code)

	code, again := send()
	require.Equal(t, http.StatusOK, code, "%v", again)
	post := again["post"].(map[string]any)
	assert.Equal(t, float64(idOf(first)), post["id"])
	assert.Empty(t, post["body"])
	assert.NotNil(t, post["deleted_at"])
	posts, err := h.q.ListGamePosts(context.Background(), h.tg.Game.ID)
	require.NoError(t, err)
	assert.Len(t, posts, 1)
}

// deleteHeld deletes postID in a transaction left open, so that a request made
// now reads the message as live and then waits on its row.
func (h *postsHarness) deleteHeld(idx int, postID int64) pgx.Tx {
	h.t.Helper()
	ctx := context.Background()
	tx, err := h.pool.Begin(ctx)
	require.NoError(h.t, err)
	h.t.Cleanup(func() { _ = tx.Rollback(ctx) })
	_, err = h.q.WithTx(tx).DeletePlayerMessage(ctx, dbgen.DeletePlayerMessageParams{
		PostID: postID, GameID: h.tg.Game.ID, AuthorID: h.tg.Players[idx].ID,
	})
	require.NoError(h.t, err)
	return tx
}

// blockedThen runs send, checks it waits on tx, commits and returns its answer.
func blockedThen(t *testing.T, tx pgx.Tx, send func() (int, map[string]any)) (int, map[string]any) {
	t.Helper()
	type answer struct {
		code int
		out  map[string]any
	}
	done := make(chan answer, 1)
	go func() {
		code, out := send()
		done <- answer{code, out}
	}()
	select {
	case a := <-done:
		t.Fatalf("the request did not wait for the delete: %d %v", a.code, a.out)
	case <-time.After(500 * time.Millisecond):
	}
	require.NoError(t, tx.Commit(context.Background()))
	a := <-done
	return a.code, a.out
}

// A second delete, and an edit, that both read the message before a delete landed.
func TestChatDelete_RacingADelete(t *testing.T) {
	h := newPostsHarness(t, 2)
	id := h.note(0, "one")
	code, out := blockedThen(t, h.deleteHeld(0, id), func() (int, map[string]any) { return h.del(0, id) })
	require.Equal(t, http.StatusOK, code, "already deleted is success, not a closed window: %v", out)
	assert.NotNil(t, out["post"].(map[string]any)["deleted_at"])

	id = h.note(0, "two")
	code, out = blockedThen(t, h.deleteHeld(0, id), func() (int, map[string]any) {
		return h.edit(0, id, map[string]any{"body": "two, reworded"})
	})
	require.Equal(t, http.StatusConflict, code, "%v", out)
	assert.Equal(t, editDeleted, out["error"])
	post, err := h.q.GetScenePostByID(context.Background(), id)
	require.NoError(t, err)
	assert.Empty(t, post.Body)
}

// A delete whose transaction began before an edit, but committed after it, is
// still the newer copy: a client keeps whichever edited_at is later.
func TestChatDelete_IsNewerThanTheEditItOverwrites(t *testing.T) {
	h := newPostsHarness(t, 2)
	ctx := context.Background()
	id := h.note(0, "first")
	tx, err := h.pool.Begin(ctx)
	require.NoError(t, err)
	defer func() { _ = tx.Rollback(ctx) }()
	time.Sleep(20 * time.Millisecond)

	code, out := h.edit(0, id, map[string]any{"body": "second"})
	require.Equal(t, http.StatusOK, code, "%v", out)
	edited, err := h.q.GetScenePostByID(ctx, id)
	require.NoError(t, err)

	deleted, err := h.q.WithTx(tx).DeletePlayerMessage(ctx, dbgen.DeletePlayerMessageParams{
		PostID: id, GameID: h.tg.Game.ID, AuthorID: h.tg.Players[0].ID,
	})
	require.NoError(t, err)
	require.NoError(t, tx.Commit(ctx))
	assert.GreaterOrEqual(t, deleted.EditedAt.Time.Sub(edited.EditedAt.Time), time.Millisecond,
		"later by a whole millisecond, the finest a browser compares")
}

// A deleted message isn't news, and a client that was away is told it went.
func TestChatDelete_UnreadAndCatchUp(t *testing.T) {
	h := newPostsHarness(t, 2)
	ctx := context.Background()
	unread := func() int64 {
		rows, err := h.q.CountUnreadPostsByAccount(ctx, dbgen.CountUnreadPostsByAccountParams{
			AccountID: h.tg.Players[0].AccountID, MinSeverity: model.SeverityDefault,
		})
		require.NoError(t, err)
		require.Len(t, rows, 1)
		return rows[0].UnreadCount
	}
	before := unread()
	id := h.note(1, "news")
	newest := h.note(1, "more news")
	assert.Equal(t, before+2, unread())
	code, first := h.catchUp(0, newest, 0, "1970-01-01T00:00:00Z")
	require.Equal(t, http.StatusOK, code, "%v", first)
	since := first["server_time"].(string)

	code, _ = h.del(1, id)
	require.Equal(t, http.StatusOK, code)
	assert.Equal(t, before+1, unread())

	code, second := h.catchUp(0, newest, 0, since)
	require.Equal(t, http.StatusOK, code, "%v", second)
	require.Contains(t, editedIDs(t, second), id)
	for _, p := range second["edited_posts"].([]any) {
		if post := p.(map[string]any); post["id"] == float64(id) {
			assert.NotNil(t, post["deleted_at"])
			assert.Empty(t, post["body"])
		}
	}
}
