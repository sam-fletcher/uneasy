package handler

// push_subscriptions.go — POST/DELETE /api/push-subscriptions
// (adr/NOTIFICATIONS_PLAN.md Session 3): registers and removes the browser
// PushSubscription objects the Session 4 service worker will create. Kept
// separate from push_notifications.go, which owns the reconcile+send tick
// that reads these rows back out.
//
// The account's answers (GET /api/accounts/me and both routes here) say which
// devices are saved, so a page never works that out for itself: turning this
// phone off may leave a laptop on (DECISIONS "Notification help";
// frontend/src/lib/notifications/pushDevices.ts reads it).

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"slices"
	"time"

	"github.com/jackc/pgx/v5/pgtype"

	"uneasy/db"
	dbgen "uneasy/db/gen"
)

// Length caps for a PushSubscription's fields. endpoint URLs from real push
// services (FCM, Mozilla autopush, Apple) run well under 512 bytes; p256dh
// (an uncompressed P-256 point) and auth (a 16-byte secret) are both short,
// fixed-size base64url strings once encoded. Generous enough that no real
// subscription ever hits them — they exist to bound a hostile client's body.
const (
	maxPushEndpointLen = 2048
	maxPushKeyLen      = 256
)

// pushDevices is the account's saved devices as its answers name them: the
// SHA-256 of each endpoint's UTF-8 bytes, in lowercase hex. A hash, since an
// endpoint is an address to push to. Never nil: an empty list means no device,
// and a missing one means the server didn't say.
func pushDevices(ctx context.Context, q *dbgen.Queries, accountID int64) ([]string, error) {
	subs, err := q.ListPushSubscriptionsByAccount(ctx, accountID)
	if err != nil {
		return nil, err
	}
	devices := make([]string, 0, len(subs))
	for _, sub := range subs {
		sum := sha256.Sum256([]byte(sub.Endpoint))
		devices = append(devices, hex.EncodeToString(sum[:]))
	}
	return devices, nil
}

// addDeviceState puts in a write's answer whose it is (another tab may have
// signed in as someone else since the page was drawn), and whether that account
// can be reached now: notifications_on and push_devices, read after the write,
// since the session's account was loaded before it. The write is in, so a read
// that fails leaves the two out, which the page takes as unknown, rather than
// answer 500 for a change that was made.
func addDeviceState(ctx context.Context, q *dbgen.Queries, accountID int64, answer map[string]any) {
	answer["id"] = accountID
	acct, err := q.GetAccountByID(ctx, accountID)
	if err != nil {
		logFailure(ctx, "read failed", err, "reading", "the account after a device change")
		return
	}
	devices, err := pushDevices(ctx, q, accountID)
	if err != nil {
		logFailure(ctx, "read failed", err, "reading", "the devices after a device change")
		return
	}
	answer["notifications_on"] = acct.NotificationsOn
	answer["push_devices"] = devices
}

// deviceSave is what one save of a device asks for, checked.
type deviceSave struct {
	endpoint, p256dh, auth string
	// oldEndpoint and testID are "" when the save didn't carry them.
	oldEndpoint, testID string
}

// readDeviceSave reads a save's body, answering 400 and returning false for one
// that can't be saved. Every field is checked before anything is written.
func readDeviceSave(w http.ResponseWriter, r *http.Request) (deviceSave, bool) {
	var body struct {
		Endpoint string `json:"endpoint"`
		Keys     struct {
			P256dh string `json:"p256dh"`
			Auth   string `json:"auth"`
		} `json:"keys"`
		OldEndpoint string `json:"old_endpoint"`
		TestID      string `json:"test_id"`
	}
	var save deviceSave
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		respondErr(w, http.StatusBadRequest, "invalid JSON")
		return save, false
	}

	var ok bool
	if save.endpoint, ok = textField(w, "endpoint", body.Endpoint, maxPushEndpointLen); !ok {
		return save, false
	}
	if save.endpoint == "" {
		respondErr(w, http.StatusBadRequest, "endpoint is required")
		return save, false
	}
	if !isHTTPSURL(save.endpoint) {
		respondErr(w, http.StatusBadRequest, "endpoint must be an https:// URL")
		return save, false
	}
	if save.p256dh, ok = textField(w, "p256dh", body.Keys.P256dh, maxPushKeyLen); !ok {
		return save, false
	}
	if save.p256dh == "" {
		respondErr(w, http.StatusBadRequest, "keys.p256dh is required")
		return save, false
	}
	if save.auth, ok = textField(w, "auth", body.Keys.Auth, maxPushKeyLen); !ok {
		return save, false
	}
	if save.auth == "" {
		respondErr(w, http.StatusBadRequest, "keys.auth is required")
		return save, false
	}
	if save.oldEndpoint, ok = textField(w, "old_endpoint", body.OldEndpoint, maxPushEndpointLen); !ok {
		return save, false
	}
	save.testID, ok = textField(w, "test_id", body.TestID, maxPushTestIDLen)
	return save, ok
}

