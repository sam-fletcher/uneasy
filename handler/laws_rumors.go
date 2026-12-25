package handler

// handler/laws_rumors.go — list and edit laws, rumors and truths.
//
// Laws and rumors are long-form narrative text created by Propose Decree and
// Spread Rumors (plus Host Festivity's spread-rumor path and the Prologue).
// Anyone at the table can read them.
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
// marker. Those two plans alone write them; they are public.
//
// Editing (owner, 2026-12-25: RULINGS, Turns, scenes and the record). A law, a
// rumor or a truth can be edited only by whoever typed it, until the next row
// begins; a treaty never. A law has two typers, one for its text and one for its
// addendum. The rule is the record_edit_rights view (migration 090): an edit is
// decided on it, its UPDATE carries it, and a player's `record_editable` ids are
// read from it. A truth's question isn't editable.
//
// Hidden sources: the markers live in their own table, never on players (whose
// rows every player receives), and who typed an entry is never serialized (see
// sqlc.yaml). A player learns only what they themselves may edit. The log names
// a rumor's editor only when they are its public source.

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"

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
// Body: {"text"?: "...", "addendum"?: "..."}. A field left out (or null) is not
// sent; an empty addendum clears it, which is refused for a decree that has one.
// The text and the
// addendum have their own typers (see writableLawParts), so a part the player may
// not edit is ignored while it matches the law, and refuses the whole save when
// it doesn't.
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
		sent, ok := decodeLawEdit(w, r)
		if !ok {
			return
		}

		var updated dbgen.Law
		err = s.InTx(ctx, func(q *dbgen.Queries) error {
			updated, err = editLaw(ctx, q, law.GameID, lawID, player.ID, sent)
			return err
		})
		if err != nil {
			respondHTTPErr(w, r, err)
			return
		}
		if h, ok := manager.Get(law.GameID); ok {
			h.SendEvent(ctx, model.EventLawUpdated, model.LawUpdatedPayload{Law: updated})
		}
		// The addendum is quoted too: it may be all that changed.
		words := updated.Text
		if updated.Addendum != nil {
			words += " " + *updated.Addendum
		}
		EmitSystemPost(ctx, s.Q, manager, law.GameID, "law.edited",
			model.SeverityTrace,
			fmt.Sprintf("%s edited a law to %s", playerDisplayName(ctx, s.Q, player.ID), curlyQuote(words)),
			nil, nil, nil,
			map[string]any{"law_id": updated.ID, "editor_id": player.ID})
		respond(w, http.StatusOK, map[string]any{"law": updated})
	}
}

// lawEdit is a law save's two parts, trimmed; nil is a part that wasn't sent.
type lawEdit struct {
	Text     *string `json:"text"`
	Addendum *string `json:"addendum"`
}

func decodeLawEdit(w http.ResponseWriter, r *http.Request) (lawEdit, bool) {
	var body lawEdit
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		respondErr(w, http.StatusBadRequest, "invalid JSON")
		return body, false
	}
	if body.Text == nil && body.Addendum == nil {
		respondErr(w, http.StatusBadRequest, "text is required")
		return body, false
	}
	if body.Text != nil {
		text, ok := textField(w, "text", *body.Text, maxLongTextLen)
		if !ok {
			return body, false
		}
		if text == "" {
			respondErr(w, http.StatusBadRequest, "text is required")
			return body, false
		}
		body.Text = &text
	}
	if body.Addendum != nil {
		addendum, ok := textField(w, "addendum", *body.Addendum, maxLongTextLen)
		if !ok {
			return body, false
		}
		body.Addendum = &addendum
	}
	return body, true
}

