//go:build integration

// handler/demand_asset_gains_integration_test.go — where each asset lands when a
// Make Demands "keep assets" winner (the keeper) is not the preparer.
//
// The server half of frontend/src/lib/components/plans/demand/assetGains.ts, which
// decides where the red demand hand is drawn. Every test drives the plan's real
// routes and asserts the asset's owner. The entries proved elsewhere, and so not
// repeated here:
//
//   - spread_propaganda make/create_artifact:
//     TestPlanLifecycle_SpreadPropaganda_PerformStepsWinnerResolves
//   - spread_rumors make/take_asset: TestSpreadRumors_TakeAsset_KeepAssetsDemandIntercepts
//   - spread_rumors step/take_consent:
//     TestSpreadRumors_TakeConsent_AStandInsTakeGoesToTheKeepAssetsWinner
//   - spread_rumors mar/take_asset: TestSpreadRumors_TakeConsent_AMarTakeStaysWithTheAsker
//   - propose_decree step/enact:
//     TestDecreeMoves_AStandInEnactsAndAKeepAssetsWinnerTakesTheResource
//   - make_introductions make/peers_arrive: TestMakeIntroductions_PerformStepsWinnerNamesPeers
//   - clandestinely_liaise share/take_gift: TestLiaise_TakeGift_KeepAssetsDemandScoping

package handler

import (
	"context"
	"net/http"
	"slices"
	"strconv"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"uneasy/game"
	"uneasy/model"
)

// ── helpers ──────────────────────────────────────────────────────────────────

// gainsSeedKeeper gives players[keeperIdx] a made demand against the plan holding
// keep_assets alone, so the preparer still performs their own steps. It checks the
// demand is in force: a test asserting that the keeper gets nothing would otherwise
// pass with no demand at all.
func gainsSeedKeeper(t *testing.T, h *planLifecycle, keeperIdx int, planID int64) {
	t.Helper()
	keeperID := h.tg.Players[keeperIdx].ID
	h.seedMadeDemand(keeperIdx, planID, game.DemandOptionWinners{game.DemandOptionKeepAssets: keeperID})
	plan := mustGetPlan(t, h, planID)
	require.NotEqual(t, keeperID, plan.PreparerID, "the keeper must not be the preparer")
	recipient, err := AssetRecipientForPlan(context.Background(), h.q, &plan)
	require.NoError(t, err)
	require.Equal(t, keeperID, recipient, "the demand should be in force on the plan")
}

// gainsRetinue is the ids of players[idx]'s live assets, in id order.
func gainsRetinue(t *testing.T, h *planLifecycle, idx int) []int64 {
	t.Helper()
	assets, err := h.q.ListAssetsByOwner(context.Background(), h.tg.Players[idx].ID)
	require.NoError(t, err)
	ids := []int64{}
	for _, a := range assets {
		if a.GameID == h.tg.Game.ID && !a.IsDestroyed {
			ids = append(ids, a.ID)
		}
	}
	slices.Sort(ids)
	return ids
}

// gainsAssertOwner asserts that the asset belongs to players[idx].
func gainsAssertOwner(t *testing.T, h *planLifecycle, assetID int64, idx int, msg string) {
	t.Helper()
	a, err := h.q.GetAssetByID(context.Background(), assetID)
	require.NoError(t, err)
	assert.Equal(t, h.tg.Players[idx].ID, a.OwnerID, msg)
}

// gainsAssertPeerOwner asserts that the live peer called name exists and belongs to
// players[idx].
func gainsAssertPeerOwner(t *testing.T, h *planLifecycle, name string, idx int, msg string) {
	t.Helper()
	peer := miAssetNamed(t, h, name)
	require.NotNilf(t, peer, "%s should have become an asset", name)
	assert.Equal(t, h.tg.Players[idx].ID, peer.OwnerID, msg)
}

// ── Exchange Courtiers ───────────────────────────────────────────────────────

