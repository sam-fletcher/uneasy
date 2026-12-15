package game

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// maxExampleLen bounds every suggestion string in both example pools.
//
// SuggestionPicker.svelte shows one example at a time on a single line at a
// fixed height, shrinking the type only as far as it must to avoid wrapping.
// The floor is 12px (MIN_PX); past that the text ellipsizes. At a 360 screen
// the asset step's example box is 258px, inside the 344px play content box,
// and the two widest entries, 34 and 33 characters, measure about 219px and
// 223px at the full 14px. So 34 still fits at full size with room to spare.
// A longer entry would silently ellipsize on a phone, so the pools are capped
// where the layout was measured rather than where the DB column ends.
const maxExampleLen = 34

func TestExamplePoolsFitOneLine(t *testing.T) {
	pools := map[string]map[string][]string{
		"prologue":   AssetExamples,
		"marginalia": MarginaliaExamples,
	}
	for pool, byType := range pools {
		for assetType, examples := range byType {
			for _, s := range examples {
				n := len([]rune(s))
				assert.LessOrEqual(t, n, maxExampleLen, "%s/%s: %q is %d chars, over the %d-char one-line budget",
					pool, assetType, s, n, maxExampleLen)
			}
		}
	}
}

// TestExampleStringsAreUniqueAcrossAssetTypes fails a string that is in two
// pools of one kind. What is already in play is read across the whole game
// while a pool is per asset type, so using the string once would withdraw it
// from both (handler/asset_suggestions.go). Names and marginalia are read
// apart, so the two kinds may share a string.
func TestExampleStringsAreUniqueAcrossAssetTypes(t *testing.T) {
	kinds := map[string]map[string][]string{
		"name":       AssetExamples,
		"marginalia": MarginaliaExamples,
	}
	for kind, byType := range kinds {
		seenIn := map[string]string{}
		for _, assetType := range []string{"peer", "holding", "artifact", "resource"} {
			require.NotEmptyf(t, byType[assetType], "no %s examples for %s", kind, assetType)
		}
		for assetType, examples := range byType {
			for _, s := range examples {
				key := NormalizeExample(s)
				other, seen := seenIn[key]
				assert.Falsef(t, seen, "%s example %q is in both the %s and the %s pool",
					kind, s, other, assetType)
				seenIn[key] = assetType
			}
		}
	}
}
