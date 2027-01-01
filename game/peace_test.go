package game

import (
	"testing"

	"github.com/stretchr/testify/assert"
)

// RULINGS, Make War, "Peace is one price per player": who the talks wait on at each step.
func TestPeaceAwaited(t *testing.T) {
	active := []int64{1, 2, 3} // 1 proposes
	yes := map[int64]bool{1: true, 2: true}
	answered := map[int64]bool{2: true, 3: true} // 3 suggested changes

	assert.Equal(t, []int64{2, 3},
		PeaceAwaited(PeaceStepAnswering, active, 1, nil, map[int64]bool{1: true}), "nobody has answered")
	assert.Empty(t, PeaceAwaited(PeaceStepAnswering, active, 1, answered, yes),
		"a player who suggested changes has answered")
	assert.Equal(t, []int64{1}, PeaceAwaited(PeaceStepRevising, active, 1, answered, yes))
	assert.Equal(t, []int64{3}, PeaceAwaited(PeaceStepFinal, active, 1, answered, yes),
		"everyone without a yes to the final offer, whatever they answered before")
}

// A price for nothing is the same as no price, so a joiner who pays nothing unmatches nobody's
// earlier answer; the order the prices and broken assets were sent in doesn't matter.
func TestSamePrices(t *testing.T) {
	give := PeacePrice{PlayerID: 2, Kind: PeacePriceGive, AssetID: 7, ToPlayerID: 1}
	brk := PeacePrice{PlayerID: 1, Kind: PeacePriceBreak, Breaks: []PeaceBreak{{4, 40}, {3, 30}}}
	reordered := PeacePrice{PlayerID: 1, Kind: PeacePriceBreak, Breaks: []PeaceBreak{{3, 30}, {4, 40}}}

	assert.True(t, SamePrices(nil, []PeacePrice{{PlayerID: 3, Kind: PeacePriceNothing}}))
	assert.True(t, SamePrices(
		[]PeacePrice{give, brk}, []PeacePrice{reordered, {PlayerID: 3, Kind: PeacePriceNothing}, give},
	))
	elsewhere := give
	elsewhere.ToPlayerID = 3
	assert.False(t, SamePrices([]PeacePrice{give}, []PeacePrice{elsewhere}))
	torn := PeacePrice{PlayerID: 1, Kind: PeacePriceBreak, Breaks: []PeaceBreak{{3, 31}, {4, 40}}}
	assert.False(t, SamePrices([]PeacePrice{brk}, []PeacePrice{torn}))
	assert.False(t, SamePrices([]PeacePrice{give}, nil))
}
