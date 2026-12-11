package handler

// handler/prologue.go — Structured prologue endpoints (Phase 4b).
//
// Lifecycle:
//
//   tone_setting → start-prologue → prologue (choosing) → ranking
//     → declare (place ANY, then Done) repeated for power, knowledge,
//       esteem in order, each track ranked when it resolves
//     → closing (name your MC; ≤3 players also create an extra peer)
//     → main_event
//
// State columns:
//
//   games.phase                  one of "lobby","tone_setting","prologue",
//                                "main_event","shake_up","ended"
//   games.prologue_ranking_step  NULL during the choosing sub-phase; one of
//                                game.PrologueStep* during the ranking
//                                sub-flow

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"

	"uneasy/db"
	dbgen "uneasy/db/gen"
	gamepkg "uneasy/game"
	"uneasy/hub"
	"uneasy/model"

	"github.com/jackc/pgx/v5"
)

// prologueRounds is the number of rounds: each player claims one tile
// per round.
const prologueRounds = 3

// prologueTurns is the choosing sub-phase's round snapshot: who has claimed how
// many tiles, which round is open, who still has to claim in it, and the roster
// it was computed from. One value serves a whole request — validation, the
// broadcast, and the ranking-entry check all read the same snapshot instead of
// each re-deriving it from the database.
//
// The Prologue is three rounds in which everyone claims at once, first come,
// first served (house rule, DECISIONS "Simultaneous Prologue rounds"; the book
// has one player at a time). A round ends when every player has claimed in it,
// and nobody claims twice in a round. Nothing is stored for any of this: each
// player's prologue_choices.turn_number is already their own claim count, so the
// open round is 1 + the fewest claims anyone has, and a game parked mid-Prologue
// converts on deploy with no data change.
type prologueTurns struct {
	players []dbgen.Player
	// taken is choices committed per player id; players with none are absent.
	taken map[int64]int
	// round is the open round (1..prologueRounds), or 0 once every
	// player has claimed in all of them.
	round int
	// claimants are the players with no claim yet in the open round, in join
	// order. Empty once the choosing is over.
	claimants []dbgen.Player
	// nextTurn is the 1-indexed number of the *next* claim: total claims
	// committed across all players, plus 1. It only ever grows, so a client can
	// tell a newer snapshot from an older one that arrived late.
	nextTurn int
}

// takenBy is the number of claims playerID has made.
func (t *prologueTurns) takenBy(playerID int64) int { return t.taken[playerID] }

// done reports that every player has claimed in every round.
func (t *prologueTurns) done() bool { return len(t.claimants) == 0 }

// canClaim reports whether playerID has no claim yet in the open round.
func (t *prologueTurns) canClaim(playerID int64) bool {
	for i := range t.claimants {
		if t.claimants[i].ID == playerID {
			return true
		}
	}
	return false
}

// claimantIDs are the claimants' ids in join order, never nil (it is sent as
// JSON, where null and [] differ).
func (t *prologueTurns) claimantIDs() []int64 {
	ids := make([]int64, len(t.claimants))
	for i := range t.claimants {
		ids[i] = t.claimants[i].ID
	}
	return ids
}

// firstClaimant is the first player in join order still to claim, or nil. The
// old one-at-a-time shape of the state (current_player_id) keeps carrying it, so
// a tab still running the previous client keeps working: it treats this player
// as the one on turn.
func (t *prologueTurns) firstClaimant() *int64 {
	if len(t.claimants) == 0 {
		return nil
	}
	id := t.claimants[0].ID
	return &id
}

// turnMarker is the snapshot as the WS event and the claim reply send it.
func (t *prologueTurns) turnMarker() model.PrologueTurnAdvancedPayload {
	return model.PrologueTurnAdvancedPayload{
		CurrentPlayerID: t.firstClaimant(),
		TurnNumber:      t.nextTurn,
		ClaimsMade:      t.nextTurn - 1,
		Round:           t.round,
		ClaimantIDs:     t.claimantIDs(),
	}
}

// loadPrologueTurns computes the round snapshot in two round trips: the roster
// and one grouped count. The open round is 1 + the fewest claims any player has;
// the claimants are the players on that fewest count, in join order (facilitator
// first, since they're inserted at table-creation), which is GetPlayersByGame's
// iteration order.
func loadPrologueTurns(ctx context.Context, q *dbgen.Queries, gameID int64) (*prologueTurns, error) {
	players, err := q.GetPlayersByGame(ctx, gameID)
	if err != nil {
		return nil, err
	}
	counts, err := q.CountPrologueChoicesByGameGrouped(ctx, gameID)
	if err != nil {
		return nil, err
	}
	t := &prologueTurns{players: players, taken: make(map[int64]int, len(counts)), nextTurn: 1}
	for _, c := range counts {
		t.taken[c.PlayerID] = int(c.Taken)
		t.nextTurn += int(c.Taken)
	}
	fewest := prologueRounds
	for i := range players {
		fewest = min(fewest, t.taken[players[i].ID])
	}
	if fewest >= prologueRounds {
		return t, nil
	}
	t.round = fewest + 1
	for i := range players {
		if t.taken[players[i].ID] == fewest {
			t.claimants = append(t.claimants, players[i])
		}
	}
	return t, nil
}

// requirePrologueChoosing writes 409 and returns false unless the game is in
// the prologue phase and not yet in the ranking sub-flow.
func requirePrologueChoosing(w http.ResponseWriter, game *dbgen.Game) bool {
	if game.Phase != model.PhasePrologue {
		respondErr(w, http.StatusConflict, "game is not in the prologue phase")
		return false
	}
	if game.PrologueRankingStep != nil {
		respondErr(w, http.StatusConflict, "prologue is past the choosing phase")
		return false
	}
	return true
}

// ── Reads ────────────────────────────────────────────────────────────────────

