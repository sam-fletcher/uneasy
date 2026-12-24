//go:build integration

package handler

// The two moves a player makes before they are a player, feedback and a new table, land once
// when sent twice (move_requests.go, claimAccountMove). The same points as
// repeat_tap_integration_test.go, plus what only these have: the Discord post and the rate
// limit on feedback, and a table deleted between the two taps.

import (
	"context"
	"fmt"
	"net/http"
	"sync/atomic"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	appMiddleware "uneasy/middleware"
	"uneasy/model"
)

// accountTargets are the two moves as seat 0 sends them. newPlanLifecycle's own game is one
// of the tables counted, so a table move's rows are the games past it.
func accountTargets(h *planLifecycle) []repeatTarget {
	account := h.tg.Players[0].AccountID
	return []repeatTarget{
		{
			name: "feedback", path: "/api/feedback", body: `{"body":"The dice are stuck"}`, rowKey: "submission",
			rows: func() int {
				return h.countWhere(`SELECT count(*) FROM feedback_submissions WHERE account_id=$1`, account)
			},
			// The submission's insert checks its game, after the claim.
			lock: fmt.Sprintf(`SELECT 1 FROM games WHERE id=%d FOR UPDATE`, h.tg.Game.ID),
		},
		{
			name: "table", path: "/api/tables", body: "", rowKey: "game",
			rows: func() int { return h.countWhere(`SELECT count(*) FROM games`) - 1 },
			// The seat's insert, after the claim; reads (the session's) still go through.
			lock: `LOCK TABLE players IN EXCLUSIVE MODE`,
		},
	}
}

func accountTarget(t *testing.T, h *planLifecycle, name string) repeatTarget {
	t.Helper()
	for _, c := range accountTargets(h) {
		if c.name == name {
			if name == "feedback" {
				c.body = fmt.Sprintf(`{"body":"The dice are stuck","game_id":%d}`, h.tg.Game.ID)
			}
			return c
		}
	}
	t.Fatalf("no account move %q", name)
	return repeatTarget{}
}

// countFeedbackPosts serves the two routes with a feedback notifier that counts, where Mount
// gives the Discord post.
func countFeedbackPosts(h *planLifecycle) *atomic.Int32 {
	var posts atomic.Int32
	r := chi.NewRouter()
	r.Use(appMiddleware.EnsureSession(h.q))
	r.Post("/api/feedback", CreateFeedback(h.store,
		func(model.FeedbackKind, string, string, string, string, string) { posts.Add(1) }))
	r.Post("/api/tables", CreateTable(h.store, h.manager))
	h.router = r
	return &posts
}

func TestRepeatTap_AccountMovesEveryDropPointLandsOnce(t *testing.T) {
	probe := newPlanLifecycle(t, 2)
	names := map[string][]string{}
	for i, name := range []string{"feedback", "table"} {
		names[name] = queriesOf(t, probe, accountTarget(t, probe, name),
			fmt.Sprintf("0d5e1f3a-9a40-4c33-8d57-6a1c0b2e4f7%d", i))
	}
	for move, queries := range names {
		require.Containsf(t, queries, "ClaimAccountMoveRequest", "%s claims its key", move)
		for _, query := range queries {
			t.Run(move+"/"+query, func(t *testing.T) {
				h := newPlanLifecycle(t, 2)
				tg := accountTarget(t, h, move)
				dropRequest(t, h, query, nil, tg.owner, dropOptions{
					wait: 20 * time.Millisecond, inTx: true, method: http.MethodPost, path: tg.path, body: tg.body,
					header: "Idempotency-Key: " + repeatKey + "\r\n",
				})
				landed, want := 1, http.StatusOK
				// The session is read before the move is cut loose from the client. With no body
				// left to read, the server sees the drop there and the request never starts, so
				// the second tap is the first to land.
				if move == "table" && query == "GetSessionWithAccount" {
					landed, want = 0, http.StatusCreated
				}
				require.Equal(t, landed, tg.rows(), "whether the first copy ran")

				code, body := h.send(tg.owner, http.MethodPost, tg.path, repeatKey, tg.body)

				assert.Equalf(t, want, code, "the second tap: %v", body)
				assert.Equal(t, 1, tg.rows(), "one at the end")
				assert.NotZero(t, h.rowID(tg, body))
			})
		}
	}
}

