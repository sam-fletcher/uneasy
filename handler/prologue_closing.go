package handler

// handler/prologue_closing.go — The `closing` prologue step ("The Stage is
// Set"), Session 1 of adr/PROLOGUE_CLOSING_STAGE_PLAN.md.
//
// Every player count converges on this step once ranking finishes (the claim that ends round 3
// ranks everyone by points: rankPrologue in prologue_ranking.go). Players ready up via ClosingReady; once everyone is
// ready the server re-validates the hard conditions one more time (a player
// could have un-named their main character after readying — there is no
// un-ready hook on UpdateAsset) and, if they all still pass, advances to
// main_event. CreateExtraPeer shares the same all-ready check, since
// completing the last extra peer can be what makes everyone ready.

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"

	"github.com/jackc/pgx/v5"

	"uneasy/db"
	dbgen "uneasy/db/gen"
	gamepkg "uneasy/game"
	"uneasy/hub"
	"uneasy/model"
)

// ClosingReadyView is the JSON shape for one player's ready flag, returned
// as part of GetPrologueClosingState's closing_ready field.
type ClosingReadyView struct {
	PlayerID int64 `json:"player_id"`
	Ready    bool  `json:"ready"`
}

// ExtraPeerView is one extra peer, as GetPrologueClosingState returns it.
type ExtraPeerView struct {
	PlayerID int64  `json:"player_id"`
	TileID   string `json:"tile_id"` // the title's fixed tile id
	AssetID  int64  `json:"asset_id"`
}

// PrologueScoreView is what one player scored on one track (raw points: the screens add 100).
type PrologueScoreView struct {
	PlayerID int64  `json:"player_id"`
	Track    string `json:"track"`
	Points   int    `json:"points"`
}

// PrologueClosingState is what the closing stage reads besides the rankings and the assets: who
// made an extra peer, who is ready, and what each player scored (for the final board's numbers
// and its tie line).
type PrologueClosingState struct {
	ExtraPeers   []ExtraPeerView     `json:"extra_peers"`
	ClosingReady []ClosingReadyView  `json:"closing_ready"`
	Scores       []PrologueScoreView `json:"scores"`
}

// GetPrologueClosingState handles GET /api/tables/{id}/prologue/closing-state.
func GetPrologueClosingState(s *db.Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		gameID, _, ok := parseGamePlayer(w, r, s.Q)
		if !ok {
			return
		}
		ctx := r.Context()
		extras, err := s.Q.ListExtraPeersByGame(ctx, gameID)
		if err != nil {
			respondInternalErr(w, r, "could not load extra peers", err)
			return
		}
		closingReady, err := s.Q.ListClosingReadyByGame(ctx, gameID)
		if err != nil {
			respondInternalErr(w, r, "could not load closing-ready flags", err)
			return
		}
		scores, err := s.Q.ListPrologueScoresByGame(ctx, gameID)
		if err != nil {
			respondInternalErr(w, r, "could not load the scores", err)
			return
		}
		out := PrologueClosingState{
			ExtraPeers:   make([]ExtraPeerView, 0, len(extras)),
			ClosingReady: make([]ClosingReadyView, 0, len(closingReady)),
			Scores:       make([]PrologueScoreView, 0, len(scores)),
		}
		for _, e := range extras {
			out.ExtraPeers = append(
				out.ExtraPeers,
				ExtraPeerView{PlayerID: e.PlayerID, TileID: e.TileID, AssetID: e.AssetID},
			)
		}
		for _, c := range closingReady {
			out.ClosingReady = append(out.ClosingReady, ClosingReadyView{PlayerID: c.PlayerID, Ready: c.Ready})
		}
		for _, sc := range scores {
			out.Scores = append(
				out.Scores,
				PrologueScoreView{PlayerID: sc.PlayerID, Track: sc.Track, Points: int(sc.Points)},
			)
		}
		respond(w, http.StatusOK, out)
	}
}

