package game

import (
	"encoding/json"
	"os"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// The case tables are shared with the client's copy of the cap (marginaliaCap.test.ts reads the
// same file), so the retinue's "+" and the server cannot drift apart: change a case here and both
// suites see it.
type marginaliaCapCases struct {
	Cap []struct {
		Name  string `json:"name"`
		Card  bool   `json:"card"`
		Open  bool   `json:"open"`
		Round int    `json:"round"`
		Want  int    `json:"want"`
	} `json:"cap"`
	CanAdd []struct {
		Name  string `json:"name"`
		Total int    `json:"total"`
		Card  bool   `json:"card"`
		Open  bool   `json:"open"`
		Round int    `json:"round"`
		Want  bool   `json:"want"`
	} `json:"canAdd"`
	RoomOpens []struct {
		Name    string `json:"name"`
		Total   int    `json:"total"`
		Round   int    `json:"round"`
		OpensIn int    `json:"opens_in"`
		Message string `json:"message"`
	} `json:"roomOpens"`
}

func loadMarginaliaCapCases(t *testing.T) marginaliaCapCases {
	t.Helper()
	raw, err := os.ReadFile("testdata/marginalia_cap_cases.json")
	require.NoError(t, err)
	var c marginaliaCapCases
	require.NoError(t, json.Unmarshal(raw, &c))
	return c
}

func TestPlayerMarginaliaCap(t *testing.T) {
	for _, c := range loadMarginaliaCapCases(t).Cap {
		t.Run(c.Name, func(t *testing.T) {
			assert.Equal(t, c.Want, PlayerMarginaliaCap(c.Card, c.Open, c.Round))
		})
	}
}

func TestMarginaliaRoomOpensIn(t *testing.T) {
	for _, c := range loadMarginaliaCapCases(t).RoomOpens {
		t.Run(c.Name, func(t *testing.T) {
			assert.Equal(t, c.OpensIn, MarginaliaRoomOpensIn(c.Total, c.Round))
			assert.Equal(t, c.Message, RoomKeptMessage(c.Total, c.Round))
		})
	}
}

func TestCanAddPlayerMarginalia(t *testing.T) {
	for _, c := range loadMarginaliaCapCases(t).CanAdd {
		t.Run(c.Name, func(t *testing.T) {
			assert.Equal(t, c.Want, CanAddPlayerMarginalia(c.Total, c.Card, c.Open, c.Round))
		})
	}
}
