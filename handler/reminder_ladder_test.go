package handler

// reminder_ladder_test.go — DB-free coverage of when reminders go. The tick
// driving these against real rows is in push_notifications_integration_test.go.

import (
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func zoneNamed(t *testing.T, name string) *time.Location {
	t.Helper()
	loc := loadZone(&name)
	require.NotNil(t, loc, "zone %s should load", name)
	return loc
}

// localTime parses "2026-12-14 10:00" in loc (UTC when loc is nil).
func localTime(t *testing.T, loc *time.Location, value string) time.Time {
	t.Helper()
	if loc == nil {
		loc = time.UTC
	}
	at, err := time.ParseInLocation("2006-01-02 15:04", value, loc)
	require.NoError(t, err)
	return at
}

// pushTimes walks the ticks as the send path does — a due row outside quiet
// hours goes and advances — from a wait that began at `began`, and returns the
// local time of each push. The tick that first sees the wait is the next slot.
func pushTimes(t *testing.T, loc *time.Location, began, usual string) []string {
	t.Helper()
	wait := reminderWait{zone: loc, usual: localTime(t, loc, "2026-12-01 "+usual)}
	wait.waitStart = NextNotificationSlot(localTime(t, loc, began))
	due := wait.waitStart.Add(firstReminderDelay)
	show := loc
	if show == nil {
		show = time.UTC
	}

	var pushes []string
	// Three weeks of half-hourly ticks: well past the last step.
	for slot := wait.waitStart; slot.Before(wait.waitStart.AddDate(0, 0, 21)); slot = slot.Add(30 * time.Minute) {
		if wait.sent >= reminderSteps || due.After(slot) || inQuietHours(slot, loc) {
			continue
		}
		pushes = append(pushes, slot.In(show).Format("Mon 2 15:04"))
		wait.sent, due = wait.advance(slot)
	}
	return pushes
}

// The two examples worked in the ruling, the usual hour being 21:00.
func TestReminderLadder_WorkedExamples(t *testing.T) {
	london := zoneNamed(t, "Europe/London")

	assert.Equal(t,
		[]string{"Mon 14 11:15", "Mon 14 20:15", "Tue 15 21:15", "Thu 17 21:15", "Mon 21 21:15"},
		pushTimes(t, london, "2026-12-14 10:00", "21:00"),
		"a wait that begins Monday 10:00")

	assert.Equal(t,
		[]string{"Mon 14 19:15", "Tue 15 08:15", "Tue 15 21:15", "Thu 17 21:15", "Mon 21 21:15"},
		pushTimes(t, london, "2026-12-14 18:00", "21:00"),
		"a wait that begins Monday 18:00: reminder 2 falls at 04:15 and is held")
}

// The clocks go forward on 28 March 2027. The usual hour is a time on the wall,
// so it stays 21:00 after the change, though it was stamped before it.
func TestReminderLadder_UsualHourHoldsAcrossADSTChange(t *testing.T) {
	london := zoneNamed(t, "Europe/London")

	pushes := pushTimes(t, london, "2027-03-26 10:00", "21:00")

	require.Len(t, pushes, 5)
	assert.Equal(t, "Mon 29 21:15", pushes[3], "day 3 is after the change and still at 21:00 local")

	assert.Equal(t,
		localTime(t, time.UTC, "2027-03-28 07:00"),
		afterQuietHours(localTime(t, london, "2027-03-27 23:30"), london).UTC(),
		"the night the clocks go forward ends at 08:00 summer time, an hour earlier in UTC")
}

// The browser hasn't said where it is, or said something Go can't read: there
// is no night to hold for.
func TestReminderLadder_UnknownZoneHasNoQuietHours(t *testing.T) {
	for _, name := range []string{"", "Local", "Mars/Olympus_Mons", "../../etc/passwd"} {
		assert.Nil(t, loadZone(&name), "%q is not a zone", name)
	}
	assert.Nil(t, loadZone(nil))

	pushes := pushTimes(t, nil, "2026-12-14 02:00", "03:00")
	require.NotEmpty(t, pushes)
	assert.Equal(t, "Mon 14 03:15", pushes[0], "sent in the small hours: nothing to hold it")
}

// A usual hour in the night is the morning's first tick, and the dates are worked
// from that. Held only at send time, 02:00 would leave a day and a half between
// reminders 2 and 3, and 23:30 would turn day 3 into day 4 and day 7 into day 8.
func TestReminderLadder_UsualHourInTheNightIsTheMorning(t *testing.T) {
	london := zoneNamed(t, "Europe/London")

	for _, usual := range []string{"02:00", "23:30"} {
		assert.Equal(t,
			[]string{"Mon 14 11:15", "Mon 14 20:15", "Tue 15 08:15", "Thu 17 08:15", "Mon 21 08:15"},
			pushTimes(t, london, "2026-12-14 10:00", usual),
			"usual hour %s", usual)
	}
}

// Nepal is five and three quarter hours ahead, so 08:00 there is exactly a
// :15 tick and 23:00 is one too.
func TestReminderLadder_QuarterHourZone(t *testing.T) {
	kathmandu := zoneNamed(t, "Asia/Kathmandu")

	assert.True(t, inQuietHours(localTime(t, time.UTC, "2026-12-14 17:15"), kathmandu), "23:00 local is quiet")
	assert.False(t, inQuietHours(localTime(t, time.UTC, "2026-12-14 16:45"), kathmandu), "22:30 local is not")
	assert.False(t, inQuietHours(localTime(t, time.UTC, "2026-12-15 02:15"), kathmandu), "08:00 local is not")

	pushes := pushTimes(t, kathmandu, "2026-12-14 23:30", "21:00")
	require.NotEmpty(t, pushes)
	assert.Equal(t, "Tue 15 08:00", pushes[0], "held to 08:00 local, which a tick lands on")

	assert.Equal(t,
		[]string{"Mon 14 10:30", "Mon 14 19:30", "Tue 15 08:00", "Thu 17 08:00", "Mon 21 08:00"},
		pushTimes(t, kathmandu, "2026-12-14 09:00", "02:00"),
		"a usual hour in the night is that 08:00 tick too")
}

// A day-numbered step already past when the one before it goes (a wait parked
// when the ladder arrived, or a server that was down) counts with it: one push,
// and both steps spent.
func TestReminderLadder_AStepAlreadyPastCountsWithTheOneBeforeIt(t *testing.T) {
	london := zoneNamed(t, "Europe/London")

	for name, c := range map[string]struct{ usual, slot, next string }{
		"back one evening":            {"21:00", "2026-12-19 21:15", "2026-12-21 21:00"},
		"back one morning, night owl": {"05:00", "2026-12-18 08:15", "2026-12-21 08:15"},
	} {
		wait := reminderWait{
			sent: 2, zone: london,
			waitStart: localTime(t, london, "2026-12-14 10:15"),
			usual:     localTime(t, london, "2026-12-01 "+c.usual),
		}

		sent, due := wait.advance(localTime(t, london, c.slot))

		assert.Equal(t, 4, sent, "%s: day 3 has gone by, so this push was reminders 3 and 4", name)
		assert.Equal(t, localTime(t, london, c.next), due, "%s: day 7 is still to come", name)
	}
}

func TestNextNotificationSlot(t *testing.T) {
	cases := map[string]string{
		"2026-12-14 10:00": "2026-12-14 10:15",
		"2026-12-14 10:14": "2026-12-14 10:15",
		"2026-12-14 10:15": "2026-12-14 10:45", // strictly after
		"2026-12-14 10:44": "2026-12-14 10:45",
		"2026-12-14 10:46": "2026-12-14 11:15",
		"2026-12-14 23:50": "2026-12-15 00:15",
	}
	for now, want := range cases {
		assert.Equal(t, localTime(t, nil, want), NextNotificationSlot(localTime(t, nil, now)), "after %s", now)
	}
}

// The ticker asks this on waking. A process frozen over its slot runs the
// current one, or a 22:45 tick would send at 23:30.
func TestNearestNotificationSlot(t *testing.T) {
	for woke, want := range map[string]string{
		"2026-12-14 10:14": "2026-12-14 10:15", // a hair early
		"2026-12-14 10:15": "2026-12-14 10:15",
		"2026-12-14 10:29": "2026-12-14 10:15",
		"2026-12-14 10:30": "2026-12-14 10:45",
		"2026-12-14 23:30": "2026-12-14 23:45",
	} {
		assert.Equal(t, localTime(t, nil, want), NearestNotificationSlot(localTime(t, nil, woke)), "woke %s", woke)
	}
}
