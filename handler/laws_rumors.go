package handler

// handler/laws_rumors.go — list and edit laws and rumors.
//
// Laws and rumors are long-form narrative text created by Propose Decree and
// Spread Rumors (plus Host Festivity's spread-rumor path). Once created, the
// authoring player may revise the text as the fiction develops. Anyone at
// the table can read them.
//
// "New" markers (migration 058). Every law and rumor carries a `rev` that is
// drawn again on each edit, and each player has two private markers, the highest
// rev of each list they have seen. An entry is new to a player when its rev is
// above their marker; chat does the same with scene_posts.id and
// players.last_read_post_id. The list endpoints and GET /state return the
// viewer's markers, PUT /tables/{id}/seen/{laws,rumors} moves them, and
// frontend/src/lib/lawsRumorsSeen.ts is the one place the comparison is made.
//
// Treaties (migration 061). The Laws tab also lists the table's agreed peace
// terms, and they count toward its "new" dot: an accepted war_peace_proposals
// row carries a rev drawn from the same sequence, compared with the same
// laws marker. They are read-only (no edit route exists), and public.
//
// Truths (migration 083). The Rumors tab also lists Seek Answers' truths (what was
// learned, declared truths, truthful answers) and Spread Propaganda's changes to
// society, and they count toward its "new" dot the same way, against the rumors
// marker. Those two plans alone write them; they are read-only and public.
//
// Hidden sources: the markers live in their own table, never on players (whose
// rows every player receives), and the rumor row stores no editor. The only
// thing a rumor's author or editor changes is their own marker row, which only
// they are ever sent. That catch-up is part of the create and edit statements
// themselves (CreateRumor, UpdateRumorText), so it is atomic with the write and
// cannot fail apart from it.
//
// Authorization for edits:
//   - Law:   the signatory (if set), else the origin plan's preparer.
//   - Rumor: the source player (if set), else the origin plan's preparer.
//     Rumors whose source was hidden (SourcePlayerID == nil) fall back to the
//     origin plan's preparer — the hidden author still drafts the text.

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"strconv"

	"github.com/go-chi/chi/v5"

	"uneasy/db"
	dbgen "uneasy/db/gen"
	"uneasy/hub"
	"uneasy/model"
)

// ── Laws ──────────────────────────────────────────────────────────────────────

// ListLaws handles GET /api/tables/{id}/laws. Treaties are listed with the
// laws: the Laws tab shows both, under one marker (migration 061).
func ListLaws(s *db.Store) http.HandlerFunc {
	return listRecordTab(s, "laws", s.Q.ListLaws, "treaties", s.Q.ListTreaties,
		func(m dbgen.GetLawsRumorsSeenRow) int64 { return m.LawsSeenRev })
}

// listRecordTab serves one Public Record tab: its own list under key, the list
// shown after it under extraKey, and the viewer's marker for the two together.
func listRecordTab[E, X any](
	s *db.Store,
	key string, list func(context.Context, int64) ([]E, error),
	extraKey string, extraList func(context.Context, int64) ([]X, error),
	seenRev func(dbgen.GetLawsRumorsSeenRow) int64,
) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		gameID, player, ok := parseGamePlayer(w, r, s.Q)
		if !ok {
			return
		}
		entries, err := list(r.Context(), gameID)
		if err != nil {
			respondInternalErr(w, r, "could not list "+key, err)
			return
		}
		extra, err := extraList(r.Context(), gameID)
		if err != nil {
			respondInternalErr(w, r, "could not list "+extraKey, err)
			return
		}
		seen, err := s.Q.GetLawsRumorsSeen(r.Context(), player.ID)
		if err != nil {
			respondInternalErr(w, r, "could not load "+key+" marker", err)
			return
		}
		respond(w, http.StatusOK, map[string]any{key: entries, extraKey: extra, "seen_rev": seenRev(seen)})
	}
}

