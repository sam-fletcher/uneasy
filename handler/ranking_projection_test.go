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
	gamepkg "uneasy/game"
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

// The After board lists who moves, counted against the board as it stands, and
// holds no "="; a player who stays put is not listed at all.
func TestProjectedBoard_Moves(t *testing.T) {
	board := mockProjection(6).Board()
	assert.EqualValues(t, 8, board.AfterRow)
	// Alice falls a place on Knowledge and Bob climbs past her: the only moves.
	assert.ElementsMatch(t, []rankMove{
		{PlayerID: mockAlice, Category: model.CategoryKnowledge, Mark: rankMarkDown, Shift: 1},
		{PlayerID: mockBob, Category: model.CategoryKnowledge, Mark: rankMarkUp, Shift: 1},
	}, board.Moves)
}

// With nobody slated to move, the list is empty but never nil: the client reads
// an array, and JSON null would read as "no update ahead".
func TestProjectedBoard_NoMovesIsEmptyNotNil(t *testing.T) {
	p := newRankingProjection(&eligibilityBoard{gameID: 1, rankings: mockRankings()}, 2)
	require.NotNil(t, p)
	board := p.Board()
	assert.NotNil(t, board.Moves)
	assert.Empty(t, board.Moves)
	assert.Len(t, board.Rankings, 15)
}

// A climb across a dummy is one place, the same count the plan page's marks use.
func TestProjectedBoard_MovesSkipDummies(t *testing.T) {
	const a, b, c, d int64 = 1, 2, 3, 4
	var rankings []dbgen.Ranking
	for _, cat := range rankingCategoryOrder {
		for rank, pid := range map[int16]int64{1: a, 2: b, 4: c, 5: d} { // a dummy at 3
			rankings = append(rankings, dbgen.Ranking{GameID: 1, Category: cat, Rank: rank, PlayerID: new(pid)})
		}
		rankings = append(rankings, dbgen.Ranking{GameID: 1, Category: cat, Rank: 3})
	}
	// c holds a token on Make War, so at the update it swaps past the dummy and b.
	p := newRankingProjection(&eligibilityBoard{
		gameID: 1, rankings: rankings,
		tokens: []dbgen.PlanToken{{ID: 1, PlanType: model.PlanMakeWar, PlayerID: c}},
	}, 2)
	require.NotNil(t, p)
	var power []rankMove
	for _, m := range p.Board().Moves {
		if m.Category == model.CategoryPower {
			power = append(power, m)
		}
	}
	assert.ElementsMatch(t, []rankMove{
		{PlayerID: c, Category: model.CategoryPower, Mark: rankMarkUp, Shift: 1},
		{PlayerID: b, Category: model.CategoryPower, Mark: rankMarkDown, Shift: 1},
	}, power, "rank numbers differ by two, but only one real player is passed")
}

// The sheet offers an After board in the main event until row 12, and from
// nowhere else: nothing in the lobby or any step of the Prologue, the closing
// included (the podium first appears when the main event begins).
func TestProjectedBoardFor_WhenAnUpdateIsAhead(t *testing.T) {
	closing := gamepkg.PrologueStepClosing
	parked := "declare_power" // a game parked at an older step, before SettleParkedRankings moves it on
	game := func(phase model.GamePhase, row int16, step *string) dbgen.Game {
		return dbgen.Game{ID: 1, Phase: phase, CurrentRow: row, PrologueRankingStep: step}
	}
	rk, tk := mockRankings(), mockTokens()

	assert.Nil(t, projectedBoardFor(game(model.PhaseLobby, 0, nil), rk, tk))
	assert.Nil(t, projectedBoardFor(game(model.PhasePrologue, 0, &parked), rk, tk), "no podium in the Prologue")
	assert.Nil(t, projectedBoardFor(game(model.PhasePrologue, 0, nil), rk, tk))
	assert.Nil(
		t,
		projectedBoardFor(game(model.PhasePrologue, 0, &closing), rk, tk),
		"nor at the closing: the Play area shows the board",
	)

	for _, row := range []int16{1, 4, 5, 8, 9, 12} {
		assert.NotNil(t, projectedBoardFor(game(model.PhaseMainEvent, row, nil), rk, tk), "row %d", row)
	}
	assert.Nil(t, projectedBoardFor(game(model.PhaseMainEvent, 13, nil), rk, tk), "row 13: no update ahead")
	assert.Nil(t, projectedBoardFor(game(model.PhaseShakeUp, 14, nil), rk, tk))
	assert.Nil(t, projectedBoardFor(game(model.PhaseEnded, 14, nil), rk, tk))
}

