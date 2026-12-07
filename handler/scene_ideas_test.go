package handler

import (
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
	"uneasy/model"
)

func texts(ideas []SceneIdea) string {
	var b strings.Builder
	for _, i := range ideas {
		b.WriteString(i.Text + "\n")
	}
	return b.String()
}

// The open row's ideas are public data only. Each case below puts one thing a
// scene idea must never mention beside a thing it may, and checks both.
func TestBuildOpenSceneIdeas_FiltersHiddenInformation(t *testing.T) {
	row := int16(3)
	src := sceneIdeaSource{
		FocusID: 1,
		Players: []dbgen.Player{{ID: 1, DisplayName: "alice"}, {ID: 2, DisplayName: "bob"}},
		Assets: []dbgen.Asset{
			{ID: 10, AssetType: model.AssetPeer, Name: "Ser Ott"},
			{ID: 11, AssetType: model.AssetHolding, Name: "The Ruined Keep", IsDestroyed: true},
			{ID: 12, AssetType: model.AssetArtifact, Name: "Bare Crown"}, // no notes at all
		},
		Notes: []dbgen.Marginalium{
			{ID: 100, AssetID: 10, Text: "loyal to a fault"},
			{ID: 101, AssetID: 10, Text: "TORN NOTE", IsTorn: true},
			{ID: 102, AssetID: 11, Text: "DESTROYED ASSETS NOTE"},
		},
		Laws: []dbgen.Law{
			{ID: 20, Text: "No swords at court", IsActive: true},
			{ID: 21, Text: "REPEALED LAW", IsActive: false},
		},
		Rumors: []dbgen.Rumor{
			{ID: 30, Text: "the queen is ill", IsActive: true},
			{ID: 31, Text: "RETRACTED RUMOR", IsActive: false},
		},
		Tones: []dbgen.ToneTopic{
			{ID: 40, Topic: "Dragons", Status: model.ToneInclude},
			{ID: 41, Topic: "DEFAULT TONE", Status: model.ToneDefault},
			{ID: 42, Topic: "AVOID DETAIL TONE", Status: model.ToneAvoidDetail},
			{ID: 43, Topic: "NEVER TONE", Status: model.ToneNever},
		},
		Plans: []dbgen.Plan{
			{ID: 50, PlanType: model.PlanMakeWar, PreparerID: 2, RowNumber: &row, Status: model.PlanPending},
			{ID: 51, PlanType: model.PlanProposeDecree, PreparerID: 1, RowNumber: &row, Status: model.PlanPending},
			{ID: 52, PlanType: model.PlanSeekAnswers, PreparerID: 2, RowNumber: &row, Status: model.PlanResolved},
			{ID: 53, PlanType: model.PlanSpreadRumors, PreparerID: 2, RowNumber: &row, Status: model.PlanCancelled},
			{ID: 54, PlanType: model.PlanHostFestivity, PreparerID: 2, Status: model.PlanPending}, // not on the record
		},
	}

	ideas := buildOpenSceneIdeas(src)
	all := texts(ideas)

	for _, hidden := range []string{
		"TORN NOTE", "DESTROYED ASSETS NOTE", "Ruined Keep", "REPEALED LAW", "RETRACTED RUMOR",
		"DEFAULT TONE", "AVOID DETAIL TONE", "NEVER TONE", "default tone", "avoid detail tone", "never tone",
		"Seek Answers", "Spread Rumors", "Host Festivity", "Bare Crown",
	} {
		assert.NotContains(t, all, hidden)
	}

	assert.Contains(t, all, "Set a scene that shows why Ser Ott is said to be “loyal to a fault”.")
	assert.Contains(t, all, "Set a scene of your character living under (or breaking) the law: “No swords at court”")
	assert.Contains(t, all, "Set a scene of your character reacting to the rumor: “the queen is ill”")
	assert.Contains(t, all, "Set a scene that touches on dragons.")
	assert.Contains(t, all, "readies a long-laid scheme for bob's Make War.")
	assert.Contains(
		t,
		all,
		"readies a long-laid scheme for your Propose Decree.",
		`the focus player's own plan reads "your"`,
	)
	assert.Len(t, ideas, 6, "one note, one law, one rumor, one tone, two plans")

	keys := map[string]bool{}
	for _, i := range ideas {
		assert.False(t, keys[i.Key], "keys are unique: %s", i.Key)
		keys[i.Key] = true
	}
}

func TestBuildOpenSceneIdeas_AssetIdeaCarriesNameAndOneIdeaPerNote(t *testing.T) {
	ideas := buildOpenSceneIdeas(sceneIdeaSource{
		Assets: []dbgen.Asset{{ID: 10, AssetType: model.AssetResource, Name: "Grain Stores"}},
		Notes: []dbgen.Marginalium{
			{ID: 1, AssetID: 10, Text: "running low"},
			{ID: 2, AssetID: 10, Text: "guarded day and night"},
		},
	})
	require.Len(t, ideas, 2)
	for _, i := range ideas {
		assert.Equal(t, "resource", i.Kind)
		assert.Equal(t, int64(10), i.AssetID)
		assert.Equal(t, "Grain Stores", i.AssetName)
		assert.Contains(t, i.Text, "Grain Stores", "the name sits in the text so the client can italicise it")
		assert.NotContains(t, i.Text, "*", "the server never sends markup")
	}
}