// UpdateLaw handles PATCH /api/laws/{lawId}.
// Body: {"text": "...", "addendum"?: "..."}. The addendum field is optional;
// when omitted the existing value is preserved.
func UpdateLaw(s *db.Store, manager *hub.Manager) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		lawID, err := strconv.ParseInt(chi.URLParam(r, "lawId"), 10, 64)
		if err != nil {
			respondErr(w, http.StatusBadRequest, "invalid law id")
			return
		}
		ctx := r.Context()
		law, err := s.Q.GetLawByID(ctx, lawID)
		if err != nil {
			respondLookup(r.Context(), w, err, http.StatusNotFound, "law not found")
			return
		}
		player, ok := requirePlayerInGame(w, r, s.Q, law.GameID)
		if !ok {
			return
		}

		// Authorization: signatory, else origin plan's preparer.
		if !canEditLaw(ctx, s.Q, &law, player.ID) {
			respondErr(w, http.StatusForbidden, "only the signatory or plan preparer may edit this law")
			return
		}

		var body struct {
			Text     string  `json:"text"`
			Addendum *string `json:"addendum"`
		}
		if err = json.NewDecoder(r.Body).Decode(&body); err != nil {
			respondErr(w, http.StatusBadRequest, "invalid JSON")
			return
		}
		text, ok := textField(w, "text", body.Text, maxLongTextLen)
		if !ok {
			return
		}
		body.Text = text
		if body.Text == "" {
			respondErr(w, http.StatusBadRequest, "text is required")
			return
		}

		// Preserve existing addendum when the field is absent.
		addendum := law.Addendum
		if body.Addendum != nil {
			addendumText, ok := textField(w, "addendum", *body.Addendum, maxLongTextLen)
			if !ok {
				return
			}
			if addendumText == "" {
				addendum = nil
			} else {
				addendum = &addendumText
			}
		}

		var updated dbgen.Law
		err = s.InTx(ctx, func(q *dbgen.Queries) error {
			if err := holdGameOpen(ctx, q, law.GameID, onceEnded); err != nil {
				return err
			}
			var err error
			updated, err = q.UpdateLawText(ctx, dbgen.UpdateLawTextParams{
				ID:       lawID,
				Text:     body.Text,
				Addendum: addendum,
				EditorID: &player.ID,
			})
			if err != nil {
				return failedErr(ctx, "could not update law", err)
			}
			return nil
		})
		if err != nil {
			respondHTTPErr(w, r, err)
			return
		}
		if h, ok := manager.Get(law.GameID); ok {
			h.SendEvent(ctx, model.EventLawUpdated, model.LawUpdatedPayload{Law: updated})
		}
		EmitSystemPost(ctx, s.Q, manager, law.GameID, "law.edited",
			model.SeverityTrace,
			fmt.Sprintf("%s edited a law to %s", playerDisplayName(ctx, s.Q, player.ID), curlyQuote(updated.Text)),
			nil, nil, nil,
			map[string]any{"law_id": updated.ID, "editor_id": player.ID})
		respond(w, http.StatusOK, map[string]any{"law": updated})
	}
}

func canEditLaw(ctx context.Context, q *dbgen.Queries, law *dbgen.Law, playerID int64) bool {
	if law.SignatoryID != nil && *law.SignatoryID == playerID {
		return true
	}
	if law.OriginPlanID != nil {
		if plan, err := q.GetPlanByID(ctx, *law.OriginPlanID); err == nil && plan.PreparerID == playerID {
			return true
		}
	}
	return false
}

// ── Rumors ────────────────────────────────────────────────────────────────────

// ListRumors handles GET /api/tables/{id}/rumors. Truths are listed with the
// rumors: the Rumors tab shows both, under one marker (migration 083).
func ListRumors(s *db.Store) http.HandlerFunc {
	return listRecordTab(s, "rumors", s.Q.ListRumors, "truths", s.Q.ListTruths,
		func(m dbgen.GetLawsRumorsSeenRow) int64 { return m.RumorsSeenRev })
}

