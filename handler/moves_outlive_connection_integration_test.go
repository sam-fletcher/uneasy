//go:build integration

package handler

// A player's phone drops the connection while their move is running. Over a real socket
// (a client that writes its request and then closes), these tests stop the move at the
// moment just after the move has committed, wait for the server to notice the client has
// gone, and then let it carry on with what it owes the table (the festivity a duel was
// nested in, the row state). The two ends of a duel used to be left half done: a duel
// resolved nowhere (done, but still resolving), and a last bout whose roll was created and
// never resolved. Each is now one transaction (close_in_one_transaction_integration_test.go
// stops it between the steps that were); a dropped connection only meets what follows.

import (
	"context"
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"strconv"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"uneasy/db"
	dbgen "uneasy/db/gen"
	"uneasy/model"
)

// droppedMove is one request sent over a raw socket that its client closes while the
// server is stopped on a hooked query.
type droppedMove struct {
	reached  chan struct{} // the server is stopped on the hooked query
	dropped  chan struct{} // the client has closed its end
	finished chan struct{} // the handler has returned
	// sawCancel is whether the request's context was cancelled by the time the server
	// had had every chance to notice the client had gone.
	sawCancel atomic.Bool
	// ctxErr is why it was, once it was (nil if it never was within the wait).
	ctxErr atomic.Value
	// ended is how long after the client dropped the context ended.
	ended atomic.Int64
}

// dropOptions is how dropMove sets the scene: the timeout the routes run under (as in
// production, 0 for none), how long the stopped move waits to see its context end, and the
// request itself.
type dropOptions struct {
	timeout, wait time.Duration
	method, path  string
	body          string
	// inTx also stops at queries run inside the move's transactions.
	inTx bool
	// header is more header lines for the request, each ending in "\r\n" (an Idempotency-Key).
	header string
}

// dropMove serves the real route table over a socket, with the database wrapped so that the
// first run of query (when after is nil or true) stops until the test has closed the client's
// connection, and sends one POST.
func dropMove(
	t *testing.T, h *planLifecycle, query string, ready func() bool, playerIdx int, path, body string,
) *droppedMove {
	t.Helper()
	return dropRequest(t, h, query, ready, playerIdx, dropOptions{
		wait: 500 * time.Millisecond, method: http.MethodPost, path: path, body: body,
	})
}

// dropRequest is dropMove with the scene set by o.
func dropRequest(
	t *testing.T, h *planLifecycle, query string, ready func() bool, playerIdx int, o dropOptions,
) *droppedMove {
	t.Helper()
	m := &droppedMove{
		reached: make(chan struct{}), dropped: make(chan struct{}), finished: make(chan struct{}),
	}
	var once sync.Once
	hook := &queryHook{pool: h.pool, name: query, inTx: o.inTx, beforeCtx: func(ctx context.Context) {
		if ready != nil && !ready() {
			return
		}
		once.Do(func() {
			close(m.reached)
			<-m.dropped
			dropped := time.Now()
			// The server reads the closed socket in the background; give it its chance.
			for time.Since(dropped) < o.wait && ctx.Err() == nil {
				time.Sleep(5 * time.Millisecond)
			}
			m.sawCancel.Store(ctx.Err() != nil)
			if err := ctx.Err(); err != nil {
				m.ctxErr.Store(err)
				m.ended.Store(int64(time.Since(dropped)))
			}
		})
	}}
	router := chi.NewRouter()
	Mount(router, RouteConfig{
		Store: &db.Store{Pool: h.pool, Q: dbgen.New(hook)}, Manager: h.manager, RequestTimeout: o.timeout,
	})
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		defer close(m.finished)
		router.ServeHTTP(w, r)
	}))
	t.Cleanup(srv.Close)

	conn, err := net.Dial("tcp", srv.Listener.Addr().String())
	require.NoError(t, err)
	_, err = fmt.Fprintf(conn,
		"%s %s HTTP/1.1\r\nHost: uneasy\r\nCookie: player_token=%s\r\nContent-Type: application/json\r\n"+
			"%sContent-Length: %d\r\nConnection: close\r\n\r\n%s",
		o.method, o.path, h.tokens[playerIdx], o.header, len(o.body), o.body)
	require.NoError(t, err)

	select {
	case <-m.reached:
	case <-time.After(10 * time.Second):
		t.Fatal("the move never reached the hooked query, so this tests nothing")
	}
	require.NoError(t, conn.Close(), "the player's phone drops the connection")
	close(m.dropped)
	select {
	case <-m.finished:
	case <-time.After(15 * time.Second):
		t.Fatal("the move never finished")
	}
	return m
}

