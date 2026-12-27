package middleware

import (
	"context"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
)

func pgxStart() pgx.TraceQueryStartData { return pgx.TraceQueryStartData{} }

// With a Delay every statement is held open that long before it runs, even one with no request
// counter on its context, and statements started together are held together: they are one round
// trip, as they cost one in production.
func TestQueryTracerDelayHoldsStatementsTogether(t *testing.T) {
	const delay = 60 * time.Millisecond
	tracer := QueryTracer{Delay: delay}

	start := time.Now()
	tracer.TraceQueryStart(context.Background(), nil, pgxStart())
	if time.Since(start) < delay {
		t.Fatalf("a statement with no counter on its context ran in %v, want at least %v", time.Since(start), delay)
	}

	stats := &queryStats{}
	ctx := context.WithValue(context.Background(), queryStatsKey{}, stats)
	var wg sync.WaitGroup
	start = time.Now()
	for range 4 {
		wg.Go(func() {
			tracer.TraceQueryStart(ctx, nil, pgxStart())
		})
	}
	wg.Wait()
	if took := time.Since(start); took > 3*delay {
		t.Fatalf("four statements started together took %v: they were held one after another", took)
	}
	if got := stats.trips.Load(); got != 1 {
		t.Fatalf("four statements started together counted as %d round trips, want 1", got)
	}
	if got := stats.n.Load(); got != 4 {
		t.Fatalf("counted %d statements, want 4", got)
	}
}

// Without a Delay it is the counter it always was: no wait.
func TestQueryTracerWithoutDelayDoesNotWait(t *testing.T) {
	start := time.Now()
	QueryTracer{}.TraceQueryStart(context.Background(), nil, pgxStart())
	if time.Since(start) > 20*time.Millisecond {
		t.Fatalf("a tracer with no delay waited %v", time.Since(start))
	}
}

// A batch is as many queries as it holds and one round trip, held open once. pgx ends a
// batch twice when it failed before it was sent: the second end must not close it again, or
// no later statement would open a trip.
func TestQueryTracerCountsABatchAsOneTrip(t *testing.T) {
	const delay = 40 * time.Millisecond
	tracer := QueryTracer{Delay: delay}
	stats := &queryStats{}
	ctx := context.WithValue(context.Background(), queryStatsKey{}, stats)
	batch := &pgx.Batch{}
	for range 8 {
		batch.Queue("SELECT 1")
	}

	start := time.Now()
	batchCtx := tracer.TraceBatchStart(ctx, nil, pgx.TraceBatchStartData{Batch: batch})
	if took := time.Since(start); took < delay || took > 4*delay {
		t.Fatalf("a batch of 8 was held %v, want one delay of %v", took, delay)
	}
	tracer.TraceBatchEnd(batchCtx, nil, pgx.TraceBatchEndData{})
	tracer.TraceBatchEnd(batchCtx, nil, pgx.TraceBatchEndData{})

	tracer.TraceQueryEnd(tracer.TraceQueryStart(ctx, nil, pgxStart()), nil, pgx.TraceQueryEndData{})

	if got := stats.n.Load(); got != 9 {
		t.Fatalf("counted %d statements, want 9", got)
	}
	if got := stats.trips.Load(); got != 2 {
		t.Fatalf("a batch and then a statement counted as %d round trips, want 2", got)
	}
}
