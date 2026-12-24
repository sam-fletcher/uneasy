package handler

// handler/late_arrivals.go — a newcomer Make Introductions' mar delays, from the road
// to court.
//
// "Delayed" (book p.52) puts a newcomer's arrival on the public record d6 rows on,
// where their player finishes creating them. That arrival is not a plan (owner,
// 2026-12-23; RULINGS, Make Introductions): it has a table of its own
// (late_arrivals), no rule about plans reaches it, and it takes no turn. Like a war's
// cost of battle, it is something the row owes as it opens: lateArrivalGate holds the
// row on it, and nothing has to start it, because the gate reads the table.
//
// Until they arrive the newcomer is a name on that row and no asset, so they can't be
// broken, taken or staked on the road.

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strconv"

	"github.com/go-chi/chi/v5"

	"uneasy/db"
	dbgen "uneasy/db/gen"
	"uneasy/hub"
	"uneasy/model"
)

// The system codes of an arrival's two log lines. Each is stamped with the
// introduction's plan id, and an introduction delays one newcomer at most, so the
// pair finds the line: the Public Record's tap opens the chat there
// (PublicRecord.svelte).
const (
	arrivalScheduledCode = "arrival.scheduled"
	arrivalArrivedCode   = "arrival.arrived"
)

// scheduleLateArrival rolls the d6 and puts the newcomer on that many rows on, or
// reports them lost when that is past the public record: they then leave nothing
// behind, as no asset was ever made.
//
// It runs in the caller's transaction (q is on it) and sends nothing: the event is
// queued on post, which the transaction runs last.
func scheduleLateArrival(
	ctx context.Context,
	q *dbgen.Queries,
	plan *dbgen.Plan,
	name string,
	post *afterWrites,
) (targetRow int16, lost bool, err error) {
	g, err := q.GetGameByID(ctx, plan.GameID)
	if err != nil {
		return 0, false, err
	}
	targetRow = g.CurrentRow + rollDie()
	if targetRow > publicRecordRowCount {
		return targetRow, true, nil
	}
	arrival, err := q.CreateLateArrival(ctx, dbgen.CreateLateArrivalParams{
		GameID:       g.ID,
		OriginPlanID: plan.ID,
		PlayerID:     plan.PreparerID,
		RowNumber:    targetRow,
		Name:         name,
	})
	if err != nil {
		return 0, false, fmt.Errorf("could not put the late arrival on the record: %w", err)
	}
	post.add(func(ctx context.Context, deps *PlanDeps) {
		broadcastEvent(ctx, deps.Manager, arrival.GameID, model.EventArrivalScheduled,
			model.LateArrivalPayload{Arrival: arrival})
	})
	return targetRow, false, nil
}

// lateArrivalGate reports the newcomer the row is held on: the first of those due,
// in the order they were delayed. One at a time, like every wait. Its place in the
// chain is argued at the call (rowStateFromReads).
func lateArrivalGate(due []dbgen.LateArrival) (model.RowState, bool) {
	if len(due) == 0 {
		return model.RowState{}, false
	}
	a := due[0]
	return model.RowState{
		Kind: model.RowStateAwaitLateArrival,
		LateArrival: &model.RowLateArrival{
			ID: a.ID, Name: a.Name, PlayerID: a.PlayerID, OriginPlanID: a.OriginPlanID,
		},
		ActingPlayerIDs: []int64{a.PlayerID},
	}, true
}

