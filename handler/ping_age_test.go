package handler

// ping_age_test.go — DB-free coverage for the seven-day limit on a ping (owner,
// 2026-12-24). The tick's behaviour with an old ping (stamped, never sent, the
// newer ping to the same player still sent, the "Notified" line untouched) is in
// ping_age_integration_test.go.

import (
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
)

func TestPingIsStale_CountsFromWrittenToSlotAndSevenDaysGoes(t *testing.T) {
	// Seven days written out, not pingMaxAge: a changed constant must fail here.
	const sevenDays = 7 * 24 * time.Hour
	slot := time.Date(2027, 1, 10, 8, 15, 0, 0, time.UTC)
	cases := []struct {
		name    string
		written time.Time
		stale   bool
	}{
		{"written just now", slot.Add(-time.Minute), false},
		{"six days and twenty-three hours old", slot.Add(-sevenDays + time.Hour), false},
		{"exactly seven days old still goes", slot.Add(-sevenDays), false},
		{"one nanosecond past seven days is stale", slot.Add(-sevenDays - time.Nanosecond), true},
		{"eight days old is stale", slot.Add(-8 * 24 * time.Hour), true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			assert.Equal(t, tc.stale, pingIsStale(tc.written, slot))
		})
	}
}

// The age is counted against the tick's slot, not the clock: a ping written just
// now is stale at a slot eight days on, and a ping written eight days before the
// clock is fresh at a slot one day after it was written.
func TestPingIsStale_JudgedAgainstTheSlotNotTheClock(t *testing.T) {
	written := time.Now()
	assert.True(t, pingIsStale(written, written.Add(8*24*time.Hour)))
	assert.False(t, pingIsStale(written.Add(-8*24*time.Hour), written.Add(-7*24*time.Hour)))
}
