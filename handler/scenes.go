package handler

// handler/scenes.go — Main Event scene structure (SCENES_PLAN.md).
//
// A scene records where it takes place (a holding asset OR free text), how
// much in-fiction time has passed, which peers are present, and the
// follow-on prompt from the plan that just resolved (if any). The focus
// player creates the scene; non-focus players may "claim" any focus-player
// peer that wasn't already locked to its owner.

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"strconv"
	"strings"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"

	"uneasy/db"
	dbgen "uneasy/db/gen"
	"uneasy/game"
	"uneasy/hub"
	"uneasy/model"
)

// ── Helpers ──────────────────────────────────────────────────────────────────

// loadActiveScene returns the active scene for a game, or (nil, nil) if none.
// Errors only on real DB failures.
func loadActiveScene(ctx context.Context, q *dbgen.Queries, gameID int64) (*dbgen.Scene, error) {
	scene, err := q.GetActiveScene(ctx, gameID)
	if err != nil {
		// pgx returns ErrNoRows when there's no active scene; we treat that as
		// a non-error "no active scene" return value.
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, nil
		}
		return nil, err
	}
	return &scene, nil
}

// validateSpeakingAs returns nil if the (player, asset) attribution is
// permitted given the active scene state, or an HTTP-friendly error message.
//
// Per the rules, players may only speak as a character during a Scene, and
// only as characters present in that scene under their control.
//
// scene is the game's active scene (or nil if none) — callers load it once
// via loadActiveScene and pass it in, since they typically also need it to
// stamp scene_id on the post being created.
//
// Rules:
//   - assetID == 0 (unset) → always allowed (speaking as oneself).
//   - A character attribution requires an active scene. The asset must be a
//     scene_peer of the active scene controlled by the caller, OR the caller's
//     main character when the caller is the scene's focus player (the focus
//     player's main character is implicitly present and never recorded as a
//     scene_peer).
func validateSpeakingAs(
	ctx context.Context,
	q *dbgen.Queries,
	gameID, playerID, assetID int64,
	scene *dbgen.Scene,
) (int, string) {
	if assetID == 0 {
		return 0, ""
	}

	asset, err := q.GetAssetByID(ctx, assetID)
	if err != nil {
		return lookupStatus(ctx, err, http.StatusBadRequest, "speak-as asset not found")
	}
	if asset.GameID != gameID {
		return http.StatusBadRequest, "speak-as asset is not part of this game"
	}
	if asset.IsDestroyed {
		return http.StatusBadRequest, "speak-as asset is destroyed"
	}

	// Speaking as a character is only permitted while a scene is active.
	if scene == nil {
		return http.StatusBadRequest, "you can only speak as a character during a scene"
	}

	speaker := sceneSpeakerOf(ctx, q, scene, asset)
	switch {
	case !speaker.present:
		return http.StatusBadRequest, "that character is not in the current scene"
	case speaker.playerID != playerID && speaker.viaPeerRow:
		return http.StatusForbidden, "that character is not yours to speak as"
	case speaker.playerID != playerID:
		// The focus player's implicit main character, asked for by someone else.
		return http.StatusBadRequest, "that character is not in the current scene"
	}
	return 0, ""
}

// sceneSpeaker is who the server lets speak as one asset in one scene.
type sceneSpeaker struct {
	// present: the asset is in the scene at all (a scene_peers row, or the
	// turn-scene focus player's implicit main character).
	present bool
	// playerID: the one player allowed to speak as it, or 0 when present but
	// unclaimed (a peer with no controller): nobody can speak for it, its owner
	// included.
	playerID int64
	// viaPeerRow: the answer came from a scene_peers row rather than the
	// implicit-main-character shortcut.
	viaPeerRow bool
}

