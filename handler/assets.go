package handler

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"

	"github.com/go-chi/chi/v5"

	"uneasy/db"
	dbgen "uneasy/db/gen"
	gamepkg "uneasy/game"
	"uneasy/hub"
	"uneasy/model"
)

// ── Shared helpers ────────────────────────────────────────────────────────────

const maxMarginalia = gamepkg.MaxMarginalia

// assetWithMarginalia is the enriched response type for asset API calls.
// It embeds the base asset and adds the marginalia slice inline.
type assetWithMarginalia struct {
	dbgen.Asset

	Marginalia []dbgen.Marginalium `json:"marginalia"`
	// SecretCount is the total number of secrets on the asset (existence),
	// public to every player. The content stays gated by secret_visibility;
	// clients derive the "known to me" count from the visible-secrets list and
	// treat the remainder (SecretCount − known) as hidden. Newly-created assets
	// have none, so the zero value is correct wherever it isn't set.
	SecretCount int64 `json:"secret_count"`
}

// loadAssetEnriched reads an asset, with its marginalia and secret count, to
// announce after a write has committed. Every caller is past its write, so a
// read that fails must not answer as though the write had failed, and an empty
// list of marginalia or a zero count must not stand in for one that couldn't be
// read: the client would show it as the truth. If either can't be read it
// answers the bare row, which has no marginalia or secret_count keys. The client
// merges asset.updated over the asset it holds (ws-handlers.ts), so it keeps its
// own. The error is for the row itself, which is all there is to announce.
func loadAssetEnriched(r *http.Request, q *dbgen.Queries, assetID int64) (any, error) {
	ctx := r.Context()
	asset, err := q.GetAssetByID(ctx, assetID)
	if err != nil {
		return nil, err
	}
	marginalia, err := q.ListMarginaliaByAsset(ctx, assetID)
	if err != nil {
		logFailure(ctx, "announcing an asset without its marginalia", err, "asset_id", assetID)
		return asset, nil
	}
	// Total secret count (existence) — public.
	secretCount, err := q.CountSecretsByAsset(ctx, assetID)
	if err != nil {
		logFailure(ctx, "announcing an asset without its secret count", err, "asset_id", assetID)
		return asset, nil
	}
	// A nil slice serializes as JSON null, which the Retinue can't draw.
	if marginalia == nil {
		marginalia = []dbgen.Marginalium{}
	}
	return assetWithMarginalia{Asset: asset, Marginalia: marginalia, SecretCount: secretCount}, nil
}

// requireAssetAccess validates the assetId URL param, loads the asset, and
// confirms the caller is a member of that game. Returns the asset and player.
func requireAssetAccess(w http.ResponseWriter, r *http.Request, q *dbgen.Queries) (*dbgen.Asset, *dbgen.Player, bool) {
	assetID, err := strconv.ParseInt(chi.URLParam(r, "assetId"), 10, 64)
	if err != nil {
		respondErr(w, http.StatusBadRequest, "invalid asset id")
		return nil, nil, false
	}
	asset, err := q.GetAssetByID(r.Context(), assetID)
	if err != nil {
		respondLookup(r.Context(), w, err, http.StatusNotFound, "asset not found")
		return nil, nil, false
	}
	player, ok := requirePlayerInGame(w, r, q, asset.GameID)
	if !ok {
		return nil, nil, false
	}
	return &asset, player, true
}

// requireAssetOwner is like requireAssetAccess but also checks ownership.
func requireAssetOwner(w http.ResponseWriter, r *http.Request, q *dbgen.Queries) (*dbgen.Asset, *dbgen.Player, bool) {
	asset, player, ok := requireAssetAccess(w, r, q)
	if !ok {
		return nil, nil, false
	}
	if asset.OwnerID != player.ID {
		respondErr(w, http.StatusForbidden, "you do not own this asset")
		return nil, nil, false
	}
	return asset, player, true
}

// marginaliaByPosition scans a marginalia list and returns the entry at the
// given position, or nil if not found.
func marginaliaByPosition(list []dbgen.Marginalium, pos int16) *dbgen.Marginalium {
	for i := range list {
		if list[i].Position == pos {
			return &list[i]
		}
	}
	return nil
}

