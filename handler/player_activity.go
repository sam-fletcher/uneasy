package handler

// player_activity.go — "last here 2 days ago" and "reminders off" for the
// Retinue header.
//
// Two halves, both small: TouchActivity records that a player has the table on
// screen (written from deliberate foreground events only — see migration 055
// for why neither hub presence nor the chat read marker can stand in for it),
// and buildPlayerActivity turns the roster's raw settings into the verdict the
// header renders.

import (
	"encoding/json"
	"net/http"
	"time"

	"github.com/jackc/pgx/v5/pgtype"

	"uneasy/db"
	dbgen "uneasy/db/gen"
	appMiddleware "uneasy/middleware"
	"uneasy/model"
)

// playerActivityThrottle is how stale last_active_at may get before
// TouchPlayerActivity writes it back.
//
// Same reasoning as middleware's sessionTouchInterval, and the same billing
// concern: the client pings on every tab-visible event, which on a phone is
// frequent, while the header renders coarse buckets where an hour of slack is
// invisible ("last here 3h ago"). The write is a single conditional UPDATE, so
// a throttled call costs one no-op statement and no extra round trip to decide
// it. The smallest bucket the client renders is deliberately wider than this
// interval, so the display can never be more precise than the data.
const playerActivityThrottle = time.Hour

// TouchActivity handles POST /api/tables/{id}/activity.
//
// The optional body {"time_zone": "<IANA name>"} is the browser's zone, which
// quiet hours are kept in. A tab left open on an older build sends no body, so
// a missing or unreadable one is not an error.
//
// Called when the table page loads in a visible tab and when its tab becomes
// visible again, never for a tab nobody has seen.
// Deliberately its own endpoint rather than a bump inside LoadPlayer: that
// middleware also runs for WebSocket reconnects from background tabs, which is
// exactly the stale-tab signal this column exists to avoid being.
//
// Always 204 once the visit is recorded, including when the throttle skipped the
// write or the zone didn't save — the client is fire-and-forget and has nothing
// to do with the answer.
func TouchActivity(s *db.Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		_, player, ok := parseGamePlayer(w, r, s.Q)
		if !ok {
			return
		}
		err := s.Q.TouchPlayerActivity(r.Context(), dbgen.TouchPlayerActivityParams{
			PlayerID:        player.ID,
			ThrottleMinutes: int32(playerActivityThrottle / time.Minute),
		})
		if err != nil {
			respondInternalErr(w, r, "could not record activity", err)
			return
		}
		// Logged and dropped: the browser sends the zone again next time.
		if err := saveTimeZone(r, s.Q); err != nil {
			loggerFromContext(r.Context()).WarnContext(r.Context(), "could not record time zone", "err", err)
		}
		w.WriteHeader(http.StatusNoContent)
	}
}

// maxTimeZoneLen is comfortably past the longest IANA zone name.
const maxTimeZoneLen = 64

