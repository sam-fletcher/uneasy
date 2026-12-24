package handler

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strconv"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"

	"uneasy/db"
	dbgen "uneasy/db/gen"
	"uneasy/hub"
	"uneasy/model"
)

// ── Secrets handlers ──────────────────────────────────────────────────────────

// WriteSecret handles POST /api/assets/{assetId}/secrets.
//
// Only the asset owner can write a secret on its underside (per the rules:
// "choose one of your assets that's helping you keep the secret"). Visibility
// follows a snapshot model — see SECRETS_RULES.md.
// Body: { text }
//
// A request that carries an Idempotency-Key lands once (move_requests.go). A repeat of a write
// that landed answers 200 with the secret's id and asset but NO text: the page ignores the
// answer, and a secret revised since the first copy must not be read out of a retry.
func WriteSecret(s *db.Store, manager *hub.Manager) http.HandlerFunc {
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
		text, ok := textField(w, "text", body.Text, maxNarrativeLen)
		if !ok {
			return
		}
		body.Text = text
		if body.Text == "" {
			respondErr(w, http.StatusBadRequest, "text is required")
			return
		}

		ctx := r.Context()
		var row *int16
		if g, err := s.Q.GetGameByID(ctx, asset.GameID); err == nil {
			row = logRow(g)
		}
		secret, repeat, err := writeSecretOnce(
			ctx,
			s,
			manager,
			*asset,
			player.ID,
			key,
			body.Text,
			secretNotice{Row: row},
		)
		if err != nil {
			respondHTTPErr(w, r, err)
			return
		}
		if repeat {
			respond(w, http.StatusOK, map[string]any{"secret": secret})
			return
		}

		respond(w, http.StatusCreated, map[string]any{"secret": secret})
	}
}