// editLaw is the save, in its transaction. The locks, in order: the game's row
// (holdGameOpen, which holds off the row advance), then the law's, so the two
// typers of one law run one after the other; then the marker.
func editLaw(ctx context.Context, q *dbgen.Queries, gameID, lawID, playerID int64, sent lawEdit) (dbgen.Law, error) {
	var none dbgen.Law
	if err := holdGameOpen(ctx, q, gameID, onceEnded); err != nil {
		return none, err
	}
	law, err := q.LockLaw(ctx, lawID)
	if err != nil {
		return none, failedErr(ctx, "could not lock the law", err)
	}
	may, err := entryRights(ctx, q, "law", lawID, playerID, partLawText, partLawAddendum)
	if err != nil {
		return none, err
	}
	write, err := writableLawParts(law, may, sent)
	if err != nil {
		return none, err
	}
	write.ID, write.EditorID = lawID, playerID
	updated, err := q.UpdateLawText(ctx, write)
	if errors.Is(err, pgx.ErrNoRows) {
		return none, rowClosedErr("law")
	}
	if err != nil {
		return none, failedErr(ctx, "could not update law", err)
	}
	if err := q.AckLawEdit(ctx, dbgen.AckLawEditParams{
		Rev: updated.Rev, EditorID: playerID, GameID: gameID, LawID: lawID,
	}); err != nil {
		return none, failedErr(ctx, "could not update law", err)
	}
	return updated, nil
}

// writableLawParts picks what a save writes: each part sent that the player may
// edit. A part they may not edit is left alone when it says what the law already
// says (an old tab sends both), and refuses the save when it says something else.
func writableLawParts(law dbgen.Law, may map[string]bool, sent lawEdit) (dbgen.UpdateLawTextParams, error) {
	var write dbgen.UpdateLawTextParams
	onlyAddendum := httpErr(http.StatusForbidden,
		"You can edit only this law's addendum. Reload the page to see its latest text.")
	onlyText := httpErr(http.StatusForbidden,
		"You can edit only this law's text. Reload the page to see its latest addendum.")

	if sent.Text != nil {
		switch {
		case may[partLawText]:
			write.Text = sent.Text
		case *sent.Text != strings.TrimSpace(law.Text):
			return write, onlyAddendum
		}
	}
	if sent.Addendum != nil {
		stored := ""
		if law.Addendum != nil {
			stored = strings.TrimSpace(*law.Addendum)
		}
		switch {
		case may[partLawAddendum]:
			// A decree goes into effect with its signatory's addendum (RULINGS,
			// Propose Decree), so an edit can reword it and not remove it. A
			// Prologue law (no plan) never needed one.
			if *sent.Addendum == "" && stored != "" && law.OriginPlanID != nil {
				return write, httpErr(http.StatusBadRequest, "A decree's addendum can't be left blank.")
			}
			write.SetAddendum = true
			if *sent.Addendum != "" {
				write.Addendum = sent.Addendum
			}
		case *sent.Addendum != stored:
			return write, onlyText
		}
	}
	if write.Text == nil && !write.SetAddendum {
		if may[partLawText] {
			return write, onlyText
		}
		return write, onlyAddendum
	}
	return write, nil
}

// The parts record_edit_rights knows.
const (
	partLawText     = "law_text"
	partLawAddendum = "law_addendum"
	partRumor       = "rumor"
	partTruth       = "truth"
)

// entryRights is which of an entry's parts the player may edit now, refusing one
// who may edit none. A row that is past is refused first, since it is past for
// everyone: who typed an entry from before migration 090 is not known. what names
// the entry in the refusal.
func entryRights(
	ctx context.Context, q *dbgen.Queries, what string, entryID, playerID int64, parts ...string,
) (map[string]bool, error) {
	rows, err := q.ListEntryEditRights(ctx, dbgen.ListEntryEditRightsParams{EntryID: entryID, Parts: parts})
	if err != nil {
		return nil, failedErr(ctx, "could not check who may edit this", err)
	}
	if len(rows) == 0 {
		return nil, rowClosedErr(what)
	}
	may := map[string]bool{}
	for _, row := range rows {
		if row.PlayerID != nil && *row.PlayerID == playerID {
			may[row.Part] = true
		}
	}
	if len(may) == 0 {
		return nil, httpErr(http.StatusForbidden, "Only whoever wrote this "+what+" can change it.")
	}
	return may, nil
}

