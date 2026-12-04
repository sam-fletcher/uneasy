package main

import (
	"fmt"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"

	"uneasy/db"
	"uneasy/hub"
)

// Every route that checks a credential, or holds a passkey challenge in
// memory, sits behind the credential limiter: past credentialRateLimit
// requests a minute from one address, the next is refused with 429 before
// its handler runs. Each route gets its own address, so the shared bucket
// doesn't carry over between them. The bodies are deliberately unreadable, so
// no handler gets as far as the (absent) database.
func TestCredentialRoutesAreRateLimited(t *testing.T) {
	t.Setenv("UNEASY_DEV", "")
	r := setupRouter(slog.Default(), &db.Store{}, hub.NewManager(), false, false, "", "", "", "", "")

	for i, path := range []string{
		"/api/accounts",
		"/api/sessions",
		"/api/reset-requests",
		"/api/password-resets",
		"/api/passkeys/signup/begin",
		"/api/passkeys/login/begin",
		"/api/passkeys/register/begin",
	} {
		addr := fmt.Sprintf("192.0.2.%d:1234", i+1)
		for n := 1; n <= credentialRateLimit+1; n++ {
			req := httptest.NewRequest(http.MethodPost, path, strings.NewReader("not json"))
			req.RemoteAddr = addr
			w := httptest.NewRecorder()
			r.ServeHTTP(w, req)
			if n <= credentialRateLimit {
				assert.NotEqual(t, http.StatusTooManyRequests, w.Code, "%s request %d", path, n)
			} else {
				assert.Equal(t, http.StatusTooManyRequests, w.Code, "%s past the limit", path)
			}
		}
	}
}