// UpdateRumor handles PATCH /api/rumors/{rumorId}.
// Body: {"text": "..."}.
func UpdateRumor(s *db.Store, manager *hub.Manager) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		rumorID, err := strconv.ParseInt(chi.URLParam(r, "rumorId"), 10, 64)
		if err != nil {
			respondErr(w, http.StatusBadRequest, "invalid rumor id")
			return
		}
		ctx := r.Context()
		rumor, err := s.Q.GetRumorByID(ctx, rumorID)
		if err != nil {
			respondLookup(r.Context(), w, err, http.StatusNotFound, "rumor not found")
			return
		}
		player, ok := requirePlayerInGame(w, r, s.Q, rumor.GameID)
		if !ok {
			return
		}

		if !canEditRumor(ctx, s.Q, &rumor, player.ID) {
			respondErr(w, http.StatusForbidden, "only the source player or plan preparer may edit this rumor")
			return
		}

		var body struct {
			Text string `json:"text"`
		}
		if err = json.NewDecoder(r.Body).Decode(&body); err != nil || body.Text == "" {
			respondErr(w, http.StatusBadRequest, "text is required")
			return
		}
		text, ok := textField(w, "text", body.Text, maxLongTextLen)
		if !ok {
			return
		}
		body.Text = text
		if body.Text == "" {
			respondErr(w, http.StatusBadRequest, "text is required")
			return
		}

		var updated dbgen.Rumor
		err = s.InTx(ctx, func(q *dbgen.Queries) error {
			if err := holdGameOpen(ctx, q, rumor.GameID, onceEnded); err != nil {
				return err
			}
			var err error
			updated, err = q.UpdateRumorText(ctx, dbgen.UpdateRumorTextParams{
				ID:       rumorID,
				Text:     body.Text,
				EditorID: &player.ID,
			})
			if err != nil {
				return failedErr(ctx, "could not update rumor", err)
			}
			return nil
		})
		if err != nil {
			respondHTTPErr(w, r, err)
			return
		}
		if h, ok := manager.Get(rumor.GameID); ok {
			h.SendEvent(ctx, model.EventRumorUpdated, model.RumorUpdatedPayload{Rumor: updated})
		}
		EmitSystemPost(ctx, s.Q, manager, rumor.GameID, "rumor.edited",
			model.SeverityTrace,
			fmt.Sprintf("%s edited a rumor to %s", playerDisplayName(ctx, s.Q, player.ID), curlyQuote(updated.Text)),
			nil, nil, nil,
			map[string]any{"rumor_id": updated.ID, "editor_id": player.ID})
		respond(w, http.StatusOK, map[string]any{"rumor": updated})
	}
}

func canEditRumor(ctx context.Context, q *dbgen.Queries, rumor *dbgen.Rumor, playerID int64) bool {
	if rumor.SourcePlayerID != nil && *rumor.SourcePlayerID == playerID {
		return true
	}
	if rumor.OriginPlanID != nil {
		if plan, err := q.GetPlanByID(ctx, *rumor.OriginPlanID); err == nil && plan.PreparerID == playerID {
			return true
		}
	}
	return false
}

// ── "New" markers ─────────────────────────────────────────────────────────────

// MarkLawsSeen handles PUT /api/tables/{id}/seen/laws.
// Body: {"seen_rev": N}, the highest law or treaty rev the client has shown the
// player. Returns {"seen_rev": stored}. Monotonic and clamped to the game's newest
// law or treaty
// (see MarkLawsSeen in db/queries/laws_rumors.sql), private to the caller, and
// with no WebSocket broadcast, like the chat read marker it mirrors.
func MarkLawsSeen(s *db.Store) http.HandlerFunc {
	return markSeen(s, func(ctx context.Context, q *dbgen.Queries, gameID, playerID, rev int64) (int64, error) {
		return q.MarkLawsSeen(ctx, dbgen.MarkLawsSeenParams{PlayerID: playerID, RequestedRev: rev, GameID: gameID})
	})
}

// MarkRumorsSeen handles PUT /api/tables/{id}/seen/rumors. See MarkLawsSeen;
// it is clamped to the game's newest rumor or truth.
func MarkRumorsSeen(s *db.Store) http.HandlerFunc {
	return markSeen(s, func(ctx context.Context, q *dbgen.Queries, gameID, playerID, rev int64) (int64, error) {
		return q.MarkRumorsSeen(ctx, dbgen.MarkRumorsSeenParams{PlayerID: playerID, RequestedRev: rev, GameID: gameID})
	})
}

func markSeen(
	s *db.Store,
	mark func(ctx context.Context, q *dbgen.Queries, gameID, playerID, rev int64) (int64, error),
) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		gameID, player, ok := parseGamePlayer(w, r, s.Q)
		if !ok {
			return
		}
		var body struct {
			SeenRev int64 `json:"seen_rev"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			respondErr(w, http.StatusBadRequest, "invalid JSON")
			return
		}
		if body.SeenRev < 0 {
			respondErr(w, http.StatusBadRequest, "seen_rev must be non-negative")
			return
		}
		stored, err := mark(r.Context(), s.Q, gameID, player.ID, body.SeenRev)
		if err != nil {
			respondInternalErr(w, r, "could not update seen marker", err)
			return
		}
		respond(w, http.StatusOK, map[string]any{"seen_rev": stored})
	}
}