// requireOneMarginalia trims and filters raw marginalia strings, requiring
// exactly one non-empty entry to remain. Every player-authored asset-creation
// route shares this validator so the error wording stays uniform.
func requireOneMarginalia(raw []string) (string, error) {
	var found []string
	for _, m := range raw {
		if m = strings.TrimSpace(m); m != "" {
			found = append(found, m)
		}
	}
	if len(found) != 1 {
		return "", errors.New("a new asset needs a name and one marginalia")
	}
	if len([]rune(found[0])) > maxMarginaliaLen {
		return "", fmt.Errorf("marginalia must be at most %d characters", maxMarginaliaLen)
	}
	return found[0], nil
}

// createAssetWithFirstMarginalia creates an asset and its first marginalia
// (position 1) atomically, and records the arrival as news. Takes q so callers
// choose their own transaction — plan routes have deps.InTx (tx.go); use it
// where the route isn't already inside one.
func createAssetWithFirstMarginalia(
	ctx context.Context, q *dbgen.Queries, params dbgen.CreateAssetParams, margText string,
) (dbgen.Asset, []dbgen.Marginalium, error) {
	asset, marginalia, err := createAssetRows(ctx, q, params, margText)
	if err != nil {
		return dbgen.Asset{}, nil, err
	}
	// A new asset is news as a whole (its first note is part of it, not news of
	// its own): to all but its creator, whoever's Ready made it (asset_news.go).
	if err := recordAssetNews(ctx, q, asset.ID, newsArrived, nil, &params.CreatorID); err != nil {
		return dbgen.Asset{}, nil, fmt.Errorf("could not record the new asset: %w", err)
	}
	return asset, marginalia, nil
}

// createAssetRows is createAssetWithFirstMarginalia without the news record,
// for the Prologue alone: nothing before the Main Event is news (asset_news.go),
// and the claim's statement budget (prologue_query_budget_integration_test.go)
// has no room for a record that could never insert.
func createAssetRows(
	ctx context.Context, q *dbgen.Queries, params dbgen.CreateAssetParams, margText string,
) (dbgen.Asset, []dbgen.Marginalium, error) {
	asset, err := q.CreateAsset(ctx, params)
	if err != nil {
		return dbgen.Asset{}, nil, fmt.Errorf("could not create asset: %w", err)
	}
	m, err := q.CreateMarginalia(ctx, dbgen.CreateMarginaliaParams{
		AssetID:  asset.ID,
		Position: 1,
		Text:     margText,
	})
	if err != nil {
		return dbgen.Asset{}, nil, fmt.Errorf("could not create marginalia: %w", err)
	}
	return asset, []dbgen.Marginalium{m}, nil
}

// ── Asset handlers ────────────────────────────────────────────────────────────

// ListAssets handles GET /api/tables/{id}/assets.
//
// Returns all assets in the game, destroyed ones included (flagged is_destroyed), each with their marginalia.
func ListAssets(s *db.Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		gameID, _, ok := parseGamePlayer(w, r, s.Q)
		if !ok {
			return
		}

		// Display path only: include destroyed assets so the retinue can
		// render them as read-only "tombstone" cards. Gameplay logic must
		// never use this query — it stays on the filtered ListAssetsByGame /
		// ListAssetsByOwner so destroyed assets never leak into mechanics.
		assets, err := s.Q.ListAllAssetsByGame(r.Context(), gameID)
		if err != nil {
			respondInternalErr(w, r, "could not load assets", err)
			return
		}

		// Total secret count per asset (existence), in one query. Content stays
		// gated by secret_visibility; only the count is public.
		secretCounts, err := s.Q.CountSecretsByGame(r.Context(), gameID)
		if err != nil {
			respondReadFailed(r.Context(), w, "secret counts of assets", err)
			return
		}
		secretCountByAsset := make(map[int64]int64, len(secretCounts))
		for _, c := range secretCounts {
			secretCountByAsset[c.AssetID] = c.SecretCount
		}

		// Marginalia for every asset in one query, same as the secret counts
		// above. This was a per-asset ListMarginaliaByAsset call — 20 extra
		// round trips in a five-player game, on the table-load path, growing
		// with every asset the game creates.
		margRows, err := s.Q.ListMarginaliaByGame(r.Context(), gameID)
		if err != nil {
			respondReadFailed(r.Context(), w, "marginalia of assets", err)
			return
		}
		marginaliaByAsset := make(map[int64][]dbgen.Marginalium, len(assets))
		for _, m := range margRows {
			marginaliaByAsset[m.AssetID] = append(marginaliaByAsset[m.AssetID], m)
		}

		result := make([]assetWithMarginalia, 0, len(assets))
		for _, a := range assets {
			marginalia := marginaliaByAsset[a.ID]
			// An asset with no marginalia has no map key, and a nil slice
			// serializes as JSON null, which the Retinue can't draw.
			if marginalia == nil {
				marginalia = []dbgen.Marginalium{}
			}
			result = append(result, assetWithMarginalia{
				Asset:       a,
				Marginalia:  marginalia,
				SecretCount: secretCountByAsset[a.ID],
			})
		}

		respond(w, http.StatusOK, map[string]any{"assets": result})
	}
}

