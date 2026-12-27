//go:build integration

package handler

// A player whose answer was lost taps again. A move runs to its end when the connection
// drops (moves_outlive_connection_integration_test.go), so the first copy has landed, and the
// second must land nowhere: the same Idempotency-Key answers with the row the first made.
// These tests drive the three moves that had no other guard (add a marginalia, write a
// secret, post in chat) through every point a phone can drop, two copies at once, and the
// cases where the row changed between the two taps.

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"regexp"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"uneasy/db"
	dbgen "uneasy/db/gen"
	"uneasy/hub"
	"uneasy/model"
)

const (
	repeatKey      = "7b1f6c52-3f1a-4a54-9e0c-2f6d1a0b9c11"
	repeatKeyOther = "0d5e1f3a-9a40-4c33-8d57-6a1c0b2e4f77"
)

// repeatTarget is one move as a test sends it: where, with what, as whom, and how many
// rows it has made.
type repeatTarget struct {
	name   string
	path   string
	body   string
	owner  int    // the seat that sends it
	rowKey string // the response's key for the row
	event  string // the broadcast the move makes once
	rows   func() int
	// lock takes a row lock the move's insert waits for, from outside: the way a test holds
	// the first copy inside its transaction.
	lock string
}

func (h *planLifecycle) countWhere(query string, args ...any) int {
	h.t.Helper()
	var n int
	require.NoError(h.t, h.pool.QueryRow(context.Background(), query, args...).Scan(&n))
	return n
}

// repeatTargets sets up the three moves on a fresh game: seat 0's asset, and seat 0 at the table.
func repeatTargets(h *planLifecycle) []repeatTarget {
	asset := h.seedPeer(0, "The Mirror")
	game := h.tg.Game.ID
	me := h.tg.Players[0].ID
	return []repeatTarget{
		{
			name: "marginalia", path: fmt.Sprintf("/api/assets/%d/marginalia", asset), body: `{"text":"A scar"}`,
			rowKey: "marginalia", event: "marginalia.added",
			rows: func() int { return h.countWhere(`SELECT count(*) FROM marginalia WHERE asset_id=$1`, asset) },
			lock: fmt.Sprintf(`SELECT 1 FROM assets WHERE id=%d FOR UPDATE`, asset),
		},
		{
			name: "secret", path: fmt.Sprintf("/api/assets/%d/secrets", asset), body: `{"text":"The king is dead"}`,
			rowKey: "secret", event: "secret.created",
			rows: func() int { return h.countWhere(`SELECT count(*) FROM secrets WHERE asset_id=$1`, asset) },
			lock: fmt.Sprintf(`SELECT 1 FROM assets WHERE id=%d FOR UPDATE`, asset),
		},
		{
			name: "post", path: fmt.Sprintf("/api/tables/%d/posts", game), body: `{"body":"ha"}`,
			rowKey: "post", event: "scene_post.created",
			rows: func() int {
				return h.countWhere(`SELECT count(*) FROM scene_posts WHERE author_id=$1 AND body='ha'`, me)
			},
			lock: fmt.Sprintf(`SELECT 1 FROM games WHERE id=%d FOR UPDATE`, game),
		},
	}
}

// send is one request with an optional key, as seat idx, through the same router the
// server serves.
func (h *planLifecycle) send(idx int, method, path, key, body string) (int, map[string]any) {
	h.t.Helper()
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	req.AddCookie(&http.Cookie{Name: "player_token", Value: h.tokens[idx]})
	req.Header.Set("Content-Type", "application/json")
	if key != "" {
		req.Header.Set("Idempotency-Key", key)
	}
	rec := httptest.NewRecorder()
	h.router.ServeHTTP(rec, req)
	out := map[string]any{}
	if rec.Body.Len() > 0 {
		_ = json.Unmarshal(rec.Body.Bytes(), &out)
	}
	return rec.Code, out
}

