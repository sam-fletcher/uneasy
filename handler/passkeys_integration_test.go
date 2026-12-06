//go:build integration

// handler/passkeys_integration_test.go — the passkey routes end to end:
// signup, adding a passkey, login, list and remove, against the real library
// and database, with a software passkey (passkey_authenticator_integration_test.go)
// standing in for the phone. Covers a replayed and an expired challenge, a
// ceremony finished on the wrong route or by the wrong account, a bad
// signature, a counter that goes backwards, and the rule that an account with
// no password keeps its last passkey.

package handler

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"sync"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"uneasy/db"
	dbgen "uneasy/db/gen"
	appMiddleware "uneasy/middleware"
)

type passkeyHarness struct {
	t    *testing.T
	pool *pgxpool.Pool
	q    *dbgen.Queries
	srv  *httptest.Server
}

// newPasskeyHarness serves the account, session and passkey routes the way
// cmd/server mounts them, behind EnsureSession, so cookies set by one request
// sign in the next.
func newPasskeyHarness(t *testing.T) *passkeyHarness {
	t.Helper()
	pool := openTestDB(t)
	store := db.NewStore(pool)
	require.NoError(t, SetWebAuthnOrigin("")) // dev: any localhost origin

	r := chi.NewRouter()
	r.Use(appMiddleware.EnsureSession(store.Q))
	r.Post("/api/accounts", CreateAccount(store))
	r.Get("/api/accounts/me", GetMe())
	r.Patch("/api/accounts/me", UpdateMe(store))
	r.Post("/api/sessions", CreateSession(store))
	r.Post("/api/password-resets", CreatePasswordReset(store))
	r.Post("/api/passkeys/signup/begin", BeginPasskeySignup(store))
	r.Post("/api/passkeys/signup/finish", FinishPasskeySignup(store))
	r.Post("/api/passkeys/login/begin", BeginPasskeyLogin())
	r.Post("/api/passkeys/login/finish", FinishPasskeyLogin(store))
	r.Post("/api/passkeys/register/begin", BeginPasskeyRegistration(store))
	r.Post("/api/passkeys/register/finish", FinishPasskeyRegistration(store))
	r.Get("/api/passkeys", ListPasskeys(store))
	r.Delete("/api/passkeys/{id}", DeletePasskey(store))

	srv := httptest.NewServer(r)
	t.Cleanup(srv.Close)
	// Each test gets a fresh in-memory store, so no ceremony leaks between them.
	ceremonies = newCeremonyStore()
	return &passkeyHarness{t: t, pool: pool, q: dbgen.New(pool), srv: srv}
}

// browser is one cookie jar: a device with its own login.
type browser struct {
	h      *passkeyHarness
	client *http.Client
}

func (h *passkeyHarness) browser() *browser {
	jar, err := cookiejar.New(nil)
	require.NoError(h.t, err)
	return &browser{h: h, client: &http.Client{Jar: jar}}
}

// do sends a JSON request from the test origin and returns the status and raw
// body.
func (b *browser) do(method, path string, body any) (int, []byte) {
	b.h.t.Helper()
	var rdr io.Reader
	if body != nil {
		buf, err := json.Marshal(body)
		require.NoError(b.h.t, err)
		rdr = bytes.NewReader(buf)
	}
	req, err := http.NewRequest(method, b.h.srv.URL+path, rdr)
	require.NoError(b.h.t, err)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Origin", testOrigin)
	res, err := b.client.Do(req)
	require.NoError(b.h.t, err)
	defer res.Body.Close()
	out, err := io.ReadAll(res.Body)
	require.NoError(b.h.t, err)
	return res.StatusCode, out
}

func (b *browser) errorOf(raw []byte) string {
	var e struct {
		Error string `json:"error"`
	}
	_ = json.Unmarshal(raw, &e)
	return e.Error
}

// me returns the signed-in account's id, or 0 when signed out.
func (b *browser) me() int64 {
	b.h.t.Helper()
	code, raw := b.do(http.MethodGet, "/api/accounts/me", nil)
	if code == http.StatusUnauthorized {
		return 0
	}
	require.Equal(b.h.t, http.StatusOK, code, string(raw))
	var acct struct {
		ID int64 `json:"id"`
	}
	require.NoError(b.h.t, json.Unmarshal(raw, &acct))
	return acct.ID
}

