package hub

// plan_order.go — keeps an older copy of a plan from being sent after a newer one.
//
// plan.updated carries the plan's row, read as the request ends. Two requests on one plan can read in one
// order and send in the other, and nothing would correct the older copy. So each takes a ticket before it
// reads, and sends the copy only while its ticket is still the latest taken for that plan. That is enough:
// a commit the read did not see came after the ticket, and its request takes a later one once it has
// committed, so either this send sees it or that request's copy goes out after this one.
//
// A ticket that has been passed still sends, the id alone, and pages read the plan themselves. Never
// nothing, unlike a row state (row_order.go): the later ticket's read may fail, and a copy already sent
// would then be the last word.

import (
	"context"
	"sync"
)

// planOrder holds one number per plan changed since the server started.
type planOrder struct {
	mu     sync.Mutex
	issued map[int64]uint64
}

// PlanTicket is taken for planID before reading the row that SendPlan will carry. Not for a Held's
// stand-in: a row read inside a transaction is not the committed plan.
func (m *Manager) PlanTicket(planID int64) uint64 {
	m.plans.mu.Lock()
	defer m.plans.mu.Unlock()
	m.plans.issued[planID]++
	return m.plans.issued[planID]
}

// SendPlan sends gameID's table withCopy if ticket is still the latest taken for planID, else bare.
func (m *Manager) SendPlan(
	ctx context.Context, gameID, planID int64, ticket uint64, eventType string, withCopy, bare any,
) {
	h, ok := m.Get(gameID)
	if !ok {
		return
	}
	// Check and send under one lock. SendEvent only queues, so nothing waits on the network here.
	m.plans.mu.Lock()
	defer m.plans.mu.Unlock()
	if ticket != m.plans.issued[planID] {
		withCopy = bare
	}
	h.SendEvent(ctx, eventType, withCopy)
}
