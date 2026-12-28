package handler

// mute.go — what a mute is (owner, 2026-12-25: DECISIONS "Quieter reminders").
//
// There are two, and every one ends by itself: a table's own, on the seat
// (players.muted_until), and the one on every table, on the account
// (accounts.muted_until). A seat is quiet until the later of the two
// (laterMute). While it is, the table sends it no reminders; pings still go.
// When it is over the reminders start again from the first:
//
//   - It runs out: nothing happens until the check claims the wait, which starts
//     its ladder again as it sends (AdvancePendingNotifications). The check
//     clears the seat's mute and leaves the account's, which covers many waits:
//     one that has run out stays as a past date, and a ladder that began after
//     it is nothing to it.
//   - The player ends it: by Unmute, which ends the one they tapped, or by a
//     move at a table, which ends that table's own and the one on every table,
//     never another table's own (endMutesOnMove). Either starts the ladder again
//     with the first reminder an hour away. A mute still running keeps the wait
//     quiet all the same: EndAccountMute leaves such a wait's ladder alone, and
//     EndSeatMute, which never looks at the account, starts it again under it.
//
// Whatever locks several of one account's waits takes the account row first
// (EndAccountMute, AdvancePendingNotifications, StampPinged), and so does what
// locks several of its seats (EndPingHolds), so that no
// two of them can deadlock. After it come the seats, then the waits.
//
// A ladder also starts again by "Restart reminders", once it has sent its last
// (reminder_restart.go).
//
// The ladder's own day 0 is pending_notifications.ladder_started_at, NULL until
// a ladder is started again. first_waiting_at does not move: it is how long the
// table has waited.
//
// Someone else's action ending the wait leaves the mute as it is, so a table
// that comes back to the player before the date still finds them muted (owner,
// 2026-12-27: they picked a length of time, and only their own move cuts it short).

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5/pgtype"

	dbgen "uneasy/db/gen"
	appMiddleware "uneasy/middleware"
)

// muteLengthDays are the lengths the bell offers, each that many days of 24
// hours from the tap (owner, 2026-12-25).
var muteLengthDays = []int{3, 7, 21}

// laterMute is the end a seat is quiet until: the later of its own mute and its
// account's, either of which may be none.
func laterMute(seat, account pgtype.Timestamptz) pgtype.Timestamptz {
	if !seat.Valid || account.Valid && account.Time.After(seat.Time) {
		return account
	}
	return seat
}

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

// endAccountMute ends the mute on every table by the player's own doing, and,
// for a move at seat movedAt, that table's own with it (nil for Unmute). Both
// are the values the caller read; one set since is left. It returns the
// account's muted_until as it leaves it.
func endAccountMute(
	ctx context.Context, q *dbgen.Queries, accountID int64, mutedUntil pgtype.Timestamptz,
	movedAt *dbgen.Player, now time.Time,
) (pgtype.Timestamptz, error) {
	p := dbgen.EndAccountMuteParams{
		AccountID:         accountID,
		AccountMutedUntil: mutedUntil,
		StartedAt:         pgtype.Timestamptz{Time: now, Valid: true},
		DueAt:             pgtype.Timestamptz{Time: now.Add(firstReminderDelay), Valid: true},
	}
	if movedAt != nil {
		p.MovedAt, p.SeatMutedUntil = &movedAt.ID, movedAt.MutedUntil
	}
	return q.EndAccountMute(ctx, p)
}

// endMutesOnMove ends what a move at seat ends: the caller's mute on every
// table and that table's own. The caller's account is the request's, read as the
// request came in, and seat is their row there. With neither muted it sends
// nothing.
func endMutesOnMove(ctx context.Context, q *dbgen.Queries, seat *dbgen.Player, now time.Time) error {
	if acct := appMiddleware.AccountFromContext(ctx); acct != nil && acct.MutedUntil.Valid {
		_, err := endAccountMute(ctx, q, acct.ID, acct.MutedUntil, seat, now)
		return err
	}
	if !seat.MutedUntil.Valid {
		return nil
	}
	return endSeatMute(ctx, q, seat.ID, seat.MutedUntil, now)
}
