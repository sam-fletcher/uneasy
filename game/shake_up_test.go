package game

import (
	"fmt"
	"testing"

	"github.com/stretchr/testify/assert"
)

func TestShakeUpTurnOrder_reverseRankSkipsDummies(t *testing.T) {
	pid := func(v int64) *int64 { return &v }
	rankings := []RankingRow{
		{PlayerID: pid(10), Category: "esteem", Rank: 1}, // top status
		{PlayerID: nil, Category: "esteem", Rank: 2},     // dummy
		{PlayerID: pid(20), Category: "esteem", Rank: 3},
		{PlayerID: pid(30), Category: "esteem", Rank: 5}, // lowest status
		// a different category must not leak in
		{PlayerID: pid(99), Category: "power", Rank: 5},
	}
	// Reverse rank: lowest status (rank 5) first, dummies skipped.
	assert.Equal(t, []int64{30, 20, 10}, ShakeUpTurnOrder("esteem", rankings))
}

func TestNextShakeUpActor(t *testing.T) {
	order := []int64{30, 20, 10} // reverse-rank: 30 lowest status, acts first
	pid := func(v int64) *int64 { return &v }

	all := map[int64]bool{30: true, 20: true, 10: true}

	t.Run("no spends yet → first in order", func(t *testing.T) {
		assert.Equal(t, int64(30), NextShakeUpActor(order, all, nil))
	})

	t.Run("advances to the next holder after last actor", func(t *testing.T) {
		assert.Equal(t, int64(20), NextShakeUpActor(order, all, pid(30)))
		assert.Equal(t, int64(10), NextShakeUpActor(order, all, pid(20)))
	})

	t.Run("loops back to the front", func(t *testing.T) {
		assert.Equal(t, int64(30), NextShakeUpActor(order, all, pid(10)))
	})

	t.Run("skips players with no tokens", func(t *testing.T) {
		// 20 is out of tokens; after 30 the turn skips to 10.
		some := map[int64]bool{30: true, 20: false, 10: true}
		assert.Equal(t, int64(10), NextShakeUpActor(order, some, pid(30)))
	})

	t.Run("sole token-holder keeps the turn", func(t *testing.T) {
		only30 := map[int64]bool{30: true, 20: false, 10: false}
		// After 30 acts, wrapping past the empty players returns to 30.
		assert.Equal(t, int64(30), NextShakeUpActor(order, only30, pid(30)))
	})

	t.Run("nobody holds tokens → 0", func(t *testing.T) {
		none := map[int64]bool{30: false, 20: false, 10: false}
		assert.Equal(t, int64(0), NextShakeUpActor(order, none, pid(10)))
	})
}

// ── Sealed reaction rounds ───────────────────────────────────────────────────

func TestSplitShakeUpMove(t *testing.T) {
	// start is the extra when the round opens, cantAfford the first extra the spender can't pay.
	for _, c := range []struct {
		name              string
		move, start, cant int
		want              ShakeUpPickParts
	}{
		{"let it stand", 0, 2, 5, ShakeUpPickParts{}},
		{"a raise in the middle of the line", 2, 1, 5, ShakeUpPickParts{Raise: 2}},
		{"a raise that stops exactly at CAN'T AFFORD", 4, 1, 5, ShakeUpPickParts{Raise: 4}},
		{"a raise past CAN'T AFFORD: the rest counteracts lowers", 4, 3, 5, ShakeUpPickParts{Raise: 2, CounterLowers: 2}},
		{"raise 3 & counteract up to 1 lower", 4, 2, 5, ShakeUpPickParts{Raise: 3, CounterLowers: 1}},
		{"at CAN'T AFFORD already, a + is all counteract", 2, 5, 5, ShakeUpPickParts{CounterLowers: 2}},
		{"a lower in the middle of the line", -1, 2, 5, ShakeUpPickParts{Lower: 1}},
		{"lower 1 & counteract up to 1 raise", -2, 1, 5, ShakeUpPickParts{Lower: 1, CounterRaises: 1}},
		{"at extra 0, a − is all counteract", -2, 0, 5, ShakeUpPickParts{CounterRaises: 2}},
		// A spend open across the deploy can start past CAN'T AFFORD: it can't be raised
		// and a raise is a pure counteract against lowers.
		{"started past CAN'T AFFORD", 2, 6, 4, ShakeUpPickParts{CounterLowers: 2}},
		{"started past CAN'T AFFORD, lowering", -2, 6, 4, ShakeUpPickParts{Lower: 2}},
	} {
		t.Run(c.name, func(t *testing.T) {
			assert.Equal(t, c.want, SplitShakeUpMove(c.move, c.start, c.cant))
		})
	}
}

