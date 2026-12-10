package game

import (
	"encoding/json"
	"os"
	"testing"

	"github.com/stretchr/testify/require"
)

// The take note's question frames each tile by its sheet (frontend/src/lib/prologue/takeQuestion.ts).
// takeFrames.json pins the phrase for every tile; the frontend test checks the function against
// it, and this checks that it lists exactly the tiles the sheets have. A tile renamed or added
// here fails this test until its phrase is read and pinned there.
func TestTakeFramesFixtureListsEveryTile(t *testing.T) {
	raw, err := os.ReadFile("../frontend/src/lib/prologue/takeFrames.json")
	require.NoError(t, err)
	var fixture []struct {
		Sheet  string `json:"sheet"`
		Name   string `json:"name"`
		Phrase string `json:"phrase"`
	}
	require.NoError(t, json.Unmarshal(raw, &fixture))

	type tile struct{ sheet, name string }
	var want, got []tile
	for _, s := range PrologueSheets {
		for _, c := range s.Choices {
			want = append(want, tile{s.Type, c.Name})
		}
	}
	for _, f := range fixture {
		require.NotEmpty(t, f.Phrase, "%s: %s", f.Sheet, f.Name)
		got = append(got, tile{f.Sheet, f.Name})
	}
	require.Len(t, want, 36)
	require.Equal(t, want, got, "the fixture must list the sheets' tiles, in the sheets' order")
}
