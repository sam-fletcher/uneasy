//go:build integration

// handler/plan_kickoff_retarget_integration_test.go — a demand-retarget that
// meets its plan's kickoff is kept, or refused, never saved over.
//
// The interleavings are forced, not raced. The kickoff runs on a pool of its own
// whose tracer stops it at a named statement; the retarget is sent from there, on
// the harness's pool, and the kickoff goes on once the retarget has answered or
// is queued on a lock.

package handler

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
	"uneasy/game"
	"uneasy/model"
)

// kickoffStop runs hook once, before a statement containing at is sent. The
// hook runs on the kickoff's own goroutine, so the statement waits for it.
type kickoffStop struct {
	at    string
	skip  int // matching statements to let by first
	hook  func()
	fired atomic.Bool
}

func (s *kickoffStop) TraceQueryStart(ctx context.Context, _ *pgx.Conn, d pgx.TraceQueryStartData) context.Context {
	if strings.Contains(d.SQL, s.at) {
		if s.skip > 0 {
			s.skip--
		} else if s.fired.CompareAndSwap(false, true) {
			s.hook()
		}
	}
	return ctx
}

func (*kickoffStop) TraceQueryEnd(context.Context, *pgx.Conn, pgx.TraceQueryEndData) {}

// Where a kickoff can be stopped.
const (
	atAnnouncement = "name: CreateSystemPost " // flipped, the row not yet locked
	atStateSave    = "name: SetPlanResolutionData "
	atAimCheck     = "name: GetAssetByID " // Exchange Courtiers saves nothing while its aim stands
	atClose        = "name: SetPlanResult "
)

// kickoffStoppedAt starts stale's plan, calling hook before the statement at.
func kickoffStoppedAt(t *testing.T, h *planLifecycle, stale dbgen.Plan, at string, hook func()) {
	t.Helper()
	kickoffStoppedAtNth(t, h, stale, at, 0, hook)
}

// kickoffStoppedAtNth is kickoffStoppedAt that lets skip such statements by first.
func kickoffStoppedAtNth(
	t *testing.T, h *planLifecycle, stale dbgen.Plan, at string, skip int, hook func(),
) {
	t.Helper()
	cfg, err := pgxpool.ParseConfig(os.Getenv(testDBURLEnv))
	require.NoError(t, err)
	stop := &kickoffStop{at: at, skip: skip, hook: hook}
	cfg.ConnConfig.Tracer = stop
	pool, err := pgxpool.NewWithConfig(context.Background(), cfg)
	require.NoError(t, err)
	defer pool.Close()
	_, err = startPlanResolution(context.Background(), dbgen.New(pool), h.manager, &stale)
	require.NoError(t, err)
	require.Truef(t, stop.fired.Load(), "the kickoff never reached %q, so nothing was forced", at)
}

type answer struct {
	code int
	body map[string]any
}

// sendRetargetDuring starts the Make Demands winner's call and returns once it has answered or
// is waiting on a lock. The channel holds its answer.
func sendRetargetDuring(t *testing.T, h *planLifecycle, c retargetCase, body map[string]any) <-chan answer {
	t.Helper()
	got, done := make(chan answer, 1), make(chan struct{})
	go func() {
		code, b := postConcurrently(h, c.winnerIdx, demandRetargetPath(c.planID), body)
		got <- answer{code, b}
		close(done)
	}()
	// assert, not require: this runs inside the tracer, and leaving from there would
	// keep the kickoff's connection, so that closing its pool never returned.
	assert.Eventually(t, func() bool {
		select {
		case <-done:
			return true
		default:
		}
		var waiting int
		err := h.pool.QueryRow(context.Background(),
			`SELECT count(*) FROM pg_stat_activity
			  WHERE datname = current_database() AND wait_event_type = 'Lock'`).Scan(&waiting)
		return err == nil && waiting > 0
	}, 10*time.Second, 5*time.Millisecond, "the retarget neither answered nor queued")
	return got
}

