package handler

// handler/plan_make_war_join.go — POST /api/plans/:planId/join-war.
//
// An outsider joins a war in one of two moments, and the second is the only one
// once the war is under way (owner, 2026-11-30; RULINGS, Make War):
//
//   - the delay vote, while the simultaneous reveal that fixes when the war
//     breaks out is still open. Free: the joiner votes with the others.
//   - the cost of battle, the step at the start of each row. Joining there costs
//     that row's cost and nothing more: one payment against each opponent, made
//     in the same request as the join. There is no "joining, entry to pay" stage.
//
// Why the cost step and no other time: the book settles sides before anyone pays
// the cost of battle (p.68), and the step comes before any plan resolves, so a
// joiner's break can never land inside a duel or a festivity. An open peace
// proposal doesn't close the window (the joiner then votes with the rest).
//
// Either way a joiner needs a live asset for each opponent on the other side (owner,
// 2026-12-17; RULINGS, Make War), so that joining can't leave them owing what they have
// nothing to pay with.
//
// Outsiders never hold the step: the cost of battle ends when its payers have
// paid, and an outsider who hasn't joined by then waits for the next row.

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"strings"

	dbgen "uneasy/db/gen"
	gamepkg "uneasy/game"
	"uneasy/model"
)

// mwJoinPayment is one payment of a joiner's entry: how they pay against one
// opponent. The body is pay-battle-cost's, minus surrender (a joiner who wants
// to surrender does so by paying the cost of battle like anyone else).
type mwJoinPayment struct {
	OpponentID   int64  `json:"opponent_id"`
	Choice       string `json:"choice"`
	MarginaliaID int64  `json:"marginalia_id"`
	AssetID1     int64  `json:"asset_id_1"`
	AssetID2     int64  `json:"asset_id_2"`
}

// mwNextJoinRow is the first row whose cost of battle a player outside a war can
// still join in: the row after the one being played, or after the war's own row
// when that is later (the cost of battle starts the row AFTER the declaration
// resolves, mwOutstandingCostsForWar). ok is false when that row is past the
// record, so the war can't be joined again.
//
// The join handler's refusal and the war-state view both read this, so the
// line a player sees and the row the server names can't disagree.
func mwNextJoinRow(plan *dbgen.Plan, game dbgen.Game) (row int16, ok bool) {
	row = game.CurrentRow
	if plan.RowNumber != nil && *plan.RowNumber > row {
		row = *plan.RowNumber
	}
	row++
	return row, row <= publicRecordRowCount
}

// mwJoinClosedMessage is the 409 for a join outside the cost step, naming when it
// is next possible.
func mwJoinClosedMessage(plan *dbgen.Plan, game dbgen.Game, owes bool) string {
	// Past the Main Event nothing is "settled first" and no later row is coming: say what
	// the other war moves say. The join is already refused (mwJoinWindowOpen).
	if closed := warMovesClosed[game.Phase]; closed != nil {
		return closed.Error()
	}
	if owes {
		// This war's cost is still being paid, but something comes first in the row
		// (an open roll, the endgame vote, a surrender claim). The window is the same
		// step, so it opens again once that is settled.
		return "the cost of battle can't be joined at this moment: something else has to be " +
			"settled first (a roll, a vote or a surrender claim). Try again once it is"
	}
	row, ok := mwNextJoinRow(plan, game)
	if !ok {
		return "a war under way can only be joined in the cost of battle at the start of a row, " +
			"and the record has no row left to start"
	}
	return fmt.Sprintf("a war under way can only be joined in the cost of battle at the start of a row: "+
		"you can join at the start of row %d", row)
}

// msgTooFewAssetsToJoin refuses a joiner who owns too few assets for the side. The war state
// sends it with short_to_join, and the page shows it in place of that side's join control.
const msgTooFewAssetsToJoin = "You need an asset left for each opponent to join this side."

// mwJoinOpponentIDs are the players playerID would owe the cost of battle to on that side.
func mwJoinOpponentIDs(snap mwWarSnapshot, playerID int64, side int16) []int64 {
	return gamepkg.ActiveOpponents(
		playerID,
		gamepkg.MergeSides(snap.Sides, map[int64]int16{playerID: side}),
		snap.Surrendered,
	)
}

