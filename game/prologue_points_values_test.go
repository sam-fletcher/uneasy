package game

import (
	"flag"
	"fmt"
	"os"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// The client's copy of the values file is generated from it (`make points-values` runs this test
// with -update-points-values). The path is relative to this package's directory.
const pointsValuesTS = "../frontend/src/lib/prologue/pointsValues.ts"

var updatePointsValues = flag.Bool("update-points-values", false, "rewrite the client's copy of the points values")

// pointsValuesTSText is the client's copy of v, formatted the way Prettier leaves it.
func pointsValuesTSText(v PointsValues) string {
	faces := func(m map[string]int) string {
		return fmt.Sprintf("{ A: %d, K: %d, Q: %d, J: %d }", m["A"], m["K"], m["Q"], m["J"])
	}
	var b strings.Builder
	b.WriteString("// GENERATED from game/prologue_points_values.json by `make points-values`. Do not edit it:\n")
	b.WriteString("// edit the JSON, run the command, and commit both. The Go suite fails while the two disagree.\n")
	b.WriteString("//\n")
	b.WriteString(
		"// Every number the Prologue's points use (the server alone computes the totals; the client draws them\n",
	)
	b.WriteString("// and keeps only the per-slot preview, points.ts). What each value means is in\n")
	b.WriteString("// game/prologue_points_values.go.\n\n")
	b.WriteString("export interface PointsValues {\n")
	b.WriteString("\tcardFace: Record<string, number>;\n")
	b.WriteString("\tpeerFace: Record<string, number>;\n")
	b.WriteString("\townAsset: number;\n")
	b.WriteString("\t/** By the kind a slot with no asset is stored as: 'moved' or 'held'. */\n")
	b.WriteString("\tnoAssetSlot: Record<string, number>;\n")
	b.WriteString("\ttakenFrom: number;\n")
	b.WriteString("\tlatenessTotal: number;\n")
	b.WriteString("\ttwoPlayerRound3Take: number;\n")
	b.WriteString("\tboardBase: number;\n")
	b.WriteString("}\n\n")
	b.WriteString("export const POINTS_VALUES: PointsValues = {\n")
	fmt.Fprintf(&b, "\tcardFace: %s,\n", faces(v.CardFace))
	fmt.Fprintf(&b, "\tpeerFace: %s,\n", faces(v.PeerFace))
	fmt.Fprintf(&b, "\townAsset: %d,\n", v.OwnAsset)
	fmt.Fprintf(
		&b,
		"\tnoAssetSlot: { moved: %d, held: %d },\n",
		v.NoAssetSlot[SlotKindMoved],
		v.NoAssetSlot[SlotKindHeld],
	)
	fmt.Fprintf(&b, "\ttakenFrom: %d,\n", v.TakenFrom)
	fmt.Fprintf(&b, "\tlatenessTotal: %d,\n", v.LatenessTotal)
	fmt.Fprintf(&b, "\ttwoPlayerRound3Take: %d,\n", v.TwoPlayerRound3Take)
	fmt.Fprintf(&b, "\tboardBase: %d,\n", v.BoardBase)
	b.WriteString("};\n")
	return b.String()
}

// The client reads the same numbers as the server: its copy is the values file, rewritten. A tweak is
// one edit of game/prologue_points_values.json and `make points-values`.
func TestPointsValues_theClientsCopyIsTheValuesFile(t *testing.T) {
	want := pointsValuesTSText(Values)
	if *updatePointsValues {
		require.NoError(t, os.WriteFile(pointsValuesTS, []byte(want), 0o644))
	}
	got, err := os.ReadFile(pointsValuesTS)
	require.NoError(t, err)
	assert.Equal(
		t,
		want,
		string(got),
		"frontend/src/lib/prologue/pointsValues.ts is out of step with game/prologue_points_values.json: run `make points-values`",
	)
}

// The shipped file and the case tables' fixture both parse, with every face and kind in them.
func TestPointsValues_filesAreComplete(t *testing.T) {
	_, err := ParsePointsValues(pointsValuesJSON)
	require.NoError(t, err)
	fixture, err := os.ReadFile("testdata/prologue_points_values.json")
	require.NoError(t, err)
	_, err = ParsePointsValues(fixture)
	require.NoError(t, err)
}

func TestParsePointsValues_refusesATypoAndAMissingEntry(t *testing.T) {
	_, err := ParsePointsValues([]byte(strings.Replace(string(pointsValuesJSON), "takenFrom", "takenForm", 1)))
	require.Error(t, err, "an unknown key is refused, not read as zero")
	_, err = ParsePointsValues([]byte(strings.Replace(string(pointsValuesJSON), `"K": 98`, `"X": 98`, 1)))
	require.Error(t, err, "a face missing from cardFace is refused")
	_, err = ParsePointsValues([]byte(strings.Replace(string(pointsValuesJSON), `"held"`, `"owned"`, 1)))
	require.Error(t, err, "a slot kind missing from noAssetSlot is refused")
}

// A value change is one edit of the file: the same facts, scored under a file with one number
// changed, move by exactly that number, with no other change in the code.
func TestPointsValues_aTweakMovesTheTotals(t *testing.T) {
	facts := PointsFacts{
		Players:   []int64{1, 2, 3},
		OpenRound: 2,
		Cards:     []PointsCard{{PlayerID: 1, Suit: 'C', Value: "K", MovedRound: 1}},
		Slots:     []PointsSlot{{PlayerID: 1, Kind: SlotKindMoved}, {PlayerID: 2, Kind: SlotKindHeld}},
		Assets:    []PointsAsset{{OwnerID: 1, Type: "artifact"}},
		Takes:     []PointsTake{{FromID: 3}},
		Claims:    []PointsClaim{{PlayerID: 1, Round: 1}},
	}
	base := TrackPoints(facts)
	edit := func(from, to string) map[int64]map[string]int {
		raw := strings.Replace(string(pointsValuesJSON), from, to, 1)
		require.NotEqual(t, string(pointsValuesJSON), raw, "the edit must change the file")
		v, err := ParsePointsValues([]byte(raw))
		require.NoError(t, err)
		f := facts
		f.Values = &v
		return TrackPoints(f)
	}
	// Each tweak is a single number in the file, moving the one total it prices.
	assert.Equal(t, base[1]["power"]+1, edit(`"K": 98`, `"K": 99`)[1]["power"], "a card face")
	assert.Equal(t, base[1]["esteem"]+1, edit(`"ownAsset": 7`, `"ownAsset": 8`)[1]["esteem"], "a tile's own asset")
	assert.Equal(t, base[3]["power"]+3, edit(`"takenFrom": 5`, `"takenFrom": 8`)[3]["power"], "being taken from")
	assert.Equal(t, base[1]["knowledge"]+4, edit(`"moved": 16`, `"moved": 20`)[1]["knowledge"], "a slot that moved")
	assert.Equal(t, base[2]["knowledge"]-2, edit(`"held": 8`, `"held": 6`)[2]["knowledge"], "a slot already held")
}

// A card the deck lacks scores nothing, rather than panicking the ranking or the board.
func TestTrackPoints_aFaceTheDeckLacksScoresNothing(t *testing.T) {
	got := TrackPoints(PointsFacts{
		Players: []int64{1}, OpenRound: ClosedRound,
		Cards: []PointsCard{
			{PlayerID: 1, Suit: 'C', Value: "7", MovedRound: 1},
			{PlayerID: 1, Suit: 'H', Value: "7", PeerTrack: "power", MovedRound: 1},
		},
	})
	assert.Equal(t, map[string]int{"power": 0, "knowledge": 0, "esteem": 0}, got[1])
}