// UpdateAsset handles PUT /api/assets/{assetId}.
//
// Owner can update the asset name and/or main-character flag.
// Body: { name?, is_main_character?, tear_position? }
//
// When promoting a peer to main character and an existing main character
// already exists for this player, the rules require tearing one of the
// existing MC's marginalia. Callers must pass `tear_position` (1–4) pointing
// at an untorn marginalia on the old MC. If the old MC has no untorn
// marginalia (e.g. all 4 already torn), the swap proceeds without tearing.
func UpdateAsset(s *db.Store, manager *hub.Manager) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		asset, player, ok := requireAssetOwner(w, r, s.Q)
		if !ok {
			return
		}

		var body struct {
			Name            *string `json:"name"`
			IsMainCharacter *bool   `json:"is_main_character"`
			TearPosition    *int16  `json:"tear_position"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			respondErr(w, http.StatusBadRequest, "invalid JSON")
			return
		}

		ctx := r.Context()

		if body.Name != nil {
			name, ok := textField(w, "name", *body.Name, maxAssetNameLen)
			if !ok {
				return
			}
			if name == "" {
				respondErr(w, http.StatusBadRequest, "name cannot be empty")
				return
			}
			oldName, err := renameAsset(ctx, s, asset, player.ID, name)
			if err != nil {
				respondHTTPErr(w, r, err)
				return
			}
			if name != oldName {
				if g, gErr := s.Q.GetGameByID(ctx, asset.GameID); gErr == nil {
					EmitAssetRenamed(ctx, s.Q, manager, asset.GameID, *asset, oldName, name, player.ID, logRow(g))
				}
			}
		}

		// Re-asserting the main character the asset already is is a no-op: no tear,
		// no flag writes, no log post, no broadcast, so a retry or a second tab doesn't
		// repeat them. It comes after the ownership check above, so a request for
		// someone else's asset is still refused. A name in the same request was applied
		// above and is still broadcast below.
		repeatMC := body.IsMainCharacter != nil && *body.IsMainCharacter &&
			asset.IsMainCharacter && !asset.IsDestroyed
		if body.IsMainCharacter != nil && !repeatMC &&
			!applyMainCharacterRequest(ctx, w, r, s.Q, manager, asset, player,
				*body.IsMainCharacter, body.TearPosition) {
			return
		}

		enriched, err := loadAssetEnriched(r, s.Q, asset.ID)
		if err != nil {
			respondInternalErr(w, r, "could not reload asset", err)
			return
		}

		if h, ok := manager.Get(asset.GameID); ok && (body.Name != nil || !repeatMC) {
			h.SendEvent(ctx, model.EventAssetUpdated, model.AssetPayload{Asset: enriched})
		}

		// A main-character change can satisfy a pending replacement-choice gate
		// (the player who lost their MC just promoted a peer). Recompute so the
		// gate clears for the whole table.
		if body.IsMainCharacter != nil && !repeatMC {
			broadcastRowState(r.Context(), s.Q, manager, asset.GameID)
		}

		respond(w, http.StatusOK, map[string]any{"asset": enriched})
	}
}

// renameAsset names the asset, in one transaction: the game's row (ended.go), then the
// asset's lock, then the write. asset is left as it was read under the lock, under its new
// name, and the name it had there is returned.
func renameAsset(
	ctx context.Context, s *db.Store, asset *dbgen.Asset, playerID int64, name string,
) (string, error) {
	var oldName string
	err := s.InTx(ctx, func(q *dbgen.Queries) error {
		if err := holdGameOpen(ctx, q, asset.GameID, onceEnded); err != nil {
			return err
		}
		locked, err := lockOwnedAsset(ctx, q, asset.ID, playerID)
		if err != nil {
			return err
		}
		if err = q.UpdateAssetName(ctx, dbgen.UpdateAssetNameParams{ID: asset.ID, Name: name}); err != nil {
			return failedErr(ctx, "could not update name", err)
		}
		oldName = locked.Name
		locked.Name = name
		*asset = locked
		return nil
	})
	return oldName, err
}

// ReplaceMainCharacterWithNewPeer handles
// POST /api/tables/{id}/replace-main-character.
//
// The "no peers left" escape hatch for the replacement-main-character gate
// (RowStateAwaitMainCharacterChoice): when a player has lost their main
// character and has no remaining peer to promote, they conscript a brand new
// peer to be their main character. The custom-rule cost is that ALL of their
// assets — including the new peer — become leveraged.
//
// Guarded to that exact situation: rejected if the caller still has a main
// character (nothing to replace) or still owns a non-destroyed peer (they must
// promote it via PUT /assets/{id} instead, which is free), and rejected until
// the replacement gate opens for the caller (ensureMainCharacterChoiceGate):
// mid-plan, at a row's cost of battle and in the Shake-Up they wait.
// Body: { name, marginalia: ["text", ...] }  (>= 1 marginalia, per the
// asset-creation rule).
func ReplaceMainCharacterWithNewPeer(s *db.Store, manager *hub.Manager) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		gameID, player, ok := parseGamePlayer(w, r, s.Q)
		if !ok {
			return
		}
		name, margs, ok := parseConscriptBody(w, r)
		if !ok {
			return
		}

		ctx := r.Context()
		owned, err := s.Q.ListAssetsByOwner(ctx, player.ID)
		if err != nil {
			respondInternalErr(w, r, "could not list owner assets", err)
			return
		}
		if !ensureOwesConscription(w, owned, gameID) {
			return
		}
		if !ensureMainCharacterChoiceGate(w, r, s.Q, gameID, player.ID) {
			return
		}

		asset, marginalia, err := createConscriptedMainCharacter(ctx, s, gameID, player.ID, name, margs)
		if err != nil {
			respondHTTPErr(w, r, err)
			return
		}

		broadcastConscription(r, s.Q, manager, gameID, player.ID, asset, marginalia, owned)
		// See UpdateAsset's promotion path — a stale scene_peers row from the
		// destroyed main character would otherwise silently reject the new one.
		repointScenePeerToNewMainCharacter(ctx, s.Q, manager, gameID, player.ID, asset.ID)
		// Clears the replacement-choice gate now that the player has an MC again.
		broadcastRowState(ctx, s.Q, manager, gameID)

		// The asset as the transaction left it: no read to fail after the write.
		respond(w, http.StatusCreated, map[string]any{
			"asset": assetWithMarginalia{Asset: asset, Marginalia: marginalia},
		})
	}
}

// parseConscriptBody decodes and validates the conscript request body, writing
// the error response itself on failure. Requires a name and at least one
// marginalia (per the asset-creation rule), capped at maxMarginalia. Extra
// marginalia beyond the first can always be added from the retinue afterward.
func parseConscriptBody(w http.ResponseWriter, r *http.Request) (string, []string, bool) {
	var body struct {
		Name       string   `json:"name"`
		Marginalia []string `json:"marginalia"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		respondErr(w, http.StatusBadRequest, "invalid JSON")
		return "", nil, false
	}
	name, ok := textField(w, "name", body.Name, maxAssetNameLen)
	if !ok {
		return "", nil, false
	}
	if name == "" {
		respondErr(w, http.StatusBadRequest, "name is required")
		return "", nil, false
	}
	var margs []string
	for _, m := range body.Marginalia {
		if m = strings.TrimSpace(m); m != "" {
			margs = append(margs, m)
		}
	}
	if len(margs) < 1 {
		respondErr(w, http.StatusBadRequest, "a new character needs a name and one marginalia")
		return "", nil, false
	}
	if len(margs) > maxMarginalia {
		respondErr(w, http.StatusBadRequest, fmt.Sprintf("at most %d marginalia", maxMarginalia))
		return "", nil, false
	}
	margs, ok = textFieldSlice(w, margs, maxMarginaliaLen)
	if !ok {
		return "", nil, false
	}
	return name, margs, true
}

