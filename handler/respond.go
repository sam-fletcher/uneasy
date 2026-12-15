package handler

// respond.go — shared JSON response helpers used by all handlers.

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"

	chimiddleware "github.com/go-chi/chi/v5/middleware"
)

// loggerKey is a context key for storing the request logger.
type loggerKey struct{}

// loggerFromContext extracts the logger from the request context.
// If the logger is not present, returns a default logger.
func loggerFromContext(ctx context.Context) *slog.Logger {
	if logger, ok := ctx.Value(loggerKey{}).(*slog.Logger); ok {
		return logger
	}
	return slog.Default()
}

// LoggerMiddleware returns middleware that injects the logger into the request context.
//
// The logger carries the trusted client IP resolved upstream by the router's
// ClientIPFrom* middleware. That used to reach logs for free, back when
// chimiddleware.RealIP rewrote r.RemoteAddr in place; resolving the IP into
// the context instead is what makes RealIP's spoofing hole avoidable, so the
// value is threaded here deliberately rather than read off the request.
// It is also how the deployment's proxy trust model gets verified in practice:
// if these lines show a Railway edge address instead of real client IPs, the
// router is trusting the wrong X-Forwarded-For entry.
func LoggerMiddleware(logger *slog.Logger) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			reqLogger := logger
			if ip := chimiddleware.GetClientIP(r.Context()); ip != "" {
				reqLogger = logger.With("client_ip", ip)
			}
			ctx := context.WithValue(r.Context(), loggerKey{}, reqLogger)
			next.ServeHTTP(w, r.WithContext(ctx))
		})
	}
}

// respond writes a JSON response with the given status code.
func respond(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	if err := json.NewEncoder(w).Encode(v); err != nil {
		panic("failed to write JSON response: " + err.Error()) // should never happen
	}
}

// respondErr writes a JSON error response: {"error": "message"}.
func respondErr(w http.ResponseWriter, status int, msg string) {
	respond(w, status, map[string]string{"error": msg})
}

// httpError carries an HTTP status alongside an error message. Handler-internal
// functions (validators, multi-write closures inside InTx) return *httpError
// when they have a user-facing error code in mind; the handler unwraps via
// respondHTTPErr at the boundary.
//
// Anything that does NOT implement httpError gets mapped to 500 by
// respondHTTPErr — typed errors are opt-in.
type httpError struct {
	Status int
	Msg    string
}

func (e *httpError) Error() string { return e.Msg }

// httpErr constructs a *httpError. Use this anywhere you want to propagate
// both a status code and a message back to the handler boundary.
func httpErr(status int, msg string) *httpError {
	return &httpError{Status: status, Msg: msg}
}

// logFailure logs why a request is answering 500. A cancelled request (the player
// closed the tab or moved on) fails whatever query it was running, and is nothing
// to look into, so it logs at debug.
func logFailure(ctx context.Context, msg string, err error, attrs ...any) {
	level := slog.LevelError
	if errors.Is(err, context.Canceled) {
		level = slog.LevelDebug
	}
	loggerFromContext(ctx).Log(ctx, level, msg, append([]any{"err", err}, attrs...)...)
}

// respondHTTPErr writes the response from err. If err (or anything in its
// chain via errors.As) is a *httpError, the status and message come from it;
// otherwise the response is 500 with err.Error() as the message.
func respondHTTPErr(w http.ResponseWriter, r *http.Request, err error) {
	if he, ok := errors.AsType[*httpError](err); ok {
		respondErr(w, he.Status, he.Msg)
		return
	}
	logFailure(r.Context(), "internal handler error", err)
	respondErr(w, http.StatusInternalServerError, err.Error())
}

// respondInternalErr writes a 500 response with both a user-facing message
// and the underlying error's text, and logs the full error server-side.
// Use at sites that previously swallowed the cause:
//
//	if _, err := q.CreatePlan(...); err != nil {
//	    respondInternalErr(w, r, "could not create plan", err)
//	    return
//	}
//
// Response body: {"error": "could not create plan: <err.Error()>"}
// Server log: level=ERROR msg="could not create plan" err=<err.Error()>
//
// For 4xx errors (validation, conflict, etc.) keep using respondErr — the
// caller-facing message is the whole point and there is no err to log.
func respondInternalErr(w http.ResponseWriter, r *http.Request, msg string, err error) {
	logFailure(r.Context(), msg, err)
	respondErr(w, http.StatusInternalServerError, msg+": "+err.Error())
}
