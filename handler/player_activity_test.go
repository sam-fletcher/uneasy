package handler

// player_activity_test.go — DB-free coverage for the reminder verdict.
// The endpoint, the throttle, and the query behind it need a database and
// live in player_activity_integration_test.go (same split as
// push_notifications_test.go vs its integration file).

import (
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgtype"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
	"uneasy/model"
)

// The step counts these tests need. Pointers built this way rather than by a
// helper returning one: `go fix` rewrites such a helper into `new(h)` and stamps
// it with a //go:fix directive that golangci-lint then rejects.
var (
	stepNone = func() *int16 { s := int16(0); return &s }()
	stepTwo  = func() *int16 { s := int16(2); return &s }()
	stepLast = func() *int16 { s := int16(reminderSteps); return &s }()
)

func ts(t time.Time) pgtype.Timestamptz {
	return pgtype.Timestamptz{Time: t, Valid: true}
}

func TestReminderState_VerdictPerInputCombination(t *testing.T) {
	due := time.Now().Add(6 * time.Hour)
	sent := time.Now().Add(-8 * time.Hour)
	muted := ts(time.Now().Add(72 * time.Hour))

	cases := []struct {
		name string
		row  dbgen.ListPlayerActivityByGameRow
		want model.ReminderState
	}{
		{
			name: "notifications off is off, whatever else is true",
			row:  dbgen.ListPlayerActivityByGameRow{HasPushDevice: true},
			want: model.ReminderOff,
		},
		{
			name: "on but no subscribed device is the silent failure",
			row:  dbgen.ListPlayerActivityByGameRow{NotificationsOn: true},
			want: model.ReminderNoDevice,
		},
		{
			name: "a pending row with nothing sent yet is scheduled",
			row: dbgen.ListPlayerActivityByGameRow{
				NotificationsOn: true, HasPushDevice: true, ReminderStep: stepNone, ReminderDueAt: ts(due),
			},
			want: model.ReminderScheduled,
		},
		{
			name: "once one has gone it is reminded, not due",
			row: dbgen.ListPlayerActivityByGameRow{
				NotificationsOn: true, HasPushDevice: true, ReminderStep: stepTwo,
				ReminderDueAt: ts(due), ReminderSentAt: ts(sent),
			},
			want: model.ReminderReminded,
		},
		{
			// A ping that went while the wait was still at step 0 stamps the send
			// time with no reminder counted (owner, 2026-12-20: the line says when
			// the player was last notified, of any kind).
			name: "a ping's send time at step 0 reads as reminded, not scheduled",
			row: dbgen.ListPlayerActivityByGameRow{
				NotificationsOn: true, HasPushDevice: true, ReminderStep: stepNone,
				ReminderDueAt: ts(due), ReminderSentAt: ts(sent),
			},
			want: model.ReminderReminded,
		},
		{
			// Steps counted while there was no device: nothing ever went, so
			// there is no "reminded" to report.
			name: "a counted step with no send time is still scheduled",
			row: dbgen.ListPlayerActivityByGameRow{
				NotificationsOn: true, HasPushDevice: true, ReminderStep: stepTwo, ReminderDueAt: ts(due),
			},
			want: model.ReminderScheduled,
		},
		{
			// The row survives its last reminder carrying a stale due_at, so
			// trusting due_at alone would report a ping that is never coming.
			name: "a wait past its last reminder is exhausted",
			row: dbgen.ListPlayerActivityByGameRow{
				NotificationsOn: true, HasPushDevice: true, ReminderStep: stepLast,
				ReminderDueAt: ts(time.Now().Add(-72 * time.Hour)), ReminderSentAt: ts(sent),
			},
			want: model.ReminderExhausted,
		},
		{
			// Exhaustion is not a settings problem: no_device is the more
			// actionable verdict and keeps its precedence.
			name: "no device outranks exhausted",
			row: dbgen.ListPlayerActivityByGameRow{
				NotificationsOn: true, ReminderStep: stepLast,
			},
			want: model.ReminderNoDevice,
		},
		{
			name: "on with a device but nothing pending is ready",
			row:  dbgen.ListPlayerActivityByGameRow{NotificationsOn: true, HasPushDevice: true},
			want: model.ReminderReady,
		},
		{
			// Off and no device outrank the mute: each is true with or without it.
			name: "a muted seat with notifications off is off",
			row:  dbgen.ListPlayerActivityByGameRow{HasPushDevice: true, MutedUntil: muted},
			want: model.ReminderOff,
		},
		{
			name: "a muted seat with no device is no device",
			row:  dbgen.ListPlayerActivityByGameRow{NotificationsOn: true, MutedUntil: muted, ReminderDueAt: ts(due)},
			want: model.ReminderNoDevice,
		},
		{
			// Its reminders start again when the mute ends.
			name: "a muted wait past its last reminder is not exhausted",
			row: dbgen.ListPlayerActivityByGameRow{
				NotificationsOn: true, HasPushDevice: true, ReminderStep: stepLast, MutedUntil: muted,
				ReminderDueAt: ts(time.Now().Add(-72 * time.Hour)), ReminderSentAt: ts(sent),
				FirstWaitingAt: ts(sent),
			},
			want: model.ReminderReminded,
		},
		{
			name: "a muted wait that has had a push is reminded",
			row: dbgen.ListPlayerActivityByGameRow{
				NotificationsOn: true, HasPushDevice: true, ReminderStep: stepTwo, MutedUntil: muted,
				ReminderDueAt: ts(due), ReminderSentAt: ts(sent),
			},
			want: model.ReminderReminded,
		},
		{
			name: "a muted wait with a timer and nothing sent is muted, not scheduled",
			row: dbgen.ListPlayerActivityByGameRow{
				NotificationsOn: true, HasPushDevice: true, ReminderStep: stepNone,
				MutedUntil: muted, ReminderDueAt: ts(due),
			},
			want: model.ReminderMuted,
		},
		{
			// Muted before the check has seen the wait: there is no row yet.
			name: "a muted seat with no wait row is muted",
			row:  dbgen.ListPlayerActivityByGameRow{NotificationsOn: true, HasPushDevice: true, MutedUntil: muted},
			want: model.ReminderMuted,
		},
		{
			// The mute has run out and the check has yet to claim the wait: its
			// ladder is ahead of it again.
			name: "a wait whose mute ran out is not exhausted",
			row: dbgen.ListPlayerActivityByGameRow{
				NotificationsOn: true, HasPushDevice: true, ReminderStep: stepLast,
				MutedUntil: ts(sent), FirstWaitingAt: ts(sent.Add(-time.Hour)), ReminderDueAt: ts(sent),
			},
			want: model.ReminderScheduled,
		},
		{
			name: "a mute that ran out before the wait's ladder began is nothing to it",
			row: dbgen.ListPlayerActivityByGameRow{
				NotificationsOn: true, HasPushDevice: true, ReminderStep: stepLast,
				MutedUntil: ts(sent), FirstWaitingAt: ts(sent), LadderStartedAt: ts(sent.Add(time.Hour)),
			},
			want: model.ReminderExhausted,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			assert.Equal(t, tc.want, reminderState(tc.row, time.Now()))
		})
	}
}

