package handler

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestParseMentionTokens(t *testing.T) {
	got, ok := parseMentionTokens("hi <@p:12> and <@a:7>, again <@p:12>; not <@p:x>, <@q:3>, <@p:>, <@ p:4>")
	require.True(t, ok)
	assert.Equal(t, []mentionToken{{'p', 12}, {'a', 7}}, got, "distinct, in order; malformed shapes are plain text")

	_, ok = parseMentionTokens("<@p:99999999999999999999>")
	assert.False(t, ok, "an id that overflows names nothing, so the caller refuses it")

	got, ok = parseMentionTokens("no tokens at all")
	assert.True(t, ok)
	assert.Empty(t, got)
}

func TestParseVoice(t *testing.T) {
	v, msg := parseVoice("says", true)
	assert.Empty(t, msg)
	require.NotNil(t, v)
	assert.Equal(t, "says", *v)

	v, msg = parseVoice("", true)
	assert.Empty(t, msg, "a peer's post may omit it: stored NULL, a plain in-character post")
	assert.Nil(t, v)
	_, msg = parseVoice("shouts", true)
	assert.NotEmpty(t, msg)
	_, msg = parseVoice("does", false)
	assert.NotEmpty(t, msg, "table-talk takes no voice")
	v, msg = parseVoice("", false)
	assert.Empty(t, msg)
	assert.Nil(t, v)
}

func TestJoinNamesAndMentionCopy(t *testing.T) {
	assert.Equal(t, "otto", joinNames([]string{"otto"}))
	assert.Equal(t, "otto and wren", joinNames([]string{"otto", "wren"}))
	assert.Equal(t, "otto, wren and 1 other", joinNames([]string{"otto", "wren", "bo"}))
	assert.Equal(t, "otto, wren and 2 others", joinNames([]string{"otto", "wren", "bo", "al"}))

	table := []reminderSeat{{1, "me"}, {2, "otto"}, {3, "wren"}}
	assert.Equal(t, "otto mentioned you at the table with otto and wren", mentionBody(1, table, []string{"otto"}))
	assert.Equal(
		t,
		"otto and wren mentioned you at the table with otto and wren",
		mentionBody(1, table, []string{"otto", "wren"}),
	)
	assert.Equal(t, "otto mentioned you", mentionBody(1, nil, []string{"otto"}), "no roster → no tablemate clause")
	assert.Equal(t, " · otto, wren and 1 other mentioned you", mentionSuffix([]string{"otto", "wren", "bo"}))

	// The wait reminder's wording is unchanged by sharing joinNames.
	assert.Equal(t, "The game is waiting on you at the table with otto and wren", reminderBody(1, table))
	assert.Equal(t, "The game is waiting on you!", reminderBody(1, []reminderSeat{{1, "me"}}))
}

// A scene's start has its own words (owner, 2026-12-07, DECISIONS "Setting a
// scene"): the focus player, then the recipient's own peers, else the free ones,
// else nothing, then the same tablemate tail. It never quotes the situation (it
// isn't an input), and a long list is counted by joinNames.
func TestSceneBody(t *testing.T) {
	table := []reminderSeat{{1, "alice"}, {2, "otto"}, {3, "wren"}}
	assert.Equal(t, "alice began a scene with Ser Ott at the table with alice and wren",
		sceneBody(2, table, "alice", []string{"Ser Ott"}, nil))
	assert.Equal(t, "alice began a scene with Ser Ott and Dame Orr at the table with alice and wren",
		sceneBody(2, table, "alice", []string{"Ser Ott", "Dame Orr"}, nil))
	assert.Equal(t, "alice began a scene with A, B and 1 other at the table with alice and wren",
		sceneBody(2, table, "alice", []string{"A", "B", "C"}, nil))
	assert.Equal(t, "alice began a scene, with Brother Aldric free to play at the table with alice and wren",
		sceneBody(2, table, "alice", nil, []string{"Brother Aldric"}))
	assert.Equal(t, "alice began a scene, with A and B free to play",
		sceneBody(2, nil, "alice", nil, []string{"A", "B"}))
	assert.Equal(
		t,
		"alice began a scene with Ser Ott",
		sceneBody(2, nil, "alice", []string{"Ser Ott"}, []string{"Free"}),
		"their own peers win over a free one",
	)
	assert.Equal(t, "alice began a scene at the table with alice and wren", sceneBody(2, table, "alice", nil, nil))
	assert.Equal(t, " · alice began a scene", sceneSuffix("alice"))

	// No readable name: plain words, never an empty name.
	assert.Equal(t, "A scene began at the table with alice and wren", sceneBody(2, table, "", []string{"Ser Ott"}, nil))
	assert.Equal(t, " · a scene began", sceneSuffix(""))
}
