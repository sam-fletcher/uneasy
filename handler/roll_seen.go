package handler

// handler/roll_seen.go — which player has seen which roll's dice (migration 094;
// DECISIONS "The roll's sheet", "Who sees it, and when"). Three routes: the roll
// that waits for this player, the rolls they haven't seen, and marking one seen.
//
// Each is the caller's own and is sent to nobody else: no broadcast, no log post,
// and seeing is not a move (move_routes.go). Nothing the table loads today asks
// either question, and nothing should: the list of unseen rolls grows until a
// page marks them.
//
// Which rolls count is in db/queries/roll_seen.sql: plans' rolls, leaving out a
// duel's final one, whose dice were already seen in the bouts.

import (
	"errors"
	"net/http"
	"strconv"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"

	"uneasy/db"
	dbgen "uneasy/db/gen"
)

// GetWaitingRoll handles GET /api/tables/{id}/rolls/waiting: the roll whose dice
// this player is still owed, in the shape of GET /api/rolls/{rollId}, or the
// empty answer (noRoll) when there is none. GET /rolls/active can't answer this:
// it gives an open roll first, so a festivity guest's missed roll would stay
// hidden while the next guest rolls.
func GetWaitingRoll(s *db.Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		gameID, player, ok := parseGamePlayer(w, r, s.Q)
		if !ok {
			return
		}
		ctx := r.Context()
		roll, err := s.Q.GetWaitingRoll(ctx, dbgen.GetWaitingRollParams{GameID: gameID, PlayerID: player.ID})
		if errors.Is(err, pgx.ErrNoRows) {
			respond(w, http.StatusOK, noRoll)
			return
		}
		if err != nil {
			respondReadFailed(ctx, w, "the waiting roll", err)
			return
		}
		respondRoll(ctx, w, s.Q, &roll, player.ID)
	}
}

// GetUnseenRolls handles GET /api/tables/{id}/seen/rolls:
// {"unseen_roll_ids": [...]}, oldest first.
func GetUnseenRolls(s *db.Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		gameID, player, ok := parseGamePlayer(w, r, s.Q)
		if !ok {
			return
		}
		ids, err := s.Q.ListUnseenRollIDs(r.Context(), dbgen.ListUnseenRollIDsParams{
			GameID: gameID, PlayerID: player.ID,
		})
		if err != nil {
			respondReadFailed(r.Context(), w, "the unseen rolls", err)
			return
		}
		respond(w, http.StatusOK, map[string]any{"unseen_roll_ids": ids})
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
