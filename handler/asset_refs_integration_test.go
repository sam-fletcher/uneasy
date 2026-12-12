//go:build integration

package handler

import (
	"context"
	"encoding/json"
	"net/http"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
)

// refsOf is the asset_refs a stored post carries.
func refsOf(t *testing.T, post dbgen.ScenePost) []assetRef {
	t.Helper()
	var data struct {
		Refs []assetRef `json:"asset_refs"`
	}
	require.NoError(t, json.Unmarshal(post.SystemData, &data))
	return data.Refs
}

// Through the real routes: a line that names an asset says which one, its body keeps the bare
// mark, and two players' assets with one name stay two (DECISIONS "Asset peeks").
func TestAssetLogPostsCarryAssetRefs(t *testing.T) {
	h := newAssetHarness(t, 2)

	ids := make([]int64, 2)
	for i := range ids {
		code, body := h.do("POST", i, h.tablePath(), map[string]any{
			"asset_type": "peer", "name": "Steward", "marginalia": []string{"keeps the keys"},
		})
		require.Equalf(t, http.StatusCreated, code, "create: %v", body)
		ids[i] = assetIDFromBody(t, body)
	}
	require.NotEqual(t, ids[0], ids[1])

	code, body := h.do("PUT", 0, assetPath(ids[0], ""), map[string]any{"name": "Chamberlain"})
	require.Equalf(t, http.StatusOK, code, "rename: %v", body)

	posts, err := h.q.ListGamePosts(context.Background(), h.tg.Game.ID)
	require.NoError(t, err)
	var created []dbgen.ScenePost
	for _, p := range posts {
		assert.NotContains(t, p.Body, assetRefFence)
		if p.SystemCode != nil && *p.SystemCode == "asset.created" {
			created = append(created, p)
		}
	}
	require.Len(t, created, 2)
	for i, p := range created {
		assert.Contains(t, p.Body, "**Steward**")
		assert.Equal(t, []assetRef{{ID: ids[i], Name: "Steward"}}, refsOf(t, p))
	}

	// Both of a rename's names are the one asset, and the post keeps its own fields.
	renamed := h.postBySystemCode("asset.renamed")
	assert.Equal(t, []assetRef{{ID: ids[0], Name: "Steward"}, {ID: ids[0], Name: "Chamberlain"}}, refsOf(t, renamed))
	assert.Contains(t, string(renamed.SystemData), `"editor_id"`)
}