// step/make: the targeted peer goes to the keeper whichever option is picked, and
// the preparer's own assets stay where they are.
func TestDemandAssetGains_ExchangeCourtiers_MakeGoesToTheKeeper(t *testing.T) {
	for _, option := range []string{"messy", "legal", "conspiracy"} {
		t.Run(option, func(t *testing.T) {
			h := newPlanLifecycle(t, 3)
			plan, prep, target, targetPeer, _, rollID, difficulty := ecToRoll(t, h)
			keeper := (target + 1) % 3
			gainsSeedKeeper(t, h, keeper, plan.ID)
			before := gainsRetinue(t, h, prep)

			h.forceRoll(rollID, "make", int16(difficulty)+2) // margin 2 affords every option
			h.makeChoice(plan.ID, "make", []string{option})

			gainsAssertOwner(t, h, targetPeer, keeper, "the targeted peer goes to the keeper")
			assert.Equal(t, before, gainsRetinue(t, h, prep), "the preparer neither gains nor gives up an asset")
		})
	}
}

// step/fair_trade_accept: only the incoming side of the swap is redirected. The
// preparer still pays for it with their own peer.
func TestDemandAssetGains_ExchangeCourtiers_FairTradeAcceptGoesToTheKeeper(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	prep := h.focusPlayerIdx()
	target, keeper := (prep+1)%3, (prep+2)%3
	targetPeer := h.seedPeer(target, "coveted peer")
	offeredPeer := h.seedPeer(prep, "offered peer")
	notes := "exchange"
	plan := h.prepare(PreparePlanRequest{
		PlanType: model.PlanExchangeCourtiers, TargetPlayerID: &h.tg.Players[target].ID,
		TargetAssetID: &targetPeer, PreparationNotes: &notes,
	})
	h.jumpToRow(*plan.RowNumber)
	require.Nil(t, h.resolve(plan.ID))
	code, body := ecOffer(t, h, target, plan.ID, offeredPeer)
	require.Equalf(t, http.StatusOK, code, "offer: %v", body)
	gainsSeedKeeper(t, h, keeper, plan.ID)

	code, body = h.post(prep, miPath(plan.ID, "fair-trade"), map[string]any{"action": "accept"})
	require.Equalf(t, http.StatusOK, code, "accept: %v", body)

	h.requireResolved(plan.ID, "make")
	gainsAssertOwner(t, h, targetPeer, keeper, "the targeted peer goes to the keeper")
	gainsAssertOwner(t, h, offeredPeer, target, "the preparer's own peer still goes to the target")
}

// mar/fair_trade: the same split when the swap goes through on a mar.
func TestDemandAssetGains_ExchangeCourtiers_MarFairTradeGoesToTheKeeper(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan, _, target, targetPeer, requestedPeer := ecToMarWithRequest(t, h)
	keeper := (target + 1) % 3
	gainsSeedKeeper(t, h, keeper, plan.ID)

	code, body := ecMakeChoice(t, h, target, plan.ID, []string{"fair_trade"})
	require.Equalf(t, http.StatusOK, code, "fair_trade: %v", body)

	h.requireResolved(plan.ID, "mar")
	gainsAssertOwner(t, h, targetPeer, keeper, "the incoming peer goes to the keeper")
	gainsAssertOwner(t, h, requestedPeer, target, "the preparer's own peer still goes to the target")
}

// mar/riposte and mar/forfeit: the target is the one who gains, so the keeper gets
// nothing.
func TestDemandAssetGains_ExchangeCourtiers_MarTakesStayWithTheTarget(t *testing.T) {
	for _, option := range []string{"riposte", "forfeit"} {
		t.Run(option, func(t *testing.T) {
			h := newPlanLifecycle(t, 3)
			plan, prep, target, targetPeer, requestedPeer := ecToMarWithRequest(t, h)
			keeper := (target + 1) % 3
			gainsSeedKeeper(t, h, keeper, plan.ID)
			before := gainsRetinue(t, h, keeper)

			code, body := ecMakeChoice(t, h, target, plan.ID, []string{option})
			require.Equalf(t, http.StatusOK, code, "%s: %v", option, body)
			if option == "riposte" {
				code, body = h.post(prep, miPath(plan.ID, "riposte-break"), map[string]any{"action": "skip"})
				require.Equalf(t, http.StatusOK, code, "surrender intact: %v", body)
			}

			h.requireResolved(plan.ID, "mar")
			gainsAssertOwner(t, h, requestedPeer, target, "the target takes the peer they asked for")
			gainsAssertOwner(t, h, targetPeer, target, "the targeted peer never moves")
			assert.Equal(t, before, gainsRetinue(t, h, keeper), "the keeper gets nothing")
		})
	}
}

