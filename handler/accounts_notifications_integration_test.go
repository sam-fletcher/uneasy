//go:build integration

// handler/accounts_notifications_integration_test.go — round-trip coverage for
// PATCH /api/accounts/me's notification switch: notifications_on, and the
// notify_cadence_hours a tab left open on an older build still sends (any number
// is on, an explicit null is off, and omitting it leaves the switch alone).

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
		{"old tab: null is off", `{"notify_cadence_hours": null}`, false},
		{"old tab: a cadence is on", `{"notify_cadence_hours": 3}`, true},
		{"old tab: null is off again", `{"notify_cadence_hours": null}`, false},
		{"old tab: any number is on", `{"notify_cadence_hours": 5}`, true},
		{"the new field wins", `{"notifications_on": false, "notify_cadence_hours": 3}`, false},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			w := patchMe(t, q, store, acct.ID, tc.body)
			require.Equal(t, http.StatusOK, w.Code, w.Body.String())

			var got struct {
				NotificationsOn    bool   `json:"notifications_on"`
				NotifyCadenceHours *int16 `json:"notify_cadence_hours"`
			}
			require.NoError(t, json.Unmarshal(w.Body.Bytes(), &got))
			assert.Equal(t, tc.wantOn, got.NotificationsOn)

			stored, err := q.GetAccountByID(ctx, acct.ID)
			require.NoError(t, err)
			assert.Equal(t, tc.wantOn, stored.NotificationsOn)

			// The old column follows, for the old server during a deploy, and is
			// what an old tab reads back.
			if tc.wantOn {
				require.NotNil(t, got.NotifyCadenceHours)
				assert.EqualValues(t, 24, *got.NotifyCadenceHours)
				require.NotNil(t, stored.NotifyCadenceHours)
				assert.EqualValues(t, 24, *stored.NotifyCadenceHours)
			} else {
				assert.Nil(t, got.NotifyCadenceHours)
				assert.Nil(t, stored.NotifyCadenceHours)
			}
		})
	}
}
