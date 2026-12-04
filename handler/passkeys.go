package handler

// Passkeys (WebAuthn), alongside name-and-password accounts (owner,
// 2026-12-03). A passkey is a key pair the player's device makes and keeps:
// the private half never leaves the device, and the server stores only the
// public half, the id the device gave it, and a few counters (migration 067).
// Face ID or a fingerprint is checked on the device; the server only ever
// learns that it passed. Nothing biometric reaches this code.
//
// Every ceremony is two requests. "begin" hands the browser a random
// challenge and the options for navigator.credentials.create or .get; the
// browser asks the device, and "finish" posts what the device signed. The
// server keeps each challenge in memory (ceremonyStore) until its finish
// arrives or it expires, and a challenge is used once only.
//
// Three ceremonies, kept on separate routes so one can't be finished as
// another:
//
//	signup    no session: a name and a new passkey make a new account with no
//	          password, and log it in.
//	register  signed in: add a passkey to the account.
//	login     no session and no name: the device offers the Uneasy passkeys it
//	          holds, and the one picked names its account by its user handle.

import (
	"bytes"
	"container/list"
	"crypto/rand"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"strconv"
	"sync"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/go-webauthn/webauthn/protocol"
	"github.com/go-webauthn/webauthn/webauthn"
	"github.com/jackc/pgx/v5"

	"uneasy/db"
	dbgen "uneasy/db/gen"
	appMiddleware "uneasy/middleware"
)

const (
	// ceremonyTTL is how long a begun ceremony waits for its finish. It is
	// also the timeout the browser is given, so the device's sheet and the
	// server's challenge give up together.
	ceremonyTTL = 5 * time.Minute

	// maxPendingCeremonies bounds the in-memory store. Every begin route is
	// rate-limited per IP (per /64 for IPv6), and an account holds at most one
	// pending register ceremony, but a flood from many addresses can still
	// outrun any cap. So a full store never refuses a begin: it drops its
	// oldest ceremony instead. A flood can then only cut short ceremonies older
	// than the last maxPendingCeremonies begins. A player's own ceremony lasts
	// while their Face ID sheet is up, a few seconds, and pushing it out would
	// take thousands of begins in those seconds. A full store is a few MB
	// (TestCeremonyStoreMemory measures it).
	maxPendingCeremonies = 5000

	// userHandleBytes is the size of the random per-account WebAuthn user
	// handle. The spec's maximum, which the library recommends.
	userHandleBytes = 64

	// rpDisplayName is the name the device shows beside the passkey.
	rpDisplayName = "Uneasy"

	// Constraint names a lost race surfaces as.
	accountsUsernameIndex   = "accounts_username_lower"
	passkeysCredentialIDKey = "passkeys_credential_id_key"
)

// ── Relying party ────────────────────────────────────────────────────────────
//
// The relying party is WebAuthn's word for the site. Its id is the host the
// passkeys are bound to: a passkey made on uneasy.up.railway.app works only
// there (DECISIONS "Passkeys are bound to uneasy.up.railway.app").

// webauthnRP is the production relying party, built from PUBLIC_ORIGIN. Nil in
// dev, where rpFor builds one per request for whichever localhost port the
// page came from (Vite on :5173, the dev server on :8080, a worktree's own).
var webauthnRP *webauthn.WebAuthn

// SetWebAuthnOrigin configures the relying party from PUBLIC_ORIGIN. Call once
// from main.go before serving requests; an empty origin leaves dev behaviour.
func SetWebAuthnOrigin(publicOrigin string) error {
	if publicOrigin == "" {
		webauthnRP = nil
		return nil
	}
	u, err := url.Parse(publicOrigin)
	if err != nil {
		return err
	}
	rp, err := newRelyingParty(u.Hostname(), publicOrigin)
	if err != nil {
		return err
	}
	webauthnRP = rp
	return nil
}

