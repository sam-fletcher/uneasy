package handler

// push_notifications.go — the notification tick (adr/NOTIFICATIONS_PLAN.md):
// reconciles pending_notifications against ComputeWaitState's current waitee
// set for every non-ended game (plus any ended game with leftover rows), then
// sends each account at most one push for what has come due across its tables,
// with whatever else is unread or waiting at those tables, moving each wait it
// reminds up its ladder (reminder_ladder.go) and pruning dead subscriptions. Archived tables are left out of all of it. The words are
// in push_wording.go.
//
// NOT notify.go — that's the unrelated Discord webhook for feedback/reset-
// request submissions (adr/FEEDBACK_AND_RESET_PLAN.md). The tick runs from the
// ticker goroutine in cmd/server/main.go (the same pattern as
// expireSessionsDaily), never on the request path. The two pushes a request
// sends (push_at_once.go) share the send, pushOne.
//
// Every time it stamps or compares is the tick's scheduled slot, passed in, not
// now(): sends run one at a time, so now() drifts past the slot, and a due time
// a few seconds after the next slot would slip a whole half hour.

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"log/slog"
	"maps"
	"net"
	"net/http"
	"net/url"
	"slices"
	"time"

	webpush "github.com/SherClockHolmes/webpush-go"
	"github.com/jackc/pgx/v5/pgtype"

	"uneasy/db"
	dbgen "uneasy/db/gen"
	"uneasy/hub"
)

// vapidPublicKey, vapidPrivateKey, and vapidSubject are set once at startup
// by SetVAPIDKeys, mirroring the discordWebhookURL pattern in notify.go.
// Left empty in dev (and any deploy that hasn't set the VAPID_* env vars
// yet) — sendAccount falls back to a structured stdout log instead of sending.
var (
	vapidPublicKey  string
	vapidPrivateKey string
	vapidSubject    string
)

// SetVAPIDKeys configures the VAPID keypair used to sign push messages and
// the "sub" claim identifying this application server to the push service
// (an operator email or https:// URL). Call once from main.go before serving
// requests.
func SetVAPIDKeys(publicKey, privateKey, subject string) {
	vapidPublicKey = publicKey
	vapidPrivateKey = privateKey
	vapidSubject = subject
}

// pushPostTimeout bounds a single push send. Encryption is CPU-bound and
// fast; this is really a network timeout against the push relay (FCM,
// Mozilla autopush, Apple).
const pushPostTimeout = 10 * time.Second

// pushTTLSeconds tells the push relay how long to hold an undelivered
// message before giving up. A day is plenty — by then the next reminder has
// usually gone, so nothing is lost by not holding longer.
const pushTTLSeconds = 24 * 60 * 60

// rideAlongWindow is how far ahead a push reaches for other tables' reminders:
// one due within it goes now, and counts, instead of as a second push (owner,
// 2026-12-12).
const rideAlongWindow = 3 * time.Hour

// sceneNames reads who began sceneID and which of its peers the recipient plays
// (own) or nobody does yet (free). A read that fails leaves its part empty, and
// sceneBody words what is left; it is never a reason to drop the reminder. The
// focus name reads the player row, not the roster, so a failed roster read
// leaves it intact.
func sceneNames(
	ctx context.Context, q *dbgen.Queries, logger *slog.Logger, recipientID, sceneID int64,
) (focus string, own, free []string) {
	warn := func(msg string, err error) {
		logger.WarnContext(ctx, "scene reminder: "+msg, "err", err, "scene_id", sceneID)
	}
	scene, err := q.GetSceneByID(ctx, sceneID)
	if err != nil {
		warn("scene read failed", err)
		return "", nil, nil
	}
	if p, pErr := q.GetPlayerByID(ctx, scene.FocusPlayerID); pErr != nil {
		warn("focus player read failed", pErr)
	} else {
		focus = p.DisplayName
	}
	peers, err := q.ListScenePeers(ctx, sceneID)
	if err != nil {
		warn("peers read failed", err)
		return focus, nil, nil // still worth "alice began a scene"
	}
	ids := make([]int64, 0, len(peers))
	for _, sp := range peers {
		ids = append(ids, sp.PeerAssetID)
	}
	assets, err := q.ListAssetsByIDs(ctx, ids)
	if err != nil {
		warn("peer names read failed", err)
		return focus, nil, nil
	}
	byID := make(map[int64]dbgen.Asset, len(assets))
	for _, a := range assets {
		byID[a.ID] = a
	}
	for _, sp := range peers { // ListScenePeers is ordered by asset id, so the names are stable
		a := byID[sp.PeerAssetID]
		// The owner's main character is theirs, whatever row a swap left it in.
		if a.IsMainCharacter && a.OwnerID == scene.FocusPlayerID {
			continue
		}
		switch {
		case sp.ControllerPlayerID == nil:
			free = append(free, a.Name)
		case *sp.ControllerPlayerID == recipientID:
			own = append(own, a.Name)
		}
	}
	return focus, own, free
}

// tablematesOf loads the display names of everyone at gameID but playerID, for a
// ping's wording (a wait's come with its row). A failed roster read is logged
// and nil comes back, which words the plain copy: the names are decoration on
// the ping, and it is not worth dropping over them.
func tablematesOf(ctx context.Context, q *dbgen.Queries, logger *slog.Logger, gameID, playerID int64) []string {
	roster, err := q.GetPlayersByGame(ctx, gameID)
	if err != nil {
		logger.WarnContext(ctx, "push notify: load roster for ping wording failed",
			"err", err, "game_id", gameID)
		return nil
	}
	var others []string
	for _, p := range roster {
		if p.ID != playerID {
			others = append(others, p.DisplayName)
		}
	}
	return others
}

