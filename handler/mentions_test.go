package handler

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestParseMentionTokens(t *testing.T) {
	got, ok := parseMentionTokens("hi <@p:12> and <@a:7>, again <@p:12>; not <@p:x>, <@q:3>, <@p:>, <@ p:4>")
	require.True(t, ok)
	assert.Equal(t, []mentionToken{{'p', 12, true}, {'a', 7, true}}, got,
		"distinct, in order; malformed shapes are plain text")

	got, ok = parseMentionTokens("#<@a:7> <@a:8> ##<@a:9> #<@p:3> # <@a:4>, then <@a:7> and #<@a:8>")
	require.True(t, ok)
	assert.Equal(
		t,
		[]mentionToken{{'a', 7, true}, {'a', 8, true}, {'a', 9, false}, {'p', 3, true}, {'a', 4, true}},
		got,
		"a # right before a peer token only names; the same asset pinged anywhere pings",
	)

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

	others := []string{"otto", "wren"}
	assert.Equal(t, "otto mentioned you at the table with otto and wren", mentionBody(others, []string{"otto"}))
	assert.Equal(
		t,
		"otto and wren mentioned you at the table with otto and wren",
		mentionBody(others, []string{"otto", "wren"}),
	)
	assert.Equal(t, "otto mentioned you", mentionBody(nil, []string{"otto"}), "no roster → no tablemate clause")
	assert.Equal(t, " · otto, wren and 1 other mentioned you", mentionSuffix([]string{"otto", "wren", "bo"}))
}

// The first reminder of a wait that began with a scene has the words (owner, 2026-12-07, DECISIONS "Setting a
// scene"): the focus player, then the recipient's own peers, else the free ones,
// else nothing, then the same tablemate tail. It never quotes the situation (it
// isn't an input), and a long list is counted by joinNames.
func TestSceneBody(t *testing.T) {
	others := []string{"alice", "wren"}
	assert.Equal(t, "alice began a scene with Ser Ott at the table with alice and wren",
		sceneBody(others, "alice", []string{"Ser Ott"}, nil))
	assert.Equal(t, "alice began a scene with Ser Ott and Dame Orr at the table with alice and wren",
		sceneBody(others, "alice", []string{"Ser Ott", "Dame Orr"}, nil))
	assert.Equal(t, "alice began a scene with A, B and 1 other at the table with alice and wren",
		sceneBody(others, "alice", []string{"A", "B", "C"}, nil))
	assert.Equal(t, "alice began a scene, with Brother Aldric free to play at the table with alice and wren",
		sceneBody(others, "alice", nil, []string{"Brother Aldric"}))
	assert.Equal(t, "alice began a scene, with A and B free to play",
		sceneBody(nil, "alice", nil, []string{"A", "B"}))
	assert.Equal(
		t,
		"alice began a scene with Ser Ott",
		sceneBody(nil, "alice", []string{"Ser Ott"}, []string{"Free"}),
		"their own peers win over a free one",
	)
	assert.Equal(t, "alice began a scene at the table with alice and wren", sceneBody(others, "alice", nil, nil))

	// No readable name: plain words, never an empty name.
	assert.Equal(t, "A scene began at the table with alice and wren", sceneBody(others, "", []string{"Ser Ott"}, nil))
}