// A player with a pending timer but no device really does have a row — the
// tick still lists them so it can move the wait on — but nothing can be sent to
// them. Reporting "a reminder is due" there would promise a ping that cannot
// happen, which is the exact confusion the no_device state exists to clear up.
func TestReminderDueAt_SuppressedWhenNothingCanBeSent(t *testing.T) {
	row := dbgen.ListPlayerActivityByGameRow{
		NotificationsOn: true,
		ReminderStep:    stepNone,
		ReminderDueAt:   ts(time.Now().Add(time.Hour)),
	}
	assert.Equal(t, model.ReminderNoDevice, reminderState(row, time.Now()))
	assert.Nil(t, reminderDueAt(row, time.Now()))
	assert.Nil(t, reminderSentAt(row, time.Now()))
}

// A first reminder due in the player's night goes in their morning, and the
// line a tablemate reads has to say so.
func TestReminderDueAt_MovesPastQuietHours(t *testing.T) {
	london := "Europe/London"
	row := dbgen.ListPlayerActivityByGameRow{
		NotificationsOn: true, HasPushDevice: true, ReminderStep: stepNone, TimeZone: &london,
		ReminderDueAt: ts(time.Date(2026, 12, 14, 23, 45, 0, 0, time.UTC)),
	}

	got := reminderDueAt(row, time.Now())

	require.NotNil(t, got)
	assert.Equal(t, time.Date(2026, 12, 15, 8, 0, 0, 0, time.UTC), got.UTC())
}

