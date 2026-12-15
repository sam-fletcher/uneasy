package handler

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"strconv"

	"github.com/go-chi/chi/v5"

	"uneasy/db"
	dbgen "uneasy/db/gen"
	gamepkg "uneasy/game"
	"uneasy/hub"
	"uneasy/model"
)

// prologueChoosingOpen is whether the Prologue's claims are still open: the phase is the
// Prologue and the ranking sub-flow has not begun.
func prologueChoosingOpen(game *dbgen.Game) bool {
	return game.Phase == model.PhasePrologue && game.PrologueRankingStep == nil
}

// addPlayerMarginalia is the write behind AddMarginalia: check the count and the cap,
// insert at the first open position, broadcast and post. It runs on whichever queries
// and manager the caller has (the transaction's, held until commit, for a capped card
// asset; the plain ones otherwise). `game` is the game as the caller read it, under the
// lock when there is one.
func addPlayerMarginalia(
	ctx context.Context, q *dbgen.Queries, manager *hub.Manager,
	game *dbgen.Game, asset *dbgen.Asset, playerID int64, text string,
) (dbgen.Marginalium, error) {
	existing, err := q.ListMarginaliaByAsset(ctx, asset.ID)
	if err != nil {
		return dbgen.Marginalium{}, fmt.Errorf("could not check marginalia: %w", err)
	}
	if int64(len(existing)) >= maxMarginalia {
		return dbgen.Marginalium{}, httpErr(http.StatusBadRequest,
			fmt.Sprintf("asset already has %d marginalia", maxMarginalia))
	}

	// The room kept on card assets for the takes still possible (game.PlayerMarginaliaCap).
	// The round is only worth the two queries it costs when the cap can apply.
	if asset.LinkedCardSuit != nil && prologueChoosingOpen(game) {
		turns, err := loadPrologueTurns(ctx, q, game.ID)
		if err != nil {
			return dbgen.Marginalium{}, fmt.Errorf("could not read the round: %w", err)
		}
		if !gamepkg.CanAddPlayerMarginalia(len(existing), true, true, turns.round) {
			return dbgen.Marginalium{}, httpErr(http.StatusConflict,
				gamepkg.RoomKeptMessage(len(existing), turns.round))
		}
	}

	// Find next available position (1-4), skipping occupied slots.
	occupied := map[int16]bool{}
	for _, m := range existing {
		occupied[m.Position] = true
	}
	var nextPos int16
	for p := int16(1); p <= maxMarginalia; p++ {
		if !occupied[p] {
			nextPos = p
			break
		}
	}

	m, err := q.CreateMarginalia(ctx, dbgen.CreateMarginaliaParams{
		AssetID:  asset.ID,
		Position: nextPos,
		Text:     text,
	})
	if err != nil {
		return dbgen.Marginalium{}, fmt.Errorf("could not add marginalia: %w", err)
	}
	// News to everyone but its writer (asset_news.go). Best effort: the note is
	// already stored, and a missing dot is the whole cost of a failure here. (The
	// query records nothing in the Prologue, so inside the capped path's transaction it
	// can't fail and abort it.)
	if nErr := recordAssetNews(ctx, q, asset.ID, newsNoteAdded, &m.ID, &playerID); nErr != nil {
		slog.Default().WarnContext(ctx, "could not record the new note as asset news",
			"asset_id", asset.ID, "marginalia_id", m.ID, "err", nErr)
	}

	broadcastEvent(manager, asset.GameID, model.EventMarginaliaAdded,
		model.MarginaliaPayload{AssetID: asset.ID, Marginalia: m})
	EmitMarginaliaAdded(ctx, q, manager, asset.GameID, *asset, m, playerID, logRow(*game))
	return m, nil
}

// ── Marginalia handlers ───────────────────────────────────────────────────────