// RunNotificationTick is one full reconcile+send pass across every game that
// needs it — every non-ended game, plus any ended game with leftover
// pending_notifications rows (reconcileWaitees clears those; see
// ListGamesNeedingNotificationReconcile) — the body of the ticker goroutine in
// cmd/server/main.go. slot is the time the tick was scheduled for
// (NextNotificationSlot). Exported so that goroutine (and tests) can drive it
// directly.
func RunNotificationTick(
	ctx context.Context, store *db.Store, logger *slog.Logger, used TableUse, slot time.Time,
) {
	// Before the reconcile, whose upsert then starts these waits afresh.
	ClearMovedWaits(ctx, store.Q, logger, used.Moves(), slot)
	// Before the send, which reads the holds. If it fails they stand as stored.
	EndUsedPingHolds(ctx, store.Q, logger, used.Uses())
	gameIDs, err := store.Q.ListGamesNeedingNotificationReconcile(ctx)
	if err != nil {
		logger.ErrorContext(ctx, "notification tick: list games failed", "err", err)
		return
	}
	for _, gameID := range gameIDs {
		if err := reconcileWaitees(ctx, store.Q, gameID, slot); err != nil {
			logger.ErrorContext(ctx, "notification tick: reconcile failed", "game_id", gameID, "err", err)
		}
	}
	sendDueNotifications(ctx, store, logger, used, slot)
}

// slotTime is a tick's slot as a query parameter.
func slotTime(t time.Time) pgtype.Timestamptz {
	return pgtype.Timestamptz{Time: t, Valid: true}
}

// ClearMovedWaits ends the waits first seen before their player's last move,
// as remembered in moves. Comparing two checks can't see those: a player who
// moves and is waited on again in between looks like one long wait, and would
// inherit its place on the ladder (DECISIONS, Notifications). It sends nothing
// when nobody has moved. A failure is logged and left: the moves are still
// remembered at the next check.
//
// The check runs it at slot, and the server once more as it shuts down, before
// the memory goes (at is then the time).
func ClearMovedWaits(
	ctx context.Context, q *dbgen.Queries, logger *slog.Logger, moves map[int64]time.Time, at time.Time,
) {
	if len(moves) == 0 {
		return
	}
	var params dbgen.DeleteMovedPendingNotificationsParams
	for playerID, moved := range moves {
		params.PlayerIds = append(params.PlayerIds, playerID)
		params.MovedAts = append(params.MovedAts, slotTime(moved))
	}
	gone, err := q.DeleteMovedPendingNotifications(ctx, params)
	if err != nil {
		logger.ErrorContext(ctx, "notification tick: clear moved waits failed", "err", err)
		return
	}
	if err := stampMoved(ctx, q, gone, at); err != nil {
		logger.ErrorContext(ctx, "notification tick: stamp last moved failed", "err", err)
	}
}

// EndUsedPingHolds ends the day's wait after a pushed ping for every seat that
// has used its table since that push, as remembered in uses (DECISIONS,
// Notifications). A use the hub is told of is kept long enough for a check to
// see it. It sends nothing when no use is remembered. A failure is logged and
// left: the uses are still remembered at the next check.
//
// The check runs it before it reads the holds, and the server once more as it
// shuts down, before the memory goes. A crash loses the uses no check has seen:
// those holds end at the next use or visit, or after the day.
func EndUsedPingHolds(ctx context.Context, q *dbgen.Queries, logger *slog.Logger, uses map[int64]time.Time) {
	if len(uses) == 0 {
		return
	}
	var params dbgen.EndPingHoldsParams
	for playerID, used := range uses {
		params.PlayerIds = append(params.PlayerIds, playerID)
		params.UsedAts = append(params.UsedAts, slotTime(used))
	}
	if err := q.EndPingHolds(ctx, params); err != nil {
		logger.ErrorContext(ctx, "notification tick: end ping holds failed", "err", err)
	}
}

// stampMoved dates the usual hour of the players whose waits have just ended.
func stampMoved(ctx context.Context, q *dbgen.Queries, playerIDs []int64, at time.Time) error {
	if len(playerIDs) == 0 {
		return nil
	}
	return q.StampLastMoved(ctx, dbgen.StampLastMovedParams{Slot: slotTime(at), PlayerIds: playerIDs})
}

// reconcileWaitees deletes any pending_notifications row for a player
// ComputeWaitState no longer names for gameID, then upserts one for each it does
// (skipping accounts with notifications off) — clear-on-act falls out for free,
// and re-blocking later starts a fresh ladder. A wait that ended and began again
// since the last check looks unchanged here: ClearMovedWaits has dropped it.
func reconcileWaitees(ctx context.Context, q *dbgen.Queries, gameID int64, slot time.Time) error {
	ws, err := ComputeWaitState(ctx, q, gameID)
	if err != nil {
		return err
	}
	// != ALL(NULL::bigint[]) is NULL (not true) for every row, which would
	// leave every timer running instead of clearing them — pgx encodes a nil
	// slice as SQL NULL, so an empty-but-non-nil slice must be passed
	// explicitly when nobody is currently waiting.
	playerIDs := ws.ActingPlayerIDs
	if playerIDs == nil {
		playerIDs = []int64{}
	}
	// While the wait is a turn scene, the delete also drops the rows of ladders
	// that should start afresh, so it runs before the upsert.
	departed := dbgen.DeleteDepartedPendingNotificationsParams{
		GameID:         gameID,
		PlayerIds:      playerIDs,
		SpokePlayerIds: []int64{},
		SpokePostIds:   []int64{},
	}
	marks := ws.SceneMarks
	if marks != nil {
		departed.SceneID = &marks.SceneID
		for playerID, post := range marks.Spoke {
			departed.SpokePlayerIds = append(departed.SpokePlayerIds, playerID)
			departed.SpokePostIds = append(departed.SpokePostIds, post)
		}
	}
	gone, err := q.DeleteDepartedPendingNotifications(ctx, departed)
	if err != nil {
		return err
	}
	if err := stampMoved(ctx, q, gone, slot); err != nil {
		return err
	}
	for _, playerID := range ws.ActingPlayerIDs {
		params := dbgen.UpsertPendingNotificationParams{
			GameID:   gameID,
			PlayerID: playerID,
			Slot:     slotTime(slot),
			DueAt:    slotTime(slot.Add(firstReminderDelay)),
			LastOne:  ws.LastOfSeveral,
		}
		if marks != nil {
			spoke := marks.Spoke[playerID]
			params.SceneID, params.SceneSpokePostID = &marks.SceneID, &spoke
			params.SceneOpening, params.SceneWaiting = marks.Opening[playerID], true
		}
		if err := q.UpsertPendingNotification(ctx, params); err != nil {
			return err
		}
	}
	return nil
}

