//go:build integration

// handler/demand_keeper_integration_test.go — the Make Demands keep_assets winner
// (the keeper): what the log says they get, and the two assets that reach them
// through a second plan (RULINGS, Make Demands, "Keep-assets follows").

package handler

import (
	"testing"

	"github.com/stretchr/testify/assert"

	"uneasy/game"
)

// noKeeper stands for "no Make Demands on the plan" in the keeper cases below.
const noKeeper = -1

// seedKeeper gives players[idx] a made demand against planID holding keep_assets
// alone; noKeeper seeds nothing.
func seedKeeper(h *planLifecycle, idx int, planID int64) {
	if idx == noKeeper {
		return
	}
	h.seedMadeDemand(idx, planID, game.DemandOptionWinners{game.DemandOptionKeepAssets: h.tg.Players[idx].ID})
}

// ── An ordinary duel's settlement line ───────────────────────────────────────

// The duel's victor, not the keeper, is the one who won it.
func TestDemandKeeper_DuelLineNamesTheVictorAndTheTaker(t *testing.T) {
	const tail = "; all staked assets are leveraged."
	cases := []struct {
		name string
		// keeper is a player index offset from the target's; nil means no demand.
		keeper func(prep, target int) int
		want   func(victor, loser, third, stake string) string
		owner  func(prep, target int) int
	}{
		{
			name:   "no demand",
			keeper: func(int, int) int { return noKeeper },
			want: func(v, l, _, st string) string {
				return v + " won the duel and took 1 staked asset from " + l + ": " + st + tail
			},
			owner: func(prep, _ int) int { return prep },
		},
		{
			name:   "the preparer keeps",
			keeper: func(prep, _ int) int { return prep },
			want: func(v, l, _, st string) string {
				return v + " won the duel and took 1 staked asset from " + l + ": " + st + tail
			},
			owner: func(prep, _ int) int { return prep },
		},
		{
			name:   "a third player keeps",
			keeper: func(_, target int) int { return (target + 1) % 5 },
			want: func(v, l, third, st string) string {
				return v + " won the duel; " + third + " takes 1 staked asset from " + l + ": " + st + tail
			},
			owner: func(_, target int) int { return (target + 1) % 5 },
		},
		{
			name:   "the loser keeps",
			keeper: func(_, target int) int { return target },
			want: func(v, l, _, st string) string {
				return v + " won the duel; " + l + " keeps the 1 staked asset claimed: " + st + tail
			},
			owner: func(_, target int) int { return target },
		},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			h := newPlanLifecycle(t, 5)
			target := (h.focusPlayerIdx() + 1) % 5
			prepStake := h.seedPeer(h.focusPlayerIdx(), "Preparer stake")
			targetStake := h.seedPeer(target, "Target stake")
			planID, prep := seedDuelToBouts(t, h, target, []int64{prepStake}, []int64{targetStake})
			pinDuelDice(t, h, planID, prep, target, preparerSweepsPrep, preparerSweepsTarg)
			keeper := c.keeper(prep, target)
			seedKeeper(h, keeper, planID)
			runDuelBouts(t, h, planID, prep, target)

			third := ""
			if keeper != noKeeper {
				third = h.mark(keeper)
			}
			want := c.want(h.mark(prep), h.mark(target), third, "**Target stake**")
			assert.Equal(t, want, logWith(t, h, "won the duel"))
			assert.Equal(t, h.tg.Players[c.owner(prep, target)].ID, assetOwner(t, h, targetStake))
		})
	}
}