func (h *planLifecycle) rowID(t repeatTarget, body map[string]any) float64 {
	h.t.Helper()
	row, ok := body[t.rowKey].(map[string]any)
	require.Truef(h.t, ok, "no %s in %v", t.rowKey, body)
	return row["id"].(float64)
}

// recordingDB is the pool, noting the name of every query the handler runs: the points a
// connection can drop between.
type recordingDB struct {
	pool *pgxpool.Pool
	mu   sync.Mutex
	seen []string
}

var queryName = regexp.MustCompile(`-- name: (\w+) `)

func (r *recordingDB) note(sql string) {
	if m := queryName.FindStringSubmatch(sql); m != nil {
		r.mu.Lock()
		defer r.mu.Unlock()
		if slices.Contains(r.seen, m[1]) {
			return
		}
		r.seen = append(r.seen, m[1])
	}
}

func (r *recordingDB) Begin(ctx context.Context) (pgx.Tx, error) {
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	return &noteTx{Tx: tx, r: r}, nil
}

// noteTx notes the queries of a transaction as the pool's are.
type noteTx struct {
	pgx.Tx

	r *recordingDB
}

func (t *noteTx) Exec(ctx context.Context, sql string, a ...any) (pgconn.CommandTag, error) {
	t.r.note(sql)
	return t.Tx.Exec(ctx, sql, a...)
}
func (t *noteTx) Query(ctx context.Context, sql string, a ...any) (pgx.Rows, error) {
	t.r.note(sql)
	return t.Tx.Query(ctx, sql, a...)
}
func (t *noteTx) QueryRow(ctx context.Context, sql string, a ...any) pgx.Row {
	t.r.note(sql)
	return t.Tx.QueryRow(ctx, sql, a...)
}
func (t *noteTx) SendBatch(ctx context.Context, b *pgx.Batch) pgx.BatchResults {
	t.r.noteBatch(b)
	return t.Tx.SendBatch(ctx, b)
}
func (r *recordingDB) noteBatch(b *pgx.Batch) {
	for _, q := range b.QueuedQueries {
		r.note(q.SQL)
	}
}
func (r *recordingDB) SendBatch(ctx context.Context, b *pgx.Batch) pgx.BatchResults {
	r.noteBatch(b)
	return r.pool.SendBatch(ctx, b)
}
func (r *recordingDB) Exec(ctx context.Context, sql string, a ...any) (pgconn.CommandTag, error) {
	r.note(sql)
	return r.pool.Exec(ctx, sql, a...)
}
func (r *recordingDB) Query(ctx context.Context, sql string, a ...any) (pgx.Rows, error) {
	r.note(sql)
	return r.pool.Query(ctx, sql, a...)
}
func (r *recordingDB) QueryRow(ctx context.Context, sql string, a ...any) pgx.Row {
	r.note(sql)
	return r.pool.QueryRow(ctx, sql, a...)
}

// queriesOf is the distinct queries a move runs, in or out of its transaction, in order.
func queriesOf(t *testing.T, h *planLifecycle, tg repeatTarget, key string) []string {
	t.Helper()
	rec := &recordingDB{pool: h.pool}
	router := chi.NewRouter()
	Mount(router, RouteConfig{Store: &db.Store{Pool: h.pool, Q: dbgen.New(rec)}, Manager: h.manager})
	req := httptest.NewRequest(http.MethodPost, tg.path, strings.NewReader(tg.body))
	req.AddCookie(&http.Cookie{Name: "player_token", Value: h.tokens[tg.owner]})
	req.Header.Set("Idempotency-Key", key)
	w := httptest.NewRecorder()
	router.ServeHTTP(w, req)
	require.Equal(t, http.StatusCreated, w.Code, w.Body.String())
	require.NotEmpty(t, rec.seen)
	return rec.seen
}

