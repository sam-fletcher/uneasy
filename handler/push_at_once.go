package handler

// push_at_once.go — the two pushes that no wait or ping causes (DECISIONS,
// "Notification help"): "Notifications are on", sent when a device is saved
// (push_subscriptions.go), and the test a player asks for
// (POST /api/push-subscriptions/test).
//
// Both go from a request, at once (a save's after a short wait, and again if
// refused as unknown: savedPushWaits), to the one device in front of the player.
// So quiet hours, mutes and having used a table in the last hour hold neither
// back, and neither touches a ladder, a wait or last_sent_at (the retinue's
// "Notified …"), or the app-icon badge. Their words are in push_wording.go, and
// they go out through the reminders' pushOne (push_notifications.go). A device
// reported gone is pruned only if it wasn't saved in the last minute, so a
// save's push never prunes.

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"

	"uneasy/db"
	dbgen "uneasy/db/gen"
)

// pushTestLimit caps the tests an account may ask for in an hour, counted by
// CountRecentPushTestsByAccount (DECISIONS, "Notification help"). The
// "Notifications are on" push doesn't count.
const pushTestLimit = 5

// maxPushTestIDLen bounds the id a page gives its test: a UUID is 36.
const maxPushTestIDLen = 64

// savedPushWaits are the waits before each send of the push after a save: it
// goes about 3, 8 and 13 seconds after, until the push service takes it. A
// subscription is made an instant before it is saved, and Google's push service
// may not know it yet: pushes sent then were answered 410 "unsubscribed or
// expired", or accepted and delivered late or never. 2 of 12 real turn-ons were
// still answered 410 at 3 seconds (desktop Chrome, 2026-12-26). The last send
// leaves the push time to arrive inside the 20 seconds a page waits for a test.
var savedPushWaits = [...]time.Duration{3 * time.Second, 5 * time.Second, 5 * time.Second}

// savedPushWait sits out one of savedPushWaits. A variable so that tests can act
// between sends, or not wait at all.
var savedPushWait = time.Sleep

// savedPushTimeout bounds a save's whole run: the waits (13 seconds), every send
// taking all of its pushPostTimeout, and the reads between them.
const savedPushTimeout = 45 * time.Second

// The words a test's answer carries in "result", and a save's in "test". The page
// picks what it says from these, so they don't change.
const (
	testResultSent        = "sent"
	testResultSending     = "sending"        // a save only: the test goes after the answer
	testResultGone        = "gone"           // the push service no longer knows the device
	testResultNotYours    = "unknown_device" // not one of this account's devices
	testResultLimited     = "limited"
	testResultFailed      = "failed"
	testResultUnavailable = "unavailable" // this server can't push
)

// canPush reports whether the server has the VAPID keys a push is signed with.
func canPush() bool { return vapidPublicKey != "" && vapidPrivateKey != "" }

// claimPushTest counts one test against the account's five in an hour and reports
// whether there was room. It must run inside a transaction: the lock on the
// account's row is what makes the count and the insert one step, so two tests
// asked for at once can't both be the fifth.
func claimPushTest(ctx context.Context, q *dbgen.Queries, accountID int64) (bool, error) {
	if _, err := q.LockAccountForPush(ctx, accountID); err != nil {
		return false, err
	}
	n, err := q.CountRecentPushTestsByAccount(ctx, &accountID)
	if err != nil {
		return false, err
	}
	if n >= pushTestLimit {
		return false, nil
	}
	return true, q.InsertPushTest(ctx, &accountID)
}

// deviceOf is a saved device as the send wants it. justSaved keeps it from being
// pruned (pushOne).
func deviceOf(sub dbgen.PushSubscription, justSaved bool) dueSub {
	return dueSub{id: sub.ID, endpoint: sub.Endpoint, p256dh: sub.P256dh, auth: sub.Auth, justSaved: justSaved}
}

// pushesOut counts the runs still going after their requests were answered, so
// that a server shutting down can wait for them (WaitForPushes).
var pushesOut sync.WaitGroup

// pushAfterSave sends p to the device a request has just saved, after that
// request and without holding it up: a slow push service would otherwise keep the
// player's button busy for as long as pushPostTimeout. It has a context of its
// own, which the request's end doesn't cancel. A failure is logged and nothing
// else, and the device is never deleted, since it was just saved (pushOne): a
// player whose browser says on would have nothing saved here. One that really has
// gone is pruned by a later reminder or test.
func pushAfterSave(ctx context.Context, store *db.Store, sub dbgen.PushSubscription, p pushPayload) {
	logger := loggerFromContext(ctx)
	if !canPush() {
		logger.InfoContext(ctx, "push notification (VAPID keys unset)",
			"account_id", sub.AccountID, "title", p.Title)
		return
	}
	own := context.WithoutCancel(ctx)
	wait := savedPushWait
	pushesOut.Go(func() {
		runCtx, cancel := context.WithTimeout(own, savedPushTimeout)
		defer cancel()
		sendSaved(runCtx, store, logger, sub, p, wait)
	})
}

