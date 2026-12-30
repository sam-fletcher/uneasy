package game

import (
	"slices"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// TestSuccessionCases pins the order of the line of succession to
// testdata/succession_cases.json, which frontend/src/lib/assets/succession.test.ts
// reads too: the server decides who reigns and the client draws the crowns, each
// from its own copy of the order. "order" is the whole list, so a title added or
// dropped on one side fails there; the cases say which claim ranks higher.
//
// This half ranks them with SuccessionRank alone. It does not run currentMonarch
// (handler/monarch.go), which reads the claims from the database.
func TestSuccessionCases(t *testing.T) {
	var shared struct {
		Order []string `json:"order"`
		Cases []struct {
			Name   string   `json:"name"`
			Titles []string `json:"titles"`
			Line   []string `json:"line"`
		} `json:"cases"`
	}
	strictDecode(t, "testdata/succession_cases.json", &shared)
	require.NotEmpty(t, shared.Order)
	require.NotEmpty(t, shared.Cases)

	assert.Equal(t, shared.Order, SuccessionOrder)

	for _, tc := range shared.Cases {
		t.Run(tc.Name, func(t *testing.T) {
			line := []string{}
			for _, id := range tc.Titles {
				if _, ok := SuccessionRank(id); ok {
					line = append(line, id)
				}
			}
			slices.SortFunc(line, func(a, b string) int {
				rankA, _ := SuccessionRank(a)
				rankB, _ := SuccessionRank(b)
				return rankA - rankB
			})
			assert.Equal(t, tc.Line, line)
		})
	}
}
