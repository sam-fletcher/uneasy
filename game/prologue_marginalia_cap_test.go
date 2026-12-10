package game

import (
	"testing"

	"github.com/stretchr/testify/assert"
)

// The cases below are mirrored in frontend/src/lib/prologue/marginaliaCap.test.ts: the
// retinue's "+" and the server must agree on every one. If you add a case, add it there too.
func TestPlayerMarginaliaCap(t *testing.T) {
	cases := []struct {
		name       string
		card, open bool
		round      int
		want       int
	}{
		{"card asset, round 1", true, true, 1, 2},
		{"card asset, round 2", true, true, 2, 2},
		{"card asset, round 3", true, true, 3, 3},
		{"card asset, every claim made (Closing)", true, true, 0, 4},
		{"card asset, choosing over", true, false, 0, 4},
		{"card asset, choosing over but a stray round", true, false, 1, 4},
		{"tile asset, round 1", false, true, 1, 4},
		{"tile asset, round 3", false, true, 3, 4},
		{"tile asset, outside the Prologue", false, false, 0, 4},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			assert.Equal(t, c.want, PlayerMarginaliaCap(c.card, c.open, c.round))
		})
	}
}

func TestMarginaliaRoomOpensIn(t *testing.T) {
	cases := []struct {
		name         string
		total, round int
		want         int
		message      string
	}{
		{"2 notes in round 1: round 3", 2, 1, 3, "Room kept for the story of a take: opens in round 3"},
		{"2 notes in round 2: round 3", 2, 2, 3, "Room kept for the story of a take: opens in round 3"},
		{
			"3 notes in round 2: the end of the rounds",
			3,
			2,
			0,
			"Room kept for the story of a take: opens when the rounds end",
		},
		{
			"3 notes in round 1: the end of the rounds",
			3,
			1,
			0,
			"Room kept for the story of a take: opens when the rounds end",
		},
		{
			"3 notes in round 3: the end of the rounds",
			3,
			3,
			0,
			"Room kept for the story of a take: opens when the rounds end",
		},
		{
			"4 notes (a parked game) in round 1: the end of the rounds",
			4,
			1,
			0,
			"Room kept for the story of a take: opens when the rounds end",
		},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			assert.Equal(t, c.want, MarginaliaRoomOpensIn(c.total, c.round))
			assert.Equal(t, c.message, RoomKeptMessage(c.total, c.round))
		})
	}
}

// The table the client runs too: round × total × card or tile × whether choosing is open.
func TestCanAddPlayerMarginalia(t *testing.T) {
	for _, c := range []struct {
		name  string
		total int
		card  bool
		open  bool
		round int
		want  bool
	}{
		{"card, round 1, 1 note", 1, true, true, 1, true},
		{"card, round 1, 2 notes", 2, true, true, 1, false},
		{"card, round 2, 1 note", 1, true, true, 2, true},
		{"card, round 2, 2 notes", 2, true, true, 2, false},
		{"card, round 2, 3 notes", 3, true, true, 2, false},
		{"card, round 3, 2 notes", 2, true, true, 3, true},
		{"card, round 3, 3 notes", 3, true, true, 3, false},
		{"card, Closing, 3 notes", 3, true, true, 0, true},
		{"card, Closing, 4 notes", 4, true, true, 0, false},
		{"card, choosing over, 3 notes", 3, true, false, 0, true},
		{"tile, round 1, 3 notes", 3, false, true, 1, true},
		{"tile, round 1, 4 notes", 4, false, true, 1, false},
		{"tile, round 3, 3 notes", 3, false, true, 3, true},
		{"card, round 1, 4 notes (a parked game)", 4, true, true, 1, false},
	} {
		t.Run(c.name, func(t *testing.T) {
			assert.Equal(t, c.want, CanAddPlayerMarginalia(c.total, c.card, c.open, c.round))
		})
	}
}
