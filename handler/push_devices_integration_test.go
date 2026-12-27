//go:build integration

// handler/push_devices_integration_test.go — the list of saved devices in the
// account's answers (GET /api/accounts/me, POST and DELETE
// /api/push-subscriptions), which a page reads to say whether this browser is
// on and whether the account can be reached at all.

package handler

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"uneasy/db"
	dbgen "uneasy/db/gen"
)

// deviceState is what an answer says about the account's devices. A nil field
// is one the answer left out.
type deviceState struct {
	ID              int64     `json:"id"`
	NotificationsOn *bool     `json:"notifications_on"`
	PushDevices     *[]string `json:"push_devices"`
}

func readDeviceState(t *testing.T, w *httptest.ResponseRecorder) deviceState {
	t.Helper()
	var s deviceState
	require.NoError(t, json.Unmarshal(w.Body.Bytes(), &s), w.Body.String())
	return s
}

func hashOf(endpoint string) string {
	sum := sha256.Sum256([]byte(endpoint))
	return hex.EncodeToString(sum[:])
}

func pushDevicesAccount(t *testing.T, q *dbgen.Queries) int64 {
	t.Helper()
	acct, err := q.CreateAccount(t.Context(), dbgen.CreateAccountParams{
		Username: "devices-" + randSuffix(), PasswordHash: "x",
	})
	require.NoError(t, err)
	return acct.ID
}

func getMeState(t *testing.T, q *dbgen.Queries, store *db.Store, accountID int64) deviceState {
	t.Helper()
	w := serveAs(t, q, accountID, GetMe(store), httptest.NewRequest(http.MethodGet, "/api/accounts/me", nil))
	require.Equal(t, http.StatusOK, w.Code, w.Body.String())
	return readDeviceState(t, w)
}

func postDevice(
	t *testing.T,
	q *dbgen.Queries,
	store *db.Store,
	accountID int64,
	endpoint string,
) *httptest.ResponseRecorder {
	t.Helper()
	p256dh, auth := testSubscriptionKeys(t)
	body := fmt.Sprintf(`{"endpoint":%q,"keys":{"p256dh":%q,"auth":%q}}`, endpoint, p256dh, auth)
	req := httptest.NewRequest(http.MethodPost, "/api/push-subscriptions", strings.NewReader(body))
	return serveAs(t, q, accountID, CreatePushSubscription(store), req)
}

func deleteDevice(
	t *testing.T,
	q *dbgen.Queries,
	store *db.Store,
	accountID int64,
	endpoint string,
) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(http.MethodDelete, "/api/push-subscriptions",
		strings.NewReader(fmt.Sprintf(`{"endpoint":%q}`, endpoint)))
	return serveAs(t, q, accountID, DeletePushSubscription(store), req)
}

func TestGetMe_ListsTheAccountsDevicesAsHashes(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	store := db.NewStore(pool)
	account := pushDevicesAccount(t, q)
	other := pushDevicesAccount(t, q)
	first := "https://push.test/first/" + randSuffix()
	second := "https://push.test/sécond/" + randSuffix()

	none := getMeState(t, q, store, account)
	require.NotNil(t, none.PushDevices, "no device is an empty list, not a missing one")
	assert.Empty(t, *none.PushDevices)

	saveDevice(t, q, store, account, first)
	saveDevice(t, q, store, other, "https://push.test/others/"+randSuffix())
	one := getMeState(t, q, store, account)
	assert.Equal(t, []string{hashOf(first)}, *one.PushDevices, "another account's device is not listed")

	saveDevice(t, q, store, account, second)
	two := getMeState(t, q, store, account)
	assert.ElementsMatch(t, []string{hashOf(first), hashOf(second)}, *two.PushDevices,
		"the hash is of the endpoint's UTF-8 bytes")

	// The old switch is off: the devices are still listed, beside the switch.
	setNotifications(t, pool, account, false)
	off := getMeState(t, q, store, account)
	require.NotNil(t, off.NotificationsOn)
	assert.False(t, *off.NotificationsOn)
	assert.Len(t, *off.PushDevices, 2)
}

