package handler

import (
	"encoding/json"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// The names in a log body keep their bare marks, and their assets' ids are lifted out in the
// body's order (DECISIONS "Asset peeks").
func TestNormalizeLogBodyLiftsAssetRefs(t *testing.T) {
	body, refs := normalizeLogBody(
		assetMark(12, "Steward") + " and " + assetMark(0, "A Draft") + " met " + assetMark(31, "Steward") + ".")

	assert.Equal(t, "**Steward** and **A Draft** met **Steward**.", body)
	assert.Equal(t, []assetRef{{ID: 12, Name: "Steward"}, {ID: 0, Name: "A Draft"}, {ID: 31, Name: "Steward"}}, refs,
		"two assets can share a name: each mark keeps its own id, and a draft keeps its place")

	_, refs = normalizeLogBody(assetMark(0, "A Draft") + " arrived.")
	assert.Nil(t, refs, "a line naming no asset says nothing about them")
}

// No name leaves its tag, or its id, in the stored body.
func TestNormalizeLogBodyLeavesNoTag(t *testing.T) {
	for _, br := range []string{"\n", "\r\n", "\u2028"} {
		body, refs := normalizeLogBody(assetMark(12, "Lord"+br+"X") + " left.")
		assert.Equal(t, "**Lord X** left.", body)
		assert.Equal(t, []assetRef{{ID: 12, Name: "Lord X"}}, refs)
	}

	// A name of nothing but the invisible characters.
	body, refs := normalizeLogBody(assetMark(12, assetRefFence+quoteOpen) + " left.")
	assert.Equal(t, fallbackAssetName+" left.", body)
	assert.Empty(t, refs)

	// A tag with no mark to go with it, however it got there.
	body, _ = normalizeLogBody(assetRefFence + "12" + assetRefFence + "**** left.")
	assert.Equal(t, "**** left.", body)
}

// Nothing a player types can pass for a tag: not in a quote, not in a name.
func TestAssetRefsCannotBeTyped(t *testing.T) {
	forged := assetRefFence + "99" + assetRefFence + "**Crown**"

	body, refs := normalizeLogBody("Said " + curlyQuote(forged) + ".")
	assert.Empty(t, refs)
	assert.NotContains(t, body, assetRefFence)

	body, refs = normalizeLogBody(assetMark(7, "x"+assetRefFence+"99"+assetRefFence) + " left.")
	assert.Equal(t, []assetRef{{ID: 7, Name: "x99"}}, refs)
	assert.NotContains(t, body, assetRefFence)
}

func TestMarshalSystemDataAddsAssetRefs(t *testing.T) {
	refs := []assetRef{{ID: 12, Name: "Steward"}}

	raw, err := marshalSystemData(map[string]any{"round": 2}, refs)
	require.NoError(t, err)
	assert.JSONEq(t, `{"round":2,"asset_refs":[{"id":12,"name":"Steward"}]}`, string(raw))

	raw, err = marshalSystemData(struct {
		Asset int64 `json:"asset_id"`
	}{3}, refs)
	require.NoError(t, err)
	assert.JSONEq(t, `{"asset_id":3,"asset_refs":[{"id":12,"name":"Steward"}]}`, string(raw))

	raw, err = marshalSystemData(nil, refs)
	require.NoError(t, err)
	var fields map[string]any
	require.NoError(t, json.Unmarshal(raw, &fields))
	assert.Len(t, fields, 1)

	// A post that names no asset is written exactly as it was.
	raw, err = marshalSystemData(map[string]any{"round": 2}, nil)
	require.NoError(t, err)
	assert.JSONEq(t, `{"round":2}`, string(raw))
}