// The connection drops at each query the move runs, the move finishes anyway, and the same
// request goes again: one row at the end, whichever point it was.
func TestRepeatTap_EveryDropPointLandsOnce(t *testing.T) {
	probe := newPlanLifecycle(t, 3)
	var names = map[string][]string{}
	for i, tg := range repeatTargets(probe) {
		// A key serves one move, so each is probed with its own.
		names[tg.name] = queriesOf(t, probe, tg, fmt.Sprintf("0d5e1f3a-9a40-4c33-8d57-6a1c0b2e4f7%d", i))
	}
	for _, move := range []string{"marginalia", "secret", "post"} {
		for _, query := range names[move] {
			t.Run(move+"/"+query, func(t *testing.T) {
				h := newPlanLifecycle(t, 3)
				var tg repeatTarget
				for _, c := range repeatTargets(h) {
					if c.name == move {
						tg = c
					}
				}
				dropRequest(t, h, query, nil, tg.owner, dropOptions{
					wait: 20 * time.Millisecond, inTx: true, method: http.MethodPost, path: tg.path, body: tg.body,
					header: "Idempotency-Key: " + repeatKey + "\r\n",
				})
				require.Equal(t, 1, tg.rows(), "the first copy ran to its end")

				code, body := h.send(tg.owner, http.MethodPost, tg.path, repeatKey, tg.body)

				assert.Equalf(t, http.StatusOK, code, "the second tap is answered with the saved row: %v", body)
				assert.Equal(t, 1, tg.rows(), "and makes no second one")
				assert.NotZero(t, h.rowID(tg, body))
			})
		}
	}
}

// Two copies at once, the first held inside its transaction: the second waits for it and is
// answered with its row, and the table hears of it once.
func TestRepeatTap_TwoCopiesAtOnceLandOnce(t *testing.T) {
	for _, move := range []string{"marginalia", "secret", "post"} {
		t.Run(move, func(t *testing.T) {
			h := newPlanLifecycle(t, 3)
			var tg repeatTarget
			for _, c := range repeatTargets(h) {
				if c.name == move {
					tg = c
				}
			}
			twoCopiesAtOnce(t, h, tg)
		})
	}
}

// The same on a card asset while the Prologue's claims are open, where the add runs under the
// game lock.
func TestRepeatTap_ACardAssetInThePrologueLandsOnce(t *testing.T) {
	ctx := context.Background()
	h := newPlanLifecycle(t, 2)
	require.NoError(t, h.q.SetGamePhase(ctx, dbgen.SetGamePhaseParams{
		ID: h.tg.Game.ID, Phase: model.PhasePrologue,
	}))
	a, _, _ := sharedCard(t)
	code, body := h.post(
		0,
		fmt.Sprintf("/api/tables/%d/prologue/choose", h.tg.Game.ID),
		hailingClaimBody(a, makes()...),
	)
	require.Equalf(t, http.StatusOK, code, "the claim: %v", body)
	assets, err := h.q.ListAssetsByGame(ctx, h.tg.Game.ID)
	require.NoError(t, err)
	var card dbgen.Asset
	for _, as := range assets {
		if as.LinkedCardSuit != nil {
			card = as
			break
		}
	}
	require.NotZero(t, card.ID, "the claim made a card asset")
	tg := repeatTarget{
		name:   "marginalia",
		path:   fmt.Sprintf("/api/assets/%d/marginalia", card.ID),
		body:   `{"text":"A note of my own"}`,
		rowKey: "marginalia",
		event:  "marginalia.added",
		rows: func() int {
			return h.countWhere(
				`SELECT count(*) FROM marginalia WHERE asset_id=$1 AND text='A note of my own'`,
				card.ID,
			)
		},
		lock: fmt.Sprintf(`SELECT 1 FROM games WHERE id=%d FOR UPDATE`, h.tg.Game.ID),
	}

	t.Run("a repeat after the first has landed", func(t *testing.T) {
		code, first := h.send(0, http.MethodPost, tg.path, repeatKeyOther, tg.body)
		require.Equalf(t, http.StatusCreated, code, "%v", first)
		quiet := h.quiet(t)

		code, again := h.send(0, http.MethodPost, tg.path, repeatKeyOther, tg.body)

		assert.Equalf(t, http.StatusOK, code, "%v", again)
		assert.Equal(t, h.rowID(tg, first), h.rowID(tg, again))
		assert.Equal(t, 1, tg.rows())
		quiet()
	})
	t.Run("two copies at once", func(t *testing.T) {
		_, err := h.pool.Exec(ctx, `DELETE FROM marginalia WHERE text = 'A note of my own'`)
		require.NoError(t, err)
		twoCopiesAtOnce(t, h, tg)
	})
}

