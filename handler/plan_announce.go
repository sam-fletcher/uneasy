package handler

import (
	"context"
	"net/http"
	"sync"

	"uneasy/db"
	dbgen "uneasy/db/gen"
	"uneasy/hub"
	"uneasy/model"
)

// Plan state is saved in many places and shown on many screens. Instead of
// every route remembering to broadcast, the save itself leaves a note on the
// request ("plan N changed"), and a middleware announces the notes once the
// handler has returned — after every save, after any transaction has
// committed, and once per plan however many saves the request made.
//
// What is announced:
//   - plan.updated {plan_id, plan}: the plan's row as now stored, so a page draws
//     it in the same frame as the row state. It goes to the whole table, so
//     nothing hidden may be stored in a plan row (model.PlanUpdatedPayload).
//   - the row state, unless the handler already broadcast it after its last
//     save: a plan's stored state decides who the table is waiting on.
//
// notePlanChanged is also called directly by routes whose change lives outside
// resolution_data but still alters a plan's screen or its acting set (a war
// participant joining, say).

type planAnnouncer struct {
	mu  sync.Mutex
	seq int64
	// plans maps a changed plan to the sequence number of its latest change.
	plans map[int64]int64
	// rowState maps a game to the sequence number at its last row-state
	// broadcast; a plan changed after that still owes one.
	rowState map[int64]int64
}

type planAnnouncerKey struct{}

func announcerFrom(ctx context.Context) *planAnnouncer {
	a, _ := ctx.Value(planAnnouncerKey{}).(*planAnnouncer)
	return a
}

// notePlanChanged records that planID's stored state (or something its screen
// or the acting set derives from) changed in this request. It is a no-op
// outside a request wrapped by AnnouncePlanChanges, such as unit tests.
func notePlanChanged(ctx context.Context, planID int64) {
	a := announcerFrom(ctx)
	if a == nil {
		return
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	a.seq++
	if a.plans == nil {
		a.plans = map[int64]int64{}
	}
	a.plans[planID] = a.seq
}

// noteRowStateBroadcast records that the game's row state went out just now,
// so the flush need not repeat it for plans saved before this point.
func noteRowStateBroadcast(ctx context.Context, gameID int64) {
	a := announcerFrom(ctx)
	if a == nil {
		return
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.rowState == nil {
		a.rowState = map[int64]int64{}
	}
	a.rowState[gameID] = a.seq
}

// planAnnouncerSink is where a finished request's notes go. The real one reads
// the plan and broadcasts it; tests substitute a recorder.
type planAnnouncerSink struct {
	// planUpdated tells a plan's table that it changed, and answers with that table's game.
	planUpdated  func(ctx context.Context, planID int64) (int64, error)
	sendRowState func(ctx context.Context, gameID int64)
}

// AnnouncePlanChanges wraps the API so every plan change a request made is
// announced to the table when the request ends.
//
// It announces whatever the status: the flush reads the plan after the handler,
// so it says the true state, and announcing a change that was rolled back costs
// one read, while skipping a non-transactional save followed by an error would
// leave the table stale. The flush is deferred so a panic after a save still announces.
// The actor's own response is written after the flush (the compress layer
// outside this one holds it), so it waits for the lookups, and other clients
// can hear plan.updated before the actor's HTTP response arrives.
func AnnouncePlanChanges(store *db.Store, manager *hub.Manager) func(http.Handler) http.Handler {
	sink := planAnnouncerSink{
		planUpdated: func(ctx context.Context, planID int64) (int64, error) {
			return sendPlanUpdated(ctx, manager, store.Q.GetPlanByID, planID)
		},
		sendRowState: func(ctx context.Context, gameID int64) {
			broadcastRowState(ctx, store.Q, manager, gameID)
		},
	}
	return announcePlanChanges(sink)
}

// sendPlanUpdated reads a plan and sends its table plan.updated, answering with that table's game.
//
// The ticket is taken BEFORE the read (hub/plan_order.go), so a read started while this one is out leaves this
// copy behind. A read that fails names no table to tell, so nothing is sent; the ticket still keeps an older
// request's copy, if it hasn't gone, from going.
func sendPlanUpdated(
	ctx context.Context,
	manager *hub.Manager,
	read func(context.Context, int64) (dbgen.Plan, error),
	planID int64,
) (int64, error) {
	ticket := manager.PlanTicket(planID)
	plan, err := read(ctx, planID)
	if err != nil {
		return 0, err
	}
	manager.SendPlan(ctx, plan.GameID, planID, ticket, model.EventPlanUpdated,
		model.PlanUpdatedPayload{PlanID: planID, Plan: plan},
		model.PlanUpdatedPayload{PlanID: planID})
	return plan.GameID, nil
}

func announcePlanChanges(sink planAnnouncerSink) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			a := &planAnnouncer{}
			ctx := context.WithValue(r.Context(), planAnnouncerKey{}, a)
			// The request may have timed out; the saves it made did not.
			defer a.flush(context.WithoutCancel(ctx), sink)
			next.ServeHTTP(w, r.WithContext(ctx))
		})
	}
}

// maxFlushPasses bounds the announce loop below; a kickoff chain is a few
// plans deep at most.
const maxFlushPasses = 8