// retargetCase is a pending plan on the current row whose keep-or-change winner
// has not yet spoken.
type retargetCase struct {
	h         *planLifecycle
	planID    int64
	row       int16
	winnerIdx int
	// newAim is the Make Demands winner's change; whilePending is what the route takes before
	// the plan starts (a liaison can only be kept until then).
	newAim, whilePending map[string]any
	// savesAt is where the kickoff is about to write (or, for Exchange Courtiers,
	// judging the aim it was handed).
	savesAt string
	// requireNewAim checks the stored plan carries newAim.
	requireNewAim func(t *testing.T, p *dbgen.Plan, rd ResolutionData)
}

func demandFor(c *retargetCase) {
	c.h.seedMadeDemand(c.winnerIdx, c.planID, game.DemandOptionWinners{
		game.DemandOptionKeepOrChangeTarget: c.h.tg.Players[c.winnerIdx].ID,
	})
}

func ecRetargetCase(t *testing.T) retargetCase {
	t.Helper()
	h := newPlanLifecycle(t, 3)
	plan, _, _, winner, _ := ecPrepared(t, h)
	peer := h.seedPeer(winner, "the Make Demands winner's courtier")
	winnerID := h.tg.Players[winner].ID
	c := retargetCase{
		h: h, planID: plan.ID, row: *plan.RowNumber, winnerIdx: winner,
		newAim:  map[string]any{"target_player_id": winnerID, "target_asset_id": peer},
		savesAt: atAimCheck,
		requireNewAim: func(t *testing.T, p *dbgen.Plan, _ ResolutionData) {
			t.Helper()
			assert.True(t, sameID(p.TargetPlayerID, &winnerID), "target player")
			assert.True(t, sameID(p.TargetAssetID, &peer), "target peer")
		},
	}
	c.whilePending = c.newAim
	demandFor(&c)
	return c
}

func srRetargetCase(t *testing.T) retargetCase {
	t.Helper()
	h := newPlanLifecycle(t, 3)
	plan, prep, _, _ := srPrepared(t, h, nil)
	winner := (prep + 2) % 3
	peer := h.seedPeer(winner, "the Duke")
	c := retargetCase{
		h: h, planID: plan.ID, row: *plan.RowNumber, winnerIdx: winner,
		newAim:  map[string]any{"target_asset_id": peer},
		savesAt: atStateSave,
		requireNewAim: func(t *testing.T, p *dbgen.Plan, _ ResolutionData) {
			t.Helper()
			assert.True(t, sameID(p.TargetAssetID, &peer), "the rumor's new subject")
		},
	}
	c.whilePending = c.newAim
	demandFor(&c)
	return c
}

func duelRetargetCase(t *testing.T) retargetCase {
	t.Helper()
	h := newPlanLifecycle(t, 3)
	prep := h.focusPlayerIdx()
	oldID, winner := h.tg.Players[(prep+1)%3].ID, (prep+2)%3
	winnerID, prepID := h.tg.Players[winner].ID, h.tg.Players[prep].ID
	// The new opponent outranks the preparer and the old one doesn't, so who
	// declares first says which opponent the kickoff and the re-aim judged.
	// Every slot is written, so that no player holds two.
	for i, id := range []*int64{&winnerID, &prepID, &oldID, nil, nil} {
		require.NoError(t, h.q.UpsertRanking(context.Background(), dbgen.UpsertRankingParams{
			GameID: h.tg.Game.ID, PlayerID: id, Category: model.CategoryEsteem, Rank: int16(i + 1),
		}))
	}
	notes := "arms at dawn"
	plan := h.prepare(PreparePlanRequest{
		PlanType: model.PlanProposeDuel, TargetPlayerID: &oldID, DuelType: "arms", PreparationNotes: &notes,
	})
	c := retargetCase{
		h: h, planID: plan.ID, row: *plan.RowNumber, winnerIdx: winner,
		newAim:  map[string]any{"target_player_id": winnerID},
		savesAt: atStateSave,
		requireNewAim: func(t *testing.T, p *dbgen.Plan, rd ResolutionData) {
			t.Helper()
			assert.True(t, sameID(p.TargetPlayerID, &winnerID), "opponent")
			require.NotNil(t, rd.Duel)
			assert.Equal(t, duelPhaseSetup, rd.Duel.Phase)
			assert.True(t, sameID(rd.Duel.InitiativePlayerID, &winnerID), "the new opponent declares first")
		},
	}
	c.whilePending = c.newAim
	demandFor(&c)
	return c
}