// AddMarginalia handles POST /api/assets/{assetId}/marginalia.
//
// Owner adds a marginalia note to their asset (max MaxMarginalia total; a card asset is held to
// fewer while the Prologue's claims are open, 409 with the reason).
// Body: { text }
func AddMarginalia(s *db.Store, manager *hub.Manager) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		asset, player, ok := requireAssetOwner(w, r, s.Q)
		if !ok {
			return
		}

		var body struct {
			Text string `json:"text"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			respondErr(w, http.StatusBadRequest, "invalid JSON")
			return
		}
		text, ok := textField(w, "text", body.Text, maxMarginaliaLen)
		if !ok {
			return
		}
		body.Text = text
		if body.Text == "" {
			respondErr(w, http.StatusBadRequest, "text is required")
			return
		}

		ctx := r.Context()

		// A card asset while the Prologue's claims are open has a cap below four (the room
		// kept for takes), and the count and the insert must not interleave with a claim
		// taking the asset or with another add: they run under the game lock every claim
		// takes. Every other add keeps the plain, lockless path it always had. The lock
		// is not needed for them (nothing else bounds their count but the usual four, which
		// the insert's position check backs), and taking it would queue every note in a
		// game behind every claim for no reason. The asset and game are read again under
		// the lock, since the take that was queued ahead may have moved the asset.
		game, err := s.Q.GetGameByID(ctx, asset.GameID)
		if err != nil {
			respondInternalErr(w, r, "could not load the game", err)
			return
		}
		var m dbgen.Marginalium
		if asset.LinkedCardSuit != nil && prologueChoosingOpen(&game) {
			err = inTx(ctx, s, manager, func(tx *PlanDeps) error {
				locked, lErr := tx.Q.LockGameForTurnEnd(ctx, asset.GameID)
				if lErr != nil {
					return fmt.Errorf("could not lock the game: %w", lErr)
				}
				fresh, aErr := tx.Q.GetAssetByID(ctx, asset.ID)
				if aErr != nil {
					return fmt.Errorf("could not reload the asset: %w", aErr)
				}
				if fresh.OwnerID != player.ID {
					return httpErr(http.StatusForbidden, "you do not own this asset")
				}
				var addErr error
				m, addErr = addPlayerMarginalia(ctx, tx.Q, tx.Manager, &locked, &fresh, player.ID, body.Text)
				return addErr
			})
		} else {
			m, err = addPlayerMarginalia(ctx, s.Q, manager, &game, asset, player.ID, body.Text)
		}
		if err != nil {
			respondHTTPErr(w, r, err)
			return
		}

		respond(w, http.StatusCreated, map[string]any{"marginalia": m})
	}
}

// UpdateMarginalia handles PUT /api/assets/{assetId}/marginalia/{pos}.
//
// Owner updates the text of a marginalia at a given position.
// Body: { text }
func UpdateMarginalia(s *db.Store, manager *hub.Manager) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		asset, player, ok := requireAssetOwner(w, r, s.Q)
		if !ok {
			return
		}

		pos, err := strconv.ParseInt(chi.URLParam(r, "pos"), 10, 16)
		if err != nil || pos < 1 || pos > maxMarginalia {
			respondErr(w, http.StatusBadRequest, fmt.Sprintf("invalid position: must be 1–%d", maxMarginalia))
			return
		}

		var body struct {
			Text string `json:"text"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			respondErr(w, http.StatusBadRequest, "invalid JSON")
			return
		}
		text, ok := textField(w, "text", body.Text, maxMarginaliaLen)
		if !ok {
			return
		}
		body.Text = text
		if body.Text == "" {
			respondErr(w, http.StatusBadRequest, "text is required")
			return
		}

		ctx := r.Context()

		existing, err := s.Q.ListMarginaliaByAsset(ctx, asset.ID)
		if err != nil {
			respondLookup(r.Context(), w, err, http.StatusNotFound, "no marginalia at this position")
			return
		}
		m := marginaliaByPosition(existing, int16(pos))
		if m == nil {
			respondErr(w, http.StatusNotFound, "no marginalia at this position")
			return
		}
		if m.IsTorn {
			respondErr(w, http.StatusConflict, "marginalia is already torn")
			return
		}

		// The row after the write, not the one read above: a Shake-Up claim may have put a title
		// on this marginalia in between, and the broadcast must not take it away.
		updated, err := s.Q.UpdateMarginaliaText(ctx, dbgen.UpdateMarginaliaTextParams{
			ID:   m.ID,
			Text: body.Text,
		})
		if err != nil {
			respondInternalErr(w, r, "could not update marginalia", err)
			return
		}
		m = &updated

		if h, ok := manager.Get(asset.GameID); ok {
			h.BroadcastEvent(model.EventMarginaliaUpdated, model.MarginaliaPayload{
				AssetID:    asset.ID,
				Marginalia: *m,
			})
		}
		if g, err := s.Q.GetGameByID(ctx, asset.GameID); err == nil {
			EmitMarginaliaEdited(ctx, s.Q, manager, asset.GameID, *asset, *m, body.Text, player.ID, logRow(g))
		}

		respond(w, http.StatusOK, map[string]any{"marginalia": m})
	}
}