// sceneSpeakerOf is the single statement of "who may speak as this asset right
// now", read by both validateSpeakingAs (may THIS player?) and the chat pings
// (who does a peer's @mention reach?). They must never disagree: a ping that
// reaches someone the server would not let speak for that peer, or skips
// someone it would, is a bug (owner ruling 2026-12-05, "A character's ping
// goes to whoever can speak for that character"). The caller has already
// checked that the asset belongs to the game and is not destroyed.
func sceneSpeakerOf(ctx context.Context, q *dbgen.Queries, scene *dbgen.Scene, asset dbgen.Asset) sceneSpeaker {
	if scene == nil {
		return sceneSpeaker{}
	}
	// A peer present in the scene is spoken for by its controller.
	peer, err := q.GetScenePeer(ctx, dbgen.GetScenePeerParams{
		SceneID:     scene.ID,
		PeerAssetID: asset.ID,
	})
	if err == nil {
		sp := sceneSpeaker{present: true, viaPeerRow: true}
		if peer.ControllerPlayerID != nil {
			sp.playerID = *peer.ControllerPlayerID
		}
		return sp
	}

	// The turn-scene focus player's main character is implicitly present and
	// never recorded as a scene_peer. Turn-scene only: a plan-scene records the
	// preparer's main character as an explicit peer row like everyone else's
	// (see PlanSceneStager), so this shortcut would be redundant there — and if
	// a plan-scene's peer row were ever missing (e.g. the preparer had no main
	// character when the scene opened), this clause must NOT paper over that by
	// granting speech anyway.
	if scene.Kind == model.SceneKindTurn &&
		asset.IsMainCharacter && asset.OwnerID == scene.FocusPlayerID {
		return sceneSpeaker{present: true, playerID: asset.OwnerID}
	}
	return sceneSpeaker{}
}

// peerWithController pairs a peer asset ID with its assigned controller
// during scene creation (nil = unclaimed focus-player non-MC peer).
type peerWithController struct {
	AssetID    int64
	Controller *int64
	// Name is the peer asset's name, carried from validation so the
	// scene.started log can list participants without re-reading each asset.
	Name string
}

// scenePeerView is the JSON shape returned alongside a scene response.
type scenePeerView struct {
	PeerAssetID        int64  `json:"peer_asset_id"`
	ControllerPlayerID *int64 `json:"controller_player_id"`
}

type sceneResponse struct {
	Scene any             `json:"scene"`
	Peers []scenePeerView `json:"peers"`
}

func buildSceneResponse(ctx context.Context, q *dbgen.Queries, scene *dbgen.Scene) (sceneResponse, error) {
	peers, err := q.ListScenePeers(ctx, scene.ID)
	if err != nil {
		return sceneResponse{}, err
	}
	views := make([]scenePeerView, 0, len(peers))
	for _, p := range peers {
		views = append(views, scenePeerView{
			PeerAssetID:        p.PeerAssetID,
			ControllerPlayerID: p.ControllerPlayerID,
		})
	}
	return sceneResponse{Scene: scene, Peers: views}, nil
}

// validateAndProcessScenePeers validates present peer IDs and returns their
// processed form with assigned controllers. Returns a non-zero statusCode on
// validation failure.
func validateAndProcessScenePeers(
	ctx context.Context,
	q *dbgen.Queries,
	gameID int64,
	focusPlayerID int64,
	peerIDs []int64,
) ([]peerWithController, int, string) {
	seen := make(map[int64]bool, len(peerIDs))
	ids := make([]int64, 0, len(peerIDs))
	for _, pid := range peerIDs {
		if seen[pid] {
			continue
		}
		seen[pid] = true
		ids = append(ids, pid)
	}
	peers := make([]peerWithController, 0, len(ids))
	if len(ids) == 0 {
		return peers, 0, ""
	}

	// One batched read for every present peer (was one lookup per peer, and
	// a second per peer after the insert to name them in the log).
	rows, err := q.ListAssetsByIDs(ctx, ids)
	if err != nil {
		return nil, failedStatus(ctx, "could not load present peers", err), "could not load present peers"
	}
	byID := make(map[int64]dbgen.Asset, len(rows))
	for _, a := range rows {
		byID[a.ID] = a
	}

	for _, pid := range ids {
		asset, found := byID[pid]
		if !found {
			return nil, http.StatusBadRequest, "present peer not found"
		}
		if asset.GameID != gameID {
			return nil, http.StatusBadRequest, "peer is not part of this game"
		}
		if asset.AssetType != model.AssetPeer {
			return nil, http.StatusBadRequest, "present_peer_ids must reference peer assets"
		}
		if asset.IsDestroyed {
			return nil, http.StatusBadRequest, "peer is destroyed"
		}
		if asset.IsMainCharacter && asset.OwnerID == focusPlayerID {
			// The focus player's main character is implicitly present.
			return nil, http.StatusBadRequest,
				"your main character is implicitly present; do not list it"
		}

		var controller *int64
		switch {
		case asset.OwnerID != focusPlayerID:
			owner := asset.OwnerID
			controller = &owner
		case asset.IsMainCharacter:
			// Already filtered above, but keep the rule explicit.
			controller = &focusPlayerID
		default:
			// Focus-player peer that is NOT their main character → unclaimed.
			controller = nil
		}
		peers = append(peers, peerWithController{AssetID: pid, Controller: controller, Name: asset.Name})
	}

	return peers, 0, ""
}