func newRelyingParty(rpID, origin string) (*webauthn.WebAuthn, error) {
	timeout := webauthn.TimeoutConfig{Timeout: ceremonyTTL, TimeoutUVD: ceremonyTTL}
	return webauthn.New(&webauthn.Config{
		RPID:          rpID,
		RPDisplayName: rpDisplayName,
		RPOrigins:     []string{origin},
		// No attestation: we don't vet which make of device a player uses, and
		// asking for it adds a prompt on some platforms.
		AttestationPreference: protocol.PreferNoAttestation,
		Timeouts:              webauthn.TimeoutsConfig{Login: timeout, Registration: timeout},
	})
}

// errNoRelyingParty is a dev request from a page that isn't on localhost, so
// no relying party fits it. Production never returns it.
var errNoRelyingParty = errors.New("passkeys need the page to be served from localhost in dev")

// rpFor returns the relying party for r: the configured one in production,
// or in dev one for the request's own localhost origin. WebAuthn refuses an
// IP address as a relying-party id, so dev must be opened as localhost, not
// 127.0.0.1.
func rpFor(r *http.Request) (*webauthn.WebAuthn, error) {
	if webauthnRP != nil {
		return webauthnRP, nil
	}
	origin := r.Header.Get("Origin")
	u, err := url.Parse(origin)
	if err != nil || origin == "" || u.Hostname() != "localhost" {
		return nil, errNoRelyingParty
	}
	return newRelyingParty("localhost", origin)
}

// relyingParty is rpFor for a handler: on failure it answers 400 itself and
// returns ok=false.
func relyingParty(w http.ResponseWriter, r *http.Request) (*webauthn.WebAuthn, bool) {
	rp, err := rpFor(r)
	if err != nil {
		respondErr(w, http.StatusBadRequest, err.Error())
		return nil, false
	}
	return rp, true
}

// ── Ceremony store ───────────────────────────────────────────────────────────

type ceremonyKind int

const (
	ceremonySignup ceremonyKind = iota + 1
	ceremonyRegister
	ceremonyLogin
)

// ceremony is one begun-but-unfinished passkey exchange.
type ceremony struct {
	kind    ceremonyKind
	session webauthn.SessionData
	expires time.Time
	// username is the name a signup asked for; checked free at begin and
	// again, by the unique index, when the account is made.
	username string
	// accountID is the signed-in account a register ceremony adds to. Finish
	// must come from the same account.
	accountID int64
}

// ceremonyStore holds begun ceremonies in memory, keyed by challenge. Memory,
// not the database: there is exactly one app instance (DECISIONS "Exactly one
// app instance"), and a begin is unauthenticated, so a table here would let
// anyone who loads the page wake the database (DECISIONS "Nothing a checker
// or crawler hits may touch the database"). A deploy drops the ceremonies in
// flight; their finish then answers "start again", and the player taps again.
type ceremonyStore struct {
	mu sync.Mutex
	// queue holds the pending ceremonies, oldest first. Every ceremony lives
	// ceremonyTTL, so oldest first is also soonest to expire, and both the
	// expiry sweep and a full store's eviction work from the front.
	queue       *list.List // of *ceremony
	byChallenge map[string]*list.Element
	// registerOf is each account's pending register ceremony. An account has
	// at most one: a new begin replaces it, so a signed-in account looping
	// register/begin holds one entry, not thousands.
	registerOf map[int64]*list.Element
	max        int
	now        func() time.Time
}

func newCeremonyStore() *ceremonyStore {
	return &ceremonyStore{
		queue:       list.New(),
		byChallenge: map[string]*list.Element{},
		registerOf:  map[int64]*list.Element{},
		max:         maxPendingCeremonies,
		now:         time.Now,
	}
}

// ceremonies is the process's store. Tests swap its clock to expire one, and
// shrink its cap to fill it.
var ceremonies = newCeremonyStore()

// put stores c under its challenge. It first drops the ceremonies that have
// expired and, for a register ceremony, the account's previous one; then, if
// the store is still full, its oldest.
func (s *ceremonyStore) put(c ceremony) {
	s.mu.Lock()
	defer s.mu.Unlock()
	now := s.now()
	for e := s.queue.Front(); e != nil && !now.Before(ceremonyAt(e).expires); e = s.queue.Front() {
		s.remove(e)
	}
	if c.kind == ceremonyRegister {
		if old, ok := s.registerOf[c.accountID]; ok {
			s.remove(old)
		}
	}
	for s.queue.Len() >= s.max {
		s.remove(s.queue.Front())
	}
	c.expires = now.Add(ceremonyTTL)
	e := s.queue.PushBack(&c)
	s.byChallenge[c.session.Challenge] = e
	if c.kind == ceremonyRegister {
		s.registerOf[c.accountID] = e
	}
}