// ensureOwesConscription guards the conscript route to its exact situation: the
// caller has no main character (nothing to replace ⇒ reject) and no
// non-destroyed peer (a peer ⇒ they must promote it, which is free). Writes the
// 409 response itself; returns false when the route does not apply.
func ensureOwesConscription(w http.ResponseWriter, owned []dbgen.Asset, gameID int64) bool {
	for i := range owned {
		a := &owned[i]
		if a.GameID != gameID || a.IsDestroyed {
			continue
		}
		if a.IsMainCharacter {
			respondErr(w, http.StatusConflict, "you already have a main character")
			return false
		}
		if a.AssetType == model.AssetPeer {
			respondErr(w, http.StatusConflict, "promote one of your existing peers instead")
			return false
		}
	}
	return true
}

// createConscriptedMainCharacter creates the new peer (flagged main character)
// with its marginalia and applies the custom-rule cost — every asset the player
// owns becomes leveraged — atomically in one transaction.
func createConscriptedMainCharacter(
	ctx context.Context, s *db.Store, gameID, ownerID int64, name string, margs []string,
) (dbgen.Asset, []dbgen.Marginalium, error) {
	var asset dbgen.Asset
	var marginalia []dbgen.Marginalium
	err := s.InTx(ctx, func(q *dbgen.Queries) error {
		var caErr error
		asset, caErr = q.CreateAsset(ctx, dbgen.CreateAssetParams{
			GameID:          gameID,
			OwnerID:         ownerID,
			CreatorID:       ownerID,
			AssetType:       model.AssetPeer,
			Name:            name,
			IsMainCharacter: true,
		})
		if caErr != nil {
			return fmt.Errorf("could not create main character: %w", caErr)
		}
		marginalia = make([]dbgen.Marginalium, 0, len(margs))
		for i, text := range margs {
			m, mErr := q.CreateMarginalia(ctx, dbgen.CreateMarginaliaParams{
				AssetID: asset.ID, Position: int16(i + 1), Text: text,
			})
			if mErr != nil {
				return fmt.Errorf("could not create marginalia: %w", mErr)
			}
			marginalia = append(marginalia, m)
		}
		// The new main character is news to everyone but its creator, the owner
		// (asset_news.go).
		if nErr := recordAssetNews(ctx, q, asset.ID, newsArrived, nil, &ownerID); nErr != nil {
			return fmt.Errorf("could not create main character: %w", nErr)
		}
		if lErr := q.LeverageAllPlayerAssets(ctx, dbgen.LeverageAllPlayerAssetsParams{
			OwnerID: ownerID, GameID: gameID,
		}); lErr != nil {
			return fmt.Errorf("could not leverage assets: %w", lErr)
		}
		// Leveraged along with the rest, so the asset returned is as it now stands.
		asset.IsLeveraged = true
		return nil
	})
	return asset, marginalia, err
}