// twoCopiesAtOnce sends two copies of tg's move while another transaction holds the row its insert
// needs, so the first is stopped inside its transaction. It checks the second is not answered
// until the first lets go, and then that one row was made, both copies name it, and the table
// heard of it once.
func twoCopiesAtOnce(t *testing.T, h *planLifecycle, tg repeatTarget) {
	t.Helper()
	hb := h.manager.GetOrCreate(h.tg.Game.ID)
	client := hub.NewClient(hb, nil, h.tg.Players[1], slog.Default())
	require.True(t, hb.Register(client))
	drainFrames(client) // the presence frame a connecting socket is sent

	raceTwoCopies(t, h, tg)
	assert.Equal(t, 1, strings.Count(strings.Join(drainFrames(client), "\n"), `"type":"`+tg.event+`"`),
		"and the table is told once")
}

// raceTwoCopies is twoCopiesAtOnce without the broadcast, for a move that makes none.
func raceTwoCopies(t *testing.T, h *planLifecycle, tg repeatTarget) {
	t.Helper()
	ctx := context.Background()
	holder, err := h.pool.Begin(ctx)
	require.NoError(t, err)
	defer func() { _ = holder.Rollback(ctx) }()
	_, err = holder.Exec(ctx, tg.lock)
	require.NoError(t, err)

	type answer struct {
		code int
		body map[string]any
	}
	answers := make(chan answer, 2)
	send := func() {
		code, body := h.send(tg.owner, http.MethodPost, tg.path, repeatKey, tg.body)
		answers <- answer{code, body}
	}
	waiting := func(n int) {
		require.Eventually(t, func() bool {
			return h.countWhere(`SELECT count(*) FROM pg_stat_activity
				WHERE datname = current_database() AND wait_event_type = 'Lock'`) >= n
		}, 10*time.Second, 10*time.Millisecond, "%d copies should be waiting on a lock", n)
	}
	go send()
	waiting(1)
	go send()
	waiting(2) // the second is waiting too, not running past the first
	select {
	case a := <-answers:
		t.Fatalf("a copy was answered while the first was still in its transaction: %d %v", a.code, a.body)
	default:
	}
	require.NoError(t, holder.Rollback(ctx))

	var got []answer
	for range 2 {
		select {
		case a := <-answers:
			got = append(got, a)
		case <-time.After(15 * time.Second):
			t.Fatal("a copy was never answered")
		}
	}
	assert.ElementsMatch(t, []int{http.StatusCreated, http.StatusOK}, []int{got[0].code, got[1].code})
	assert.Equal(t, 1, tg.rows(), "one row")
	assert.Equal(t, h.rowID(tg, got[0].body), h.rowID(tg, got[1].body), "both copies name it")
}

func drainFrames(c *hub.Client) []string {
	var out []string
	for {
		select {
		case msg := <-c.Outbox():
			out = append(out, string(msg))
		default:
			return out
		}
	}
}