// ceremonyAt is the ceremony a queue element holds; the queue holds nothing
// else.
func ceremonyAt(e *list.Element) *ceremony {
	c, _ := e.Value.(*ceremony)
	return c
}

// remove drops e from every index. The caller holds s.mu.
func (s *ceremonyStore) remove(e *list.Element) {
	c := ceremonyAt(e)
	s.queue.Remove(e)
	delete(s.byChallenge, c.session.Challenge)
	if c.kind == ceremonyRegister && s.registerOf[c.accountID] == e {
		delete(s.registerOf, c.accountID)
	}
}

// take removes and returns the ceremony for challenge. Removing it is what
// makes a challenge single-use: a second finish with the same signed response
// (a replay) finds nothing. An expired ceremony is removed and not returned.
func (s *ceremonyStore) take(challenge string) (ceremony, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	e, ok := s.byChallenge[challenge]
	if !ok {
		return ceremony{}, false
	}
	c := *ceremonyAt(e)
	s.remove(e)
	if !s.now().Before(c.expires) {
		return ceremony{}, false
	}
	return c, true
}

// pending is how many ceremonies the store holds.
func (s *ceremonyStore) pending() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.queue.Len()
}

// passkeyTakenMsg answers a device that offers a passkey already saved to an
// account. Device exclusion lists make it rare; the unique index makes it
// harmless.
const passkeyTakenMsg = "that passkey is already saved"

// ceremonyGoneMsg covers a challenge that expired, was already used, or never
// existed (a deploy restarted the server mid-ceremony). All three mean the
// same thing to the player.
const ceremonyGoneMsg = "that passkey request has expired: try again"

// ── WebAuthn user ────────────────────────────────────────────────────────────

// passkeyUser adapts an account (or, for signup, an account still to be made)
// to the library's User interface.
type passkeyUser struct {
	handle []byte
	name   string
	creds  []webauthn.Credential
}

func (u *passkeyUser) WebAuthnID() []byte                         { return u.handle }
func (u *passkeyUser) WebAuthnName() string                       { return u.name }
func (u *passkeyUser) WebAuthnDisplayName() string                { return u.name }
func (u *passkeyUser) WebAuthnCredentials() []webauthn.Credential { return u.creds }

// credentialFromRow rebuilds the library's credential record from a stored
// passkey: everything a login checks, and nothing else. The library also has
// room for the device's model id (AAGUID) and attestation format, but reads
// them only to vet makes of device against a metadata service, which this app
// doesn't configure, so they aren't stored (migration 067).
func credentialFromRow(p *dbgen.Passkey) webauthn.Credential {
	transports := make([]protocol.AuthenticatorTransport, len(p.Transports))
	for i, t := range p.Transports {
		transports[i] = protocol.AuthenticatorTransport(t)
	}
	return webauthn.Credential{
		ID:            p.CredentialID,
		PublicKey:     p.PublicKey,
		Transport:     transports,
		Flags:         webauthn.NewCredentialFlags(protocol.AuthenticatorFlags(p.Flags)),
		Authenticator: webauthn.Authenticator{SignCount: uint32(p.SignCount)},
	}
}

// passkeyParams is what CreatePasskey stores from a newly made credential.
func passkeyParams(accountID int64, c *webauthn.Credential) dbgen.CreatePasskeyParams {
	transports := make([]string, len(c.Transport))
	for i, t := range c.Transport {
		transports[i] = string(t)
	}
	return dbgen.CreatePasskeyParams{
		AccountID:    accountID,
		CredentialID: c.ID,
		PublicKey:    c.PublicKey,
		SignCount:    int64(c.Authenticator.SignCount),
		Flags:        int16(c.Flags.ProtocolValue()),
		Transports:   transports,
	}
}

