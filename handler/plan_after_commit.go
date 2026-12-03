package handler

import "context"

// afterCommit collects what a transaction's writes owe the table — an event, a log
// line, a plan announcement — so it goes out once, after the commit, in the order the
// writes were made. A route that decides inside deps.InTx writes rows through the
// transaction's queries, queues the rest here, and runs the list once InTx has
// returned nil; a refused or rolled-back request sends nothing. The steps read the
// board as the committed writes left it, so they use deps.Q.
type afterCommit struct {
	steps []func(ctx context.Context, deps *PlanDeps)
}

func (a *afterCommit) add(step func(ctx context.Context, deps *PlanDeps)) {
	a.steps = append(a.steps, step)
}

func (a *afterCommit) run(ctx context.Context, deps *PlanDeps) {
	for _, step := range a.steps {
		step(ctx, deps)
	}
}