// GetPrologueSheets handles GET /api/games/{id}/prologue/sheets.
//
// Returns the static sheet/choice data plus claim state:
//
//	{
//	  "sheets": [...],                       // gamepkg.PrologueSheets
//	  "claims": [{"sheet_type", "tile_id", "player_id", "turn_number"}, ...]
//	}
func GetPrologueSheets(s *db.Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		gameID, _, ok := parseGamePlayer(w, r, s.Q)
		if !ok {
			return
		}
		ctx := r.Context()
		claims, err := s.Q.ListPrologueChoiceClaimsByGame(ctx, gameID)
		if err != nil {
			respondInternalErr(w, r, "could not load claims", err)
			return
		}
		turns, err := loadPrologueTurns(ctx, s.Q, gameID)
		if err != nil {
			respondInternalErr(w, r, "could not compute turn order", err)
			return
		}
		m := turns.turnMarker()
		respond(w, http.StatusOK, map[string]any{
			"sheets": gamepkg.PrologueSheets,
			"claims": claims,
			// The round state: who still has to claim in the open round, and which
			// round that is (0 once the choosing is over). current_player_id is the
			// first of them, kept for a tab still running the one-at-a-time client.
			"current_player_id": m.CurrentPlayerID,
			"turn_number":       m.TurnNumber,
			"claims_made":       m.ClaimsMade,
			"round":             m.Round,
			"claimant_ids":      m.ClaimantIDs,
		})
	}
}

// GetPrologueCards handles GET /api/games/{id}/prologue/cards.
//
// Returns each player's current card hand, and the ranks each kept with no asset
// (slot_anys): the standing the client projects counts both.
func GetPrologueCards(s *db.Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		gameID, viewer, ok := parseGamePlayer(w, r, s.Q)
		if !ok {
			return
		}
		cards, err := s.Q.ListPlayerCardsByGame(r.Context(), gameID)
		if err != nil {
			respondInternalErr(w, r, "could not load cards", err)
			return
		}
		// A peer's track is sealed until the end of the round it was picked in: the viewer's own
		// keep it, and another player's shows only once that round is over (prologue_peer_track.go).
		turns, err := loadPrologueTurns(r.Context(), s.Q, gameID)
		if err != nil {
			respondInternalErr(w, r, "could not compute the round", err)
			return
		}
		cards = redactPeerTracks(cards, viewer.ID, turns.round)
		anys, err := s.Q.ListPrologueSlotAnysByGame(r.Context(), gameID)
		if err != nil {
			respondInternalErr(w, r, "could not load ranks with no asset", err)
			return
		}
		respond(w, http.StatusOK, map[string]any{"cards": cards, "slot_anys": anys})
	}
}

// ── Card-asset suggestions ───────────────────────────────────────────────────

// GetPrologueCardSuggestions handles GET /api/games/{id}/prologue/card-suggestions?suit=X.
//
// Returns the shuffled pool of example names for an asset of the suit's
// natural type, minus any already used as an asset name in this game
// (destroyed assets included — see asset_suggestions.go for the dedup rules).
// Feeds the suggestion picker when a player creates a card-derived asset
// during the Prologue.
func GetPrologueCardSuggestions(s *db.Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		gameID, _, ok := parseGamePlayer(w, r, s.Q)
		if !ok {
			return
		}
		suitParam := strings.ToUpper(strings.TrimSpace(r.URL.Query().Get("suit")))
		if len(suitParam) != 1 {
			respondErr(w, http.StatusBadRequest, "suit must be one of C, D, S, H")
			return
		}
		assetType := gamepkg.AssetTypeForSuit(rune(suitParam[0]))
		if assetType == "" {
			respondErr(w, http.StatusBadRequest, "unknown suit")
			return
		}
		pool := gamepkg.AssetExamples[assetType]
		if len(pool) == 0 {
			respond(w, http.StatusOK, map[string]any{"suggestions": []string{}})
			return
		}

		used := map[string]struct{}{}
		names, err := s.Q.ListAssetNamesByGame(r.Context(), gameID)
		if err == nil {
			for _, n := range names {
				used[normForDedup(n)] = struct{}{}
			}
		}

		respond(w, http.StatusOK, map[string]any{
			"suggestions": pickUnusedSuggestions(pool, used),
			"asset_type":  assetType,
		})
	}
}

// ── Choose ───────────────────────────────────────────────────────────────────

// CardAssetText is the per-card narrative text supplied by the player: the name of a
// new card-derived asset they make (card_assets), or the note they write on an asset
// they take (take_notes).
type CardAssetText struct {
	Suit  string `json:"suit"`
	Value string `json:"value"`
	Text  string `json:"text"`
}

// chooseRequestBody is the validated request body for ChoosePrologue.
type chooseRequestBody struct {
	SheetType       string
	TileID          string
	AssetText       string
	AssetMarginalia string
	MarginaliumText string
	LawOrRumorText  string
	CardAssets      []CardAssetText
	// TakeNotes is the note the taker wrote for each take, keyed by card like CardAssets: why
	// this tile lets them take that asset. Required for a take (planClaimSlots), ignored for
	// any other slot.
	TakeNotes []CardAssetText
	// ExpectedOutcomes is what the picker showed for each of the tile's cards:
	// make, take or ANY. The claim is refused if the outcome under the game lock
	// differs (see planClaimSlots). Empty means a client that predates the field.
	ExpectedOutcomes []expectedSlot
	// PeerTracks is the track each peer the claim gains serves on, keyed by card like CardAssets
	// (DECISIONS, "Points replace ANY: the screens"). Nil when the body has no such field at all:
	// a tab from before the points design, which cannot have asked for one (planClaimSlots).
	PeerTracks []peerTrackPick
	// PeerNotes is the marginalia a made peer is given, how it serves on its track: required for
	// a heart slot that makes (a take adds only its take note), ignored for any other.
	PeerNotes []CardAssetText
}

// peerTrackPick is the track a gained peer serves on, as the claim sheet's chips set it.
type peerTrackPick struct {
	Suit  string `json:"suit"`
	Value string `json:"value"`
	Track string `json:"track"`
}

// expectedSlot is one card's outcome as the claimant's picker showed it.
type expectedSlot struct {
	Suit    string              `json:"suit"`
	Value   string              `json:"value"`
	Outcome gamepkg.SlotOutcome `json:"outcome"`
}

