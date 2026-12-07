package hub

// The scene_setup.draft relay: the hub decodes the focus player's draft into
// model.SceneSetupDraftPayload and re-marshals it for every watcher, so a field
// the Go struct doesn't have is silently dropped on the way. The scene idea, its
// italic asset name, the player whose name is coloured, the reroll button and the
// typed situation all ride on this struct, so this test pins each one.

import (
	"encoding/json"
	"testing"
	"testing/synctest"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"uneasy/model"
)

func TestSceneSetupDraftRelaysTheIdeaAndSituation(t *testing.T) {
	var got model.SceneSetupDraftPayload
	synctest.Test(t, func(t *testing.T) {
		m := NewManager()
		h := m.GetOrCreate(7)
		sender, watcher := testClient(h, 1), testClient(h, 2)
		h.Register(sender)
		h.Register(watcher)
		defer stop(h, sender, watcher)

		// player_id is the sender's claim and must be overwritten with 1. The idea has
		// a newline inside one paragraph and two identical paragraphs: both must survive.
		sender.handleCommand([]byte(`{"type":"scene_setup.draft","payload":{
			"player_id":99,
			"idea":["Open on a rumor: \"a\nb\".","Open on a rumor: \"a\nb\"."],
			"idea_asset":"The Gilded Cage",
			"idea_player_id":2,
			"idea_reroll":true,
			"situation":"Rain on the harbour."}}`))
		synctest.Wait()

		found := false
		for _, msg := range drain(watcher.send) {
			var env struct {
				Type    string                       `json:"type"`
				Payload model.SceneSetupDraftPayload `json:"payload"`
			}
			if json.Unmarshal(msg, &env) == nil && env.Type == model.EventSceneSetupDraft {
				got, found = env.Payload, true
			}
		}
		require.True(t, found, "the watcher never received the scene draft")
	})

	assert.Equal(t, int64(1), got.PlayerID, "the server stamps the sender")
	assert.Equal(t, []string{"Open on a rumor: \"a\nb\".", "Open on a rumor: \"a\nb\"."}, got.Idea)
	assert.Equal(t, "The Gilded Cage", got.IdeaAsset)
	assert.Equal(t, int64(2), got.IdeaPlayerID)
	assert.True(t, got.IdeaReroll)
	assert.Equal(t, "Rain on the harbour.", got.Situation)
}