// saveTimeZone stores the zone in the request body on the caller's account. The
// session lookup already read the stored one, so this writes only on a change,
// and costs nothing otherwise. A zone Go can't load is ignored: unknown means no
// quiet hours.
func saveTimeZone(r *http.Request, q *dbgen.Queries) error {
	var body struct {
		TimeZone string `json:"time_zone"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		return nil //nolint:nilerr // no body, or one that isn't ours, is not a failure
	}
	acct := appMiddleware.AccountFromContext(r.Context())
	if acct == nil || len(body.TimeZone) > maxTimeZoneLen || loadZone(&body.TimeZone) == nil {
		return nil
	}
	if acct.TimeZone != nil && *acct.TimeZone == body.TimeZone {
		return nil
	}
	return q.UpdateAccountTimeZone(r.Context(), dbgen.UpdateAccountTimeZoneParams{
		ID:       acct.ID,
		TimeZone: body.TimeZone,
	})
}

// timePtr unwraps a nullable Postgres timestamp into the *time.Time the JSON
// shape wants — pgtype.Timestamptz marshals as an object-ish value the
// hand-written frontend types don't model, and every field here is genuinely
// optional.
func timePtr(ts pgtype.Timestamptz) *time.Time {
	if !ts.Valid {
		return nil
	}
	t := ts.Time
	return &t
}

// buildPlayerActivity converts ListPlayerActivityByGame rows into the served
// shape, as they stand at now. Split out from its caller so the verdict logic is
// unit-testable without a database (mirrors formatDiscordMessage / composePush).
//
// The table is told that a seat is muted, whichever mute it is. The mute's end
// reaches it only as reminder_due_at, after quiet hours, and only for a seat with
// a wait's row (reminderDueAt).
func buildPlayerActivity(rows []dbgen.ListPlayerActivityByGameRow, now time.Time) []model.PlayerActivity {
	out := make([]model.PlayerActivity, 0, len(rows))
	for _, row := range rows {
		out = append(out, model.PlayerActivity{
			PlayerID:      row.PlayerID,
			LastActiveAt:  timePtr(row.LastActiveAt),
			Reminder:      reminderState(row, now),
			ReminderMuted: muteRunning(rowMute(row), now),
			ReminderDueAt: reminderDueAt(row, now),
			LastSentAt:    reminderSentAt(row, now),
		})
	}
	return out
}

// reminderState collapses the inputs into one verdict. Order matters, and each
// step is a reason the one below it doesn't get to answer:
//
//   - Notifications off makes everything else moot —
//     UpsertPendingNotification's join skips those accounts entirely.
//   - No device outranks the timer for the same reason it exists: a player
//     with a perfectly good timer and nothing to send to is the silent
//     failure, and saying "reminder due in 6h" would be the exact false
//     promise this type is documented not to make.
//   - A muted seat is next (owner, 2026-12-25: "Reminders muted · next reminder
//     in ~3d", or after a push "Notified 8h ago · muted, …"): reminded if a push
//     has gone about this wait, else muted. It outranks exhausted, since the
//     reminders start again when the mute ends.
//   - Exhausted outranks the two below because all three are read off the same
//     row. A wait past its last reminder keeps its row (and a due_at now in the
//     past) but is never selected again, so trusting due_at here would announce
//     a ping that is never coming. A wait whose mute has run out, and that the
//     check has yet to claim, has its ladder ahead of it again.
//   - Reminded needs a send time: a step that came due with no device to send
//     to counted, but nothing went. The time is of any push that went about the
//     table, a ping at step 0 included (owner, 2026-12-20), so it no longer needs
//     a step.
func reminderState(row dbgen.ListPlayerActivityByGameRow, now time.Time) model.ReminderState {
	step := 0
	if row.ReminderStep != nil && !rowMuteRanOut(row, now) {
		step = int(*row.ReminderStep)
	}
	muted := muteRunning(rowMute(row), now)
	switch {
	case !row.NotificationsOn:
		return model.ReminderOff
	case !row.HasPushDevice:
		return model.ReminderNoDevice
	case muted && row.ReminderSentAt.Valid:
		return model.ReminderReminded
	case muted:
		return model.ReminderMuted
	case step >= reminderSteps:
		return model.ReminderExhausted
	case row.ReminderSentAt.Valid:
		return model.ReminderReminded
	case row.ReminderDueAt.Valid:
		return model.ReminderScheduled
	default:
		return model.ReminderReady
	}
}

// rowMute is the end of a seat of the roster's mute: its own, or the one on
// every table, whichever is later.
func rowMute(row dbgen.ListPlayerActivityByGameRow) pgtype.Timestamptz {
	return laterMute(row.MutedUntil, row.AccountMutedUntil)
}

// rowMuteRanOut is muteRanOut for a seat of the roster.
func rowMuteRanOut(row dbgen.ListPlayerActivityByGameRow, now time.Time) bool {
	return muteRanOut(rowMute(row), row.LadderStartedAt, row.FirstWaitingAt, now)
}

// reminderDueAt is the time the next push about this wait will really go, for
// the states with one coming: scheduled, reminded with a reminder still queued
// (owner, 2026-12-20: the line shows both), and muted. It is nil otherwise, so
// the client never has to decide whether a due time it can see is meaningful. A
// muted seat's next reminder goes when its mute ends (owner, 2026-12-25), and an
// exhausted wait keeps a stale due_at that nothing will ever send. One that
// falls in the player's night waits for their morning.
//
// A seat with no wait's row has no due time, muted or not: the date of a mute is
// the player's own, and the table is told it only for a wait it is waiting out.
// So a wait the check has not seen yet reads muted with no time until it has, and
// a wait that has ended keeps its time until the check drops the row.
func reminderDueAt(row dbgen.ListPlayerActivityByGameRow, now time.Time) *time.Time {
	switch reminderState(row, now) {
	case model.ReminderScheduled, model.ReminderReminded, model.ReminderMuted:
	case model.ReminderReady, model.ReminderNoDevice, model.ReminderOff, model.ReminderExhausted:
		return nil
	}
	// due_at is NOT NULL on a wait's row, so a NULL here is no row.
	if !row.ReminderDueAt.Valid {
		return nil
	}
	at := row.ReminderDueAt
	if muteRunning(rowMute(row), now) || rowMuteRanOut(row, now) {
		at = rowMute(row)
	}
	due := afterQuietHours(at.Time, loadZone(row.TimeZone))
	return &due
}

// reminderSentAt is when the last push went, for the two states that say so.
// A muted wait still reports it: the line still dates the last notification.
func reminderSentAt(row dbgen.ListPlayerActivityByGameRow, now time.Time) *time.Time {
	if state := reminderState(row, now); state != model.ReminderReminded && state != model.ReminderExhausted {
		return nil
	}
	return timePtr(row.ReminderSentAt)
}
