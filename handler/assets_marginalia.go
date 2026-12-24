package handler

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"strconv"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5/pgtype"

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

// addPlayerMarginalia is the write behind AddMarginalia on a capped card asset, inside the
// transaction it runs in: insertPlayerMarginalia, then announcePlayerMarginalia on the
// transaction's queries and held manager.
func addPlayerMarginalia(
	ctx context.Context, q *dbgen.Queries, manager *hub.Manager,
	game *dbgen.Game, asset *dbgen.Asset, playerID int64, text string,
) (dbgen.Marginalium, error) {
	m, err := insertPlayerMarginalia(ctx, q, game, asset, text)
	if err != nil {
		return dbgen.Marginalium{}, err
	}
	announcePlayerMarginalia(ctx, q, manager, game, asset, m, playerID)
	return m, nil
}

// insertPlayerMarginalia checks the count and the cap and inserts at the first open position.
// `game` is the game as the caller read it, under the lock when there is one.
func insertPlayerMarginalia(
	ctx context.Context, q *dbgen.Queries, game *dbgen.Game, asset *dbgen.Asset, text string,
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
	return m, nil
}

// announcePlayerMarginalia tells the table about a marginalia just inserted: the asset's news
// dot, the broadcast and the log line. It is not part of the insert's transaction on an
// uncapped add (AddMarginalia): the news write is best-effort, and a failed statement
// inside a transaction would abort it.
func announcePlayerMarginalia(
	ctx context.Context, q *dbgen.Queries, manager *hub.Manager,
	game *dbgen.Game, asset *dbgen.Asset, m dbgen.Marginalium, playerID int64,
) {
	// News to everyone but its writer (asset_news.go). Best effort: the note is
	// already stored, and a missing dot is the whole cost of a failure here. (The
	// query records nothing in the Prologue, so inside the capped path's transaction it
	// can't fail and abort it.)
	if nErr := recordAssetNews(ctx, q, asset.ID, newsNoteAdded, &m.ID, &playerID); nErr != nil {
		slog.Default().WarnContext(ctx, "could not record the new note as asset news",
			"asset_id", asset.ID, "marginalia_id", m.ID, "err", nErr)
	}

	broadcastEvent(ctx, manager, asset.GameID, model.EventMarginaliaAdded,
		model.MarginaliaPayload{AssetID: asset.ID, Marginalia: m})
	EmitMarginaliaAdded(ctx, q, manager, asset.GameID, *asset, m, playerID, logRow(*game))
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
		key, ok := moveKey(w, r)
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

		// A request that carries a key claims it first (move_requests.go): a copy of an add
		// that already landed answers with that marginalia as it stands now (200), before the
		// count or the cap is looked at, since the first copy may be the one that filled the
		// last slot. It takes no second slot and announces nothing. A repeat is answered so
		// even once the game has ended: its first copy landed before (ended.go).
		//
		// A card asset while the Prologue's claims are open has a cap below four (the room
		// kept for takes), and the count and the insert must not interleave with a claim
		// taking the asset or with another add: they run under the game lock every claim
		// takes. Every other add has a short transaction of its own that holds the game SHARE
		// (ended.go) and the asset, claims the key and inserts (so a copy that arrives while
		// the first is running waits for it). It doesn't take the claims' lock: nothing bounds
		// its count but the usual four, and SHARE lets other players' notes through, waiting
		// only behind what writes the games row. Either path reads the asset again under its
		// lock, since what was queued ahead may have moved it. The news, the broadcast and the
		// log line of an uncapped add come after its transaction has committed: the news write
		// is best-effort, and a failed statement would abort a transaction it ran in.
		game, err := s.Q.GetGameByID(ctx, asset.GameID)
		if err != nil {
			respondInternalErr(w, r, "could not load the game", err)
			return
		}
		var m dbgen.Marginalium
		var repeat bool
		if asset.LinkedCardSuit != nil && prologueChoosingOpen(&game) {
			err = inTx(ctx, s, manager, func(tx *PlanDeps) error {
				var addErr error
				m, repeat, addErr = addMarginaliaUnderLock(ctx, tx, asset, player.ID, key, body.Text)
				return addErr
			})
		} else {
			m, repeat, err = addMarginaliaPlain(ctx, s, manager, &game, asset, player.ID, key, body.Text)
		}
		if err != nil {
			respondHTTPErr(w, r, err)
			return
		}

		status := http.StatusCreated
		if repeat {
			status = http.StatusOK
		}
		respond(w, status, map[string]any{"marginalia": m})
	}
}

// addMarginaliaUnderLock is the body of AddMarginalia's held transaction on a capped card asset,
// run under the game lock: the claim of the key, the count, the insert and the announcement.
// repeat is true when the key was already used, and m is then the marginalia the first copy made.
func addMarginaliaUnderLock(
	ctx context.Context, tx *PlanDeps, asset *dbgen.Asset, playerID int64, key *pgtype.UUID, text string,
) (m dbgen.Marginalium, repeat bool, err error) {
	locked, err := tx.Q.LockGameForTurnEnd(ctx, asset.GameID)
	if err != nil {
		return m, false, fmt.Errorf("could not lock the game: %w", err)
	}
	fresh, err := tx.Q.GetAssetByID(ctx, asset.ID)
	if err != nil {
		return m, false, fmt.Errorf("could not reload the asset: %w", err)
	}
	if fresh.OwnerID != playerID {
		return m, false, httpErr(http.StatusForbidden, "you do not own this asset")
	}
	rowID, repeat, err := claimMove(ctx, tx.Q, playerID, key, moveKindMarginalia)
	if err != nil {
		return m, false, err
	}
	if repeat {
		m, err = repeatedMarginalia(ctx, tx.Q, rowID, fresh.ID)
		return m, true, err
	}
	// No SHARE lock here: this transaction holds the row already, and reads the phase from it.
	if eErr := onceEnded[locked.Phase]; eErr != nil {
		return m, false, eErr
	}
	m, err = addPlayerMarginalia(ctx, tx.Q, tx.Manager, &locked, &fresh, playerID, text)
	if err != nil {
		return m, false, err
	}
	return m, false, recordMove(ctx, tx.Q, playerID, key, m.ID)
}

