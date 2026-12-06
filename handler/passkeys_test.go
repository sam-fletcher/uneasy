package handler

import (
	"net/http"
	"net/http/httptest"
	"runtime"
	"strconv"
	"testing"
	"time"

	"github.com/go-webauthn/webauthn/webauthn"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func ceremonyFor(challenge string) ceremony {
	return ceremony{kind: ceremonyLogin, session: webauthn.SessionData{Challenge: challenge}}
}

func registerFor(challenge string, accountID int64) ceremony {
	return ceremony{kind: ceremonyRegister, accountID: accountID, session: webauthn.SessionData{Challenge: challenge}}
}

// pending is how many ceremonies the store holds.
func (s *ceremonyStore) pending() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.queue.Len()
}

func TestCeremonyStoreTakesOnce(t *testing.T) {
	s := newCeremonyStore()
	s.put(ceremonyFor("abc"))
	c, ok := s.take("abc")
	require.True(t, ok)
	assert.Equal(t, ceremonyLogin, c.kind)
	_, ok = s.take("abc")
	assert.False(t, ok, "a challenge answers once: a second finish is a replay")
	_, ok = s.take("never-issued")
	assert.False(t, ok)
}

func TestCeremonyStoreExpires(t *testing.T) {
	s := newCeremonyStore()
	start := time.Now()
	s.now = func() time.Time { return start }
	s.put(ceremonyFor("abc"))
	s.now = func() time.Time { return start.Add(ceremonyTTL) }
	_, ok := s.take("abc")
	assert.False(t, ok, "a challenge is dead at its expiry")
	assert.Zero(t, s.pending(), "and an expired take still removes it")
}

func TestCeremonyStoreSweepsExpired(t *testing.T) {
	s := newCeremonyStore()
	start := time.Now()
	s.now = func() time.Time { return start }
	s.put(ceremonyFor("old"))
	s.put(registerFor("old-register", 7))
	s.now = func() time.Time { return start.Add(ceremonyTTL) }
	s.put(ceremonyFor("new"))
	assert.Equal(t, 1, s.pending(), "a put drops what has expired")
	assert.Empty(t, s.registerOf, "including an account's register ceremony")
}

// A full store makes room by dropping its oldest ceremony, never by refusing
// the new one: a flood of begins can't stop a player's own begin.
func TestCeremonyStoreEvictsOldestWhenFull(t *testing.T) {
	s := newCeremonyStore()
	s.max = 3
	for _, ch := range []string{"a", "b", "c", "d"} {
		s.put(ceremonyFor(ch))
	}
	assert.Equal(t, 3, s.pending())
	_, ok := s.take("a")
	assert.False(t, ok, "the oldest made room")
	for _, ch := range []string{"b", "c", "d"} {
		_, ok := s.take(ch)
		assert.True(t, ok, ch)
	}
}

// An account holds one pending register ceremony: a new begin replaces the
// old, so looping register/begin can't fill the store.
func TestCeremonyStoreOneRegisterPerAccount(t *testing.T) {
	s := newCeremonyStore()
	for i := range 10 {
		s.put(registerFor("alice-"+strconv.Itoa(i), 1))
	}
	s.put(registerFor("bob", 2))
	s.put(ceremonyFor("login"))
	assert.Equal(t, 3, s.pending())
	_, ok := s.take("alice-0")
	assert.False(t, ok, "replaced by the account's later begin")
	c, ok := s.take("alice-9")
	require.True(t, ok)
	assert.Equal(t, int64(1), c.accountID)
	assert.NotContains(t, s.registerOf, int64(1), "a taken register ceremony frees the account's slot")
	_, ok = s.take("bob")
	assert.True(t, ok, "another account's ceremony is untouched")
}

// TestCeremonyStoreMemory measures a full store of register ceremonies (the
// largest kind) built by the real library, so the size quoted at
// maxPendingCeremonies stays true.
func TestCeremonyStoreMemory(t *testing.T) {
	rp, err := newRelyingParty("localhost", "http://localhost:8080")
	require.NoError(t, err)
	handle, err := newUserHandle()
	require.NoError(t, err)
	user := &passkeyUser{handle: handle, name: "a-player-name-of-twenty"}

	var before, after runtime.MemStats
	runtime.GC()
	runtime.ReadMemStats(&before)
	s := newCeremonyStore()
	for i := range maxPendingCeremonies {
		_, session, err := rp.BeginRegistration(user, registrationOptions(nil)...)
		require.NoError(t, err)
		s.put(ceremony{kind: ceremonyRegister, accountID: int64(i), session: *session})
	}
	runtime.GC()
	runtime.ReadMemStats(&after)
	require.Equal(t, maxPendingCeremonies, s.pending())
	used := int64(after.HeapAlloc) - int64(before.HeapAlloc)
	t.Logf("a full store of %d register ceremonies holds %d KB (%d bytes each)",
		maxPendingCeremonies, used/1024, used/maxPendingCeremonies)
	assert.Less(t, used, int64(8<<20), "a full store must stay a few MB under GOMEMLIMIT")
	runtime.KeepAlive(s)
}

func TestRelyingPartyForRequest(t *testing.T) {
	t.Cleanup(func() { _ = SetWebAuthnOrigin("") })

	// Dev: any localhost port, never an IP or another host.
	require.NoError(t, SetWebAuthnOrigin(""))
	for origin, want := range map[string]bool{
		"http://localhost:5173":    true,
		"http://localhost:8123":    true,
		"http://127.0.0.1:8080":    false,
		"https://evil.example":     false,
		"":                         false,
		"http://localhost.example": false,
	} {
		req := httptest.NewRequest(http.MethodPost, "/api/passkeys/login/begin", nil)
		req.Header.Set("Origin", origin)
		rp, err := rpFor(req)
		if !want {
			require.ErrorIs(t, err, errNoRelyingParty, origin)
			continue
		}
		require.NoError(t, err, origin)
		assert.Equal(t, "localhost", rp.Config.RPID)
		assert.Equal(t, []string{origin}, rp.Config.RPOrigins)
	}

	// Production: the configured origin, whatever the request claims.
	require.NoError(t, SetWebAuthnOrigin("https://uneasy.up.railway.app"))
	req := httptest.NewRequest(http.MethodPost, "/api/passkeys/login/begin", nil)
	req.Header.Set("Origin", "http://localhost:5173")
	rp, err := rpFor(req)
	require.NoError(t, err)
	assert.Equal(t, "uneasy.up.railway.app", rp.Config.RPID)
	assert.Equal(t, []string{"https://uneasy.up.railway.app"}, rp.Config.RPOrigins)
}
