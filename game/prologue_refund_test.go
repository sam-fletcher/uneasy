package game

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"uneasy/model"
)

// card is a held card of a suit. It is a make by default; claimN is its claim id (round 1).
func card(pid int64, suit rune, value string, claimN int64) PlayerCard {
	return PlayerCard{PlayerID: pid, Suit: suit, Value: value, Claim: ClaimKey{Round: 1, Claim: claimN}}
}

func taken(c PlayerCard) PlayerCard {
	c.ByTake = true
	return c
}

// facts is the table: the players, their cards, and each player's last claim of all
// (their player id as the claim id, so a lower player id finished first). No assets.
func facts(ids []int64, cards ...PlayerCard) TrackFacts {
	last := map[int64]ClaimKey{}
	for _, id := range ids {
		last[id] = ClaimKey{Round: 1, Claim: id}
	}
	return TrackFacts{PlayerIDs: ids, Cards: cards, LastClaim: last, AnyClaim: map[int64]ClaimKey{}}
}

func heart(pid int64, track string, id int64) CommittedHeart {
	return CommittedHeart{PlayerID: pid, Track: track, CardID: id}
}

func slotAny(pid int64, track string, id int64) CommittedHeart {
	return CommittedHeart{PlayerID: pid, Track: track, CardID: id, Slot: true}
}

func TestComputeTrackRankingFromCommitments_anyRanksCount(t *testing.T) {
	// p1 holds 1 club. p2 holds none but places a heart and a no-asset rank on power.
	f := facts([]int64{1, 2}, card(1, SuitClubs, "5", 1), card(2, SuitHearts, "K", 2))
	committed := []CommittedHeart{heart(2, PrologueTrackPower, 100), slotAny(2, PrologueTrackPower, 7)}
	ranked, err := ComputeTrackRankingFromCommitments(PrologueTrackPower, f, committed)
	require.NoError(t, err)
	assert.Equal(t, []int64{2, 1}, ranked, "two placed ANY ranks beat one club")
}

func TestComputeTrackRankingFromCommitments_cardsAreNamesNotRanks(t *testing.T) {
	// An ace and a deuce count the same: only how many cards, then the ladder.
	f := facts([]int64{1, 2},
		card(1, SuitClubs, "2", 5), // p1's only club, a deuce, claimed later
		card(2, SuitClubs, "A", 3), // p2's only club, an ace
	)
	ranked, err := ComputeTrackRankingFromCommitments(PrologueTrackPower, f, nil)
	require.NoError(t, err)
	assert.Equal(t, []int64{2, 1}, ranked, "the earlier claim decides, not the ace")

	f2 := facts([]int64{1, 2}, card(1, SuitClubs, "A", 5), card(2, SuitClubs, "2", 3))
	ranked, err = ComputeTrackRankingFromCommitments(PrologueTrackPower, f2, nil)
	require.NoError(t, err)
	assert.Equal(t, []int64{2, 1}, ranked, "the same answer with the values swapped")
}

func TestComputeTrackRankingFromCommitments_nothingOnTheTrackIsTiedAtZero(t *testing.T) {
	// Nobody has a club. Every player is in the result, placed by their last claim.
	f := facts([]int64{3, 1, 2})
	ranked, err := ComputeTrackRankingFromCommitments(PrologueTrackPower, f, nil)
	require.NoError(t, err)
	assert.Equal(t, []int64{1, 2, 3}, ranked)
}