// addMarginaliaPlain is AddMarginalia on any other asset: the claim, the count and the insert
// are one short transaction, and the news, the broadcast and the log line follow its commit,
// once, for the copy that inserted. asset is left as it was read under the lock.
func addMarginaliaPlain(
	ctx context.Context, s *db.Store, manager *hub.Manager, game *dbgen.Game,
	asset *dbgen.Asset, playerID int64, key *pgtype.UUID, text string,
) (m dbgen.Marginalium, repeat bool, err error) {
	err = s.InTx(ctx, func(q *dbgen.Queries) error {
		phase, pErr := lockGameForChange(ctx, q, asset.GameID)
		if pErr != nil {
			return pErr
		}
		rowID, rep, cErr := claimMove(ctx, q, playerID, key, moveKindMarginalia)
		if cErr != nil {
			return cErr
		}
		if rep {
			repeat = true
			m, cErr = repeatedMarginalia(ctx, q, rowID, asset.ID)
			return cErr
		}
		if eErr := onceEnded[phase]; eErr != nil {
			return eErr
		}
		locked, oErr := lockOwnedAsset(ctx, q, asset.ID, playerID)
		if oErr != nil {
			return oErr
		}
		*asset = locked
		var addErr error
		m, addErr = insertPlayerMarginalia(ctx, q, game, asset, text)
		if addErr != nil {
			return addErr
		}
		return recordMove(ctx, q, playerID, key, m.ID)
	})
	if err == nil && !repeat {
		announcePlayerMarginalia(ctx, s.Q, manager, game, asset, m, playerID)
	}
	return m, repeat, err
}

// repeatedMarginalia is the marginalia a repeated add made, as it is now. A key used on another
// asset is refused: the first copy's marginalia is somewhere else.
func repeatedMarginalia(ctx context.Context, q *dbgen.Queries, id, assetID int64) (dbgen.Marginalium, error) {
	m, err := q.GetMarginaliaByID(ctx, id)
	if err != nil {
		return dbgen.Marginalium{}, repeatedRow("marginalia", err)
	}
	if m.AssetID != assetID {
		return dbgen.Marginalium{}, httpErr(http.StatusConflict, "That request was already used for another asset.")
	}
	return m, nil
}

// updateMarginaliaText rewords the intact marginalia at pos, in one transaction: the game's
// row (ended.go), then the asset's lock, under which the note is found and written. A tear
// locks its asset first too, so the note can't be torn between the check and the write.
// asset is left as it was read under the lock.
func updateMarginaliaText(
	ctx context.Context, s *db.Store, asset *dbgen.Asset, playerID int64, pos int16, text string,
) (dbgen.Marginalium, error) {
	var updated dbgen.Marginalium
	err := s.InTx(ctx, func(q *dbgen.Queries) error {
		if err := holdGameOpen(ctx, q, asset.GameID, onceEnded); err != nil {
			return err
		}
		locked, err := lockOwnedAsset(ctx, q, asset.ID, playerID)
		if err != nil {
			return err
		}
		*asset = locked
		existing, err := q.ListMarginaliaByAsset(ctx, asset.ID)
		if err != nil {
			return lookupErr(ctx, err, http.StatusNotFound, "no marginalia at this position")
		}
		m := marginaliaByPosition(existing, pos)
		if m == nil {
			return httpErr(http.StatusNotFound, "no marginalia at this position")
		}
		if m.IsTorn {
			return httpErr(http.StatusConflict, "marginalia is already torn")
		}
		// The row as the write leaves it, title and all, is what goes out.
		updated, err = q.UpdateMarginaliaText(ctx, dbgen.UpdateMarginaliaTextParams{ID: m.ID, Text: text})
		if err != nil {
			return failedErr(ctx, "could not update marginalia", err)
		}
		return nil
	})
	return updated, err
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

		m, err := updateMarginaliaText(ctx, s, asset, player.ID, int16(pos), body.Text)
		if err != nil {
			respondHTTPErr(w, r, err)
			return
		}

		if h, ok := manager.Get(asset.GameID); ok {
			h.SendEvent(ctx, model.EventMarginaliaUpdated, model.MarginaliaPayload{
				AssetID:    asset.ID,
				Marginalia: m,
			})
		}
		if g, err := s.Q.GetGameByID(ctx, asset.GameID); err == nil {
			EmitMarginaliaEdited(ctx, s.Q, manager, asset.GameID, *asset, m, body.Text, player.ID, logRow(g))
		}

		respond(w, http.StatusOK, map[string]any{"marginalia": m})
	}
}
