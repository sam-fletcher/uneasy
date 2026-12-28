package handler

// reminder_ladder.go — when turn reminders go (owner, 2026-12-12). One ladder of
// five for everyone, held overnight in the player's own time zone:
//
//  1. an hour after the wait begins, or sooner with a ping at its table
//     (push_notifications.go);
//  2. nine hours after reminder 1;
//  3. at the player's usual hour, the first time it comes round at least 12
//     hours after reminder 2;
//  4. at the usual hour on day 3 (the wait's start date plus three days);
//  5. at the usual hour on day 7, and no more after it.
//
// Steps 1–3 are timed from when the previous reminder actually went, so a held
// or late one moves the rest along with it. Nothing goes from 23:00 to 08:00 in
// the player's zone; what fell due overnight goes at the first tick from 08:00.
// A usual hour in that night is the morning's first tick.
//
// Everything here is pure: push_notifications.go supplies the tick's slot and
// the player's zone and usual hour, and stores what comes back.

import "time"

const (
	// reminderSteps is how many reminders one ladder sends. A wait gets one
	// ladder, and another each time it is started again (mute.go,
	// reminder_restart.go).
	reminderSteps = 5

	// firstReminderDelay is when the first reminder falls due. It goes sooner only
	// with a ping at its table (mayRide).
	firstReminderDelay  = time.Hour
	secondReminderDelay = 9 * time.Hour
	thirdReminderGap    = 12 * time.Hour

	// The day-numbered steps count whole dates from the wait's start date.
	fourthReminderDay = 3
	fifthReminderDay  = 7

	// Nothing is pushed from quietFromHour to quietUntilHour, local time.
	quietFromHour  = 23
	quietUntilHour = 8

	// pingHold is how long an unread ping waits before it reminds (owner,
	// 2026-12-12: an hour for everyone, quiet hours applied). One goes sooner in
	// a push that is already going about its table (claimRidingPings).
	pingHold = time.Hour

	// pingRepeatGap is how long after a push that named a ping at a table a
	// further ping there starts no push of its own, unless the player uses the
	// table first (owner, 2026-12-27: once, then daily). Once it is over, exactly
	// this long after, the ping may go.
	pingRepeatGap = 24 * time.Hour

	// pingMaxAge is how old a ping may be and still be pushed, counted from when
	// it was written to the tick's slot (owner, 2026-12-24: the age at which a
	// wait's reminders stop too). An older ping is stamped and never sent: a
	// player who turned notifications back on after weeks away must not be pushed
	// about a ping from weeks ago. It stays unread in the app. Exactly this age
	// still goes.
	pingMaxAge = 7 * 24 * time.Hour
)

// The tick runs at :15 and :45 by the clock, not from whenever the server
// booted, so that 08:00 in a whole-, half- or quarter-hour zone is reached
// within fifteen minutes.
const (
	notificationTickInterval = 30 * time.Minute
	notificationTickOffset   = 15 * time.Minute
)

// NextNotificationSlot is the first scheduled tick strictly after now.
func NextNotificationSlot(now time.Time) time.Time {
	return now.UTC().Add(-notificationTickOffset).
		Truncate(notificationTickInterval).
		Add(notificationTickInterval + notificationTickOffset)
}

// NearestNotificationSlot is the scheduled tick closest to now: the one a
// sleeping ticker meant to wake for, unless it overslept by a quarter hour or
// more.
func NearestNotificationSlot(now time.Time) time.Time {
	return NextNotificationSlot(now.Add(-notificationTickInterval / 2))
}

// loadZone resolves an account's stored IANA zone name. nil means unknown: no
// quiet hours, and dates and times of day are read in UTC.
func loadZone(name *string) *time.Location {
	if name == nil || !validZoneName(*name) {
		return nil
	}
	loc, err := time.LoadLocation(*name)
	if err != nil {
		return nil
	}
	return loc
}

// validZoneName rejects the two names LoadLocation accepts that are not a
// browser's IANA zone: "" (it means UTC) and "Local" (the server's own).
func validZoneName(name string) bool {
	return name != "" && name != "Local"
}

// inQuietHours reports whether t falls in loc's night. Never for an unknown zone.
func inQuietHours(t time.Time, loc *time.Location) bool {
	if loc == nil {
		return false
	}
	hour := t.In(loc).Hour()
	return hour >= quietFromHour || hour < quietUntilHour
}

// afterQuietHours is t, or the 08:00 that ends the night t falls in.
func afterQuietHours(t time.Time, loc *time.Location) time.Time {
	if !inQuietHours(t, loc) {
		return t
	}
	local := t.In(loc)
	y, m, d := local.Date()
	if local.Hour() >= quietFromHour {
		d++
	}
	return time.Date(y, m, d, quietUntilHour, 0, 0, 0, loc)
}

// reminderWait is what the ladder needs to know about one unanswered wait.
type reminderWait struct {
	// sent is how many reminders have counted so far.
	sent int
	// waitStart is the slot at which the tick first saw the wait.
	waitStart time.Time
	// usual is a moment at the player's usual hour; only its local time of day
	// is read.
	usual time.Time
	// zone is nil when unknown.
	zone *time.Location
}

// atUsualTime is the usual time of day on the date `days` after day's, both read
// in the wait's zone. A usual time in the night is the morning's first tick, and
// has to be before any date is worked out (owner, 2026-12-12): held only at send
// time, 02:00 would put a day and a half between reminders 2 and 3, and 23:30
// would turn day 3 into day 4.
func (w reminderWait) atUsualTime(day time.Time, days int) time.Time {
	loc := w.zone
	if loc == nil {
		loc = time.UTC
	}
	y, m, d := day.In(loc).Date()
	if inQuietHours(w.usual, w.zone) {
		morning := time.Date(y, m, d+days, quietUntilHour, 0, 0, 0, loc)
		// The tick, not 08:00 itself: reminder 3 wants a time no earlier than a
		// tick, and 08:00 is just short of a morning's 08:15.
		return NextNotificationSlot(morning.Add(-time.Nanosecond)).In(loc)
	}
	hour, minute, _ := w.usual.In(loc).Clock()
	return time.Date(y, m, d+days, hour, minute, 0, 0, loc)
}

// due is when reminder number step (2–5) falls due, before quiet hours, given
// that the one before it went out at prev.
func (w reminderWait) due(step int, prev time.Time) time.Time {
	switch step {
	case 2:
		return prev.Add(secondReminderDelay)
	case 3:
		earliest := prev.Add(thirdReminderGap)
		if at := w.atUsualTime(earliest, 0); !at.Before(earliest) {
			return at
		}
		return w.atUsualTime(earliest, 1)
	case 4:
		return w.atUsualTime(w.waitStart, fourthReminderDay)
	default:
		return w.atUsualTime(w.waitStart, fifthReminderDay)
	}
}

// advance records that a reminder came due and went at slot. It returns how many
// reminders have now counted and when the next is due (slot itself once there is
// no next).
//
// A following step that has also come due by now — after a server was down, or
// for a wait parked when the ladder arrived — counts as sent with this one, so
// the player gets one push and not two half an hour apart.
func (w reminderWait) advance(slot time.Time) (sent int, nextDue time.Time) {
	for sent = w.sent + 1; sent < reminderSteps; sent++ {
		due := w.due(sent+1, slot)
		if afterQuietHours(due, w.zone).After(slot) {
			return sent, due
		}
	}
	return sent, slot
}