// ReviseSecret handles PUT /api/assets/{assetId}/secrets/{secretId}.
//
// Owner ruling (2026-12-12): a secret can be revised only by its writer, while
// they still own the asset, while no other player can read it, while the game is
// still on the row it was written on, and before the game ends. A writer who no
// longer owns the asset gets the owner refusal a note edit does; anything else
// that has lapsed is a 409 with one of two lines (secretLocked).
//
// Unlike a marginalia edit, the new text goes nowhere but the row: the event
// names only the asset (readers refetch) and the log line never quotes it.
// Body: { text }
func ReviseSecret(s *db.Store, manager *hub.Manager) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		asset, player, ok := requireAssetOwner(w, r, s.Q)
		if !ok {
			return
		}
		secretID, err := strconv.ParseInt(chi.URLParam(r, "secretId"), 10, 64)
		if err != nil {
			respondErr(w, http.StatusBadRequest, "invalid secret id")
			return
		}

		var body struct {
			Text string `json:"text"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			respondErr(w, http.StatusBadRequest, "invalid JSON")
			return
		}
		text, ok := textField(w, "text", body.Text, maxNarrativeLen)
		if !ok {
			return
		}
		if text == "" {
			respondErr(w, http.StatusBadRequest, "text is required")
			return
		}

		ctx := r.Context()
		revised, changed, err := reviseSecret(ctx, s, *asset, secretID, player.ID, text)
		if err != nil {
			respondHTTPErr(w, r, err)
			return
		}

		// Saving the words as they were changes nothing, so it tells nobody.
		if changed {
			broadcastEvent(ctx, manager, asset.GameID, model.EventSecretRevised,
				model.SecretRevisedPayload{AssetID: asset.ID})
			if g, err := s.Q.GetGameByID(ctx, asset.GameID); err == nil {
				EmitSecretRevised(ctx, s.Q, manager, *asset, player.ID, logRow(g))
			}
		}

		respond(w, http.StatusOK, map[string]any{"secret": revised})
	}
}

// reviseSecret replaces a secret's text if its writer may still revise it, and
// reports whether the text changed. The conditions are the UPDATE's own WHERE
// (ReviseSecret); the row is locked first so that a grant still in a plan's
// uncommitted transaction is waited for, not missed (LockSecretOnAsset).
//
// The game's row is locked ahead of it (ended.go), so a revision sent as the game
// ends is judged after the end. The refusal stays the view's: it says why this
// secret is locked.
func reviseSecret(
	ctx context.Context, s *db.Store, asset dbgen.Asset, secretID, playerID int64, text string,
) (dbgen.Secret, bool, error) {
	var revised dbgen.Secret
	var changed bool
	err := s.InTx(ctx, func(q *dbgen.Queries) error {
		if _, pErr := lockGameForChange(ctx, q, asset.GameID); pErr != nil {
			return pErr
		}
		old, err := q.LockSecretOnAsset(ctx, dbgen.LockSecretOnAssetParams{ID: secretID, AssetID: asset.ID})
		if errors.Is(err, pgx.ErrNoRows) {
			return httpErr(http.StatusNotFound, "secret not found")
		}
		if err != nil {
			return fmt.Errorf("lock secret: %w", err)
		}
		if old.AuthorID != playerID {
			return httpErr(http.StatusForbidden, "only the player who wrote a secret can revise it")
		}
		revised, err = q.ReviseSecret(ctx, dbgen.ReviseSecretParams{ID: secretID, AuthorID: playerID, Text: text})
		if errors.Is(err, pgx.ErrNoRows) {
			return secretLocked(ctx, q, old.ID)
		}
		if err != nil {
			return fmt.Errorf("revise secret: %w", err)
		}
		changed = old.Text != text
		return nil
	})
	return revised, changed, err
}

// secretLocked words the refusal for a writer whose secret ReviseSecret would not
// take. Two lines only, each naming the rule itself, so a player who learns the
// rule once can apply it everywhere (owner, 2026-12-13): someone else has learned
// it, or its window has closed, however it closed (a later row, the Shake-Up, the
// game's end, no row recorded). It only explains; revisable_secrets decides.
// Saying that someone has learned it leaks nothing, since every grant is already
// broadcast with who and which asset.
func secretLocked(ctx context.Context, q *dbgen.Queries, secretID int64) error {
	learned, err := q.SecretHasOtherReaders(ctx, secretID)
	if err != nil {
		return fmt.Errorf("check secret readers: %w", err)
	}
	if learned {
		return httpErr(http.StatusConflict, "Someone has learned this secret, so it can no longer be revised.")
	}
	return httpErr(http.StatusConflict, "A new row has started, so this secret can no longer be revised.")
}

// revisionWindowEnd names what closes the window on a secret written on a row:
// the next row, or after the last one the Shake-Up (owner, 2026-12-12; the rule
// itself is revisable_secrets).
func revisionWindowEnd(writtenRow int16) string {
	if writtenRow >= publicRecordRowCount {
		return "the Shake-Up"
	}
	return fmt.Sprintf("Row %d", writtenRow+1)
}

// secretRevisableUntil is that for a secret written now, for the write field's
// "You can revise it until … begins.": the lobby's and the Prologue's count as
// row 1. Nil when no line is due: in the Shake-Up, where the game's end is the
// only limit, and once the game is over.
func secretRevisableUntil(phase model.GamePhase, currentRow int16) *string {
	if phase == model.PhaseShakeUp || phase == model.PhaseEnded {
		return nil
	}
	return new(revisionWindowEnd(max(currentRow, 1)))
}

// GetSecrets handles GET /api/assets/{assetId}/secrets.
//
// Returns secrets the caller is allowed to see: those they authored, or those
// they've been explicitly granted visibility on.
func GetSecrets(s *db.Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		asset, player, ok := requireAssetAccess(w, r, s.Q)
		if !ok {
			return
		}

		secrets, err := s.Q.ListVisibleSecrets(r.Context(), dbgen.ListVisibleSecretsParams{
			AssetID:  asset.ID,
			PlayerID: player.ID,
		})
		if err != nil {
			respondInternalErr(w, r, "could not load secrets", err)
			return
		}
		if secrets == nil {
			secrets = []dbgen.ListVisibleSecretsRow{}
		}

		respond(w, http.StatusOK, map[string]any{"secrets": secrets})
	}
}

// ListVisibleSecretsForGame handles GET /api/tables/{id}/secrets/visible.
//
// Returns every secret in the game that the caller can see. Used by the
// retinue UI to display per-asset secret counts without N requests.
func ListVisibleSecretsForGame(s *db.Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		gameID, player, ok := parseGamePlayer(w, r, s.Q)
		if !ok {
			return
		}

		secrets, err := s.Q.ListVisibleSecretsByGame(r.Context(), dbgen.ListVisibleSecretsByGameParams{
			GameID:   gameID,
			PlayerID: player.ID,
		})
		if err != nil {
			respondInternalErr(w, r, "could not load secrets", err)
			return
		}
		if secrets == nil {
			secrets = []dbgen.ListVisibleSecretsByGameRow{}
		}

		respond(w, http.StatusOK, map[string]any{"secrets": secrets})
	}
}