// validateChooseRequestBody decodes and validates the request body for ChoosePrologue.
func validateChooseRequestBody(r *http.Request) (*chooseRequestBody, error) {
	var raw struct {
		SheetType        string          `json:"sheet_type"`
		TileID           string          `json:"tile_id"`
		AssetText        string          `json:"asset_text"`
		AssetMarginalia  []string        `json:"asset_marginalia"`
		MarginaliumText  string          `json:"marginalia_text"`
		LawOrRumorText   string          `json:"law_or_rumor_text"`
		CardAssets       []CardAssetText `json:"card_assets"`
		TakeNotes        []CardAssetText `json:"take_notes"`
		ExpectedOutcomes []expectedSlot  `json:"expected_outcomes"`
		// A pointer, so a body with no peer_tracks at all (an old tab) reads differently from
		// one that sends it empty.
		PeerTracks *[]peerTrackPick `json:"peer_tracks"`
		PeerNotes  []CardAssetText  `json:"peer_notes"`
	}
	if err := json.NewDecoder(r.Body).Decode(&raw); err != nil {
		return nil, fmt.Errorf("invalid JSON: %w", err)
	}

	if raw.TileID == "" {
		return nil, errors.New("tile_id is required")
	}

	body := &chooseRequestBody{
		SheetType:       raw.SheetType,
		TileID:          raw.TileID,
		AssetText:       strings.TrimSpace(raw.AssetText),
		MarginaliumText: strings.TrimSpace(raw.MarginaliumText),
		LawOrRumorText:  strings.TrimSpace(raw.LawOrRumorText),
		CardAssets:      raw.CardAssets,
		TakeNotes:       raw.TakeNotes,
		PeerNotes:       raw.PeerNotes,

		ExpectedOutcomes: raw.ExpectedOutcomes,
	}
	if raw.PeerTracks != nil {
		body.PeerTracks = *raw.PeerTracks
		if body.PeerTracks == nil {
			body.PeerTracks = []peerTrackPick{}
		}
	}

	if body.AssetText == "" {
		return nil, errors.New("asset_text is required")
	}
	if len([]rune(body.AssetText)) > maxAssetNameLen {
		return nil, fmt.Errorf("asset_text must be at most %d characters", maxAssetNameLen)
	}
	assetMarg, err := requireOneMarginalia(raw.AssetMarginalia)
	if err != nil {
		return nil, err
	}
	body.AssetMarginalia = assetMarg
	if body.SheetType == gamepkg.PrologueSheetTitles && body.MarginaliumText == "" {
		return nil, errors.New("marginalia_text is required for titles")
	}
	if len([]rune(body.MarginaliumText)) > maxMarginaliaLen {
		return nil, fmt.Errorf("marginalia_text must be at most %d characters", maxMarginaliaLen)
	}
	if body.SheetType == gamepkg.PrologueSheetLawsRumors && body.LawOrRumorText == "" {
		return nil, errors.New("law_or_rumor_text is required for laws_rumors")
	}
	if len([]rune(body.LawOrRumorText)) > maxLongTextLen {
		return nil, fmt.Errorf("law_or_rumor_text must be at most %d characters", maxLongTextLen)
	}
	for i, ca := range body.CardAssets {
		if len([]rune(ca.Text)) > maxMarginaliaLen {
			return nil, fmt.Errorf("card_assets[%d].text must be at most %d characters", i, maxMarginaliaLen)
		}
	}
	for i, pn := range body.PeerNotes {
		if len([]rune(strings.TrimSpace(pn.Text))) > maxMarginaliaLen {
			return nil, fmt.Errorf("peer_notes[%d].text must be at most %d characters", i, maxMarginaliaLen)
		}
	}
	for i, tn := range body.TakeNotes {
		if len([]rune(strings.TrimSpace(tn.Text))) > maxMarginaliaLen {
			return nil, fmt.Errorf("take_notes[%d].text must be at most %d characters", i, maxMarginaliaLen)
		}
	}

	return body, nil
}

// validatePlayerCanChoose checks the round, the claim cap and the tile's claim
// status. It must run under the game row lock (ChoosePrologue takes it first):
// the round and the tile's status are read here and acted on in the same
// transaction, and without the lock two claims could both pass them.
func validatePlayerCanChoose(
	ctx context.Context,
	q *dbgen.Queries,
	gameID, playerID int64,
	sheetType, tileID string,
) (*prologueTurns, error) {
	turns, err := loadPrologueTurns(ctx, q, gameID)
	if err != nil {
		return nil, httpErr(http.StatusInternalServerError, "could not compute turn order")
	}
	// Three claims each, and nothing left to claim once everyone has.
	if turns.takenBy(playerID) >= prologueRounds {
		return nil, httpErr(http.StatusConflict, "you have already taken your three prologue turns")
	}
	// One claim per round: whoever has claimed in the open round waits for it to
	// end. There is no order inside a round, so this is the only turn rule.
	if !turns.canClaim(playerID) {
		return nil, httpErr(http.StatusConflict, "you have already claimed in this round")
	}

	// Box must not be claimed.
	claimed, err := q.PrologueChoiceClaimed(ctx, dbgen.PrologueChoiceClaimedParams{
		GameID: gameID, SheetType: sheetType, TileID: tileID,
	})
	if err != nil {
		return nil, httpErr(http.StatusInternalServerError, "could not check claim status")
	}
	if claimed {
		return nil, httpErr(http.StatusConflict, "that tile has already been claimed")
	}
	return turns, nil
}

// findMainCharacter retrieves the player's main character asset.
func findMainCharacter(ctx context.Context, q *dbgen.Queries, playerID int64) (int64, error) {
	ownerAssets, err := q.ListAssetsByOwner(ctx, playerID)
	if err != nil {
		return 0, fmt.Errorf("could not load main character: %w", err)
	}
	for _, a := range ownerAssets {
		if a.IsMainCharacter && !a.IsDestroyed {
			return a.ID, nil
		}
	}
	return 0, errors.New("main character not found")
}

// findOpenMarginaliaPosition finds an open marginalia slot (1-4) on an asset.
// Returns 0 if no open position is available.
func findOpenMarginaliaPosition(ctx context.Context, q *dbgen.Queries, assetID int64) (int16, error) {
	existing, err := q.ListMarginaliaByAsset(ctx, assetID)
	if err != nil {
		return 0, fmt.Errorf("could not load marginalia: %w", err)
	}
	used := map[int16]bool{}
	for _, m := range existing {
		used[m.Position] = true
	}
	for p := int16(1); p <= gamepkg.MaxMarginalia; p++ {
		if !used[p] {
			return p, nil
		}
	}
	return 0, nil
}