// accountWaits collapses ListNotificationWaits's one row per (wait,
// subscription) into one entry per account, since a push and its quiet hours are
// per account.
type accountWaits struct {
	accountID       int64
	notificationsOn bool
	// mutedUntil is the mute on every table, as listed: the claim matches it.
	mutedUntil pgtype.Timestamptz
	zone       *time.Location
	// lastMoved and lastActive give the usual hour (usualHour).
	lastMoved, lastActive pgtype.Timestamptz
	waits                 []dbgen.ListNotificationWaitsRow // one per unmuted wait, longest first
	mutedWaits            int                              // the waits of muted seats
	subs                  []dueSub
}

// badge is the number for the app icon: every table where it is this account's
// move, muted ones included (the bell silences reminders, but the game is still
// waiting). Ended games and archived tables never reach a, so this matches the
// profile's "Waiting on you".
func (a *accountWaits) badge() int {
	return len(a.waits) + a.mutedWaits
}

type dueSub struct {
	id                     int64
	endpoint, p256dh, auth string
	// justSaved: saved within a minute of the tick's slot (onlyJustSaved).
	justSaved bool
}

// groupByAccount groups rows, preserving their order; slot says which seats are
// still muted.
func groupByAccount(rows []dbgen.ListNotificationWaitsRow, slot time.Time) []*accountWaits {
	var out []*accountWaits
	byID := make(map[int64]*accountWaits)
	seenWait := make(map[int64]bool)
	seenSub := make(map[int64]bool)
	for _, row := range rows {
		a, ok := byID[row.AccountID]
		if !ok {
			a = &accountWaits{
				accountID:       row.AccountID,
				notificationsOn: row.NotificationsOn,
				mutedUntil:      row.AccountMutedUntil,
				zone:            loadZone(row.TimeZone),
				lastMoved:       row.LastMovedAt,
				lastActive:      row.LastActiveAt,
			}
			byID[row.AccountID] = a
			out = append(out, a)
		}
		if !seenWait[row.PlayerID] {
			seenWait[row.PlayerID] = true
			// A muted wait is only counted: it is never listed, reminded or skipped.
			if muteRunning(waitMute(row), slot) {
				a.mutedWaits++
			} else {
				a.waits = append(a.waits, row)
			}
		}
		if row.SubscriptionID != nil && !seenSub[*row.SubscriptionID] {
			seenSub[*row.SubscriptionID] = true
			a.subs = append(a.subs, dueSub{
				id:        *row.SubscriptionID,
				endpoint:  *row.Endpoint,
				p256dh:    *row.P256dh,
				auth:      *row.Auth,
				justSaved: row.JustSaved,
			})
		}
	}
	return out
}

// onlyJustSaved reports whether every device this account has was saved moments
// ago, too new to be sure the push service knows it. Its reminders then wait for
// the next tick outside quiet hours: the claim comes before the send, so one
// refused now would use up a step of the ladder.
func (a *accountWaits) onlyJustSaved() bool {
	return len(a.subs) > 0 && !slices.ContainsFunc(a.subs, func(s dueSub) bool { return !s.justSaved })
}

// waitMute is the end of a listed wait's mute: its seat's own, or the one on
// every table, whichever is later.
func waitMute(w dbgen.ListNotificationWaitsRow) pgtype.Timestamptz {
	return laterMute(w.MutedUntil, w.AccountMutedUntil)
}

// ranOut is muteRanOut for a listed wait: its reminders start again, and the
// first is due now, whatever step it had reached.
func ranOut(w dbgen.ListNotificationWaitsRow, at time.Time) bool {
	return muteRanOut(waitMute(w), w.LadderStartedAt, w.FirstWaitingAt, at)
}

// due reports whether a wait's next reminder has come due at by.
func due(w dbgen.ListNotificationWaitsRow, by time.Time) bool {
	return ranOut(w, by) || int(w.Step) < reminderSteps && !w.DueAt.Time.After(by)
}

// TableUse is what is remembered, since the server started, of each player (one
// seat at one table). The hub is it.
type TableUse interface {
	// LastUsed is when they last used that table, as their pages reported it, or
	// the zero time when nothing is remembered.
	LastUsed(playerID int64) time.Time
	// Moves is when each last made a move, for those remembered.
	Moves() map[int64]time.Time
	// Uses is when each last used their table, for those remembered, those too
	// long ago for LastUsed to skip anything included.
	Uses() map[int64]time.Time
}

// tableUseWindow: any reminder or ping for a player who used that table within
// it is skipped (owner, 2026-12-12). A reminder that has come due falls at least
// an hour after its wait began, so a skipped one only reaches someone who used
// the table after it became their move. (A first reminder that goes early with a
// ping goes only when that ping goes, so never for a used table.) It is how long
// a use counts in the hub, and the hub takes none that old from a page, so the
// two cannot differ. The hub holds a use it has taken for longer (Uses).
const tableUseWindow = hub.UsedMemory

// pingedAlready reports whether a seat has had a push naming a ping (at
// pushedAt, its slot) that it has yet to answer by using the table, less than
// pingRepeatGap ago: a further ping there starts no push (owner, 2026-12-27:
// DECISIONS, Notifications). It asks only what is stored. A use the hub heard of
// has already cleared pushedAt (EndUsedPingHolds), one between the slot and the
// send among them. lastActive is a visit: a push only goes when that stamp is
// over tableUseWindow old, and the visit throttle (playerActivityThrottle) is no
// longer than that, so the first visit after a push is written.
func pingedAlready(pushedAt, lastActive pgtype.Timestamptz, slot time.Time) bool {
	return pushedAt.Valid && slot.Before(pushedAt.Time.Add(pingRepeatGap)) &&
		(!lastActive.Valid || !lastActive.Time.After(pushedAt.Time))
}

