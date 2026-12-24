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
// shape. Split out from its caller so the verdict logic is unit-testable
// without a database (mirrors formatDiscordMessage / composePush).
func buildPlayerActivity(rows []dbgen.ListPlayerActivityByGameRow) []model.PlayerActivity {
	out := make([]model.PlayerActivity, 0, len(rows))
	for _, row := range rows {
		out = append(out, model.PlayerActivity{
			PlayerID:      row.PlayerID,
			LastActiveAt:  timePtr(row.LastActiveAt),
			Reminder:      reminderState(row),
			ReminderMuted: reminderMutedAfterPush(row),
			ReminderDueAt: reminderDueAt(row),
			LastSentAt:    reminderSentAt(row),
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
//   - Exhausted outranks the two below because all three are read off the same
//     row. A wait past its last reminder keeps its row (and a due_at now in the
//     past) but is never selected again, so trusting due_at here would announce
//     a ping that is never coming.
//   - Reminded needs a send time: a step that came due with no device to send
//     to counted, but nothing went. The time is of any push that went about the
//     table, a ping at step 0 included (owner, 2026-12-20), so it no longer needs
//     a step. A muted wait that has had a push is reminded too, with
//     reminderMutedAfterPush set.
//   - Muted is the verdict for a muted wait with nothing sent yet, which would
//     otherwise be scheduled (owner, 2026-12-24: "Reminders muted", in place of
//     "Reminder due in ~40m", which never came). A muted wait always has a timer,
//     since its row's due_at is NOT NULL, so it is never ready. Off, no device,
//     exhausted and reminded all come first: each is true with or without the
//     mute, and tells the table more.
func reminderState(row dbgen.ListPlayerActivityByGameRow) model.ReminderState {
	step := 0
	if row.ReminderStep != nil {
		step = int(*row.ReminderStep)
	}
	switch {
	case !row.NotificationsOn:
		return model.ReminderOff
	case !row.HasPushDevice:
		return model.ReminderNoDevice
	case step >= reminderSteps:
		return model.ReminderExhausted
	case row.ReminderSentAt.Valid:
		return model.ReminderReminded
	case row.ReminderMuted:
		return model.ReminderMuted
	case row.ReminderDueAt.Valid:
		return model.ReminderScheduled
	default:
		return model.ReminderReady
	}
}

// reminderMutedAfterPush is whether a reminded wait is muted, so its line says
// so after the last notification. Only a reminded wait carries the flag: a muted
// wait with nothing sent is the ReminderMuted state itself.
func reminderMutedAfterPush(row dbgen.ListPlayerActivityByGameRow) bool {
	return row.ReminderMuted && reminderState(row) == model.ReminderReminded
}

// reminderDueAt is the time the next push about this wait will really go, for
// the two states with one coming: scheduled, and reminded with a reminder still
// queued (owner, 2026-12-20: the line shows both). It is nil otherwise, so the
// client never has to decide whether a due time it can see is meaningful. A
// muted wait never gets one, since no reminder will go to it (owner, 2026-12-24),
// and an exhausted wait keeps a stale due_at that nothing will ever send. One
// that falls in the player's night waits for their morning.
func reminderDueAt(row dbgen.ListPlayerActivityByGameRow) *time.Time {
	state := reminderState(row)
	pending := state == model.ReminderScheduled ||
		(state == model.ReminderReminded && !row.ReminderMuted)
	if !pending {
		return nil
	}
	due := afterQuietHours(row.ReminderDueAt.Time, loadZone(row.TimeZone))
	return &due
}

// reminderSentAt is when the last push went, for the two states that say so.
// A muted wait still reports it: the line still dates the last notification.
func reminderSentAt(row dbgen.ListPlayerActivityByGameRow) *time.Time {
	if state := reminderState(row); state != model.ReminderReminded && state != model.ReminderExhausted {
		return nil
	}
	return timePtr(row.ReminderSentAt)
}