// storeDevice saves the device in one transaction with what comes with it: the
// old endpoint's delete, and the count of the test it asks for. limited says that
// count had no room, and the save has still gone ahead.
func storeDevice(
	ctx context.Context, s *db.Store, accountID int64, save deviceSave,
) (sub dbgen.PushSubscription, limited bool, err error) {
	err = s.InTx(ctx, func(q *dbgen.Queries) error {
		// The account's row before any device's, as a save that turns the account
		// on takes them (UpsertPushSubscription): with two orders, two saves at once
		// could each hold what the other wants. claimPushTest takes it too.
		if save.oldEndpoint != "" {
			if _, err := q.LockAccountForPush(ctx, accountID); err != nil {
				return err
			}
		}
		if save.testID != "" && canPush() {
			claimed, err := claimPushTest(ctx, q, accountID)
			if err != nil {
				return err
			}
			limited = !claimed
		}
		// Before the save, so that an old endpoint that is also the new one
		// leaves the device saved.
		if save.oldEndpoint != "" {
			if err := q.DeletePushSubscriptionByEndpoint(ctx, dbgen.DeletePushSubscriptionByEndpointParams{
				Endpoint: save.oldEndpoint, AccountID: accountID,
			}); err != nil {
				return err
			}
		}
		var err error
		sub, err = q.UpsertPushSubscription(ctx, dbgen.UpsertPushSubscriptionParams{
			AccountID: accountID,
			Endpoint:  save.endpoint,
			P256dh:    save.p256dh,
			Auth:      save.auth,
		})
		return err
	})
	return sub, limited, err
}

// CreatePushSubscription handles POST /api/push-subscriptions (session-authed).
//
// Body: {"endpoint": "...", "keys": {"p256dh": "...", "auth": "..."}} — the
// exact shape of PushSubscription.toJSON() from the browser Push API.
// Upserts on endpoint: a device re-subscribing (e.g. after key rotation)
// replaces its old keys and account link rather than erroring on the unique
// constraint.
//
// Two more fields are optional, for "Try again", which unsubscribes and
// subscribes afresh in one tap (DECISIONS, "Notification help"):
//
//   - "old_endpoint": a device to delete with this save, the account's own only
//     (another's is left alone). The two succeed or fail together.
//   - "test_id": send the test notification carrying this id, in place of
//     "Notifications are on". It counts towards the five in an hour; past them
//     the device is still saved and nothing is sent.
//
// Responds 201 with the row, addDeviceState's fields, and, when there was a
// test_id, "test": "sending", "limited" or "unavailable".
//
// Either push goes after the answer, a few seconds on and again if the push
// service doesn't know the device yet (pushAfterSave), so a slow push service
// holds up nothing, and a failed one never fails the save.
func CreatePushSubscription(s *db.Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		acct, ok := requireAccount(w, r)
		if !ok {
			return
		}
		save, ok := readDeviceSave(w, r)
		if !ok {
			return
		}

		ctx := r.Context()
		sub, limited, err := storeDevice(ctx, s, acct.ID, save)
		if err != nil {
			respondInternalErr(w, r, "could not save push subscription", err)
			return
		}
		answer := map[string]any{"subscription": sub}
		if save.testID != "" {
			switch {
			case !canPush():
				answer["test"] = testResultUnavailable
			case limited:
				answer["test"] = testResultLimited
			default:
				answer["test"] = testResultSending
			}
		}
		addDeviceState(ctx, s.Q, acct.ID, answer)
		respond(w, http.StatusCreated, answer)

		switch {
		case save.testID == "":
			pushAfterSave(ctx, s, sub, turnedOnPush())
		case !limited:
			pushAfterSave(ctx, s, sub, testPush(save.testID))
		}
	}
}

