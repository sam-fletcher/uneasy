package handler

// The rank marks and the Projected rankings board are one run of the ranking
// update (ranking_projection.go). The mock game here is the owner's, from the
// design board for preparing a plan: three players, so dummies hold ranks 1
// and 5 on every track, and the marks below are what alice's rows would show
// at row 6 (the board marks only the plans she can pick: two of these are
// BLOCKED or PREPARED there and carry no mark).

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
	"uneasy/model"
)

const (
	mockAlice int64 = 1
	mockBob   int64 = 2
	mockCarol int64 = 3
)

func mockRankings() []dbgen.Ranking {
	var out []dbgen.Ranking
	add := func(cat model.RankingCategory, byRank map[int16]int64) {
		for rank := int16(1); rank <= 5; rank++ {
			r := dbgen.Ranking{GameID: 1, Category: cat, Rank: rank}
			if pid, ok := byRank[rank]; ok {
				r.PlayerID = new(pid)
			}
			out = append(out, r)
		}
	}
	add(model.CategoryPower, map[int16]int64{2: mockCarol, 3: mockAlice, 4: mockBob})
	add(model.CategoryKnowledge, map[int16]int64{2: mockCarol, 3: mockAlice, 4: mockBob})
	add(model.CategoryEsteem, map[int16]int64{2: mockBob, 3: mockCarol, 4: mockAlice})
	return out
}

// Token ids rise in placement order.
func mockTokens() []dbgen.PlanToken {
	return []dbgen.PlanToken{
		{ID: 1, PlanType: model.PlanProposeDecree, PlayerID: mockAlice},
		{ID: 2, PlanType: model.PlanMakeWar, PlayerID: mockBob},
		{ID: 3, PlanType: model.PlanMakeIntroductions, PlayerID: mockBob},
		{ID: 4, PlanType: model.PlanSeekAnswers, PlayerID: mockCarol},
		{ID: 5, PlanType: model.PlanSpreadPropaganda, PlayerID: mockBob},
		{ID: 6, PlanType: model.PlanHostFestivity, PlayerID: mockCarol},
	}
}

func mockProjection(row int16) *rankingProjection {
	return newRankingProjection(&eligibilityBoard{
		gameID: 1, rankings: mockRankings(), tokens: mockTokens(),
	}, row)
}

func TestRankMarks_MockGame(t *testing.T) {
	p := mockProjection(6)
	require.NotNil(t, p)
	assert.EqualValues(t, 8, p.AfterRow)

	type want struct {
		mark  rankMark
		shift int16
	}
	cases := []struct {
		plan model.PlanType
		cat  model.RankingCategory
		want want
	}{
		// Power: nobody slated to move alice, so each plan climbs her one place.
		{model.PlanMakeDemands, model.CategoryPower, want{rankMarkUp, 1}},
		{model.PlanExchangeCourtiers, model.CategoryPower, want{rankMarkUp, 1}},
		{model.PlanMakeWar, model.CategoryPower, want{rankMarkUp, 1}},
		// Knowledge: bob's Make Introductions would drop her a place. One plan
		// stops that (the hold mark), one climbs her back past it, and two
		// can't undo it: she falls even so.
		{model.PlanMakeIntroductions, model.CategoryKnowledge, want{rankMarkHold, 0}},
		{model.PlanSeekAnswers, model.CategoryKnowledge, want{rankMarkUp, 1}},
		{model.PlanChronicleHistories, model.CategoryKnowledge, want{rankMarkDown, 1}},
		{model.PlanClandestinelyLiaise, model.CategoryKnowledge, want{rankMarkDown, 1}},
		// Esteem: she is at the bottom of what moves; two plans leave her rank
		// as it would be anyway and carry no mark at all.
		{model.PlanSpreadPropaganda, model.CategoryEsteem, want{rankMarkUp, 1}},
		{model.PlanSpreadRumors, model.CategoryEsteem, want{rankMarkNone, 0}},
		{model.PlanProposeDuel, model.CategoryEsteem, want{rankMarkNone, 0}},
		{model.PlanHostFestivity, model.CategoryEsteem, want{rankMarkNone, 0}},
	}
	for _, c := range cases {
		mark, shift := p.Mark(mockAlice, c.plan, c.cat)
		assert.Equal(t, c.want, want{mark, shift}, string(c.plan))
	}
}

func TestRankMarkFor(t *testing.T) {
	for _, c := range []struct {
		name                  string
		current, without, now int16
		mark                  rankMark
		shift                 int16
	}{
		{"climbs one", 3, 3, 2, rankMarkUp, 1},
		{"climbs two (the double arrow)", 4, 4, 2, rankMarkUp, 2},
		{"climbs though they'd have fallen", 3, 4, 2, rankMarkUp, 1},
		{"holds where they'd have fallen", 3, 4, 3, rankMarkHold, 0},
		{"falls even so", 3, 5, 4, rankMarkDown, 1},
		{"nothing where they'd hold anyway", 3, 3, 3, rankMarkNone, 0},
		{"nothing at the top", 1, 1, 1, rankMarkNone, 0},
	} {
		mark, shift := rankMarkFor(c.current, c.without, c.now)
		assert.Equal(t, c.mark, mark, c.name)
		assert.Equal(t, c.shift, shift, c.name)
	}
}

