package handler

import (
	"encoding/json"
	"errors"
	"net/http"

	"uneasy/db"
	dbgen "uneasy/db/gen"
	"uneasy/hub"
	"uneasy/model"
)

// DevTakeAsset handles POST /api/dev/take-asset.
//
// Moves an asset to a chosen player the way a plan's take effect does
// (takeAssetEffect) and posts the usual asset.taken line, so a test can reach
// "bob owns alice's peer" or "alice lost her main character" without playing a
// plan. There is deliberately no player-facing equivalent: assets change hands
// only through plan resolution, never by a raw request.
//
// Body: { "asset_id": N, "player_id": N }. Mounted only when UNEASY_DEV=1.
func DevTakeAsset(s *db.Store, manager *hub.Manager) http.HandlerFunc {
	type request struct {
		AssetID  *int64 `json:"asset_id"`
		PlayerID *int64 `json:"player_id"`
	}
	return func(w http.ResponseWriter, r *http.Request) {
		var body request
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.AssetID == nil || body.PlayerID == nil {
			respondErr(w, http.StatusBadRequest, "asset_id and player_id required")
			return
		}
		ctx := r.Context()
		asset, err := s.Q.GetAssetByID(ctx, *body.AssetID)
		if err != nil {
			respondErr(w, http.StatusNotFound, "asset not found")
			return
		}
		player, err := s.Q.GetPlayerByID(ctx, *body.PlayerID)
		if err != nil || player.GameID != asset.GameID {
			respondErr(w, http.StatusNotFound, "player not found in this game")
			return
		}
		if asset.OwnerID == player.ID {
			respondErr(w, http.StatusConflict, "player already owns this asset")
			return
		}
		oldOwnerID := asset.OwnerID
		updated, err := takeAssetEffect(ctx, s.Q, manager, asset.GameID, asset.ID, oldOwnerID, player.ID)
		if err != nil {
			respondErr(w, http.StatusConflict, err.Error())
			return
		}
		if g, err := s.Q.GetGameByID(ctx, asset.GameID); err == nil {
			EmitAssetTaken(
				ctx,
				s.Q,
				manager,
				asset.GameID,
				asset,
				oldOwnerID,
				player.ID,
				asset.IsMainCharacter,
				logRow(g),
			)
		}
		// Taking a main character clears its flag, so recompute for the
		// replacement-choice gate.
		broadcastRowState(ctx, s.Q, manager, asset.GameID)
		respond(w, http.StatusOK, map[string]any{"asset": updated})
	}
}

// DevTearMarginalia handles POST /api/dev/tear-marginalia.
//
// Tears one marginalia the way a plan's break effect does (breakMarginalia),
// destroying the asset if it was the last, and posts the marginalia.torn line.
// Like DevTakeAsset it exists so tests can reach a damaged board; players
// cannot tear marginalia by raw request.
//
// Body: { "asset_id": N, "position": 1-4, "player_id": N } — player_id is who
// is credited with the tear. Mounted only when UNEASY_DEV=1.
func DevTearMarginalia(s *db.Store, manager *hub.Manager) http.HandlerFunc {
	type request struct {
		AssetID  *int64 `json:"asset_id"`
		Position *int16 `json:"position"`
		PlayerID *int64 `json:"player_id"`
	}
	return func(w http.ResponseWriter, r *http.Request) {
		var body request
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil ||
			body.AssetID == nil || body.Position == nil || body.PlayerID == nil {
			respondErr(w, http.StatusBadRequest, "asset_id, position and player_id required")
			return
		}
		ctx := r.Context()
		asset, err := s.Q.GetAssetByID(ctx, *body.AssetID)
		if err != nil {
			respondErr(w, http.StatusNotFound, "asset not found")
			return
		}
		player, err := s.Q.GetPlayerByID(ctx, *body.PlayerID)
		if err != nil || player.GameID != asset.GameID {
			respondErr(w, http.StatusNotFound, "player not found in this game")
			return
		}
		existing, _ := s.Q.ListMarginaliaByAsset(ctx, asset.ID)
		m := marginaliaByPosition(existing, *body.Position)
		if m == nil {
			respondErr(w, http.StatusNotFound, "no marginalia at this position")
			return
		}
		if m.IsTorn {
			respondErr(w, http.StatusConflict, "marginalia is already torn")
			return
		}
		destroyed, err := breakMarginalia(ctx, s.Q, manager, &asset, m, ownBreak(player.ID))
		if err != nil {
			respondInternalErr(w, r, "could not tear marginalia", err)
			return
		}
		if g, err := s.Q.GetGameByID(ctx, asset.GameID); err == nil {
			EmitMarginaliaTorn(ctx, s.Q, manager, asset.GameID, asset, *m, ownBreak(player.ID), destroyed, logRow(g))
		}
		respond(w, http.StatusOK, map[string]any{"torn": true, "destroyed": destroyed})
	}
}