// usedLately reports whether playerID used their table within tableUseWindow of
// slot. lastActive is players.last_active_at, which outlives a deploy and hears
// from a page too old to report its input; it is written at most once an hour,
// so it can only miss a use, which errs toward sending.
func usedLately(used TableUse, playerID int64, lastActive pgtype.Timestamptz, slot time.Time) bool {
	since := slot.Add(-tableUseWindow)
	return used.LastUsed(playerID).After(since) || lastActive.Valid && lastActive.Time.After(since)
}

// mayRide reports whether a wait not yet due falls due soon enough to go with a
// push at slot instead (rideAlongWindow). A first reminder goes early only with a
// ping at its own table (pinged), so that one table doesn't buzz twice (owner,
// 2026-12-27: DECISIONS, Notifications); another table's push never brings it.
// A first reminder is at most an hour off, so it is always inside the window.
func mayRide(w dbgen.ListNotificationWaitsRow, slot time.Time, pinged bool) bool {
	return (w.Step > 0 || pinged) && !due(w, slot) && due(w, slot.Add(rideAlongWindow))
}

// skippable is which of an account's waits get no reminder this tick because the
// player used that table in the last hour, by player: those due, and those that
// would ride along, since a ride-along is that table's reminder too. pinged is
// the seats with a ping to send.
func (a *accountWaits) skippable(used TableUse, slot time.Time, pinged map[int64]bool) map[int64]bool {
	out := make(map[int64]bool)
	for _, w := range a.waits {
		rides := mayRide(w, slot, pinged[w.PlayerID])
		if (due(w, slot) || rides) && usedLately(used, w.PlayerID, w.SeatLastActiveAt, slot) {
			out[w.PlayerID] = true
		}
	}
	return out
}

// remindable is which of an account's waits move with this push: those due and
// not skipped, and, if there is a push for them to ride, any that may ride along.
// A skipped wait is no push, so it gives nothing to ride on; a skipped ride-along
// is still among those returned, to count along with the push it would have
// joined. pinged is the seats with a ping to send.
func (a *accountWaits) remindable(
	slot time.Time, pinged, skip map[int64]bool,
) []dbgen.ListNotificationWaitsRow {
	var out []dbgen.ListNotificationWaitsRow
	for _, w := range a.waits {
		if due(w, slot) && !skip[w.PlayerID] {
			out = append(out, w)
		}
	}
	if len(a.subs) == 0 || (len(out) == 0 && len(pinged) == 0) {
		return out
	}
	for _, w := range a.waits {
		if mayRide(w, slot, pinged[w.PlayerID]) {
			out = append(out, w)
		}
	}
	return out
}

// usualHour is the moment whose local time of day stands for when this player
// usually plays (owner, 2026-12-12): their last move at any table, else the last
// time they had any table on screen, else the time this reminder is going. That
// last fallback comes to reminder 2's time of day: reminder 3 goes at the hour
// reminder 2 did, so the steps after it find the same one here.
func usualHour(lastMoved, lastActive pgtype.Timestamptz, slot time.Time) time.Time {
	switch {
	case lastMoved.Valid:
		return lastMoved.Time
	case lastActive.Valid:
		return lastActive.Time
	default:
		return slot
	}
}

// sendDueNotifications sends (or dev-logs) one push to each account with a
// reminder or a ping due at slot. Waits and pings are claimed before the send,
// so a failed or subscription-less send still counts (or it would fire again
// every tick) and an overlapping tick finds nothing left to send.
//
// The push about a table carries all of that table's news (owner, 2026-12-27:
// DECISIONS, Notifications): a due ping brings its wait's reminder, the first
// one included, and a reminder or a ping brings the seat's younger unread pings
// (claimRidingPings). Between tables nothing changes: a table only listed in a
// push brings neither. Once a push has named a ping at a table, pings there
// start no other for a day, or until the player uses it (pingedAlready).
//
// A wait or a ping for a table the player used in the last hour is skipped: it
// counts as sent and nothing goes for it. A page's report landing mid-tick may
// or may not be seen; the next tick has it.
//
// An archived table is left out altogether (owner, 2026-12-12: never listed in a
// push). Its wait stays as it is, neither advanced nor deleted, so the ladder
// carries on from there if the table comes back to life. Its pings are claimed
// and never sent, so that one can't turn up after that.
//
// An account in its quiet hours is left exactly as it was, so the first tick
// from 08:00 finds the same rows still due. A wait that has had its last
// reminder is not due again unless its player restarts it
// (reminder_restart.go): its row sits until they act or the game moves and
// reconcileWaitees clears it.
//
// A player who moves after this tick's reconcile is still listed: the row is
// cleared, and counted, at the next one.
func sendDueNotifications(
	ctx context.Context, store *db.Store, logger *slog.Logger, used TableUse, slot time.Time,
) {
	// The pings are listed first, so that their accounts' waits are read too,
	// and claimed only once those are in hand: a failed read sends nothing and
	// marks nothing.
	found := listDuePings(ctx, store, logger, used, slot)
	rows, err := store.Q.ListNotificationWaits(ctx, dbgen.ListNotificationWaitsParams{
		Slot: slotTime(slot), Steps: reminderSteps, PingAccountIds: found.accountIDs,
	})
	if err != nil {
		logger.ErrorContext(ctx, "notification tick: list waits failed", "err", err)
		return
	}
	archived, err := archivedTables(ctx, store.Q, rows, found.seatGames)
	if err != nil {
		logger.ErrorContext(ctx, "notification tick: read archived tables failed", "err", err)
		return
	}
	rows = slices.DeleteFunc(rows, func(r dbgen.ListNotificationWaitsRow) bool { return archived[r.GameID] })
	for playerID, gameID := range found.seatGames {
		if archived[gameID] {
			found.skip[playerID] = true
		}
	}
	pings := claimDuePings(ctx, store, logger, found.claim, found.skip, found.stale)
	for _, a := range groupByAccount(rows, slot) {
		sendAccount(ctx, store, logger, used, a, pings[a.accountID], slot)
		delete(pings, a.accountID)
	}
	// Accounts pinged with no wait to list: their devices weren't read above.
	for _, accountID := range slices.Sorted(maps.Keys(pings)) {
		subs, err := store.Q.ListPushSubscriptionsByAccount(ctx, accountID)
		if err != nil {
			logger.WarnContext(ctx, "push notify: list subscriptions for ping failed",
				"err", err, "account_id", accountID)
			continue
		}
		a := &accountWaits{accountID: accountID, notificationsOn: true}
		for _, sub := range subs {
			a.subs = append(a.subs, dueSub{id: sub.ID, endpoint: sub.Endpoint, p256dh: sub.P256dh, auth: sub.Auth})
		}
		sendAccount(ctx, store, logger, used, a, pings[accountID], slot)
	}
}