const (
	msgMarginaliaNotFound = "marginalia not found"
	msgMarginaliaTorn     = "marginalia is already torn"
)

// errMwJoinResponded stops mwJoinHandler's transaction after a helper has already
// written the HTTP error, so the rollback is not answered a second time.
var errMwJoinResponded = errors.New("join: response already written")

// mwJoinHandler handles POST /api/plans/:planId/join-war.
//
// Body: {"side": 1|2, "payments": [{opponent_id, choice, marginalia_id | asset_id_1+asset_id_2}, …]}
//
// `payments` is required once the war is under way: exactly one per opposing
// participant who hasn't surrendered, in any order. It is ignored during the
// delay vote, where joining is free.
//

func mwJoinHandler(deps *PlanDeps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		plan, player, ok := requirePlanAccess(w, r, deps.Q)
		if !ok {
			return
		}
		if !requirePlanType(w, plan, model.PlanMakeWar) {
			return
		}
		var body struct {
			Side     int16           `json:"side"`
			Payments []mwJoinPayment `json:"payments"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			respondErr(w, http.StatusBadRequest, "invalid JSON")
			return
		}
		if body.Side != gamepkg.WarSideDeclarer && body.Side != gamepkg.WarSideEnemy {
			respondErr(w, http.StatusBadRequest, "side must be 1 or 2")
			return
		}

		ctx := r.Context()
		war, ok := mwLoadWar(ctx, w, deps.Q, plan)
		if !ok {
			return
		}
		if war.Status != warStatusActive {
			respondErr(w, http.StatusConflict, mwWarOverMsg)
			return
		}
		if _, err := deps.Q.GetWarParticipant(ctx, dbgen.GetWarParticipantParams{
			WarID: war.ID, PlayerID: player.ID,
		}); err == nil {
			respondErr(w, http.StatusConflict, "you are already a participant in this war")
			return
		}
		game, err := deps.Q.GetGameByID(ctx, plan.GameID)
		if err != nil {
			respondInternalErr(w, r, "could not load game", err)
			return
		}

		// The delay vote: free, and the joiner reveals with everyone else.
		resData := loadResolutionData(plan.ResolutionData)
		mw := resData.EnsureMakeWar()
		if mw.DelayRevealID != nil {
			reveal, err := deps.Q.GetSimultaneousReveal(ctx, *mw.DelayRevealID)
			if err == nil && !reveal.IsComplete {
				mwJoinDuringDelayVote(ctx, w, r, deps, plan, player, war, *mw.DelayRevealID, body.Side)
				return
			}
		}

		// Under way: only in the cost of battle. Everything the window and the payments
		// depend on is read INSIDE the transaction, after the war is locked, so a payer
		// who finishes the cost between a check and the write can't leave the join
		// recorded against a stale row, and two taps of the button can't charge twice.
		var payments []mwJoinPayment
		err = deps.InTx(ctx, func(tx *PlanDeps) error {
			var err error
			payments, game, err = mwJoinInTx(ctx, w, r, tx,
				plan, player, war, body.Side, body.Payments)
			return err
		})
		var refusal mwJoinRefusalError
		switch {
		case errors.As(err, &refusal):
			respondErr(w, refusal.status, refusal.msg)
			return
		case errors.Is(err, errMwJoinResponded):
			return
		case err != nil:
			respondInternalErr(w, r, "could not join war", err)
			return
		}

		notePlanChanged(ctx, plan.ID)
		broadcastEvent(ctx, deps.Manager, plan.GameID, model.EventWarPlayerJoined, model.WarPlayerJoinedPayload{
			WarID: war.ID, PlayerID: player.ID, Side: body.Side,
		})
		mwLog(ctx, deps, plan, game, model.SeverityDefault, fmt.Sprintf(
			"%s joined the war on %s' side, paying the cost of battle against %s.",
			playerMark(player.ID, player.DisplayName), mwSideLabel(body.Side),
			mwDescribeJoinPayments(ctx, deps, payments)))
		// The joiner is now a payer and a voter, and the opponents who had paid
		// owe once more: the row state's waitees change.
		broadcastRowState(ctx, deps.Q, deps.Manager, plan.GameID)
		respond(w, http.StatusOK, map[string]any{
			"war_id": war.ID, "player_id": player.ID, "side": body.Side,
		})
	}
}

// mwJoinInTx is the join's transaction: everything the window and the payments
// depend on is read here, after the war is locked, and the join and its payments are
// written. A refusal comes back as an mwJoinRefusalError; the caller's transaction rolls
// back and answers it. `deps` is the transaction's (InTx's tx): on its queries, its
// broadcasts (the tears, the destructions, a secret grant) held until the commit. It returns the payments in
// the order made and the game row they were made against.
//

func mwJoinInTx(
	ctx context.Context,
	w http.ResponseWriter,
	r *http.Request,
	deps *PlanDeps,
	plan *dbgen.Plan,
	player *dbgen.Player,
	war dbgen.War,
	side int16,
	given []mwJoinPayment,
) (payments []mwJoinPayment, game dbgen.Game, err error) {
	q := deps.Q
	// The war as it stands under the lock: it may have ended while this call waited.
	war, err = q.LockWarForJoin(ctx, war.ID)
	if err != nil {
		return nil, dbgen.Game{}, fmt.Errorf("lock war: %w", err)
	}
	if war.Status != warStatusActive {
		return nil, dbgen.Game{}, mwJoinRefusalError{http.StatusConflict, mwWarOverMsg}
	}
	g, err := q.GetGameByID(ctx, plan.GameID)
	if err != nil {
		return nil, dbgen.Game{}, fmt.Errorf("load game: %w", err)
	}
	if _, err := q.GetWarParticipant(ctx, dbgen.GetWarParticipantParams{
		WarID: war.ID, PlayerID: player.ID,
	}); err == nil {
		return nil, dbgen.Game{}, mwJoinRefusalError{http.StatusConflict, "you are already a participant in this war"}
	}
	snap, err := mwSnapshotWar(ctx, q, war)
	if err != nil {
		return nil, dbgen.Game{}, fmt.Errorf("load participants: %w", err)
	}
	ranks, err := mwPowerRanks(ctx, q, plan.GameID)
	if err != nil {
		return nil, dbgen.Game{}, fmt.Errorf("load rankings: %w", err)
	}
	missing, err := mwOutstandingCostsForWar(ctx, q, snap, ranks, g.CurrentRow)
	if err != nil {
		return nil, dbgen.Game{}, fmt.Errorf("outstanding costs: %w", err)
	}
	open, err := mwJoinWindowOpen(ctx, q, g, missing)
	if err != nil {
		return nil, dbgen.Game{}, fmt.Errorf("row state: %w", err)
	}
	if !open {
		return nil, dbgen.Game{}, mwJoinRefusalError{
			http.StatusConflict,
			mwJoinClosedMessage(plan, g, len(missing) > 0),
		}
	}

	// Hold the joiner's assets still and count them first, so a joiner who is short is
	// told that, whatever they sent to pay with.
	if err := q.LockAssetsByOwner(ctx, player.ID); err != nil {
		return nil, dbgen.Game{}, fmt.Errorf("lock assets: %w", err)
	}
	opponents := mwJoinOpponentIDs(snap, player.ID, side)
	if status, msg := mwCheckAssetsToJoin(ctx, q, player.ID, 0, len(opponents)); status != 0 {
		return nil, dbgen.Game{}, mwJoinRefusalError{status, msg}
	}
	ordered, status, msg := mwOrderJoinPayments(given, opponents)
	if status != 0 {
		return nil, dbgen.Game{}, mwJoinRefusalError{status, msg}
	}
	payments = ordered

	// Then check every payment against the assets
	// BEFORE making any: the effects below broadcast as they go, so a payment
	// refused halfway would already have told every client (and the tearer, who
	// is granted the torn asset's secrets) about a tear that is then rolled back.
	if status, msg := mwValidateJoinPayments(ctx, q, player.ID, payments); status != 0 {
		return nil, dbgen.Game{}, mwJoinRefusalError{status, msg}
	}

	rows, err := q.JoinWarParticipant(ctx, dbgen.JoinWarParticipantParams{
		WarID: war.ID, PlayerID: player.ID, Side: side, JoinedAtRow: g.CurrentRow,
	})
	if err != nil {
		return nil, dbgen.Game{}, fmt.Errorf("add participant: %w", err)
	}
	if rows == 0 {
		return nil, dbgen.Game{}, mwJoinRefusalError{http.StatusConflict, "you are already a participant in this war"}
	}
	for _, p := range payments {
		a1, a2, ok := mwApplyCostChoice(ctx, deps, player,
			p.Choice, p.MarginaliaID, p.AssetID1, p.AssetID2, w, r)
		if !ok {
			return nil, dbgen.Game{}, errMwJoinResponded
		}
		// Recorded at the row being played, so it is this row's payment
		// against that opponent (the entry IS the row's cost), and the
		// opponents who already paid owe once more, against the joiner.
		if _, err := q.CreateBattleCost(ctx, dbgen.CreateBattleCostParams{
			WarID: war.ID, RowNumber: g.CurrentRow, PayerID: player.ID,
			OpponentID: p.OpponentID, Choice: p.Choice,
			AssetID1: a1, AssetID2: a2, Surrendered: false, IsEntry: true,
		}); err != nil {
			return nil, dbgen.Game{}, fmt.Errorf("record payment: %w", err)
		}
	}
	return payments, g, nil
}

// mwJoinRefusalError is a join refused for a reason the player can read. It is returned
// from inside the transaction, which rolls back, and answered once it has ended.
type mwJoinRefusalError struct {
	status int
	msg    string
}

func (e mwJoinRefusalError) Error() string { return e.msg }

// mwJoinWindow is the join window's rule, from the row state (or as far down its chain as the cost
// of battle, gatesToBattleCost) and the war's outstanding costs. See mwJoinWindowOpen.
func mwJoinWindow(rs model.RowState, missing []gamepkg.BattleCostKey) bool {
	return len(missing) > 0 && rs.Kind == model.RowStateAwaitBattleCost
}

// mwJoinWindowOpen is the window a war under way can be joined in: the game is at
// the cost of battle (the row state, so nothing above it in the chain, such as an open
// roll, the endgame vote or a surrender claim, is holding the table) AND this war still
// owes a cost this row. Both matter: the ruling is that a joiner's break can't land
// inside anything else, and a war that has paid its cost has no step left to join.
// `missing` is this war's outstanding costs on the row being played. The war-state view
// decides by the same rule (mwJoinWindow), so the chips and the refusal agree.
func mwJoinWindowOpen(
	ctx context.Context,
	q *dbgen.Queries,
	game dbgen.Game,
	missing []gamepkg.BattleCostKey,
) (bool, error) {
	if len(missing) == 0 {
		return false, nil
	}
	rs, err := computeRowStateForGame(ctx, q, game)
	if err != nil {
		return false, err
	}
	return mwJoinWindow(rs, missing), nil
}

// mwJoinDuringDelayVote adds a free joiner to the delay vote, in one transaction
// under the plan's row lock: the lock submitDelayFace takes before it counts
// "submitted" against "total". Without it a join landing as the last face is counted
// could add its entry after that count, and the reveal would close without the
// joiner's face (or leave the joiner's entry pending on a completed reveal). With it
// the two run one after the other: the join lands first and the reveal waits for the
// joiner's face, or the face lands first and the join is refused.
//
// It takes no war lock, unlike the moves that can empty a player or change who is owed:
// those happen at a cost of battle or a spoils take, and neither can be pending while a
// delay vote is open. A war is declared from the post-scene step, which ranks below both in
// the row state, and the open vote then holds the row.
//
// Everything is read after the lock, through the transaction's queries, and every
// announcement goes through the transaction's held Manager, so a refused or failed
// join leaves no participant, no entry and no event.
func mwJoinDuringDelayVote(
	ctx context.Context,
	w http.ResponseWriter,
	r *http.Request,
	deps *PlanDeps,
	plan *dbgen.Plan,
	player *dbgen.Player,
	war dbgen.War,
	revealID int64,
	side int16,
) {
	err := deps.InTx(ctx, func(tx *PlanDeps) error {
		q := tx.Q
		if _, err := q.LockPlanForUpdate(ctx, plan.ID); err != nil {
			return fmt.Errorf("lock plan: %w", err)
		}
		// The reveal, the war and the game as they stand now, not as the route read them
		// before it waited for the lock.
		reveal, err := q.GetSimultaneousReveal(ctx, revealID)
		if err != nil {
			return fmt.Errorf("load reveal: %w", err)
		}
		if reveal.IsComplete {
			return httpErr(
				http.StatusConflict,
				"the delay vote has just closed: a war under way can only be joined in the cost of battle at the start of a row",
			)
		}
		current, err := q.GetWarByOriginPlan(ctx, plan.ID)
		if err != nil {
			return fmt.Errorf("load war: %w", err)
		}
		if current.Status != warStatusActive {
			return httpErr(http.StatusConflict, mwWarOverMsg)
		}
		game, err := q.GetGameByID(ctx, plan.GameID)
		if err != nil {
			return fmt.Errorf("load game: %w", err)
		}
		snap, err := mwSnapshotWar(ctx, q, current)
		if err != nil {
			return fmt.Errorf("load participants: %w", err)
		}
		opponents := len(mwJoinOpponentIDs(snap, player.ID, side))
		if status, msg := mwCheckAssetsToJoin(ctx, q, player.ID, 0, opponents); status != 0 {
			return httpErr(status, msg)
		}
		rows, err := q.JoinWarParticipant(ctx, dbgen.JoinWarParticipantParams{
			WarID: war.ID, PlayerID: player.ID, Side: side, JoinedAtRow: game.CurrentRow,
		})
		if err != nil {
			return fmt.Errorf("add participant: %w", err)
		}
		if rows == 0 {
			return httpErr(http.StatusConflict, "you are already a participant in this war")
		}
		if err := q.CreateRevealEntry(ctx, dbgen.CreateRevealEntryParams{
			RevealID: revealID, PlayerID: player.ID,
		}); err != nil {
			return fmt.Errorf("add reveal entry: %w", err)
		}
		// A joiner is a vote participant, and the war panel's sides change. The
		// participants are not in resolution_data, so note the change by hand.
		notePlanChanged(ctx, plan.ID)
		broadcastEvent(ctx, tx.Manager, plan.GameID, model.EventWarPlayerJoined, model.WarPlayerJoinedPayload{
			WarID: war.ID, PlayerID: player.ID, Side: side,
		})
		mwLog(ctx, tx, plan, game, model.SeverityDefault, fmt.Sprintf(
			"%s joined the war on %s' side.",
			playerMark(player.ID, player.DisplayName), mwSideLabel(side)))
		return nil
	})
	if err != nil {
		respondHTTPErr(w, r, err)
		return
	}
	respond(w, http.StatusOK, map[string]any{
		"war_id": war.ID, "player_id": player.ID, "side": side,
	})
}

// mwOrderJoinPayments checks that the payments are exactly one per opponent and
// returns them in opponent order. A non-zero status is the HTTP error to send.
func mwOrderJoinPayments(
	given []mwJoinPayment,
	opponents []int64,
) (ordered []mwJoinPayment, status int, msg string) {
	byOpponent := make(map[int64]mwJoinPayment, len(given))
	for _, p := range given {
		if !gamepkg.IsValidBattleCostChoice(p.Choice) {
			return nil, http.StatusBadRequest, "choice must be break_asset or leverage_two"
		}
		if !slices.Contains(opponents, p.OpponentID) {
			return nil, http.StatusConflict, "that opponent is not an active opposing participant"
		}
		if _, dup := byOpponent[p.OpponentID]; dup {
			return nil, http.StatusBadRequest, "pay each opponent once"
		}
		byOpponent[p.OpponentID] = p
	}
	if len(byOpponent) != len(opponents) {
		return nil, http.StatusBadRequest,
			"joining is the cost of battle: pay once against each opponent, " +
				"breaking an asset or leveraging two"
	}
	for _, id := range opponents {
		ordered = append(ordered, byOpponent[id])
	}
	return ordered, 0, ""
}

// mwValidateJoinPayments checks every payment against the joiner's assets as they
// would stand after the payments before it, and writes nothing. The payments are
// then made one after another, so two that name the same marginalia, or leverage the
// same asset, or leverage an asset an earlier one destroys, are refused here, before
// the first has touched anything or told anyone.
//
//nolint:gocognit // one pass over both payment kinds, tracking what the earlier ones used
func mwValidateJoinPayments(
	ctx context.Context,
	q *dbgen.Queries,
	playerID int64,
	payments []mwJoinPayment,
) (status int, msg string) {
	torn := map[int64]bool{}      // marginalia an earlier payment tears
	leveraged := map[int64]bool{} // assets an earlier payment leverages
	destroyed := map[int64]bool{} // assets an earlier payment destroys
	for _, p := range payments {
		switch p.Choice {
		case gamepkg.WarCostBreakAsset:
			m, err := q.GetMarginaliaByID(ctx, p.MarginaliaID)
			if err != nil {
				return lookupStatus(ctx, err, http.StatusNotFound, msgMarginaliaNotFound)
			}
			asset, err := q.GetAssetByID(ctx, m.AssetID)
			if err != nil || asset.OwnerID != playerID {
				return lookupStatus(ctx, err, http.StatusForbidden, "marginalia must belong to an asset you own")
			}
			if asset.IsDestroyed || destroyed[asset.ID] {
				return http.StatusConflict, "asset is already destroyed"
			}
			if m.IsTorn || torn[m.ID] {
				return http.StatusConflict, msgMarginaliaTorn
			}
			torn[m.ID] = true
			all, err := q.ListMarginaliaByAsset(ctx, asset.ID)
			if err != nil {
				return failedStatus(ctx, "could not load marginalia", err), "could not load marginalia"
			}
			intact := 0
			for _, other := range all {
				if !other.IsTorn && !torn[other.ID] {
					intact++
				}
			}
			if intact == 0 {
				destroyed[asset.ID] = true // the last tear destroys the asset
			}
		case gamepkg.WarCostLeverageTwo:
			if p.AssetID1 == 0 || p.AssetID2 == 0 || p.AssetID1 == p.AssetID2 {
				return http.StatusBadRequest, "must specify two distinct assets to leverage"
			}
			ids := []int64{p.AssetID1, p.AssetID2}
			rows, err := q.ListAssetsByIDs(ctx, ids)
			if err != nil {
				return failedStatus(ctx, "could not load assets", err), "could not load assets"
			}
			byID := make(map[int64]dbgen.Asset, len(rows))
			for _, a := range rows {
				byID[a.ID] = a
			}
			for _, id := range ids {
				a, found := byID[id]
				switch {
				case !found:
					return http.StatusNotFound, "asset not found"
				case a.OwnerID != playerID:
					return http.StatusForbidden, "you can only leverage your own assets"
				case a.IsDestroyed || destroyed[id]:
					return http.StatusConflict, "asset is destroyed"
				case a.IsLeveraged || leveraged[id]:
					return http.StatusConflict, "asset is already leveraged"
				}
			}
			leveraged[p.AssetID1], leveraged[p.AssetID2] = true, true
		}
	}
	// Count again, one opponent per payment: a payment may destroy an asset and leave too few.
	return mwCheckAssetsToJoin(ctx, q, playerID, len(destroyed), len(payments))
}

// mwCheckAssetsToJoin refuses a joiner with fewer live assets than the side has opponents,
// leaving out the ones their entry payments destroy. A non-zero status is the HTTP error.
func mwCheckAssetsToJoin(
	ctx context.Context, q *dbgen.Queries, playerID int64, destroyed, opponents int,
) (status int, msg string) {
	live, err := mwLiveAssets(ctx, q, playerID)
	if err != nil {
		return failedStatus(ctx, "could not load assets", err), "could not load assets"
	}
	if len(live)-destroyed < opponents {
		return http.StatusConflict, msgTooFewAssetsToJoin
	}
	return 0, ""
}

// mwDescribeJoinPayments reads the payments for the log: "bob (broke an asset)
// and dave (leveraged two assets)".
func mwDescribeJoinPayments(ctx context.Context, deps *PlanDeps, payments []mwJoinPayment) string {
	parts := make([]string, 0, len(payments))
	for _, p := range payments {
		parts = append(parts, fmt.Sprintf("%s (%s)",
			playerDisplayName(ctx, deps.Q, p.OpponentID), mwCostVerb(p.Choice)))
	}
	switch len(parts) {
	case 0:
		return "no one"
	case 1:
		return parts[0]
	}
	return strings.Join(parts[:len(parts)-1], ", ") + " and " + parts[len(parts)-1]
}