// The target takes the stake that ends a duel, and the connection drops just after the
// choice and the close have committed. The move runs to its end: the duel is resolved, and
// the row state that follows is read on a context that outlived the client.
func TestMovesOutliveTheConnection_MakeChoiceEndingADuelResolvesIt(t *testing.T) {
	h := newPlanLifecycle(t, 5)
	prepIdx0 := h.focusPlayerIdx()
	targIdx := (prepIdx0 + 1) % 5
	prepA := h.seedPeer(prepIdx0, "Preparer stake")
	targPeer := h.seedPeer(targIdx, "Target stake")
	planID, _ := seedDuelToRollPinned(t, h, targIdx,
		[]int64{prepA}, []int64{targPeer}, targetSweepsPrep, targetSweepsTarg)
	status, _ := planStatusOf(t, h, planID)
	require.Equal(t, model.PlanResolving, status, "the duel waits on the target's claim")

	body := `{"result":"mar","choices":["` + strconv.FormatInt(prepA, 10) + `"]}`
	closedNow := func() bool {
		status, _ := planStatusOf(t, h, planID)
		return status == model.PlanResolved
	}
	m := dropMove(t, h, "ListPlansByGame", closedNow, targIdx, duelRoute(planID, "make-choice"), body)

	assert.False(t, m.sawCancel.Load(), "the move's context outlived the client's connection")
	status, result := planStatusOf(t, h, planID)
	assert.Equal(t, model.PlanResolved, status, "the duel closed")
	assert.Equal(t, "mar", result)
	got, err := h.q.GetAssetByID(context.Background(), prepA)
	require.NoError(t, err)
	assert.Equal(t, h.tg.Players[targIdx].ID, got.OwnerID, "and the stake changed hands")
}

// The last bout's response commits with its final roll resolved, and the connection drops
// just after. The roll is resolved, as nobody is named to act on an open one.
func TestMovesOutliveTheConnection_TheLastBoutResolvesItsRoll(t *testing.T) {
	h := newPlanLifecycle(t, 5)
	prepIdx0 := h.focusPlayerIdx()
	targIdx := (prepIdx0 + 1) % 5
	prepPeer := h.seedPeer(prepIdx0, "Preparer stake")
	targPeer := h.seedPeer(targIdx, "Target stake")
	planID, prepIdx := seedDuelToBouts(t, h, targIdx, []int64{prepPeer}, []int64{targPeer})
	pinDuelDice(t, h, planID, prepIdx, targIdx, targetSweepsPrep, targetSweepsTarg)

	init := duelInitiative(t, h, planID)
	initIdx := idxOfPlayer(t, h, init)
	respIdx := prepIdx
	if initIdx == prepIdx {
		respIdx = targIdx
	}
	code, body := h.post(
		initIdx,
		duelRoute(planID, "bout-declare"),
		map[string]any{
			"stake_id":    firstUnresolvedStakeID(t, h, planID, h.tg.Players[initIdx].ID),
			"declaration": "high",
		},
	)
	require.Equalf(t, http.StatusOK, code, "bout-declare: %v", body)

	// Stop at the first read of the plans once the bout (and with it the roll) has committed.
	committed := func() bool {
		roll, err := h.q.GetDiceRollByPlanID(context.Background(), &planID)
		return err == nil && roll.Stage == "resolved"
	}
	respStake := firstUnresolvedStakeID(t, h, planID, h.tg.Players[respIdx].ID)
	m := dropMove(t, h, "ListPlansByGame", committed, respIdx, duelRoute(planID, "bout-respond"),
		`{"stake_id":`+strconv.FormatInt(respStake, 10)+`}`)

	assert.False(t, m.sawCancel.Load(), "the move's context outlived the client's connection")
	roll, err := h.q.GetDiceRollByPlanID(context.Background(), &planID)
	require.NoError(t, err)
	assert.Equal(t, "resolved", roll.Stage, "the final roll resolved")
	assert.NotNil(t, roll.Outcome, "with an outcome")
}

