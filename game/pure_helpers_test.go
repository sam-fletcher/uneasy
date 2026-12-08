package game

// Coverage for previously-untested pure helpers across the game package,
// surfaced by a "which exported funcs have no test" audit (Step 4 / option 2 of
// the testability roadmap). These are cheap, hermetic unit tests for logic that
// the integration tests exercise only incidentally — or not at all.

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// ── ProposeDecree: NextAmender (mar amendment turn order) ─────────────────────

func TestNextAmender(t *testing.T) {
	pd := &ProposeDecreeResolutionData{AmendmentOrder: []int64{10, 20, 30}}

	assert.EqualValues(t, 10, pd.NextAmender(), "first unamended in order")

	pd.AmendedBy = []int64{10}
	assert.EqualValues(t, 20, pd.NextAmender())

	pd.AmendedBy = []int64{10, 20}
	assert.EqualValues(t, 30, pd.NextAmender())

	pd.AmendedBy = []int64{10, 20, 30}
	assert.EqualValues(t, 0, pd.NextAmender(), "chain complete")

	// Empty order → 0.
	assert.EqualValues(t, 0, (&ProposeDecreeResolutionData{}).NextAmender())

	// Out-of-order / stray AmendedBy entries don't matter — order is authoritative.
	pd2 := &ProposeDecreeResolutionData{AmendmentOrder: []int64{10, 20, 30}, AmendedBy: []int64{20, 99}}
	assert.EqualValues(t, 10, pd2.NextAmender(), "returns first in order not yet amended")
}

// ── Prologue: committed-heart validation ─────────────────────────────────────

func TestValidateCommittedHearts(t *testing.T) {
	t.Run("distinct cards are valid", func(t *testing.T) {
		err := ValidateCommittedHearts([]CommittedHeart{
			{PlayerID: 1, CardID: 1, Track: "power"},
			{PlayerID: 1, CardID: 2, Track: "esteem"},
			{PlayerID: 2, CardID: 3, Track: "power"},
		})
		assert.NoError(t, err)
	})

	t.Run("a card committed to two tracks is invalid", func(t *testing.T) {
		err := ValidateCommittedHearts([]CommittedHeart{
			{PlayerID: 1, CardID: 7, Track: "power"},
			{PlayerID: 1, CardID: 7, Track: "esteem"},
		})
		assert.Error(t, err)
	})

	t.Run("empty is valid", func(t *testing.T) {
		assert.NoError(t, ValidateCommittedHearts(nil))
	})
}

// ── Prologue: suit / track / sheet mappings ──────────────────────────────────

func TestAssetTypeForSuit(t *testing.T) {
	assert.Equal(t, prologueAssetHolding, AssetTypeForSuit(SuitClubs))
	assert.Equal(t, prologueAssetResource, AssetTypeForSuit(SuitDiamonds))
	assert.Equal(t, prologueAssetArtifact, AssetTypeForSuit(SuitSpades))
	assert.Equal(t, "peer", AssetTypeForSuit(SuitHearts))
	assert.Empty(t, AssetTypeForSuit('X'), "unknown suit → empty")
}

func TestSuitForTrack(t *testing.T) {
	assert.Equal(t, SuitClubs, SuitForTrack(PrologueTrackPower))
	assert.Equal(t, SuitDiamonds, SuitForTrack(PrologueTrackKnowledge))
	assert.Equal(t, SuitSpades, SuitForTrack(PrologueTrackEsteem))
	assert.EqualValues(t, 0, SuitForTrack("nonsense"), "unknown track → 0")
}

func TestAssetTypeForSheet_RoundTripsEverySheet(t *testing.T) {
	require.NotEmpty(t, PrologueSheets, "sanity: sheets are defined")
	for _, s := range PrologueSheets {
		assert.Equalf(t, s.ChoiceAssetType, AssetTypeForSheet(s.Type),
			"sheet %q should map to its own ChoiceAssetType", s.Type)
	}
	assert.Empty(t, AssetTypeForSheet("not_a_sheet"), "unknown sheet → empty")
}

// TestPrologueTileIDs pins the stable-ID contract: claims are stored by tile ID
// (migration 074), so every tile on every sheet needs a non-empty ID, unique
// within its sheet, and FindPrologueChoiceByID must resolve each one.
func TestPrologueTileIDs(t *testing.T) {
	require.Len(t, PrologueSheets, 3)
	for _, s := range PrologueSheets {
		seen := map[string]string{}
		for _, c := range s.Choices {
			require.NotEmptyf(t, c.ID, "tile %q on sheet %q has no ID", c.Name, s.Type)
			prev, dup := seen[c.ID]
			assert.Falsef(t, dup, "ID %q on sheet %q is used by both %q and %q", c.ID, s.Type, prev, c.Name)
			seen[c.ID] = c.Name
			got := FindPrologueChoiceByID(s.Type, c.ID)
			if assert.NotNilf(t, got, "ID %q on sheet %q should resolve", c.ID, s.Type) {
				assert.Equal(t, c.Name, got.Name)
			}
		}
	}
	assert.Nil(t, FindPrologueChoiceByID(PrologueSheetTitles, ""), "empty ID → nil")
	assert.Nil(t, FindPrologueChoiceByID(PrologueSheetTitles, "capital"), "an ID from another sheet → nil")
	assert.Nil(t, FindPrologueChoiceByID("not_a_sheet", "monarch"), "unknown sheet → nil")
}

// TestPrologueTileMatchSurvivesRename is the point of the IDs: a claim made by
// ID still resolves after the tile's name and cards change.
func TestPrologueTileMatchSurvivesRename(t *testing.T) {
	orig := hailingFromSheet[1] // seaside
	require.Equal(t, "seaside", orig.ID)
	t.Cleanup(func() { hailingFromSheet[1] = orig })

	claimedID := orig.ID // what a claim row stores
	hailingFromSheet[1].Name = "On the Shore"
	hailingFromSheet[1].Cards = [2]Card{{SuitSpades, "2"}, {SuitClubs, "3"}}

	got := FindPrologueChoiceByID(PrologueSheetHailingFrom, claimedID)
	require.NotNil(t, got)
	assert.Equal(t, "On the Shore", got.Name)
}

// TestLawsRumorsKind: the laws-and-rumors sheet says which tiles write a law and
// which a rumor in a field of its own (the ID and name carry no such meaning);
// no tile on another sheet has one.
func TestLawsRumorsKind(t *testing.T) {
	var laws, rumors int
	for _, s := range PrologueSheets {
		for _, c := range s.Choices {
			if s.Type != PrologueSheetLawsRumors {
				assert.Emptyf(t, c.Kind, "%q on sheet %q has a Kind", c.Name, s.Type)
				continue
			}
			switch c.Kind {
			case PrologueKindLaw:
				laws++
			case PrologueKindRumor:
				rumors++
			default:
				t.Errorf("%q has Kind %q, want law or rumor", c.Name, c.Kind)
			}
		}
	}
	assert.Equal(t, 6, laws)
	assert.Equal(t, 6, rumors)
}