func TestComputeTrackRankingFromCommitments_ladderThroughTheCards(t *testing.T) {
	t.Run("a take costs a tie to a make", func(t *testing.T) {
		// Each holds two clubs. p1's came by a take, p2's by makes, and p1 claimed first.
		f := facts([]int64{1, 2},
			taken(card(1, SuitClubs, "5", 1)), taken(card(1, SuitClubs, "6", 2)),
			card(2, SuitClubs, "7", 3), card(2, SuitClubs, "8", 4),
		)
		ranked, err := ComputeTrackRankingFromCommitments(PrologueTrackPower, f, nil)
		require.NoError(t, err)
		assert.Equal(t, []int64{2, 1}, ranked)
	})
	t.Run("a player's latest rank decides, so whoever finished first wins", func(t *testing.T) {
		f := facts([]int64{1, 2},
			card(1, SuitClubs, "5", 9), card(1, SuitClubs, "6", 2),
			card(2, SuitClubs, "7", 3), card(2, SuitClubs, "8", 4),
		)
		ranked, err := ComputeTrackRankingFromCommitments(PrologueTrackPower, f, nil)
		require.NoError(t, err)
		assert.Equal(t, []int64{2, 1}, ranked, "p1's latest claim is 9, p2's is 4")
	})
	t.Run("a tile asset of the track's type beats fewer assets, and total assets part the rest", func(t *testing.T) {
		f := facts([]int64{1, 2}, card(1, SuitClubs, "5", 1), card(2, SuitClubs, "6", 2))
		f.Assets = []AssetFact{
			{OwnerID: 1, Type: model.AssetHolding}, {OwnerID: 1, Type: model.AssetPeer},
			{OwnerID: 2, Type: model.AssetHolding, CardAsset: true},
		}
		ranked, err := ComputeTrackRankingFromCommitments(PrologueTrackPower, f, nil)
		require.NoError(t, err)
		assert.Equal(t, []int64{1, 2}, ranked, "p1 holds a tile holding; p2's holding came from a card")

		f.Assets = []AssetFact{
			{OwnerID: 1, Type: model.AssetPeer},
			{OwnerID: 2, Type: model.AssetResource},
			{OwnerID: 2, Type: model.AssetPeer},
		}
		ranked, err = ComputeTrackRankingFromCommitments(PrologueTrackPower, f, nil)
		require.NoError(t, err)
		assert.Equal(t, []int64{1, 2}, ranked, "no tile asset of the type: fewer total assets wins")
	})
	t.Run("hearts held but not placed do not count", func(t *testing.T) {
		f := facts([]int64{1, 2}, card(1, SuitClubs, "5", 1), card(2, SuitHearts, "K", 2))
		ranked, err := ComputeTrackRankingFromCommitments(PrologueTrackPower, f, nil)
		require.NoError(t, err)
		assert.Equal(t, []int64{1, 2}, ranked)
	})
	t.Run("an ANY rank loses a tie to a card", func(t *testing.T) {
		// One rank each: p1 a club, p2 a placed ANY. p2 claimed first, but ANYs lose.
		f := facts([]int64{1, 2}, card(1, SuitClubs, "5", 8), card(2, SuitHearts, "K", 1))
		ranked, err := ComputeTrackRankingFromCommitments(
			PrologueTrackPower,
			f,
			[]CommittedHeart{heart(2, PrologueTrackPower, 40)},
		)
		require.NoError(t, err)
		assert.Equal(t, []int64{1, 2}, ranked)
	})
}

func TestComputeTrackRankingFromCommitments_rejectsRankCommittedTwice(t *testing.T) {
	committed := []CommittedHeart{
		heart(1, PrologueTrackPower, 7),
		heart(1, PrologueTrackKnowledge, 7),
	}
	_, err := ComputeTrackRankingFromCommitments(PrologueTrackPower, facts([]int64{1}), committed)
	assert.Error(t, err)
}

func TestValidateCommittedHearts_aHeartAndANoAssetRankMayShareAnId(t *testing.T) {
	// Two id spaces: heart card 7 and no-asset rank 7 are different ranks.
	committed := []CommittedHeart{heart(1, PrologueTrackPower, 7), slotAny(1, PrologueTrackKnowledge, 7)}
	require.NoError(t, ValidateCommittedHearts(committed))
	assert.NotEqual(t, committed[0].Key(), committed[1].Key())
}

func TestComputeTrackRankingFromCommitments_invalidTrack(t *testing.T) {
	_, err := ComputeTrackRankingFromCommitments("bogus", facts([]int64{1}), nil)
	assert.Error(t, err)
}

func TestComputeBrightHearts_unnecessaryRankIsGrey(t *testing.T) {
	// p1 holds 4 clubs and wins by count alone; p2 holds one. p1's placed heart is wasted.
	f := facts([]int64{1, 2},
		card(1, SuitClubs, "K", 1), card(1, SuitClubs, "Q", 2), card(1, SuitClubs, "5", 3), card(1, SuitClubs, "2", 4),
		card(2, SuitClubs, "3", 5),
	)
	committed := []CommittedHeart{heart(1, PrologueTrackPower, 50)}
	bright, err := ComputeBrightHearts(PrologueTrackPower, f, committed)
	require.NoError(t, err)
	assert.False(t, bright[1][50], "an uncontested rank is grey")
}

func TestComputeBrightHearts_necessaryRanksAreBright(t *testing.T) {
	// p1 has 2 clubs, p2 has 3. p1 needs both of two ANY ranks to pass p2 (4 vs 3);
	// one alone ties at 3 and loses the ladder (more ANYs... and p2 has the earlier claim).
	f := facts([]int64{1, 2},
		card(1, SuitClubs, "K", 1), card(1, SuitClubs, "Q", 2),
		card(2, SuitClubs, "A", 3), card(2, SuitClubs, "5", 4), card(2, SuitClubs, "3", 5),
	)
	committed := []CommittedHeart{heart(1, PrologueTrackPower, 70), slotAny(1, PrologueTrackPower, 3)}
	bright, err := ComputeBrightHearts(PrologueTrackPower, f, committed)
	require.NoError(t, err)
	assert.True(t, bright[1][AnyRankKey(false, 70)])
	assert.True(t, bright[1][AnyRankKey(true, 3)])
}

