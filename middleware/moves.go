package middleware

import (
	"context"
	"net/http"
)

// MovesOutliveTheConnection lets every request that writes run to its end when the client's
// connection goes. A move is several steps (save the choice, close the plan, resolve the roll,
// tell the table), and a player's phone that drops between two of them used to leave the rest
// failing on a cancelled context: a duel done but never closed, a roll created and never
// resolved, a festivity left paused on a duel that was over. Patching each step to outlive
// its request (context.WithoutCancel) left the next one; this does it where every request
// comes in.
//
// For any method but GET, HEAD and OPTIONS the request carries a context that keeps its values
// but is no longer cancelled by the client going away. It still ends where the next
// middleware ends it: put this before the request timeout, so the deadline is set on the
// detached context and a slow move stops at the usual limit. Reads keep the client's own
// context: nobody is waiting for what they would have read.
//
// What it does not do: carry a move past the server stopping, or past the deadline. A move whose
// steps are not one transaction can still be left half done there.
//
// The response is written to a client that may be gone, so writes that fail after the
// client left are dropped. Handlers write their answer with respond, which panics on a write
// error, and a panic after the commit would skip whatever the handler still had to do.
func MovesOutliveTheConnection(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.Method {
		case http.MethodGet, http.MethodHead, http.MethodOptions:
			next.ServeHTTP(w, r)
			return
		}
		client := r.Context()
		next.ServeHTTP(&goneClientWriter{ResponseWriter: w, client: client},
			r.WithContext(context.WithoutCancel(client)))
	})
}

// goneClientWriter drops a failed write once the client's own context is cancelled: there is no one
// to tell. A failed write to a client that is still there is returned as it always was.
type goneClientWriter struct {
	http.ResponseWriter

	client context.Context
}

func (g *goneClientWriter) Write(p []byte) (int, error) {
	n, err := g.ResponseWriter.Write(p)
	if err != nil && g.client.Err() != nil {
		return len(p), nil //nolint:nilerr // nobody is left to tell: see the type's comment
	}
	return n, err
}

// Flush passes through, so a compressing writer above this one can flush.
func (g *goneClientWriter) Flush() {
	if f, ok := g.ResponseWriter.(http.Flusher); ok {
		f.Flush()
	}
}

// Unwrap lets http.ResponseController reach the connection underneath.
func (g *goneClientWriter) Unwrap() http.ResponseWriter { return g.ResponseWriter }
