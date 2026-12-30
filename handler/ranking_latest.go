package handler

import (
	dbgen "uneasy/db/gen"
	"uneasy/model"
)

// latestRankingUpdate is the last rank update that has landed in the game,
// named by the row it falls after: 0 for the Prologue's, then 4, 8 or 12. ok is
// false while none has: the lobby and the Prologue.
//
// It is derived from phase and current_row, never stored, and it matches where
// the update actually runs: advanceRowInner (turn.go) runs runRankingUpdate when
// a row advance crosses an engrailed line (isEngrailedLine: oldRow <= line <
// newRow), so the update after row L has run exactly when current_row > L.
//
//	lobby, prologue            none
//	main_event, row 1 to 4     0   (the Prologue's, set by the time the main event begins)
//	main_event, row 5 to 8     4
//	main_event, row 9 to 12    8
//	main_event, row 13         12
//	shake_up, ended            12  (Shake-Up bumps move ranks but never count)
//
// It drives the podium's blue dot (the "new since you looked" marker is
// player_laws_rumors_seen.rankings_seen_update, migration 064). The frontend
// mirrors it as latestRankingUpdate in lib/record/rankingsSheet.ts, and migration 064's
// backfill writes the same table in SQL; ranking_latest_test.go and
// rankingsSheet.test.ts pin the same cases.
func latestRankingUpdate(game dbgen.Game) (update int16, ok bool) {
	switch game.Phase {
	case model.PhaseMainEvent:
		update = 0
		for _, line := range engrailedLines {
			if game.CurrentRow > line {
				update = line
			}
		}
		return update, true
	case model.PhaseShakeUp, model.PhaseEnded:
		return engrailedLines[len(engrailedLines)-1], true
	case model.PhaseLobby, model.PhasePrologue:
		return 0, false
	default:
		return 0, false
	}
}