// addTitleMarginalium adds the claimed title to the player's main character as
// a marginalia stamped with its canonical title id (ADR-007). The marginalia
// text is the player's freeform flavor; titleID is the immutable role. The
// role lives on the marginalia — the symbolic artifact created alongside it
// carries no title. Claiming the monarch title trips the throne_established
// gate (the load-bearing flag the line of succession depends on).
func addTitleMarginalium(ctx context.Context, q *dbgen.Queries, manager *hub.Manager,
	gameID, playerID int64, text, titleID string,
) error {
	mainCharID, err := findMainCharacter(ctx, q, playerID)
	if err != nil {
		return httpErr(http.StatusInternalServerError, err.Error())
	}

	pos, err := findOpenMarginaliaPosition(ctx, q, mainCharID)
	if err != nil {
		return httpErr(http.StatusInternalServerError, err.Error())
	}
	if pos == 0 {
		return httpErr(http.StatusConflict, "main character has no open marginalia slots")
	}

	m, err := q.CreateTitleMarginalia(ctx, dbgen.CreateTitleMarginaliaParams{
		AssetID:  mainCharID,
		Position: pos,
		Text:     text,
		Title:    &titleID,
	})
	if err != nil {
		return httpErr(http.StatusInternalServerError, "could not add title marginalia")
	}

	// Establishing the monarchy is the one-way gate the succession hinges on.
	if titleID == gamepkg.TitleMonarch {
		if err := q.EstablishThrone(ctx, gameID); err != nil {
			return httpErr(http.StatusInternalServerError, "could not establish the throne")
		}
	}

	// Same event the marginalia endpoint emits, so every client's retinue
	// (and the crown UI, which watches for the monarch title) updates live.
	// It was logged but never broadcast before.
	broadcastEvent(manager, gameID, model.EventMarginaliaAdded,
		model.MarginaliaPayload{AssetID: mainCharID, Marginalia: m})
	if mainChar, err := q.GetAssetByID(ctx, mainCharID); err == nil {
		EmitMarginaliaAdded(ctx, q, manager, gameID, mainChar, m, playerID, nil)
	}
	return nil
}

// isLawChoice reports whether a laws_rumors tile writes a law rather than a
// rumor. It reads the tile's Kind: neither its name nor its ID carries that
// meaning, so a rename of either cannot flip it.
func isLawChoice(choice *gamepkg.PrologueChoice) bool {
	return choice.Kind == gamepkg.PrologueKindLaw
}

// addLawOrRumor records a law or rumor in the public record and broadcasts
// the corresponding WS event so connected clients update their Laws/Rumors
// panels without a refresh.
func addLawOrRumor(
	ctx context.Context,
	q *dbgen.Queries,
	manager *hub.Manager,
	gameID, playerID int64,
	choice *gamepkg.PrologueChoice, text string,
) error {
	pid := playerID
	if isLawChoice(choice) {
		law, err := q.CreateLaw(ctx, dbgen.CreateLawParams{
			GameID:      gameID,
			Text:        text,
			SignatoryID: &pid,
			WriterID:    &pid,
		})
		if err != nil {
			return httpErr(http.StatusInternalServerError, "could not record law")
		}
		broadcastEvent(manager, gameID, model.EventLawEnacted, model.LawEnactedPayload{Law: law})
		EmitLawEnacted(ctx, q, manager, gameID, law)
	} else {
		rumor, err := q.CreateRumor(ctx, dbgen.CreateRumorParams{
			GameID:         gameID,
			Text:           text,
			SourcePlayerID: &pid,
			WriterID:       &pid,
		})
		if err != nil {
			return httpErr(http.StatusInternalServerError, "could not record rumor")
		}
		broadcastEvent(manager, gameID, model.EventRumorCreated, model.RumorCreatedPayload{Rumor: rumor})
		EmitRumorCreated(ctx, q, manager, gameID, rumor)
	}
	return nil
}

// buildCardTextLookup creates a map from card key ("C|K") to player-supplied text.
func buildCardTextLookup(cardAssets []CardAssetText) map[string]string {
	lookup := make(map[string]string)
	for _, ct := range cardAssets {
		key := strings.ToUpper(ct.Suit) + "|" + strings.ToUpper(ct.Value)
		lookup[key] = strings.TrimSpace(ct.Text)
	}
	return lookup
}

// broadcastTurnAdvanced broadcasts the round state: the open round and who
// still has to claim in it.
func broadcastTurnAdvanced(manager *hub.Manager, gameID int64, turns *prologueTurns) {
	broadcastEvent(manager, gameID, model.EventPrologueTurnAdvanced, turns.turnMarker())
}