// signUp makes a passkey-only account named name, holding key, and leaves this
// browser signed in to it.
func (b *browser) signUp(name string, key *softPasskey) map[string]any {
	b.h.t.Helper()
	code, begin := b.do(http.MethodPost, "/api/passkeys/signup/begin", map[string]string{"username": name})
	require.Equal(b.h.t, http.StatusOK, code, string(begin))
	code, raw := b.do(http.MethodPost, "/api/passkeys/signup/finish", key.create(begin))
	require.Equal(b.h.t, http.StatusCreated, code, string(raw))
	var acct map[string]any
	require.NoError(b.h.t, json.Unmarshal(raw, &acct))
	return acct
}

// logIn runs a passkey login with key and returns the finish status and body.
func (b *browser) logIn(key *softPasskey) (int, []byte) {
	b.h.t.Helper()
	code, begin := b.do(http.MethodPost, "/api/passkeys/login/begin", nil)
	require.Equal(b.h.t, http.StatusOK, code, string(begin))
	return b.do(http.MethodPost, "/api/passkeys/login/finish", key.get(begin))
}

// addPasskey adds key to the signed-in account.
func (b *browser) addPasskey(key *softPasskey) int64 {
	b.h.t.Helper()
	code, begin := b.do(http.MethodPost, "/api/passkeys/register/begin", nil)
	require.Equal(b.h.t, http.StatusOK, code, string(begin))
	code, raw := b.do(http.MethodPost, "/api/passkeys/register/finish", key.create(begin))
	require.Equal(b.h.t, http.StatusCreated, code, string(raw))
	var pk struct {
		ID int64 `json:"id"`
	}
	require.NoError(b.h.t, json.Unmarshal(raw, &pk))
	return pk.ID
}

func (b *browser) passkeyIDs() []int64 {
	b.h.t.Helper()
	code, raw := b.do(http.MethodGet, "/api/passkeys", nil)
	require.Equal(b.h.t, http.StatusOK, code, string(raw))
	var out struct {
		Passkeys []struct {
			ID int64 `json:"id"`
		} `json:"passkeys"`
	}
	require.NoError(b.h.t, json.Unmarshal(raw, &out))
	ids := make([]int64, len(out.Passkeys))
	for i, p := range out.Passkeys {
		ids[i] = p.ID
	}
	return ids
}

// signUpWithPassword makes a password account on this browser.
func (b *browser) signUpWithPassword(name, password string) int64 {
	b.h.t.Helper()
	code, raw := b.do(http.MethodPost, "/api/accounts", map[string]string{"username": name, "password": password})
	require.Equal(b.h.t, http.StatusCreated, code, string(raw))
	return b.me()
}

// ── Sign up and log in ───────────────────────────────────────────────────────

func TestPasskeySignupThenLogin(t *testing.T) {
	h := newPasskeyHarness(t)
	key := newSoftPasskey(t)
	phone := h.browser()

	acct := phone.signUp("Ophelia", key)
	assert.Equal(t, "Ophelia", acct["username"])
	assert.Equal(t, false, acct["has_password"], "a passkey signup has no password")
	accountID := phone.me()
	require.NotZero(t, accountID, "signup leaves the browser signed in")

	stored, err := h.q.GetAccountByID(t.Context(), accountID)
	require.NoError(t, err)
	assert.Nil(t, stored.PasswordHash)
	assert.Equal(t, key.userHandle, stored.WebauthnUserHandle, "the account keeps the handle the passkey was made with")
	rows, err := h.q.ListPasskeysByAccount(t.Context(), accountID)
	require.NoError(t, err)
	require.Len(t, rows, 1)
	assert.Equal(t, key.credID, rows[0].CredentialID)
	assert.False(t, rows[0].LastUsedAt.Valid, "not used to log in yet")

	// The home-screen app: its own cookie jar, signed out, no name typed.
	homeScreen := h.browser()
	require.Zero(t, homeScreen.me())
	key.signCount = 0 // a synced passkey's counter stays at 0
	code, raw := homeScreen.logIn(key)
	require.Equal(t, http.StatusOK, code, string(raw))
	assert.Equal(t, accountID, homeScreen.me(), "the passkey names its own account")

	rows, err = h.q.ListPasskeysByAccount(t.Context(), accountID)
	require.NoError(t, err)
	assert.True(t, rows[0].LastUsedAt.Valid, "a login records when the passkey was used")
}

