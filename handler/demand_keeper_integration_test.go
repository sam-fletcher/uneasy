//go:build integration

// handler/demand_keeper_integration_test.go — the Make Demands keep_assets winner
// (the keeper): what the log says they get, and the two assets that reach them
// through a second plan (RULINGS, Make Demands, "Keep-assets follows").

package handler

import (
	"context"
	"encoding/json"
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
		// keeper is the index of the player holding keep_assets, or noKeeper.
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
			"the arrival's own demand leaves it with the preparer",
			func(h *planLifecycle, p int, id int64) { keep((p+2)%3, h, id) },
			func(h *planLifecycle, p int, id int64) { keep(p, h, id) },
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

// An older field shape in the festivity is readable, so it doesn't fail the claim.
func TestDemandKeeper_AnOlderShapedFestivityStillNamesTheKeeper(t *testing.T) {
	keeper := func(_, g int) int { return (g + 1) % 5 }
	d := startFestDuel(t, false, keeper)
	d.fight(t, marOutcome)
	ctx := context.Background()
	festivity := mustGetPlan(t, d.h, d.festivity.ID)
	var data map[string]map[string]any
	require.NoError(t, json.Unmarshal([]byte(*festivity.ResolutionData), &data))
	data["festivity"]["guest_makes"] = 5 // a number where a map belongs
	raw, err := json.Marshal(data)
	require.NoError(t, err)
	_, err = d.h.pool.Exec(ctx, "UPDATE plans SET resolution_data = $1 WHERE id = $2", string(raw), d.festivity.ID)
	require.NoError(t, err)

	d.claim(t)

	assert.Equal(t, d.h.tg.Players[keeper(d.host, d.guest)].ID, assetOwner(t, d.h, d.guestStake))
}

// Only keep-assets follows the newcomer: the introduction's perform-steps winner has no
// say at the delayed arrival, which stays the preparer's.
func TestDemandKeeper_DelayedArrivalStaysThePreparersToMake(t *testing.T) {
	h, prep, arrival, draft := sendDelayed(t, func(*planLifecycle, int, int64) {})
	standIn := (prep + 1) % 3
	introduction := *h.resolutionData(arrival.ID).MakeIntroductions.OriginalPlanID
	h.seedMadeDemand(standIn, introduction,
		game.DemandOptionWinners{game.DemandOptionPerformSteps: h.tg.Players[standIn].ID})

	code, body := h.post(standIn, miPath(arrival.ID, "introductions-arrival"), arrivalBody(draft))
	assert.Equalf(t, http.StatusForbidden, code, "stand-in: %v", body)
	code, body = h.post(prep, miPath(arrival.ID, "introductions-arrival"), arrivalBody(draft))
	assert.Equalf(t, http.StatusCreated, code, "preparer: %v", body)
}

// ── Keeping your own asset ───────────────────────────────────────────────────

// mainOf is players[idx]'s main character.
func mainOf(t *testing.T, h *planLifecycle, idx int) int64 {
	t.Helper()
	a, err := h.q.GetMainCharacterByOwner(context.Background(), dbgen.GetMainCharacterByOwnerParams{
		GameID: h.tg.Game.ID, OwnerID: h.tg.Players[idx].ID,
	})
	require.NoError(t, err)
	return a.ID
}

// ownAssetWatch records, before the take, what a take would have changed.
type ownAssetWatch struct {
	h       *planLifecycle
	assetID int64
	owner   int
	frames  func() []string
	arrived int
}

func watchOwnAsset(t *testing.T, h *planLifecycle, assetID int64, owner int) ownAssetWatch {
	t.Helper()
	w := ownAssetWatch{h: h, assetID: assetID, owner: owner}
	w.frames = captureFrames(t, h.manager, h.tg.Game.ID, h.tg.Players[(owner+1)%len(h.tg.Players)])
	w.arrived = w.arrivals(t)
	return w
}

func (w ownAssetWatch) arrivals(t *testing.T) int {
	t.Helper()
	var n int
	require.NoError(t, w.h.pool.QueryRow(context.Background(),
		"SELECT count(*) FROM asset_news WHERE asset_id = $1 AND kind = 'arrived'", w.assetID).Scan(&n))
	return n
}

// requireUntouched: the asset is still its owner's main character, nothing says it
// arrived or was taken, and its owner owes no replacement.
func (w ownAssetWatch) requireUntouched(t *testing.T) {
	t.Helper()
	ctx := context.Background()
	a, err := w.h.q.GetAssetByID(ctx, w.assetID)
	require.NoError(t, err)
	assert.Equal(t, w.h.tg.Players[w.owner].ID, a.OwnerID)
	assert.True(t, a.IsMainCharacter, "still the main character")
	assert.Equal(t, w.arrived, w.arrivals(t), "no arrival news")
	for _, f := range w.frames() {
		var msg struct {
			Type    string `json:"type"`
			Payload struct {
				Asset dbgen.Asset `json:"asset"`
			} `json:"payload"`
		}
		require.NoError(t, json.Unmarshal([]byte(f), &msg))
		if msg.Type == model.EventAssetTaken {
			assert.NotEqual(t, w.assetID, msg.Payload.Asset.ID, "no asset.taken")
		}
	}
	missing, err := w.h.q.ListPlayersMissingMainCharacter(ctx, w.h.tg.Game.ID)
	require.NoError(t, err)
	assert.NotContains(t, missing, w.h.tg.Players[w.owner].ID, "no replacement owed")
}

func requireLeveraged(t *testing.T, h *planLifecycle, assetID int64) {
	t.Helper()
	a, err := h.q.GetAssetByID(context.Background(), assetID)
	require.NoError(t, err)
	assert.True(t, a.IsLeveraged, "the duel's leverage still lands")
}

// A staked main character its owner keeps under a demand stays their main character.
func TestDemandKeeper_KeepingYourOwnStakedMainCharacter(t *testing.T) {
	t.Run("an ordinary duel", func(t *testing.T) {
		h := newPlanLifecycle(t, 5)
		target := (h.focusPlayerIdx() + 1) % 5
		prepStake := h.seedPeer(h.focusPlayerIdx(), "Preparer stake")
		targetMain := mainOf(t, h, target)
		planID, prep := seedDuelToBouts(t, h, target, []int64{prepStake}, []int64{targetMain})
		pinDuelDice(t, h, planID, prep, target, preparerSweepsPrep, preparerSweepsTarg)
		seedKeeper(h, target, planID)
		w := watchOwnAsset(t, h, targetMain, target)

		runDuelBouts(t, h, planID, prep, target)

		h.requireResolved(planID, "make")
		w.requireUntouched(t)
		requireLeveraged(t, h, targetMain)
	})

	t.Run("a duel at a festivity", func(t *testing.T) {
		d := startFestDuel(t, true, func(_, g int) int { return g })
		d.guestStake = mainOf(t, d.h, d.guest)
		w := watchOwnAsset(t, d.h, d.guestStake, d.guest)

		d.fight(t, makeOutcome)

		d.h.requireResolved(d.duelID, makeOutcome)
		w.requireUntouched(t)
		requireLeveraged(t, d.h, d.guestStake)
	})
}

// The same on Exchange Courtiers, where the target keeps their own main character:
// the peer the preparer asked for, taken on a make or in an accepted fair trade.
func TestDemandKeeper_ExchangeCourtiersKeepsYourOwnMainCharacter(t *testing.T) {
	for _, path := range []string{"make", "fair trade"} {
		t.Run(path, func(t *testing.T) {
			h := newPlanLifecycle(t, 3)
			prep := h.focusPlayerIdx()
			target := (prep + 1) % 3
			targetMain := mainOf(t, h, target)
			notes := "exchange"
			plan := h.prepare(PreparePlanRequest{
				PlanType: model.PlanExchangeCourtiers, TargetPlayerID: &h.tg.Players[target].ID,
				TargetAssetID: &targetMain, PreparationNotes: &notes,
			})
			h.jumpToRow(*plan.RowNumber)
			require.Nil(t, h.resolve(plan.ID))
			code, body := ecOffer(t, h, target, plan.ID, h.seedPeer(prep, "offered peer"))
			require.Equalf(t, http.StatusOK, code, "offer: %v", body)
			seedKeeper(h, target, plan.ID)

			var w ownAssetWatch
			if path == "make" {
				code, body = h.post(prep, miPath(plan.ID, "fair-trade"), map[string]any{"action": "decline"})
				require.Equalf(t, http.StatusOK, code, "decline: %v", body)
				roll := body["roll"].(map[string]any)
				h.forceRoll(int64(roll["id"].(float64)), "make", int16(roll["difficulty"].(float64))+2)
				w = watchOwnAsset(t, h, targetMain, target)
				h.makeChoice(plan.ID, "make", []string{"legal"})
			} else {
				w = watchOwnAsset(t, h, targetMain, target)
				code, body = h.post(prep, miPath(plan.ID, "fair-trade"), map[string]any{"action": "accept"})
				require.Equalf(t, http.StatusOK, code, "accept: %v", body)
			}

			w.requireUntouched(t)
			noLogWith(t, h, "main character.")
		})
	}
}

// And on Spread Rumors, where the rumor's victim keeps the asset the preparer asks to take.
func TestDemandKeeper_SpreadRumorsKeepsYourOwnMainCharacter(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	prep := h.focusPlayerIdx()
	victim := (prep + 1) % 3
	subject := h.seedPeer(victim, "rumor target")
	victimMain := mainOf(t, h, victim)
	notes := "a damaging whisper"
	plan := h.prepare(PreparePlanRequest{
		PlanType: model.PlanSpreadRumors, TargetAssetID: &subject, PreparationNotes: &notes,
	})
	h.jumpToRow(*plan.RowNumber)
	roll := h.resolveAndCast(plan.ID)
	require.NotNil(t, roll)
	h.forceRoll(roll.ID, makeOutcome, 6) // generous budget for one take_asset
	seedKeeper(h, victim, plan.ID)
	code, body := h.post(prep, miPath(plan.ID, "request-take-consent"), map[string]any{
		"choices": []string{"take_asset"}, "result": makeOutcome, "take_asset_ids": []int64{victimMain},
	})
	require.Equalf(t, http.StatusOK, code, "request: %v", body)
	w := watchOwnAsset(t, h, victimMain, victim)

	code, body = h.post(victim, miPath(plan.ID, "respond-take-consent"), map[string]any{"agree": true})
	require.Equalf(t, http.StatusOK, code, "respond: %v", body)

	w.requireUntouched(t)
	noLogWith(t, h, "main character.")
}

// ── A keeper who already owns the asset ──────────────────────────────────────

// Nothing moves when the keeper is the side being taken from, so the line says they
// keep it. Each case is driven with no keeper too, to show the ordinary line is as it was.
func TestDemandKeeper_ExchangeCourtiersKeepsOwnPeer(t *testing.T) {
	for _, keeps := range []bool{false, true} {
		keeperIdx := func(target int) int {
			if keeps {
				return target
			}
			return noKeeper
		}
		t.Run("make, keeps="+strconv.FormatBool(keeps), func(t *testing.T) {
			h := newPlanLifecycle(t, 3)
			plan, prep, target, _, _, rollID, _ := ecToRoll(t, h)
			seedKeeper(h, keeperIdx(target), plan.ID)
			h.forceRoll(rollID, "make", 0)
			code, body := h.post(prep, planPath(plan.ID, "make-choice"),
				map[string]any{"result": "make", "choices": []string{"legal"}})
			require.Equalf(t, http.StatusOK, code, "make: %v", body)

			const m = "**coveted peer**"
			want := h.mark(prep) + " took the peer " + m + " from " + h.mark(target) + "."
			if keeps {
				want = h.mark(target) + " keeps their own peer " + m + "."
			}
			requireLogLine(t, h, want)
			if keeps {
				assert.Contains(t, h.logBodies("plan.exchange_courtiers"), want, "no crossed swords")
			}
		})
		t.Run("accepted fair trade, keeps="+strconv.FormatBool(keeps), func(t *testing.T) {
			h := newPlanLifecycle(t, 3)
			prep := h.focusPlayerIdx()
			target := (prep + 1) % 3
			peer := h.seedPeer(target, "coveted peer")
			offered := h.seedPeer(prep, "offered peer")
			notes := "exchange"
			plan := h.prepare(PreparePlanRequest{
				PlanType: model.PlanExchangeCourtiers, TargetPlayerID: &h.tg.Players[target].ID,
				TargetAssetID: &peer, PreparationNotes: &notes,
			})
			seedKeeper(h, keeperIdx(target), plan.ID)
			h.jumpToRow(*plan.RowNumber)
			require.Nil(t, h.resolve(plan.ID))
			code, body := ecOffer(t, h, target, plan.ID, offered)
			require.Equalf(t, http.StatusOK, code, "offer: %v", body)
			code, body = h.post(prep, planPath(plan.ID, "fair-trade"), map[string]any{"action": "accept"})
			require.Equalf(t, http.StatusOK, code, "accept: %v", body)

			const m = "**coveted peer**"
			want := h.mark(prep) + " took " + m + " from " + h.mark(target)
			if keeps {
				want = h.mark(target) + " keeps their own peer " + m + "."
			}
			requireLogLine(t, h, want)
			if keeps {
				assert.Contains(t, h.logBodies("plan.exchange_courtiers"), want, "no crossed swords")
			}
			requireLogLine(t, h, h.mark(target)+" took "+"**offered peer**"+" from "+h.mark(prep))
		})
		t.Run("mar fair trade, keeps="+strconv.FormatBool(keeps), func(t *testing.T) {
			h := newPlanLifecycle(t, 3)
			plan, prep, target, _, _ := ecToMarWithRequest(t, h)
			seedKeeper(h, keeperIdx(target), plan.ID)
			code, body := ecMakeChoice(t, h, target, plan.ID, []string{"fair_trade"})
			require.Equalf(t, http.StatusOK, code, "fair_trade: %v", body)

			const m = "**coveted peer**"
			want := "A fair trade: " + m + " passed to " + h.mark(prep) + " after all."
			if keeps {
				want = "A fair trade: " + h.mark(target) + " keeps their own peer " + m + "."
			}
			requireLogLine(t, h, want)
			if keeps {
				assert.Contains(t, h.logBodies("plan.exchange_courtiers"), want, "no crossed swords")
			}
			requireLogLine(t, h, h.mark(target)+" received "+"**requested peer**"+" in exchange.")
		})
	}
}

// The victim of a make's take keeps it when they hold keep_assets; a preparer whose
// rumor is about their own peer keeps it with no demand at all.
func TestDemandKeeper_SpreadRumorsKeepsOwnAsset(t *testing.T) {
	cases := []struct {
		name       string
		ownRumor   bool
		victimKeep bool
	}{
		{name: "an ordinary take"},
		{name: "the victim keeps", victimKeep: true},
		{name: "the preparer takes their own", ownRumor: true},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			h := newPlanLifecycle(t, 3)
			prep := h.focusPlayerIdx()
			victim := (prep + 1) % 3
			if c.ownRumor {
				victim = prep
			}
			subject := h.seedPeer(victim, "the Duchess")
			notes := "she poisons her own wine"
			plan := h.prepare(PreparePlanRequest{
				PlanType: model.PlanSpreadRumors, TargetAssetID: &subject, PreparationNotes: &notes,
			})
			if c.victimKeep {
				seedKeeper(h, victim, plan.ID)
			}
			h.jumpToRow(*plan.RowNumber)
			h.resolve(plan.ID)
			roll := srCast(t, h, plan.ID, "The Duchess sold the northern pass.")
			h.forceRoll(roll.ID, makeOutcome, 2)
			cook := h.seedPeer(victim, "the cook")
			code, body := h.post(prep, srPath(plan.ID, "request-take-consent"), map[string]any{
				"choices": []string{"take_asset"}, "result": makeOutcome, "take_asset_ids": []int64{cook},
			})
			require.Equalf(t, http.StatusOK, code, "request: %v", body)
			if !c.ownRumor {
				code, body = h.post(victim, srPath(plan.ID, "respond-take-consent"), map[string]any{"agree": true})
				require.Equalf(t, http.StatusOK, code, "consent: %v", body)
			}

			const m = "**the cook**"
			want := h.mark(prep) + " took " + m + " from " + h.mark(victim)
			if c.victimKeep || c.ownRumor {
				want = h.mark(victim) + " keeps " + m + "."
			}
			requireLogLine(t, h, want)
			if c.victimKeep || c.ownRumor {
				assert.Contains(t, h.logBodies("plan.spread_rumors"), want, "no crossed swords")
			}
		})
	}
}