// rowClosedErr refuses a save that came after the entry's row, the Shake-Up
// included (it counts as a row of its own).
func rowClosedErr(what string) error {
	return httpErr(http.StatusConflict, "A new row has started, so this "+what+" can no longer be changed.")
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
		text, ok := decodeEditText(w, r)
		if !ok {
			return
		}

		var updated dbgen.Rumor
		err = s.InTx(ctx, func(q *dbgen.Queries) error {
			updated, err = editEntry(ctx, q, rumor.GameID, player.ID, recordEntry{
				what: "rumor", part: partRumor, id: rumorID, rumorID: &rumorID,
			}, func() (dbgen.Rumor, int64, error) {
				row, err := q.UpdateRumorText(ctx, dbgen.UpdateRumorTextParams{
					ID: rumorID, Text: text, EditorID: player.ID,
				})
				return row, row.Rev, err
			})
			return err
		})
		if err != nil {
			respondHTTPErr(w, r, err)
			return
		}
		if h, ok := manager.Get(rumor.GameID); ok {
			h.SendEvent(ctx, model.EventRumorUpdated, model.RumorUpdatedPayload{Rumor: updated})
		}
		// A rumor's editor is whoever typed it, which a hidden source keeps off the
		// record and a festivity's mar rumor never says. So the line, and its data,
		// name them only when they are the rumor's public source.
		line := "A rumor was edited to " + curlyQuote(updated.Text)
		data := map[string]any{"rumor_id": updated.ID}
		if updated.SourcePlayerID != nil && *updated.SourcePlayerID == player.ID {
			line = fmt.Sprintf("%s edited a rumor to %s",
				playerDisplayName(ctx, s.Q, player.ID), curlyQuote(updated.Text))
			data["editor_id"] = player.ID
		}
		EmitSystemPost(ctx, s.Q, manager, rumor.GameID, "rumor.edited",
			model.SeverityTrace, line, nil, nil, nil, data)
		respond(w, http.StatusOK, map[string]any{"rumor": updated})
	}
}

// ── Truths ────────────────────────────────────────────────────────────────────

// UpdateTruth handles PATCH /api/truths/{truthId}.
// Body: {"text": "..."}.
func UpdateTruth(s *db.Store, manager *hub.Manager) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		truthID, err := strconv.ParseInt(chi.URLParam(r, "truthId"), 10, 64)
		if err != nil {
			respondErr(w, http.StatusBadRequest, "invalid truth id")
			return
		}
		ctx := r.Context()
		truth, err := s.Q.GetTruthByID(ctx, truthID)
		if err != nil {
			respondLookup(r.Context(), w, err, http.StatusNotFound, "truth not found")
			return
		}
		player, ok := requirePlayerInGame(w, r, s.Q, truth.GameID)
		if !ok {
			return
		}
		text, ok := decodeEditText(w, r)
		if !ok {
			return
		}

		var updated dbgen.Truth
		err = s.InTx(ctx, func(q *dbgen.Queries) error {
			updated, err = editEntry(ctx, q, truth.GameID, player.ID, recordEntry{
				what: "truth", part: partTruth, id: truthID, truthID: &truthID,
			}, func() (dbgen.Truth, int64, error) {
				row, err := q.UpdateTruthText(ctx, dbgen.UpdateTruthTextParams{
					ID: truthID, Text: text, EditorID: player.ID,
				})
				return row, row.Rev, err
			})
			return err
		})
		if err != nil {
			respondHTTPErr(w, r, err)
			return
		}
		if h, ok := manager.Get(truth.GameID); ok {
			h.SendEvent(ctx, model.EventTruthUpdated, model.TruthUpdatedPayload{Truth: updated})
		}
		EmitSystemPost(ctx, s.Q, manager, truth.GameID, "truth.edited",
			model.SeverityTrace,
			fmt.Sprintf("%s edited a truth to %s", playerDisplayName(ctx, s.Q, player.ID), curlyQuote(updated.Text)),
			nil, nil, nil,
			map[string]any{"truth_id": updated.ID, "editor_id": player.ID})
		respond(w, http.StatusOK, map[string]any{"truth": updated})
	}
}

