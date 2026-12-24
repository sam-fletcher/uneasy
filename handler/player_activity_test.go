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
			// The mute is read after the states that outrank it, so each of those
			// keeps its verdict whether or not the wait is muted.
			name: "a muted wait with notifications off is off",
			row:  dbgen.ListPlayerActivityByGameRow{HasPushDevice: true, ReminderMuted: true},
			want: model.ReminderOff,
		},
		{
			name: "a muted wait with no device is no device",
			row:  dbgen.ListPlayerActivityByGameRow{NotificationsOn: true, ReminderMuted: true, ReminderDueAt: ts(due)},
			want: model.ReminderNoDevice,
		},
		{
			name: "a muted wait past its last reminder is exhausted",
			row: dbgen.ListPlayerActivityByGameRow{
				NotificationsOn: true, HasPushDevice: true, ReminderStep: stepLast, ReminderMuted: true,
				ReminderDueAt: ts(time.Now().Add(-72 * time.Hour)), ReminderSentAt: ts(sent),
			},
			want: model.ReminderExhausted,
		},
		{
			name: "a muted wait that has had a push is reminded",
			row: dbgen.ListPlayerActivityByGameRow{
				NotificationsOn: true, HasPushDevice: true, ReminderStep: stepTwo, ReminderMuted: true,
				ReminderDueAt: ts(due), ReminderSentAt: ts(sent),
			},
			want: model.ReminderReminded,
		},
		{
			name: "a muted wait with a timer and nothing sent is muted, not scheduled",
			row: dbgen.ListPlayerActivityByGameRow{
				NotificationsOn: true,
				HasPushDevice:   true,
				ReminderStep:    stepNone,
				ReminderMuted:   true,
				ReminderDueAt:   ts(due),
			},
			want: model.ReminderMuted,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			assert.Equal(t, tc.want, reminderState(tc.row))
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
	assert.Equal(t, model.ReminderNoDevice, reminderState(row))
	assert.Nil(t, reminderDueAt(row))
	assert.Nil(t, reminderSentAt(row))
}

// A first reminder due in the player's night goes in their morning, and the
// line a tablemate reads has to say so.
func TestReminderDueAt_MovesPastQuietHours(t *testing.T) {
	london := "Europe/London"
	row := dbgen.ListPlayerActivityByGameRow{
		NotificationsOn: true, HasPushDevice: true, ReminderStep: stepNone, TimeZone: &london,
		ReminderDueAt: ts(time.Date(2026, 12, 14, 23, 45, 0, 0, time.UTC)),
	}

	got := reminderDueAt(row)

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
	require.Equal(t, model.ReminderReminded, reminderState(row))

	got := reminderDueAt(row)

	require.NotNil(t, got, "a reminded wait with a reminder queued must name its time")
	assert.Equal(t, time.Date(2026, 12, 15, 8, 0, 0, 0, time.UTC), got.UTC())
}

// A muted wait is never reminded, so the line promises no next reminder for it.
func TestReminderDueAt_NilForMutedRemindedWait(t *testing.T) {
	row := dbgen.ListPlayerActivityByGameRow{
		NotificationsOn: true, HasPushDevice: true, ReminderStep: stepTwo, ReminderMuted: true,
		ReminderDueAt: ts(time.Now().Add(4 * time.Hour)), ReminderSentAt: ts(time.Now().Add(-8 * time.Hour)),
	}
	require.Equal(t, model.ReminderReminded, reminderState(row))
	assert.Nil(t, reminderDueAt(row))
	assert.NotNil(t, reminderSentAt(row), "a muted reminded wait still dates its last notification")
}

// A muted wait with a timer and nothing sent has no due time either: no
// reminder will go, so "Reminder due in ~40m" would be the false promise.
func TestReminderDueAt_NilForMutedScheduledWait(t *testing.T) {
	row := dbgen.ListPlayerActivityByGameRow{
		NotificationsOn: true, HasPushDevice: true, ReminderStep: stepNone, ReminderMuted: true,
		ReminderDueAt: ts(time.Now().Add(40 * time.Minute)),
	}
	require.Equal(t, model.ReminderMuted, reminderState(row))
	assert.Nil(t, reminderDueAt(row))
	assert.Nil(t, reminderSentAt(row))
}

// Every state with the mute and without it: only a muted wait that has had a
// push carries the flag, and the unmuted states never do.
func TestReminderMutedAfterPush_OnlyForMutedRemindedWait(t *testing.T) {
	sent := ts(time.Now().Add(-8 * time.Hour))
	cases := []struct {
		name string
		row  dbgen.ListPlayerActivityByGameRow
		want bool
	}{
		{
			"muted and reminded",
			dbgen.ListPlayerActivityByGameRow{
				NotificationsOn: true,
				HasPushDevice:   true,
				ReminderStep:    stepTwo,
				ReminderMuted:   true,
				ReminderSentAt:  sent,
			},
			true,
		},
		{"unmuted and reminded", dbgen.ListPlayerActivityByGameRow{
			NotificationsOn: true, HasPushDevice: true, ReminderStep: stepTwo, ReminderSentAt: sent}, false},
		{"muted and scheduled", dbgen.ListPlayerActivityByGameRow{
			NotificationsOn: true, HasPushDevice: true, ReminderStep: stepNone, ReminderMuted: true,
			ReminderDueAt: ts(time.Now())}, false},
		{"muted and off", dbgen.ListPlayerActivityByGameRow{
			HasPushDevice: true, ReminderMuted: true, ReminderSentAt: sent}, false},
		{"muted and no device", dbgen.ListPlayerActivityByGameRow{
			NotificationsOn: true, ReminderMuted: true, ReminderSentAt: sent}, false},
		{
			"muted and exhausted",
			dbgen.ListPlayerActivityByGameRow{
				NotificationsOn: true,
				HasPushDevice:   true,
				ReminderStep:    stepLast,
				ReminderMuted:   true,
				ReminderSentAt:  sent,
			},
			false,
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			assert.Equal(t, tc.want, reminderMutedAfterPush(tc.row))
		})
	}
}

// "Last notified …" and "Notified …" both date from the last push that
// went; a wait exhausted before send times were kept has none to give.
func TestReminderSentAt_OnlyForRemindedAndExhausted(t *testing.T) {
	sent := time.Now().Add(-48 * time.Hour).UTC().Truncate(time.Second)
	row := dbgen.ListPlayerActivityByGameRow{
		NotificationsOn: true, HasPushDevice: true, ReminderStep: stepLast,
		ReminderDueAt: ts(sent), ReminderSentAt: ts(sent),
	}
	if got := reminderSentAt(row); assert.NotNil(t, got) {
		assert.Equal(t, sent, got.UTC())
	}
	assert.Nil(t, reminderDueAt(row), "an exhausted wait's stale due time is never served")

	row.ReminderSentAt = pgtype.Timestamptz{}
	assert.Equal(t, model.ReminderExhausted, reminderState(row))
	assert.Nil(t, reminderSentAt(row))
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
	})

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