// ChoosePrologue handles POST /api/games/{id}/prologue/choose.
//
// Body:
//
//	{
//	  "sheet_type":         "...",
//	  "tile_id":            "...",   // the tile's fixed id (game.PrologueChoice.ID); required
//	  "asset_text":         "...",   // name for the sheet-derived asset
//	  "marginalia_text":   "...",   // titles only — added to main character
//	  "law_or_rumor_text":  "...",   // laws_rumors only — added to public record
//	  "card_assets": [
//	    {"suit":"C","value":"K","text":"..."}, ...    // text required for makes; ignored otherwise
//	  ],
//	  "expected_outcomes": [
//	    {"suit":"C","value":"K","outcome":"make"|"take"|"any"}, ...   // required: one per card
//	  ]
//	}
//
// Records the prologue_choice row, creates the choice-specific asset, adds
// the title marginalia / law / rumor as appropriate, and processes both
// linked cards: each one is made, taken or kept as ANY (game.ClaimSlotOutcome).
// The claim names the outcome the picker showed for each card, and a claim whose
// outcomes differ under the lock is refused with 409 and writes nothing. Players
// are required to author every text field; silent automation is not permitted.
func ChoosePrologue(s *db.Store, manager *hub.Manager) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		ctx := r.Context()

		game, player, ok := parseGamePlayerGame(w, r, s.Q)
		if !ok {
			return
		}
		gameID := game.ID
		if !requirePrologueChoosing(w, &game) {
			return
		}

		body, err := validateChooseRequestBody(r)
		if err != nil {
			respondErr(w, http.StatusBadRequest, err.Error())
			return
		}

		choice := gamepkg.FindPrologueChoiceByID(body.SheetType, body.TileID)
		if choice == nil {
			respondErr(w, http.StatusBadRequest, "no such prologue choice")
			return
		}
		// A claim says what the picker showed for each card (make, take or ANY), and is
		// refused if that has changed. One that says nothing came from a tab on the
		// client before the rule, which could not have shown it: don't accept it
		// unguarded (settled by the owner), ask for a reload instead.
		if len(body.ExpectedOutcomes) == 0 {
			respondErr(w, http.StatusConflict, reloadToClaimMessage)
			return
		}

		// All writes for a single choice — claim record, choice asset, sheet-type
		// side-effect (marginalia/law/rumor), and per-card make-or-take — must
		// commit atomically. Without this, a downstream failure (e.g. "no open
		// marginalia slots") leaves the prologue_choice row committed, silently
		// consuming the player's claim for the round.
		//
		// Claims arrive together, so the transaction starts by locking the game
		// row: they queue, first come, first served, and each one validates against
		// what the one before it committed (the tile, the card, the round). The lock
		// is FOR NO KEY UPDATE for the reason LockGameForTurnEnd gives. It also makes
		// the ranking entry happen once: the claim that ends the last round is the
		// only one whose own snapshot reads "everyone is done", and it does the entry
		// in the same transaction. Every broadcast below is held until the commit
		// (inTx), so a refused or rolled-back claim announces nothing. Held.Release
		// runs after the commit and nothing orders one transaction's release against
		// the next one's, so two claims' events can reach a client in either order:
		// turn_advanced carries claims_made so the client can tell (claimsMade, in
		// claimApply.ts), and the asset events are applied in either order by the
		// client's asset.taken handler. No other event is ordered across claims.
		var claim prologueClaimResult
		err = inTx(ctx, s, manager, func(tx *PlanDeps) error {
			locked, txErr := tx.Q.LockGameForTurnEnd(ctx, gameID)
			if txErr != nil {
				return fmt.Errorf("could not lock the game: %w", txErr)
			}
			// The phase may have moved while this request waited for the lock.
			if locked.Phase != model.PhasePrologue {
				return httpErr(http.StatusConflict, "game is not in the prologue phase")
			}
			if locked.PrologueRankingStep != nil {
				return httpErr(http.StatusConflict, "prologue is past the choosing phase")
			}
			claim, txErr = recordPrologueChoice(ctx, tx.Q, tx.Manager, gameID, player.ID, body, choice)
			if txErr != nil {
				return txErr
			}
			claimed := model.PrologueChoiceClaimedPayload{
				PlayerID:   player.ID,
				SheetType:  body.SheetType,
				TileID:     choice.ID,
				TurnNumber: claim.TurnNumber,
				// The peers' tracks are sealed until the round ends: the broadcast goes to every
				// player, so it carries none. The claimer's own come back in the reply below.
				Cards:    withoutPeerTracks(claim.Cards),
				ClaimID:  claim.ClaimID,
				SlotAnys: claim.SlotAnys,
			}
			broadcastEvent(tx.Manager, gameID, model.EventPrologueChoiceClaimed, claimed)

			// The snapshot after this claim, read under the same lock, so it is the
			// state the next claim will find.
			after, txErr := loadPrologueTurns(ctx, tx.Q, gameID)
			if txErr != nil {
				return fmt.Errorf("could not compute the round: %w", txErr)
			}
			claim.Marker = after.turnMarker()
			broadcastTurnAdvanced(tx.Manager, gameID, after)

			// The claim that ended the round reveals where its peers serve, in one line.
			if txErr = emitPrologueRoundEnd(ctx, tx.Q, tx.Manager, gameID, after, claim.Round); txErr != nil {
				return txErr
			}

			// If every player has now claimed in every round, transition straight
			// into the ranking sub-flow — no separate facilitator gate. A table where
			// nobody holds ANY to place has no decision left in it, so the
			// rankings are computed right here, with no player input, under the lock the
			// claim already holds. It runs once however many claims were in flight:
			// only the claim whose own snapshot reads "everyone is done" gets here.
			if after.done() {
				if txErr = enterPrologueRankingTx(ctx, tx.Q, tx.Manager, gameID); txErr != nil {
					return txErr
				}
				return autoResolveIfNobodyCanDeclare(ctx, tx.Q, tx.Manager, gameID)
			}
			return nil
		})
		if err != nil {
			respondHTTPErr(w, r, err)
			return
		}

		// The response is the claim payload plus the round state, so the claimer's
		// client applies the outcome from the reply alone and never refetches
		// sheets/cards after a claim (PrologueView.onClaimSubmitted).
		respond(w, http.StatusOK, map[string]any{
			"player_id":         player.ID,
			"sheet_type":        body.SheetType,
			"tile_id":           choice.ID,
			"turn_number":       claim.TurnNumber,
			"cards":             claim.Cards,
			"slot_anys":         claim.SlotAnys,
			"claim_id":          claim.ClaimID,
			"current_player_id": claim.Marker.CurrentPlayerID,
			"claims_made":       claim.Marker.ClaimsMade,
			"round":             claim.Marker.Round,
			"claimant_ids":      claim.Marker.ClaimantIDs,
		})
	}
}

// prologueClaimResult is what recordPrologueChoice hands back for the
// broadcast and the HTTP response: the turn just taken and the hand rows for
// the choice's cards after the claim (see PrologueChoiceClaimedPayload).
type prologueClaimResult struct {
	// Round is the round the claim was made in, for the round-end line.
	Round      int
	TurnNumber int16
	Cards      []dbgen.PlayerCard
	// SlotAnys are the ranks the claim kept with no asset (prologue_slot_anys rows), and
	// ClaimID the claim's own row: the ladder's last rung reads it.
	SlotAnys []dbgen.PrologueSlotAny
	ClaimID  int64
	// Marker is the round state after the claim (what the next claim will find).
	Marker model.PrologueTurnAdvancedPayload
}

