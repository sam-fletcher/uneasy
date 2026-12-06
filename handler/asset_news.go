package handler

// asset_news.go — the blue "new" dot on changed assets (owner, 2026-12-05; the
// private DECISIONS file, Screen anatomy, "The blue dot on changed assets").
//
// A change to an asset is recorded as one asset_news row (migration 069) where
// it happens, and each player's client asks for the changes it hasn't looked at.
// Four kinds light the dot:
//
//	arrived         an asset newly in a retinue: created, taken, introduced
//	note_added      a marginalia added
//	note_torn       a marginalia torn, the tear that destroys the asset included
//	secret_learned  a secret the player can newly read (a take, a tear, Seek
//	                Answers, Liaise's share, Spread Rumors' hidden source)
//
// Not edits or renames, and never the player's own change ("what you write or
// edit yourself is never new to you"). A secret nobody new can read lights
// nothing, so writing one records nothing here.
//
// Where each kind is recorded:
//   - secret_learned: inside the two secret-visibility queries themselves
//     (AddSecretVisibility, GrantSecretVisibilityForAsset), one row per secret the
//     grant really let the player read for the first time. Every route grants
//     through those two, so none can forget the dot. The one exception is a secret
//     whose author on record is its reader, because someone else typed it (Liaise's
//     keep-secret under a Make Demands stand-in): the grants skip an author, so that
//     route records the row itself, with recordSecretLearned.
//   - the other three: recordAssetNews, below, called beside each raw write
//     (CreateAsset, CreateMarginalia, TearMarginalia, TransferAsset, ...).
//     TestAssetWritesRecordNews fails a handler file that makes one of those
//     writes and never records news.
//
// WHOSE CHANGE. Never who clicked: the same event must light the same dots
// whichever player's Ready (or a timer) resolved it. So each caller names the
// actor from the change itself:
//   - a new asset: its creator (CreatorID). What you write yourself is never new
//     to you, so a peer a Make Demands winner writes for the preparer is news to
//     the preparer, and one the preparer wrote is not.
//   - a note added: its writer. A Shake-Up title: the spender.
//   - a tear: its breaker (torn_by).
//   - an asset arriving by a take (any plan's take, a war seizure, a trade, a
//     gift): no actor. It is news to everyone, the receiver included even when
//     their own click resolved it: a take is not something you write, and the
//     ruling's own example is the chip lit after you take an asset and learn its
//     secret.
//
// Before the Main Event nothing is recorded (the query checks the phase): every
// asset and note made in the Prologue would otherwise light every card at the
// start of the Main Event.
//
// Hidden information: a player's news is selected by their own id and never sent
// to anyone else, the actor is never sent at all, and a learned secret is news
// to its learner only. A secret is named by id; its text never enters the table.

import (
	"context"
	"encoding/json"
	"net/http"
	"strconv"

	"github.com/go-chi/chi/v5"

	"uneasy/db"
	dbgen "uneasy/db/gen"
)

// The asset_news kinds (migration 069's CHECK).
const (
	newsArrived       = "arrived"
	newsNoteAdded     = "note_added"
	newsNoteTorn      = "note_torn"
	newsSecretLearned = "secret_learned"
)

// recordAssetNews records one change to an asset for the blue dot. marginaliaID
// is the note that changed (nil for an arrival, and for the break that destroys
// a blank asset). actorID is whose change it is (WHOSE CHANGE, above); nil makes
// it news to everyone.
// Recording nothing outside the Main Event and the Shake-Up is the query's job.
//
// Call it with the same q as the write it records, so the two commit together.
func recordAssetNews(
	ctx context.Context, q *dbgen.Queries, assetID int64, kind string, marginaliaID, actorID *int64,
) error {
	return q.RecordAssetNews(ctx, dbgen.RecordAssetNewsParams{
		AssetID:      assetID,
		Kind:         kind,
		MarginaliaID: marginaliaID,
		ActorID:      actorID,
	})
}

// recordSecretLearned records that player has a secret they can read but did not
// write: news to them alone (for_player_id), once however often it is called.
// Only for a secret already authored by player (or otherwise already readable by
// them), which the visibility queries therefore skip: Liaise's keep-secret, when a
// Make Demands winner types the preparer's seat's secret. Any other grant goes
// through the visibility queries, which record this themselves.
// Recording nothing outside the Main Event and the Shake-Up is the query's job.
//
// Call it with the same q as the secret's creation, so the two commit together.
func recordSecretLearned(ctx context.Context, q *dbgen.Queries, secretID, playerID int64) error {
	return q.RecordSecretLearned(ctx, dbgen.RecordSecretLearnedParams{SecretID: secretID, PlayerID: playerID})
}