func TestPasskeySignupRefusesTakenName(t *testing.T) {
	h := newPasskeyHarness(t)
	h.browser().signUpWithPassword("Hamlet", "pw")

	b := h.browser()
	code, raw := b.do(http.MethodPost, "/api/passkeys/signup/begin", map[string]string{"username": "hamlet"})
	assert.Equal(t, http.StatusConflict, code, "a taken name is refused before the device is asked")
	assert.Equal(t, "username taken", b.errorOf(raw))

	code, raw = b.do(http.MethodPost, "/api/passkeys/signup/begin", map[string]string{"username": "  "})
	assert.Equal(t, http.StatusBadRequest, code, string(raw))
}

// Someone takes the name between begin and finish: the finish is refused and
// no account or passkey is left behind.
func TestPasskeySignupNameTakenMidCeremony(t *testing.T) {
	h := newPasskeyHarness(t)
	b := h.browser()
	code, begin := b.do(http.MethodPost, "/api/passkeys/signup/begin", map[string]string{"username": "Laertes"})
	require.Equal(t, http.StatusOK, code)

	other := h.browser()
	takerID := other.signUpWithPassword("Laertes", "pw")

	code, raw := b.do(http.MethodPost, "/api/passkeys/signup/finish", newSoftPasskey(t).create(begin))
	assert.Equal(t, http.StatusConflict, code, string(raw))
	assert.Zero(t, b.me(), "no session for a signup that failed")
	n, err := h.q.CountPasskeysByAccount(t.Context(), takerID)
	require.NoError(t, err)
	assert.Zero(t, n)
}

func TestPasswordLoginRefusesPasskeyOnlyAccount(t *testing.T) {
	h := newPasskeyHarness(t)
	h.browser().signUp("Gertrude", newSoftPasskey(t))

	b := h.browser()
	code, raw := b.do(
		http.MethodPost,
		"/api/sessions",
		map[string]string{"username": "Gertrude", "password": "anything"},
	)
	assert.Equal(t, http.StatusUnauthorized, code)
	assert.Contains(t, b.errorOf(raw), "no password")
	assert.Zero(t, b.me())
}

// The way back from a lost passkey: the operator's reset link sets a password
// on an account that never had one, and password login then works.
func TestResetLinkGivesPasskeyOnlyAccountAPassword(t *testing.T) {
	h := newPasskeyHarness(t)
	phone := h.browser()
	phone.signUp("Polonius", newSoftPasskey(t))
	accountID := phone.me()

	raw := "reset-" + randSuffix()
	_, err := h.q.InsertPasswordResetToken(t.Context(), dbgen.InsertPasswordResetTokenParams{
		TokenHash: hashResetToken(raw),
		AccountID: accountID,
		ExpiresAt: pgtype.Timestamptz{Time: time.Now().Add(time.Hour), Valid: true},
	})
	require.NoError(t, err)

	laptop := h.browser()
	code, body := laptop.do(
		http.MethodPost,
		"/api/password-resets",
		map[string]string{"token": raw, "new_password": "arras"},
	)
	require.Equal(t, http.StatusOK, code, string(body))
	code, body = laptop.do(
		http.MethodPost,
		"/api/sessions",
		map[string]string{"username": "Polonius", "password": "arras"},
	)
	require.Equal(t, http.StatusOK, code, string(body))
	assert.Equal(t, accountID, laptop.me())
}

// ── Challenges are single-use and expire ─────────────────────────────────────