// The gift comes from the partner, so a partner who holds keep_assets keeps it, whether
// the preparer picks it or a perform-steps winner does in their place.
func TestDemandKeeper_LiaiseGiftStaysWithThePartner(t *testing.T) {
	for _, standIn := range []bool{false, true} {
		t.Run("stand-in="+strconv.FormatBool(standIn), func(t *testing.T) {
			h := newPlanLifecycle(t, 3)
			m := clDriveToThingsWeShare(t, h)
			winners := game.DemandOptionWinners{game.DemandOptionKeepAssets: h.tg.Players[1].ID}
			chooser := 0
			if standIn {
				winners[game.DemandOptionPerformSteps] = h.tg.Players[2].ID
				chooser = 2
			}
			demander := 1
			if standIn {
				demander = 2
			}
			h.seedMadeDemand(demander, m.plan.ID, winners)
			clGiftTake(t, h, m.plan.ID, chooser)

			assets, err := h.q.ListAssetsByGame(t.Context(), h.tg.Game.ID)
			require.NoError(t, err)
			for _, a := range assets {
				if a.Name == "partner's locket" {
					assert.Equal(t, h.tg.Players[1].ID, a.OwnerID, "nothing moved")
				}
			}
			want := h.mark(1) + " keeps **partner's locket**, under their demand."
			if standIn {
				want = "At " + h.mark(2) + "'s demand, " + h.mark(1) + " keeps **partner's locket**."
			}
			requireLogLine(t, h, want)
		})
	}
}

