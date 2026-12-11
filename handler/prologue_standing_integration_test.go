//go:build integration

// handler/prologue_standing_integration_test.go — the board the server computes and sends
// (prologue_standing.go). The totals and the order are the server's alone: the claim's broadcast, its
// reply and GET /prologue/cards each carry the standing, the same for every viewer, and none carries a
// sealed track: a peer gained in the open round adds nothing for anyone until its round ends.
//
// Tiles used (Hailing From): capital (H K, D K), frozen_lands (D K, S A), far_away (H K, H Q),
// plains (S Q, S J).

package handler

import (
	"encoding/json"
	"fmt"
	"net/http"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	gamepkg "uneasy/game"
	"uneasy/model"
)

// standingAs is the standing GET /prologue/cards sends player.
func (h *roundsHarness) standingAs(player int) model.PrologueStanding {
	h.t.Helper()
	rr := getAs(h.t, h.q, h.router, fmt.Sprintf("/api/tables/%d/prologue/cards", h.game.ID), h.players[player])
	require.Equal(h.t, http.StatusOK, rr.Code, rr.Body.String())
	var out struct {
		Standing model.PrologueStanding `json:"standing"`
	}
	require.NoError(h.t, json.Unmarshal(rr.Body.Bytes(), &out))
	return out.Standing
}

func replyStanding(t *testing.T, res *httpResult) model.PrologueStanding {
	t.Helper()
	require.Equal(t, http.StatusOK, res.code, res.body)
	var out struct {
		Standing model.PrologueStanding `json:"standing"`
	}
	require.NoError(t, json.Unmarshal([]byte(res.body), &out))
	return out.Standing
}

func totalsOf(s model.PrologueStanding, playerID int64) model.PrologueStandingTotals {
	for _, t := range s.Totals {
		if t.PlayerID == playerID {
			return t
		}
	}
	return model.PrologueStandingTotals{}
}

// A claim's broadcast, its reply and every player's read of the cards all carry one standing, and it
// is what game.TrackPoints says. A peer alice gains in round 1 adds nothing, to anyone's read, until
// bob's claim ends the round: her own read included, since the totals are the same for everyone
// (RULINGS, "The board is live, and the same for everyone").
func TestStanding_EveryPathCarriesTheSameServerComputedBoard(t *testing.T) {
	h := newRoundsHarness(t, 2)
	alice, bob := h.players[0].ID, h.players[1].ID
	v := gamepkg.Values
	h.events()

	// Round 1, alice: capital makes a peer (H K, served on Esteem: sealed) and a club-free D K asset.
	res := h.claimAs(0, hailingTile(t, "capital"), map[string]string{"H|K": "esteem"})
	reply := replyStanding(t, res)
	frames := h.events()
	claimed := payloadsOf[model.PrologueChoiceClaimedPayload](t, frames, model.EventPrologueChoiceClaimed)
	require.Len(t, claimed, 1)

	assert.Equal(t, 1, reply.ClaimsMade)
	a := totalsOf(reply, alice)
	assert.Equal(t, model.PrologueStandingTotals{
		PlayerID: alice, Power: v.OwnAsset, Knowledge: v.CardFace["K"], Esteem: 0,
	}, a, "the tile's own asset on Power, the made D K on Knowledge, and the sealed peer on nothing yet")
	assert.Equal(t, []int64{alice, bob}, reply.Ranked["power"], "alice leads Power; bob, at nothing, trails")

	assertSameStanding(t, "the broadcast", reply, claimed[0].Standing)
	assertSameStanding(t, "bob's read", reply, h.standingAs(1))
	assertSameStanding(t, "alice's own read", reply, h.standingAs(0))
	assertNoTrackInFrames(t, frames, "the broadcast goes to every player")
	assertMatchesTrackPoints(t, h, reply)

	// Round 1, bob: his D K slot moved this round (alice made it), his S A is a make. His claim ends
	// the round, and the same claim's standing counts alice's peer on Esteem.
	res = h.claimAs(1, hailingTile(t, "frozen_lands"), nil)
	end := replyStanding(t, res)
	claimed = payloadsOf[model.PrologueChoiceClaimedPayload](t, h.events(), model.EventPrologueChoiceClaimed)
	require.Len(t, claimed, 1)

	assert.Equal(t, 2, end.ClaimsMade)
	assert.Equal(t, v.CardFace["K"], totalsOf(end, alice).Knowledge)
	assert.Equal(
		t,
		v.PeerFace["K"],
		totalsOf(end, alice).Esteem,
		"alice's peer counts, on the track she picked, as its round ends",
	)
	moved := v.NoAssetSlot[gamepkg.SlotKindMoved]
	assert.Equal(t, model.PrologueStandingTotals{
		PlayerID: bob, Power: v.OwnAsset + moved, Knowledge: moved, Esteem: v.CardFace["A"] + moved,
	}, totalsOf(end, bob), "his own asset, the slot that moved on every track, and the made S A")
	assertSameStanding(t, "the round-ending broadcast", end, claimed[0].Standing)
	assertSameStanding(t, "bob's read", end, h.standingAs(1))
	assertSameStanding(t, "alice's read", end, h.standingAs(0))
	assertMatchesTrackPoints(t, h, end)
}

