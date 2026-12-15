package middleware

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	chimiddleware "github.com/go-chi/chi/v5/middleware"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type ctxKey struct{}

// serve runs handler behind the middleware with a request whose context the test cancels.
func serve(t *testing.T, method string, h http.Handler) (cancelClient func(), done <-chan struct{}) {
	t.Helper()
	ctx, cancel := context.WithCancel(context.WithValue(context.Background(), ctxKey{}, "kept"))
	t.Cleanup(cancel)
	finished := make(chan struct{})
	go func() {
		defer close(finished)
		MovesOutliveTheConnection(h).ServeHTTP(httptest.NewRecorder(),
			httptest.NewRequestWithContext(ctx, method, "/x", nil))
	}()
	return cancel, finished
}

func TestMovesOutliveTheConnection_AMoveIsNotCancelledWhenTheClientGoes(t *testing.T) {
	for _, method := range []string{http.MethodPost, http.MethodPut, http.MethodPatch, http.MethodDelete} {
		t.Run(method, func(t *testing.T) {
			started, release := make(chan struct{}), make(chan struct{})
			var seen error
			var value any
			cancelClient, done := serve(t, method, http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
				close(started)
				<-release
				seen, value = r.Context().Err(), r.Context().Value(ctxKey{})
			}))
			<-started
			cancelClient()
			time.Sleep(20 * time.Millisecond)
			close(release)
			<-done

			require.NoError(t, seen, "the client's going away is not the move's end")
			assert.Equal(t, "kept", value, "and the request's values stay")
		})
	}
}

func TestMovesOutliveTheConnection_AReadStillStopsWhenTheClientGoes(t *testing.T) {
	for _, method := range []string{http.MethodGet, http.MethodHead, http.MethodOptions} {
		t.Run(method, func(t *testing.T) {
			started := make(chan struct{})
			var seen error
			cancelClient, done := serve(t, method, http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
				close(started)
				<-r.Context().Done()
				seen = r.Context().Err()
			}))
			<-started
			cancelClient()
			<-done
			assert.ErrorIs(t, seen, context.Canceled)
		})
	}
}

// A move still stops at the request timeout, which is set on the detached context because it
// comes after this middleware.
func TestMovesOutliveTheConnection_AMoveStillStopsAtTheDeadline(t *testing.T) {
	started := make(chan struct{})
	var seen error
	var hasDeadline bool
	chain := MovesOutliveTheConnection(chimiddleware.Timeout(80 * time.Millisecond)(
		http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
			_, hasDeadline = r.Context().Deadline()
			close(started)
			<-r.Context().Done()
			seen = r.Context().Err()
		})))
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	finished := make(chan struct{})
	go func() {
		defer close(finished)
		chain.ServeHTTP(httptest.NewRecorder(), httptest.NewRequestWithContext(ctx, http.MethodPost, "/x", nil))
	}()
	<-started
	cancel() // the client goes first; only the deadline ends the move
	select {
	case <-finished:
	case <-time.After(5 * time.Second):
		t.Fatal("the move did not stop at the deadline")
	}
	assert.True(t, hasDeadline)
	assert.ErrorIs(t, seen, context.DeadlineExceeded, "ended by the deadline, not by the client")
}

// failingWriter is a response whose connection is broken.
type failingWriter struct{ http.ResponseWriter }

var errBroken = errors.New("write: broken pipe")

func (failingWriter) Write([]byte) (int, error) { return 0, errBroken }

func TestMovesOutliveTheConnection_AWriteToAGoneClientIsDropped(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	var n int
	var err error
	MovesOutliveTheConnection(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		cancel() // the client goes
		n, err = w.Write([]byte("answer"))
	})).ServeHTTP(failingWriter{httptest.NewRecorder()}, httptest.NewRequestWithContext(ctx, http.MethodPost, "/x", nil))

	require.NoError(t, err, "respond would panic on this error, after the commit")
	assert.Equal(t, len("answer"), n)
}

func TestMovesOutliveTheConnection_AWriteToAClientThatIsStillThereFailsAsBefore(t *testing.T) {
	var err error
	MovesOutliveTheConnection(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, err = w.Write([]byte("answer"))
	})).ServeHTTP(failingWriter{httptest.NewRecorder()}, httptest.NewRequestWithContext(t.Context(), http.MethodPost, "/x", nil))

	assert.ErrorIs(t, err, errBroken)
}

func TestMovesOutliveTheConnection_TheWriterStillFlushesAndUnwraps(t *testing.T) {
	rec := httptest.NewRecorder()
	var flusher, unwrapper bool
	var under http.ResponseWriter
	MovesOutliveTheConnection(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		var f http.Flusher
		f, flusher = w.(http.Flusher)
		if flusher {
			f.Flush()
		}
		var u interface{ Unwrap() http.ResponseWriter }
		u, unwrapper = w.(interface{ Unwrap() http.ResponseWriter })
		if unwrapper {
			under = u.Unwrap()
		}
	})).ServeHTTP(rec, httptest.NewRequestWithContext(t.Context(), http.MethodPost, "/x", nil))
	require.True(t, flusher, "a compressing writer above this one needs to flush")
	assert.True(t, rec.Flushed)
	require.True(t, unwrapper, "and a ResponseController can reach the connection underneath")
	assert.Same(t, rec, under)
}