// GetAssetNews handles GET /api/tables/{id}/seen/assets.
//
// Returns the caller's unseen asset changes and their chip markers:
//
//	{"news": [{"id", "asset_id", "kind", "marginalia_id", "secret_id"}, ...],
//	 "retinues": {"<owner player id>": <newest change seen when last opened>}}
//
// The client draws every layer from these: a card's marks and lines from its
// news, and a chip's dot when a card its retinue now holds has news newer than
// the chip's marker. Like GET /seen it is private to the caller and pushed to
// nobody: a page asks again when its window comes back, and after a WebSocket
// event that changes an asset.
func GetAssetNews(s *db.Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		gameID, player, ok := parseGamePlayer(w, r, s.Q)
		if !ok {
			return
		}
		ctx := r.Context()
		news, err := s.Q.ListUnseenAssetNews(ctx, dbgen.ListUnseenAssetNewsParams{GameID: gameID, ViewerID: player.ID})
		if err != nil {
			respondInternalErr(w, r, "could not read asset news", err)
			return
		}
		seen, err := s.Q.ListRetinueSeen(ctx, player.ID)
		if err != nil {
			respondInternalErr(w, r, "could not read retinue markers", err)
			return
		}
		retinues := make(map[string]int64, len(seen))
		for _, row := range seen {
			retinues[strconv.FormatInt(row.OwnerID, 10)] = row.SeenNewsID
		}
		respond(w, http.StatusOK, map[string]any{"news": news, "retinues": retinues})
	}
}

// MarkAssetSeen handles PUT /api/tables/{id}/seen/assets/{assetId}.
// Body: {"seen_id": N}, the newest change the card was showing when the player
// opened it. Answers 204 with no body: the stored value would say how far the
// clamp reached. Monotonic and clamped to the card's newest change the caller
// could be shown (the query), private to the caller, no broadcast.
func MarkAssetSeen(s *db.Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		gameID, player, ok := parseGamePlayer(w, r, s.Q)
		if !ok {
			return
		}
		assetID, err := strconv.ParseInt(chi.URLParam(r, "assetId"), 10, 64)
		if err != nil {
			respondErr(w, http.StatusBadRequest, "invalid asset id")
			return
		}
		seenID, ok := decodeSeenID(w, r)
		if !ok {
			return
		}
		ctx := r.Context()
		asset, err := s.Q.GetAssetByID(ctx, assetID)
		if err != nil || asset.GameID != gameID {
			respondErr(w, http.StatusNotFound, "asset not found")
			return
		}
		if err := s.Q.MarkAssetSeen(ctx, dbgen.MarkAssetSeenParams{
			PlayerID: player.ID, AssetID: assetID, RequestedID: seenID,
		}); err != nil {
			respondInternalErr(w, r, "could not update seen marker", err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}
}

// MarkRetinueSeen handles PUT /api/tables/{id}/seen/retinues/{playerId}.
// Body: {"seen_id": N}, the newest change the client knew of in that retinue
// when the player opened it. Answers 204, like MarkAssetSeen. Clears the chip's
// dot, never a card's. Monotonic, clamped to the game's newest change the caller
// could be shown, private.
func MarkRetinueSeen(s *db.Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		gameID, player, ok := parseGamePlayer(w, r, s.Q)
		if !ok {
			return
		}
		ownerID, err := strconv.ParseInt(chi.URLParam(r, "playerId"), 10, 64)
		if err != nil {
			respondErr(w, http.StatusBadRequest, "invalid player id")
			return
		}
		seenID, ok := decodeSeenID(w, r)
		if !ok {
			return
		}
		ctx := r.Context()
		owner, err := s.Q.GetPlayerByID(ctx, ownerID)
		if err != nil || owner.GameID != gameID {
			respondErr(w, http.StatusNotFound, "player not found")
			return
		}
		if err := s.Q.MarkRetinueSeen(ctx, dbgen.MarkRetinueSeenParams{
			PlayerID: player.ID, OwnerID: ownerID, GameID: gameID, RequestedID: seenID,
		}); err != nil {
			respondInternalErr(w, r, "could not update seen marker", err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}
}

func decodeSeenID(w http.ResponseWriter, r *http.Request) (int64, bool) {
	var body struct {
		SeenID int64 `json:"seen_id"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		respondErr(w, http.StatusBadRequest, "invalid JSON")
		return 0, false
	}
	if body.SeenID < 0 {
		respondErr(w, http.StatusBadRequest, "seen_id must be non-negative")
		return 0, false
	}
	return body.SeenID, true
}
