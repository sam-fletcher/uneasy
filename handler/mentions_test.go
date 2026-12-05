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
