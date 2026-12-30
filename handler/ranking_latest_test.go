package handler

import (
	"testing"

	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
	"uneasy/model"
)

// The boundaries are the point: a row 4 → 5 advance crosses the engrailed line
// and runs the update, so row 4 is still the Prologue's board and row 5 the first
// update's. The same cases are in frontend/src/lib/record/rankingsSheet.test.ts.
func TestLatestRankingUpdate(t *testing.T) {
	cases := []struct {
		name   string
		phase  model.GamePhase
		row    int16
		want   int16
		wantOK bool
	}{
		{"lobby", model.PhaseLobby, 1, 0, false},
		{"prologue", model.PhasePrologue, 1, 0, false},
		{"row 1", model.PhaseMainEvent, 1, 0, true},
		{"row 4, before the advance", model.PhaseMainEvent, 4, 0, true},
		{"row 5, after the advance", model.PhaseMainEvent, 5, 4, true},
		{"row 8, before the advance", model.PhaseMainEvent, 8, 4, true},
		{"row 9, after the advance", model.PhaseMainEvent, 9, 8, true},
		{"row 12, before the advance", model.PhaseMainEvent, 12, 8, true},
		{"row 13, after the advance", model.PhaseMainEvent, 13, 12, true},
		{"shake-up", model.PhaseShakeUp, 14, 12, true},
		{"ended", model.PhaseEnded, 14, 12, true},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			got, ok := latestRankingUpdate(dbgen.Game{Phase: c.phase, CurrentRow: c.row})
			require.Equal(t, c.wantOK, ok)
			require.Equal(t, c.want, got)
		})
	}
}

// The derivation and the row advance must agree: the update after line L has
// run exactly when the advance that crossed L has happened.
func TestLatestRankingUpdate_AgreesWithTheAdvanceThatRunsTheUpdate(t *testing.T) {
	for row := int16(1); row < 13; row++ {
		before, _ := latestRankingUpdate(dbgen.Game{Phase: model.PhaseMainEvent, CurrentRow: row})
		after, _ := latestRankingUpdate(dbgen.Game{Phase: model.PhaseMainEvent, CurrentRow: row + 1})
		require.Equal(t, isEngrailedLine(row, row+1), after != before,
			"advance %d -> %d: the update lands iff the advance crosses a line", row, row+1)
	}
}