// validateSceneTiming enforces when a scene may be set and returns the
// follow-scene source — the most-recently resolved plan on the current row,
// or nil for a blank-row / row-start scene. A non-zero statusCode + message
// signals a precondition failure (mirrors validateAndProcessScenePeers).
//
//   - Explosive Finale, row 13                → block (that row has no scenes)
//   - a plan is mid-resolution                → block (resolve it first)
//   - no plan resolved yet, but plans pending → block (resolve the topmost
//     plan before scening, per the per-row loop)
//   - a plan resolved, its follow-scene set   → block (already scened)
//   - a plan resolved, no follow-scene yet    → allow; return that plan
//     (the follow-scene is allowed even while later plans on the row pend)
//   - blank row, nothing pending              → allow; return nil
func validateSceneTiming(
	ctx context.Context,
	q *dbgen.Queries,
	game *dbgen.Game,
) (recent *dbgen.Plan, statusCode int, errMsg string) {
	gameID, currentRow := game.ID, game.CurrentRow

	// The mode's whole shape is "resolve plan after plan, then the Shake-Up"
	// (adr/ENDGAME_VOTE_AND_FINALE_PLAN.md §5), so row 13 has no scene to set.
	// ComputeRowState never offers one there either — this is the API-level half
	// of the same rule, for the call that doesn't come through the UI.
	if finaleRowNoScenes(game) {
		return nil, http.StatusConflict,
			"under an Explosive Finale row 13 has no scenes — its plans resolve one after " +
				"another, and then the Shake-Up begins"
	}

	if _, err := q.GetResolvingPlanForGame(ctx, gameID); !errors.Is(err, pgx.ErrNoRows) {
		// A resolving plan was found (409), or the read failed (500).
		statusCode, errMsg = lookupStatus(ctx, err,
			http.StatusConflict, "resolve the active plan before setting a scene")
		return nil, statusCode, errMsg
	}

	r0, err := q.GetMostRecentResolvedPlanOnRow(ctx, dbgen.GetMostRecentResolvedPlanOnRowParams{
		GameID:    gameID,
		RowNumber: new(currentRow),
	})
	switch {
	case err == nil:
		recent = &r0
	case !errors.Is(err, pgx.ErrNoRows):
		statusCode, errMsg = lookupStatus(ctx, err, http.StatusInternalServerError, "could not check resolved plans")
		return nil, statusCode, errMsg
	}

	if recent == nil {
		pending, err := q.ListPendingPlansByRow(ctx, dbgen.ListPendingPlansByRowParams{
			GameID:    gameID,
			RowNumber: new(currentRow),
		})
		if err != nil {
			return nil, failedStatus(ctx, "could not check pending plans", err), "could not check pending plans"
		}
		if len(pending) > 0 {
			return nil, http.StatusConflict, "resolve pending plans on this row before setting a scene"
		}
		return nil, 0, ""
	}

	scenes, err := q.ListScenesForRow(ctx, dbgen.ListScenesForRowParams{
		GameID:    gameID,
		RowNumber: currentRow,
	})
	if err != nil || findFollowScene(scenes, recent.ID) != nil {
		statusCode, errMsg = lookupStatus(ctx, err,
			http.StatusConflict, "the follow-scene for the last resolved plan has already been set")
		return nil, statusCode, errMsg
	}

	return recent, 0, ""
}

// ── HTTP handlers ────────────────────────────────────────────────────────────

// requireSceneSituation validates a scene's situation: what is happening as the
// scene opens, the book's step 3, said before play begins (DECISIONS, "Setting a
// scene"). A tab still on code that predates the field posts none and lands here,
// so the message is worded for that reader: it shows as-is. Writes the 400 itself.
func requireSceneSituation(w http.ResponseWriter, raw string) (string, bool) {
	situation, ok := textField(w, "situation", raw, maxNarrativeLen)
	if !ok {
		return "", false
	}
	if situation == "" {
		respondErr(w, http.StatusBadRequest,
			"Describe the situation to begin. If you can't see that field, reload the page.")
		return "", false
	}
	return situation, true
}