func liaiseRetargetCase(t *testing.T) retargetCase {
	t.Helper()
	h := newPlanLifecycle(t, 4)
	prep := h.focusPlayerIdx()
	partner, winner := (prep+1)%4, (prep+2)%4
	preparerPeer := h.seedPeer(prep, "preparer's confidant")
	partnerPeer := h.seedPeer(partner, "partner's confidant")
	winnerPeer := h.seedPeer(winner, "the Make Demands winner's confidant")
	partnerID, winnerID := h.tg.Players[partner].ID, h.tg.Players[winner].ID
	notes := "a meeting under the bridge"
	plan := h.prepare(PreparePlanRequest{
		PlanType: model.PlanClandestinelyLiaise, TargetPlayerID: &partnerID,
		PreparerPeerID: &preparerPeer, PartnerPeerID: &partnerPeer, PreparationNotes: &notes,
	})
	rd := loadResolutionData(plan.ResolutionData)
	clSubmitReveal(t, h, *rd.Liaise.DelayRevealID, prep, 2)
	clSubmitReveal(t, h, *rd.Liaise.DelayRevealID, partner, 2)
	plan = *planOf(t, h, plan.ID)
	c := retargetCase{
		h: h, planID: plan.ID, row: *plan.RowNumber, winnerIdx: winner,
		newAim:       map[string]any{"target_player_id": winnerID, "partner_peer_id": winnerPeer},
		whilePending: map[string]any{"keep": true},
		savesAt:      atStateSave,
		requireNewAim: func(t *testing.T, p *dbgen.Plan, rd ResolutionData) {
			t.Helper()
			assert.True(t, sameID(p.TargetPlayerID, &winnerID), "partner column")
			require.NotNil(t, rd.Liaise)
			assert.True(t, sameID(rd.Liaise.PartnerID, &winnerID), "partner")
			assert.True(t, sameID(rd.Liaise.PartnerPeerID, &winnerPeer), "partner's peer")
			assert.Equal(t, LiaiseTogetherAtLast, rd.Liaise.Phase)
			requireSceneCast(t, h, prep, winner)
		},
	}
	demandFor(&c)
	return c
}

var retargetCases = []struct {
	name  string
	setup func(*testing.T) retargetCase
}{
	{"exchange courtiers", ecRetargetCase},
	{"spread rumors", srRetargetCase},
	{"propose duel", duelRetargetCase},
	{"clandestinely liaise", liaiseRetargetCase},
}

func (c retargetCase) requireSettled(t *testing.T, kept bool) {
	t.Helper()
	p := planOf(t, c.h, c.planID)
	rd := loadResolutionData(p.ResolutionData)
	assert.Equal(t, model.PlanResolving, p.Status)
	assert.True(t, rd.DemandRetargetFinalized, "the Make Demands winner's decision is stored")
	assert.Equal(t, kept, rd.DemandRetargetKept)
	if !kept {
		c.requireNewAim(t, p, rd)
	}
}

// Read the plan as pending, then the winner speaks, then the kickoff flips it.
func TestKickoffRetarget_CommittedBeforeTheFlip(t *testing.T) {
	for _, tc := range retargetCases {
		t.Run(tc.name, func(t *testing.T) {
			c := tc.setup(t)
			stale := *planOf(t, c.h, c.planID)
			code, body := c.h.post(c.winnerIdx, demandRetargetPath(c.planID), c.whilePending)
			require.Equalf(t, 200, code, "retarget: %v", body)
			c.h.jumpToRow(c.row)
			_, err := startPlanResolution(context.Background(), c.h.q, c.h.manager, &stale)
			require.NoError(t, err)
			_, kept := c.whilePending["keep"]
			c.requireSettled(t, kept)
		})
	}
}

