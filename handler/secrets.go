package handler

import (
	"context"
	"net/http"

	"github.com/jackc/pgx/v5/pgtype"

	"uneasy/db"
	dbgen "uneasy/db/gen"
	"uneasy/hub"
	"uneasy/model"
)

// secrets.go — the one door every new Secret goes through.
//
// Owner ruling (2026-11-01): how many secrets an asset hides, and which asset
// holds them, is public; only the secret's text is hidden. So any secret, from
// any route, must (1) be stored, (2) broadcast secret.created so open pages
// bump the asset's count, and (3) post one log line naming the asset — never
// the text. Wiring those by hand per route is how routes came to skip the
// broadcast or invent their own wording.
//
// TestSecretsAreCreatedThroughTheHelper fails if a handler calls CreateSecret
// anywhere but here.

// secretNotice says where a new secret's log line is anchored.
type secretNotice struct {
	Row    *int16 // logRow(game), or the plan's row
	PlanID *int64 // anchors the line to a plan when one caused the secret
	// By words the log line when a Make Demands winner wrote the secret for the
	// preparer: By.Player is the character who "wrote" it, By.ChosenBy the typist
	// ("At bob's demand, alice wrote a secret on X"; demand_log.go). The zero value
	// means the author wrote it as themselves. It words the line only: the secret
	// row, the event's author_id and the system data all carry the typist, which is
	// the stored author (a stand-in's secret is theirs, and the preparer is granted
	// it: owner, 2026-12-06).
	By breaker
}

// createSecret stores a secret and nothing else. It exists for callers that
// store the secret in a transaction together with their own state (Spread
// Rumors' stash and hide-source, Liaise keep-secret): announcing before the
// commit would announce a secret a failed save then rolls back, and a retry
// would write it twice. Call announceSecret after the commit, or inside an InTx
// on its held Manager, which sends nothing until then.
// The plain write-secret route stores through writeSecretOnce.
func createSecret(
	ctx context.Context, q *dbgen.Queries, assetID, authorID int64, text string,
) (dbgen.Secret, error) {
	return q.CreateSecret(ctx, dbgen.CreateSecretParams{
		AssetID:  assetID,
		AuthorID: authorID,
		Text:     text,
	})
}

// announceSecret broadcasts secret.created (asset and author ids, no text) and
// posts the log line. authorID is the secret's stored author, never the seat or the
// character it was written for: the event says what the secret row says.
func announceSecret(
	ctx context.Context,
	q *dbgen.Queries,
	manager *hub.Manager,
	asset dbgen.Asset,
	authorID int64,
	n secretNotice,
) {
	broadcastEvent(ctx, manager, asset.GameID, model.EventSecretCreated, model.SecretCreatedPayload{
		AssetID:  asset.ID,
		AuthorID: authorID,
	})
	EmitSecretWritten(ctx, q, manager, asset, authorID, n)
}

// writeSecretOnce is the write-secret route's door: the player's request id is claimed and the
// secret stored in one transaction, and the broadcast and the log line follow the commit, once,
// for the copy that stored it. repeat is true when the id was already used (a second tap after a
// lost answer): the first copy's secret is answered with its text left out, since the page
// ignores the answer and a secret revised in between must not be read out of a retry.
func writeSecretOnce(
	ctx context.Context, s *db.Store, manager *hub.Manager, asset dbgen.Asset, authorID int64,
	key *pgtype.UUID, text string, n secretNotice,
) (secret dbgen.Secret, repeat bool, err error) {
	err = s.InTx(ctx, func(q *dbgen.Queries) error {
		// The game's row first, and the refusal after the claim: a repeat of a write that
		// landed before the end is still answered with that write (ended.go).
		phase, pErr := lockGameForChange(ctx, q, asset.GameID)
		if pErr != nil {
			return pErr
		}
		rowID, rep, cErr := claimMove(ctx, q, authorID, key, moveKindSecret)
		if cErr != nil {
			return cErr
		}
		if rep {
			repeat = true
			secret, cErr = repeatedSecret(ctx, q, rowID, asset.ID)
			return cErr
		}
		if eErr := onceEnded[phase]; eErr != nil {
			return eErr
		}
		if _, oErr := lockOwnedAsset(ctx, q, asset.ID, authorID); oErr != nil {
			return oErr
		}
		var wErr error
		secret, wErr = createSecret(ctx, q, asset.ID, authorID, text)
		if wErr != nil {
			return wErr
		}
		return recordMove(ctx, q, authorID, key, secret.ID)
	})
	if err == nil && !repeat {
		announceSecret(ctx, s.Q, manager, asset, authorID, n)
	}
	return secret, repeat, err
}

// repeatedSecret is the secret a repeated write made, with its text left out. A key used on
// another asset is refused.
func repeatedSecret(ctx context.Context, q *dbgen.Queries, id, assetID int64) (dbgen.Secret, error) {
	secret, err := q.GetSecretByID(ctx, id)
	if err != nil {
		return dbgen.Secret{}, repeatedRow("secret", err)
	}
	if secret.AssetID != assetID {
		return dbgen.Secret{}, httpErr(http.StatusConflict, "That request was already used for another asset.")
	}
	secret.Text = ""
	return secret, nil
}