// ── Host Festivity: taking a peer from the centre ────────────────────────────

// The host's takes go to a keep-assets winner, so the line says who got the peer:
// nothing moved when that winner owns it already. Player 0 is the host here, 1 and 2
// guests.
func TestDemandKeeper_FestivityTakeCenterPeer(t *testing.T) {
	const peer = "**Estranged Cousin**"
	cases := []struct {
		name string
		// keeper and standIn are offsets from the host, or noKeeper.
		keeper, standIn int
		draft           bool // the peer was introduced at the party, not fallen out with
		want            func(host, g1, g2 string) string
	}{
		{"no demand", noKeeper, noKeeper, false,
			func(h, _, _ string) string { return h + " took " + peer + " into their retinue." }},
		{"the keeper owns it", 1, noKeeper, false,
			func(_, g1, _ string) string { return g1 + " keeps " + peer + ", under their demand." }},
		{"the keeper owns it, a stand-in takes", 1, 2, false,
			func(_, g1, g2 string) string { return "At " + g2 + "'s demand, " + g1 + " keeps " + peer + "." }},
		{"a third player keeps", 2, noKeeper, false,
			func(h, _, g2 string) string {
				return h + " took " + peer + "; it went to " + g2 + " under " + g2 + "'s demand."
			}},
		{"the stand-in keeps", 2, 2, false,
			func(h, _, g2 string) string {
				return "At " + g2 + "'s demand, " + h + " took " + peer + "; it went to " + g2 + "."
			}},
		{"a third player keeps a new arrival", 2, noKeeper, true,
			func(h, _, g2 string) string {
				return h + " took " + peer + "; it went to " + g2 + " under " + g2 + "'s demand."
			}},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			h := newPlanLifecycle(t, 3)
			plan, host := hfPrepareToSocializing(t, h)
			g1, g2 := (host+1)%3, (host+2)%3
			at := func(offset int) int { return (host + offset) % 3 }

			var take map[string]any
			if c.draft {
				hfGuestRoll(t, h, plan.ID, g1, "make", "introduce_peer", map[string]any{
					"peer_name": "Estranged Cousin", "peer_marginalia": []string{"a trait"},
				})
				draft := hfCenteredDraft(t, h, plan.ID, "Estranged Cousin")
				require.NotNil(t, draft)
				take = map[string]any{"choice": "take_center_peer", "draft_id": draft.ID}
			} else {
				peerID, _ := h.seedPeerWithMarginalia(g1, "Estranged Cousin")
				hfGuestRoll(t, h, plan.ID, g1, "mar", "disagreement", map[string]any{"asset_id": peerID})
				take = map[string]any{"choice": "take_center_peer", "asset_id": peerID}
			}

			caller := host
			if c.keeper != noKeeper {
				winners := game.DemandOptionWinners{game.DemandOptionKeepAssets: h.tg.Players[at(c.keeper)].ID}
				if c.standIn != noKeeper {
					caller = at(c.standIn)
					winners[game.DemandOptionPerformSteps] = h.tg.Players[caller].ID
				}
				h.seedMadeDemand(at(c.keeper), plan.ID, winners)
			}
			code, body := h.post(caller, planPath(plan.ID, "host-choice"), take)
			require.Equalf(t, http.StatusOK, code, "host take: %v", body)

			requireLogLine(t, h, c.want(h.mark(host), h.mark(g1), h.mark(g2)))
		})
	}
}