// A reminded wait serves the time of its next reminder (owner, 2026-12-20: the
// line shows both the last notification and the next reminder), held past quiet
// hours like a scheduled one.
func TestReminderDueAt_ServedForRemindedWait(t *testing.T) {
	london := "Europe/London"
	row := dbgen.ListPlayerActivityByGameRow{
		NotificationsOn: true, HasPushDevice: true, ReminderStep: stepTwo, TimeZone: &london,
		ReminderDueAt:  ts(time.Date(2026, 12, 14, 23, 45, 0, 0, time.UTC)),
		ReminderSentAt: ts(time.Date(2026, 12, 14, 12, 0, 0, 0, time.UTC)),
	}
	require.Equal(t, model.ReminderReminded, reminderState(row, time.Now()))

	got := reminderDueAt(row, time.Now())

	require.NotNil(t, got, "a reminded wait with a reminder queued must name its time")
	assert.Equal(t, time.Date(2026, 12, 15, 8, 0, 0, 0, time.UTC), got.UTC())
}

// A muted wait's next reminder goes when the mute ends (owner, 2026-12-25), held
// past the player's quiet hours like any other, whatever its own timer says.
func TestReminderDueAt_IsWhenTheMuteEnds(t *testing.T) {
	london := "Europe/London"
	now := time.Date(2026, 12, 14, 12, 0, 0, 0, time.UTC)
	cases := map[string]struct {
		step      *int16
		sent      pgtype.Timestamptz
		until     time.Time
		wantState model.ReminderState
		want      time.Time
	}{
		"nothing sent": {
			step: stepNone, until: now.Add(72 * time.Hour),
			wantState: model.ReminderMuted, want: now.Add(72 * time.Hour),
		},
		"after a push": {
			step: stepTwo, sent: ts(now.Add(-8 * time.Hour)), until: now.Add(72 * time.Hour),
			wantState: model.ReminderReminded, want: now.Add(72 * time.Hour),
		},
		"ending in the night": {
			step: stepTwo, sent: ts(now.Add(-8 * time.Hour)), until: time.Date(2026, 12, 15, 23, 30, 0, 0, time.UTC),
			wantState: model.ReminderReminded, want: time.Date(2026, 12, 16, 8, 0, 0, 0, time.UTC),
		},
		"ran out, not yet claimed": {
			step: stepLast, sent: ts(now.Add(-72 * time.Hour)), until: now.Add(-10 * time.Minute),
			wantState: model.ReminderReminded, want: now.Add(-10 * time.Minute),
		},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			row := dbgen.ListPlayerActivityByGameRow{
				NotificationsOn: true, HasPushDevice: true, TimeZone: &london, ReminderStep: tc.step,
				MutedUntil: ts(tc.until), ReminderSentAt: tc.sent,
				FirstWaitingAt: ts(now.Add(-200 * time.Hour)), ReminderDueAt: ts(now.Add(4 * time.Hour)),
			}
			assert.Equal(t, tc.wantState, reminderState(row, now))
			if got := reminderDueAt(row, now); assert.NotNil(t, got) {
				assert.Equal(t, tc.want, got.UTC())
			}
		})
	}
}

// The mute on every table counts as a seat's own does, and the later of the two
// is when the next reminder goes.
func TestBuildPlayerActivity_TheLaterMuteCounts(t *testing.T) {
	now := time.Now()
	sooner, later := now.Add(24*time.Hour), now.Add(72*time.Hour)
	row := func(seat, every pgtype.Timestamptz) dbgen.ListPlayerActivityByGameRow {
		return dbgen.ListPlayerActivityByGameRow{
			NotificationsOn: true, HasPushDevice: true, MutedUntil: seat, AccountMutedUntil: every,
			ReminderDueAt: ts(now.Add(time.Hour)),
		}
	}
	out := buildPlayerActivity([]dbgen.ListPlayerActivityByGameRow{
		row(pgtype.Timestamptz{}, ts(later)),
		row(ts(sooner), ts(later)),
		row(ts(later), ts(sooner)),
		row(ts(later), ts(now.Add(-time.Hour))),
	}, now)

	require.Len(t, out, 4)
	for i, a := range out {
		assert.True(t, a.ReminderMuted, "row %d", i)
		if assert.NotNil(t, a.ReminderDueAt, "row %d", i) {
			assert.True(t, later.Equal(*a.ReminderDueAt), "row %d: %v", i, a.ReminderDueAt)
		}
	}
}