func TestNextRankingUpdate(t *testing.T) {
	for row, want := range map[int16]int16{1: 4, 4: 4, 5: 8, 8: 8, 9: 12, 12: 12} {
		got, ok := nextRankingUpdate(row)
		assert.True(t, ok, "row %d", row)
		assert.Equal(t, want, got, "row %d", row)
	}
	_, ok := nextRankingUpdate(13)
	assert.False(t, ok, "no update is ahead of row 13")
	assert.Nil(t, mockProjection(13), "and so no projection, and no marks")
}

// The projected board is the board after the update from what is prepared, in
// the persisted shape with the dummies kept.
func TestProjectedRankings_MockGame(t *testing.T) {
	got := map[model.RankingCategory][5]int64{} // 0 = a dummy
	for _, r := range mockProjection(6).Rankings() {
		a := got[r.Category]
		if r.PlayerID != nil {
			a[r.Rank-1] = *r.PlayerID
		}
		got[r.Category] = a
	}
	// Power: bob's Make War swaps him past alice, then alice's Propose Decree
	// swaps her back: no net change.
	assert.Equal(t, [5]int64{0, mockCarol, mockAlice, mockBob, 0}, got[model.CategoryPower])
	// Knowledge: carol has no real player above her; bob climbs past alice.
	assert.Equal(t, [5]int64{0, mockCarol, mockBob, mockAlice, 0}, got[model.CategoryKnowledge])
	// Esteem: carol's Host Festivity passes bob... then bob's Spread Propaganda
	// passes her back.
	assert.Equal(t, [5]int64{0, mockBob, mockCarol, mockAlice, 0}, got[model.CategoryEsteem])
}

// Marking a plan must not change the board it is read against.
func TestMark_DoesNotMutateTheBoard(t *testing.T) {
	p := mockProjection(6)
	before := p.Rankings()
	p.Mark(mockAlice, model.PlanMakeDemands, model.CategoryPower)
	assert.Equal(t, before, p.Rankings())
	assert.Equal(t, mockRankings(), p.board.rankings)
	assert.Len(t, p.board.tokens, 6)
}

// Dummies are skipped: a swap across one is a single place, so the double
// arrow (and "climbs two places") is only for passing two real players.
func TestRankMarkShift_SkipsDummies(t *testing.T) {
	const a, b, c, d int64 = 1, 2, 3, 4
	layout := func(byRank map[int16]int64) []dbgen.Ranking {
		var out []dbgen.Ranking
		for _, cat := range []model.RankingCategory{model.CategoryPower, model.CategoryKnowledge, model.CategoryEsteem} {
			for rank := int16(1); rank <= 5; rank++ {
				r := dbgen.Ranking{GameID: 1, Category: cat, Rank: rank}
				if pid, ok := byRank[rank]; ok {
					r.PlayerID = new(pid)
				}
				out = append(out, r)
			}
		}
		return out
	}
	project := func(byRank map[int16]int64) *rankingProjection {
		return newRankingProjection(&eligibilityBoard{gameID: 1, rankings: layout(byRank)}, 2)
	}

	t.Run("two players: dummies at 1, 3 and 5; b climbs from rank 4 to rank 2", func(t *testing.T) {
		p := project(map[int16]int64{2: a, 4: b})
		mark, shift := p.Mark(b, model.PlanMakeWar, model.CategoryPower)
		assert.Equal(t, rankMarkUp, mark)
		assert.EqualValues(t, 1, shift, "rank numbers differ by two, but only one real player is passed")
	})

	t.Run("four players: a dummy at 3; d climbs from rank 4 to rank 2", func(t *testing.T) {
		p := project(map[int16]int64{1: a, 2: b, 4: c, 5: d})
		mark, shift := p.Mark(c, model.PlanMakeWar, model.CategoryPower)
		assert.Equal(t, rankMarkUp, mark)
		assert.EqualValues(t, 1, shift, "c passes b across the dummy at rank 3")
	})

	t.Run("passing two real players is still two places", func(t *testing.T) {
		// c holds a token on Make Demands and one on Make War: two swaps, up past b then a.
		p := newRankingProjection(&eligibilityBoard{
			gameID: 1, rankings: layout(map[int16]int64{1: a, 2: b, 4: c, 5: d}),
			tokens: []dbgen.PlanToken{{ID: 1, PlanType: model.PlanMakeDemands, PlayerID: c}},
		}, 2)
		mark, shift := p.Mark(c, model.PlanMakeWar, model.CategoryPower)
		assert.Equal(t, rankMarkUp, mark)
		assert.EqualValues(t, 2, shift)
	})
}