func TestBuildOpenSceneIdeas_EmptyTableYieldsEmptyList(t *testing.T) {
	ideas := buildOpenSceneIdeas(sceneIdeaSource{})
	assert.NotNil(t, ideas, "an empty table is [] on the wire, not null")
	assert.Empty(t, ideas)
}

// Owner ruling (2026-12-07): text set into an idea is tidied in the sentence, never in storage.
// A Tone is lowercased whole (player-added ones too, so "Ser Ott's oath" loses its capitals), and
// every piece set into a template loses the whitespace and full stops at its ends.
func TestBuildOpenSceneIdeas_ToneIsLowercasedAndTidiedInTheSentence(t *testing.T) {
	tones := []dbgen.ToneTopic{
		{ID: 1, Topic: "Ser Ott's Oath", Status: model.ToneInclude},
		{ID: 2, Topic: "  Emotional abuse. ", Status: model.ToneInclude},
		{ID: 3, Topic: "NSFW", Status: model.ToneInclude},
	}
	ideas := buildOpenSceneIdeas(sceneIdeaSource{Tones: tones})
	assert.Equal(t, "Set a scene that touches on ser ott's oath.\n"+
		"Set a scene that touches on emotional abuse.\n"+
		"Set a scene that touches on nsfw.\n", texts(ideas))
	// Nothing stored changes: the source rows are untouched.
	assert.Equal(t, "Ser Ott's Oath", tones[0].Topic)
	assert.Equal(t, "  Emotional abuse. ", tones[1].Topic)
}

func TestBuildOpenSceneIdeas_PiecesLoseBoundaryWhitespaceAndFullStops(t *testing.T) {
	ideas := buildOpenSceneIdeas(sceneIdeaSource{
		Assets: []dbgen.Asset{{ID: 10, AssetType: model.AssetPeer, Name: "Ser Ott"}},
		Notes:  []dbgen.Marginalium{{ID: 1, AssetID: 10, Text: "Loyal, for now."}},
		Laws:   []dbgen.Law{{ID: 2, Text: " No swords at court.. ", IsActive: true}},
		Rumors: []dbgen.Rumor{{ID: 3, Text: "The queen is ill.", IsActive: true}},
	})
	assert.Equal(t, "Set a scene that shows why Ser Ott is said to be “Loyal, for now”.\n"+
		"Set a scene of your character living under (or breaking) the law: “No swords at court”\n"+
		"Set a scene of your character reacting to the rumor: “The queen is ill”\n", texts(ideas))
	// Only the ends: a full stop inside a piece stays ("Mr. Vale", "a.k.a.").
	mid := buildOpenSceneIdeas(sceneIdeaSource{
		Rumors: []dbgen.Rumor{{ID: 4, Text: "Mr. Vale is a.k.a. the Crow.", IsActive: true}},
	})
	assert.Equal(t, "Set a scene of your character reacting to the rumor: “Mr. Vale is a.k.a. the Crow”", mid[0].Text)
}

// A piece that is only full stops and spaces has nothing to say: the idea is skipped, never an empty quote.
func TestBuildOpenSceneIdeas_APieceOfOnlyFullStopsIsSkipped(t *testing.T) {
	ideas := buildOpenSceneIdeas(sceneIdeaSource{
		Assets: []dbgen.Asset{{ID: 10, AssetType: model.AssetPeer, Name: "Ser Ott"}},
		Notes:  []dbgen.Marginalium{{ID: 1, AssetID: 10, Text: " . . "}},
		Laws:   []dbgen.Law{{ID: 2, Text: "...", IsActive: true}},
		Rumors: []dbgen.Rumor{{ID: 3, Text: ".", IsActive: true}},
		Tones:  []dbgen.ToneTopic{{ID: 4, Topic: " . ", Status: model.ToneInclude}},
	})
	assert.Empty(t, ideas)
}

// A plan idea names its preparer by id (so the client draws the name in their colour), unless the
// preparer is the focus player, whose plan reads "your" with nobody to colour.
func TestBuildOpenSceneIdeas_PlanIdeaCarriesItsPreparer(t *testing.T) {
	row := int16(3)
	ideas := buildOpenSceneIdeas(sceneIdeaSource{
		FocusID: 1,
		Players: []dbgen.Player{{ID: 1, DisplayName: "alice"}, {ID: 2, DisplayName: "bob"}},
		Plans: []dbgen.Plan{
			{ID: 50, PlanType: model.PlanMakeWar, PreparerID: 2, RowNumber: &row, Status: model.PlanPending},
			{ID: 51, PlanType: model.PlanProposeDecree, PreparerID: 1, RowNumber: &row, Status: model.PlanPending},
		},
	})
	require.Len(t, ideas, 2)
	assert.Equal(t, int64(2), ideas[0].PlayerID)
	assert.Contains(t, ideas[0].Text, "for bob's Make War.")
	assert.Zero(t, ideas[1].PlayerID)
	assert.Contains(t, ideas[1].Text, "for your Propose Decree.")
}