func newUserHandle() ([]byte, error) {
	b := make([]byte, userHandleBytes)
	if _, err := rand.Read(b); err != nil {
		return nil, err
	}
	return b, nil
}

// registrationOptions are the same for signup and for adding a passkey:
//   - a discoverable credential ("resident key"), so login needs no name;
//   - user verification required, because a passkey alone is the whole
//     credential for an account with no password, so the device must check it
//     is its owner (Face ID, a fingerprint or the device PIN) every time.
func registrationOptions(exclude []protocol.CredentialDescriptor) []webauthn.RegistrationOption {
	return []webauthn.RegistrationOption{
		webauthn.WithAuthenticatorSelection(protocol.AuthenticatorSelection{
			ResidentKey:      protocol.ResidentKeyRequirementRequired,
			UserVerification: protocol.VerificationRequired,
		}),
		webauthn.WithResidentKeyRequirement(protocol.ResidentKeyRequirementRequired),
		// Lists the account's passkeys, so a device that already holds one
		// says so instead of making a second.
		webauthn.WithExclusions(exclude),
	}
}

// beginRegistration starts a create ceremony for user and stores it.
func beginRegistration(w http.ResponseWriter, r *http.Request, user *passkeyUser, c ceremony) {
	rp, ok := relyingParty(w, r)
	if !ok {
		return
	}
	exclude := make([]protocol.CredentialDescriptor, len(user.creds))
	for i := range user.creds {
		exclude[i] = user.creds[i].Descriptor()
	}
	creation, session, err := rp.BeginRegistration(user, registrationOptions(exclude)...)
	if err != nil {
		respondInternalErr(w, r, "could not start passkey creation", err)
		return
	}
	c.session = *session
	ceremonies.put(c)
	respond(w, http.StatusOK, creation)
}

// finishRegistration parses a create response, claims its ceremony, and has
// the library verify it. It writes the error response itself and returns
// ok=false on any failure. want is the kind the route expects, and accountID
// the signed-in account it adds to (0 for signup); a ceremony of another kind,
// or begun by another account, is refused as if it didn't exist.
//
// The account check is the only guard on that second case: the library is
// handed the ceremony's own user handle, so it can't tell the accounts apart.
// On a shared device where the players switched mid-ceremony, this is what
// keeps the new passkey off the account that happens to be signed in at the
// finish.
func finishRegistration(
	w http.ResponseWriter,
	r *http.Request,
	want ceremonyKind,
	accountID int64,
) (*webauthn.Credential, ceremony, bool) {
	rp, ok := relyingParty(w, r)
	if !ok {
		return nil, ceremony{}, false
	}
	parsed, err := protocol.ParseCredentialCreationResponseBody(r.Body)
	if err != nil {
		respondErr(w, http.StatusBadRequest, "that passkey response couldn't be read")
		return nil, ceremony{}, false
	}
	c, ok := ceremonies.take(parsed.Response.CollectedClientData.Challenge)
	if !ok || c.kind != want || c.accountID != accountID {
		respondErr(w, http.StatusBadRequest, ceremonyGoneMsg)
		return nil, ceremony{}, false
	}
	user := &passkeyUser{handle: c.session.UserID, name: c.username}
	cred, err := rp.CreateCredential(user, c.session, parsed)
	if err != nil {
		loggerFromContext(r.Context()).InfoContext(r.Context(), "passkey creation refused", "err", err)
		respondErr(w, http.StatusBadRequest, "that passkey couldn't be checked: try again")
		return nil, ceremony{}, false
	}
	return cred, c, true
}

// ── Sign up ──────────────────────────────────────────────────────────────────