// flush announces every noted plan. Sending the row state can itself save
// plans (it kicks off a pending plan's resolution, or advances the finale), and
// those saves note themselves on this same announcer, so it loops until a pass
// finds nothing new. Flushing with an announcer-free ctx instead would drop
// those announcements.
func (a *planAnnouncer) flush(ctx context.Context, sink planAnnouncerSink) {
	announced := map[int64]int64{}
	for range maxFlushPasses {
		a.mu.Lock()
		pending := map[int64]int64{}
		for id, s := range a.plans {
			if s > announced[id] {
				pending[id] = s
			}
		}
		a.mu.Unlock()
		if len(pending) == 0 {
			return
		}
		// Games whose row state still owes a broadcast, announced once each.
		owing := map[int64]bool{}
		for planID, s := range pending {
			announced[planID] = s
			gameID, err := sink.planUpdated(ctx, planID)
			if err != nil {
				loggerFromContext(ctx).WarnContext(ctx, "plan announce: could not read plan",
					"plan_id", planID, "err", err)
				continue
			}
			a.mu.Lock()
			last, seen := a.rowState[gameID]
			a.mu.Unlock()
			if !seen || last < s {
				owing[gameID] = true
			}
		}
		for gameID := range owing {
			sink.sendRowState(ctx, gameID)
		}
	}
}

// The plan-writing queries other than resolution_data. Each wrapper notes the
// plan as changed, so the table hears of it when the request ends; a handler
// must not call the raw query (TestPlanStateSavedThroughOnePath).

func setPlanStatus(ctx context.Context, q *dbgen.Queries, arg dbgen.SetPlanStatusParams) error {
	err := q.SetPlanStatus(ctx, arg)
	if err == nil {
		notePlanChanged(ctx, arg.ID)
	}
	return err
}

// setPlanResolvingIfPending is the kickoff's status flip, and only from pending.
// It reports whether this call made the change: false means the plan was already
// started (or is no longer pending), so the caller must not run its OnResolve.
func setPlanResolvingIfPending(ctx context.Context, q *dbgen.Queries, planID int64) (bool, error) {
	n, err := q.SetPlanResolvingIfPending(ctx, planID)
	if err != nil {
		return false, err
	}
	if n == 0 {
		return false, nil
	}
	notePlanChanged(ctx, planID)
	return true, nil
}

// setPlanResultIfResolving closes a plan only if it is still resolving, and returns
// it as closed, or nil when this call did not close it. It notes the change only
// when it did, like setPlanResolvingIfPending.
func setPlanResultIfResolving(
	ctx context.Context, q *dbgen.Queries, arg dbgen.SetPlanResultIfResolvingParams,
) (*dbgen.Plan, error) {
	closed, err := q.SetPlanResultIfResolving(ctx, arg)
	if isNoRows(err) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	notePlanChanged(ctx, arg.ID)
	return &closed, nil
}

func setPlanResult(ctx context.Context, q *dbgen.Queries, arg dbgen.SetPlanResultParams) error {
	err := q.SetPlanResult(ctx, arg)
	if err == nil {
		notePlanChanged(ctx, arg.ID)
	}
	return err
}

func setPlanPreparationNotes(ctx context.Context, q *dbgen.Queries, arg dbgen.SetPlanPreparationNotesParams) error {
	err := q.SetPlanPreparationNotes(ctx, arg)
	if err == nil {
		notePlanChanged(ctx, arg.ID)
	}
	return err
}

func setPlanRowAndOrder(ctx context.Context, q *dbgen.Queries, arg dbgen.SetPlanRowAndOrderParams) error {
	err := q.SetPlanRowAndOrder(ctx, arg)
	if err == nil {
		notePlanChanged(ctx, arg.ID)
	}
	return err
}

// setFestivityHostOutcome records the host's earned make at the festivity's kickoff.
func setFestivityHostOutcome(ctx context.Context, q *dbgen.Queries, arg dbgen.SetFestivityHostOutcomeParams) error {
	err := q.SetFestivityHostOutcome(ctx, arg)
	if err == nil {
		notePlanChanged(ctx, arg.ID)
	}
	return err
}

func setDemandOptionWinners(ctx context.Context, q *dbgen.Queries, arg dbgen.SetDemandOptionWinnersParams) error {
	err := q.SetDemandOptionWinners(ctx, arg)
	if err == nil {
		notePlanChanged(ctx, arg.ID)
	}
	return err
}

func setPlanTargets(ctx context.Context, q *dbgen.Queries, arg dbgen.SetPlanTargetsParams) error {
	err := q.SetPlanTargets(ctx, arg)
	if err == nil {
		notePlanChanged(ctx, arg.ID)
	}
	return err
}

func setPlanTargetedPlan(ctx context.Context, q *dbgen.Queries, arg dbgen.SetPlanTargetedPlanParams) error {
	err := q.SetPlanTargetedPlan(ctx, arg)
	if err == nil {
		notePlanChanged(ctx, arg.ID)
	}
	return err
}

func setPlanFinaleBonus(ctx context.Context, q *dbgen.Queries, planID int64) error {
	err := q.SetPlanFinaleBonus(ctx, planID)
	if err == nil {
		notePlanChanged(ctx, planID)
	}
	return err
}