// ── Make Introductions ───────────────────────────────────────────────────────

// mar/broken_arrival: another player says who the newcomer really is, and the
// newcomer joins the keeper.
func TestDemandAssetGains_Introductions_BrokenArrivalGoesToTheKeeper(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	planID, prep, drafts := miToMar(t, h, 1)
	author, keeper := (prep+1)%3, (prep+2)%3
	gainsSeedKeeper(t, h, keeper, planID)

	code, body := h.post(prep, miPath(planID, "introductions-mar"), map[string]any{
		"draft_id": drafts[0].ID, "outcome": "broken_arrival", "target_player_id": h.tg.Players[author].ID,
	})
	require.Equalf(t, http.StatusOK, code, "broken_arrival: %v", body)
	code, body = h.post(author, miPath(planID, "introductions-marginalia"),
		map[string]any{"draft_id": drafts[0].ID, "text": "a cruel rumor"})
	require.Equalf(t, http.StatusOK, code, "author writes: %v", body)

	h.requireResolved(planID, "mar")
	gainsAssertPeerOwner(t, h, drafts[0].Name, keeper, "the newcomer joins the keeper's retinue")
}

// mar/broken_journey: the newcomer arrives torn, in the keeper's retinue.
func TestDemandAssetGains_Introductions_BrokenJourneyGoesToTheKeeper(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	planID, prep, drafts := miToMar(t, h, 1)
	keeper := (prep + 2) % 3
	gainsSeedKeeper(t, h, keeper, planID)

	code, body := h.post(prep, miPath(planID, "introductions-mar"), map[string]any{
		"draft_id": drafts[0].ID, "outcome": "broken_journey",
		"text": "a weary traveller", "journey_text": "limped in, half-starved",
	})
	require.Equalf(t, http.StatusOK, code, "broken_journey: %v", body)

	h.requireResolved(planID, "mar")
	gainsAssertPeerOwner(t, h, drafts[0].Name, keeper, "the newcomer joins the keeper's retinue")
}

// mar/other_retinue: the newcomer goes to the player named, whatever the demand.
func TestDemandAssetGains_Introductions_OtherRetinueGoesToThePlayerNamed(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	planID, prep, drafts := miToMar(t, h, 1)
	named, keeper := (prep+1)%3, (prep+2)%3
	gainsSeedKeeper(t, h, keeper, planID)
	before := gainsRetinue(t, h, keeper)

	code, body := h.post(prep, miPath(planID, "introductions-mar"), map[string]any{
		"draft_id": drafts[0].ID, "outcome": "other_retinue", "target_player_id": h.tg.Players[named].ID,
	})
	require.Equalf(t, http.StatusOK, code, "other_retinue: %v", body)
	code, body = h.post(named, miPath(planID, "introductions-marginalia"),
		map[string]any{"draft_id": drafts[0].ID, "text": "a useful ally"})
	require.Equalf(t, http.StatusOK, code, "recipient writes: %v", body)

	h.requireResolved(planID, "mar")
	gainsAssertPeerOwner(t, h, drafts[0].Name, named, "the newcomer joins the player named")
	assert.Equal(t, before, gainsRetinue(t, h, keeper), "the keeper gets nothing")
}

