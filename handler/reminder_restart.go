package handler

// reminder_restart.go — "Restart reminders", which the Profile's row offers once
// a wait has had its last reminder (owner, 2026-12-25: DECISIONS "Quieter
// reminders"). It starts that wait's ladder again, as ending a mute does
// (mute.go): the first reminder an hour away under the ordinary titles, and the
// day-numbered ones counted from now. first_waiting_at does not move, so a push
// still says how long the table has waited.

import (
	"context"
	"net/http"
	"time"

	"github.com/jackc/pgx/v5/pgtype"

	"uneasy/db"
	dbgen "uneasy/db/gen"
)

// restartEndedReminders starts a seat's ladder again from now, if its wait has
// had its last reminder and no mute is keeping the ladder, the seat's own or the
// one on every table; otherwise it changes nothing. It returns the seat's own
// muted_until.
func restartEndedReminders(
	ctx context.Context, q *dbgen.Queries, playerID int64, now time.Time,
) (pgtype.Timestamptz, error) {
	return q.RestartEndedReminders(ctx, dbgen.RestartEndedRemindersParams{
		PlayerID:  playerID,
		Steps:     reminderSteps,
		StartedAt: pgtype.Timestamptz{Time: now, Valid: true},
		DueAt:     pgtype.Timestamptz{Time: now.Add(firstReminderDelay), Valid: true},
	})
}

// RestartReminders handles POST /api/tables/{id}/reminder-restart
// (session-authed, table members only). No body.
//
// A tap that finds nothing to restart is a success too: the page it came from
// was behind (another device had tapped, or muted the table, or the player had
// moved). So the answer is the table's own mute, and the row draws itself from
// it. A mute on every table keeps the wait too and isn't in the answer: the next
// read of the tables has it.
//
// Responds {"muted_until": <time> | null}.
func RestartReminders(s *db.Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		_, player, ok := parseGamePlayer(w, r, s.Q)
		if !ok {
			return
		}
		now := time.Now()
		mutedUntil, err := restartEndedReminders(r.Context(), s.Q, player.ID, now)
		if err != nil {
			respondInternalErr(w, r, "could not restart reminders", err)
			return
		}
		respond(w, http.StatusOK, map[string]any{"muted_until": runningMute(mutedUntil, now)})
	}
}