func TestComputeBrightHearts_minimumSetIsKept(t *testing.T) {
	// p1 has 2 clubs, p2 has 3, and p1 places THREE ANY ranks: only two are needed to
	// pass (4 vs 3 needs two? 2+2=4). The third is grey, and it is the first in the fixed
	// order: no-asset ranks first.
	f := facts([]int64{1, 2},
		card(1, SuitClubs, "K", 1), card(1, SuitClubs, "Q", 2),
		card(2, SuitClubs, "A", 3), card(2, SuitClubs, "5", 4), card(2, SuitClubs, "3", 5),
	)
	committed := []CommittedHeart{
		heart(1, PrologueTrackPower, 70), heart(1, PrologueTrackPower, 71), slotAny(1, PrologueTrackPower, 3),
	}
	bright, err := ComputeBrightHearts(PrologueTrackPower, f, committed)
	require.NoError(t, err)
	assert.False(t, bright[1][AnyRankKey(true, 3)], "the no-asset rank is the one given back")
	assert.True(t, bright[1][AnyRankKey(false, 70)])
	assert.True(t, bright[1][AnyRankKey(false, 71)])
}

func TestComputeBrightHearts_emptyThreatRefunded(t *testing.T) {
	// Alice (p1) has 4 clubs and defends with 2 ranks; Bob (p2) has 2 clubs and threatens
	// with 3. Alice's 6 beat Bob's 5. With one rank fewer she is level on 5, but Bob has
	// placed more ANYs, so she still wins the tie: only one of her two is needed. The
	// other (the first in the fixed order, a no-asset rank) is grey. Bob's are all grey
	// however many he places.
	f := facts([]int64{1, 2},
		card(1, SuitClubs, "K", 1), card(1, SuitClubs, "Q", 2), card(1, SuitClubs, "J", 3), card(1, SuitClubs, "10", 4),
		card(2, SuitClubs, "A", 5), card(2, SuitClubs, "5", 6),
	)
	committed := []CommittedHeart{
		heart(1, PrologueTrackPower, 100), slotAny(1, PrologueTrackPower, 1),
		heart(2, PrologueTrackPower, 200), heart(2, PrologueTrackPower, 201), slotAny(2, PrologueTrackPower, 2),
	}
	bright, err := ComputeBrightHearts(PrologueTrackPower, f, committed)
	require.NoError(t, err)
	assert.True(t, bright[1][AnyRankKey(false, 100)], "the heart is needed: without both she falls to 4")
	assert.False(t, bright[1][AnyRankKey(true, 1)], "one rank is enough against Bob's 5")
	assert.Empty(t, bright[2], "Bob's ranks are all grey")
}

func TestComputeBrightHearts_aRankThatLiftsAZeroPlayerIsBright(t *testing.T) {
	// 4 players; p1..p3 hold 2 clubs each, p4 none. p4 places one rank: 1 rank cannot
	// catch anyone, so the slot is the same and it is grey. With p3 holding only 1 club
	// p4's rank ties p3 on count, loses the ANY rung, and still sits below: grey too.
	f := facts([]int64{1, 2, 3, 4},
		card(1, SuitClubs, "K", 1), card(1, SuitClubs, "Q", 2),
		card(2, SuitClubs, "J", 3), card(2, SuitClubs, "10", 4),
		card(3, SuitClubs, "9", 5), card(3, SuitClubs, "8", 6),
	)
	bright, err := ComputeBrightHearts(PrologueTrackPower, f, []CommittedHeart{slotAny(4, PrologueTrackPower, 9)})
	require.NoError(t, err)
	assert.False(t, bright[4][AnyRankKey(true, 9)], "a rank that catches no one is grey")

	f2 := facts([]int64{1, 2, 3, 4},
		card(1, SuitClubs, "K", 1), card(1, SuitClubs, "Q", 2),
		card(2, SuitClubs, "J", 3), card(2, SuitClubs, "10", 4),
		// p3 has nothing: tied at zero with p4 but claimed before them.
	)
	bright, err = ComputeBrightHearts(PrologueTrackPower, f2, []CommittedHeart{slotAny(4, PrologueTrackPower, 9)})
	require.NoError(t, err)
	assert.True(t, bright[4][AnyRankKey(true, 9)], "a rank that lifts a player past one tied at zero is bright")
}

func TestComputeBrightHearts_noCommitmentsEmptyResult(t *testing.T) {
	f := facts([]int64{1, 2}, card(1, SuitClubs, "5", 1), card(2, SuitClubs, "3", 2))
	bright, err := ComputeBrightHearts(PrologueTrackPower, f, nil)
	require.NoError(t, err)
	assert.Empty(t, bright)
}

func TestComputeBrightHearts_invalidTrack(t *testing.T) {
	_, err := ComputeBrightHearts("bogus", facts(nil), nil)
	assert.Error(t, err)
}

func TestComputeBrightHearts_otherTrackCommitmentsIgnored(t *testing.T) {
	f := facts([]int64{1, 2}, card(1, SuitClubs, "5", 1), card(2, SuitClubs, "3", 2))
	committed := []CommittedHeart{heart(1, PrologueTrackKnowledge, 400)}
	bright, err := ComputeBrightHearts(PrologueTrackPower, f, committed)
	require.NoError(t, err)
	assert.Empty(t, bright[1], "no power commitments → no bright entries for p1")
}