// archivedTables reports which of the tables this tick might push about, those
// of the listed waits and pings (seatGames), are archived. One statement for the
// whole tick, and none when there is nothing to push about.
func archivedTables(
	ctx context.Context, q *dbgen.Queries,
	waits []dbgen.ListNotificationWaitsRow, seatGames map[int64]int64,
) (map[int64]bool, error) {
	gameIDs := slices.Collect(maps.Values(seatGames))
	for _, w := range waits {
		gameIDs = append(gameIDs, w.GameID)
	}
	if len(gameIDs) == 0 {
		return nil, nil
	}
	_, archived, err := loadGames(ctx, q, gameIDs)
	return archived, err
}

// sendAccount sends one account's push for this tick, if it has one: its pings,
// and every waiting table, with the reminded ones moved up their ladders. A
// skipped wait moves up too, and its table is still listed in a push that goes
// for something else.
func sendAccount(
	ctx context.Context, store *db.Store, logger *slog.Logger, used TableUse,
	a *accountWaits, pings []*pingGroup, slot time.Time,
) {
	if !a.notificationsOn {
		// Turned off since the rows were made: nothing to send or schedule.
		for _, w := range a.waits {
			if !due(w, slot) {
				continue
			}
			if err := store.Q.DeletePendingNotification(ctx, w.PlayerID); err != nil {
				logger.WarnContext(ctx, "push notify: clear switched-off timer failed",
					"err", err, "player_id", w.PlayerID)
			}
		}
		return
	}
	if inQuietHours(slot, a.zone) {
		return // their pings were held back too: same zone, same slot
	}
	// A ping is claimed already and won't come round again, so with one the push
	// goes now.
	if len(pings) == 0 && a.onlyJustSaved() {
		return
	}
	pinged := make(map[int64]bool, len(pings))
	for _, p := range pings {
		pinged[p.playerID] = true
	}
	skip := a.skippable(used, slot, pinged)
	remind := a.remindable(slot, pinged, skip)
	counts := advanceWaits(ctx, store, logger, a, remind, skip, len(pings) > 0, slot)
	var reminded []int64
	for playerID := range counts {
		if !skip[playerID] {
			reminded = append(reminded, playerID)
		}
	}
	if len(reminded) == 0 && len(pings) == 0 {
		return // nothing due, or all of it skipped, or another tick took it
	}
	// Only now, with a push about to go: a young ping claimed any earlier could be
	// stamped as announced and never sent.
	if len(a.subs) > 0 {
		pings = claimRidingPings(ctx, store, logger, pings, reminded, slot)
	}
	stampPings(ctx, store, logger, a, pings, slot)
	if vapidPublicKey == "" || vapidPrivateKey == "" {
		logger.InfoContext(ctx, "push notification (VAPID keys unset)",
			"account_id", a.accountID, "subscriptions", len(a.subs),
			"waiting_tables", len(a.waits), "reminded", len(reminded), "pinged_tables", len(pings))
		return
	}
	if len(a.subs) == 0 {
		return
	}
	payload, err := encodePush(pushTables(ctx, store.Q, logger, a.waits, counts, skip, pings, slot), a.badge())
	if err != nil {
		logger.ErrorContext(ctx, "notification tick: encode payload failed", "err", err, "account_id", a.accountID)
		return
	}
	deliverPush(ctx, store, logger, a.subs, payload)
}

// stampPings records that this push names these seats' pings: the retinue's
// "Notified …" line dates from it, and so does the day before another ping there
// starts a push (StampPinged). Nothing is stamped with no device to send to, and
// the stamp is made before the send, so a failed send still counts. The pings are
// the claimed ones, so a skipped ping (the table in use, an archived table) is
// not among them. If the statement fails, this push starts no day's wait and
// dates no line: one extra ping at most, on a database error.
func stampPings(
	ctx context.Context, store *db.Store, logger *slog.Logger,
	a *accountWaits, pings []*pingGroup, slot time.Time,
) {
	if len(a.subs) == 0 || len(pings) == 0 {
		return
	}
	ids := make([]int64, 0, len(pings))
	for _, p := range pings {
		ids = append(ids, p.playerID)
	}
	err := store.Q.StampPinged(ctx, dbgen.StampPingedParams{
		AccountID: a.accountID, SentAt: slotTime(slot), PlayerIds: ids,
	})
	if err != nil {
		logger.WarnContext(ctx, "push notify: stamp pinged seats failed", "err", err, "account_id", a.accountID)
	}
}

