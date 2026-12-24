//go:build integration

// handler/accounts_notifications_integration_test.go — round-trip coverage for
// PATCH /api/accounts/me's notification switch (notifications_on), and for the
// account JSON, which no longer carries the dropped notify_cadence_hours.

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

func TestUpdateMe_NotificationsSwitch(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	store := db.NewStore(pool)
	ctx := context.Background()

	acct, err := q.CreateAccount(ctx, dbgen.CreateAccountParams{
		Username: "notify-" + randSuffix(), PasswordHash: "x",
	})
	require.NoError(t, err)
	require.True(t, acct.NotificationsOn, "a new account starts on")

	cases := []struct {
		name, body string
		wantOn     bool
	}{
		{"off", `{"notifications_on": false}`, false},
		{"neither field leaves it off", `{"username":"` + acct.Username + `"}`, false},
		{"a null notifications_on is no change", `{"notifications_on": null}`, false},
		{"on", `{"notifications_on": true}`, true},
		{"neither field leaves it on", `{"username":"` + acct.Username + `"}`, true},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			w := patchMe(t, q, store, acct.ID, tc.body)
			require.Equal(t, http.StatusOK, w.Code, w.Body.String())

			var got struct {
				NotificationsOn bool `json:"notifications_on"`
			}
			require.NoError(t, json.Unmarshal(w.Body.Bytes(), &got))
			assert.Equal(t, tc.wantOn, got.NotificationsOn)

			stored, err := q.GetAccountByID(ctx, acct.ID)
			require.NoError(t, err)
			assert.Equal(t, tc.wantOn, stored.NotificationsOn)
		})
	}
}

// The account JSON, from GET and from the PATCH reply, no longer has
// notify_cadence_hours, and a PATCH that names only that field is treated like
// one with no known field: the switch stays where it was.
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
	getW := serveAs(t, q, acct.ID, GetMe(), getReq)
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
	assert.True(t, stored.NotificationsOn, "a PATCH with only the old field leaves the switch alone")
}
