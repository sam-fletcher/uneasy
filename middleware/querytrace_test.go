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
		wg.Add(1)
		go func() {
			defer wg.Done()
			tracer.TraceQueryStart(ctx, nil, pgxStart())
		}()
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