// pushTables gathers what an account's push says: a line per waiting table, in
// the order they started waiting, then any table that only pinged.
func pushTables(
	ctx context.Context, q *dbgen.Queries, logger *slog.Logger,
	waits []dbgen.ListNotificationWaitsRow, counts map[int64]int, skip map[int64]bool,
	pings []*pingGroup, slot time.Time,
) []pushTable {
	pinged := make(map[int64]*pingGroup, len(pings))
	for _, p := range pings {
		pinged[p.playerID] = p
	}
	tables := make([]pushTable, 0, len(waits)+len(pings))
	for _, w := range waits {
		count, moved := counts[w.PlayerID]
		fresh := ranOut(w, slot)
		if !moved && !fresh {
			count = int(w.Step)
		}
		reminded := moved && !skip[w.PlayerID]
		t := pushTable{gameID: w.GameID, others: w.Tablemates, move: &pushMove{
			waited:   slot.Sub(w.FirstWaitingAt.Time),
			count:    count,
			reminded: reminded,
			lastOne:  w.LastOne,
			backOn:   reminded && fresh,
		}}
		if w.SceneID != nil {
			yours := w.SceneOwnerID == w.PlayerID
			t.move.scene = &pushMoveScene{owner: w.SceneOwnerName, yours: yours}
			// The first reminder of a wait that began with the scene keeps the
			// words a scene's start had (DECISIONS, "Who the scene waits on"). A
			// ladder started again, after a mute or by a restart, takes the
			// ordinary words.
			restarted := fresh || w.LadderStartedAt.Valid
			if t.move.reminded && count == 1 && w.SceneOpening && !yours && !restarted {
				focus, own, free := sceneNames(ctx, q, logger, w.PlayerID, *w.SceneID)
				t.move.opening = &pushScene{focus: focus, own: own, free: free}
			}
		}
		if p := pinged[w.PlayerID]; p != nil {
			t.ping = &pushPing{authors: p.authors}
			delete(pinged, w.PlayerID)
		}
		tables = append(tables, t)
	}
	for _, p := range slices.SortedFunc(maps.Values(pinged), func(x, y *pingGroup) int {
		return cmp.Compare(x.gameID, y.gameID)
	}) {
		tables = append(tables, pushTable{
			gameID: p.gameID,
			others: tablematesOf(ctx, q, logger, p.gameID, p.playerID),
			ping:   &pushPing{authors: p.authors},
		})
	}
	return tables
}

// pingGroup is every ping claimed this tick for one player (seat), grouped so
// they are worded once however many posts mentioned them.
type pingGroup struct {
	playerID int64
	gameID   int64
	// authors are the pinging players' display names, never a peer's, in order
	// of first mention.
	authors   []string
	authorIDs []int64
}

// add names a pinging player, once.
func (g *pingGroup) add(authorID int64, name string) {
	if slices.Contains(g.authorIDs, authorID) {
		return
	}
	g.authorIDs = append(g.authorIDs, authorID)
	g.authors = append(g.authors, name)
}

// pingKey names one ping: a post's mention of one player.
type pingKey struct {
	postID, playerID int64
}

// duePings is what listDuePings found.
type duePings struct {
	claim dbgen.ClaimDueMentionsParams
	// skip is the players whose pings are claimed and never sent.
	skip map[int64]bool
	// stale are the pings in claim that are older than pingMaxAge at the slot:
	// claimed so they are stamped, and never sent. Keyed by ping, not player, so
	// that an old ping does not silence a newer one to the same player.
	stale map[pingKey]bool
	// seatGames is the game of every player with a ping to send in claim. A player
	// whose only pings are stale is left out: they are never sent, so nothing needs
	// their table checked for an archive.
	seatGames map[int64]int64
	// accountIDs are those with a ping to send, unless its table proves archived.
	accountIDs []int64
}

// pingIsStale is whether a ping written at created is too old to push at slot.
// The age is counted against the tick's slot, not the clock, so a tick is
// judged the same whenever it runs. Exactly pingMaxAge old still goes.
func pingIsStale(created time.Time, slot time.Time) bool {
	return created.Before(slot.Add(-pingMaxAge))
}

// listDuePings lists every ping due at slot, and whose they are. The pings of
// anyone in their quiet hours are decided here, before the claim stamps
// announced_at, so a held one is still unannounced in the morning. A failed list
// sends nothing: nothing was marked, so the next tick finds them again.
//
// The pings of a player who used that table in the last hour are claimed with
// the rest and named in skip, so they are stamped and never sent: a ping happens
// once, and this was it.
//
// The pings of a player already told of one there (pingedAlready) are left out of
// the claim, so they stay unannounced: a later check lists them again, and a push
// going about that table takes them sooner (claimRidingPings).
//
// A ping older than pingMaxAge at the slot is claimed with the rest, so it is
// stamped and never sent, and is not named in skip or in accountIDs. Its player
// keeps any newer ping this tick: only the old ping's own key is stale. It is
// left unread in the app, since stamping announced_at never touches the read
// marker. Like the rest, it is claimed only when the player is out of quiet
// hours, so one that expires in the night is stamped in the morning.
func listDuePings(
	ctx context.Context, store *db.Store, logger *slog.Logger, used TableUse, slot time.Time,
) duePings {
	out := duePings{
		skip:      make(map[int64]bool),
		stale:     make(map[pingKey]bool),
		seatGames: make(map[int64]int64),
	}
	out.claim.Slot = slotTime(slot)
	found, err := store.Q.ListDueMentions(ctx, slotTime(slot.Add(-pingHold)))
	if err != nil {
		logger.ErrorContext(ctx, "notification tick: list due mentions failed", "err", err)
		return out
	}
	for _, d := range found {
		if inQuietHours(slot, loadZone(d.TimeZone)) {
			continue
		}
		stale := pingIsStale(d.CreatedAt.Time, slot)
		usedNow := !stale && usedLately(used, d.PlayerID, d.LastActiveAt, slot)
		if !stale && !usedNow && pingedAlready(d.PingPushedAt, d.LastActiveAt, slot) {
			continue
		}
		out.claim.PostIds = append(out.claim.PostIds, d.PostID)
		out.claim.PlayerIds = append(out.claim.PlayerIds, d.PlayerID)
		if stale {
			out.stale[pingKey{d.PostID, d.PlayerID}] = true
			continue
		}
		out.seatGames[d.PlayerID] = d.GameID
		if usedNow {
			out.skip[d.PlayerID] = true
			continue
		}
		out.accountIDs = append(out.accountIDs, d.AccountID)
	}
	return out
}