func TestPasskeyLoginReplayIsRefused(t *testing.T) {
	h := newPasskeyHarness(t)
	key := newSoftPasskey(t)
	h.browser().signUp("Rosencrantz", key)

	b := h.browser()
	code, begin := b.do(http.MethodPost, "/api/passkeys/login/begin", nil)
	require.Equal(t, http.StatusOK, code)
	signed := key.get(begin)
	code, raw := b.do(http.MethodPost, "/api/passkeys/login/finish", signed)
	require.Equal(t, http.StatusOK, code, string(raw))

	// The same signed response again, from a fresh browser (as a thief would).
	thief := h.browser()
	code, raw = thief.do(http.MethodPost, "/api/passkeys/login/finish", signed)
	assert.Equal(t, http.StatusBadRequest, code)
	assert.Equal(t, ceremonyGoneMsg, thief.errorOf(raw))
	assert.Zero(t, thief.me(), "a replayed login opens no session")
}

// A device that answers a signup with a passkey another account already holds
// is refused like the same case when adding one, and makes no account.
func TestPasskeySignupWithASavedPasskeyIsRefused(t *testing.T) {
	h := newPasskeyHarness(t)
	key := newSoftPasskey(t)
	h.browser().signUp("Reynaldo", key)

	b := h.browser()
	code, begin := b.do(http.MethodPost, "/api/passkeys/signup/begin", map[string]string{"username": "Osric"})
	require.Equal(t, http.StatusOK, code)
	code, raw := b.do(http.MethodPost, "/api/passkeys/signup/finish", key.create(begin))
	assert.Equal(t, http.StatusConflict, code, string(raw))
	assert.Equal(t, passkeyTakenMsg, b.errorOf(raw))
	assert.Zero(t, b.me())
	_, err := h.q.GetAccountByUsername(t.Context(), "Osric")
	assert.Error(t, err, "no account is made")
}

func TestPasskeySignupReplayIsRefused(t *testing.T) {
	h := newPasskeyHarness(t)
	b := h.browser()
	code, begin := b.do(http.MethodPost, "/api/passkeys/signup/begin", map[string]string{"username": "Guildenstern"})
	require.Equal(t, http.StatusOK, code)
	made := newSoftPasskey(t).create(begin)
	code, raw := b.do(http.MethodPost, "/api/passkeys/signup/finish", made)
	require.Equal(t, http.StatusCreated, code, string(raw))

	again := h.browser()
	code, raw = again.do(http.MethodPost, "/api/passkeys/signup/finish", made)
	assert.Equal(t, http.StatusBadRequest, code)
	assert.Equal(t, ceremonyGoneMsg, again.errorOf(raw))
}

func TestPasskeyExpiredChallengeIsRefused(t *testing.T) {
	h := newPasskeyHarness(t)
	key := newSoftPasskey(t)
	h.browser().signUp("Yorick", key)

	b := h.browser()
	code, begin := b.do(http.MethodPost, "/api/passkeys/login/begin", nil)
	require.Equal(t, http.StatusOK, code)
	// The player walked away from the Face ID sheet.
	ceremonies.now = func() time.Time { return time.Now().Add(ceremonyTTL + time.Second) }
	code, raw := b.do(http.MethodPost, "/api/passkeys/login/finish", key.get(begin))
	assert.Equal(t, http.StatusBadRequest, code)
	assert.Equal(t, ceremonyGoneMsg, b.errorOf(raw))
	assert.Zero(t, b.me())

	// Signup expires the same way, and leaves no account behind.
	ceremonies.now = time.Now
	code, begin = b.do(http.MethodPost, "/api/passkeys/signup/begin", map[string]string{"username": "Osric"})
	require.Equal(t, http.StatusOK, code)
	ceremonies.now = func() time.Time { return time.Now().Add(ceremonyTTL + time.Second) }
	code, _ = b.do(http.MethodPost, "/api/passkeys/signup/finish", newSoftPasskey(t).create(begin))
	assert.Equal(t, http.StatusBadRequest, code)
	_, err := h.q.GetAccountByUsername(t.Context(), "Osric")
	assert.Error(t, err, "an expired signup makes no account")
}