// DevCreateAsset handles POST /api/dev/tables/{id}/assets.
//
// Dev-only fixture. A player-facing create would let anyone add an asset at
// any moment, outside a plan, so it is mounted only when UNEASY_DEV=1 and the
// app never calls it. Tests use it to seed a board a game would not reach by
// play.
//
// Creates an asset and its one required initial marginalia in one call.
// Always owned by the caller. Plan-gained assets (e.g. Make Introductions
// peers) go through their plan handler's own peer-creation route, which
// routes ownership through AssetRecipientForPlan so demand keep_assets
// winners are honored.
// Body: { asset_type, name, is_main_character?, marginalia: ["text"] }
func DevCreateAsset(s *db.Store, manager *hub.Manager) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		gameID, player, ok := parseGamePlayer(w, r, s.Q)
		if !ok {
			return
		}

		var body struct {
			AssetType       string   `json:"asset_type"`
			Name            string   `json:"name"`
			IsMainCharacter bool     `json:"is_main_character"`
			Marginalia      []string `json:"marginalia"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			respondErr(w, http.StatusBadRequest, "invalid JSON")
			return
		}
		name, ok := textField(w, "name", body.Name, maxAssetNameLen)
		if !ok {
			return
		}
		body.Name = name
		if body.Name == "" {
			respondErr(w, http.StatusBadRequest, "name is required")
			return
		}

		assetType := model.AssetType(body.AssetType)
		switch assetType {
		case model.AssetPeer, model.AssetHolding, model.AssetArtifact, model.AssetResource:
			// valid
		default:
			respondErr(w, http.StatusBadRequest, "invalid asset_type")
			return
		}

		margText, err := requireOneMarginalia(body.Marginalia)
		if err != nil {
			respondErr(w, http.StatusBadRequest, err.Error())
			return
		}

		ctx := r.Context()

		var asset dbgen.Asset
		var marginalia []dbgen.Marginalium
		err = s.InTx(ctx, func(q *dbgen.Queries) error {
			if body.IsMainCharacter {
				if cErr := q.ClearMainCharacter(ctx, dbgen.ClearMainCharacterParams{
					OwnerID: player.ID,
					GameID:  gameID,
				}); cErr != nil {
					return errors.New("could not clear main character")
				}
			}

			var caErr error
			asset, marginalia, caErr = createAssetWithFirstMarginalia(ctx, q, dbgen.CreateAssetParams{
				GameID:          gameID,
				OwnerID:         player.ID,
				CreatorID:       player.ID,
				AssetType:       assetType,
				Name:            body.Name,
				IsMainCharacter: body.IsMainCharacter,
			}, margText)
			return caErr
		})
		if err != nil {
			respondErr(w, http.StatusInternalServerError, err.Error())
			return
		}

		result := assetWithMarginalia{Asset: asset, Marginalia: marginalia}

		if h, ok := manager.Get(gameID); ok {
			h.SendEvent(ctx, model.EventAssetCreated, model.AssetPayload{Asset: result})
		}
		if g, err := s.Q.GetGameByID(ctx, gameID); err == nil {
			EmitAssetCreated(ctx, s.Q, manager, gameID, asset, marginalia, logRow(g))
		}

		respond(w, http.StatusCreated, map[string]any{"asset": result})
	}
}

// DevLeverageAsset handles POST /api/dev/assets/{assetId}/leverage.
//
// Dev-only fixture: marks an owned asset as leveraged with no roll behind it,
// which no player can do. Mounted only when UNEASY_DEV=1. Real leverage goes
// through a roll (POST /api/rolls/{id}/leverage) or a plan.
func DevLeverageAsset(s *db.Store, manager *hub.Manager) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		asset, player, ok := requireAssetOwner(w, r, s.Q)
		if !ok {
			return
		}
		if asset.IsLeveraged {
			respondErr(w, http.StatusConflict, "asset is already leveraged")
			return
		}
		if asset.IsDestroyed {
			respondErr(w, http.StatusConflict, "asset is destroyed")
			return
		}

		if err := s.Q.SetAssetLeveraged(r.Context(), dbgen.SetAssetLeveragedParams{
			ID:          asset.ID,
			IsLeveraged: true,
		}); err != nil {
			respondInternalErr(w, r, "could not leverage asset", err)
			return
		}

		if h, ok := manager.Get(asset.GameID); ok {
			h.SendEvent(r.Context(), model.EventAssetLeveraged, model.AssetIDPayload{
				AssetID:  asset.ID,
				PlayerID: player.ID,
			})
		}
		if game, err := s.Q.GetGameByID(r.Context(), asset.GameID); err == nil {
			EmitAssetLeveraged(r.Context(), s.Q, manager, asset.GameID, *asset, logRow(game))
		}

		respond(w, http.StatusOK, map[string]any{"leveraged": true})
	}
}
