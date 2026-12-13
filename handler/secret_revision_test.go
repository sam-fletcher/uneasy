package handler

import (
	"testing"

	"github.com/stretchr/testify/assert"

	"uneasy/model"
)

// The limit the write field states (owner, 2026-12-12): the row after this one,
// the lobby's and the Prologue's counting as row 1, the Shake-Up after the last
// row, and nothing once only the game's end limits it.
func TestSecretRevisableUntil(t *testing.T) {
	cases := []struct {
		name  string
		phase model.GamePhase
		row   int16
		want  string // "" means no line
	}{
		{"lobby", model.PhaseLobby, 0, "Row 2"},
		{"prologue", model.PhasePrologue, 0, "Row 2"},
		{"row 1", model.PhaseMainEvent, 1, "Row 2"},
		{"row 12", model.PhaseMainEvent, 12, "Row 13"},
		{"row 13", model.PhaseMainEvent, publicRecordRowCount, "the Shake-Up"},
		{"Shake-Up", model.PhaseShakeUp, publicRecordRowCount + 1, ""},
		{"ended", model.PhaseEnded, publicRecordRowCount + 1, ""},
	}
	for _, c := range cases {
		got := secretRevisableUntil(c.phase, c.row)
		if c.want == "" {
			assert.Nilf(t, got, c.name)
			continue
		}
		if assert.NotNilf(t, got, c.name) {
			assert.Equalf(t, c.want, *got, c.name)
		}
	}
}
