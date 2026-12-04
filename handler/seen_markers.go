package handler

import (
	"context"
	"encoding/json"
	"net/http"

	"uneasy/db"
	dbgen "uneasy/db/gen"
)

// GetSeenMarkers handles GET /api/tables/{id}/seen.
//
// Returns the caller's five "new to me" markers and nothing else:
// {"laws": N, "rumors": N, "last_read_post_id": N, "rankings": N|null,
// "tones": N}. "tones" is the highest tone revision seen (migration 068). The Laws,
// Rumors and Rankings markers are the ones GET /state carries as
// laws_rumors_seen, and the chat marker is the one GET /posts carries; this is
// the same data without the board or the feed around it. "rankings" is the last
// rank update seen (0, 4, 8 or 12, named by the row it falls after), null when
// none has been (migration 064).
//
// Why it exists: the markers are per player, and moving one (reading Laws,
// reading chat) is private, so nothing is broadcast to the table. A player's
// other open tabs and devices therefore keep a dot the player has already
// cleared elsewhere, until they reload. A tab that comes back to the foreground
// calls this to catch up. The only other route to the Laws and Rumors markers is
// the whole /state payload, which is too much to fetch every time a phone wakes.
//
// Hidden information: these are the viewer's own markers, selected by the
// viewer's own player id, so another player's marker is unreachable from here
// (migration 058 explains why the Laws and Rumors ones live in their own table:
// a hidden-source rumor's writer could be named by a marker anyone could read).
func GetSeenMarkers(s *db.Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		_, player, ok := parseGamePlayer(w, r, s.Q)
		if !ok {
			return
		}
		seen, err := s.Q.GetLawsRumorsSeen(r.Context(), player.ID)
		if err != nil {
			respondInternalErr(w, r, "could not read seen markers", err)
			return
		}
		respond(w, http.StatusOK, map[string]any{
			"laws":              seen.LawsSeenRev,
			"rumors":            seen.RumorsSeenRev,
			"last_read_post_id": player.LastReadPostID,
			"rankings":          seen.RankingsSeenUpdate,
			"tones":             seen.TonesSeenRev,
		})
	}
}

// MarkRankingsSeen handles PUT /api/tables/{id}/seen/rankings.
// Body: {"seen_update": N}, the latest rank update the client has shown the
// player (0 for the Prologue's, then 4, 8, 12). Returns {"seen_update": stored},
// null while no update has landed for the game. Monotonic and clamped to the
// game's latest update (latestRankingUpdate), private to the caller, and with no
// WebSocket broadcast, like MarkLawsSeen it mirrors. Opening the Rankings sheet
// is what calls it.
func MarkRankingsSeen(s *db.Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		game, player, ok := parseGamePlayerGame(w, r, s.Q)
		if !ok {
			return
		}
		var body struct {
			SeenUpdate int16 `json:"seen_update"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			respondErr(w, http.StatusBadRequest, "invalid JSON")
			return
		}
		if body.SeenUpdate < 0 {
			respondErr(w, http.StatusBadRequest, "seen_update must be non-negative")
			return
		}
		latest, landed := latestRankingUpdate(game)
		if !landed {
			// Nothing to have seen yet: leave the marker where it is.
			seen, err := s.Q.GetLawsRumorsSeen(r.Context(), player.ID)
			if err != nil {
				respondInternalErr(w, r, "could not read seen marker", err)
				return
			}
			respond(w, http.StatusOK, map[string]any{"seen_update": seen.RankingsSeenUpdate})
			return
		}
		stored, err := s.Q.MarkRankingsSeen(r.Context(), dbgen.MarkRankingsSeenParams{
			PlayerID: player.ID, RequestedUpdate: body.SeenUpdate, LatestUpdate: latest,
		})
		if err != nil {
			respondInternalErr(w, r, "could not update seen marker", err)
			return
		}
		respond(w, http.StatusOK, map[string]any{"seen_update": stored})
	}
}

// MarkTonesSeen handles PUT /api/tables/{id}/seen/tones.
// Body: {"seen_rev": N}, the highest tone revision the client has shown the
// player. Returns {"seen_rev": stored}. Monotonic and clamped to the game's
// newest tone revision (MarkTonesSeen's query), private to the caller, and with
// no WebSocket broadcast, like MarkRumorsSeen it mirrors. The Tones sheet's
// being open is what calls it (migration 068).
//
// Tones are anonymous by design (see tone.go): this writes only the caller's own
// marker and no tone, so it cannot name anyone. It does not move on the caller's
// own tone writes: a catch-up there would also swallow other players' earlier
// changes the caller has not seen. The sheet reports instead, since a player
// only changes a tone inside it.
func MarkTonesSeen(s *db.Store) http.HandlerFunc {
	return markSeen(s, func(ctx context.Context, q *dbgen.Queries, gameID, playerID, rev int64) (int64, error) {
		return q.MarkTonesSeen(ctx, dbgen.MarkTonesSeenParams{PlayerID: playerID, RequestedRev: rev, GameID: gameID})
	})
}
