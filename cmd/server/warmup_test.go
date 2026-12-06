package main

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"github.com/go-chi/chi/v5"

	"github.com/stretchr/testify/assert"

	appMiddleware "uneasy/middleware"
)

// blockingPing is a ping the test releases by hand, so "in flight" is a
// state the test controls rather than a race it has to win.
type blockingPing struct {
	calls   atomic.Int32
	release chan struct{}
	done    chan struct{}
}

func newBlockingPing() *blockingPing {
	return &blockingPing{release: make(chan struct{}), done: make(chan struct{}, 16)}
}

func (p *blockingPing) ping(context.Context) error {
	p.calls.Add(1)
	<-p.release
	p.done <- struct{}{}
	return nil
}

// The warmer's timing runs on the synctest bubble's fake clock: time.Sleep steps
// past warmupMinInterval instantly, and synctest.Wait returns once the warmer's
// goroutine has finished (cleared inFlight), so there is nothing to poll.
func TestDBWarmerCoalescesAndRateLimits(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		ping := newBlockingPing()
		w := newDBWarmer(slog.New(slog.DiscardHandler), ping.ping)

		// First call starts a ping; while it is in flight, further calls coalesce.
		if !w.Warm() {
			t.Fatal("first Warm() should start a ping")
		}
		for i := range 5 {
			if w.Warm() {
				t.Fatalf("Warm() #%d started a second ping while one was in flight", i+2)
			}
		}
		close(ping.release)
		<-ping.done
		synctest.Wait()
		if got := ping.calls.Load(); got != 1 {
			t.Fatalf("ping calls = %d, want 1 (coalescing failed)", got)
		}

		// Just finished: still inside the interval, so nothing fires.
		time.Sleep(warmupMinInterval - time.Nanosecond)
		if w.Warm() {
			t.Fatal("Warm() fired inside warmupMinInterval of the last ping")
		}
		// The instant the interval is up: fires again.
		time.Sleep(time.Nanosecond)
		if !w.Warm() {
			t.Fatal("Warm() did not fire after warmupMinInterval elapsed")
		}
		<-ping.done
		synctest.Wait()
		if got := ping.calls.Load(); got != 2 {
			t.Fatalf("ping calls = %d, want 2", got)
		}
	})
}

// A failed ping must still stamp the interval — otherwise an unreachable
// database turns every page load into a fresh retry.
func TestDBWarmerRateLimitsAfterFailure(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		var calls atomic.Int32
		w := newDBWarmer(slog.New(slog.DiscardHandler), func(context.Context) error {
			calls.Add(1)
			return errors.New("boom")
		})

		if !w.Warm() {
			t.Fatal("first Warm() should start a ping")
		}
		synctest.Wait()
		if w.Warm() {
			t.Fatal("Warm() retried immediately after a failed ping")
		}
		time.Sleep(warmupMinInterval - time.Nanosecond)
		if w.Warm() {
			t.Fatal("Warm() retried inside the interval after a failed ping")
		}
		time.Sleep(time.Nanosecond)
		if !w.Warm() {
			t.Fatal("Warm() did not fire after the interval following a failure")
		}
		synctest.Wait()
		if got := calls.Load(); got != 2 {
			t.Fatalf("ping calls = %d, want 2", got)
		}
	})
}

// The frontend handler must fire the hook only for index.html AND only when
// the session cookie is present: anonymous traffic (crawlers, uptime pings on
// "/") must not wake the database, and asset requests ride behind an index
// that already fired it.
func TestFrontendWarmsOnlyForCookiedIndex(t *testing.T) {
	var calls atomic.Int32
	r := chi.NewRouter()
	if err := setupFrontend(r, false, "", func() { calls.Add(1) }); err != nil {
		t.Fatalf("setupFrontend: %v", err)
	}
	asset := "/" + anImmutableAsset(t)

	tests := []struct {
		name   string
		url    string
		cookie bool
		want   int32
	}{
		{"index with cookie fires", "/", true, 1},
		{"index without cookie does not", "/", false, 0},
		{"client route (SPA fallback) with cookie fires", "/table/42", true, 1},
		{"client route without cookie does not", "/table/42", false, 0},
		{"hashed asset with cookie does not", asset, true, 0},
		{"service worker with cookie does not", "/service-worker.js", true, 0},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			calls.Store(0)
			req := httptest.NewRequest(http.MethodGet, tt.url, nil)
			if tt.cookie {
				req.AddCookie(&http.Cookie{Name: appMiddleware.SessionCookie, Value: "tok"})
			}
			w := httptest.NewRecorder()
			r.ServeHTTP(w, req)
			if w.Code != http.StatusOK {
				t.Fatalf("status = %d, want 200", w.Code)
			}
			assert.Equal(t, tt.want, calls.Load(), "warm calls")
		})
	}
}

// A nil hook must be accepted (tests and any future DB-less mode).
func TestFrontendNilWarmHook(t *testing.T) {
	r := chi.NewRouter()
	if err := setupFrontend(r, false, "", nil); err != nil {
		t.Fatalf("setupFrontend: %v", err)
	}
	req := httptest.NewRequest(http.MethodGet, "/", nil)
	req.AddCookie(&http.Cookie{Name: appMiddleware.SessionCookie, Value: "tok"})
	w := httptest.NewRecorder()
	r.ServeHTTP(w, req)
	if w.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200", w.Code)
	}
}