// Callers read the plan tokens only when updateAhead says so, so it must be false
// from row 13: a main-event table there would pay for a read whose answer is nil.
func TestUpdateAhead_NotFromRow13(t *testing.T) {
	closing := gamepkg.PrologueStepClosing
	main := func(row int16) dbgen.Game { return dbgen.Game{Phase: model.PhaseMainEvent, CurrentRow: row} }
	for _, row := range []int16{1, 4, 5, 12} {
		assert.True(t, updateAhead(main(row)), "row %d", row)
	}
	assert.False(t, updateAhead(main(13)), "row 13: no update ahead, so no token read")
	assert.False(t, updateAhead(dbgen.Game{Phase: model.PhasePrologue, PrologueRankingStep: &closing}))
	assert.False(t, updateAhead(dbgen.Game{Phase: model.PhasePrologue}))
}

// twoOnTheTrack is every track with dummies at 1, 3 and 5, a at rank 2 and b at
// rank 4: a is the one real player above b on each track.
func twoOnTheTrack(a, b int64) []dbgen.Ranking {
	var out []dbgen.Ranking
	for _, cat := range rankingCategoryOrder {
		for rank := int16(1); rank <= 5; rank++ {
			r := dbgen.Ranking{GameID: 1, Category: cat, Rank: rank}
			switch rank {
			case 2:
				r.PlayerID = new(a)
			case 4:
				r.PlayerID = new(b)
			}
			out = append(out, r)
		}
	}
	return out
}

// A pick that changes nothing gets no mark, even though the rank it leaves is a
// climb. b already climbs past a on Make Demands; a second Power plan from b
// adds nothing, since b is already the top real player. Without the prepared
// plan the same pick is a climb and is marked up.
func TestMark_NoMarkWhenThePickChangesNothing(t *testing.T) {
	const a, b int64 = 1, 2
	project := func(tokens ...dbgen.PlanToken) *rankingProjection {
		return newRankingProjection(&eligibilityBoard{
			gameID: 1, rankings: twoOnTheTrack(a, b), tokens: tokens,
		}, 2)
	}

	mark, shift := project().Mark(b, model.PlanMakeWar, model.CategoryPower)
	assert.Equal(t, rankMarkUp, mark, "control: Make War alone climbs b past a")
	assert.EqualValues(t, 1, shift)

	prepared := dbgen.PlanToken{ID: 1, PlanType: model.PlanMakeDemands, PlayerID: b}
	mark, shift = project(prepared).Mark(b, model.PlanMakeWar, model.CategoryPower)
	assert.Equal(t, rankMarkNone, mark, "the climb is the prepared plan's, not this pick's")
	assert.Zero(t, shift)
}

// Falls even so is still a fall: a pick that leaves the rank where the plans
// already prepared leave it, and that rank is lower than now, is marked down.
func TestMark_FallsEvenSoStaysDown(t *testing.T) {
	p := mockProjection(6)
	mark, shift := p.Mark(mockAlice, model.PlanClandestinelyLiaise, model.CategoryKnowledge)
	assert.Equal(t, rankMarkDown, mark, "the prepared plans and this one both leave her a place lower")
	assert.EqualValues(t, 1, shift)
}

// The After board still marks a climber up. Board() calls rankMarkFor with
// without == with, so the no-mark case for a pick that changes nothing must not
// be moved into rankMarkFor: that would drop every climb from the board. This
// test fails if it is.
func TestProjectedBoard_ClimberStaysMarkedUp(t *testing.T) {
	const a, b int64 = 1, 2
	p := newRankingProjection(&eligibilityBoard{
		gameID: 1, rankings: twoOnTheTrack(a, b),
		tokens: []dbgen.PlanToken{{ID: 1, PlanType: model.PlanMakeDemands, PlayerID: b}},
	}, 2)
	require.NotNil(t, p)
	var power []rankMove
	for _, m := range p.Board().Moves {
		if m.Category == model.CategoryPower {
			power = append(power, m)
		}
	}
	assert.ElementsMatch(t, []rankMove{
		{PlayerID: b, Category: model.CategoryPower, Mark: rankMarkUp, Shift: 1},
		{PlayerID: a, Category: model.CategoryPower, Mark: rankMarkDown, Shift: 1},
	}, power)
}
