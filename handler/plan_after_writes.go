package handler

import "context"

// afterWrites collects what a transaction's writes owe the table — an event, a log
// line, a plan announcement — so it is said once every write is made, in the order the
// writes were made. A route that decides inside deps.InTx writes rows through the
// transaction's queries, queues the rest here, and runs the list as the transaction's
// last step, on the transaction's own deps (InTx's tx): the steps read the board as
// all the writes left it, their log posts commit with the writes, and their events
// are held until the commit (tx.go), so a refused or rolled-back request sends
// nothing.
//
// It used to run after the commit, on the outer deps. Running it inside keeps the
// order and the reads the same and puts every broadcast behind the one mechanism.
type afterWrites struct {
	steps []func(ctx context.Context, deps *PlanDeps)
}

func (a *afterWrites) add(step func(ctx context.Context, deps *PlanDeps)) {
	a.steps = append(a.steps, step)
}

func (a *afterWrites) run(ctx context.Context, deps *PlanDeps) {
	for _, step := range a.steps {
		step(ctx, deps)
	}
}
