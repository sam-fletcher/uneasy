package handler

// handler/assets_main_character.go — Promoting and demoting a peer asset
// to/from main character. The pure rule decision lives in
// game.DecideMainCharacterChange; these helpers load inputs, run it, and
// apply the resulting tears, destroys, flag flips, and broadcasts.

import (
	"context"
	"net/http"
	"slices"

	dbgen "uneasy/db/gen"
	"uneasy/game"
	"uneasy/hub"
	"uneasy/model"
)

// tearOldMainCharacterMarginalia tears the marginalia the MC swap requires
// (and destroys the old MC if that was its last intact one), broadcasting and
// logging each step. Split out of tearAndReplaceOldMainCharacter to keep the
// nesting shallow. Returns false on error.
func tearOldMainCharacterMarginalia(
	ctx context.Context,
	w http.ResponseWriter,
	r *http.Request,
	q *dbgen.Queries,
	manager *hub.Manager,
	oldMC *dbgen.Asset,
	oldMargs []dbgen.Marginalium,
	player *dbgen.Player,
	decision game.MCDecision,
) bool {
	target := marginaliaByPosition(oldMargs, decision.TearPosition)
	torn, err := q.TearMarginalia(ctx, dbgen.TearMarginaliaParams{
		ID:       target.ID,
		TornByID: &player.ID,
	})
	if err != nil {
		respondInternalErr(w, r, "could not tear marginalia", err)
		return false
	}
	if torn == 0 {
		return destroyIfEveryNoteTorn(w, r, q, manager, oldMC)
	}
	// The swap's tear is news to everyone but the player who swapped (asset_news.go).
	if err := recordAssetNews(ctx, q, oldMC.ID, newsNoteTorn, &target.ID, &player.ID); err != nil {
		respondInternalErr(w, r, "could not tear marginalia", err)
		return false
	}
	if h, ok := manager.Get(oldMC.GameID); ok {
		h.SendEvent(ctx, model.EventMarginaliaTorn, model.MarginaliaTornPayload{
			AssetID:  oldMC.ID,
			Position: decision.TearPosition,
			TornByID: player.ID,
		})
	}
	if g, gErr := q.GetGameByID(ctx, oldMC.GameID); gErr == nil {
		EmitMarginaliaTorn(
			ctx,
			q,
			manager,
			oldMC.GameID,
			*oldMC,
			*target,
			ownBreak(player.ID),
			decision.DestroysOldMC,
			logRow(g),
		)
	}

	if !decision.DestroysOldMC {
		return true
	}
	if err := q.DestroyAsset(ctx, oldMC.ID); err != nil {
		respondInternalErr(w, r, "could not destroy old main character", err)
		return false
	}
	announceOldMCDestroyed(ctx, q, manager, oldMC)
	return true
}

// destroyIfEveryNoteTorn is the tear half for a request whose tear touched no
// row: a concurrent request tore the note after this one read the old main
// character's marginalia. That tear is not announced here, since it happened
// elsewhere. The old MC may still need destroying, though: the note may have
// been torn by a path that doesn't destroy (the dev tear), so the rule is checked
// against the rows as they are now. The destruction is announced only when this
// call makes it; DestroyIfAllMarginaliaTorn is a no-op on an asset already
// destroyed. Returns false on error.
func destroyIfEveryNoteTorn(
	w http.ResponseWriter,
	r *http.Request,
	q *dbgen.Queries,
	manager *hub.Manager,
	oldMC *dbgen.Asset,
) bool {
	destroyed, err := q.DestroyIfAllMarginaliaTorn(r.Context(), oldMC.ID)
	if err != nil {
		respondInternalErr(w, r, "could not destroy old main character", err)
		return false
	}
	if destroyed == 0 {
		return true
	}
	announceOldMCDestroyed(r.Context(), q, manager, oldMC)
	return true
}

// announceOldMCDestroyed broadcasts and logs the destruction of the old main
// character, and marks it destroyed in memory. The row is already destroyed.
func announceOldMCDestroyed(
	ctx context.Context,
	q *dbgen.Queries,
	manager *hub.Manager,
	oldMC *dbgen.Asset,
) {
	if h, ok := manager.Get(oldMC.GameID); ok {
		h.SendEvent(ctx, model.EventAssetDestroyed, assetDestroyedPayload(ctx, q, oldMC.ID))
	}
	if g, gErr := q.GetGameByID(ctx, oldMC.GameID); gErr == nil {
		EmitAssetDestroyed(ctx, q, manager, oldMC.GameID, *oldMC, logRow(g))
	}
	oldMC.IsDestroyed = true
}

