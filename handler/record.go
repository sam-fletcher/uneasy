package handler

import (
	"encoding/json"
	"errors"
	"net/http"
	"strconv"

	"github.com/go-chi/chi/v5"

	"uneasy/db"
	dbgen "uneasy/db/gen"
	"uneasy/hub"
	"uneasy/model"
)

// RecordRow is the per-row shape returned by GetFullRecord.
type RecordRow struct {
	RowNumber int16              `json:"row_number"`
	Entries   []dbgen.SceneEntry `json:"entries"`
	Plans     []dbgen.Plan       `json:"plans"`
	// Arrivals are the newcomers Make Introductions delayed to this row, whether or not
	// they have arrived (asset_id).
	Arrivals []dbgen.LateArrival `json:"arrivals"`
}

// GetFullRecord handles GET /api/tables/:id/record.
//
// Returns all 13 public-record rows with their scene entries and plans,
// grouped by row number. Plans will be empty until Phase 2f; the shape
// is stable now so the frontend can render the timeline.
func GetFullRecord(s *db.Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		gameID, _, ok := parseGamePlayer(w, r, s.Q)
		if !ok {
			return
		}

		ctx := r.Context()

		var (
			rows     []dbgen.PublicRecordRow
			entries  []dbgen.SceneEntry
			plans    []dbgen.Plan
			arrivals []dbgen.LateArrival

			rowsErr, entriesErr, plansErr, arrivalsErr error
		)
		run, wait := fanOut(s.Q)
		run(func() { rows, rowsErr = s.Q.ListPublicRecordRows(ctx, gameID) })
		run(func() { entries, entriesErr = s.Q.ListSceneEntries(ctx, gameID) })
		run(func() { plans, plansErr = s.Q.ListPlansByGame(ctx, gameID) })
		run(func() { arrivals, arrivalsErr = s.Q.ListLateArrivalsByGame(ctx, gameID) })
		wait()
		if err := errors.Join(rowsErr, entriesErr, plansErr, arrivalsErr); err != nil {
			respondInternalErr(w, r, "could not load the public record", err)
			return
		}

		arrivalByRow := make(map[int16][]dbgen.LateArrival)
		for _, a := range arrivals {
			arrivalByRow[a.RowNumber] = append(arrivalByRow[a.RowNumber], a)
		}

		// Group entries and plans by row number. Pre-allocate empty slices
		// so the JSON output is [] rather than null.
		entryByRow := make(map[int16][]dbgen.SceneEntry)
		for _, e := range entries {
			entryByRow[e.RowNumber] = append(entryByRow[e.RowNumber], e)
		}

		planByRow := make(map[int16][]dbgen.Plan)
		for _, p := range plans {
			// Plans awaiting a delay reveal have no row yet — skip them
			// here; the row_state kind 'await_delay_reveal' surfaces them
			// in the play area instead.
			if p.RowNumber == nil {
				continue
			}
			planByRow[*p.RowNumber] = append(planByRow[*p.RowNumber], p)
		}

		result := make([]RecordRow, len(rows))
		for i, row := range rows {
			e := entryByRow[row.RowNumber]
			if e == nil {
				e = []dbgen.SceneEntry{}
			}
			p := planByRow[row.RowNumber]
			if p == nil {
				p = []dbgen.Plan{}
			}
			a := arrivalByRow[row.RowNumber]
			if a == nil {
				a = []dbgen.LateArrival{}
			}
			result[i] = RecordRow{
				RowNumber: row.RowNumber,
				Entries:   e,
				Plans:     p,
				Arrivals:  a,
			}
		}

		respond(w, http.StatusOK, map[string]any{"rows": result})
	}
}

// CreateSceneEntry handles POST /api/tables/:id/rows/:row/summary.
//
// Adds a summary line to the public record for the given row and broadcasts
// the new entry to all connected clients.
func CreateSceneEntry(s *db.Store, manager *hub.Manager) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		gameID, player, ok := parseGamePlayer(w, r, s.Q)
		if !ok {
			return
		}
		rowNum, err := strconv.ParseInt(chi.URLParam(r, "row"), 10, 16)
		if err != nil {
			respondErr(w, http.StatusBadRequest, "invalid row number")
			return
		}

		var body struct {
			Body string `json:"body"`
		}
		if err = json.NewDecoder(r.Body).Decode(&body); err != nil {
			respondErr(w, http.StatusBadRequest, "invalid JSON")
			return
		}
		text, ok := textField(w, "body", body.Body, maxNarrativeLen)
		if !ok {
			return
		}
		body.Body = text
		if body.Body == "" {
			respondErr(w, http.StatusBadRequest, "body is required")
			return
		}

		ctx := r.Context()
		row := int16(rowNum)

		var entry dbgen.SceneEntry
		err = s.InTx(ctx, func(q *dbgen.Queries) error {
			if err := holdGameOpen(ctx, q, gameID, onceEnded); err != nil {
				return err
			}
			var err error
			entry, err = q.CreateSceneEntry(ctx, dbgen.CreateSceneEntryParams{
				GameID:    gameID,
				RowNumber: row,
				AuthorID:  player.ID,
				Body:      body.Body,
			})
			if err != nil {
				return failedErr(ctx, "could not save entry", err)
			}
			return nil
		})
		if err != nil {
			respondHTTPErr(w, r, err)
			return
		}

		if h, ok := manager.Get(gameID); ok {
			h.SendEvent(ctx, model.EventSceneEntryCreated, model.SceneEntryCreatedPayload{Entry: entry})
		}

		respond(w, http.StatusCreated, map[string]any{"entry": entry})
	}
}