// sendSaved is pushAfterSave's run: a send after each of savedPushWaits, for as
// long as the push service doesn't know the device. Any other refusal, or an
// error, ends it, since that push may have been delivered.
//
// The device is read again before each send. The run ends if it has been turned
// off or taken over by another account, or saved again: that save has a run of
// its own, so two saves close together don't send twice.
func sendSaved(
	ctx context.Context, store *db.Store, logger *slog.Logger, sub dbgen.PushSubscription, p pushPayload,
	wait func(time.Duration),
) {
	payload, err := json.Marshal(p)
	if err != nil {
		logger.ErrorContext(ctx, "push notify: encode payload failed", "err", err, "subscription_id", sub.ID)
		return
	}
	for i, d := range savedPushWaits {
		wait(d)
		current, err := store.Q.GetPushSubscriptionByEndpoint(ctx, dbgen.GetPushSubscriptionByEndpointParams{
			Endpoint: sub.Endpoint, AccountID: sub.AccountID,
		})
		if errors.Is(err, pgx.ErrNoRows) {
			return // nothing to say
		}
		if err != nil {
			logger.WarnContext(ctx, "push notify: read a saved device failed", "err", err, "subscription_id", sub.ID)
			return
		}
		// Every save stamps the row (UpsertPushSubscription).
		if !current.PushSubscription.CreatedAt.Time.Equal(sub.CreatedAt.Time) {
			return
		}
		outcome := pushOne(ctx, store, logger, deviceOf(current.PushSubscription, true), payload)
		if outcome == pushNotKnownYet {
			continue
		}
		if outcome == pushSent && i > 0 {
			logger.InfoContext(ctx, "push notify: a just-saved device took a later send",
				"subscription_id", sub.ID, "send", i+1)
		}
		return
	}
	logger.WarnContext(ctx, "push notify: gave up on a just-saved device the push service doesn't know",
		"subscription_id", sub.ID, "sends", len(savedPushWaits))
}

// WaitForPushes returns once no push is still out, or when ctx ends. Call it when
// the server has stopped taking requests. The channel it returns closes when the
// pushes are in: after a wait that ctx cut short, a test receives from it before
// another sends, or the two race on pushesOut.
func WaitForPushes(ctx context.Context) <-chan struct{} {
	done := make(chan struct{})
	go func() {
		pushesOut.Wait()
		close(done)
	}()
	select {
	case <-done:
	case <-ctx.Done():
	}
	return done
}

// CreatePushTest handles POST /api/push-subscriptions/test (session-authed).
//
// Body: {"endpoint": "...", "test_id": "..."}: one of the account's own saved
// devices, and an id the page made, which comes back to it from the service
// worker once the push has been shown.
//
// Responds 200 {"result": …} for every well-formed request, the server's own
// failures aside, so the page has one answer to choose its words from:
//
//	"sent"            the push service took it
//	"gone"            the push service no longer knows the device; its row is
//	                  deleted, and the answer carries addDeviceState's fields. A
//	                  device saved in the last minute is kept and answers
//	                  "failed": the service may not know it yet
//	"unknown_device"  no device of this account has that endpoint
//	"limited"         five tests already this hour; nothing sent
//	"failed"          the push service refused it, or couldn't be reached
//	"unavailable"     this server has no push keys
//
// The send is made inside the request, which is what lets the answer say what
// became of it; only this request waits on it.
func CreatePushTest(s *db.Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		acct, ok := requireAccount(w, r)
		if !ok {
			return
		}

		var body struct {
			Endpoint string `json:"endpoint"`
			TestID   string `json:"test_id"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			respondErr(w, http.StatusBadRequest, "invalid JSON")
			return
		}
		endpoint, ok := textField(w, "endpoint", body.Endpoint, maxPushEndpointLen)
		if !ok {
			return
		}
		if endpoint == "" {
			respondErr(w, http.StatusBadRequest, "endpoint is required")
			return
		}
		testID, ok := textField(w, "test_id", body.TestID, maxPushTestIDLen)
		if !ok {
			return
		}
		if testID == "" {
			respondErr(w, http.StatusBadRequest, "test_id is required")
			return
		}

		ctx := r.Context()
		answer := func(result string) map[string]any { return map[string]any{"result": result} }
		if !canPush() {
			loggerFromContext(ctx).InfoContext(ctx, "test notification (VAPID keys unset)", "account_id", acct.ID)
			respond(w, http.StatusOK, answer(testResultUnavailable))
			return
		}
		// Found before it is counted, so a wrong endpoint spends none of the five.
		found, err := s.Q.GetPushSubscriptionByEndpoint(ctx, dbgen.GetPushSubscriptionByEndpointParams{
			Endpoint: endpoint, AccountID: acct.ID,
		})
		if errors.Is(err, pgx.ErrNoRows) {
			respond(w, http.StatusOK, answer(testResultNotYours))
			return
		}
		if err != nil {
			respondInternalErr(w, r, "could not look up the device for a test notification", err)
			return
		}
		var claimed bool
		// Committed before the send, so no connection or lock is held while the
		// push service takes its time. A send that fails still counts.
		if err := s.InTx(ctx, func(q *dbgen.Queries) error {
			claimed, err = claimPushTest(ctx, q, acct.ID)
			return err
		}); err != nil {
			respondInternalErr(w, r, "could not check the test notification limit", err)
			return
		}
		if !claimed {
			respond(w, http.StatusOK, answer(testResultLimited))
			return
		}

		payload, err := json.Marshal(testPush(testID))
		if err != nil {
			respondInternalErr(w, r, "could not word the test notification", err)
			return
		}
		switch pushOne(ctx, s, loggerFromContext(ctx), deviceOf(found.PushSubscription, found.JustSaved), payload) {
		case pushSent:
			respond(w, http.StatusOK, answer(testResultSent))
		case pushGone:
			gone := answer(testResultGone)
			addDeviceState(ctx, s.Q, acct.ID, gone)
			respond(w, http.StatusOK, gone)
		case pushNotKnownYet:
			loggerFromContext(ctx).WarnContext(ctx, "push notify: a just-saved device is unknown to the push service",
				"subscription_id", found.PushSubscription.ID)
			respond(w, http.StatusOK, answer(testResultFailed))
		case pushFailed:
			respond(w, http.StatusOK, answer(testResultFailed))
		}
	}
}
