//go:build integration

// handler/accounts_notifications_integration_test.go — PATCH /api/accounts/me
// refusing the account-wide notifications switch that is gone, and the account
// JSON, which no longer carries the dropped notify_cadence_hours.

package handler

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"uneasy/db"
	dbgen "uneasy/db/gen"
)

func patchMe(t *testing.T, q *dbgen.Queries, store *db.Store, acctID int64, body string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(http.MethodPatch, "/api/accounts/me", strings.NewReader(body))
	return serveAs(t, q, acctID, UpdateMe(store), req)
}

// A tab left open from before the switch went still sends it. It is refused,
// not ignored: an ignored field would answer 200 and leave the player thinking
// they had turned notifications off.
func TestUpdateMe_RefusesTheOldSwitch(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	store := db.NewStore(pool)
	ctx := context.Background()

	name := "notify-" + randSuffix()
	acct, err := q.CreateAccount(ctx, dbgen.CreateAccountParams{Username: name, PasswordHash: "x"})
	require.NoError(t, err)
	require.True(t, acct.NotificationsOn, "a new account starts on")

	for label, body := range map[string]string{
		"off":                  `{"notifications_on": false}`,
		"on":                   `{"notifications_on": true}`,
		"beside another field": `{"username":"renamed-` + randSuffix() + `","notifications_on": false}`,
	} {
		t.Run(label, func(t *testing.T) {
			w := patchMe(t, q, store, acct.ID, body)
			require.Equal(t, http.StatusBadRequest, w.Code, w.Body.String())
			assert.Contains(t, w.Body.String(), "Notifications are on or off per device now. Reload the page.")

			stored, err := q.GetAccountByID(ctx, acct.ID)
			require.NoError(t, err)
			assert.True(t, stored.NotificationsOn)
			assert.Equal(t, name, stored.Username, "nothing else in the body is applied")
		})
	}
}

// The account JSON, from GET and from the PATCH reply, no longer has
// notify_cadence_hours, and a PATCH that names only that field is treated like
// one with no known field: notifications stay as they were.
func TestAccountJSON_HasNoCadenceField(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	store := db.NewStore(pool)

	acct, err := q.CreateAccount(context.Background(), dbgen.CreateAccountParams{
		Username: "nocadence-" + randSuffix(), PasswordHash: "x",
	})
	require.NoError(t, err)
	require.True(t, acct.NotificationsOn, "a new account starts on")

	getReq := httptest.NewRequest(http.MethodGet, "/api/accounts/me", nil)
	getW := serveAs(t, q, acct.ID, GetMe(store), getReq)
	require.Equal(t, http.StatusOK, getW.Code, getW.Body.String())

	// null is the case that tells the two apart: the old handling read it as
	// off, so an old tab's null would switch an account that is on to off.
	patchW := patchMe(t, q, store, acct.ID, `{"notify_cadence_hours": null}`)
	require.Equal(t, http.StatusOK, patchW.Code, patchW.Body.String())

	for name, body := range map[string][]byte{"GET /me": getW.Body.Bytes(), "PATCH reply": patchW.Body.Bytes()} {
		var fields map[string]any
		require.NoError(t, json.Unmarshal(body, &fields))
		_, has := fields["notify_cadence_hours"]
		assert.False(t, has, "%s still carries notify_cadence_hours", name)
	}

	stored, err := q.GetAccountByID(context.Background(), acct.ID)
	require.NoError(t, err)
	assert.True(t, stored.NotificationsOn, "a PATCH with only the old field turns nothing off")
}