// mar/delayed: the traveller arrives by a plan of their own, which the demand on the
// introduction does not reach, so they join the preparer. This pins what the server does
// today; the owner has ruled that the keeper takes them (2026-12-22,
// docs/work/next/keep-assets-follows-what-the-plan-sets-in-motion.md). (A demand made against the
// traveller's plan itself does redirect them:
// TestIntroductionsArrival_ADelayedPeerWithAStandInAndAKeeper.)
func TestDemandAssetGains_Introductions_DelayedArrivalStaysWithThePreparer(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	h.jumpToRow(1) // early enough that no delay runs off the end of the record
	planID, prep, drafts := miToMar(t, h, 1)
	keeper := (prep + 2) % 3
	gainsSeedKeeper(t, h, keeper, planID)
	before := gainsRetinue(t, h, keeper)

	code, body := h.post(prep, miPath(planID, "introductions-mar"),
		map[string]any{"draft_id": drafts[0].ID, "outcome": "delayed"})
	require.Equalf(t, http.StatusOK, code, "delayed: %v", body)
	ids := h.resolutionData(planID).MakeIntroductions.DelayedPeerPlanIDs
	require.Len(t, ids, 1)
	arrival := mustGetPlan(t, h, ids[0])
	h.jumpToRow(*arrival.RowNumber)
	require.Nil(t, h.resolve(arrival.ID))
	code, body = h.post(prep, miPath(arrival.ID, "introductions-arrival"), arrivalBody(drafts[0]))
	require.Equalf(t, http.StatusCreated, code, "arrival: %v", body)

	gainsAssertPeerOwner(t, h, drafts[0].Name, prep, "the traveller joins the preparer")
	assert.Equal(t, before, gainsRetinue(t, h, keeper), "the keeper gets nothing")
}

// ── Propose Duel ─────────────────────────────────────────────────────────────

// step/claim: every stake the preparer's side takes on a make goes to the keeper,
// whether the preparer picks from a bigger pile or the server fills in the only legal
// claim when the dice land.
func TestDemandAssetGains_Duel_MakeClaimGoesToTheKeeper(t *testing.T) {
	t.Run("picked", func(t *testing.T) {
		h := newPlanLifecycle(t, 5)
		target := (h.focusPlayerIdx() + 1) % 5
		keeper := (target + 1) % 5
		prepStake := h.seedPeer(h.focusPlayerIdx(), "Preparer stake")
		stakes := []int64{
			h.seedPeer(target, "Stake A"), h.seedPeer(target, "Stake B"), h.seedPeer(target, "Stake C"),
		}
		// Rank 4 lets the target stake three against a result of two: a real pick.
		planID, prep := seedDuelToBoutsRanked(t, h, target, []int64{prepStake}, stakes, 4)
		pinDuelDice(t, h, planID, prep, target, preparerSweepsPrep, preparerSweepsTarg)
		gainsSeedKeeper(t, h, keeper, planID)
		runDuelBouts(t, h, planID, prep, target)

		h.makeChoice(planID, "make",
			[]string{strconv.FormatInt(stakes[0], 10), strconv.FormatInt(stakes[1], 10)})

		h.requireResolved(planID, "make")
		gainsAssertOwner(t, h, stakes[0], keeper, "a claimed stake goes to the keeper")
		gainsAssertOwner(t, h, stakes[1], keeper, "and so does the other")
		gainsAssertOwner(t, h, stakes[2], target, "an unclaimed stake stays with the loser")
		gainsAssertOwner(t, h, prepStake, prep, "the preparer keeps their own stake")
	})

	t.Run("applied by the server", func(t *testing.T) {
		h := newPlanLifecycle(t, 5)
		target := (h.focusPlayerIdx() + 1) % 5
		keeper := (target + 1) % 5
		prepStake := h.seedPeer(h.focusPlayerIdx(), "Preparer stake")
		targetStake := h.seedPeer(target, "Target stake")
		planID, prep := seedDuelToBouts(t, h, target, []int64{prepStake}, []int64{targetStake})
		pinDuelDice(t, h, planID, prep, target, preparerSweepsPrep, preparerSweepsTarg)
		gainsSeedKeeper(t, h, keeper, planID)
		runDuelBouts(t, h, planID, prep, target)

		h.requireResolved(planID, "make")
		gainsAssertOwner(t, h, targetStake, keeper, "the claimed stake goes to the keeper")
		gainsAssertOwner(t, h, prepStake, prep, "the preparer keeps their own stake")
	})
}

