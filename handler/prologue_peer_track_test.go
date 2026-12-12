package handler

import (
	"testing"

	"github.com/stretchr/testify/assert"

	dbgen "uneasy/db/gen"
)

func trackedCard(player int64, movedRound int16, track string) dbgen.PlayerCard {
	return dbgen.PlayerCard{PlayerID: player, MovedRound: &movedRound, PeerTrack: &track}
}

// A peer's track is the viewer's own always, and another player's only once the round it was
// picked in is over (openRound past it, or 0 once every claim is made).
func TestRedactPeerTracks(t *testing.T) {
	mine, theirs := trackedCard(1, 2, "power"), trackedCard(2, 2, "esteem")
	earlier := trackedCard(2, 1, "knowledge")
	cards := []dbgen.PlayerCard{mine, theirs, earlier}

	got := redactPeerTracks(cards, 1, 2)
	if assert.NotNil(t, got[0].PeerTrack) {
		assert.Equal(t, "power", *got[0].PeerTrack, "their own, in the open round")
	}
	assert.Nil(t, got[1].PeerTrack, "another player's, picked in the open round")
	if assert.NotNil(t, got[2].PeerTrack) {
		assert.Equal(t, "knowledge", *got[2].PeerTrack, "another player's, from a round that has ended")
	}
	assert.NotNil(t, cards[1].PeerTrack, "the input is not changed")

	got = redactPeerTracks(cards, 1, 0)
	assert.NotNil(t, got[1].PeerTrack, "every pick is public once the claims are all made")

	noRound := dbgen.PlayerCard{PlayerID: 2}
	assert.Nil(
		t,
		redactPeerTracks([]dbgen.PlayerCard{noRound}, 1, 1)[0].PeerTrack,
		"a card with no track has none to show",
	)
}

func TestWithoutPeerTracks(t *testing.T) {
	cards := []dbgen.PlayerCard{trackedCard(1, 1, "power"), {PlayerID: 2}}
	got := withoutPeerTracks(cards)
	assert.Nil(t, got[0].PeerTrack)
	assert.NotNil(t, cards[0].PeerTrack, "the claimer's reply is built from the rows as they were")
	assert.Equal(t, int64(1), got[0].PlayerID, "the row is kept: its holder and face are public")
}

// The round-end line names each peer (marked as an asset), its holder and its track, and the
// screens' word for the track.
func TestPrologueRoundEndedBody(t *testing.T) {
	body, refs := normalizeLogBody(prologueRoundEndedBody(2, []peerServes{
		{PeerID: 4, Peer: "Lady Joan", Holder: "carol", Track: "power"},
		{PeerID: 9, Peer: "Brother Aldric", Holder: "dave", Track: "esteem"},
	}))
	assert.Equal(t, []assetRef{{ID: 4, Name: "Lady Joan"}, {ID: 9, Name: "Brother Aldric"}}, refs)
	assert.Equal(
		t,
		"Round 2 is over. **Lady Joan** serves carol in Power. **Brother Aldric** serves dave in Esteem.",
		body,
	)
}