// A peer the host fell out with and takes back moved nowhere, with no demand in it.
func TestDemandKeeper_FestivityTakesOwnPeerBack(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan, host := hfPrepareToSocializing(t, h)
	g1 := (host + 1) % 3
	peerID, _ := h.seedPeerWithMarginalia(host, "Loyal Aide")

	// A guest insists their make lands on the host as a disagreement.
	hfGuestRoll(t, h, plan.ID, g1, "make", "spread_rumor", map[string]any{"rumor_text": "psst"})
	code, body := h.post(g1, planPath(plan.ID, "insist-host-mar"), nil)
	require.Equalf(t, http.StatusOK, code, "insist: %v", body)
	code, body = h.post(host, planPath(plan.ID, "resolve-host-mar"), map[string]any{
		"insister_id": h.tg.Players[g1].ID, "mar_option": "disagreement", "asset_id": peerID,
	})
	require.Equalf(t, http.StatusOK, code, "disagreement: %v", body)

	code, body = h.post(host, planPath(plan.ID, "host-choice"),
		map[string]any{"choice": "take_center_peer", "asset_id": peerID})
	require.Equalf(t, http.StatusOK, code, "take back: %v", body)
	requireLogLine(t, h, h.mark(host)+" took **Loyal Aide** back into their retinue.")
}