// A player who means to send the same words again (a new tap after the first succeeded, so a new
// key; or a tab that sends no key at all) lands a second one.
func TestRepeatTap_ADeliberateRepeatLandsTwice(t *testing.T) {
	for _, move := range []string{"marginalia", "secret", "post"} {
		t.Run(move, func(t *testing.T) {
			h := newPlanLifecycle(t, 3)
			var tg repeatTarget
			for _, c := range repeatTargets(h) {
				if c.name == move {
					tg = c
				}
			}
			for _, key := range []string{repeatKey, repeatKeyOther, "", ""} {
				code, body := h.send(tg.owner, http.MethodPost, tg.path, key, tg.body)
				require.Equalf(t, http.StatusCreated, code, "%v", body)
			}
			assert.Equal(t, 4, tg.rows(), "each of four sends with its own key, or none, landed")
		})
	}
}

// The add that filled the asset's last slot is answered when it comes again, not refused for a
// full asset; a new key is refused as it always was.
func TestRepeatTap_TheAddThatFilledTheAssetIsAnsweredAgain(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	tg := repeatTargets(h)[0]
	for i := range 3 {
		code, body := h.send(0, http.MethodPost, tg.path, "", fmt.Sprintf(`{"text":"note %d"}`, i))
		require.Equalf(t, http.StatusCreated, code, "%v", body)
	}
	code, first := h.send(0, http.MethodPost, tg.path, repeatKey, tg.body)
	require.Equalf(t, http.StatusCreated, code, "%v", first)

	code, again := h.send(0, http.MethodPost, tg.path, repeatKey, tg.body)

	assert.Equalf(t, http.StatusOK, code, "%v", again)
	assert.Equal(t, h.rowID(tg, first), h.rowID(tg, again))
	assert.Equal(t, 4, tg.rows())
	code, other := h.send(0, http.MethodPost, tg.path, repeatKeyOther, `{"text":"a fifth"}`)
	assert.Equalf(t, http.StatusBadRequest, code, "a new add to a full asset is still refused: %v", other)
}