// BeginPasskeySignup handles POST /api/passkeys/signup/begin.
//
// Body: {"username": "..."}. Checks the name the way CreateAccount does,
// before the device is asked for anything, so a taken name costs no Face ID.
// Responds with the options for navigator.credentials.create.
func BeginPasskeySignup(s *db.Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Username string `json:"username"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			respondErr(w, http.StatusBadRequest, "invalid JSON")
			return
		}
		username, ok := textField(w, "username", body.Username, maxUsernameLen)
		if !ok {
			return
		}
		if username == "" {
			respondErr(w, http.StatusBadRequest, "username is required")
			return
		}
		if _, err := s.Q.GetAccountByUsername(r.Context(), username); err == nil {
			respondErr(w, http.StatusConflict, "username taken")
			return
		} else if !errors.Is(err, pgx.ErrNoRows) {
			respondInternalErr(w, r, "could not check username", err)
			return
		}
		handle, err := newUserHandle()
		if err != nil {
			respondInternalErr(w, r, "could not start passkey creation", err)
			return
		}
		beginRegistration(w, r, &passkeyUser{handle: handle, name: username},
			ceremony{kind: ceremonySignup, username: username})
	}
}

// FinishPasskeySignup handles POST /api/passkeys/signup/finish.
//
// Body: the PublicKeyCredential the browser returned, as JSON. Makes the
// account (no password) and its first passkey together, then opens a session
// exactly as password signup does.
func FinishPasskeySignup(s *db.Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		cred, c, ok := finishRegistration(w, r, ceremonySignup, 0)
		if !ok {
			return
		}
		ctx := r.Context()
		var account dbgen.Account
		err := s.InTx(ctx, func(q *dbgen.Queries) error {
			var err error
			account, err = q.CreatePasskeyAccount(ctx, dbgen.CreatePasskeyAccountParams{
				Username:           c.username,
				WebauthnUserHandle: c.session.UserID,
			})
			if isUniqueViolation(err, accountsUsernameIndex) {
				// Someone took the name between begin and finish.
				return httpErr(http.StatusConflict, "username taken")
			}
			if err != nil {
				return err
			}
			_, err = q.CreatePasskey(ctx, passkeyParams(account.ID, cred))
			if isUniqueViolation(err, passkeysCredentialIDKey) {
				// The device answered with a passkey another account holds.
				return httpErr(http.StatusConflict, passkeyTakenMsg)
			}
			return err
		})
		if err != nil {
			respondHTTPErr(w, r, err)
			return
		}
		if err := openSession(ctx, w, s.Q, account.ID); err != nil {
			respondInternalErr(w, r, "could not open session", err)
			return
		}
		respond(w, http.StatusCreated, accountResponse(&account))
	}
}

// ── Add a passkey to the signed-in account ───────────────────────────────────

// registeringUser builds the library's view of an existing account at the
// start of adding a passkey: its user handle and its passkeys. An account
// that has never had a passkey gets its handle here, on its first begin; the
// finish then reads it back from the ceremony.
func registeringUser(r *http.Request, q *dbgen.Queries, acct *appMiddleware.Account) (*passkeyUser, error) {
	fresh, err := newUserHandle()
	if err != nil {
		return nil, err
	}
	handle, err := q.EnsureWebAuthnUserHandle(
		r.Context(),
		dbgen.EnsureWebAuthnUserHandleParams{ID: acct.ID, Handle: fresh},
	)
	if err != nil {
		return nil, err
	}
	rows, err := q.ListPasskeysByAccount(r.Context(), acct.ID)
	if err != nil {
		return nil, err
	}
	creds := make([]webauthn.Credential, len(rows))
	for i := range rows {
		creds[i] = credentialFromRow(&rows[i])
	}
	return &passkeyUser{handle: handle, name: acct.Username, creds: creds}, nil
}

// BeginPasskeyRegistration handles POST /api/passkeys/register/begin: start
// adding a passkey to the signed-in account. No body.
func BeginPasskeyRegistration(s *db.Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		acct := appMiddleware.AccountFromContext(r.Context())
		if acct == nil {
			respondErr(w, http.StatusUnauthorized, "log in first")
			return
		}
		user, err := registeringUser(r, s.Q, acct)
		if err != nil {
			respondInternalErr(w, r, "could not load your passkeys", err)
			return
		}
		beginRegistration(w, r, user, ceremony{kind: ceremonyRegister, accountID: acct.ID})
	}
}

// FinishPasskeyRegistration handles POST /api/passkeys/register/finish.
// Body: the PublicKeyCredential the browser returned. Responds with the new
// passkey as GET /api/passkeys lists it.
func FinishPasskeyRegistration(s *db.Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		acct := appMiddleware.AccountFromContext(r.Context())
		if acct == nil {
			respondErr(w, http.StatusUnauthorized, "log in first")
			return
		}
		cred, _, ok := finishRegistration(w, r, ceremonyRegister, acct.ID)
		if !ok {
			return
		}
		row, err := s.Q.CreatePasskey(r.Context(), passkeyParams(acct.ID, cred))
		if isUniqueViolation(err, passkeysCredentialIDKey) {
			respondErr(w, http.StatusConflict, passkeyTakenMsg)
			return
		}
		if err != nil {
			respondInternalErr(w, r, "could not save the passkey", err)
			return
		}
		respond(w, http.StatusCreated, passkeyResponse(&row))
	}
}

// ── Log in ───────────────────────────────────────────────────────────────────

// BeginPasskeyLogin handles POST /api/passkeys/login/begin. No body and no
// name: the challenge lists no passkeys, so the device offers every Uneasy
// passkey it holds.
func BeginPasskeyLogin() http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		rp, ok := relyingParty(w, r)
		if !ok {
			return
		}
		assertion, session, err := rp.BeginDiscoverableLogin(
			webauthn.WithUserVerification(protocol.VerificationRequired),
		)
		if err != nil {
			respondInternalErr(w, r, "could not start passkey login", err)
			return
		}
		ceremonies.put(ceremony{kind: ceremonyLogin, session: *session})
		respond(w, http.StatusOK, assertion)
	}
}

// FinishPasskeyLogin handles POST /api/passkeys/login/finish.
//
// Body: the PublicKeyCredential the browser returned. The passkey's user
// handle names the account; the library checks the signature against that
// account's stored public key. On success the counters are written back and a
// session opens exactly as password login does.
func FinishPasskeyLogin(s *db.Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		rp, ok := relyingParty(w, r)
		if !ok {
			return
		}
		parsed, err := protocol.ParseCredentialRequestResponseBody(r.Body)
		if err != nil {
			respondErr(w, http.StatusBadRequest, "that passkey response couldn't be read")
			return
		}
		c, ok := ceremonies.take(parsed.Response.CollectedClientData.Challenge)
		if !ok || c.kind != ceremonyLogin {
			respondErr(w, http.StatusBadRequest, ceremonyGoneMsg)
			return
		}

		ctx := r.Context()
		// Found here rather than inside the library's lookup callback, so the
		// two ways a passkey can be orphaned get their own words.
		account, err := s.Q.GetAccountByWebAuthnHandle(ctx, parsed.Response.UserHandle)
		if errors.Is(err, pgx.ErrNoRows) {
			respondErr(w, http.StatusUnauthorized, "that passkey isn't for an account here")
			return
		}
		if err != nil {
			respondInternalErr(w, r, "could not look up the passkey", err)
			return
		}
		rows, err := s.Q.ListPasskeysByAccount(ctx, account.ID)
		if err != nil {
			respondInternalErr(w, r, "could not look up the passkey", err)
			return
		}
		user := &passkeyUser{handle: account.WebauthnUserHandle, name: account.Username}
		var row *dbgen.Passkey
		for i := range rows {
			user.creds = append(user.creds, credentialFromRow(&rows[i]))
			if bytes.Equal(rows[i].CredentialID, parsed.RawID) {
				row = &rows[i]
			}
		}
		if row == nil {
			respondErr(w, http.StatusUnauthorized, "that passkey was removed from its account: log in another way")
			return
		}

		_, cred, err := rp.ValidatePasskeyLogin(
			func(_, _ []byte) (webauthn.User, error) { return user, nil },
			c.session, parsed)
		if err != nil {
			loggerFromContext(ctx).InfoContext(ctx, "passkey login refused", "err", err)
			respondErr(w, http.StatusUnauthorized, "that passkey couldn't be checked: try again")
			return
		}
		// The device's counter went backwards, which is what a copied hardware
		// key looks like (WebAuthn leaves the response to the site). Synced
		// passkeys always report 0 and never trip this; a hardware key with a
		// faulty counter might. An account with a password is refused, since
		// its player has another way in. One without is let in and logged:
		// refusing would leave a false alarm needing an operator reset, and
		// a copied key is a far rarer threat to a game's account than that.
		if cred.Authenticator.CloneWarning {
			loggerFromContext(ctx).WarnContext(ctx, "passkey counter went backwards",
				"passkey_id", row.ID, "has_password", account.PasswordHash != nil)
			if account.PasswordHash != nil {
				respondErr(w, http.StatusUnauthorized, "that passkey failed a safety check: log in with your password")
				return
			}
		}
		if err := s.Q.UpdatePasskeyAfterLogin(ctx, dbgen.UpdatePasskeyAfterLoginParams{
			ID:        row.ID,
			SignCount: int64(cred.Authenticator.SignCount),
			Flags:     int16(cred.Flags.ProtocolValue()),
		}); err != nil {
			respondInternalErr(w, r, "could not record the login", err)
			return
		}
		if err := openSession(ctx, w, s.Q, account.ID); err != nil {
			respondInternalErr(w, r, "could not open session", err)
			return
		}
		respond(w, http.StatusOK, accountResponse(&account))
	}
}

// ── List and remove ──────────────────────────────────────────────────────────

// passkeyResponse is a passkey as Profile shows it. The device's name isn't
// something WebAuthn tells a site, so a passkey is known by its dates.
func passkeyResponse(p *dbgen.Passkey) map[string]any {
	var lastUsed any
	if p.LastUsedAt.Valid {
		lastUsed = p.LastUsedAt.Time
	}
	return map[string]any{
		"id":           p.ID,
		"created_at":   p.CreatedAt.Time,
		"last_used_at": lastUsed,
	}
}

// ListPasskeys handles GET /api/passkeys: the signed-in account's passkeys,
// oldest first.
func ListPasskeys(s *db.Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		acct := appMiddleware.AccountFromContext(r.Context())
		if acct == nil {
			respondErr(w, http.StatusUnauthorized, "log in first")
			return
		}
		rows, err := s.Q.ListPasskeysByAccount(r.Context(), acct.ID)
		if err != nil {
			respondInternalErr(w, r, "could not list passkeys", err)
			return
		}
		out := make([]map[string]any, len(rows))
		for i := range rows {
			out[i] = passkeyResponse(&rows[i])
		}
		respond(w, http.StatusOK, map[string]any{"passkeys": out})
	}
}

// DeletePasskey handles DELETE /api/passkeys/{id}.
//
// An account with no password can't remove its last passkey: that would leave
// it with no way in (DECISIONS "Profile lists passkeys; the last way in can't
// be removed"). The account row is locked first, so two removals at once
// can't each see the other's passkey still there.
func DeletePasskey(s *db.Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		acct := appMiddleware.AccountFromContext(r.Context())
		if acct == nil {
			respondErr(w, http.StatusUnauthorized, "log in first")
			return
		}
		id, err := strconv.ParseInt(chi.URLParam(r, "id"), 10, 64)
		if err != nil {
			respondErr(w, http.StatusBadRequest, "invalid passkey id")
			return
		}
		ctx := r.Context()
		err = s.InTx(ctx, func(q *dbgen.Queries) error {
			hasPassword, err := q.LockAccountForPasskeyRemoval(ctx, acct.ID)
			if err != nil {
				return err
			}
			n, err := q.DeletePasskey(ctx, dbgen.DeletePasskeyParams{ID: id, AccountID: acct.ID})
			if err != nil {
				return err
			}
			if n == 0 {
				return httpErr(http.StatusNotFound, "passkey not found")
			}
			if hasPassword {
				return nil
			}
			left, err := q.CountPasskeysByAccount(ctx, acct.ID)
			if err != nil {
				return err
			}
			if left == 0 {
				return httpErr(
					http.StatusConflict,
					"this is your only way to log in: add a password before removing it",
				)
			}
			return nil
		})
		if err != nil {
			respondHTTPErr(w, r, err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}
}