// TestSplitShakeUpMove_SharedTable is the same table as the one in frontend/src/lib/shakeUp/shakeUpReact.test.ts
// ("splitMove: the table shared with game.SplitShakeUpMove"). The client draws the stepper from its
// own copy of the arithmetic, so a change to one without the other fails a test on one side. Edit
// both tables together. Rows: move, start, CAN'T AFFORD -> raise, lower, counter-raises, counter-lowers.
func TestSplitShakeUpMove_SharedTable(t *testing.T) {
	for _, c := range []struct {
		move, start, cant, raise, lower, counterRaises, counterLowers int
	}{
		{0, 2, 3, 0, 0, 0, 0},
		{2, 0, 3, 2, 0, 0, 0},
		{-2, 0, 3, 0, 0, 2, 0},
		{2, 1, 3, 2, 0, 0, 0},
		{-2, 1, 3, 0, 1, 1, 0},
		{2, 3, 3, 0, 0, 0, 2},
		{-2, 3, 3, 0, 2, 0, 0},
		{2, 4, 3, 0, 0, 0, 2},
		{-2, 4, 3, 0, 2, 0, 0},
		{4, 1, 3, 2, 0, 0, 2},
		{4, 0, 3, 3, 0, 0, 1},
		{-3, 1, 3, 0, 1, 2, 0},
	} {
		t.Run(fmt.Sprintf("move %d from %d of %d", c.move, c.start, c.cant), func(t *testing.T) {
			assert.Equal(t, ShakeUpPickParts{
				Raise: c.raise, Lower: c.lower, CounterRaises: c.counterRaises, CounterLowers: c.counterLowers,
			}, SplitShakeUpMove(c.move, c.start, c.cant))
		})
	}
}

// pk builds a pick: the player, the stepper move, tokens held when the round opened, rank.
func pk(id int64, move, pool, rank int) ShakeUpPick {
	return ShakeUpPick{PlayerID: id, Move: move, Pool: pool, Rank: rank}
}

// spentBy lists each player's spent tokens in the order the picks were given.
func spentBy(res ShakeUpRoundResult) []int {
	out := make([]int, len(res.Outcomes))
	for i, o := range res.Outcomes {
		out[i] = o.Spent
	}
	return out
}