// tearAndReplaceOldMainCharacter handles replacing an existing main character
// with a new one. It performs any necessary tearing, broadcasts events, and
// clears the old MC's flag. Returns false on error.
func tearAndReplaceOldMainCharacter(
	ctx context.Context,
	w http.ResponseWriter,
	r *http.Request,
	q *dbgen.Queries,
	manager *hub.Manager,
	oldMC *dbgen.Asset,
	oldMargs []dbgen.Marginalium,
	player *dbgen.Player,
	asset *dbgen.Asset,
	decision game.MCDecision,
) bool {
	if decision.NeedsTear {
		if !tearOldMainCharacterMarginalia(ctx, w, r, q, manager, oldMC, oldMargs, player, decision) {
			return false
		}
	}

	// Clear the old MC's flag and tell the table, destroyed or not: a destroyed
	// asset stays in the client's list (flagged), so its star must clear live.
	err := q.SetMainCharacter(ctx, dbgen.SetMainCharacterParams{
		ID:              oldMC.ID,
		IsMainCharacter: false,
	})
	if err != nil {
		respondInternalErr(w, r, "could not clear old main character", err)
		return false
	}
	if e, err := loadAssetEnriched(r, q, oldMC.ID); err == nil {
		if h, ok := manager.Get(asset.GameID); ok {
			h.SendEvent(ctx, model.EventAssetUpdated, model.AssetPayload{Asset: e})
		}
	}
	return true
}

// mainCharacterSwapOpen is the allowlist of row states in which a player who
// already has a main character may replace it: a turn's scene being set or
// played (follow scenes included — followSceneGate returns these same kinds)
// and the plan step after it. Every other state is closed, and so is any state
// added later: list the open ones, never the closed ones, so a new phase starts
// shut until someone decides it should open.
//
// Why: the former main character is broken by the swap, and if that tears its
// last note it is destroyed — which could land on something a resolving plan
// holds (a duel stake, Liaise's meeting peer, a festivity guest's tear).
// Owner ruling 2026-11-30 (RULINGS, Assets and main characters; DECISIONS,
// Screen anatomy, "Out-of-turn actions"). The rows a prepared plan waits are
// SceneSetting too, so they stay open: plans re-check their saved assets when
// they resolve. The retinue doesn't mirror this list: the row state carries the
// answer as MainCharacterSwapOpen.
//
// A slice, not a switch or a map: the exhaustive linter would demand every state
// be listed, which is the blocklist this is built to avoid.
var mainCharacterSwapOpenStates = []model.RowStateKind{
	model.RowStateSceneSetting,
	model.RowStateSceneActive,
	model.RowStatePostSceneAction,
}

func mainCharacterSwapOpen(kind model.RowStateKind) bool {
	return slices.Contains(mainCharacterSwapOpenStates, kind)
}

// mainCharacterSwapClosedMessage is the one line a closed window shows, on the
// server and in the retinue alike (R13-20).
const mainCharacterSwapClosedMessage = "You can change main character during scenes and plan preparation."

// The lines a player with no main character gets when they ask for a new one
// before the replacement gate (RowStateAwaitMainCharacterChoice) opens. The
// gate waits for the plan, the row's cost of battle, or the phase to end
// (RULINGS, Assets and main characters, 2026-12-01). The Shake-Up never opens it.
const (
	mainCharacterAfterPlanMessage   = "You'll choose a new main character once this plan is over."
	mainCharacterAfterBattleMessage = "You'll choose a new main character once this row's cost of battle is paid."
	mainCharacterShakeUpMessage     = "No new main character is chosen during the Shake-Up."
)

// ensureMainCharacterChoiceGate refuses a player who has no main character a
// new one unless the replacement gate is open for them. Writes the 409 itself
// and returns false when refused. The row state is per game, not per viewer:
// the gate names the players who owe a choice, and a caller with no main
// character is always one of them, so the membership check is belt and braces.
// Mid-plan the gate is shut with the plan line. In the cost-of-battle step, a
// battle cost owed or a surrender claim open (a surrender is a form of paying
// the cost, RULINGS, Make War), it's shut with the battle line. The Shake-Up
// never opens it (RULINGS, Assets and main characters).
func ensureMainCharacterChoiceGate(
	w http.ResponseWriter, r *http.Request, q *dbgen.Queries, gameID, playerID int64,
) bool {
	ctx := r.Context()
	rs, err := ComputeRowState(ctx, q, gameID)
	if err != nil {
		respondInternalErr(w, r, "could not read row state", err)
		return false
	}
	if rs.Kind == model.RowStateAwaitMainCharacterChoice && slices.Contains(rs.ActingPlayerIDs, playerID) {
		return true
	}
	row, err := q.GetGameByID(ctx, gameID)
	if err != nil {
		respondInternalErr(w, r, "could not read game", err)
		return false
	}
	msg := mainCharacterAfterPlanMessage
	switch {
	case row.Phase == model.PhaseShakeUp:
		msg = mainCharacterShakeUpMessage
	case rs.Kind == model.RowStateAwaitBattleCost || rs.Kind == model.RowStateAwaitSurrenderClaim:
		msg = mainCharacterAfterBattleMessage
	}
	respondErr(w, http.StatusConflict, msg)
	return false
}