// LateArrivalArrive handles POST /api/late-arrivals/{arrivalId}/arrive.
//
// The newcomer's player writes their first marginalia, and they join the court:
//
//	{"marginalia": "..."}
//
// The name was settled before the introduction's roll, so it is not sent. Only their
// player may write it: of a Make Demands' draws only keep-assets follows a newcomer
// down the road (RULINGS, Make Demands, "Keep-assets follows"), so a perform-steps
// winner is refused here.
func LateArrivalArrive(s *db.Store, manager *hub.Manager) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		ctx := r.Context()
		id, err := strconv.ParseInt(chi.URLParam(r, "arrivalId"), 10, 64)
		if err != nil {
			respondErr(w, http.StatusBadRequest, "invalid arrival id")
			return
		}
		arrival, err := s.Q.GetLateArrival(ctx, id)
		if err != nil {
			respondLookup(ctx, w, err, http.StatusNotFound, "arrival not found")
			return
		}
		player, ok := requirePlayerInGame(w, r, s.Q, arrival.GameID)
		if !ok {
			return
		}
		if player.ID != arrival.PlayerID {
			respondErr(w, http.StatusForbidden, "only the player who introduced this newcomer can describe them")
			return
		}
		var body struct {
			Marginalia string `json:"marginalia"`
		}
		if err = json.NewDecoder(r.Body).Decode(&body); err != nil {
			respondErr(w, http.StatusBadRequest, "invalid JSON")
			return
		}
		marginalia, ok := textField(w, "marginalia", body.Marginalia, maxMarginaliaLen)
		if !ok {
			return
		}
		if marginalia == "" {
			respondErr(w, http.StatusBadRequest, "a newcomer needs one marginalia to arrive")
			return
		}

		var assetID int64
		err = inTx(ctx, s, manager, func(tx *PlanDeps) error {
			var inErr error
			assetID, inErr = arriveLocked(ctx, tx, id, marginalia)
			return inErr
		})
		if err != nil {
			respondHTTPErr(w, r, err)
			return
		}
		// What the row was waiting to do: the next newcomer, its plan (started here), the
		// finale row's end, or the focus player's turn.
		broadcastRowState(ctx, s.Q, manager, arrival.GameID)
		respond(w, http.StatusCreated, map[string]any{"arrival_id": id, "asset_id": assetID})
	}
}

// arriveLocked is the arrival's move, in one transaction: on the locked row, check
// that the newcomer is still on the way and that the game is waiting on them, then
// make them an asset and say so. A refusal is an *httpError and rolls everything back.
func arriveLocked(ctx context.Context, tx *PlanDeps, id int64, marginalia string) (int64, error) {
	arrival, err := tx.Q.LockLateArrival(ctx, id)
	if err != nil {
		return 0, fmt.Errorf("lock the arrival: %w", err)
	}
	if arrival.AssetID != nil {
		return 0, httpErr(http.StatusConflict, "that newcomer has already arrived")
	}
	// The row state is the order the table plays in, so it says when: not before their
	// row, not under a cost of battle, not ahead of another newcomer.
	rs, err := ComputeRowState(ctx, tx.Q, arrival.GameID)
	if err != nil {
		return 0, fmt.Errorf("read the row state: %w", err)
	}
	if rs.Kind != model.RowStateAwaitLateArrival || rs.LateArrival == nil || rs.LateArrival.ID != id {
		return 0, httpErr(http.StatusConflict, "the game isn't waiting on that newcomer now")
	}

	// They are still a result of the introduction, so the keeper of its Make Demands
	// receives them (owner, 2026-12-22), read here, in the move's own transaction.
	origin, err := tx.Q.GetPlanByID(ctx, arrival.OriginPlanID)
	if err != nil {
		return 0, fmt.Errorf("look up the introduction: %w", err)
	}
	recipient, err := AssetRecipientForPlan(ctx, tx.Q, &origin)
	if err != nil {
		return 0, fmt.Errorf("resolve asset recipient: %w", err)
	}
	asset, _, err := materializeDraftPeer(ctx, tx.Q, tx.Manager, arrival.GameID,
		DraftPeer{Name: arrival.Name, Marginalia: marginalia, CreatorID: arrival.PlayerID},
		recipient, ownBreak(arrival.PlayerID))
	if err != nil {
		return 0, fmt.Errorf("could not bring the newcomer to court: %w", err)
	}
	set, err := tx.Q.SetLateArrivalAsset(ctx, dbgen.SetLateArrivalAssetParams{ID: id, AssetID: &asset.ID})
	if err != nil {
		return 0, fmt.Errorf("record the arrival: %w", err)
	}
	if set == 0 {
		return 0, errors.New("the locked arrival was already recorded")
	}
	arrival.AssetID = &asset.ID

	game, err := tx.Q.GetGameByID(ctx, arrival.GameID)
	if err != nil {
		return 0, fmt.Errorf("read the game: %w", err)
	}
	EmitSystemPost(ctx, tx.Q, tx.Manager, arrival.GameID, arrivalArrivedCode, model.SeverityImportant,
		assetMark(asset.ID, asset.Name)+" finally arrived at court.",
		logRow(game), &arrival.OriginPlanID, nil,
		map[string]any{"arrival_id": id, "asset_id": asset.ID})
	broadcastEvent(ctx, tx.Manager, arrival.GameID, model.EventArrivalArrived,
		model.LateArrivalPayload{Arrival: arrival})
	return asset.ID, nil
}
