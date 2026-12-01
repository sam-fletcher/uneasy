package handler

import (
	"net/http"

	"uneasy/db"
)

// GetRankings handles GET /api/tables/{id}/rankings.
func GetRankings(s *db.Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		game, _, ok := parseGamePlayerGame(w, r, s.Q)
		if !ok {
			return
		}
		ctx := r.Context()

		rankings, err := s.Q.ListRankingsByGame(ctx, game.ID)
		if err != nil {
			respondInternalErr(w, r, "could not load rankings", err)
			return
		}

		result := map[string]any{"rankings": rankings}
		// The board the next update leaves, beside the current one, the same
		// for every seat. The client refetches this on anything that changes
		// prepared plans, so it always reads both from one place. Null when no
		// update is ahead. A failed token read omits the field (the client keeps
		// the board it had) rather than losing the current rankings with it, as
		// GET /state does.
		if !updateAhead(game) {
			result["projected_rankings"] = (*projectedBoard)(nil)
		} else if tokens, err := s.Q.ListPlanTokensByGame(ctx, game.ID); err != nil {
			loggerFromContext(ctx).WarnContext(ctx, "rankings: could not read plan tokens", "err", err)
		} else {
			result["projected_rankings"] = projectedBoardFor(game, rankings, tokens)
		}
		respond(w, http.StatusOK, result)
	}
}