// The plan is flipped and announced; the kickoff has not taken its lock.
func TestKickoffRetarget_CommittedBetweenTheFlipAndTheLock(t *testing.T) {
	for _, tc := range retargetCases {
		t.Run(tc.name, func(t *testing.T) {
			c := tc.setup(t)
			c.h.jumpToRow(c.row)
			var got <-chan answer
			kickoffStoppedAt(t, c.h, *planOf(t, c.h, c.planID), atAnnouncement, func() {
				got = sendRetargetDuring(t, c.h, c, c.newAim)
			})
			a := <-got
			require.Equalf(t, 200, a.code, "retarget: %v", a.body)
			c.requireSettled(t, false)
		})
	}
}

// The kickoff holds the plan and has not saved: the call waits, then lands on top.
// A liaison's partner can only be changed once it is resolving, so this is also
// that the re-aim that waited succeeds.
func TestKickoffRetarget_SentWhileTheKickoffHoldsThePlan(t *testing.T) {
	for _, tc := range retargetCases {
		t.Run(tc.name, func(t *testing.T) {
			c := tc.setup(t)
			c.h.jumpToRow(c.row)
			var got <-chan answer
			kickoffStoppedAt(t, c.h, *planOf(t, c.h, c.planID), c.savesAt, func() {
				got = sendRetargetDuring(t, c.h, c, c.newAim)
			})
			a := <-got
			require.Equalf(t, 200, a.code, "retarget: %v", a.body)
			c.requireSettled(t, false)
		})
	}
}

// The scene's opening has read its cast and not yet sent it when the liaison is
// re-aimed, so the old cast goes out after the new one. The kickoff's recast
// finds the rows right and sends the cast again.
func TestKickoffRetarget_ScreensEndOnTheNewSceneCast(t *testing.T) {
	c := liaiseRetargetCase(t)
	c.h.jumpToRow(c.row)
	frames := captureFrames(t, c.h.manager, c.h.tg.Game.ID, c.h.tg.Players[0])
	var got <-chan answer
	// The kickoff's second line is the scene's opening.
	kickoffStoppedAtNth(t, c.h, *planOf(t, c.h, c.planID), atAnnouncement, 1, func() {
		got = sendRetargetDuring(t, c.h, c, c.newAim)
	})
	a := <-got
	require.Equalf(t, 200, a.code, "retarget: %v", a.body)

	var casts [][]scenePeerView
	for _, f := range frames() {
		var msg struct {
			Type    string `json:"type"`
			Payload struct {
				Peers []scenePeerView `json:"peers"`
			} `json:"payload"`
		}
		require.NoError(t, json.Unmarshal([]byte(f), &msg))
		if msg.Type == model.EventSceneStarted {
			casts = append(casts, msg.Payload.Peers)
		}
	}
	require.GreaterOrEqual(t, len(casts), 3, "the re-aim's cast, the opening's and the kickoff's")
	_, now := c.h.activeScene(0)
	assert.ElementsMatch(t, now, casts[len(casts)-1], "the last cast a screen is sent")
}