func assertSameStanding(t *testing.T, what string, want, got model.PrologueStanding) {
	t.Helper()
	assert.Equal(t, want, got, what)
}

// assertMatchesTrackPoints: the standing is game.TrackPoints over the game's facts, whatever route sent it.
func assertMatchesTrackPoints(t *testing.T, h *roundsHarness, s model.PrologueStanding) {
	t.Helper()
	facts, err := loadPointsFacts(t.Context(), h.q, h.game.ID)
	require.NoError(t, err)
	want := gamepkg.TrackPoints(facts)
	require.Len(t, s.Totals, len(facts.Players))
	for _, tot := range s.Totals {
		assert.Equal(t, want[tot.PlayerID]["power"], tot.Power, "player %d on power", tot.PlayerID)
		assert.Equal(t, want[tot.PlayerID]["knowledge"], tot.Knowledge, "player %d on knowledge", tot.PlayerID)
		assert.Equal(t, want[tot.PlayerID]["esteem"], tot.Esteem, "player %d on esteem", tot.PlayerID)
	}
	ranked := gamepkg.RankTracks(facts)
	for _, track := range gamepkg.PointsTracks {
		assert.Equal(t, ranked[track], s.Ranked[track], "the order on %s", track)
	}
}

// Nothing sealed shows in a total. A peer gained in the round still open adds nothing to the board, for
// the player who gained it and for every other, and the same peer, once its round is over, adds its face on
// the track its holder picked. The sealed pick is the only thing that differs between the two boards.
func TestStanding_ASealedPeerAddsNothingForAnyViewer(t *testing.T) {
	// The same claim, with the peer served on two different tracks: while the round is open the board is
	// identical, so a total can't tell which track was picked.
	boardWith := func(track string) model.PrologueStanding {
		h := newRoundsHarness(t, 2)
		res := h.claimAs(0, hailingTile(t, "far_away"), map[string]string{"H|K": track, "H|Q": track})
		replyStanding(t, res)
		own := h.standingAs(0)
		other := h.standingAs(1)
		assert.Equal(t, own, other, "the holder sees the same totals as everyone else")
		return other
	}
	assert.Equal(t, boardWith("power"), boardWith("esteem"),
		"two peers gained this round: the board is the same whichever track they were sent to")

	h := newRoundsHarness(t, 2)
	res := h.claimAs(0, hailingTile(t, "far_away"), map[string]string{"H|K": "power", "H|Q": "knowledge"})
	open := replyStanding(t, res)
	alice := totalsOf(open, h.players[0].ID)
	assert.Equal(t, gamepkg.Values.OwnAsset, alice.Power, "only the tile's own asset")
	assert.Zero(t, alice.Knowledge)
	assert.Zero(t, alice.Esteem)

	end := replyStanding(t, h.claimAs(1, hailingTile(t, "plains"), nil))
	alice = totalsOf(end, h.players[0].ID)
	assert.Equal(t, gamepkg.Values.OwnAsset+gamepkg.Values.PeerFace["K"], alice.Power, "the K, once its round is over")
	assert.Equal(t, gamepkg.Values.PeerFace["Q"], alice.Knowledge, "and the Q on the track it was sent to")
}

// The board is the same however the claim's events reach a client: a standing counts the claims it
// covers, so a client holding a newer one ignores an older. Two claims in a row give increasing counts.
func TestStanding_CountsTheClaimsItCovers(t *testing.T) {
	h := newRoundsHarness(t, 3)
	first := replyStanding(t, h.claimReq(req(0, hailingTile(t, "plains"))))
	second := replyStanding(t, h.claimReq(req(1, hailingTile(t, "woods"))))
	assert.Equal(t, 1, first.ClaimsMade)
	assert.Equal(t, 2, second.ClaimsMade)
	assert.Equal(t, 2, h.standingAs(2).ClaimsMade)
}

// The claim that ends the Prologue ranks everyone and the game moves to the closing: its standing is the
// board's last, and it agrees with the scores the ranking kept.
func TestStanding_TheLastClaimsStandingIsTheScoresKept(t *testing.T) {
	h := newRoundsHarness(t, 2)
	tiles := [][2]string{{"capital", "frozen_lands"}, {"far_away", "plains"}, {"seaside", "cliffs"}}
	var last model.PrologueStanding
	for _, pair := range tiles {
		replyStanding(t, h.claimReq(req(0, hailingTile(t, pair[0]))))
		last = replyStanding(t, h.claimReq(req(1, hailingTile(t, pair[1]))))
	}
	assert.Equal(t, 6, last.ClaimsMade)
	scores, err := h.q.ListPrologueScoresByGame(t.Context(), h.game.ID)
	require.NoError(t, err)
	require.NotEmpty(t, scores)
	for _, sc := range scores {
		tot := totalsOf(last, sc.PlayerID)
		got := map[string]int{"power": tot.Power, "knowledge": tot.Knowledge, "esteem": tot.Esteem}[sc.Track]
		assert.Equal(t, int(sc.Points), got, "player %d on %s", sc.PlayerID, sc.Track)
	}
}
