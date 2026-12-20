package handler

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
	"uneasy/model"
)

func TestMarkStandIn(t *testing.T) {
	plan := &dbgen.Plan{PreparerID: 1}
	rs := func(ids ...int64) model.RowState { return model.RowState{ActingPlayerIDs: ids} }

	t.Run("a stand-in among those acting is marked, with the preparer named", func(t *testing.T) {
		got := markStandIn(rs(3, 2), plan, 3)
		assert.Equal(t, []int64{3}, got.DemandedPlayerIDs)
		require.NotNil(t, got.DemandedFromID)
		assert.EqualValues(t, 1, *got.DemandedFromID)
	})
	t.Run("the preparer, nobody, and someone not acting are never marked", func(t *testing.T) {
		got := markStandIn(rs(1, 2), plan, 1, 0, 3)
		assert.Empty(t, got.DemandedPlayerIDs)
		assert.Nil(t, got.DemandedFromID)
	})
	t.Run("a holder passed twice is marked once", func(t *testing.T) {
		got := markStandIn(rs(3), plan, 3, 3)
		assert.Equal(t, []int64{3}, got.DemandedPlayerIDs)
	})
}
