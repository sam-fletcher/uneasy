//go:build integration

package handler

// Each plan's ResolvingWaitees swaps the preparer for the Make Demands perform_steps winner on the
// steps the winner takes over, and marks them there (markStandIn): the marks are set where the
// substitution is made, not inferred, so each call site needs its own test or deleting it fails
// nothing. The table asks each handler directly, with the data a step leaves, and checks both
// ways: the stand-in is marked (and the demand is from the preparer), and a Make Demands winner
// who acts in a seat of their own on another step (the target, a guest, the asset's owner, the
// signatory) is not.

import (
	"context"
	"encoding/json"
	"strconv"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
	"uneasy/game"
	"uneasy/model"
)

func TestResolvingWaitees_MarkTheStandInWhereTheSubstitutionIsMade(t *testing.T) {
	type waitees func(context.Context, *dbgen.Queries, *dbgen.Plan) (model.RowState, bool)
	const (
		preparer = 0
		other    = 1 // the plan's target, a guest, the asset's owner: someone with a seat of their own
		third    = 2
	)
	// ids maps the table's indexes (preparer, other, third) to player ids.
	type ids [3]int64
	str := func(id int64) string { return strconv.FormatInt(id, 10) }

	cases := []struct {
		name     string
		planType model.PlanType
		waitees  waitees
		winner   int // index of the Make Demands perform_steps winner
		roll     string
		asset    bool                                                      // the plan's target asset is the other's main character
		data     func(p ids) any                                           // resolution_data
		setup    func(h *planLifecycle, plan dbgen.Plan, p ids) dbgen.Plan // returns the plan to ask
		acting   []int
		marked   []int // empty: acting in seats of their own
	}{
		{
			name: "Exchange Courtiers: the riposte is the preparer's to break", planType: model.PlanExchangeCourtiers,
			waitees: ecHandler{}.ResolvingWaitees, winner: third,
			data:   func(ids) any { return map[string]any{"exchange_courtiers": map[string]any{"phase": "riposte"}} },
			acting: []int{third}, marked: []int{third},
		},
		{
			name:     "Exchange Courtiers: the target's messy break is their own",
			planType: model.PlanExchangeCourtiers,
			waitees:  ecHandler{}.ResolvingWaitees,
			winner:   other,
			data:     func(ids) any { return map[string]any{"exchange_courtiers": map[string]any{"phase": "messy_break"}} },
			acting:   []int{other},
		},
		{
			name: "Chronicle Histories: a make's steps", planType: model.PlanChronicleHistories,
			waitees: chHandler{}.ResolvingWaitees, winner: third,
			data:   func(ids) any { return map[string]any{"choice_submitted": true} },
			acting: []int{third}, marked: []int{third},
		},
		{
			name:     "Chronicle Histories: wrapping the scene once every mar choice is in",
			planType: model.PlanChronicleHistories,
			waitees:  chHandler{}.ResolvingWaitees,
			winner:   third,
			roll:     marOutcome,
			data: func(p ids) any {
				return map[string]any{"make_mar_choices": []game.Choice{
					{PlayerID: &p[0], Option: "a"}, {PlayerID: &p[1], Option: "b"}, {PlayerID: &p[2], Option: "c"},
				}}
			},
			acting: []int{third},
			marked: []int{third},
		},
		{
			name:     "Chronicle Histories: the winner owes their own mar choice as a player",
			planType: model.PlanChronicleHistories,
			waitees:  chHandler{}.ResolvingWaitees,
			winner:   third,
			roll:     marOutcome,
			data:     func(ids) any { return map[string]any{} },
			acting:   []int{preparer, other, third},
		},
		{
			name: "Host Festivity: an insisted mar the host owes", planType: model.PlanHostFestivity,
			waitees: hfHandler{}.ResolvingWaitees, winner: third,
			data: func(p ids) any {
				return map[string]any{"festivity": map[string]any{"unchosen_host_mars": []int64{p[1]}}}
			},
			acting: []int{third}, marked: []int{third},
		},
		{
			name: "Host Festivity: nothing outstanding, ending the event", planType: model.PlanHostFestivity,
			waitees: hfHandler{}.ResolvingWaitees, winner: third,
			data: func(p ids) any {
				return map[string]any{"festivity": map[string]any{"outcomes": map[string]string{
					str(p[0]): "host", str(p[1]): "opt_out", str(p[2]): "opt_out",
				}}}
			},
			acting: []int{third}, marked: []int{third},
		},
		{
			name:     "Host Festivity: a guest who has not yet chosen is a guest, not the host",
			planType: model.PlanHostFestivity,
			waitees:  hfHandler{}.ResolvingWaitees,
			winner:   third,
			data:     func(ids) any { return map[string]any{"festivity": map[string]any{}} },
			acting:   []int{preparer, other, third},
		},
		{
			name: "Propose Decree: the addendum when the preparer is the signatory", planType: model.PlanProposeDecree,
			waitees: pdHandler{}.ResolvingWaitees, winner: third,
			data: func(p ids) any {
				return map[string]any{"propose_decree": map[string]any{
					"debate_started": true, "outcome": "make", "signatory_id": p[0],
				}}
			},
			acting: []int{third}, marked: []int{third},
		},
		{
			name: "Propose Decree: enacting the law once the addendum is placed", planType: model.PlanProposeDecree,
			waitees: pdHandler{}.ResolvingWaitees, winner: third,
			data: func(p ids) any {
				return map[string]any{"propose_decree": map[string]any{
					"debate_started": true, "outcome": "make", "signatory_id": p[1], "addendum_placed": true,
				}}
			},
			acting: []int{third}, marked: []int{third},
		},
		{
			name:     "Propose Decree: a winner who is the signatory places the addendum as signatory",
			planType: model.PlanProposeDecree,
			waitees:  pdHandler{}.ResolvingWaitees,
			winner:   third,
			data: func(p ids) any {
				return map[string]any{"propose_decree": map[string]any{
					"debate_started": true, "outcome": "make", "signatory_id": p[2],
				}}
			},
			acting: []int{third},
		},
		{
			name: "Spread Propaganda: the steps a committed pick still owes", planType: model.PlanSpreadPropaganda,
			waitees: spHandler{}.ResolvingWaitees, winner: third,
			data: func(ids) any {
				return map[string]any{"make_mar_choices": []game.Choice{{Option: spOptGivePeer}}}
			},
			acting: []int{third}, marked: []int{third},
		},
		{
			// The counter-propaganda plan is the interferer's, but it waits on its parent's steps, which
			// the winner takes: the row names the winner, from the parent's preparer.
			name: "Spread Propaganda: a counter waiting on its parent's steps", planType: model.PlanSpreadPropaganda,
			waitees: spHandler{}.ResolvingWaitees, winner: third,
			data: func(ids) any {
				return map[string]any{"make_mar_choices": []game.Choice{{Option: spOptGivePeer}}}
			},
			setup: func(h *planLifecycle, parent dbgen.Plan, p ids) dbgen.Plan {
				child := createPlanOnRow(h.t, h.q, &h.tg.Game, &h.tg.Players[other],
					model.PlanSpreadPropaganda, model.CategoryPower, 1)
				setPlanForTest(h, child.ID, map[string]any{
					"spread_propaganda": map[string]any{"original_plan_id": parent.ID},
				}, "")
				got, err := h.q.GetPlanByID(context.Background(), child.ID)
				require.NoError(h.t, err)
				return got
			},
			acting: []int{third}, marked: []int{third},
		},
		{
			name: "Spread Rumors: the steps a committed make still owes", planType: model.PlanSpreadRumors,
			waitees: srHandler{}.ResolvingWaitees, winner: third,
			data: func(ids) any {
				return map[string]any{
					"spread_rumors":    map[string]any{},
					"make_mar_choices": []game.Choice{{Option: srOptBreakTarget}},
				}
			},
			acting: []int{third}, marked: []int{third},
		},
		{
			name:     "Spread Rumors: a mar is the target asset's owner's, who may be the winner",
			planType: model.PlanSpreadRumors,
			waitees:  srHandler{}.ResolvingWaitees,
			winner:   other,
			roll:     marOutcome,
			asset:    true,
			data:     func(ids) any { return map[string]any{} },
			acting:   []int{other},
		},
		{
			name:     "Clandestinely Liaise: together at last, moving the meeting on",
			planType: model.PlanClandestinelyLiaise,
			waitees:  clHandler{}.ResolvingWaitees,
			winner:   third,
			data: func(p ids) any {
				return map[string]any{"liaise": map[string]any{"phase": "together_at_last", "partner_id": p[1]}}
			},
			acting: []int{third},
			marked: []int{third},
		},
		{
			name:     "Clandestinely Liaise: the partner who won owes only their own seat",
			planType: model.PlanClandestinelyLiaise,
			waitees:  clHandler{}.ResolvingWaitees,
			winner:   other,
			data: func(p ids) any {
				return map[string]any{"liaise": map[string]any{
					"phase": "secrets_we_keep", "partner_id": p[1],
					"kept_secrets": []game.KeptSecret{{PlayerID: p[0], AssetID: 1}},
				}}
			},
			acting: []int{other},
		},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			h := newPlanLifecycle(t, 3)
			ctx := context.Background()
			p := ids{h.tg.Players[0].ID, h.tg.Players[1].ID, h.tg.Players[2].ID}
			plan := createPlanOnRow(t, h.q, &h.tg.Game, &h.tg.Players[preparer], c.planType, model.CategoryPower, 1)
			setPlanForTest(h, plan.ID, c.data(p), c.roll)
			_, err := h.pool.Exec(ctx, `UPDATE plans SET target_player_id = $2 WHERE id = $1`, plan.ID, p[other])
			require.NoError(t, err)
			if c.asset {
				_, err = h.pool.Exec(ctx, `UPDATE plans SET target_asset_id = $2 WHERE id = $1`,
					plan.ID, h.mainCharacterID(other))
				require.NoError(t, err)
			}
			h.seedMadeDemand(c.winner, plan.ID, game.DemandOptionWinners{game.DemandOptionPerformSteps: p[c.winner]})

			asked, err := h.q.GetPlanByID(ctx, plan.ID)
			require.NoError(t, err)
			if c.setup != nil {
				asked = c.setup(h, asked, p)
			}
			rs, ok := c.waitees(ctx, h.q, &asked)
			require.True(t, ok, "the handler names who the row waits on")

			ofIdx := func(idx []int) []int64 {
				var out []int64
				for _, i := range idx {
					out = append(out, p[i])
				}
				return out
			}
			assert.ElementsMatch(t, ofIdx(c.acting), rs.ActingPlayerIDs, "who the row waits on")
			assert.ElementsMatch(t, ofIdx(c.marked), rs.DemandedPlayerIDs, "who is acting under the demand")
			if len(c.marked) == 0 {
				assert.Nil(t, rs.DemandedFromID)
				return
			}
			require.NotNil(t, rs.DemandedFromID)
			assert.Equal(t, p[preparer], *rs.DemandedFromID, "demanded from the plan's preparer")
		})
	}
}

// setPlanForTest sets a plan resolving with the given resolution_data and, when roll is not
// empty, a resolved roll of that outcome.
func setPlanForTest(h *planLifecycle, planID int64, data any, roll string) {
	h.t.Helper()
	ctx := context.Background()
	raw, err := json.Marshal(data)
	require.NoError(h.t, err)
	_, err = h.pool.Exec(ctx,
		`UPDATE plans SET status = 'resolving', resolution_data = $2 WHERE id = $1`, planID, string(raw))
	require.NoError(h.t, err)
	if roll != "" {
		_, err = h.pool.Exec(ctx, `INSERT INTO dice_rolls (game_id, plan_id, actor_id, difficulty, stage, outcome)
			SELECT game_id, id, preparer_id, 3, 'resolved', $2 FROM plans WHERE id = $1`, planID, roll)
		require.NoError(h.t, err)
	}
}
