package handler

import (
	"encoding/json"
	"os"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
)

// TestTitleRoomOfNotes_MatchesTheSharedCases holds the server's answer to "where can a claimed title
// go on this peer?" to the table the screen's copy of the decision (frontend/src/lib/shakeUp/shakeUpTitle.ts)
// is held to, so the two can't drift: the screen draws live, the server decides at the announce and
// again at commit.
func TestTitleRoomOfNotes_MatchesTheSharedCases(t *testing.T) {
	raw, err := os.ReadFile("../game/testdata/title_room_cases.json")
	require.NoError(t, err)
	var file struct {
		Cases []struct {
			Name  string `json:"name"`
			Notes []struct {
				Position int16   `json:"position"`
				Torn     bool    `json:"torn"`
				Title    *string `json:"title"`
			} `json:"notes"`
			FreePos int16   `json:"free_pos"`
			Plain   []int16 `json:"plain"`
			CanBear bool    `json:"can_bear"`
		} `json:"cases"`
	}
	require.NoError(t, json.Unmarshal(raw, &file))
	require.NotEmpty(t, file.Cases, "an empty table would pass every check below")
	for _, c := range file.Cases {
		t.Run(c.Name, func(t *testing.T) {
			notes := make([]dbgen.Marginalium, len(c.Notes))
			for i, n := range c.Notes {
				notes[i] = dbgen.Marginalium{ID: int64(i + 1), Position: n.Position, IsTorn: n.Torn, Title: n.Title}
			}
			room := titleRoomOfNotes(notes)
			assert.Equal(t, c.FreePos, room.freePos)
			plain := []int16{}
			for _, m := range room.plain {
				plain = append(plain, m.Position)
			}
			want := c.Plain
			if want == nil {
				want = []int16{}
			}
			assert.Equal(t, want, plain)
			assert.Equal(t, c.CanBear, room.canBear())
		})
	}
}