func recordPrologueChoice(ctx context.Context, q *dbgen.Queries, manager *hub.Manager,
	gameID, playerID int64, body *chooseRequestBody, choice *gamepkg.PrologueChoice,
) (prologueClaimResult, error) {
	res := prologueClaimResult{Cards: []dbgen.PlayerCard{}, SlotAnys: []dbgen.PrologueSlotAny{}}
	turns, err := validatePlayerCanChoose(ctx, q, gameID, playerID, body.SheetType, choice.ID)
	if err != nil {
		return res, err
	}
	// What each card does, decided now, under the lock and before anything is written, and
	// held against what the claimant's picker showed. A stale claim stops here.
	slots, err := planClaimSlots(ctx, q, gameID, playerID, turns.round, choice, body)
	if err != nil {
		return res, err
	}
	res.Round = turns.round
	res.TurnNumber = int16(turns.takenBy(playerID)) + 1
	turnNumber := res.TurnNumber
	// The whole roster is in hand now; the log emitters below name the
	// claimer (and, on a take, the previous owner) and must not pay a round
	// trip each to look those names up again.
	ctx = withKnownPlayers(ctx, turns.players...)

	claimRow, err := q.CreatePrologueChoice(ctx, dbgen.CreatePrologueChoiceParams{
		GameID:     gameID,
		PlayerID:   playerID,
		TurnNumber: turnNumber,
		SheetType:  body.SheetType,
		TileID:     choice.ID,
	})
	if err != nil {
		return res, httpErr(http.StatusInternalServerError, "could not record choice")
	}
	res.ClaimID = claimRow.ID

	assetType := gamepkg.AssetTypeForSheet(body.SheetType)
	// No news record: the Prologue lights no "new" dot (createAssetRows).
	choiceAsset, choiceMarginalia, err := createAssetRows(ctx, q, dbgen.CreateAssetParams{
		GameID:    gameID,
		OwnerID:   playerID,
		CreatorID: playerID,
		AssetType: model.AssetType(assetType),
		Name:      body.AssetText,
	}, body.AssetMarginalia)
	if err != nil {
		return res, httpErr(http.StatusInternalServerError, "could not create choice asset")
	}
	// The sheet asset reaches every client over the socket, like the card
	// assets below do. It used to be logged but never broadcast, so other
	// players' retinues only learned of it on their next full asset fetch.
	broadcastEvent(manager, gameID, model.EventAssetCreated,
		model.AssetPayload{Asset: assetWithMarginalia{Asset: choiceAsset, Marginalia: choiceMarginalia}})
	// Prologue posts predate any public-record row, so they anchor a nil row
	// (scene_posts.row_number is nullable for exactly this case). This is the claim's
	// first line, always, and the one that names the tile: a claim posts no line of its
	// own for it, and the cards' makes and takes follow below.
	EmitPrologueClaimAssetCreated(ctx, q, manager, gameID, choiceAsset, choiceMarginalia,
		prologueTile{ID: choice.ID, Name: choice.Name})

	switch body.SheetType {
	case gamepkg.PrologueSheetTitles:
		if err := addTitleMarginalium(
			ctx, q, manager, gameID, playerID, body.MarginaliumText, choice.ID,
		); err != nil {
			return res, err
		}
	case gamepkg.PrologueSheetLawsRumors:
		if err := addLawOrRumor(
			ctx, q, manager, gameID, playerID, choice, body.LawOrRumorText,
		); err != nil {
			return res, err
		}
	}

	var anys []prologueSlot
	anyPoints := 0
	for _, slot := range slots {
		row, anyRow, err := applyClaimSlot(
			ctx,
			q,
			manager,
			gameID,
			playerID,
			turns.round,
			claimRow.ID,
			body,
			choice,
			slot,
		)
		if err != nil {
			return res, httpErr(http.StatusInternalServerError, err.Error())
		}
		if row == nil { // ANY changes no card
			anys = append(anys, slot)
			anyPoints += int(slot.AnyPoints)
			res.SlotAnys = append(res.SlotAnys, *anyRow)
			continue
		}
		res.Cards = append(res.Cards, *row)
	}
	// ANY is announced after the claim's makes and takes, so the claim's lines read
	// as what it made, what it took and then what it kept instead.
	if len(anys) > 0 {
		EmitPrologueSlotAnys(ctx, q, manager, gameID, playerID, len(anys), anyPoints, turns.round,
			prologueTile{ID: choice.ID, Name: choice.Name})
	}
	return res, nil
}

// reloadToClaimMessage is the 409 for a claim that names no expected outcomes: it came
// from a tab on the client before make, take or ANY, which could not have shown them.
const reloadToClaimMessage = "The table has been updated since this page loaded. Reload to claim a tile."

// staleClaimMessage is the 409 for a claim whose outcomes differ from what its picker
// showed: another claim changed a card while the player was choosing.
const staleClaimMessage = "This tile changed while you were choosing."

// prologueSlot is one card of a claim with what it does. MakeName is the claimer's text for
// the new asset, set for a make only.
type prologueSlot struct {
	Card     gamepkg.Card
	Outcome  gamepkg.SlotOutcome
	MakeName string
	// For a take: the asset taken (read in the plan, before the transfer), the claimer's note
	// on it, and the position it takes. NotePos is 0 when the asset already holds four notes,
	// which only a game parked mid-Prologue across the deploy can leave: the take then writes
	// no note and asks for none.
	Taken    dbgen.Asset
	TakeNote string
	NotePos  int16
	// For a heart that makes or takes (a peer gained): the track it serves on, and for a make its
	// serving marginalia. Both are checked in planClaimSlots, before any write.
	PeerTrack string
	PeerNote  string
	// For a no-asset slot: what it scores on every track (game.SlotAnyPoints), recorded with it.
	AnyPoints int16
}

