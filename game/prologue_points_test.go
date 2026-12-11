package game

import (
	"bytes"
	"encoding/json"
	"fmt"
	"os"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// slotPoints is the Go side of the client's slotPoints (frontend/src/lib/prologue/points.ts): what one
// slot of a tile scores on its track for the viewer in the open round. The server never needs it whole
// (it records a no-asset slot's score with SlotAnyPoints and ranks from the cards held), so it lives
// here, built from the two production pieces the case table pins: SlotAnyPoints and FacePoints. A face
// the deck does not have is an error, so a bad card fails loudly instead of scoring 0.
func slotPoints(
	suit rune, value string, outcome SlotOutcome, held *HeldCard, viewerID int64, round, players int,
) (int, error) {
	if outcome == SlotAny {
		return SlotAnyPoints(held, viewerID), nil
	}
	if outcome == SlotTake && round == 3 && players == 2 {
		return 0, nil
	}
	p, ok := FacePoints(suit, value)
	if !ok {
		return 0, fmt.Errorf("no slot points for the card %c%s", suit, value)
	}
	return p, nil
}

// strictDecode reads a case table, failing on a key the mirror does not know: the client's copy
// checks the same key lists, so a misspelled field cannot be read on one side only.
func strictDecode(t *testing.T, path string, into any) {
	t.Helper()
	raw, err := os.ReadFile(path)
	require.NoError(t, err)
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.DisallowUnknownFields()
	require.NoError(t, dec.Decode(into))
}

// One slot's points, over the table the client's slotPoints reads too
// (frontend/src/lib/prologue/points.test.ts).
func TestSlotPoints_cases(t *testing.T) {
	var cases []struct {
		Name       string `json:"name"`
		Suit       string `json:"suit"`
		Value      string `json:"value"`
		Outcome    string `json:"outcome"`
		HolderID   *int64 `json:"holder_id"`
		MovedRound *int   `json:"moved_round"`
		ViewerID   int64  `json:"viewer_id"`
		Round      int    `json:"round"`
		Players    int    `json:"players"`
		Want       int    `json:"want"`
	}
	strictDecode(t, "testdata/prologue_slot_points_cases.json", &cases)
	// An empty table would pass every case below.
	require.NotEmpty(t, cases)
	for _, c := range cases {
		t.Run(c.Name, func(t *testing.T) {
			var held *HeldCard
			if c.HolderID != nil {
				held = &HeldCard{HolderID: *c.HolderID}
				if c.MovedRound != nil {
					held.MovedRound = *c.MovedRound
				}
			}
			// The case's outcome must be what the slot rule says for its inputs, so the table
			// cannot carry a state the picker would never show.
			require.Equal(t, SlotOutcome(c.Outcome), ClaimSlotOutcome(held, c.ViewerID, c.Round))
			got, err := slotPoints(
				rune(c.Suit[0]),
				c.Value,
				SlotOutcome(c.Outcome),
				held,
				c.ViewerID,
				c.Round,
				c.Players,
			)
			require.NoError(t, err)
			assert.Equal(t, c.Want, got)
		})
	}
}

func TestSlotPoints_unknownFaceIsAnError(t *testing.T) {
	_, err := slotPoints('C', "7", SlotMake, nil, 1, 1, 3)
	assert.Error(t, err)
}

// The totals and the order, over the table the client's totals read too.
func TestTrackPointsAndRank_cases(t *testing.T) {
	type wantPoints struct {
		PlayerID  int64 `json:"player_id"`
		Power     int   `json:"power"`
		Knowledge int   `json:"knowledge"`
		Esteem    int   `json:"esteem"`
	}
	var cases []struct {
		Name string `json:"name"`
		// RoundEnd marks a table as it stands when a round has just ended: every player has made the
		// same number of claims, each bringing a tile asset and two slots. The cost per asset it
		// replaced (RULINGS, 2026-12-11) then leaves the same standings (TestTrackPoints_roundEndKeepsTheOldOrder).
		RoundEnd  bool    `json:"round_end"`
		Players   []int64 `json:"players"`
		OpenRound int     `json:"open_round"`
		Cards     []struct {
			PlayerID    int64  `json:"player_id"`
			Suit        string `json:"suit"`
			Value       string `json:"value"`
			PeerTrack   string `json:"peer_track"`
			MovedRound  int    `json:"moved_round"`
			MovedByTake bool   `json:"moved_by_take"`
		} `json:"cards"`
		Slots []struct {
			PlayerID int64 `json:"player_id"`
			Points   int   `json:"points"`
		} `json:"no_asset_slots"`
		Assets []struct {
			OwnerID   int64  `json:"owner_id"`
			Type      string `json:"type"`
			CardAsset bool   `json:"card_asset"`
		} `json:"assets"`
		Takes []struct {
			FromPlayerID int64 `json:"from_player_id"`
		} `json:"takes"`
		Claims []struct {
			PlayerID int64 `json:"player_id"`
			Round    int   `json:"round"`
		} `json:"claims"`
		WantPoints []wantPoints       `json:"want_points"`
		WantRank   map[string][]int64 `json:"want_rank"`
	}
	strictDecode(t, "testdata/prologue_points_cases.json", &cases)
	require.NotEmpty(t, cases)
	for _, c := range cases {
		t.Run(c.Name, func(t *testing.T) {
			f := PointsFacts{Players: c.Players, OpenRound: c.OpenRound}
			for _, k := range c.Cards {
				f.Cards = append(f.Cards, PointsCard{
					PlayerID: k.PlayerID, Suit: rune(k.Suit[0]), Value: k.Value,
					PeerTrack: k.PeerTrack, MovedRound: k.MovedRound, MovedByTake: k.MovedByTake,
				})
			}
			for _, s := range c.Slots {
				f.Slots = append(f.Slots, PointsSlot{PlayerID: s.PlayerID, Points: s.Points})
			}
			for _, a := range c.Assets {
				f.Assets = append(f.Assets, PointsAsset{OwnerID: a.OwnerID, Type: a.Type, CardAsset: a.CardAsset})
			}
			for _, k := range c.Takes {
				f.Takes = append(f.Takes, PointsTake{FromID: k.FromPlayerID})
			}
			for _, k := range c.Claims {
				f.Claims = append(f.Claims, PointsClaim{PlayerID: k.PlayerID, Round: k.Round})
			}
			got := TrackPoints(f)
			require.Len(t, c.WantPoints, len(c.Players), "the case names every player's points")
			for _, w := range c.WantPoints {
				assert.Equal(t, map[string]int{"power": w.Power, "knowledge": w.Knowledge, "esteem": w.Esteem},
					got[w.PlayerID], "player %d", w.PlayerID)
			}
			ranked := RankTracks(f)
			for _, track := range PointsTracks {
				assert.Equal(t, c.WantRank[track], ranked[track], "the order on %s", track)
			}
			if c.RoundEnd {
				assertRoundEndMatchesTheOldRule(t, f, got)
			}
		})
	}
}

// assertRoundEndMatchesTheOldRule checks the owner's reason for replacing the cost per asset (RULINGS,
// 2026-12-11): at a round's end the new numbers are the old ones plus 5 for each of a player's three
// assets per claim, the same for everyone, so every standing is unchanged. The old rule is rebuilt
// here from the same facts: a no-asset slot scored 5 less (11 and 3), no take scored, and every asset
// held cost 5 on every track.
func assertRoundEndMatchesTheOldRule(t *testing.T, f PointsFacts, got map[int64]map[string]int) {
	t.Helper()
	oldFacts := f
	oldFacts.Takes = nil
	oldFacts.Slots = nil
	for _, s := range f.Slots {
		oldFacts.Slots = append(oldFacts.Slots, PointsSlot{PlayerID: s.PlayerID, Points: s.Points - 5})
	}
	oldPts := TrackPoints(oldFacts)
	held := map[int64]int{}
	for _, a := range f.Assets {
		held[a.OwnerID]++
	}
	claims := map[int64]int{}
	for _, c := range f.Claims {
		claims[c.PlayerID]++
	}
	for _, id := range f.Players {
		require.Equal(
			t,
			claims[f.Players[0]],
			claims[id],
			"a round's end: every player has made the same number of claims",
		)
		// Each claim brings a tile asset and two slots; a no-asset slot and an asset taken away
		// are the only ways to hold fewer than three assets per claim.
		none, takenFrom := 0, 0
		for _, s := range f.Slots {
			if s.PlayerID == id {
				none++
			}
		}
		for _, tk := range f.Takes {
			if tk.FromID == id {
				takenFrom++
			}
		}
		require.Equal(
			t,
			3*claims[id]-none-takenFrom,
			held[id],
			"player %d holds three assets per claim less the ones lost",
			id,
		)
		for _, track := range PointsTracks {
			oldTotal := oldPts[id][track] - 5*held[id]
			assert.Equal(t, oldTotal+15*claims[id], got[id][track],
				"player %d on %s: the new number is the old one plus 15 per claim", id, track)
		}
	}
}

// Lateness is read straight off the rule's own list: 0 and 10 at two players, 0/5/10 at three,
// 0/3/6/10 at four, 0/2/5/7/10 at five.
func TestLateness(t *testing.T) {
	want := map[int][]int{
		2: {0, 10},
		3: {0, 5, 10},
		4: {0, 3, 6, 10},
		5: {0, 2, 5, 7, 10},
	}
	for players, steps := range want {
		for before, pay := range steps {
			assert.Equal(t, pay, Lateness(before, players), "%d players, %d claims before", players, before)
		}
	}
	assert.Equal(t, 0, Lateness(3, 1), "a table of one never divides by zero")
}

// The rank slots dummies hold at each player count, over the table the client's copy
// (dummyRanksForCount, openRanksForCount in points.ts) reads too.
func TestDummyAndOpenRanks_cases(t *testing.T) {
	var cases []struct {
		Players int     `json:"players"`
		Dummies []int16 `json:"dummies"`
		Open    []int16 `json:"open"`
	}
	strictDecode(t, "testdata/prologue_dummy_ranks_cases.json", &cases)
	require.NotEmpty(t, cases)
	for _, c := range cases {
		assert.Equal(t, c.Dummies, append([]int16{}, DummyRanks(c.Players)...), "dummies at %d players", c.Players)
		assert.Equal(t, c.Open, OpenRanks(c.Players), "open ranks at %d players", c.Players)
		assert.Len(t, OpenRanks(c.Players), c.Players)
	}
}