// decodeEditText reads a rumor's or a truth's save: {"text": "..."}.
func decodeEditText(w http.ResponseWriter, r *http.Request) (string, bool) {
	var body struct {
		Text string `json:"text"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		respondErr(w, http.StatusBadRequest, "text is required")
		return "", false
	}
	text, ok := textField(w, "text", body.Text, maxLongTextLen)
	if !ok {
		return "", false
	}
	if text == "" {
		respondErr(w, http.StatusBadRequest, "text is required")
		return "", false
	}
	return text, true
}

// recordEntry names an entry of the Rumors tab being edited: what to call it, its
// part in record_edit_rights, and its id as a rumor's or a truth's for the marker.
type recordEntry struct {
	what, part       string
	id               int64
	rumorID, truthID *int64
}

// editEntry is a rumor's or a truth's save, in its transaction: the game's row
// (holdGameOpen, which holds off the row advance), who may edit, the write (which
// returns the entry and its new rev), and the editor's marker.
func editEntry[E any](
	ctx context.Context, q *dbgen.Queries, gameID, playerID int64, entry recordEntry,
	write func() (E, int64, error),
) (E, error) {
	var none E
	if err := holdGameOpen(ctx, q, gameID, onceEnded); err != nil {
		return none, err
	}
	if _, err := entryRights(ctx, q, entry.what, entry.id, playerID, entry.part); err != nil {
		return none, err
	}
	updated, rev, err := write()
	if errors.Is(err, pgx.ErrNoRows) {
		return none, rowClosedErr(entry.what)
	}
	if err != nil {
		return none, failedErr(ctx, "could not save your change", err)
	}
	if err := q.AckRumorsEdit(ctx, dbgen.AckRumorsEditParams{
		Rev: rev, EditorID: playerID, GameID: gameID, RumorID: entry.rumorID, TruthID: entry.truthID,
	}); err != nil {
		return none, failedErr(ctx, "could not save your change", err)
	}
	return updated, nil
}

// ── What the viewer may edit ──────────────────────────────────────────────────

// recordEditable is the entries one player may edit now, sent to them alone. It
// travels apart from the entries, which every player receives alike.
type recordEditable struct {
	LawTexts   []int64 `json:"law_texts"`
	LawAddenda []int64 `json:"law_addenda"`
	Rumors     []int64 `json:"rumors"`
	Truths     []int64 `json:"truths"`
}

func loadRecordEditable(ctx context.Context, q *dbgen.Queries, gameID, playerID int64) (recordEditable, error) {
	out := recordEditable{LawTexts: []int64{}, LawAddenda: []int64{}, Rumors: []int64{}, Truths: []int64{}}
	rows, err := q.ListPlayerEditRights(ctx, dbgen.ListPlayerEditRightsParams{GameID: gameID, PlayerID: playerID})
	if err != nil {
		return out, err
	}
	for _, row := range rows {
		switch row.Part {
		case partLawText:
			out.LawTexts = append(out.LawTexts, row.EntryID)
		case partLawAddendum:
			out.LawAddenda = append(out.LawAddenda, row.EntryID)
		case partRumor:
			out.Rumors = append(out.Rumors, row.EntryID)
		case partTruth:
			out.Truths = append(out.Truths, row.EntryID)
		}
	}
	return out, nil
}

// GetRecordEditable handles GET /api/tables/{id}/record/editable: the caller's own
// record_editable, which GET /state carries too.
func GetRecordEditable(s *db.Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		gameID, player, ok := parseGamePlayer(w, r, s.Q)
		if !ok {
			return
		}
		editable, err := loadRecordEditable(r.Context(), s.Q, gameID, player.ID)
		if err != nil {
			respondInternalErr(w, r, "could not load what you may edit", err)
			return
		}
		respond(w, http.StatusOK, map[string]any{"record_editable": editable})
	}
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