func TestRepeatTap_AccountMovesTwoCopiesAtOnceLandOnce(t *testing.T) {
	for _, move := range []string{"feedback", "table"} {
		t.Run(move, func(t *testing.T) {
			h := newPlanLifecycle(t, 2)
			posts := countFeedbackPosts(h)
			raceTwoCopies(t, h, accountTarget(t, h, move))
			if move == "feedback" {
				assert.Equal(t, int32(1), posts.Load(), "one Discord post")
			}
		})
	}
}

// A new key, or none (a tab on the old build), is a new move; and a key is the account's own.
func TestRepeatTap_ADeliberateAccountMoveLandsAgain(t *testing.T) {
	for _, move := range []string{"feedback", "table"} {
		t.Run(move, func(t *testing.T) {
			h := newPlanLifecycle(t, 2)
			posts := countFeedbackPosts(h)
			tg := accountTarget(t, h, move)
			for _, key := range []string{repeatKey, repeatKeyOther, "", ""} {
				code, body := h.send(0, http.MethodPost, tg.path, key, tg.body)
				require.Equalf(t, http.StatusCreated, code, "%v", body)
			}
			assert.Equal(t, 4, tg.rows(), "each of four sends landed")
			if move == "feedback" {
				assert.Equal(t, int32(4), posts.Load())
			}

			code, body := h.send(1, http.MethodPost, tg.path, repeatKey, tg.body)

			assert.Equalf(t, http.StatusCreated, code, "another account's same key is its own: %v", body)
		})
	}
}

// The send that used up the hour's allowance is answered when it comes again, without a second
// Discord post; a new message is refused as it always was, and leaves no claim.
func TestRepeatTap_TheLastAllowedFeedbackIsAnsweredAgain(t *testing.T) {
	h := newPlanLifecycle(t, 2)
	posts := countFeedbackPosts(h)
	tg := accountTarget(t, h, "feedback")
	for range feedbackRateLimit - 1 {
		code, body := h.send(0, http.MethodPost, tg.path, "", tg.body)
		require.Equalf(t, http.StatusCreated, code, "%v", body)
	}
	code, first := h.send(0, http.MethodPost, tg.path, repeatKey, tg.body)
	require.Equalf(t, http.StatusCreated, code, "%v", first)

	code, again := h.send(0, http.MethodPost, tg.path, repeatKey, tg.body)

	assert.Equalf(t, http.StatusOK, code, "%v", again)
	assert.Equal(t, h.rowID(tg, first), h.rowID(tg, again))
	assert.Equal(t, feedbackRateLimit, tg.rows())
	assert.Equal(t, int32(feedbackRateLimit), posts.Load(), "the repeat posted nothing")
	code, other := h.send(0, http.MethodPost, tg.path, repeatKeyOther, tg.body)
	assert.Equalf(t, http.StatusTooManyRequests, code, "%v", other)
	assert.Equal(t, 1, h.countWhere(`SELECT count(*) FROM account_move_requests`), "the refusal left no claim")
}

// The two refusals on which the page lets its key go (sendKeyIsSpent).
func TestRepeatTap_AKeyThatCanNeverWorkIsSaidSo(t *testing.T) {
	ctx := context.Background()
	t.Run("the table was deleted between the taps", func(t *testing.T) {
		h := newPlanLifecycle(t, 2)
		tg := accountTarget(t, h, "table")
		code, first := h.send(0, http.MethodPost, tg.path, repeatKey, tg.body)
		require.Equalf(t, http.StatusCreated, code, "%v", first)
		rows, err := h.q.DeleteGame(ctx, int64(h.rowID(tg, first)))
		require.NoError(t, err)
		require.EqualValues(t, 1, rows)

		code, again := h.send(0, http.MethodPost, tg.path, repeatKey, tg.body)

		assert.Equalf(t, http.StatusGone, code, "%v", again)
		assert.Equal(t, 0, tg.rows(), "and it made none")
	})
	t.Run("the key was used for something else", func(t *testing.T) {
		h := newPlanLifecycle(t, 2)
		posts := countFeedbackPosts(h)
		code, first := h.send(0, http.MethodPost, "/api/tables", repeatKey, "")
		require.Equalf(t, http.StatusCreated, code, "%v", first)

		code, body := h.send(0, http.MethodPost, "/api/feedback", repeatKey, `{"body":"ha"}`)

		assert.Equalf(t, http.StatusConflict, code, "%v", body)
		assert.Equal(t, int32(0), posts.Load())
	})
}