// claimDuePings claims the listed pings and groups them by account, then by
// player, leaving out the players in skip and the pings in stale. A failed claim
// is logged and sends nothing: nothing was marked.
func claimDuePings(
	ctx context.Context, store *db.Store, logger *slog.Logger,
	claim dbgen.ClaimDueMentionsParams, skip map[int64]bool, stale map[pingKey]bool,
) map[int64][]*pingGroup {
	out := make(map[int64][]*pingGroup)
	if len(claim.PostIds) == 0 {
		return out // nothing to stamp: don't spend the statement
	}
	rows, err := store.Q.ClaimDueMentions(ctx, claim)
	if err != nil {
		logger.ErrorContext(ctx, "notification tick: claim due mentions failed", "err", err)
		return out
	}
	byPlayer := make(map[int64]*pingGroup)
	for _, r := range rows {
		// A stale ping is claimed, so stamped, and never grouped: it is never sent,
		// and nothing dates a wait from it. Its player's newer pings still go.
		if stale[pingKey{r.PostID, r.PlayerID}] {
			continue
		}
		// A group exists only once a row names an author, so it never reaches
		// mentionBody with nobody to name. A system post has none: that includes a
		// scene start's ping stored by an older server, claimed and never sent.
		if skip[r.PlayerID] || r.AuthorID == nil || r.AuthorName == nil {
			continue
		}
		g, ok := byPlayer[r.PlayerID]
		if !ok {
			g = &pingGroup{playerID: r.PlayerID, gameID: r.GameID}
			byPlayer[r.PlayerID] = g
			out[r.AccountID] = append(out[r.AccountID], g)
		}
		g.add(*r.AuthorID, *r.AuthorName)
	}
	return out
}

// claimRidingPings claims the other unread pings of every seat this push is
// about, those with a reminder going (reminded) or a ping already in it, and
// returns pings with them added (owner, 2026-12-27: they go now, not as a second
// push). That is the ones not yet due, and those held because the seat had
// already been told of one (pingedAlready). One statement claims and reads, so an overlapping tick finds nothing.
// A ping over pingMaxAge is left for the ordinary claim to stamp, and a failed
// claim is logged and leaves them all to go in their own time.
func claimRidingPings(
	ctx context.Context, store *db.Store, logger *slog.Logger,
	pings []*pingGroup, reminded []int64, slot time.Time,
) []*pingGroup {
	seats := slices.Clone(reminded)
	byPlayer := make(map[int64]*pingGroup, len(pings))
	for _, p := range pings {
		byPlayer[p.playerID] = p
		if !slices.Contains(seats, p.playerID) {
			seats = append(seats, p.playerID)
		}
	}
	rows, err := store.Q.ClaimRidingMentions(ctx, dbgen.ClaimRidingMentionsParams{
		Slot: slotTime(slot), PlayerIds: seats, CreatedSince: slotTime(slot.Add(-pingMaxAge)),
	})
	if err != nil {
		logger.ErrorContext(ctx, "notification tick: claim riding mentions failed", "err", err)
		return pings
	}
	for _, r := range rows {
		if r.AuthorID == nil || r.AuthorName == nil {
			continue // a system post's, never sent (claimDuePings)
		}
		g, ok := byPlayer[r.PlayerID]
		if !ok {
			g = &pingGroup{playerID: r.PlayerID, gameID: r.GameID}
			byPlayer[r.PlayerID] = g
			pings = append(pings, g)
		}
		g.add(*r.AuthorID, *r.AuthorName)
	}
	return pings
}

// maxPushRedirects is how many a push follows, as Go's own client would.
const maxPushRedirects = 10

// pushClient posts every push. It follows a redirect only if the message goes
// with it, and only to another https address: a saved address is checked to be
// https (isHTTPSURL), and a redirect to plain http would undo that. A redirect it
// won't follow is the answer, and so a failed send.
var pushClient = &http.Client{
	CheckRedirect: func(req *http.Request, via []*http.Request) error {
		// After a 301, 302 or 303 Go asks again with a GET and no body, whose 2xx
		// would read as a push sent. A 307 or 308 posts the message again.
		if req.Method != via[0].Method || req.URL.Scheme != "https" || len(via) >= maxPushRedirects {
			return http.ErrUseLastResponse
		}
		return nil
	},
}

// sendPushFunc is sendPush behind a variable so tests can capture exactly what
// would go out (title, body, tag) without decrypting a real push message.
var sendPushFunc = sendPush

// deliverPush sends payload to every subscription, pruning the dead ones. A
// refusal, a just-saved device's "gone" included, is logged and nothing more: the
// reminder or ping it was counts as sent.
func deliverPush(ctx context.Context, store *db.Store, logger *slog.Logger, subs []dueSub, payload []byte) {
	for _, sub := range subs {
		if pushOne(ctx, store, logger, sub, payload) == pushNotKnownYet {
			logger.WarnContext(ctx, "push notify: a just-saved device is unknown to the push service",
				"subscription_id", sub.id)
		}
	}
}

// pushOutcome is what became of one send.
type pushOutcome int

const (
	pushSent pushOutcome = iota
	// pushGone: the push service no longer knows the subscription, and its row is pruned.
	pushGone
	// pushNotKnownYet: the push service said gone of a subscription saved moments
	// ago, which isn't believed. Nothing is pruned, and the push was not delivered.
	pushNotKnownYet
	pushFailed
)

// pushOne sends payload to one subscription, pruning it if the push service
// reports it gone. A prune that fails is logged and the answer is still pushGone:
// the next send to the row finds the same.
//
// A subscription saved in the last minute is not pruned (PrunePushSubscription):
// Google's push service can answer "gone" for one it doesn't know yet
// (savedPushWaits). What to do about it, and what to log, is the caller's.
func pushOne(ctx context.Context, store *db.Store, logger *slog.Logger, sub dueSub, payload []byte) pushOutcome {
	start := time.Now()
	prune, sendErr := sendPushFunc(ctx, sub.endpoint, sub.p256dh, sub.auth, payload)
	if sendErr != nil {
		logger.WarnContext(ctx, "push notify: send failed", "err", sendErr, "subscription_id", sub.id)
		return pushFailed
	}
	if !prune {
		// Logged so that a player who says a notification never came can be
		// checked against the logs (docs/OPERATIONS.md). Only the push service's
		// host is logged: the rest of the endpoint is a secret address.
		logger.InfoContext(ctx, "push notify: accepted", "subscription_id", sub.id,
			"push_host", endpointHost(sub.endpoint), "duration_ms", time.Since(start).Milliseconds())
		return pushSent
	}
	kept, err := store.Q.PrunePushSubscription(ctx, sub.id)
	if err != nil {
		logger.WarnContext(ctx, "push notify: prune failed", "err", err, "subscription_id", sub.id)
		return pushGone
	}
	if kept {
		return pushNotKnownYet
	}
	// The push service said gone and the row is removed. The line lets a player's
	// missing notification be traced to a dead device (docs/OPERATIONS.md).
	logger.InfoContext(ctx, "push notify: device gone, removed", "subscription_id", sub.id,
		"push_host", endpointHost(sub.endpoint))
	return pushGone
}