// A challenge begun for one ceremony can't be finished on another's route:
// a signup's can't add a passkey to whoever is signed in.
func TestPasskeyCeremonyCantCrossRoutes(t *testing.T) {
	h := newPasskeyHarness(t)
	b := h.browser()
	b.signUpWithPassword("Fortinbras", "pw")

	code, begin := b.do(http.MethodPost, "/api/passkeys/signup/begin", map[string]string{"username": "Marcellus"})
	require.Equal(t, http.StatusOK, code)
	code, raw := b.do(http.MethodPost, "/api/passkeys/register/finish", newSoftPasskey(t).create(begin))
	assert.Equal(t, http.StatusBadRequest, code, string(raw))
	assert.Empty(t, b.passkeyIDs())
}

// ── Adding a passkey to an account ───────────────────────────────────────────

func TestPasskeyAddedToPasswordAccountLogsIn(t *testing.T) {
	h := newPasskeyHarness(t)
	laptop := h.browser()
	accountID := laptop.signUpWithPassword("Horatio", "pw")

	key := newSoftPasskey(t)
	laptop.addPasskey(key)
	require.Len(t, laptop.passkeyIDs(), 1)

	phone := h.browser()
	code, raw := phone.logIn(key)
	require.Equal(t, http.StatusOK, code, string(raw))
	assert.Equal(t, accountID, phone.me())

	// A second passkey (another device) shares the account's user handle.
	second := newSoftPasskey(t)
	laptop.addPasskey(second)
	assert.Equal(t, key.userHandle, second.userHandle)
	code, raw = h.browser().logIn(second)
	require.Equal(t, http.StatusOK, code, string(raw))
}

func TestPasskeyRegistrationNeedsSignIn(t *testing.T) {
	h := newPasskeyHarness(t)
	b := h.browser()
	code, _ := b.do(http.MethodPost, "/api/passkeys/register/begin", nil)
	assert.Equal(t, http.StatusUnauthorized, code)
	code, _ = b.do(http.MethodGet, "/api/passkeys", nil)
	assert.Equal(t, http.StatusUnauthorized, code)
}

// A ceremony begun by one account can't be finished by another: on a shared
// device where the players switched mid-ceremony, the new passkey must not land
// on the account that happens to be signed in at the finish. finishRegistration's
// account check is the only guard: the library is handed the ceremony's own
// user handle.
func TestPasskeyRegistrationFinishedByAnotherAccount(t *testing.T) {
	h := newPasskeyHarness(t)
	alice := h.browser()
	alice.signUpWithPassword("Alice", "pw")
	code, begin := alice.do(http.MethodPost, "/api/passkeys/register/begin", nil)
	require.Equal(t, http.StatusOK, code)

	bob := h.browser()
	bob.signUpWithPassword("Bob", "pw")
	code, raw := bob.do(http.MethodPost, "/api/passkeys/register/finish", newSoftPasskey(t).create(begin))
	assert.Equal(t, http.StatusBadRequest, code, string(raw))
	assert.Empty(t, bob.passkeyIDs())
	assert.Empty(t, alice.passkeyIDs())
}

// ── Logins that must fail ────────────────────────────────────────────────────

func TestPasskeyLoginBadSignatureIsRefused(t *testing.T) {
	h := newPasskeyHarness(t)
	key := newSoftPasskey(t)
	h.browser().signUp("Claudius", key)

	b := h.browser()
	code, begin := b.do(http.MethodPost, "/api/passkeys/login/begin", nil)
	require.Equal(t, http.StatusOK, code)
	// Sign with a different key under the same credential id and handle.
	forger := newSoftPasskey(t)
	forger.credID, forger.userHandle = key.credID, key.userHandle
	code, raw := b.do(http.MethodPost, "/api/passkeys/login/finish", forger.get(begin))
	assert.Equal(t, http.StatusUnauthorized, code, string(raw))
	assert.Zero(t, b.me())
}

func TestPasskeyLoginRemovedPasskeyIsRefused(t *testing.T) {
	h := newPasskeyHarness(t)
	b := h.browser()
	b.signUpWithPassword("Reynaldo", "pw")
	key := newSoftPasskey(t)
	id := b.addPasskey(key)
	code, _ := b.do(http.MethodDelete, "/api/passkeys/"+itoa(id), nil)
	require.Equal(t, http.StatusNoContent, code)

	other := h.browser()
	code, raw := other.logIn(key)
	assert.Equal(t, http.StatusUnauthorized, code)
	assert.Contains(t, other.errorOf(raw), "removed")
}