// What a repeat does and does not do: it announces nothing and changes nothing, and it answers
// with the row as it stands after what happened to it between the taps.
func TestRepeatTap_AnswersTheRowAsItStandsAndAnnouncesNothing(t *testing.T) {
	ctx := context.Background()
	t.Run("a torn marginalia comes back torn", func(t *testing.T) {
		h := newPlanLifecycle(t, 3)
		tg := repeatTargets(h)[0]
		code, first := h.send(0, http.MethodPost, tg.path, repeatKey, tg.body)
		require.Equal(t, http.StatusCreated, code)
		_, err := h.pool.Exec(ctx, `UPDATE marginalia SET is_torn = TRUE WHERE id = $1`, int64(h.rowID(tg, first)))
		require.NoError(t, err)
		quiet := h.quiet(t)

		code, again := h.send(0, http.MethodPost, tg.path, repeatKey, tg.body)

		assert.Equal(t, http.StatusOK, code)
		assert.Equal(t, true, again["marginalia"].(map[string]any)["is_torn"], "the slot stays spent")
		assert.Equal(t, 1, tg.rows(), "no second marginalia took another slot")
		quiet()
	})
	t.Run("an edited marginalia comes back as edited", func(t *testing.T) {
		h := newPlanLifecycle(t, 3)
		tg := repeatTargets(h)[0]
		code, _ := h.send(0, http.MethodPost, tg.path, repeatKey, tg.body)
		require.Equal(t, http.StatusCreated, code)
		code, _ = h.send(0, http.MethodPut, tg.path+"/1", "", `{"text":"A fresh scar"}`)
		require.Equal(t, http.StatusOK, code)
		quiet := h.quiet(t)

		code, again := h.send(0, http.MethodPost, tg.path, repeatKey, tg.body)

		assert.Equal(t, http.StatusOK, code)
		assert.Equal(t, "A fresh scar", again["marginalia"].(map[string]any)["text"])
		assert.Equal(t, 1, tg.rows())
		quiet()
	})
	t.Run("a marginalia on an asset that changed hands: the old owner is refused", func(t *testing.T) {
		h := newPlanLifecycle(t, 3)
		tg := repeatTargets(h)[0]
		code, _ := h.send(0, http.MethodPost, tg.path, repeatKey, tg.body)
		require.Equal(t, http.StatusCreated, code)
		_, err := h.pool.Exec(
			ctx,
			`UPDATE assets SET owner_id = $1 WHERE id = (SELECT asset_id FROM marginalia LIMIT 1)`,
			h.tg.Players[1].ID,
		)
		require.NoError(t, err)

		code, again := h.send(0, http.MethodPost, tg.path, repeatKey, tg.body)

		assert.Equalf(t, http.StatusForbidden, code, "%v", again)
		assert.Nil(t, again["marginalia"], "and is told nothing of the row")
		assert.Equal(t, 1, tg.rows())
	})
	t.Run("a revised secret is not read out of its repeat", func(t *testing.T) {
		h := newPlanLifecycle(t, 3)
		tg := repeatTargets(h)[1]
		code, first := h.send(0, http.MethodPost, tg.path, repeatKey, tg.body)
		require.Equal(t, http.StatusCreated, code)
		id := int64(h.rowID(tg, first))
		code, body := h.send(0, http.MethodPut, fmt.Sprintf("%s/%d", tg.path, id), "", `{"text":"The queen is dead"}`)
		require.Equalf(t, http.StatusOK, code, "%v", body)
		quiet := h.quiet(t)

		code, again := h.send(0, http.MethodPost, tg.path, repeatKey, tg.body)

		assert.Equal(t, http.StatusOK, code)
		assert.Empty(t, again["secret"].(map[string]any)["text"], "the answer has no text")
		var stored string
		require.NoError(t, h.pool.QueryRow(ctx, `SELECT text FROM secrets WHERE id = $1`, id).Scan(&stored))
		assert.Equal(t, "The queen is dead", stored, "and the revision stands")
		assert.Equal(t, 1, tg.rows())
		quiet()
	})
	t.Run("an edited post comes back as edited", func(t *testing.T) {
		h := newPlanLifecycle(t, 3)
		tg := repeatTargets(h)[2]
		code, first := h.send(0, http.MethodPost, tg.path, repeatKey, tg.body)
		require.Equal(t, http.StatusCreated, code)
		code, body := h.send(
			0,
			http.MethodPatch,
			fmt.Sprintf("%s/%d", tg.path, int64(h.rowID(tg, first))),
			"",
			`{"body":"ha ha"}`,
		)
		require.Equalf(t, http.StatusOK, code, "%v", body)
		quiet := h.quiet(t)

		code, again := h.send(0, http.MethodPost, tg.path, repeatKey, tg.body)

		assert.Equal(t, http.StatusOK, code)
		assert.Equal(t, "ha ha", again["post"].(map[string]any)["body"])
		quiet()
	})
}

// quiet snapshots what a move announces (the log, the news, the broadcasts) and returns the
// check that a later request added none of it.
func (h *planLifecycle) quiet(t *testing.T) func() {
	t.Helper()
	hb := h.manager.GetOrCreate(h.tg.Game.ID)
	client := hub.NewClient(hb, nil, h.tg.Players[1], slog.Default())
	require.True(t, hb.Register(client))
	count := func() (int, int) {
		return h.countWhere(`SELECT count(*) FROM scene_posts WHERE game_id=$1`, h.tg.Game.ID),
			h.countWhere(`SELECT count(*) FROM asset_news`)
	}
	posts, news := count()
	return func() {
		t.Helper()
		p, n := count()
		assert.Equal(t, posts, p, "no log line or post was added")
		assert.Equal(t, news, n, "no news was recorded")
		var told []string
		for _, f := range drainFrames(client) {
			if !strings.Contains(f, `"type":"presence.`) { // who is online is not what a move announces
				told = append(told, f)
			}
		}
		assert.Empty(t, told, "nothing was broadcast")
	}
}