// On a mar the opponent takes from the preparer, so there is nothing for the keeper.
func TestDemandAssetGains_Duel_MarTakeStaysWithTheOpponent(t *testing.T) {
	h := newPlanLifecycle(t, 5)
	target := (h.focusPlayerIdx() + 1) % 5
	keeper := (target + 1) % 5
	prepStake := h.seedPeer(h.focusPlayerIdx(), "Preparer stake")
	targetStake := h.seedPeer(target, "Target stake")
	planID, _ := seedDuelToRollPinned(t, h, target,
		[]int64{prepStake}, []int64{targetStake}, targetSweepsPrep, targetSweepsTarg)
	gainsSeedKeeper(t, h, keeper, planID)
	before := gainsRetinue(t, h, keeper)

	h.makeChoiceAs(target, planID, "mar", []string{strconv.FormatInt(prepStake, 10)})

	h.requireResolved(planID, "mar")
	gainsAssertOwner(t, h, prepStake, target, "the opponent takes the preparer's stake")
	gainsAssertOwner(t, h, targetStake, target, "the opponent keeps their own")
	assert.Equal(t, before, gainsRetinue(t, h, keeper), "the keeper gets nothing")
}

// ── Host Festivity ───────────────────────────────────────────────────────────

// gainsHostIntroduces has the host spend a make introducing a peer, and returns the
// peer's draft.
func gainsHostIntroduces(t *testing.T, h *planLifecycle, planID int64, host int, name string) game.DraftPeer {
	t.Helper()
	code, body := h.post(host, hfPath(planID, "host-choice"), map[string]any{
		"choice": "introduce_peer", "peer_name": name, "peer_marginalia": []string{"a trait"},
	})
	require.Equalf(t, http.StatusOK, code, "host introduces: %v", body)
	draft := hfCenteredDraft(t, h, planID, name)
	require.NotNil(t, draft)
	return *draft
}

// make/take_center_peer: the peer the host takes joins the keeper's retinue, both a
// newcomer a guest introduced and a peer a guest fell out with.
func TestDemandAssetGains_Festivity_HostTakesACenterPeerForTheKeeper(t *testing.T) {
	t.Run("introduced", func(t *testing.T) {
		h := newPlanLifecycle(t, 3)
		plan, host := hfPrepareToSocializing(t, h)
		guest, keeper := (host+1)%3, (host+2)%3
		gainsSeedKeeper(t, h, keeper, plan.ID)
		hfGuestRoll(t, h, plan.ID, guest, "make", "introduce_peer",
			map[string]any{"peer_name": "Ysolde", "peer_marginalia": []string{"keeps a hawk"}})
		draft := hfCenteredDraft(t, h, plan.ID, "Ysolde")
		require.NotNil(t, draft)

		code, body := h.post(host, hfPath(plan.ID, "host-choice"),
			map[string]any{"choice": "take_center_peer", "draft_id": draft.ID})
		require.Equalf(t, http.StatusOK, code, "host takes: %v", body)

		gainsAssertPeerOwner(t, h, "Ysolde", keeper, "the peer joins the keeper's retinue")
	})

	t.Run("after a disagreement", func(t *testing.T) {
		h := newPlanLifecycle(t, 3)
		plan, host := hfPrepareToSocializing(t, h)
		guest, keeper := (host+1)%3, (host+2)%3
		gainsSeedKeeper(t, h, keeper, plan.ID)
		peerID, _ := h.seedPeerWithMarginalia(guest, "Estranged Cousin")
		hfGuestRoll(t, h, plan.ID, guest, "mar", "disagreement", map[string]any{"asset_id": peerID})

		code, body := h.post(host, hfPath(plan.ID, "host-choice"),
			map[string]any{"choice": "take_center_peer", "asset_id": peerID})
		require.Equalf(t, http.StatusOK, code, "host takes: %v", body)

		gainsAssertOwner(t, h, peerID, keeper, "the peer joins the keeper's retinue")
	})
}

