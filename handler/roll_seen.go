package handler

// handler/roll_seen.go — which player has seen which roll's dice (migration 094;
// DECISIONS "The roll's sheet", "Who sees it, and when"): the roll that waits for
// this player (on GET /rolls/active), the rolls they haven't seen, and marking
// one seen.
//
// Each is the caller's own and is sent to nobody else: no broadcast, no log post,
// and seeing is not a move (move_routes.go).
//
// Which rolls count is in db/queries/roll_seen.sql: plans' rolls, where a duel's
// final one counts as already seen, its dice having been seen in the bouts, and
// the Shake-Up's, each its roller's alone.

import (
	"context"
	"errors"
	"net/http"
	"strconv"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"

	"uneasy/db"
	dbgen "uneasy/db/gen"
)

// addWaitingRoll sets `waiting` on the answer of GET /rolls/active: the roll
// whose dice this player is still owed, in the shape of GET /api/rolls/{rollId},
// or null when there is none. The active roll alone can't say this: it is an open
// roll first, so a festivity guest's missed roll would stay hidden while the next
// guest rolls.
//
// A read that fails leaves the field out: the page then keeps what it holds, and
// the rest of the answer is not lost for the sake of the sheet.
func addWaitingRoll(ctx context.Context, q *dbgen.Queries, answer map[string]any, gameID, playerID int64) {
	roll, err := q.GetWaitingRoll(ctx, dbgen.GetWaitingRollParams{GameID: gameID, PlayerID: playerID})
	if errors.Is(err, pgx.ErrNoRows) {
		answer["waiting"] = nil
		return
	}
	if err != nil {
		logFailure(ctx, "read failed", err, "reading", "the waiting roll")
		return
	}
	waiting, err := rollAnswer(ctx, q, &roll, playerID)
	if err != nil {
		logFailure(ctx, "read failed", err, "reading", "the waiting roll")
		return
	}
	answer["waiting"] = waiting
}

// GetRollsSeen handles GET /api/tables/{id}/seen/rolls:
// {"unseen_roll_ids": [...], "seen_roll_ids": [...]}, each oldest first. A roll
// resolved after the answer is in neither, so the client keeps its result back
// until it has asked again (frontend/src/lib/roll/rollsSeen.svelte.ts).
func GetRollsSeen(s *db.Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		gameID, player, ok := parseGamePlayer(w, r, s.Q)
		if !ok {
			return
		}
		rows, err := s.Q.ListRollsSeen(r.Context(), dbgen.ListRollsSeenParams{
			GameID: gameID, PlayerID: player.ID,
		})
		if err != nil {
			respondReadFailed(r.Context(), w, "which rolls you have seen", err)
			return
		}
		unseen, seen := []int64{}, []int64{}
		for _, row := range rows {
			if row.Seen {
				seen = append(seen, row.ID)
			} else {
				unseen = append(unseen, row.ID)
			}
		}
		respond(w, http.StatusOK, map[string]any{"unseen_roll_ids": unseen, "seen_roll_ids": seen})
	}
}

// MarkRollSeen handles PUT /api/tables/{id}/seen/rolls/{rollId}. No body, and
// answers 204. Any resolved roll of the table may be marked, however old; a
// repeat changes nothing.
//
// It never waits on the roll's own transaction: an unresolved roll is refused on a
// plain read, which sees the roll as last committed, and the insert's foreign key
// takes only a KEY SHARE lock on the roll's row, which settleRoll's update of it
// allows.
func MarkRollSeen(s *db.Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		gameID, player, ok := parseGamePlayer(w, r, s.Q)
		if !ok {
			return
		}
		rollID, err := strconv.ParseInt(chi.URLParam(r, "rollId"), 10, 64)
		if err != nil {
			respondErr(w, http.StatusBadRequest, "invalid roll id")
			return
		}
		ctx := r.Context()
		roll, err := s.Q.GetDiceRollByID(ctx, rollID)
		if err != nil || roll.GameID != gameID {
			respondLookup(ctx, w, err, http.StatusNotFound, "roll not found")
			return
		}
		if !roll.ResolvedAt.Valid {
			respondErr(w, http.StatusConflict, "these dice haven't been rolled yet")
			return
		}
		if err := s.Q.MarkRollSeen(ctx, dbgen.MarkRollSeenParams{PlayerID: player.ID, RollID: rollID}); err != nil {
			respondInternalErr(w, r, "could not update seen marker", err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}
}