// ClosingReady handles POST /api/tables/{id}/prologue/closing-ready.
//
// Body: {"ready": bool}. Un-readying is always allowed, like the track-done
// toggle. Readying requires the caller's main character to be named (not
// blank, not the creation placeholder), their extra peer to already exist in
// games of 3 or fewer players, and every asset they own to carry at least one
// marginalia. When this write makes every player ready, the server
// re-validates those same conditions for everyone before advancing to
// main_event.
func ClosingReady(s *db.Store, manager *hub.Manager) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		gameID, player, ok := parseGamePlayer(w, r, s.Q)
		if !ok {
			return
		}
		ctx := r.Context()
		game := loadGameForPrologue(w, ctx, s.Q, gameID)
		if game == nil {
			return
		}
		if !requirePrologueStep(w, game, gamepkg.PrologueStepClosing) {
			return
		}

		var body struct {
			Ready bool `json:"ready"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			respondErr(w, http.StatusBadRequest, "invalid JSON")
			return
		}

		if body.Ready {
			reason, err := closingReadyGateFailure(ctx, s.Q, gameID, player.ID)
			if err != nil {
				respondInternalErr(w, r, "could not check readiness", err)
				return
			}
			if reason != "" {
				respondErr(w, http.StatusConflict, reason)
				return
			}
		}

		err := inTx(ctx, s, manager, func(tx *PlanDeps) error {
			if sErr := tx.Q.SetClosingReady(ctx, dbgen.SetClosingReadyParams{
				GameID: gameID, PlayerID: player.ID, Ready: body.Ready,
			}); sErr != nil {
				return errors.New("could not save readiness")
			}
			if body.Ready {
				return maybeAdvanceFromClosing(ctx, tx.Q, tx.Manager, gameID)
			}
			return nil
		})
		if err != nil {
			respondErr(w, http.StatusInternalServerError, err.Error())
			return
		}

		broadcastEvent(manager, gameID, model.EventPrologueClosingReadyChg,
			model.PrologueClosingReadyChangedPayload{PlayerID: player.ID, Ready: body.Ready})
		respond(w, http.StatusOK, map[string]any{"ready": body.Ready})
	}
}

// closingReadyGateFailure checks the hard-gate conditions for one player and
// returns a human-readable reason if they fail, or "" if they pass.
func closingReadyGateFailure(ctx context.Context, q *dbgen.Queries, gameID, playerID int64) (string, error) {
	mc, err := q.GetMainCharacterByOwner(ctx, dbgen.GetMainCharacterByOwnerParams{
		GameID: gameID, OwnerID: playerID,
	})
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		// No main character at all — can't happen in the prologue in
		// practice (MC assets are created at join time and the main-event
		// replacement flow doesn't exist yet), but is unambiguously
		// "not named" if it ever does.
		return "name your main character first", nil
	case err != nil:
		return "", err
	case strings.TrimSpace(mc.Name) == "" || mc.Name == model.MainCharacterPlaceholder:
		return "name your main character first", nil
	}
	players, err := q.GetPlayersByGame(ctx, gameID)
	if err != nil {
		return "", err
	}
	if len(players) <= 3 {
		exists, err := q.ExtraPeerExistsForPlayer(ctx, dbgen.ExtraPeerExistsForPlayerParams{
			GameID: gameID, PlayerID: playerID,
		})
		if err != nil {
			return "", err
		}
		if !exists {
			return "create your extra peer first", nil
		}
	}
	// Blank assets (no marginalia at all) are invulnerable — nothing to tear,
	// so they can never be broken toward destruction. The prologue is the only
	// place that mints them in bulk (card claims are names-only by design), so
	// this is where they get closed out; see
	// adr/DRAFT_PEERS_AND_BLANK_ASSETS_PLAN.md D2. Deliberate deviation from the
	// printed prologue rules ("you don't need to fill these all the way out
	// yet"), same family as the main-character name gate above.
	blank, err := q.CountBlankAssetsByOwner(ctx, dbgen.CountBlankAssetsByOwnerParams{
		GameID: gameID, OwnerID: playerID,
	})
	if err != nil {
		return "", err
	}
	if blank > 0 {
		return "give every asset at least one marginalia first", nil
	}
	return "", nil
}

// maybeAdvanceFromClosing re-reads the step for idempotency against
// concurrent requests, then — once every player is marked ready —
// re-validates the hard-gate conditions for all of them before advancing to
// main_event. A player who was ready but now fails re-validation (e.g.
// renamed their main character back to the placeholder) has their ready
// flag cleared and the change broadcast instead of the game advancing.
// Shared by ClosingReady and CreateExtraPeer, since completing the last
// extra peer can itself complete the all-ready condition.
func maybeAdvanceFromClosing(ctx context.Context, q *dbgen.Queries, manager *hub.Manager, gameID int64) error {
	fresh, err := q.GetGameByID(ctx, gameID)
	if err != nil {
		return err
	}
	if fresh.PrologueRankingStep == nil || *fresh.PrologueRankingStep != gamepkg.PrologueStepClosing {
		// Another request already advanced past closing. Nothing to do.
		return nil
	}
	players, err := q.GetPlayersByGame(ctx, gameID)
	if err != nil {
		return err
	}
	readyRows, err := q.ListClosingReadyByGame(ctx, gameID)
	if err != nil {
		return err
	}
	ready := make(map[int64]bool, len(readyRows))
	for _, row := range readyRows {
		if row.Ready {
			ready[row.PlayerID] = true
		}
	}
	for _, p := range players {
		if !ready[p.ID] {
			return nil // not everyone's ready yet
		}
	}

	allOK := true
	for _, p := range players {
		reason, rErr := closingReadyGateFailure(ctx, q, gameID, p.ID)
		if rErr != nil {
			return rErr
		}
		if reason == "" {
			continue
		}
		allOK = false
		if sErr := q.SetClosingReady(ctx, dbgen.SetClosingReadyParams{
			GameID: gameID, PlayerID: p.ID, Ready: false,
		}); sErr != nil {
			return sErr
		}
		broadcastEvent(manager, gameID, model.EventPrologueClosingReadyChg,
			model.PrologueClosingReadyChangedPayload{PlayerID: p.ID, Ready: false})
	}
	if !allOK {
		return nil
	}
	return advanceToMainEvent(ctx, q, manager, gameID)
}