// make/introduce_peer: a peer the host introduced and nobody claimed leaves with the
// keeper when the event ends.
func TestDemandAssetGains_Festivity_HostsUnclaimedPeerLeavesWithTheKeeper(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan, host := hfPrepareToSocializing(t, h)
	keeper := (host + 2) % 3
	gainsSeedKeeper(t, h, keeper, plan.ID)
	gainsHostIntroduces(t, h, plan.ID, host, "Gilded Guest")

	hfFinishEvent(t, h, plan.ID, host)

	gainsAssertPeerOwner(t, h, "Gilded Guest", keeper, "the unclaimed peer leaves with the keeper")
}

// Only the host's gains are redirected. A guest who takes the peer the host introduced
// keeps them, though the keeper would have had them had nobody claimed them.
func TestDemandAssetGains_Festivity_AGuestsTakeStaysWithTheGuest(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan, host := hfPrepareToSocializing(t, h)
	guest, keeper := (host+1)%3, (host+2)%3
	gainsSeedKeeper(t, h, keeper, plan.ID)
	before := gainsRetinue(t, h, keeper)
	draft := gainsHostIntroduces(t, h, plan.ID, host, "Gilded Guest")

	hfGuestRoll(t, h, plan.ID, guest, "make", "take_center_peer", map[string]any{"draft_id": draft.ID})

	gainsAssertPeerOwner(t, h, "Gilded Guest", guest, "the peer joins the guest who took them")
	assert.Equal(t, before, gainsRetinue(t, h, keeper), "the keeper gets nothing")
}

// make/challenge_duel: the stakes a host wins in a duel fought at the festivity stay
// with the host. The duel is a Propose Duel of its own, prepared by the host, and the
// demand is on the festivity, so AssetRecipientForPlan finds none on the duel.
//
// This pins what the server does today. The owner has ruled that the keeper takes these
// stakes (2026-12-22, docs/work/next/keep-assets-follows-what-the-plan-sets-in-motion.md);
// that build changes this test.
func TestDemandAssetGains_Festivity_AHostsDuelStakesAreNotRedirected(t *testing.T) {
	h := newPlanLifecycle(t, 5) // five players, so the target can hold esteem rank 5
	plan, host := hfPrepareToSocializing(t, h)
	target, keeper := (host+1)%5, (host+2)%5
	gainsSeedKeeper(t, h, keeper, plan.ID)
	hostStake := h.seedPeer(host, "Host stake")
	targetStake := h.seedPeer(target, "Target stake")
	before := gainsRetinue(t, h, keeper)
	// Ranks as seedDuelToBouts pins them: the host has initiative, and the difficulty is 1.
	pinEsteemRank(t, h, h.tg.Players[target].ID, 5)
	pinEsteemRank(t, h, h.tg.Players[host].ID, 1)

	code, body := hfHostDuel(t, h, plan.ID, host, h.tg.Players[target].ID)
	require.Equalf(t, http.StatusCreated, code, "host challenges: %v", body)
	code, body = h.post(target, hfPath(plan.ID, "respond-challenge"), map[string]any{"accept": true})
	require.Equalf(t, http.StatusCreated, code, "target accepts: %v", body)
	duelID := int64(body["duel_plan_id"].(float64))

	for _, idx := range []int{host, target} {
		code, body = h.post(idx, duelRoute(duelID, "elect-champion"), map[string]any{"asset_id": nil})
		require.Equalf(t, http.StatusOK, code, "elect-champion: %v", body)
	}
	for idx, stake := range map[int]int64{host: hostStake, target: targetStake} {
		code, body = h.post(idx, duelRoute(duelID, "select-stakes"), map[string]any{"asset_ids": []int64{stake}})
		require.Equalf(t, http.StatusOK, code, "select-stakes: %v", body)
	}
	pinDuelDice(t, h, duelID, host, target, preparerSweepsPrep, preparerSweepsTarg)
	runDuelBouts(t, h, duelID, host, target)

	h.requireResolved(duelID, "make")
	gainsAssertOwner(t, h, targetStake, host, "the stake the host won stays with the host")
	assert.Equal(t, before, gainsRetinue(t, h, keeper), "the keeper gets nothing from the duel")
}