// broadcastConscription announces the new main character, re-pushes the player's
// now-leveraged assets (a full per-asset reload keeps the merge-not-replace
// contract — see the asset.taken payload note), and logs the conscription.
// `owned` is the pre-conscription asset list (their existing assets).
func broadcastConscription(
	r *http.Request, q *dbgen.Queries, manager *hub.Manager,
	gameID, ownerID int64, asset dbgen.Asset, marginalia []dbgen.Marginalium, owned []dbgen.Asset,
) {
	ctx := r.Context()
	if h, ok := manager.Get(gameID); ok {
		// Made by this request, so there is nothing to read back: the asset, its
		// notes, and no secrets yet.
		h.SendEvent(ctx, model.EventAssetCreated, model.AssetPayload{
			Asset: assetWithMarginalia{Asset: asset, Marginalia: marginalia},
		})
		for i := range owned {
			a := &owned[i]
			if a.GameID != gameID || a.IsDestroyed {
				continue
			}
			if e, err := loadAssetEnriched(r, q, a.ID); err == nil {
				h.SendEvent(ctx, model.EventAssetUpdated, model.AssetPayload{Asset: e})
			}
		}
	}
	if g, err := q.GetGameByID(ctx, gameID); err == nil {
		EmitAssetCreated(ctx, q, manager, gameID, asset, marginalia, logRow(g))
		EmitMainCharacterConscripted(ctx, q, manager, gameID, asset, ownerID, logRow(g))
	}
}
