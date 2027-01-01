package handler

// handler/wars_join.go — who may join a war under way, and when. The join route
// (plan_make_war_join.go) and the war views (wars.go) decide by the same rules, so
// what a player is shown and what the server refuses can't disagree.

import (
	dbgen "uneasy/db/gen"
	gamepkg "uneasy/game"
	"uneasy/model"
)

// warNextJoinRow is the first row whose cost of battle a player outside a war can
// still join in: the row after the one being played, or after the war's own row
// when that is later (the cost of battle starts the row AFTER the declaration
// resolves, outstandingCostsForWar). ok is false when that row is past the
// record, so the war can't be joined again.
//
// The join handler's refusal and the war-state view both read this, so the
// line a player sees and the row the server names can't disagree.
func warNextJoinRow(plan *dbgen.Plan, game dbgen.Game) (row int16, ok bool) {
	row = game.CurrentRow
	if plan.RowNumber != nil && *plan.RowNumber > row {
		row = *plan.RowNumber
	}
	row++
	return row, row <= publicRecordRowCount
}

// msgTooFewAssetsToJoin refuses a joiner who owns too few assets for the side. The war state
// sends it with short_to_join, and the page shows it in place of that side's join control.
const msgTooFewAssetsToJoin = "You need an asset left for each opponent to join this side."

// warJoinOpponentIDs are the players playerID would owe the cost of battle to on that side.
func warJoinOpponentIDs(snap warSnapshot, playerID int64, side int16) []int64 {
	return gamepkg.ActiveOpponents(
		playerID,
		gamepkg.MergeSides(snap.Sides, map[int64]int16{playerID: side}),
		snap.Surrendered,
	)
}

// warJoinWindow is the join window's rule, from the row state (or as far down its chain as the cost
// of battle, gatesToBattleCost), the war being joined and its outstanding costs. See
// mwJoinWindowOpen. The row state names the war whose turn it is to be paid, the oldest that
// owes: with two wars on a row, each is joined only in that turn (RULINGS, Make War, owner
// 2027-01-01), so that a joiner can't spend an asset the older war's peace terms promise.
func warJoinWindow(rs model.RowState, warID int64, missing []gamepkg.BattleCostKey) bool {
	return len(missing) > 0 && rs.Kind == model.RowStateAwaitBattleCost &&
		rs.WarID != nil && *rs.WarID == warID
}