// withoutEndpoint is a failed send's cause without the endpoint. The HTTP client
// and url.Parse wrap the cause in a *url.Error whose text is the whole request
// address, secret path included, and a dial error's *net.OpError adds the host
// and port. Both wrappers go; the operation and the cause stay, and errors.Is
// still finds a cause such as context.Canceled.
func withoutEndpoint(err error) error {
	if uerr, ok := errors.AsType[*url.Error](err); ok {
		err = uerr.Err
	}
	if opErr, ok := errors.AsType[*net.OpError](err); ok {
		return fmt.Errorf("%s: %w", opErr.Op, opErr.Err)
	}
	return err
}

// endpointHost is the push service's host name, the one part of a subscription's
// endpoint that may be logged. The rest of the address is a secret. "" if it
// doesn't parse.
func endpointHost(endpoint string) string {
	u, err := url.Parse(endpoint)
	if err != nil {
		return ""
	}
	return u.Hostname()
}

// sendPush POSTs one encrypted push message to a subscription's endpoint.
// Returns prune=true when the relay responds 404/410 — the standard signal
// that the subscription is dead and its row should be deleted, per the Web
// Push protocol — and an error for any other answer that isn't a 2xx, so that a
// refused message never reads as sent. No retries: the wait moves up its ladder
// regardless, so the next word is the next reminder.
func sendPush(ctx context.Context, endpoint, p256dh, auth string, payload []byte) (prune bool, err error) {
	sendCtx, cancel := context.WithTimeout(ctx, pushPostTimeout)
	defer cancel()

	// Urgency high: with no Urgency header a push counts as "normal", which the
	// push service may hold while a phone sleeps (Doze). Every push here shows a
	// notification, which is what high is for, so every one asks for it
	// (docs/decisions/notifications.md).
	resp, err := webpush.SendNotificationWithContext(sendCtx, payload, &webpush.Subscription{
		Endpoint: endpoint,
		Keys:     webpush.Keys{Auth: auth, P256dh: p256dh},
	}, &webpush.Options{
		Subscriber:      vapidSubject,
		VAPIDPublicKey:  vapidPublicKey,
		VAPIDPrivateKey: vapidPrivateKey,
		TTL:             pushTTLSeconds,
		Urgency:         webpush.UrgencyHigh,
		HTTPClient:      pushClient,
	})
	if err != nil {
		return false, withoutEndpoint(err)
	}
	defer func() { _ = resp.Body.Close() }()
	switch {
	case resp.StatusCode == http.StatusNotFound || resp.StatusCode == http.StatusGone:
		return true, nil
	case resp.StatusCode < http.StatusOK || resp.StatusCode >= http.StatusMultipleChoices:
		return false, fmt.Errorf("push service answered %d %s", resp.StatusCode, http.StatusText(resp.StatusCode))
	}
	return false, nil
}

// advanceWaits moves waits up their ladders, in one statement: those in remind,
// and the skipped due ones, which count as sent. It returns the reminder count of
// each it moved. A wait whose mute has run out starts its ladder again here, from
// slot, and the statement clears the seat's mute. The ones in remind not yet due
// are ride-alongs, moved only if a due one was reminded about or pinged, skipped
// or not. last_sent_at, which the
// retinue's "Notified …" line dates from, is set only where a push is really
// going: not for a skipped wait, and not with no device to send to.
func advanceWaits(
	ctx context.Context, store *db.Store, logger *slog.Logger,
	a *accountWaits, remind []dbgen.ListNotificationWaitsRow, skip map[int64]bool,
	pinged bool, slot time.Time,
) map[int64]int {
	waits := slices.Clone(remind)
	for _, w := range a.waits {
		if skip[w.PlayerID] && due(w, slot) {
			waits = append(waits, w)
		}
	}
	if len(waits) == 0 {
		return nil
	}
	params := dbgen.AdvancePendingNotificationsParams{
		AccountID: a.accountID, AccountMutedUntil: a.mutedUntil, Pinged: pinged, Slot: slotTime(slot),
	}
	if len(a.subs) > 0 {
		params.SentAt = slotTime(slot)
	}
	counts := make(map[int64]int, len(waits))
	for _, row := range waits {
		w := reminderWait{
			sent:      int(row.Step),
			waitStart: ladderStart(row.LadderStartedAt, row.FirstWaitingAt),
			usual:     usualHour(a.lastMoved, a.lastActive, slot),
			zone:      a.zone,
		}
		fresh := ranOut(row, slot)
		if fresh {
			w.sent, w.waitStart = 0, slot
		}
		sent, nextDue := w.advance(slot)
		counts[row.PlayerID] = sent
		params.PlayerIds = append(params.PlayerIds, row.PlayerID)
		params.WaitingSince = append(params.WaitingSince, row.FirstWaitingAt)
		params.Rides = append(params.Rides, !due(row, slot))
		params.Skips = append(params.Skips, skip[row.PlayerID])
		params.FromSteps = append(params.FromSteps, int32(row.Step))
		params.ToSteps = append(params.ToSteps, int32(sent))
		params.DueAts = append(params.DueAts, slotTime(nextDue))
		params.MutedUntils = append(params.MutedUntils, row.MutedUntil)
		params.LadderStarts = append(params.LadderStarts, row.LadderStartedAt)
		params.Fresh = append(params.Fresh, fresh)
	}
	moved, err := store.Q.AdvancePendingNotifications(ctx, params)
	if err != nil {
		logger.WarnContext(ctx, "push notify: advance reminders failed", "err", err, "account_id", a.accountID)
		return nil
	}
	out := make(map[int64]int, len(moved))
	for _, playerID := range moved {
		out[playerID] = counts[playerID]
	}
	return out
}