// planClaimSlots decides, for each card on the tile, whether the claim makes it, takes it
// or keeps ANY (game.ClaimSlotOutcome), and refuses the claim with 409 if any slot's
// outcome differs from the one it carried. It reads and writes nothing else, and it runs
// under the game lock, so what it decides is what applyClaimSlot then does.
//
// The decision is made for every card before the first write. A tile's two cards are
// different cards (game/prologue_sheets_cards_test.go), so one slot's result cannot change
// another's.
func planClaimSlots(
	ctx context.Context,
	q *dbgen.Queries,
	gameID, claimerID int64,
	round int,
	choice *gamepkg.PrologueChoice,
	body *chooseRequestBody,
) ([]prologueSlot, error) {
	expected := make(map[string]gamepkg.SlotOutcome, len(body.ExpectedOutcomes))
	for _, e := range body.ExpectedOutcomes {
		expected[strings.ToUpper(e.Suit)+"|"+strings.ToUpper(e.Value)] = e.Outcome
	}
	texts := buildCardTextLookup(body.CardAssets)
	notes := buildCardTextLookup(body.TakeNotes)
	slots := make([]prologueSlot, 0, len(choice.Cards))
	for _, card := range choice.Cards {
		key := strings.ToUpper(string(card.Suit)) + "|" + strings.ToUpper(card.Value)
		var held *gamepkg.HeldCard
		existing, err := q.GetPlayerCard(ctx, dbgen.GetPlayerCardParams{
			GameID: gameID, CardSuit: string(card.Suit), CardValue: card.Value,
		})
		switch {
		case err == nil:
			held = &gamepkg.HeldCard{HolderID: existing.PlayerID}
			if existing.MovedRound != nil {
				held.MovedRound = int(*existing.MovedRound)
			}
		case errors.Is(err, pgx.ErrNoRows):
		default:
			return nil, httpErr(http.StatusInternalServerError, "could not read the card's hand")
		}
		outcome := gamepkg.ClaimSlotOutcome(held, claimerID, round)
		if expected[key] != outcome {
			return nil, httpErr(http.StatusConflict, staleClaimMessage)
		}
		if outcome == gamepkg.SlotMake && texts[key] == "" {
			return nil, httpErr(
				http.StatusBadRequest,
				fmt.Sprintf("a name is required for the new asset %s", cardLabel(card)),
			)
		}
		slot := prologueSlot{Card: card, Outcome: outcome}
		if err := planPeer(&slot, body, key); err != nil {
			return nil, err
		}
		switch outcome {
		case gamepkg.SlotMake:
			slot.MakeName = texts[key]
		case gamepkg.SlotTake:
			// The taker writes why this tile lets them take that asset (DECISIONS, "Simultaneous
			// Prologue rounds"). It is required, and refused here with the make's missing name,
			// before any write. A note sent for a slot that is not a take is never read.
			asset, err := q.GetAssetByLinkedCard(ctx, dbgen.GetAssetByLinkedCardParams{
				GameID: gameID, LinkedCardSuit: new(string(card.Suit)), LinkedCardValue: &card.Value,
			})
			if err != nil {
				return nil, httpErr(http.StatusInternalServerError, "could not read the asset to take")
			}
			slot.Taken = asset
			slot.NotePos, err = findOpenMarginaliaPosition(ctx, q, asset.ID)
			if err != nil {
				return nil, httpErr(http.StatusInternalServerError, err.Error())
			}
			if slot.NotePos != 0 {
				if notes[key] == "" {
					return nil, httpErr(
						http.StatusBadRequest,
						fmt.Sprintf("a note is required for taking %s", asset.Name),
					)
				}
				slot.TakeNote = notes[key]
			}
		case gamepkg.SlotAny:
			// A no-asset slot takes nothing and writes no asset; a note or track sent for it is
			// never read. It records what it scores, which the card's hand tells here and nothing
			// can tell later.
			slot.AnyPoints = int16(gamepkg.SlotAnyPoints(held, claimerID))
		}
		slots = append(slots, slot)
	}
	return slots, nil
}

// applyClaimSlot does what planClaimSlots decided for one card.
//
//   - make: create an asset of the suit's natural type for the claimer, named by the
//     claimer's text, linked to the card, and record the claimer as holding it from this round,
//     by this claim, as a make.
//   - take: transfer the existing asset and the player_cards row to the claimer, from this round,
//     by this claim, as a take. The ranking's tie ladder reads both (game.PlayerCard).
//   - ANY: record it for the claimer (prologue_slot_anys, with the round and the tile). No
//     asset and no card row change, so it returns no row.
//
// Returns the card's player_cards row as it stands after the claim for a make or a take, and
// the new prologue_slot_anys row for ANY (the first result is then nil).
func applyClaimSlot(
	ctx context.Context,
	q *dbgen.Queries,
	manager *hub.Manager,
	gameID, claimerID int64,
	round int,
	claimID int64,
	body *chooseRequestBody,
	choice *gamepkg.PrologueChoice,
	slot prologueSlot,
) (*dbgen.PlayerCard, *dbgen.PrologueSlotAny, error) {
	card := slot.Card
	suit := string(card.Suit)
	movedRound := new(int16(round))
	switch slot.Outcome {
	case gamepkg.SlotMake:
		made, err := makeCardAsset(ctx, q, manager, gameID, claimerID, slot, movedRound, claimID)
		if err != nil {
			return nil, nil, err
		}
		return &made, nil, nil

	case gamepkg.SlotTake:
		asset := slot.Taken
		oldOwner := asset.OwnerID
		updated, err := takeAssetEffect(ctx, q, manager, gameID, asset.ID, oldOwner, claimerID)
		if err != nil {
			return nil, nil, fmt.Errorf("transfer asset: %w", err)
		}
		moved, err := q.TransferPlayerCard(ctx, dbgen.TransferPlayerCardParams{
			PlayerID: claimerID, GameID: gameID, CardSuit: suit, CardValue: card.Value,
			MovedRound: movedRound, MovedByTake: true, MovedChoiceID: &claimID,
			PeerTrack: peerTrackPtr(slot.PeerTrack),
		})
		if err != nil {
			return nil, nil, fmt.Errorf("transfer card: %w", err)
		}
		// No one holds a main character yet in the prologue, so none can be lost here.
		EmitAssetTaken(ctx, q, manager, gameID, updated, oldOwner, claimerID, false, nil)
		if slot.NotePos != 0 {
			// The taker's note goes on the taken asset at its first open position, and its line
			// follows the "took" line, so a claim reads: the tile, each make and take with its
			// note, then the ANY. It records no asset news: the Prologue lights no "new" dot
			// (recordPrologueChoice). It is the taker's own writing, so the room kept on card
			// assets does not apply to it (game.PlayerMarginaliaCap).
			m, err := q.CreateMarginalia(ctx, dbgen.CreateMarginaliaParams{
				AssetID: updated.ID, Position: slot.NotePos, Text: slot.TakeNote,
			})
			if err != nil {
				return nil, nil, fmt.Errorf("write the take's note: %w", err)
			}
			broadcastEvent(manager, gameID, model.EventMarginaliaAdded,
				model.MarginaliaPayload{AssetID: updated.ID, Marginalia: m})
			EmitMarginaliaAdded(ctx, q, manager, gameID, updated, m, claimerID, nil)
		}
		return &moved, nil, nil

	case gamepkg.SlotAny:
		row, err := q.InsertPrologueSlotAny(ctx, dbgen.InsertPrologueSlotAnyParams{
			GameID: gameID, PlayerID: claimerID, Round: int16(round),
			SheetType: body.SheetType, TileID: choice.ID, CardSuit: suit, CardValue: card.Value,
			Points: &slot.AnyPoints,
		})
		if err != nil {
			return nil, nil, fmt.Errorf("record ANY: %w", err)
		}
		return nil, &row, nil
	}
	return nil, nil, fmt.Errorf("unknown slot outcome %q", slot.Outcome)
}