// A key is the player's own and belongs to one move.
func TestRepeatTap_AKeyIsOneMovesAndOnePlayers(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	tgs := repeatTargets(h)
	code, _ := h.send(0, http.MethodPost, tgs[2].path, repeatKey, tgs[2].body)
	require.Equal(t, http.StatusCreated, code)

	t.Run("the same key for another move is refused", func(t *testing.T) {
		code, body := h.send(0, http.MethodPost, tgs[0].path, repeatKey, tgs[0].body)
		assert.Equalf(t, http.StatusConflict, code, "%v", body)
		assert.Equal(t, 0, tgs[0].rows())
	})
	t.Run("another player sending it makes their own", func(t *testing.T) {
		bobsAsset := h.seedPeer(1, "Bob's Banner")
		path := fmt.Sprintf("/api/assets/%d/marginalia", bobsAsset)
		code, body := h.send(1, http.MethodPost, tgs[2].path, repeatKey, `{"body":"ha"}`)
		assert.Equalf(t, http.StatusCreated, code, "a post of their own, not the first player's: %v", body)
		code, body = h.send(1, http.MethodPost, path, repeatKeyOther, `{"text":"A banner"}`)
		assert.Equalf(t, http.StatusCreated, code, "%v", body)
	})
	t.Run("the same key on another asset is refused", func(t *testing.T) {
		second := h.seedPeer(0, "The Lantern")
		code, first := h.send(0, http.MethodPost, tgs[0].path, repeatKeyOther, tgs[0].body)
		require.Equalf(t, http.StatusCreated, code, "%v", first)
		code, body := h.send(
			0,
			http.MethodPost,
			fmt.Sprintf("/api/assets/%d/marginalia", second),
			repeatKeyOther,
			tgs[0].body,
		)
		assert.Equalf(t, http.StatusConflict, code, "%v", body)
	})
	t.Run("a key that is not a uuid is refused", func(t *testing.T) {
		code, body := h.send(0, http.MethodPost, tgs[2].path, "not-a-key", tgs[2].body)
		assert.Equalf(t, http.StatusBadRequest, code, "%v", body)
	})
}

// A first copy that is refused after it has claimed the key burns nothing: the key is free for
// the corrected try.
func TestRepeatTap_ARefusedFirstCopyLeavesTheKeyFree(t *testing.T) {
	t.Run("a post speaking as another player's peer", func(t *testing.T) {
		h := newPlanLifecycle(t, 3)
		tg := repeatTargets(h)[2]
		notMine := h.seedPeer(1, "Not Mine")
		code, body := h.send(0, http.MethodPost, tg.path, repeatKey,
			fmt.Sprintf(`{"body":"ha","speaking_as_asset_id":%d,"voice":"says"}`, notMine))
		require.GreaterOrEqualf(t, code, 400, "refused: %v", body)

		code, body = h.send(0, http.MethodPost, tg.path, repeatKey, tg.body)

		assert.Equalf(t, http.StatusCreated, code, "%v", body)
		assert.Equal(t, 1, tg.rows())
	})
	t.Run("a marginalia on a full asset", func(t *testing.T) {
		h := newPlanLifecycle(t, 3)
		tg := repeatTargets(h)[0]
		for i := range 4 {
			code, body := h.send(0, http.MethodPost, tg.path, "", fmt.Sprintf(`{"text":"note %d"}`, i))
			require.Equalf(t, http.StatusCreated, code, "%v", body)
		}
		code, body := h.send(0, http.MethodPost, tg.path, repeatKey, tg.body)
		require.Equalf(t, http.StatusBadRequest, code, "%v", body)
		claims := h.countWhere(`SELECT count(*) FROM move_requests`)

		assert.Equal(t, 0, claims, "the refused try left no claim behind")
	})
}