// Each case is one round: where it opens (start), CAN'T AFFORD (cant), the picks, and what the
// round must leave: the extra, what each player spent in the order of the picks, and whether
// another round opens.
func TestResolveShakeUpRound(t *testing.T) {
	const bob, alice, carol, dan, erin = 1, 2, 3, 4, 5
	for _, c := range []struct {
		name        string
		start, cant int
		picks       []ShakeUpPick
		wantEnd     int
		wantSpent   []int
		wantNext    bool
	}{
		{
			name: "nobody moves: everyone lets it stand, and the window closes",
			cant: 5, picks: []ShakeUpPick{pk(bob, 0, 3, 1), pk(alice, 0, 3, 2)},
			wantEnd: 0, wantSpent: []int{0, 0}, wantNext: false,
		},
		{
			name: "no conflict: a raise alone is spent, and the window closes at once",
			cant: 5, picks: []ShakeUpPick{pk(bob, 2, 3, 1), pk(alice, 0, 3, 2)},
			wantEnd: 2, wantSpent: []int{2, 0}, wantNext: false,
		},
		{
			name:  "a lower alone is spent, and the window closes at once",
			start: 3, cant: 5, picks: []ShakeUpPick{pk(bob, -2, 3, 1), pk(alice, 0, 3, 2)},
			wantEnd: 1, wantSpent: []int{2, 0}, wantNext: false,
		},
		{
			name: "a raise met by a counteract: both spent, the cost stays, and a second round opens",
			cant: 5, picks: []ShakeUpPick{pk(bob, 2, 3, 1), pk(alice, -2, 3, 2)},
			wantEnd: 0, wantSpent: []int{2, 2}, wantNext: true,
		},
		{
			name:  "a raise met by a lower: they cancel, both spent, a second round opens",
			start: 2, cant: 5, picks: []ShakeUpPick{pk(bob, 2, 3, 1), pk(alice, -2, 3, 2)},
			wantEnd: 2, wantSpent: []int{2, 2}, wantNext: true,
		},
		{
			name:  "both sides spent but nobody has a token left: the window closes",
			start: 2, cant: 5, picks: []ShakeUpPick{pk(bob, 2, 2, 1), pk(alice, -2, 2, 2)},
			wantEnd: 2, wantSpent: []int{2, 2}, wantNext: false,
		},
		{
			name: "an unneeded counteract costs nothing",
			cant: 5, picks: []ShakeUpPick{pk(bob, 0, 3, 1), pk(alice, -3, 3, 2)},
			wantEnd: 0, wantSpent: []int{0, 0}, wantNext: false,
		},
		{
			name: "a counteract bigger than the raise spends only what it answered",
			cant: 5, picks: []ShakeUpPick{pk(bob, 1, 3, 1), pk(alice, -3, 3, 2)},
			wantEnd: 0, wantSpent: []int{1, 1}, wantNext: true,
		},
		{
			name: "a counteract smaller than the raise answers part of it: the rest goes through",
			cant: 5, picks: []ShakeUpPick{pk(bob, 3, 3, 1), pk(alice, -1, 3, 2)},
			wantEnd: 2, wantSpent: []int{3, 1}, wantNext: true,
		},
		{
			name: "a counteract against lowers answers a lower",
			// start 2, CAN'T AFFORD 3: bob's +3 raises 1 (to the end) and counteracts up to 2 lowers.
			// alice lowers 2. Net −1, one counteract fires: the cost stays at 2.
			start: 2, cant: 3, picks: []ShakeUpPick{pk(bob, 3, 4, 1), pk(alice, -2, 3, 2)},
			wantEnd: 2, wantSpent: []int{2, 2}, wantNext: true,
		},
		{
			name: "a counteract never answers a counteract (bob raises 3 and counteracts 1 lower, alice counteracts 2 raises)",
			// +1: bob's counteract has nothing to answer and goes unspent.
			cant: 3, picks: []ShakeUpPick{pk(bob, 4, 4, 1), pk(alice, -2, 3, 2)},
			wantEnd: 1, wantSpent: []int{3, 2}, wantNext: true,
		},
		{
			name: "two defenders' lowers past 0: only the one that moved the cost is spent, split evenly",
			// start 1: carol and dan each lower 1; one of them was enough. Remainder by pips, then rank.
			start: 1, cant: 5, picks: []ShakeUpPick{pk(carol, -1, 3, 2), pk(dan, -1, 3, 1)},
			wantEnd: 0, wantSpent: []int{0, 1}, wantNext: false,
		},
		{
			name:  "two defenders' lowers past 0, the second with more pips pays",
			start: 1, cant: 5, picks: []ShakeUpPick{pk(carol, -1, 2, 1), pk(dan, -1, 4, 2)},
			wantEnd: 0, wantSpent: []int{0, 1}, wantNext: false,
		},
		{
			name:  "three defenders lower 2, 2 and 1 against an extra of 3: the 5 offered are cut to 3, evenly",
			start: 3, cant: 6, picks: []ShakeUpPick{pk(bob, -2, 4, 1), pk(carol, -2, 4, 2), pk(dan, -1, 4, 3)},
			// Evenly: 1 each, and dan's whole offer is 1.
			wantEnd: 0, wantSpent: []int{1, 1, 1}, wantNext: false,
		},
		{
			name:  "the even split capped by a small offer (N = 4, offers 3 and 1: pays 3 and 1)",
			start: 4, cant: 9, picks: []ShakeUpPick{pk(alice, -3, 5, 1), pk(dan, -1, 5, 2)},
			wantEnd: 0, wantSpent: []int{3, 1}, wantNext: false,
		},
		{
			name: "an offer that is cut, with one small offer: 3, 1 and 2 offered, 4 effective",
			cant: 4, picks: []ShakeUpPick{pk(alice, 3, 5, 1), pk(dan, 1, 5, 2), pk(erin, 2, 5, 3)},
			// Evenly 1 each (dan's whole offer); 3 left for alice (3) and erin (2): 1 each, remainder
			// 1 to whoever offered most.
			wantEnd: 4, wantSpent: []int{2, 1, 1}, wantNext: false,
		},
		{
			name: "all three tie-breaks, CAN'T AFFORD at +4: bob 3 raises/4 pips, dan 3/4, erin 2/2 → 1, 2, 1",
			// +8, stopped at +4: evenly 1 each, the remainder to the biggest offers (bob and dan), tied
			// on pips; dan ranks above bob.
			cant: 4, picks: []ShakeUpPick{pk(bob, 3, 4, 2), pk(dan, 3, 4, 1), pk(erin, 2, 2, 3)},
			wantEnd: 4, wantSpent: []int{1, 2, 1}, wantNext: false,
		},
		{
			name: "tie-break 1: the remainder goes to whoever offered most, whatever their pips",
			cant: 3, picks: []ShakeUpPick{pk(bob, 2, 9, 1), pk(dan, 3, 3, 2)},
			// 5 offered, 3 effective: evenly 1 each, remainder 1 to dan (3 > 2) though bob holds more.
			wantEnd: 3, wantSpent: []int{1, 2}, wantNext: false,
		},
		{
			name: "tie-break 2: equal offers, the remainder goes to the most pips, not the better rank",
			cant: 3, picks: []ShakeUpPick{pk(bob, 3, 3, 1), pk(dan, 3, 5, 2)},
			wantEnd: 3, wantSpent: []int{1, 2}, wantNext: false,
		},
		{
			name: "tie-break 3: equal offers and pips, the remainder goes to the higher rank",
			cant: 3, picks: []ShakeUpPick{pk(bob, 3, 4, 2), pk(dan, 3, 4, 1)},
			wantEnd: 3, wantSpent: []int{1, 2}, wantNext: false,
		},
		{
			name: "the order the picks came in changes nothing",
			cant: 3, picks: []ShakeUpPick{pk(dan, 3, 4, 1), pk(bob, 3, 4, 2)},
			wantEnd: 3, wantSpent: []int{2, 1}, wantNext: false,
		},
		{
			name: "counteracts beyond the raise they answer are cut evenly",
			// 3 raised, 5 counteracting: 3 of the counteracts fire, split 2 and 1 by the same rules.
			cant: 9, picks: []ShakeUpPick{pk(bob, 3, 5, 1), pk(alice, -3, 5, 2), pk(carol, -2, 4, 3)},
			wantEnd: 0, wantSpent: []int{3, 2, 1}, wantNext: true,
		},
		{
			name: "a raise cut at CAN'T AFFORD, then a counteract answers what is left of it",
			// bob and dan raise 3 each (+6), but only 4 fit: the cap comes first, so alice's
			// counteract answers the +4 that took effect and takes it to +3. She pays 1, and
			// both sides spent, so another round opens. The raises' 4 are split 2 and 2.
			cant: 4, picks: []ShakeUpPick{pk(bob, 3, 5, 1), pk(dan, 3, 5, 2), pk(alice, -1, 3, 3)},
			wantEnd: 3, wantSpent: []int{2, 2, 1}, wantNext: true,
		},
		{
			name: "lowers cut at 0, then a counteract against lowers answers what is left of them",
			// The mirror: the extra is at CAN'T AFFORD (4), bob and dan lower 3 each (-6), but only 4
			// fit before 0. alice presses + (past the ceiling, so a counteract against lowers):
			// it answers the -4 that took effect and the extra ends at 1. She pays 1; both sides
			// spent, so another round opens.
			start: 4, cant: 4, picks: []ShakeUpPick{pk(bob, -3, 5, 1), pk(dan, -3, 5, 2), pk(alice, 1, 3, 3)},
			wantEnd: 1, wantSpent: []int{2, 2, 1}, wantNext: true,
		},
		{
			name:  "a spend open across the deploy, already past CAN'T AFFORD: a raise is only a counteract",
			start: 6, cant: 4, picks: []ShakeUpPick{pk(bob, 2, 3, 1), pk(alice, 0, 3, 2)},
			wantEnd: 6, wantSpent: []int{0, 0}, wantNext: false,
		},
		{
			name: "no reactors: nothing to resolve",
			cant: 4, picks: nil,
			wantEnd: 0, wantSpent: []int{}, wantNext: false,
		},
	} {
		t.Run(c.name, func(t *testing.T) {
			res := ResolveShakeUpRound(c.start, c.cant, c.picks)
			assert.Equal(t, c.wantEnd, res.EndExtra, "extra")
			assert.Equal(t, c.wantSpent, spentBy(res), "spent, in pick order")
			assert.Equal(t, c.wantNext, res.NextRound, "another round")
			for i, o := range res.Outcomes {
				assert.Equal(t, c.picks[i].PlayerID, o.PlayerID)
				assert.GreaterOrEqual(t, o.Offered-o.Spent, 0, "nobody spends more than they offered")
				assert.LessOrEqual(t, o.Spent, c.picks[i].Pool, "nobody spends more than they hold")
			}
		})
	}
}