// A hardware key's counter only goes up; one that goes backwards looks like a
// copied key. An account with a password refuses the login, since its player
// has another way in.
func TestPasskeyLoginCounterGoingBackwardsIsRefused(t *testing.T) {
	h := newPasskeyHarness(t)
	key := newSoftPasskey(t)
	owner := h.browser()
	owner.signUpWithPassword("Voltemand", "pw")
	owner.addPasskey(key)

	key.signCount = 5
	code, raw := h.browser().logIn(key)
	require.Equal(t, http.StatusOK, code, string(raw))

	key.signCount = 3
	b := h.browser()
	code, raw = b.logIn(key)
	assert.Equal(t, http.StatusUnauthorized, code)
	assert.Contains(t, b.errorOf(raw), "safety check")
	assert.Zero(t, b.me())
}

// An account with no password is let in on the same warning (and the server
// logs it): refusing would leave a faulty counter needing an operator reset.
// The stored counter keeps its high mark, so the next backwards step warns
// again.
func TestPasskeyLoginCounterGoingBackwardsLetsPasswordlessIn(t *testing.T) {
	h := newPasskeyHarness(t)
	key := newSoftPasskey(t)
	acct := h.browser().signUp("Cornelius", key)

	key.signCount = 5
	code, raw := h.browser().logIn(key)
	require.Equal(t, http.StatusOK, code, string(raw))

	key.signCount = 3
	b := h.browser()
	code, raw = b.logIn(key)
	assert.Equal(t, http.StatusOK, code, string(raw))
	assert.NotZero(t, b.me())
	rows, err := h.q.ListPasskeysByAccount(t.Context(), int64(acct["id"].(float64)))
	require.NoError(t, err)
	require.Len(t, rows, 1)
	assert.Equal(t, int64(5), rows[0].SignCount)
}

// ── User verification ────────────────────────────────────────────────────────
//
// A passkey alone is the whole credential for an account with no password, so
// the device must have checked its owner (Face ID, a fingerprint or the device
// PIN), not only seen a tap. A device that didn't is refused, both making a
// passkey and logging in.

func TestPasskeySignupWithoutUserVerificationIsRefused(t *testing.T) {
	h := newPasskeyHarness(t)
	key := newSoftPasskey(t)
	key.skipUV = true
	b := h.browser()
	code, begin := b.do(http.MethodPost, "/api/passkeys/signup/begin", map[string]string{"username": "Barnardo"})
	require.Equal(t, http.StatusOK, code)
	code, raw := b.do(http.MethodPost, "/api/passkeys/signup/finish", key.create(begin))
	assert.Equal(t, http.StatusBadRequest, code, string(raw))
	assert.Zero(t, b.me())
	_, err := h.q.GetAccountByUsername(t.Context(), "Barnardo")
	assert.Error(t, err, "no account is made")
}

func TestPasskeyLoginWithoutUserVerificationIsRefused(t *testing.T) {
	h := newPasskeyHarness(t)
	key := newSoftPasskey(t)
	h.browser().signUp("Francisco", key)

	key.skipUV = true
	b := h.browser()
	code, raw := b.logIn(key)
	assert.Equal(t, http.StatusUnauthorized, code, string(raw))
	assert.Zero(t, b.me())
}

// ── A flood of begins ────────────────────────────────────────────────────────

// A signed-in account holds one pending "add a passkey" ceremony: each begin
// replaces the last, so looping register/begin can't fill the store every
// player's login shares.
func TestPasskeyRegisterBeginReplacesTheLast(t *testing.T) {
	h := newPasskeyHarness(t)
	alice := h.browser()
	alice.signUpWithPassword("Alice", "pw")
	var begins [][]byte
	for range 5 {
		code, begin := alice.do(http.MethodPost, "/api/passkeys/register/begin", nil)
		require.Equal(t, http.StatusOK, code, string(begin))
		begins = append(begins, begin)
	}
	assert.Equal(t, 1, ceremonies.pending())

	code, raw := alice.do(http.MethodPost, "/api/passkeys/register/finish", newSoftPasskey(t).create(begins[0]))
	assert.Equal(t, http.StatusBadRequest, code, string(raw))
	assert.Equal(t, ceremonyGoneMsg, alice.errorOf(raw))
	code, raw = alice.do(http.MethodPost, "/api/passkeys/register/finish", newSoftPasskey(t).create(begins[4]))
	assert.Equal(t, http.StatusCreated, code, string(raw))
}