// respondCreateSceneErr answers a failed scene insert. A double tap (or two tabs)
// races past the active-scene check; scenes_one_active_per_game (migration 026) is
// what actually holds, so the loser reads as the same 409 the check gives, never a
// 500. Before this, it was a 500.
func respondCreateSceneErr(w http.ResponseWriter, r *http.Request, err error) {
	if errors.Is(err, errSceneAlreadyActive) {
		respondErr(w, http.StatusConflict, errSceneAlreadyActive.Error())
		return
	}
	respondHTTPErr(w, r, err)
}

// errSceneAlreadyActive is the 409 for a scene started while one is active, whether
// the active-scene check or, in a race, scenes_one_active_per_game caught it.
var errSceneAlreadyActive = errors.New("a scene is already active")

// CreateScene handles POST /api/tables/{id}/scenes.
//
// Focus player only; main_event phase only. There must be no active scene
// in the game and no pending or resolving plans on the current row. The
// server fills in `resolved_plan_id` from the most recently resolved plan on
// this row (if any). `situation` is required: what is happening as the scene
// opens. The scene stores no prompt any more (scene ideas only inspire; see
// GetSceneIdeas), so `scenes.prompt` stays at its default for new scenes.
//
//nolint:funlen,gocognit // HTTP handler with extensive validation logic
func CreateScene(s *db.Store, manager *hub.Manager) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		gameRow, player, ok := requireFocusPlayer(w, r, s.Q)
		if !ok {
			return
		}
		if gameRow.Phase != model.PhaseMainEvent {
			respondErr(w, http.StatusConflict, "game is not in the main event phase")
			return
		}
		var body struct {
			LocationHoldingID *int64            `json:"location_holding_id"`
			LocationCustom    string            `json:"location_custom"`
			TimeElapsed       model.TimeElapsed `json:"time_elapsed"`
			TimeNote          string            `json:"time_note"`
			PresentPeerIDs    []int64           `json:"present_peer_ids"`
			Situation         string            `json:"situation"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			respondErr(w, http.StatusBadRequest, "invalid JSON")
			return
		}

		// Exactly one of holding / custom must be set.
		body.LocationCustom = strings.TrimSpace(body.LocationCustom)
		hasHolding := body.LocationHoldingID != nil
		hasCustom := body.LocationCustom != ""
		if hasHolding == hasCustom {
			respondErr(w, http.StatusBadRequest,
				"exactly one of location_holding_id or location_custom is required")
			return
		}
		// Runes, not bytes — the message says "characters", and every other
		// cap here counts runes (see textField). Counting bytes silently cut
		// an accented location ("Château …") short of the stated limit.
		if hasCustom && len([]rune(body.LocationCustom)) > game.MaxCustomLocationLen {
			respondErr(w, http.StatusBadRequest,
				fmt.Sprintf("custom location must be ≤ %d characters", game.MaxCustomLocationLen))
			return
		}

		ctx := r.Context()

		situation, ok := requireSceneSituation(w, body.Situation)
		if !ok {
			return
		}

		// When: one of the six chips XOR a free-text note, mirroring the
		// location rule above and the scenes_location_by_kind CHECK that now
		// enforces both halves. See resolveSceneWhen for how "both" is settled.
		tn, ok := textField(w, "time_note", body.TimeNote, maxSceneTimeNoteLen)
		if !ok {
			return
		}
		timeElapsed, statusCode, errMsg := resolveSceneWhen(body.TimeElapsed, tn)
		if statusCode != 0 {
			respondErr(w, statusCode, errMsg)
			return
		}

		// Enforce the rulebook ordering for setting a scene and recover the
		// follow-scene source (the most-recently resolved plan on this row, if
		// any). `recent` is reused below for the prompt + resolved_plan_id.
		recent, statusCode, errMsg := validateSceneTiming(ctx, s.Q, gameRow)
		if statusCode != 0 {
			respondErr(w, statusCode, errMsg)
			return
		}

		// Block if a scene is already active.
		if existing, err := loadActiveScene(ctx, s.Q, gameRow.ID); err != nil {
			respondInternalErr(w, r, "could not check active scene", err)
			return
		} else if existing != nil {
			respondErr(w, http.StatusConflict, errSceneAlreadyActive.Error())
			return
		}

		// Validate holding (if used).
		if hasHolding {
			if statusCode, errMsg := validateSceneHolding(
				ctx, s.Q, gameRow.ID, *body.LocationHoldingID,
			); statusCode != 0 {
				respondErr(w, statusCode, errMsg)
				return
			}
		}

		// Validate present peers and pre-compute their controllers.
		peers, statusCode, errMsg := validateAndProcessScenePeers(
			ctx, s.Q, gameRow.ID, player.ID, body.PresentPeerIDs,
		)
		if statusCode != 0 {
			respondErr(w, statusCode, errMsg)
			return
		}

		// Carry the resolved plan id from the most recent resolved plan on this
		// row, if any (looked up above as `recent`): it marks the follow-scene.
		var resolvedPlanID *int64
		if recent != nil {
			id := recent.ID
			resolvedPlanID = &id
		}

		// Insert the scene.
		var holdingID *int64
		var customLoc *string
		if hasHolding {
			holdingID = body.LocationHoldingID
		} else {
			str := body.LocationCustom
			customLoc = &str
		}
		var timeNote *string
		if tn != "" {
			timeNote = &tn
		}

		var scene dbgen.Scene
		err := s.InTx(ctx, func(q *dbgen.Queries) error {
			sc, cErr := q.CreateScene(ctx, dbgen.CreateSceneParams{
				GameID:            gameRow.ID,
				RowNumber:         gameRow.CurrentRow,
				FocusPlayerID:     player.ID,
				LocationHoldingID: holdingID,
				LocationCustom:    customLoc,
				TimeElapsed:       timeElapsed,
				TimeNote:          timeNote,
				Situation:         &situation,
				ResolvedPlanID:    resolvedPlanID,
			})
			if cErr != nil {
				if isUniqueViolation(cErr, "scenes_one_active_per_game") {
					return errSceneAlreadyActive
				}
				return fmt.Errorf("could not create scene: %w", cErr)
			}
			scene = sc
			if len(peers) > 0 {
				// One statement for every present peer (was one INSERT each).
				peerIDs := make([]int64, len(peers))
				controllers := make([]int64, len(peers)) // 0 = unclaimed
				for i, pw := range peers {
					peerIDs[i] = pw.AssetID
					if pw.Controller != nil {
						controllers[i] = *pw.Controller
					}
				}
				if iErr := q.InsertScenePeers(ctx, dbgen.InsertScenePeersParams{
					SceneID:             scene.ID,
					PeerAssetIds:        peerIDs,
					ControllerPlayerIds: controllers,
				}); iErr != nil {
					return fmt.Errorf("could not record scene peers: %w", iErr)
				}
			}
			return nil
		})
		if err != nil {
			respondCreateSceneErr(w, r, err)
			return
		}

		resp, err := buildSceneResponse(ctx, s.Q, &scene)
		if err != nil {
			respondInternalErr(w, r, "could not assemble scene response", err)
			return
		}

		// Boundary post + WS broadcast. system_data carries everything the
		// client's scene-container header needs to render without an extra
		// fetch (adr/CHAT_OVERHAUL_PLAN.md Phase 4a).
		row := scene.RowNumber
		sceneID := scene.ID
		mainID, mainName, holdingName := resolveSceneNameParts(ctx, s.Q, &scene, player.DisplayName)
		displayLocation := holdingName
		if displayLocation == "" {
			displayLocation = "an unknown place"
		}
		participants := []string{mainName}
		participantIDs := []int64{mainID}
		for _, pw := range peers {
			participants = append(participants, pw.Name)
			participantIDs = append(participantIDs, pw.AssetID)
		}
		EmitSystemPostPinging(ctx, s, manager, gameRow.ID, "scene.started",
			model.SeverityImportant,
			sceneBannerText(mainName, holdingName, &scene),
			&row, nil, &sceneID,
			map[string]any{
				"scene_id":        scene.ID,
				"kind":            "turn",
				"focus_player_id": scene.FocusPlayerID,
				"location":        displayLocation,
				// Null for a place the setter typed: the chat draws a holding's name as an
				// asset (italic) and a typed one plain.
				"location_holding_id": scene.LocationHoldingID,
				"time_label":          sceneTimeLabel(&scene),
				"situation":           situation,
				"participants":        participants,
				// The asset behind each name, in step (0: no main character to name).
				"participant_ids": participantIDs,
			},
			sceneStartRecipients(ctx, s.Q, gameRow.ID, player.ID, peers))
		if h, ok := manager.Get(gameRow.ID); ok {
			h.BroadcastEvent(model.EventSceneStarted, model.SceneStartedPayload{
				Scene: scene,
				Peers: resp.Peers,
			})
		}
		broadcastRowState(ctx, s.Q, manager, gameRow.ID)

		respond(w, http.StatusCreated, resp)
	}
}

// sceneStartRecipients is who a turn scene's start pings (owner, 2026-12-07,
// DECISIONS "Setting a scene": "A scene's start pings the players it involves").
//
//   - every non-focus player who plays a peer in the scene (the peer's
//     controller, as validateAndProcessScenePeers fixed it); or
//   - if any peer present is unclaimed, every non-focus player, since any of
//     them may take it.
//
// The focus player never pings themselves. Dummies need no case of their own: a
// dummy is only a ranking slot with a NULL player_id (migration 004), never a
// players row, so the roster below holds real seats only.
//
// A failed roster read pings nobody, as a dropped post would: the ping is
// decoration on the scene, never a reason to fail its start.
func sceneStartRecipients(
	ctx context.Context, q *dbgen.Queries, gameID, focusPlayerID int64, peers []peerWithController,
) []int64 {
	recipients := []int64{}
	anyUnclaimed := false
	for _, pw := range peers {
		switch {
		case pw.Controller == nil:
			anyUnclaimed = true
		case *pw.Controller != focusPlayerID && !slices.Contains(recipients, *pw.Controller):
			recipients = append(recipients, *pw.Controller)
		}
	}
	if !anyUnclaimed {
		return recipients
	}
	roster, err := q.GetPlayersByGame(ctx, gameID)
	if err != nil {
		loggerFromContext(ctx).WarnContext(ctx, "scene start ping dropped: roster read failed",
			"game_id", gameID, "err", err)
		return []int64{}
	}
	recipients = recipients[:0]
	for _, pl := range roster {
		if pl.ID != focusPlayerID {
			recipients = append(recipients, pl.ID)
		}
	}
	return recipients
}

// resolveSceneWhen reduces a scene's two When inputs to the one column value
// the scenes_location_by_kind XOR allows, or a non-zero statusCode + message
// (same shape as validateAndProcessScenePeers).
//
// The note wins when both arrive. The setup form clears one field as soon as
// the other is filled, so "both" means a tab left open across the 054 deploy,
// still sending the old `?? 'moments'` fallback beside the note the player
// actually typed. Dropping the fallback is the same call migration 054's
// backfill makes about the rows those tabs already wrote.
func resolveSceneWhen(chip model.TimeElapsed, note string) (*model.TimeElapsed, int, string) {
	if note != "" {
		return nil, 0, ""
	}
	if chip == "" {
		return nil, http.StatusBadRequest, "a scene needs an elapsed time or a time note"
	}
	if !chip.Valid() {
		return nil, http.StatusBadRequest, "invalid time_elapsed"
	}
	return &chip, 0, ""
}

// validateSceneHolding checks that a scene's location asset is a live holding
// belonging to this game. Returns a non-zero statusCode + message on failure
// (same shape as validateAndProcessScenePeers).
func validateSceneHolding(
	ctx context.Context,
	q *dbgen.Queries,
	gameID, holdingID int64,
) (int, string) {
	holding, err := q.GetAssetByID(ctx, holdingID)
	if err != nil {
		return lookupStatus(ctx, err, http.StatusBadRequest, "holding not found")
	}
	if holding.GameID != gameID {
		return http.StatusBadRequest, "holding is not part of this game"
	}
	if holding.AssetType != model.AssetHolding {
		return http.StatusBadRequest, "location asset must be a holding"
	}
	if holding.IsDestroyed {
		return http.StatusBadRequest, "holding is destroyed"
	}
	return 0, ""
}

// timeElapsedLabel formats a TimeElapsed enum value for display in the banner
// and public-record summary. Mirrors the labels used by the frontend.
func timeElapsedLabel(t model.TimeElapsed) string {
	switch t {
	case model.TimeMoments:
		return "Moments later"
	case model.TimeHours:
		return "Hours later"
	case model.TimeDays:
		return "Days later"
	case model.TimeWeeks:
		return "Weeks later"
	case model.TimeFlashback:
		return "Flashback"
	case model.TimeSimultaneous:
		return "Simultaneous"
	default:
		return string(t)
	}
}

// sceneTimeLabel returns the display label for a scene's elapsed time: the
// free-text note when the setter wrote one, the chip label otherwise. A
// turn-scene always has exactly one of the two, so the note check comes first
// only to keep this total for the pre-054 rows a stale client could still
// write both halves of. Shared by the banner text and the scene.started
// system_data payload.
//
// Returns "" for a plan-scene (kind='plan'), which has no When step at all;
// callers must handle the empty string.
func sceneTimeLabel(scene *dbgen.Scene) string {
	if scene.TimeNote != nil {
		if note := strings.TrimSpace(*scene.TimeNote); note != "" {
			return note
		}
	}
	if scene.TimeElapsed == nil {
		return ""
	}
	return timeElapsedLabel(*scene.TimeElapsed)
}

// sceneBannerText builds the text of the scene-start chat boundary post in the
// form "Scene: <main character> at <holding>, <time>", where <time> is the
// free-text time note when the setter wrote one and the chip label otherwise
// (sceneTimeLabel picks). The scene's Public Record entry is not built here: it
// is the line the focus player writes when they end the scene.
//
// A plan-scene has no When step at all, so it drops the trailing clause and
// reads "Scene: <main character> at <holding>" rather than stopping on a
// dangling comma. Turn-scenes always have a time to print.
//
// holdingName is the resolved location name (looked up by the caller from
// scene.LocationHoldingID, or scene.LocationCustom for free-text scenes).
// mainCharName falls back to the focus player's display name when the focus
// player has no main-character asset set.
func sceneBannerText(mainCharName, holdingName string, scene *dbgen.Scene) string {
	if holdingName == "" {
		holdingName = "an unknown place"
	}
	timeLabel := sceneTimeLabel(scene)
	if timeLabel == "" {
		return fmt.Sprintf("Scene: %s at %s", mainCharName, holdingName)
	}
	return fmt.Sprintf("Scene: %s at %s, %s", mainCharName, holdingName, timeLabel)
}

// resolveSceneNameParts looks up the main-character name and holding name for
// a scene. mainName falls back to the focus player's display name when the
// focus player has no main-character asset set; holdingName is "" for a
// free-text location whose holding lookup failed (callers apply their own
// display fallback).
func resolveSceneNameParts(
	ctx context.Context,
	q *dbgen.Queries,
	scene *dbgen.Scene,
	focusPlayerName string,
) (mainID int64, mainName, holdingName string) {
	mainName = focusPlayerName
	if mc, err := q.GetMainCharacterByOwner(ctx, dbgen.GetMainCharacterByOwnerParams{
		GameID:  scene.GameID,
		OwnerID: scene.FocusPlayerID,
	}); err == nil {
		mainID, mainName = mc.ID, mc.Name
	}
	switch {
	case scene.LocationHoldingID != nil:
		if a, err := q.GetAssetByID(ctx, *scene.LocationHoldingID); err == nil {
			holdingName = a.Name
		}
	case scene.LocationCustom != nil:
		holdingName = *scene.LocationCustom
	}
	return mainID, mainName, holdingName
}

// GetActiveSceneHandler handles GET /api/tables/{id}/scenes/active.
//
// Returns the active scene + its peer list, or {scene: null} if none.
func GetActiveSceneHandler(s *db.Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		gameID, _, ok := parseGamePlayer(w, r, s.Q)
		if !ok {
			return
		}
		ctx := r.Context()
		scene, err := loadActiveScene(ctx, s.Q, gameID)
		if err != nil {
			respondInternalErr(w, r, "could not load scene", err)
			return
		}
		if scene == nil {
			respond(w, http.StatusOK, map[string]any{"scene": nil, "peers": []scenePeerView{}})
			return
		}
		resp, err := buildSceneResponse(ctx, s.Q, scene)
		if err != nil {
			respondInternalErr(w, r, "could not load scene peers", err)
			return
		}
		respond(w, http.StatusOK, resp)
	}
}

// ClaimScenePeer handles POST /api/tables/{id}/scenes/{sid}/claim-peer.
//
// A non-focus player claims an unclaimed focus-player peer for the
// remainder of the current scene.
func ClaimScenePeer(s *db.Store, manager *hub.Manager) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		gameID, player, ok := parseGamePlayer(w, r, s.Q)
		if !ok {
			return
		}
		sceneID, err := strconv.ParseInt(chi.URLParam(r, "sid"), 10, 64)
		if err != nil {
			respondErr(w, http.StatusBadRequest, "invalid scene id")
			return
		}

		var body struct {
			PeerAssetID int64 `json:"peer_asset_id"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			respondErr(w, http.StatusBadRequest, "invalid JSON")
			return
		}

		ctx := r.Context()
		scene, err := s.Q.GetSceneByID(ctx, sceneID)
		if err != nil {
			respondLookup(r.Context(), w, err, http.StatusNotFound, "scene not found")
			return
		}
		if scene.GameID != gameID {
			respondErr(w, http.StatusNotFound, "scene not found")
			return
		}
		if scene.EndedAt.Valid {
			respondErr(w, http.StatusConflict, "scene has ended")
			return
		}
		if scene.FocusPlayerID == player.ID {
			respondErr(w, http.StatusForbidden, "the focus player cannot claim peers")
			return
		}

		// The peer must belong to the focus player and be in the scene.
		asset, err := s.Q.GetAssetByID(ctx, body.PeerAssetID)
		if err != nil {
			respondLookup(r.Context(), w, err, http.StatusBadRequest, "peer not found")
			return
		}
		if asset.OwnerID != scene.FocusPlayerID {
			respondErr(w, http.StatusForbidden, "only the focus player's peers can be taken over")
			return
		}

		n, err := s.Q.ClaimScenePeer(ctx, dbgen.ClaimScenePeerParams{
			SceneID:            scene.ID,
			PeerAssetID:        body.PeerAssetID,
			ControllerPlayerID: &player.ID,
		})
		if err != nil {
			respondInternalErr(w, r, "could not claim peer", err)
			return
		}
		if n == 0 {
			// The UPDATE only matches an unclaimed peer, so this is either a peer who
			// isn't in the scene, or one somebody got to first. The second is the race
			// two players tapping the same name make; its message is shown to the loser
			// as the chat's plain line, so it is worded for them.
			sp, spErr := s.Q.GetScenePeer(
				ctx,
				dbgen.GetScenePeerParams{SceneID: scene.ID, PeerAssetID: body.PeerAssetID},
			)
			switch {
			case spErr != nil:
				respondLookup(ctx, w, spErr, http.StatusNotFound, "that character is not in this scene")
			case sp.ControllerPlayerID != nil && *sp.ControllerPlayerID == player.ID:
				// A double tap by the same player: already theirs, and already announced.
				respond(w, http.StatusOK, map[string]any{
					"scene_id":      scene.ID,
					"peer_asset_id": body.PeerAssetID,
					"controller_id": player.ID,
				})
			default:
				respondErr(w, http.StatusConflict, "Someone else just claimed them.")
			}
			return
		}

		// A player's notable action, so it is a log line (shown with "Hide edits" on)
		// and wears the scene's mark, not a shield. Public: it names a player and a
		// peer already on the table.
		row := scene.RowNumber
		EmitSystemPost(ctx, s.Q, manager, gameID, "scene.peer_claimed",
			model.SeverityDefault,
			fmt.Sprintf("%s now plays %s", playerMark(player.ID, player.DisplayName), assetMark(asset.ID, asset.Name)),
			&row, nil, &sceneID,
			map[string]any{
				"scene_id":      scene.ID,
				"peer_asset_id": body.PeerAssetID,
				"player_id":     player.ID,
			})

		if h, ok := manager.Get(gameID); ok {
			h.BroadcastEvent(model.EventScenePeerClaimed, model.ScenePeerClaimedPayload{
				SceneID:      scene.ID,
				PeerAssetID:  body.PeerAssetID,
				ControllerID: player.ID,
			})
		}
		respond(w, http.StatusOK, map[string]any{
			"scene_id":      scene.ID,
			"peer_asset_id": body.PeerAssetID,
			"controller_id": player.ID,
		})
	}
}