// The kickoff finds the target gone while the Make Demands winner's call waits for the lock.
// The call passed ReAimOwedGuard before the pause was committed.
func TestKickoffRetarget_TargetGoneWhileTheCallWaits(t *testing.T) {
	cases := []struct {
		name  string
		setup func(*testing.T) retargetCase
		// fizzles: nothing is left to aim at, so the plan closes instead of pausing.
		fizzles bool
	}{
		{"exchange courtiers pause", ecRetargetCase, false},
		{"exchange courtiers fizzle", ecRetargetCase, true},
		{"spread rumors pause", srRetargetCase, false},
		{"spread rumors fizzle", srRetargetCase, true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			c := tc.setup(t)
			before := *planOf(t, c.h, c.planID)
			prepIdx := c.h.preparerIdxFor(c.planID)
			gone := []int64{}
			if before.TargetAssetID != nil {
				gone = append(gone, *before.TargetAssetID)
			}
			send, at := c.newAim, atStateSave
			if tc.fizzles {
				send, at = map[string]any{"keep": true}, atClose
				all, err := c.h.q.ListAssetsByGame(context.Background(), c.h.tg.Game.ID)
				require.NoError(t, err)
				for _, a := range all {
					// Exchange Courtiers can't take the preparer's own peer anyway.
					if before.PlanType == model.PlanSpreadRumors || a.OwnerID != c.h.tg.Players[prepIdx].ID {
						gone = append(gone, a.ID)
					}
				}
			}
			c.h.destroyAssets(gone...)
			c.h.jumpToRow(c.row)

			var got <-chan answer
			kickoffStoppedAt(t, c.h, before, at, func() {
				got = sendRetargetDuring(t, c.h, c, send)
			})
			a := <-got
			assert.Equalf(t, 409, a.code, "the call must be refused: %v", a.body)

			after := planOf(t, c.h, c.planID)
			rd := loadResolutionData(after.ResolutionData)
			assert.False(t, rd.DemandRetargetFinalized, "a refused call stores no decision")
			assert.Equal(t, before.TargetAssetID, after.TargetAssetID, "and moves no aim")
			assert.Equal(t, before.TargetPlayerID, after.TargetPlayerID)
			if tc.fizzles {
				assert.Equal(t, model.PlanResolved, after.Status)
				assert.Equal(t, mdRetargetResolvedMsg, a.body["error"])
			} else {
				assert.True(t, rd.ReAim.ReAimOwed(), "the pause stands")
				assert.Equal(t, mdRetargetReaimOwedMsg, a.body["error"])
			}
		})
	}
}

// Many kickoffs of one retargetable plan: one hook run, one line.
func TestKickoffRetarget_ConcurrentKickoffsRunTheHookOnce(t *testing.T) {
	c := duelRetargetCase(t)
	c.h.jumpToRow(c.row)
	plan := *planOf(t, c.h, c.planID)

	errs := make([]error, 8)
	var wg sync.WaitGroup
	start := make(chan struct{})
	for i := range errs {
		wg.Go(func() {
			mine := plan
			<-start
			_, errs[i] = startPlanResolution(context.Background(), c.h.q, c.h.manager, &mine)
		})
	}
	close(start)
	wg.Wait()

	won := 0
	for _, err := range errs {
		if err == nil {
			won++
		} else {
			require.ErrorIs(t, err, errPlanAlreadyStarted)
		}
	}
	assert.Equal(t, 1, won)
	assert.Len(t, postsWithCode(t, c.h.q, c.h.tg.Game.ID, "plan.resolving"), 1)
}

// A hook that fails leaves the plan resolving, as before, and none of its writes
// or events.
func TestKickoffRetarget_FailedHookLeavesNothing(t *testing.T) {
	c := liaiseRetargetCase(t)
	c.h.jumpToRow(c.row)
	plan := *planOf(t, c.h, c.planID)
	before := plan.ResolutionData
	frames := captureFrames(t, c.h.manager, c.h.tg.Game.ID, c.h.tg.Players[0])

	boom := errors.New("forced failure after the hook")
	fail := func() error { return boom }
	failTxAfterCallback.Store(&fail)
	defer failTxAfterCallback.Store(nil)
	_, err := startPlanResolution(context.Background(), c.h.q, c.h.manager, &plan)
	require.ErrorIs(t, err, boom)

	after := planOf(t, c.h, c.planID)
	assert.Equal(t, model.PlanResolving, after.Status)
	assert.Equal(t, before, after.ResolutionData, "nothing half-saved")
	sent := eventTypes(t, frames())
	assert.Contains(t, sent, model.EventPlanResolving, "the start was announced before the hook")
	assert.NotContains(t, sent, model.EventLiaisePhaseChanged, "the hook's event was held, then dropped")
}