// Shuffling the picks never changes who pays what: the resolution has no order.
func TestResolveShakeUpRound_NoOrder(t *testing.T) {
	picks := []ShakeUpPick{pk(1, 3, 4, 2), pk(2, 3, 4, 1), pk(3, 2, 2, 3), pk(4, -2, 3, 4), pk(5, -1, 6, 5)}
	want := map[int64]int{}
	for _, o := range ResolveShakeUpRound(1, 4, picks).Outcomes {
		want[o.PlayerID] = o.Spent
	}
	for _, perm := range [][]int{{4, 3, 2, 1, 0}, {2, 0, 4, 1, 3}, {1, 3, 0, 4, 2}} {
		shuffled := make([]ShakeUpPick, len(picks))
		for i, j := range perm {
			shuffled[i] = picks[j]
		}
		for _, o := range ResolveShakeUpRound(1, 4, shuffled).Outcomes {
			assert.Equal(t, want[o.PlayerID], o.Spent, "player %d", o.PlayerID)
		}
	}
}

// Whatever the picks, a round spends no more than was offered and never leaves the line.
func TestResolveShakeUpRound_Invariants(t *testing.T) {
	moves := []int{-3, -2, -1, 0, 1, 2, 3}
	for start := range 5 {
		for _, a := range moves {
			for _, b := range moves {
				for _, c := range moves {
					picks := []ShakeUpPick{pk(1, a, 3, 1), pk(2, b, 3, 2), pk(3, c, 3, 3)}
					res := ResolveShakeUpRound(start, 4, picks)
					assert.GreaterOrEqual(t, res.EndExtra, 0)
					assert.LessOrEqual(t, res.EndExtra, max(4, start))
					for i, o := range res.Outcomes {
						assert.GreaterOrEqual(t, o.Spent, 0, "start %d picks %v", start, []int{a, b, c})
						assert.LessOrEqual(t, o.Spent, abs(picks[i].Move), "start %d picks %v", start, []int{a, b, c})
					}
				}
			}
		}
	}
}