// peerTrackPtr is the value stored for a peer's track: nil for a card that is not a peer.
func peerTrackPtr(track string) *string {
	if track == "" {
		return nil
	}
	return &track
}

// makeCardAsset makes the asset a card names for the claimer, linked to the card, and records
// the claimer as holding the card from `movedRound`. planClaimSlots has checked the claimer
// wrote a name, and for a peer (a heart) picked its track and wrote how it serves.
func makeCardAsset(
	ctx context.Context,
	q *dbgen.Queries,
	manager *hub.Manager,
	gameID, claimerID int64,
	slot prologueSlot,
	movedRound *int16,
	claimID int64,
) (dbgen.PlayerCard, error) {
	card, makeText := slot.Card, slot.MakeName
	suit := string(card.Suit)
	asset, err := q.CreateAssetWithLinkedCard(ctx, dbgen.CreateAssetWithLinkedCardParams{
		GameID:          gameID,
		OwnerID:         claimerID,
		CreatorID:       claimerID,
		AssetType:       model.AssetType(gamepkg.AssetTypeForSuit(card.Suit)),
		Name:            makeText,
		LinkedCardSuit:  &suit,
		LinkedCardValue: &card.Value,
	})
	if err != nil {
		return dbgen.PlayerCard{}, fmt.Errorf("create card asset: %w", err)
	}
	inserted, err := q.InsertPlayerCard(ctx, dbgen.InsertPlayerCardParams{
		GameID: gameID, PlayerID: claimerID, CardSuit: suit, CardValue: card.Value,
		MovedRound: movedRound, MovedByTake: false, MovedChoiceID: &claimID,
		PeerTrack: peerTrackPtr(slot.PeerTrack),
	})
	if err != nil {
		return dbgen.PlayerCard{}, fmt.Errorf("record card hand: %w", err)
	}
	broadcastEvent(
		manager,
		gameID,
		model.EventAssetCreated,
		model.AssetPayload{Asset: assetWithMarginalia{Asset: asset, Marginalia: []dbgen.Marginalium{}}},
	)
	EmitAssetCreated(ctx, q, manager, gameID, asset, nil, nil)
	// A made peer's serving marginalia is its first, so position 1, and its line follows the claim's
	// line for the asset. It shows at once, like any other marginalia (sealing it with the track is
	// a later item). The claim writes it itself, so the room kept on card assets does not apply
	// (game.PlayerMarginaliaCap), but it counts toward the asset's four.
	if slot.PeerNote != "" {
		m, err := q.CreateMarginalia(ctx, dbgen.CreateMarginaliaParams{
			AssetID: asset.ID, Position: 1, Text: slot.PeerNote,
		})
		if err != nil {
			return dbgen.PlayerCard{}, fmt.Errorf("write the peer's marginalia: %w", err)
		}
		broadcastEvent(manager, gameID, model.EventMarginaliaAdded,
			model.MarginaliaPayload{AssetID: asset.ID, Marginalia: m})
		EmitMarginaliaAdded(ctx, q, manager, gameID, asset, m, claimerID, nil)
	}
	return inserted, nil
}

// cardLabel returns a short display name for an asset created from a card
// claim, e.g. "K♥" or "10♦". Players will typically rename these immediately.
func cardLabel(c gamepkg.Card) string {
	suit := "?"
	switch c.Suit {
	case gamepkg.SuitClubs:
		suit = "♣"
	case gamepkg.SuitDiamonds:
		suit = "♦"
	case gamepkg.SuitSpades:
		suit = "♠"
	case gamepkg.SuitHearts:
		suit = "♥"
	}
	return c.Value + suit
}

// ── Enter ranking ────────────────────────────────────────────────────────────

// enterPrologueRankingTx enters the ranking sub-flow at declare_power, announcing the step
// change. It runs inside the transaction of the claim that ended the last round, under the
// game row lock, so it happens once however many claims were in flight. The announcement is
// held until that transaction commits.
//
// The assets keep their linked_card_* here: the ladder tells a card asset from one a tile
// gave by that link, and ranking runs after this, in each track's resolve. The link is
// detached when the last track resolves (resolveTrack), where the cards "live with the
// player" from then on, not the asset. Nothing reads the link between the two: claims have
// stopped, and the marginalia cap only applies while the choosing is open.
func enterPrologueRankingTx(ctx context.Context, q *dbgen.Queries, manager *hub.Manager, gameID int64) error {
	step := gamepkg.PrologueStepDeclarePower
	if err := q.SetPrologueRankingStep(ctx, dbgen.SetPrologueRankingStepParams{
		ID: gameID, PrologueRankingStep: &step,
	}); err != nil {
		return fmt.Errorf("set ranking step: %w", err)
	}
	broadcastEvent(manager, gameID, model.EventPrologueRankingStepChanged,
		model.PrologueRankingStepChangedPayload{Step: step})
	return nil
}

// autoResolveAfterRankingEntry runs the nobody-can-declare settle in its own transaction.
// The claim that ends the last round does this inside its own transaction now (see
// ChoosePrologue); this is for the tests and tools that move a game into the ranking
// sub-flow outside a claim (enterPrologueRanking).
func autoResolveAfterRankingEntry(ctx context.Context, s *db.Store, manager *hub.Manager, gameID int64) error {
	return inTx(ctx, s, manager, func(tx *PlanDeps) error {
		return autoResolveIfNobodyCanDeclare(ctx, tx.Q, tx.Manager, gameID)
	})
}

// enterPrologueRanking is both halves in sequence, for the tests and tools that
// move a game into the ranking sub-flow outside a claim.
func enterPrologueRanking(ctx context.Context, s *db.Store, manager *hub.Manager, gameID int64) error {
	if err := inTx(ctx, s, manager, func(tx *PlanDeps) error {
		return enterPrologueRankingTx(ctx, tx.Q, tx.Manager, gameID)
	}); err != nil {
		return err
	}
	return autoResolveAfterRankingEntry(ctx, s, manager, gameID)
}