// applyMainCharacterChange handles promoting a peer to main character. Rule
// logic (validation, tear-required-or-not, destroy-on-tear) lives in
// game.DecideMainCharacterChange; this function loads the inputs, runs the
// decision, and applies the resulting writes + broadcasts.
func applyMainCharacterChange(
	ctx context.Context,
	w http.ResponseWriter,
	r *http.Request,
	q *dbgen.Queries,
	manager *hub.Manager,
	asset *dbgen.Asset,
	player *dbgen.Player,
	isMainCharacter bool,
	tearPosition *int16,
) bool {
	if !isMainCharacter {
		// A demote left the player with no main character, and the replacement
		// gate then let them pick any peer with no tear: the book's cost
		// skipped. The only way to stop being a main character is to promote
		// another peer (RULINGS, Assets and main characters, 2026-11-30).
		respondErr(w, http.StatusBadRequest,
			"you can't stop being your main character; make another peer your main character instead")
		return false
	}

	// Find existing MC (if any, other than the asset being promoted).
	owned, err := q.ListAssetsByOwner(ctx, player.ID)
	if err != nil {
		respondInternalErr(w, r, "could not list owner assets", err)
		return false
	}
	var oldMC *dbgen.Asset
	for i := range owned {
		a := &owned[i]
		if a.GameID == asset.GameID && a.IsMainCharacter && a.ID != asset.ID && !a.IsDestroyed {
			oldMC = a
			break
		}
	}
	// Replacing a main character that is still there is shut outside the window.
	// A player with none has nothing to break, so the swap window doesn't apply:
	// they choose their new main character only at the replacement gate
	// (RowStateAwaitMainCharacterChoice), which refuses them until it opens.
	if oldMC != nil {
		rs, rsErr := ComputeRowState(ctx, q, asset.GameID)
		if rsErr != nil {
			respondInternalErr(w, r, "could not read row state", rsErr)
			return false
		}
		if !mainCharacterSwapOpen(rs.Kind) {
			respondErr(w, http.StatusConflict, mainCharacterSwapClosedMessage)
			return false
		}
	} else if !asset.IsMainCharacter && !ensureMainCharacterChoiceGate(w, r, q, asset.GameID, player.ID) {
		// Re-asserting the main character this asset already is changes nothing:
		// it stays the old 200 no-op, not a refusal. Only choosing a new one waits.
		return false
	}
	var oldMargs []dbgen.Marginalium
	if oldMC != nil {
		oldMargs, err = q.ListMarginaliaByAsset(ctx, oldMC.ID)
		if err != nil {
			respondInternalErr(w, r, "could not load old main character marginalia", err)
			return false
		}
	}

	// Map storage rows → decoupled domain views for the pure decision.
	var targetView *game.AssetView
	if asset != nil {
		targetView = &game.AssetView{AssetType: asset.AssetType}
	}
	var oldMCView *game.AssetView
	if oldMC != nil {
		oldMCView = &game.AssetView{AssetType: oldMC.AssetType}
	}
	margViews := make([]game.MarginaliumView, len(oldMargs))
	for i := range oldMargs {
		margViews[i] = game.MarginaliumView{Position: oldMargs[i].Position, IsTorn: oldMargs[i].IsTorn}
	}

	decision, derr := game.DecideMainCharacterChange(targetView, oldMCView, margViews, tearPosition)
	if derr != nil {
		respondErr(w, derr.Code, derr.Message)
		return false
	}

	if oldMC != nil {
		if !tearAndReplaceOldMainCharacter(ctx, w, r, q, manager,
			oldMC, oldMargs, player, asset, decision) {
			return false
		}
	}

	err = q.SetMainCharacter(ctx, dbgen.SetMainCharacterParams{
		ID:              asset.ID,
		IsMainCharacter: true,
	})
	if err != nil {
		respondInternalErr(w, r, "could not update main character", err)
		return false
	}
	return true
}

// applyMainCharacterRequest is the main-character half of UpdateAsset: it applies
// the change, repoints a stale scene peer at a new main character, and logs the
// change. Returns false after writing the error response.
func applyMainCharacterRequest(
	ctx context.Context,
	w http.ResponseWriter,
	r *http.Request,
	q *dbgen.Queries,
	manager *hub.Manager,
	asset *dbgen.Asset,
	player *dbgen.Player,
	isMainCharacter bool,
	tearPosition *int16,
) bool {
	// The swap is shut at the end anyway, its window being a row state of the Main Event;
	// this says why (ended.go). No lock: nothing opens the window again, and a read that
	// fails leaves the refusal to the checks that follow.
	if g, gErr := q.GetGameByID(ctx, asset.GameID); gErr == nil && g.Phase == model.PhaseEnded {
		respondErr(w, errGameEnded.Status, errGameEnded.Msg)
		return false
	}
	if !applyMainCharacterChange(ctx, w, r, q, manager, asset, player, isMainCharacter, tearPosition) {
		return false
	}
	asset.IsMainCharacter = isMainCharacter
	if isMainCharacter {
		// A stale scene_peers row from the old main character (if the
		// player was a scene participant) would otherwise silently reject
		// the new one as "not in the current scene" — see
		// repointScenePeerToNewMainCharacter.
		repointScenePeerToNewMainCharacter(ctx, q, manager, asset.GameID, player.ID, asset.ID)
	}
	if g, gErr := q.GetGameByID(ctx, asset.GameID); gErr == nil {
		EmitMainCharacterChanged(ctx, q, manager, asset.GameID, *asset, isMainCharacter, player.ID, logRow(g))
	}
	return true
}
