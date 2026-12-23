//go:build integration

// handler/demand_keeper_integration_test.go — the Make Demands keep_assets winner
// (the keeper): what the log says they get, and the two assets that reach them
// through a second plan (RULINGS, Make Demands, "Keep-assets follows").

package handler

import (
	"context"
	"net/http"
	"strconv"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
	"uneasy/game"
	"uneasy/model"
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

// ── A duel fought at a Host Festivity ────────────────────────────────────────

// festDuel is a duel accepted at a festivity, with one stake a side.
type festDuel struct {
	h                  *planLifecycle
	festivity          dbgen.Plan
	duelID             int64
	host, guest        int
	challenger, target int
	hostStake          int64
	guestStake         int64
}

// startFestDuel has the host (hostChallenges) or a guest (having rolled a make) challenge the
// other, who accepts; keeper's demand, if any, is on the festivity. The dice and bouts come next
// (fight).
func startFestDuel(t *testing.T, hostChallenges bool, keeper func(host, guest int) int) festDuel {
	t.Helper()
	h := newPlanLifecycle(t, 5) // five players, so the challenged can hold esteem rank 5
	plan, host := hfPrepareToSocializing(t, h)
	d := festDuel{h: h, festivity: plan, host: host, guest: (host + 1) % 5}
	d.challenger, d.target = d.host, d.guest
	if !hostChallenges {
		d.challenger, d.target = d.guest, d.host
	}
	seedKeeper(h, keeper(d.host, d.guest), plan.ID)
	d.hostStake = h.seedPeer(d.host, "Host stake")
	d.guestStake = h.seedPeer(d.guest, "Guest stake")
	pinEsteemRank(t, h, h.tg.Players[d.target].ID, 5)
	pinEsteemRank(t, h, h.tg.Players[d.challenger].ID, 1)

	var code int
	var body map[string]any
	targetID := h.tg.Players[d.target].ID
	if hostChallenges {
		code, body = hfHostDuel(t, h, plan.ID, d.host, targetID)
	} else {
		h.forceRoll(hfStartRoll(t, h, plan.ID, d.guest), "make", 0)
		code, body = h.post(d.guest, hfPath(plan.ID, "challenge-duel"), hfChallengeBody(targetID))
	}
	require.Equalf(t, http.StatusCreated, code, "challenge: %v", body)
	code, body = h.post(d.target, hfPath(plan.ID, "respond-challenge"), map[string]any{"accept": true})
	require.Equalf(t, http.StatusCreated, code, "accept: %v", body)
	d.duelID = int64(body["duel_plan_id"].(float64))
	return d
}

// stakeOf is players[idx]'s stake (the host's or the guest's).
func (d festDuel) stakeOf(idx int) int64 {
	if idx == d.host {
		return d.hostStake
	}
	return d.guestStake
}

// fight elects, stakes and runs the bouts so that the challenger wins (make) or the
// challenged does (mar). A make's lone claim applies itself; a mar waits on the challenged.
func (d festDuel) fight(t *testing.T, outcome string) {
	t.Helper()
	h := d.h
	for _, idx := range []int{d.challenger, d.target} {
		code, body := h.post(idx, duelRoute(d.duelID, "elect-champion"), map[string]any{"asset_id": nil})
		require.Equalf(t, http.StatusOK, code, "elect-champion: %v", body)
		code, body = h.post(idx, duelRoute(d.duelID, "select-stakes"),
			map[string]any{"asset_ids": []int64{d.stakeOf(idx)}})
		require.Equalf(t, http.StatusOK, code, "select-stakes: %v", body)
	}
	prepDie, targDie := preparerSweepsPrep, preparerSweepsTarg
	if outcome == marOutcome {
		prepDie, targDie = targetSweepsPrep, targetSweepsTarg
	}
	pinDuelDice(t, h, d.duelID, d.challenger, d.target, prepDie, targDie)
	runDuelBouts(t, h, d.duelID, d.challenger, d.target)
}

// claim takes the challenger's stake as the challenged player after a mar.
func (d festDuel) claim(t *testing.T) {
	t.Helper()
	d.h.makeChoiceAs(d.target, d.duelID, marOutcome, []string{strconv.FormatInt(d.stakeOf(d.challenger), 10)})
}

// keeperCases are who holds keep_assets on the festivity, and who then gets the host's takings.
var keeperCases = []struct {
	name   string
	keeper func(host, guest int) int
	taker  func(host, guest int) int
}{
	{"no demand", func(int, int) int { return noKeeper }, func(h, _ int) int { return h }},
	{"the host keeps", func(h, _ int) int { return h }, func(h, _ int) int { return h }},
	{"a third player keeps", func(_, g int) int { return (g + 1) % 5 }, func(_, g int) int { return (g + 1) % 5 }},
	{"the opponent keeps", func(_, g int) int { return g }, func(_, g int) int { return g }},
}

// The host's stakes won go to the festivity's keeper, whichever side of the duel they were on.
func TestDemandKeeper_FestivityHostsWinningsGoToTheKeeper(t *testing.T) {
	for _, side := range []struct {
		name       string
		challenges bool
		outcome    string
	}{
		{"as challenger", true, makeOutcome},
		{"as challenged", false, marOutcome},
	} {
		for _, c := range keeperCases {
			t.Run(side.name+", "+c.name, func(t *testing.T) {
				d := startFestDuel(t, side.challenges, c.keeper)
				d.fight(t, side.outcome)
				taker := c.taker(d.host, d.guest)

				if side.outcome == marOutcome {
					// Who picks doesn't change: the host, not the keeper.
					if taker != d.host {
						code, _ := d.h.post(taker, planPath(d.duelID, "make-choice"), map[string]any{
							"result": marOutcome, "choices": []string{strconv.FormatInt(d.guestStake, 10)},
						})
						assert.Equal(t, http.StatusForbidden, code, "the keeper may not pick the stakes")
					}
					d.claim(t)
				}

				d.h.requireResolved(d.duelID, side.outcome)
				assert.Equal(t, d.h.tg.Players[taker].ID, assetOwner(t, d.h, d.guestStake), "the stake won")
				assert.Equal(t, d.h.tg.Players[d.host].ID, assetOwner(t, d.h, d.hostStake), "the host's own")
				victor := d.h.mark(d.host)
				line := logWith(t, d.h, "won the duel")
				assert.Contains(t, line, victor+" won the duel")
				if taker != d.host && taker != d.guest {
					assert.Contains(t, line, d.h.mark(taker)+" takes 1 staked asset from "+d.h.mark(d.guest))
				}
				if taker == d.guest {
					assert.Contains(t, line, d.h.mark(d.guest)+" keeps the 1 staked asset claimed")
				}
			})
		}
	}
}

// Sparing is the host's, and the line names the host, not the keeper.
func TestDemandKeeper_FestivityHostSparesTheGuest(t *testing.T) {
	d := startFestDuel(t, false, func(_, g int) int { return (g + 1) % 5 })
	d.fight(t, marOutcome)
	d.h.makeChoiceAs(d.host, d.duelID, marOutcome, []string{pduelSpare})

	assert.Contains(t, logWith(t, d.h, "won the duel"),
		d.h.mark(d.host)+" won the duel and spared "+d.h.mark(d.guest))
}

// A guest's winnings never move, on the challenging side or the challenged.
func TestDemandKeeper_FestivityGuestsWinningsStay(t *testing.T) {
	third := func(_, g int) int { return (g + 1) % 5 }
	for _, side := range []struct {
		name       string
		challenges bool // the host challenges
		outcome    string
	}{
		{"the guest challenged the host and won", false, makeOutcome},
		{"the host challenged the guest and lost", true, marOutcome},
	} {
		t.Run(side.name, func(t *testing.T) {
			d := startFestDuel(t, side.challenges, third)
			d.fight(t, side.outcome)
			if side.outcome == marOutcome {
				d.claim(t)
			}

			d.h.requireResolved(d.duelID, side.outcome)
			assert.Equal(t, d.h.tg.Players[d.guest].ID, assetOwner(t, d.h, d.hostStake), "the guest keeps it")
		})
	}
}

// An ordinary duel's mar stays with the opponent, demand or none.
func TestDemandKeeper_AnOrdinaryDuelsMarIsUnchanged(t *testing.T) {
	for _, keeper := range []string{"none", "third"} {
		t.Run(keeper, func(t *testing.T) {
			h := newPlanLifecycle(t, 5)
			target := (h.focusPlayerIdx() + 1) % 5
			prepStake := h.seedPeer(h.focusPlayerIdx(), "Preparer stake")
			targetStake := h.seedPeer(target, "Target stake")
			planID, _ := seedDuelToRollPinned(t, h, target,
				[]int64{prepStake}, []int64{targetStake}, targetSweepsPrep, targetSweepsTarg)
			if keeper == "third" {
				seedKeeper(h, (target+1)%5, planID)
			}

			h.makeChoiceAs(target, planID, marOutcome, []string{strconv.FormatInt(prepStake, 10)})

			assert.Equal(t, h.tg.Players[target].ID, assetOwner(t, h, prepStake))
		})
	}
}

// A duel fought at a festivity is born resolving, so no demand can be made against it: the
// festivity's is the only one that reaches its takings.
func TestDemandKeeper_NoDemandCanBeMadeAgainstAFestivityDuel(t *testing.T) {
	d := startFestDuel(t, true, func(int, int) int { return noKeeper })
	_, msg := mdHandler{}.ValidatePreparation(context.Background(), &ValidationContext{
		Q: d.h.q, Game: &d.h.tg.Game, Player: &d.h.tg.Players[(d.guest+1)%5], TargetPlanID: &d.duelID,
	})
	assert.Contains(t, msg, "already resolving")
}

// A festivity that can't be read fails the claim: it may be the one the duel belongs to.
func TestDemandKeeper_AnUnreadableFestivityFailsTheClaim(t *testing.T) {
	d := startFestDuel(t, false, func(_, g int) int { return (g + 1) % 5 })
	d.fight(t, marOutcome)
	bad := "{not json"
	_, err := d.h.pool.Exec(context.Background(),
		"UPDATE plans SET resolution_data = $1 WHERE id = $2", bad, d.festivity.ID)
	require.NoError(t, err)

	code, _ := d.h.post(d.host, planPath(d.duelID, "make-choice"), map[string]any{
		"result": marOutcome, "choices": []string{strconv.FormatInt(d.guestStake, 10)},
	})

	assert.Equal(t, http.StatusInternalServerError, code)
	assert.Equal(t, d.h.tg.Players[d.guest].ID, assetOwner(t, d.h, d.guestStake), "nothing moved")
}

// ── A delayed newcomer ───────────────────────────────────────────────────────

// sendDelayed mars an introduction and delays its newcomer, returning the arrival plan,
// resolving on its row. demands seeds Make Demands on the introduction.
func sendDelayed(
	t *testing.T, demands func(h *planLifecycle, prep int, introductionID int64),
) (h *planLifecycle, prep int, arrival dbgen.Plan, draft game.DraftPeer) {
	t.Helper()
	h = newPlanLifecycle(t, 3)
	h.jumpToRow(1) // early enough that no delay runs off the end of the record
	planID, prep, drafts := miToMar(t, h, 1)
	demands(h, prep, planID)
	code, body := h.post(prep, miPath(planID, "introductions-mar"),
		map[string]any{"draft_id": drafts[0].ID, "outcome": "delayed"})
	require.Equalf(t, http.StatusOK, code, "delayed: %v", body)
	ids := h.resolutionData(planID).MakeIntroductions.DelayedPeerPlanIDs
	require.Len(t, ids, 1)
	arrival = mustGetPlan(t, h, ids[0])
	h.jumpToRow(*arrival.RowNumber)
	require.Nil(t, h.resolve(arrival.ID))
	return h, prep, mustGetPlan(t, h, arrival.ID), drafts[0]
}

func TestDemandKeeper_DelayedNewcomerJoinsTheKeeper(t *testing.T) {
	keep := func(idx int, h *planLifecycle, id int64) { seedKeeper(h, idx, id) }
	cases := []struct {
		name string
		// onIntroduction and onArrival seed demands; recipient is the index the newcomer joins.
		onIntroduction func(h *planLifecycle, prep int, id int64)
		onArrival      func(h *planLifecycle, prep int, id int64)
		recipient      func(prep int) int
	}{
		{"no demand", nil, nil, func(p int) int { return p }},
		{
			"the preparer keeps",
			func(h *planLifecycle, p int, id int64) { keep(p, h, id) }, nil,
			func(p int) int { return p },
		},
		{
			"a third player keeps",
			func(h *planLifecycle, p int, id int64) { keep((p+2)%3, h, id) }, nil,
			func(p int) int { return (p + 2) % 3 },
		},
		{
			"a demand that marred",
			func(h *planLifecycle, p int, id int64) {
				keep((p+2)%3, h, id)
				demands, err := h.q.GetPlansTargeting(context.Background(), &id)
				require.NoError(h.t, err)
				marred := marOutcome
				require.NoError(h.t, h.q.SetPlanResult(context.Background(),
					dbgen.SetPlanResultParams{ID: demands[0].ID, Result: &marred}))
			}, nil,
			func(p int) int { return p },
		},
		{
			"a demand on the arrival itself",
			func(h *planLifecycle, p int, id int64) { keep((p+2)%3, h, id) },
			func(h *planLifecycle, p int, id int64) { keep((p+1)%3, h, id) },
			func(p int) int { return (p + 1) % 3 },
		},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			h, prep, arrival, draft := sendDelayed(t, func(h *planLifecycle, p int, id int64) {
				if c.onIntroduction != nil {
					c.onIntroduction(h, p, id)
				}
			})
			if c.onArrival != nil {
				c.onArrival(h, prep, arrival.ID)
			}

			code, body := h.post(prep, miPath(arrival.ID, "introductions-arrival"), arrivalBody(draft))
			require.Equalf(t, http.StatusCreated, code, "arrival: %v", body)

			gainsOwner := miAssetNamed(t, h, draft.Name)
			require.NotNil(t, gainsOwner)
			assert.Equal(t, h.tg.Players[c.recipient(prep)].ID, gainsOwner.OwnerID)
		})
	}
}

// A newcomer whose origin can't be read stays on the road; they are not handed to the preparer.
func TestDemandKeeper_ADelayedNewcomerWithNoOriginStaysOnTheRoad(t *testing.T) {
	h, prep, arrival, draft := sendDelayed(t, func(*planLifecycle, int, int64) {})
	rd := h.resolutionData(arrival.ID)
	rd.MakeIntroductions.OriginalPlanID = nil
	require.NoError(t, saveResolutionData(context.Background(), h.q, arrival.ID, rd))

	code, _ := h.post(prep, miPath(arrival.ID, "introductions-arrival"), arrivalBody(draft))

	assert.Equal(t, http.StatusInternalServerError, code)
	assert.Nil(t, miAssetNamed(t, h, draft.Name), "nobody joined anybody's retinue")
	assert.Equal(t, model.PlanResolving, mustGetPlan(t, h, arrival.ID).Status)
}
