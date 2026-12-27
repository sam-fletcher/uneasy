//go:build integration

// handler/push_subscriptions_integration_test.go — the body checks for
// CreatePushSubscription and DeletePushSubscription. Both handlers answer a
// logged-in account's request before they check the body, so these run through
// a real session (serveAs) and need the database. The logged-out checks stay in
// push_subscriptions_test.go.

package handler

import (
	"context"
	"fmt"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"uneasy/db"
	dbgen "uneasy/db/gen"
)

// pushStore opens the test database and returns its queries and store.
func pushStore(t *testing.T) (*dbgen.Queries, *db.Store) {
	t.Helper()
	pool := openTestDB(t)
	return dbgen.New(pool), db.NewStore(pool)
}

// loggedInPush sends one request to a push-subscription handler as a freshly
// created account, so the body checks run after the login gate, as in production.
func loggedInPush(t *testing.T, q *dbgen.Queries, h http.HandlerFunc, method, body string) *httptest.ResponseRecorder {
	t.Helper()
	acct, err := q.CreateAccount(t.Context(), dbgen.CreateAccountParams{
		Username: "push-" + randSuffix(), PasswordHash: "x",
	})
	require.NoError(t, err)
	req := httptest.NewRequest(method, "/api/push-subscriptions", strings.NewReader(body))
	return serveAs(t, q, acct.ID, h, req)
}

func TestCreatePushSubscription_RejectsInvalidJSON(t *testing.T) {
	q, store := pushStore(t)
	w := loggedInPush(t, q, CreatePushSubscription(store), http.MethodPost, "{not json")

	assert.Equal(t, http.StatusBadRequest, w.Code)
}

func TestCreatePushSubscription_RejectsNonHTTPSEndpoint(t *testing.T) {
	q, store := pushStore(t)
	body := `{"endpoint":"http://push.example/x","keys":{"p256dh":"p","auth":"a"}}`
	w := loggedInPush(t, q, CreatePushSubscription(store), http.MethodPost, body)

	assert.Equal(t, http.StatusBadRequest, w.Code)
	assert.Contains(t, w.Body.String(), "https")
}

func TestCreatePushSubscription_RejectsOverlongEndpoint(t *testing.T) {
	q, store := pushStore(t)
	overlong := "https://push.example/" + strings.Repeat("a", maxPushEndpointLen)
	body := `{"endpoint":"` + overlong + `","keys":{"p256dh":"p","auth":"a"}}`
	w := loggedInPush(t, q, CreatePushSubscription(store), http.MethodPost, body)

	assert.Equal(t, http.StatusBadRequest, w.Code)
	assert.Contains(t, w.Body.String(), "endpoint")
}

func TestCreatePushSubscription_RejectsOverlongKey(t *testing.T) {
	q, store := pushStore(t)
	overlong := strings.Repeat("a", maxPushKeyLen+1)
	body := `{"endpoint":"https://push.example/x","keys":{"p256dh":"` + overlong + `","auth":"a"}}`
	w := loggedInPush(t, q, CreatePushSubscription(store), http.MethodPost, body)

	assert.Equal(t, http.StatusBadRequest, w.Code)
	assert.Contains(t, w.Body.String(), "p256dh")
}

func TestCreatePushSubscription_RequiresAuth(t *testing.T) {
	q, store := pushStore(t)
	body := `{"endpoint":"https://push.example/x","keys":{"p256dh":"p","auth":""}}`
	w := loggedInPush(t, q, CreatePushSubscription(store), http.MethodPost, body)

	assert.Equal(t, http.StatusBadRequest, w.Code)
	assert.Contains(t, w.Body.String(), "auth")
}

func TestCreatePushSubscription_RequiresP256dh(t *testing.T) {
	q, store := pushStore(t)
	body := `{"endpoint":"https://push.example/x","keys":{"p256dh":"","auth":"a"}}`
	w := loggedInPush(t, q, CreatePushSubscription(store), http.MethodPost, body)

	assert.Equal(t, http.StatusBadRequest, w.Code)
	assert.Contains(t, w.Body.String(), "p256dh")
}

func TestDeletePushSubscription_RequiresEndpoint(t *testing.T) {
	q, store := pushStore(t)
	w := loggedInPush(t, q, DeletePushSubscription(store), http.MethodDelete, `{}`)

	assert.Equal(t, http.StatusBadRequest, w.Code)
}

// saveDevice posts a subscription as accountID, the request the Profile and the
// lobby's row both make once the browser has subscribed.
func saveDevice(t *testing.T, q *dbgen.Queries, store *db.Store, accountID int64, endpoint string) {
	t.Helper()
	p256dh, auth := testSubscriptionKeys(t)
	body := fmt.Sprintf(`{"endpoint":%q,"keys":{"p256dh":%q,"auth":%q}}`, endpoint, p256dh, auth)
	req := httptest.NewRequest(http.MethodPost, "/api/push-subscriptions", strings.NewReader(body))
	w := serveAs(t, q, accountID, CreatePushSubscription(store), req)
	require.Equal(t, http.StatusCreated, w.Code, w.Body.String())
}

// An account that switched notifications off has no switch left to turn them
// on with, so saving a device does it, and the reminder then really goes.
func TestCreatePushSubscription_TurnsNotificationsOnAndTheReminderGoes(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	store := db.NewStore(pool)
	ctx := context.Background()
	tg := newTestGame(t, q, 2)
	waitee := tg.Players[0]
	sent := capturePushes(t)
	setNotifications(t, pool, waitee.AccountID, false)

	endpoint := "https://push.test/turned-on/" + randSuffix()
	saveDevice(t, q, store, waitee.AccountID, endpoint)
	waitForPushes()
	require.Len(t, sent.all(), 1, "the save's own push")

	acct, err := q.GetAccountByID(ctx, waitee.AccountID)
	require.NoError(t, err)
	assert.True(t, acct.NotificationsOn)

	savedAnHourAgo(t, pool, waitee.AccountID) // a reminder waits out a new device's first minute
	require.NoError(t, reconcileWaitees(ctx, q, tg.Game.ID, time.Now()))
	_, err = pool.Exec(ctx,
		`UPDATE pending_notifications SET due_at = now() - interval '1 minute' WHERE player_id = $1`, waitee.ID)
	require.NoError(t, err)
	sendDueNotifications(ctx, store, slog.Default(), noUse, time.Now())

	require.Len(t, sent.all(), 2)
	assert.Equal(t, endpoint, sent.all()[1].endpoint)
	assert.Equal(t, "Uneasy — your move", sent.all()[1].payload.Title)
}

// The account row is written, and so locked, only when the switch was off.
// Every other save leaves it alone, and so never waits behind whatever holds it.
func TestCreatePushSubscription_LeavesAnAccountThatIsOnUnwritten(t *testing.T) {
	q, store := pushStore(t)
	ctx := context.Background()
	acct, err := q.CreateAccount(ctx, dbgen.CreateAccountParams{Username: "on-" + randSuffix(), PasswordHash: "x"})
	require.NoError(t, err)
	before, err := q.GetAccountByID(ctx, acct.ID)
	require.NoError(t, err)

	saveDevice(t, q, store, acct.ID, "https://push.test/already-on/"+randSuffix())

	after, err := q.GetAccountByID(ctx, acct.ID)
	require.NoError(t, err)
	assert.Equal(t, before.UpdatedAt, after.UpdatedAt)
}