// DeletePushSubscription handles DELETE /api/push-subscriptions (session-authed).
//
// Body: {"endpoint": "..."}. Idempotent, like DeleteSession: deleting an
// endpoint that doesn't exist (or belongs to another account) is a no-op,
// not an error — a device that's already unsubscribed shouldn't see a 404.
// Responds 200 with addDeviceState's fields.
func DeletePushSubscription(s *db.Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		acct, ok := requireAccount(w, r)
		if !ok {
			return
		}

		var body struct {
			Endpoint string `json:"endpoint"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			respondErr(w, http.StatusBadRequest, "invalid JSON")
			return
		}
		if body.Endpoint == "" {
			respondErr(w, http.StatusBadRequest, "endpoint is required")
			return
		}

		if err := s.Q.DeletePushSubscriptionByEndpoint(r.Context(), dbgen.DeletePushSubscriptionByEndpointParams{
			Endpoint:  body.Endpoint,
			AccountID: acct.ID,
		}); err != nil {
			respondInternalErr(w, r, "could not remove push subscription", err)
			return
		}
		answer := map[string]any{}
		addDeviceState(r.Context(), s.Q, acct.ID, answer)
		respond(w, http.StatusOK, answer)
	}
}

// isHTTPSURL reports whether s starts with the https:// scheme. Push service
// endpoints are always https (even against a localhost dev server — the
// secure-context requirement is on the page registering the service worker,
// not on the push service's own URL), so this is a plain prefix check rather
// than a full URL parse.
func isHTTPSURL(s string) bool {
	const httpsPrefix = "https://"
	return len(s) > len(httpsPrefix) && s[:len(httpsPrefix)] == httpsPrefix
}

// SetReminderMute handles POST /api/tables/{id}/reminder-mute (session-authed,
// table members only) — the profile row's bell and its sheet.
//
// Body: {"days": 3, 7 or 21} to mute this table's reminders for that long from
// now, or {"unmute": true} (handler/mute.go). Anything else is refused and
// changes nothing, the {"muted": …} an older tab sends included.
//
// It needs no wait to be there: the table may not be waiting yet by the check's
// reckoning, or any more, and the seat is muted all the same. Unmute, with the
// wait still there, starts its reminders again, the first an hour away. It
// leaves a mute on every table as it is.
//
// Responds {"muted_until": <time> | null}.
func SetReminderMute(s *db.Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		_, player, ok := parseGamePlayer(w, r, s.Q)
		if !ok {
			return
		}
		days, ok := readMuteChange(r)
		if !ok {
			respondErr(w, http.StatusBadRequest, "Mutes have a length now. Reload the page.")
			return
		}
		now := time.Now()
		if days == 0 {
			if player.MutedUntil.Valid {
				if err := endSeatMute(r.Context(), s.Q, player.ID, player.MutedUntil, now); err != nil {
					respondInternalErr(w, r, "could not unmute reminders", err)
					return
				}
			}
			respond(w, http.StatusOK, map[string]any{"muted_until": nil})
			return
		}
		until, err := s.Q.SetSeatMute(r.Context(), dbgen.SetSeatMuteParams{
			PlayerID:   player.ID,
			MutedUntil: muteUntil(now, days),
		})
		if err != nil {
			respondInternalErr(w, r, "could not mute reminders", err)
			return
		}
		respond(w, http.StatusOK, map[string]any{"muted_until": timePtr(until)})
	}
}

// SetMuteEveryTable handles POST /api/accounts/me/reminder-mute
// (session-authed): the mute on every table, the account's own.
//
// Body: {"days": 3, 7 or 21} to mute for that long from now, replacing any mute
// already on, or {"unmute": true} (handler/mute.go). Each table's own mute is
// left as it is.
//
// Responds {"muted_until": <time> | null}, the mute on every table as it now is.
func SetMuteEveryTable(s *db.Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		acct, ok := requireAccount(w, r)
		if !ok {
			return
		}
		days, ok := readMuteChange(r)
		if !ok {
			respondErr(w, http.StatusBadRequest, "Mute for 3, 7 or 21 days, or unmute.")
			return
		}
		now := time.Now()
		if days == 0 {
			var left pgtype.Timestamptz
			if acct.MutedUntil.Valid {
				var err error
				left, err = endAccountMute(r.Context(), s.Q, acct.ID, acct.MutedUntil, nil, now)
				if err != nil {
					respondInternalErr(w, r, "could not unmute reminders", err)
					return
				}
			}
			respond(w, http.StatusOK, map[string]any{"muted_until": runningMute(left, now)})
			return
		}
		until, err := s.Q.SetAccountMute(r.Context(), dbgen.SetAccountMuteParams{
			AccountID:  acct.ID,
			MutedUntil: muteUntil(now, days),
		})
		if err != nil {
			respondInternalErr(w, r, "could not mute reminders", err)
			return
		}
		respond(w, http.StatusOK, map[string]any{"muted_until": timePtr(until)})
	}
}

// readMuteChange reads a mute route's body: {"days": 3, 7 or 21}, or
// {"unmute": true}, which comes back as 0 days. Anything else is not ok.
func readMuteChange(r *http.Request) (days int, ok bool) {
	var body struct {
		Days   *int  `json:"days"`
		Unmute *bool `json:"unmute"`
	}
	dec := json.NewDecoder(r.Body)
	dec.DisallowUnknownFields()
	if dec.Decode(&body) != nil {
		return 0, false
	}
	if body.Days == nil {
		return 0, body.Unmute != nil && *body.Unmute
	}
	return *body.Days, body.Unmute == nil && slices.Contains(muteLengthDays, *body.Days)
}

// muteUntil is when a mute of this many days, set at now, ends.
func muteUntil(now time.Time, days int) pgtype.Timestamptz {
	return pgtype.Timestamptz{Time: now.Add(time.Duration(days) * 24 * time.Hour), Valid: true}
}