// A full store drops its oldest ceremony rather than refusing a begin, so a
// flood of begins from many addresses can't lock a passkey-only player out.
func TestPasskeyLoginSurvivesAFullStore(t *testing.T) {
	h := newPasskeyHarness(t)
	key := newSoftPasskey(t)
	h.browser().signUp("Horatio", key)

	ceremonies.max = 3
	flooder := h.browser()
	for i := range 5 {
		code, raw := flooder.do(http.MethodPost, "/api/passkeys/signup/begin",
			map[string]string{"username": "Flood" + itoa(int64(i))})
		require.Equal(t, http.StatusOK, code, string(raw))
	}
	b := h.browser()
	code, raw := b.logIn(key)
	assert.Equal(t, http.StatusOK, code, string(raw))
	assert.NotZero(t, b.me())
}

// ── Removing passkeys ────────────────────────────────────────────────────────

func TestPasskeyOnlyAccountKeepsItsLastPasskey(t *testing.T) {
	h := newPasskeyHarness(t)
	b := h.browser()
	b.signUp("Cornelius", newSoftPasskey(t))
	ids := b.passkeyIDs()
	require.Len(t, ids, 1)

	code, raw := b.do(http.MethodDelete, "/api/passkeys/"+itoa(ids[0]), nil)
	assert.Equal(t, http.StatusConflict, code)
	assert.Contains(t, b.errorOf(raw), "only way to log in")
	assert.Len(t, b.passkeyIDs(), 1, "the refused removal left it in place")

	// With a second passkey, either one can go, but not both.
	second := b.addPasskey(newSoftPasskey(t))
	code, _ = b.do(http.MethodDelete, "/api/passkeys/"+itoa(ids[0]), nil)
	assert.Equal(t, http.StatusNoContent, code)
	code, _ = b.do(http.MethodDelete, "/api/passkeys/"+itoa(second), nil)
	assert.Equal(t, http.StatusConflict, code)

	// Once the account has a password, the last passkey can go.
	code, raw = b.do(http.MethodPatch, "/api/accounts/me", map[string]string{"password": "elsinore"})
	require.Equal(t, http.StatusOK, code, string(raw))
	code, _ = b.do(http.MethodDelete, "/api/passkeys/"+itoa(second), nil)
	assert.Equal(t, http.StatusNoContent, code)
	assert.Empty(t, b.passkeyIDs())
}

func TestPasskeyRemovalIsScopedToOwner(t *testing.T) {
	h := newPasskeyHarness(t)
	owner := h.browser()
	owner.signUpWithPassword("Bernardo", "pw")
	id := owner.addPasskey(newSoftPasskey(t))

	other := h.browser()
	other.signUpWithPassword("Francisco", "pw")
	code, _ := other.do(http.MethodDelete, "/api/passkeys/"+itoa(id), nil)
	assert.Equal(t, http.StatusNotFound, code, "another player's passkey can't be removed")
	assert.Len(t, owner.passkeyIDs(), 1)
}

// Two removals at once on a password-less account with two passkeys: the
// account lock makes one wait for the other, so exactly one succeeds and the
// account keeps a way in.
func TestPasskeyConcurrentRemovalsKeepOne(t *testing.T) {
	h := newPasskeyHarness(t)
	b := h.browser()
	b.signUp("Priam", newSoftPasskey(t))
	b.addPasskey(newSoftPasskey(t))
	ids := b.passkeyIDs()
	require.Len(t, ids, 2)

	codes := make([]int, 2)
	var wg sync.WaitGroup
	for i, id := range ids {
		wg.Go(func() {
			codes[i], _ = b.do(http.MethodDelete, "/api/passkeys/"+itoa(id), nil)
		})
	}
	wg.Wait()
	assert.ElementsMatch(t, []int{http.StatusNoContent, http.StatusConflict}, codes)
	assert.Len(t, b.passkeyIDs(), 1)
}