func TestPushSubscriptionRoutes_AnswerWithTheAccountsDevices(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	store := db.NewStore(pool)
	account := pushDevicesAccount(t, q)
	laptop := "https://push.test/laptop/" + randSuffix()
	phone := "https://push.test/phone/" + randSuffix()
	saveDevice(t, q, store, account, laptop)
	setNotifications(t, pool, account, false)

	// Saving a device turns the account on, and the answer says it as it now is,
	// not as the session loaded it before the save.
	w := postDevice(t, q, store, account, phone)
	require.Equal(t, http.StatusCreated, w.Code, w.Body.String())
	assert.Contains(t, w.Body.String(), `"subscription"`, "an older tab's answer keeps its field")
	saved := readDeviceState(t, w)
	assert.Equal(t, account, saved.ID)
	require.NotNil(t, saved.NotificationsOn)
	assert.True(t, *saved.NotificationsOn)
	require.NotNil(t, saved.PushDevices)
	assert.ElementsMatch(t, []string{hashOf(laptop), hashOf(phone)}, *saved.PushDevices)

	// Turning one device off leaves the other.
	w = deleteDevice(t, q, store, account, phone)
	require.Equal(t, http.StatusOK, w.Code, w.Body.String())
	removed := readDeviceState(t, w)
	assert.Equal(t, account, removed.ID)
	require.NotNil(t, removed.NotificationsOn)
	assert.True(t, *removed.NotificationsOn)
	assert.Equal(t, []string{hashOf(laptop)}, *removed.PushDevices)

	w = deleteDevice(t, q, store, account, laptop)
	require.Equal(t, http.StatusOK, w.Code, w.Body.String())
	last := readDeviceState(t, w)
	require.NotNil(t, last.PushDevices, "no device is an empty list, not a missing one")
	assert.Empty(t, *last.PushDevices)
}

// Another tab signed in as someone else since the page was drawn: the DELETE
// removes nothing, and the answer says whose it is, so the page can tell.
func TestDeletePushSubscription_SaysWhoseAnswerItIs(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	store := db.NewStore(pool)
	owner := pushDevicesAccount(t, q)
	other := pushDevicesAccount(t, q)
	endpoint := "https://push.test/owned/" + randSuffix()
	saveDevice(t, q, store, owner, endpoint)

	w := deleteDevice(t, q, store, other, endpoint)

	require.Equal(t, http.StatusOK, w.Code, w.Body.String())
	answer := readDeviceState(t, w)
	assert.Equal(t, other, answer.ID)
	assert.Equal(t, []string{hashOf(endpoint)}, *getMeState(t, q, store, owner).PushDevices)
}

// A failed read of the list leaves it out, which the page takes as unknown: a
// write is already in by then, and much else waits on GET's answer.
func TestPushDevices_AFailedReadIsUnknownNotAnError(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	store := db.NewStore(pool)

	for _, query := range []string{"ListPushSubscriptionsByAccount", "GetAccountByID"} {
		t.Run(query, func(t *testing.T) {
			account := pushDevicesAccount(t, q)
			endpoint := "https://push.test/unread/" + randSuffix()
			broken := &failingQuery{pool: pool, name: query}
			brokenStore := &db.Store{Pool: pool, Q: dbgen.New(broken)}

			w := postDevice(t, q, brokenStore, account, endpoint)

			require.True(t, broken.ran, "the read never ran, so this case tests nothing")
			require.Equal(t, http.StatusCreated, w.Code, w.Body.String())
			saved := readDeviceState(t, w)
			assert.Equal(t, account, saved.ID)
			assert.Nil(t, saved.PushDevices)
			assert.Nil(t, saved.NotificationsOn)
			assert.Equal(t, []string{hashOf(endpoint)}, *getMeState(t, q, store, account).PushDevices,
				"the device was saved")

			w = deleteDevice(t, q, brokenStore, account, endpoint)

			require.Equal(t, http.StatusOK, w.Code, w.Body.String())
			removed := readDeviceState(t, w)
			assert.Equal(t, account, removed.ID)
			assert.Nil(t, removed.PushDevices)
			assert.Empty(t, *getMeState(t, q, store, account).PushDevices, "the device was removed")
		})
	}

	account := pushDevicesAccount(t, q)
	broken := &failingQuery{pool: pool, name: "ListPushSubscriptionsByAccount"}
	w := serveAs(t, q, account, GetMe(&db.Store{Pool: pool, Q: dbgen.New(broken)}),
		httptest.NewRequest(http.MethodGet, "/api/accounts/me", nil))
	require.True(t, broken.ran)
	require.Equal(t, http.StatusOK, w.Code, w.Body.String())
	got := readDeviceState(t, w)
	assert.Equal(t, account, got.ID)
	assert.Nil(t, got.PushDevices)
}
