package handler

// mute.go — what a mute is (owner, 2026-12-25: DECISIONS "Quieter reminders").
//
// A mute is on the seat, players.muted_until, and every mute ends by itself.
// While it is running the seat's table sends it no reminders; pings still go.
// When it is over the reminders start again from the first:
//
//   - It runs out: nothing happens until the check claims the wait, which starts
//     its ladder again as it sends (AdvancePendingNotifications).
//   - The player ends it, by Unmute or by a move at that table: endSeatMute,
//     which starts the ladder again with the first reminder an hour away.
//
// A ladder also starts again by "Restart reminders", once it has sent its last
// (reminder_restart.go).
//
// The ladder's own day 0 is pending_notifications.ladder_started_at, NULL until
// a ladder is started again. first_waiting_at does not move: it is how long the
// table has waited.
//
// Someone else's action ending the wait leaves the mute as it is, so a table
// that comes back to the player before the date still finds them muted. Not
// ruled by the owner: docs/work/questions/a-mute-outlasts-its-wait.md.

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5/pgtype"

	dbgen "uneasy/db/gen"
)

// muteLengthDays are the lengths the bell offers, each that many days of 24
// hours from the tap (owner, 2026-12-25).
var muteLengthDays = []int{3, 7, 21}

// muteRunning reports whether a seat muted until mutedUntil is muted at at.
func muteRunning(mutedUntil pgtype.Timestamptz, at time.Time) bool {
	return mutedUntil.Valid && mutedUntil.Time.After(at)
}

// runningMute is muted_until as a client is told it: nil once it is over.
func runningMute(mutedUntil pgtype.Timestamptz, at time.Time) *time.Time {
	if !muteRunning(mutedUntil, at) {
		return nil
	}
	return timePtr(mutedUntil)
}

// ladderStart is the day 0 of a wait's ladder.
func ladderStart(startedAt, firstWaitingAt pgtype.Timestamptz) time.Time {
	if startedAt.Valid {
		return startedAt.Time
	}
	return firstWaitingAt.Time
}

// muteRanOut reports whether a mute has run out on a wait whose ladder has not
// started again since: its next reminder is the first of a new ladder, and due.
// A wait that began after the mute ran out was never muted.
func muteRanOut(mutedUntil, startedAt, firstWaitingAt pgtype.Timestamptz, at time.Time) bool {
	return mutedUntil.Valid && !mutedUntil.Time.After(at) &&
		firstWaitingAt.Valid && ladderStart(startedAt, firstWaitingAt).Before(mutedUntil.Time)
}

// endSeatMute ends a seat's mute by the player's own doing. mutedUntil is the
// mute the caller read; one set since is left alone.
func endSeatMute(
	ctx context.Context, q *dbgen.Queries, playerID int64, mutedUntil pgtype.Timestamptz, now time.Time,
) error {
	return q.EndSeatMute(ctx, dbgen.EndSeatMuteParams{
		PlayerID:   playerID,
		MutedUntil: mutedUntil,
		StartedAt:  pgtype.Timestamptz{Time: now, Valid: true},
		DueAt:      pgtype.Timestamptz{Time: now.Add(firstReminderDelay), Valid: true},
	})
}