// A muted seat with no wait's row is not one the table is waiting out, so when
// its mute ends stays private.
func TestReminderDueAt_NoneForAMutedSeatWithNoWait(t *testing.T) {
	now := time.Now()
	row := dbgen.ListPlayerActivityByGameRow{
		NotificationsOn: true, HasPushDevice: true, MutedUntil: ts(now.Add(72 * time.Hour)),
	}

	assert.Equal(t, model.ReminderMuted, reminderState(row, now))
	assert.Nil(t, reminderDueAt(row, now))
}

// The table is told that a seat is muted, whatever else its line says.
func TestBuildPlayerActivity_FlagsEveryRunningMute(t *testing.T) {
	now := time.Now()
	out := buildPlayerActivity([]dbgen.ListPlayerActivityByGameRow{
		{PlayerID: 1, NotificationsOn: true, MutedUntil: ts(now.Add(time.Hour))},
		{PlayerID: 2, NotificationsOn: true, MutedUntil: ts(now.Add(-time.Hour))},
		{PlayerID: 3, NotificationsOn: true},
	}, now)

	require.Len(t, out, 3)
	assert.True(t, out[0].ReminderMuted, "no device or not, the chip marks it")
	assert.False(t, out[1].ReminderMuted, "a mute that is over")
	assert.False(t, out[2].ReminderMuted)
}

// "Last notified …" and "Notified …" both date from the last push that
// went; a wait exhausted before send times were kept has none to give.
func TestReminderSentAt_OnlyForRemindedAndExhausted(t *testing.T) {
	sent := time.Now().Add(-48 * time.Hour).UTC().Truncate(time.Second)
	row := dbgen.ListPlayerActivityByGameRow{
		NotificationsOn: true, HasPushDevice: true, ReminderStep: stepLast,
		ReminderDueAt: ts(sent), ReminderSentAt: ts(sent),
	}
	if got := reminderSentAt(row, time.Now()); assert.NotNil(t, got) {
		assert.Equal(t, sent, got.UTC())
	}
	assert.Nil(t, reminderDueAt(row, time.Now()), "an exhausted wait's stale due time is never served")

	row.ReminderSentAt = pgtype.Timestamptz{}
	assert.Equal(t, model.ReminderExhausted, reminderState(row, time.Now()))
	assert.Nil(t, reminderSentAt(row, time.Now()))
}

func TestBuildPlayerActivity_MapsRowsAndNullsThrough(t *testing.T) {
	seen := time.Now().Add(-3 * time.Hour).UTC().Truncate(time.Second)
	due := time.Now().Add(90 * time.Minute).UTC().Truncate(time.Second)

	out := buildPlayerActivity([]dbgen.ListPlayerActivityByGameRow{
		{
			PlayerID:        7,
			LastActiveAt:    ts(seen),
			NotificationsOn: true,
			HasPushDevice:   true,
			ReminderDueAt:   ts(due),
		},
		{
			// Never opened the table, notifications off — both nulls must
			// survive as nulls so the client can say "not arrived yet"
			// instead of rendering the zero time.
			PlayerID: 8,
		},
	}, time.Now())

	if assert.Len(t, out, 2) {
		assert.Equal(t, int64(7), out[0].PlayerID)
		if assert.NotNil(t, out[0].LastActiveAt) {
			assert.Equal(t, seen, out[0].LastActiveAt.UTC())
		}
		assert.Equal(t, model.ReminderScheduled, out[0].Reminder)
		if assert.NotNil(t, out[0].ReminderDueAt) {
			assert.Equal(t, due, out[0].ReminderDueAt.UTC())
		}

		assert.Equal(t, int64(8), out[1].PlayerID)
		assert.Nil(t, out[1].LastActiveAt)
		assert.Equal(t, model.ReminderOff, out[1].Reminder)
		assert.Nil(t, out[1].ReminderDueAt)
	}
}