// A move still stops at the request timeout: the client going does not end it, the deadline
// does, and only then. The move is stopped on a query that waits for its context to end.
func TestMovesOutliveTheConnection_AMoveStillStopsAtTheDeadline(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	started := time.Now()
	m := dropRequest(t, h, "TouchPlayerActivity", nil, 0, dropOptions{
		timeout: 400 * time.Millisecond, wait: 5 * time.Second,
		method: http.MethodPost, path: fmt.Sprintf("/api/tables/%d/activity", h.tg.Game.ID), body: "{}",
	})

	ctxErr, _ := m.ctxErr.Load().(error)
	require.ErrorIs(t, ctxErr, context.DeadlineExceeded, "ended by the deadline, not the client")
	assert.GreaterOrEqual(t, time.Since(started), 400*time.Millisecond, "and not before it")
}

// A read still stops when the client goes: nobody is waiting for what it would have read.
func TestMovesOutliveTheConnection_AReadStillStopsWhenTheClientGoes(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	m := dropRequest(t, h, "GetGameByID", nil, 0, dropOptions{
		timeout: 20 * time.Second, wait: 5 * time.Second,
		method: http.MethodGet, path: fmt.Sprintf("/api/tables/%d", h.tg.Game.ID),
	})

	ctxErr, _ := m.ctxErr.Load().(error)
	require.ErrorIs(t, ctxErr, context.Canceled, "ended by the client going")
	assert.Less(t, time.Duration(m.ended.Load()), 4*time.Second, "promptly, not at the deadline")
}

// sendHalfABody writes a request whose body is cut short (the headers promise all of it, the
// socket carries the first part and then closes) and waits for the handler to finish. It is
// what a phone leaves behind when it drops mid-send.
func sendHalfABody(t *testing.T, h *planLifecycle, playerIdx int, path, body string, sent int) int {
	t.Helper()
	finished := make(chan struct{})
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		defer close(finished)
		h.router.ServeHTTP(w, r)
	}))
	t.Cleanup(srv.Close)
	conn, err := net.Dial("tcp", srv.Listener.Addr().String())
	require.NoError(t, err)
	_, err = fmt.Fprintf(conn,
		"POST %s HTTP/1.1\r\nHost: uneasy\r\nCookie: player_token=%s\r\nContent-Type: application/json\r\n"+
			"Content-Length: %d\r\nConnection: close\r\n\r\n%s",
		path, h.tokens[playerIdx], len(body), body[:sent])
	require.NoError(t, err)
	require.NoError(t, conn.Close())
	select {
	case <-finished:
	case <-time.After(15 * time.Second):
		t.Fatal("the request never finished")
	}
	return sent
}

// Half a body is not an empty one. cast-roll takes an optional body (no invocations is valid),
// and used to read any decode error as "none": a request cut off partway through its artifacts
// and scene cast the dice with neither, and the retry was told the dice were already cast.
func TestMovesOutliveTheConnection_HalfABodyDoesNotCastTheDice(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	notes := "the lost charter"
	plan := h.prepare(PreparePlanRequest{PlanType: model.PlanChronicleHistories, PreparationNotes: &notes})
	saPinKnowledgeRank(t, h, plan.PreparerID, 2)
	h.jumpToRow(*plan.RowNumber)
	require.Nil(t, h.resolve(plan.ID))
	path := "/api/plans/" + strconv.FormatInt(plan.ID, 10) + "/cast-roll"
	body := `{"artifact_ids":[],"scene":"The charter was last seen at the old mill, where the river bends."}`

	sendHalfABody(t, h, h.preparerIdxFor(plan.ID), path, body, 40)

	_, err := h.q.GetDiceRollByPlanID(context.Background(), &plan.ID)
	require.Error(t, err, "no dice were cast from half a request")
	assert.False(
		t,
		h.resolutionData(plan.ID).ChronicleHistories.InvokePhaseClosed,
		"and the invoke phase is still open",
	)
	roll := chCastRoll(t, h, plan.ID)
	assert.NotNil(t, roll, "so the player's retry casts them")
}

// An empty body is still "no invocations": only a body that was cut off is refused.
func TestMovesOutliveTheConnection_NoBodyStillCastsTheDice(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	notes := "the lost charter"
	plan := h.prepare(PreparePlanRequest{PlanType: model.PlanChronicleHistories, PreparationNotes: &notes})
	saPinKnowledgeRank(t, h, plan.PreparerID, 2)
	h.jumpToRow(*plan.RowNumber)
	require.Nil(t, h.resolve(plan.ID))

	code, body := h.post(h.preparerIdxFor(plan.ID), "/api/plans/"+strconv.FormatInt(plan.ID, 10)+"/cast-roll", nil)

	require.Equalf(t, http.StatusOK, code, "cast-roll with no body: %v", body)
}
