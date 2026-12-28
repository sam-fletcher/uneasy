//go:build integration

// handler/plan_propose_decree_integration_test.go — end-to-end coverage for
// Propose Decree. Drives the council → call-roll → pass → (amend) → addendum →
// enact flow and asserts the rules-correct outcomes. The law goes into effect
// WITH its addendum, so the law row is created last, at enact-law (the preparer's
// terminal action, which auto-resolves the plan):
//
//   - make: enact-law creates a law row AND a resource asset (named in the call).
//   - mar:  enact-law creates a law row with NO resource asset.
//   - action-log entries land for call-roll and enactment.

package handler

import (
	"context"
	"encoding/json"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
	"uneasy/game"
	"uneasy/model"
)

// pdCallRoll drives the signatory's call-roll and returns the created roll.
func pdCallRoll(t *testing.T, h *planLifecycle, planID int64, signatoryIdx int) dbgen.DiceRoll {
	t.Helper()
	path := "/api/plans/" + strconv.FormatInt(planID, 10) + "/call-roll"
	code, body := h.post(signatoryIdx, path, nil)
	require.Equalf(t, http.StatusOK, code, "call-roll: %v", body)
	rollBlob, err := json.Marshal(body["roll"])
	require.NoError(t, err)
	var roll dbgen.DiceRoll
	require.NoError(t, json.Unmarshal(rollBlob, &roll))
	return roll
}

// pdDeclineRemaining has every eligible non-council player decline to join, so
// the signatory may close the council and call the roll. The council seated at
// OnResolve already holds the preparer and every higher-power member, so the
// players left out are exactly the lower-power eligible joiners. A no-op when the
// preparer is lowest power (everyone is auto-seated). Tests that don't exercise
// the join flow call this to clear the pre-roll decision gate.
func pdDeclineRemaining(t *testing.T, h *planLifecycle, planID int64) {
	t.Helper()
	pd := pdData(t, h, planID)
	for i, p := range h.tg.Players {
		if slices.Contains(pd.SignatoryPlayerIDs, p.ID) {
			continue
		}
		path := "/api/plans/" + strconv.FormatInt(planID, 10) + "/decline-council"
		code, body := h.post(i, path, nil)
		require.Equalf(t, http.StatusOK, code, "decline-council: %v", body)
	}
}

// pdResourceCount returns the number of non-destroyed resource assets in the
// game. A made decree creates one (named in the enact-law call); tests compare a
// before/after delta. (Seeded games already hold resource assets, so the delta —
// not the absolute count — is what matters.)
func pdResourceCount(t *testing.T, h *planLifecycle) int {
	t.Helper()
	all, err := h.q.ListAssetsByGame(context.Background(), h.tg.Game.ID)
	require.NoError(t, err)
	n := 0
	for _, a := range all {
		if a.AssetType == model.AssetResource && !a.IsDestroyed {
			n++
		}
	}
	return n
}

// pdEnact has the preparer enact the (resolved) decree — the terminal step. On a
// make pass a non-empty resourceName (the required marginalia is derived from
// it); on a mar pass "".
func pdEnact(t *testing.T, h *planLifecycle, planID int64, resourceName string) {
	t.Helper()
	path := "/api/plans/" + strconv.FormatInt(planID, 10) + "/enact-law"
	body := map[string]any{"resource_name": resourceName}
	if resourceName != "" {
		body["resource_marginalia"] = []string{resourceName + "'s one marginalia"}
	}
	code, respBody := h.post(h.preparerIdxFor(planID), path, body)
	require.Equalf(t, http.StatusOK, code, "enact-law: %v", respBody)
}

func pdSystemPostBodies(t *testing.T, h *planLifecycle) []string {
	t.Helper()
	posts, err := h.q.ListGamePosts(context.Background(), h.tg.Game.ID)
	require.NoError(t, err)
	var out []string
	for _, p := range posts {
		if p.SystemCode != nil && *p.SystemCode == "plan.propose_decree" {
			out = append(out, p.Body)
		}
	}
	return out
}

// pdPrepareResolveNoDebate prepares a decree as players[focusIdx] and kicks off
// resolution, stopping BEFORE the preparer opens the debate (so a test can
// exercise the drafting / debate-gate state). Returns the plan.
func pdPrepareResolveNoDebate(t *testing.T, h *planLifecycle, focusIdx int) dbgen.Plan {
	t.Helper()
	h.setFocus(focusIdx)
	notes := "All trade taxes are halved"
	plan := h.prepare(PreparePlanRequest{
		PlanType:         model.PlanProposeDecree,
		PreparationNotes: &notes,
	})
	require.NotNil(t, plan.RowNumber)
	h.jumpToRow(*plan.RowNumber)
	require.Nil(t, h.resolve(plan.ID), "Propose Decree creates its roll via call-roll, not resolve")
	return plan
}

// pdStartDebate has the preparer finalize the text and open the debate — the
// required step before the signatory can call the roll.
func pdStartDebate(t *testing.T, h *planLifecycle, planID int64) {
	t.Helper()
	path := "/api/plans/" + strconv.FormatInt(planID, 10) + "/start-debate"
	code, body := h.post(h.preparerIdxFor(planID), path, map[string]any{"text": "All trade taxes are halved"})
	require.Equalf(t, http.StatusOK, code, "start-debate: %v", body)
}

// pdPrepareAndResolve prepares a decree, kicks off resolution, and opens the
// debate — the common path to a rollable decree (no roll yet; call-roll creates
// it). Use pdPrepareResolveNoDebate when a test needs the pre-debate state.
func pdPrepareAndResolve(t *testing.T, h *planLifecycle, focusIdx int) dbgen.Plan {
	t.Helper()
	plan := pdPrepareResolveNoDebate(t, h, focusIdx)
	pdStartDebate(t, h, plan.ID)
	return plan
}

// pdPlayerIdx maps a player id to its index in the harness player list.
func pdPlayerIdx(t *testing.T, h *planLifecycle, playerID int64) int {
	t.Helper()
	for i, p := range h.tg.Players {
		if p.ID == playerID {
			return i
		}
	}
	t.Fatalf("player %d not in harness", playerID)
	return -1
}

func pdData(t *testing.T, h *planLifecycle, planID int64) ProposeDecreeResolutionData {
	t.Helper()
	p, err := h.q.GetPlanByID(context.Background(), planID)
	require.NoError(t, err)
	rd := loadResolutionData(p.ResolutionData)
	return *rd.EnsureProposeDecree()
}

// TestProposeDecree_Make_CreatesLawAndAsset proves a made decree (preparer is
// the Monarch, so also the signatory) writes a law row AND a resource asset,
// requires the addendum to be placed, and emits the enactment action-log.
func TestProposeDecree_Make_CreatesLawAndAsset(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	ctx := context.Background()

	// Focus on player[0] (power rank 1 = Monarch): preparer == signatory, and
	// no one outranks them, so the council is just the preparer (no amenders).
	plan := pdPrepareAndResolve(t, h, 0)
	preparerIdx := h.preparerIdxFor(plan.ID)
	pd := pdData(t, h, plan.ID)
	require.NotNil(t, pd.SignatoryID)
	require.Equal(t, h.tg.Players[preparerIdx].ID, *pd.SignatoryID, "Monarch preparer is the signatory")

	lawsBefore, err := h.q.ListLaws(ctx, h.tg.Game.ID)
	require.NoError(t, err)
	assetsBefore := pdResourceCount(t, h)

	// Lower-power players must decide before the roll can be called.
	pdDeclineRemaining(t, h, plan.ID)
	roll := pdCallRoll(t, h, plan.ID, preparerIdx)
	h.forceRoll(roll.ID, "make", roll.Difficulty)

	// No law exists yet — the addendum and enactment are still owed.
	completePath := "/api/plans/" + strconv.FormatInt(plan.ID, 10) + "/complete"
	code, body := h.post(preparerIdx, completePath, nil)
	require.Equalf(t, http.StatusConflict, code, "complete should block pre-enactment: %v", body)

	// Signatory (here the preparer/Monarch) places an "and" addendum.
	addPath := "/api/plans/" + strconv.FormatInt(plan.ID, 10) + "/set-addendum"
	code, body = h.post(preparerIdx, addPath, map[string]any{"connector": "and", "addendum": "exempting grain"})
	require.Equalf(t, http.StatusOK, code, "set-addendum: %v", body)

	// Still no law until the preparer enacts.
	lawsMid, err := h.q.ListLaws(ctx, h.tg.Game.ID)
	require.NoError(t, err)
	require.Len(t, lawsMid, len(lawsBefore), "no law row until enactment")

	// Enacting creates the law + named resource and auto-resolves the plan.
	pdEnact(t, h, plan.ID, "The Royal Granary")
	resolved, err := h.q.GetPlanByID(ctx, plan.ID)
	require.NoError(t, err)
	assert.Equal(t, model.PlanResolved, resolved.Status, "enact-law auto-resolves the plan")

	lawsAfter, err := h.q.ListLaws(ctx, h.tg.Game.ID)
	require.NoError(t, err)
	require.Len(t, lawsAfter, len(lawsBefore)+1, "a law row should be created")
	assert.Equal(t, assetsBefore+1, pdResourceCount(t, h), "a made decree creates a resource asset")

	// The addendum is composed onto the law row as "and …".
	law := lawsAfter[len(lawsAfter)-1]
	require.NotNil(t, law.Addendum)
	assert.Equal(t, "and exempting grain", *law.Addendum)

	// The enactment action-log post landed.
	posts := pdSystemPostBodies(t, h)
	assert.Conditionf(t, func() bool {
		for _, b := range posts {
			if strings.Contains(b, "enacted") && strings.Contains(b, "was created") {
				return true
			}
		}
		return false
	}, "expected an enactment action-log post; got %v", posts)
}

// TestProposeDecree_Enact_CreatesNamedResource proves enactment creates the
// resource asset already named (no placeholder, single transaction), that
// enact-law is preparer-gated, and that a made decree's enact requires a name.
func TestProposeDecree_Enact_CreatesNamedResource(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	ctx := context.Background()

	plan := pdPrepareAndResolve(t, h, 0)
	preparerIdx := h.preparerIdxFor(plan.ID)
	pdDeclineRemaining(t, h, plan.ID)
	roll := pdCallRoll(t, h, plan.ID, preparerIdx)
	h.forceRoll(roll.ID, "make", roll.Difficulty)

	// Signatory (here the preparer/Monarch) places the addendum first.
	addPath := "/api/plans/" + strconv.FormatInt(plan.ID, 10) + "/set-addendum"
	code, body := h.post(preparerIdx, addPath, map[string]any{"connector": "and", "addendum": "so be it"})
	require.Equalf(t, http.StatusOK, code, "set-addendum: %v", body)

	// No resource exists before enactment.
	require.Nil(t, pdData(t, h, plan.ID).ResourceAssetID, "no resource until enactment")

	enactPath := "/api/plans/" + strconv.FormatInt(plan.ID, 10) + "/enact-law"

	// A non-preparer cannot enact.
	otherIdx := (preparerIdx + 1) % 3
	code, body = h.post(otherIdx, enactPath, map[string]any{
		"resource_name": "Hijack", "resource_marginalia": []string{"a trait"},
	})
	require.Equalf(t, http.StatusForbidden, code, "only the preparer may enact: %v", body)

	// A made decree's enact requires a resource name.
	code, body = h.post(preparerIdx, enactPath, map[string]any{
		"resource_name": "", "resource_marginalia": []string{"a trait"},
	})
	require.Equalf(t, http.StatusBadRequest, code, "made enact needs a name: %v", body)

	// A made decree's enact requires exactly one marginalia.
	code, body = h.post(preparerIdx, enactPath, map[string]any{
		"resource_name": "The Royal Granary", "resource_marginalia": []string{},
	})
	require.Equalf(t, http.StatusBadRequest, code, "made enact needs one marginalia: %v", body)
	code, body = h.post(preparerIdx, enactPath, map[string]any{
		"resource_name": "The Royal Granary", "resource_marginalia": []string{"first", "second"},
	})
	require.Equalf(t, http.StatusBadRequest, code, "made enact rejects two marginalia: %v", body)

	// The preparer enacts with a name and one marginalia; the asset is created
	// already named, with its marginalia, in one transaction.
	code, body = h.post(preparerIdx, enactPath, map[string]any{
		"resource_name": "The Royal Granary", "resource_marginalia": []string{"Full to bursting"},
	})
	require.Equalf(t, http.StatusOK, code, "enact-law: %v", body)

	pd := pdData(t, h, plan.ID)
	require.NotNil(t, pd.ResourceAssetID, "enactment creates the resource and records its id")
	created, err := h.q.GetAssetByID(ctx, *pd.ResourceAssetID)
	require.NoError(t, err)
	assert.Equal(t, "The Royal Granary", created.Name, "resource is created already named")

	margs, err := h.q.ListMarginaliaByAsset(ctx, created.ID)
	require.NoError(t, err)
	require.Len(t, margs, 1, "the resource is created with exactly one marginalia")
	assert.EqualValues(t, 1, margs[0].Position)
	assert.Equal(t, "Full to bursting", margs[0].Text)
}

// TestProposeDecree_Mar_AmendChainThenAddendum drives the full marred flow:
// the council amends the body in turn (lowest power first), then the signatory
// places the addendum, and only then can the preparer complete. No asset.
func TestProposeDecree_Mar_AmendChainThenAddendum(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	ctx := context.Background()

	// Focus on player[2] (power rank 3): players[0] (rank 1) and players[1]
	// (rank 2) outrank them and are auto-seated. Signatory = players[0].
	// Amenders, lowest power first = players[1] then players[0].
	plan := pdPrepareAndResolve(t, h, 2)
	preparerIdx := h.preparerIdxFor(plan.ID)
	assetsBefore := pdResourceCount(t, h)

	pd := pdData(t, h, plan.ID)
	require.NotNil(t, pd.SignatoryID)
	sigIdx := pdPlayerIdx(t, h, *pd.SignatoryID)

	roll := pdCallRoll(t, h, plan.ID, sigIdx) // signatory calls the roll
	h.forceRoll(roll.ID, "mar", roll.Difficulty-1)

	// Amendment order should be the two higher-power members, lowest first.
	pd = pdData(t, h, plan.ID)
	require.Len(t, pd.AmendmentOrder, 2, "both non-preparer council members amend")
	require.NotEqual(t, h.tg.Players[preparerIdx].ID, pd.AmendmentOrder[0])

	amendPath := "/api/plans/" + strconv.FormatInt(plan.ID, 10) + "/amend-decree"

	// Wrong player can't jump the queue.
	wrongIdx := pdPlayerIdx(t, h, pd.AmendmentOrder[1])
	code, body := h.post(wrongIdx, amendPath, map[string]any{"text": "out of turn"})
	require.Equalf(t, http.StatusConflict, code, "out-of-turn amend should 409: %v", body)

	// First amender (lowest power) goes, then the second.
	for i, amenderID := range pd.AmendmentOrder {
		idx := pdPlayerIdx(t, h, amenderID)
		code, body = h.post(idx, amendPath, map[string]any{
			"text": "Amended body v" + strconv.Itoa(i+1),
		})
		require.Equalf(t, http.StatusOK, code, "amend %d: %v", i+1, body)
	}

	// Completion still blocked until the addendum is placed and the law enacted.
	completePath := "/api/plans/" + strconv.FormatInt(plan.ID, 10) + "/complete"
	code, body = h.post(preparerIdx, completePath, nil)
	require.Equalf(t, http.StatusConflict, code, "complete should block pre-addendum: %v", body)

	// Signatory places the addendum (required on a mar as on a make).
	addPath := "/api/plans/" + strconv.FormatInt(plan.ID, 10) + "/set-addendum"
	code, body = h.post(sigIdx, addPath, map[string]any{"connector": "and", "addendum": "so be it"})
	require.Equalf(t, http.StatusOK, code, "addendum: %v", body)

	// The preparer enacts (no resource on a mar); this auto-resolves the plan.
	pdEnact(t, h, plan.ID, "")
	resolved, err := h.q.GetPlanByID(ctx, plan.ID)
	require.NoError(t, err)
	assert.Equal(t, model.PlanResolved, resolved.Status, "enact-law auto-resolves the plan")

	laws, err := h.q.ListLaws(ctx, h.tg.Game.ID)
	require.NoError(t, err)
	require.NotEmpty(t, laws, "a law row should still be created on a mar")
	law := laws[len(laws)-1]
	assert.Equal(t, "Amended body v2", law.Text, "final body is the last amender's text")
	require.NotNil(t, law.Addendum)
	assert.Equal(t, "and so be it", *law.Addendum, "the rider is the connector and the addendum")
	assert.Equal(t, assetsBefore, pdResourceCount(t, h), "a marred decree creates NO resource asset")
}

// TestProposeDecree_JoinCouncil_MintsAndCleansUpDice proves the leverage-to-join
// path produces exactly one die (pre-roll rule 2: exactly one asset is leveraged
// to take a seat) and that an unspent 'decree' die is discarded when the law is
// enacted so it can't leak onto a later roll.
func TestProposeDecree_JoinCouncil_MintsAndCleansUpDice(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	ctx := context.Background()

	// Preparer = players[1] (power rank 3). players[0] (rank 2) auto-seats and
	// signs; players[2] (rank 4) is the lower-power "other player" who may join.
	plan := pdPrepareAndResolve(t, h, 1)
	pd := pdData(t, h, plan.ID)
	require.NotNil(t, pd.SignatoryID)
	require.Equal(t, h.tg.Players[0].ID, *pd.SignatoryID, "highest-power member signs")

	joinerIdx := 2
	joinerID := h.tg.Players[joinerIdx].ID
	a1 := h.seedPeer(joinerIdx, "Guild ledger")
	a2 := h.seedPeer(joinerIdx, "Harbor writ")

	joinPath := "/api/plans/" + strconv.FormatInt(plan.ID, 10) + "/join-council"

	// Only one asset may be leveraged at the council stage — two is rejected and
	// mints nothing.
	code, body := h.post(joinerIdx, joinPath, map[string]any{"asset_ids": []int64{a1, a2}})
	require.Equalf(t, http.StatusBadRequest, code, "two-asset join is rejected: %v", body)
	count, err := h.q.CountUnspentBankedDiceByPlayer(ctx, dbgen.CountUnspentBankedDiceByPlayerParams{
		GameID: h.tg.Game.ID, PlayerID: joinerID,
	})
	require.NoError(t, err)
	require.Equal(t, int64(0), count, "a rejected join mints no die")

	// Joining with one asset mints exactly one 'decree' banked die.
	code, body = h.post(joinerIdx, joinPath, map[string]any{"asset_ids": []int64{a1}})
	require.Equalf(t, http.StatusOK, code, "join-council: %v", body)

	dice, err := h.q.ListBankedDiceByPlayer(ctx, dbgen.ListBankedDiceByPlayerParams{
		GameID: h.tg.Game.ID, PlayerID: joinerID,
	})
	require.NoError(t, err)
	require.Len(t, dice, 1, "one leveraged asset mints one council die")
	assert.Equal(t, "decree", dice[0].Source, "council dice are tagged 'decree'")

	// The joiner is now a council member; a lower-power join does not change the
	// signatory (players[0] still outranks everyone present).
	pd = pdData(t, h, plan.ID)
	assert.Contains(t, pd.SignatoryPlayerIDs, joinerID, "joiner is seated")
	require.NotNil(t, pd.SignatoryID)
	assert.Equal(t, h.tg.Players[0].ID, *pd.SignatoryID, "signatory unchanged by lower-power join")

	// The council list names the asset that bought the seat: one entry for the
	// joiner, the asset they leveraged (not the refused second one), and none
	// for the auto-seated members (the preparer and the player above them).
	assert.Equal(t, []game.CouncilLeverage{{PlayerID: joinerID, AssetID: a1}}, pd.CouncilLeverage,
		"the join records the leveraged asset; auto-seated members have no entry")

	// Every eligible player has now decided (the only joiner joined), so the
	// signatory can close the council. The minted die is left unspent.
	roll := pdCallRoll(t, h, plan.ID, 0)
	h.forceRoll(roll.ID, "make", roll.Difficulty)

	// The unspent council die is discarded at enactment.
	unspentLeft, err := h.q.CountUnspentBankedDiceByPlayer(ctx, dbgen.CountUnspentBankedDiceByPlayerParams{
		GameID: h.tg.Game.ID, PlayerID: joinerID,
	})
	require.NoError(t, err)
	assert.Equal(t, int64(0), unspentLeft, "unspent council dice are discarded at enactment")
}

// TestProposeDecree_JoinCouncil_TwoJoinersKeepTheirOwnAsset proves each joiner's
// line names their own asset: a second join appends to the record rather than
// replacing the first. (Sequential joins; whether two at the same instant can
// lose one another's write is a separate, pre-existing question: the route has
// no lock around its read-modify-write.)
func TestProposeDecree_JoinCouncil_TwoJoinersKeepTheirOwnAsset(t *testing.T) {
	h := newPlanLifecycle(t, 3)

	// Preparer = players[0]; players[1] and players[2] are both eligible joiners.
	plan := pdPrepareAndResolve(t, h, 0)
	p1, p2 := h.tg.Players[1].ID, h.tg.Players[2].ID
	a1 := h.seedPeer(1, "Salt ledger")
	a2 := h.seedPeer(2, "Harbor writ")

	joinPath := "/api/plans/" + strconv.FormatInt(plan.ID, 10) + "/join-council"
	code, body := h.post(1, joinPath, map[string]any{"asset_ids": []int64{a1}})
	require.Equalf(t, http.StatusOK, code, "first join: %v", body)
	code, body = h.post(2, joinPath, map[string]any{"asset_ids": []int64{a2}})
	require.Equalf(t, http.StatusOK, code, "second join: %v", body)

	pd := pdData(t, h, plan.ID)
	assert.ElementsMatch(t, []game.CouncilLeverage{
		{PlayerID: p1, AssetID: a1},
		{PlayerID: p2, AssetID: a2},
	}, pd.CouncilLeverage, "each joiner keeps their own asset")
}

// TestProposeDecree_JoinCouncil_RejectsHigherPower proves the eligibility is the
// right way round: the leverage-to-join path is for players ranked BELOW the
// preparer. A higher-power player (already auto-seated) is refused and mints no
// die.
func TestProposeDecree_JoinCouncil_RejectsHigherPower(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	ctx := context.Background()

	// Preparer = players[1] (rank 2); players[0] (rank 1) outranks them.
	plan := pdPrepareAndResolve(t, h, 1)

	higherIdx := 0
	asset := h.seedPeer(higherIdx, "Crown seal")
	joinPath := "/api/plans/" + strconv.FormatInt(plan.ID, 10) + "/join-council"
	code, body := h.post(higherIdx, joinPath, map[string]any{"asset_ids": []int64{asset}})
	require.Equalf(t, http.StatusForbidden, code, "higher-power player may not leverage to join: %v", body)

	count, err := h.q.CountUnspentBankedDiceByPlayer(ctx, dbgen.CountUnspentBankedDiceByPlayerParams{
		GameID: h.tg.Game.ID, PlayerID: h.tg.Players[higherIdx].ID,
	})
	require.NoError(t, err)
	assert.Equal(t, int64(0), count, "a rejected join mints no die")
}

// TestProposeDecree_Make_ResourceOwnedByPreparer proves the made decree's
// resource is owned by the preparer ("what YOU gain"), not the higher-power
// signatory who signs it.
func TestProposeDecree_Make_ResourceOwnedByPreparer(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	ctx := context.Background()

	// Preparer = players[2] (rank 3); signatory = players[0] (rank 1) ≠ preparer.
	plan := pdPrepareAndResolve(t, h, 2)
	pd := pdData(t, h, plan.ID)
	require.NotNil(t, pd.SignatoryID)
	require.NotEqual(t, plan.PreparerID, *pd.SignatoryID, "signatory differs from preparer")

	sigIdx := pdPlayerIdx(t, h, *pd.SignatoryID)
	roll := pdCallRoll(t, h, plan.ID, sigIdx)
	h.forceRoll(roll.ID, "make", roll.Difficulty)

	// Signatory places the addendum; the preparer then enacts and names the
	// resource (which is owned by the preparer, not the signatory).
	addPath := "/api/plans/" + strconv.FormatInt(plan.ID, 10) + "/set-addendum"
	code, body := h.post(sigIdx, addPath, map[string]any{"connector": "and", "addendum": "so be it"})
	require.Equalf(t, http.StatusOK, code, "set-addendum: %v", body)
	pdEnact(t, h, plan.ID, "The Spoils")

	pd = pdData(t, h, plan.ID)
	require.NotNil(t, pd.ResourceAssetID)
	asset, err := h.q.GetAssetByID(ctx, *pd.ResourceAssetID)
	require.NoError(t, err)
	assert.Equal(t, plan.PreparerID, asset.OwnerID, "the resource belongs to the preparer, not the signatory")
}

// TestProposeDecree_CallRoll_SignatoryGated proves only the signatory (not the
// preparer, when they differ) may call the roll.
func TestProposeDecree_CallRoll_SignatoryGated(t *testing.T) {
	h := newPlanLifecycle(t, 3)

	// Preparer = players[2]; signatory = players[0].
	plan := pdPrepareAndResolve(t, h, 2)
	preparerIdx := h.preparerIdxFor(plan.ID)
	pd := pdData(t, h, plan.ID)
	require.NotNil(t, pd.SignatoryID)
	require.NotEqual(t, plan.PreparerID, *pd.SignatoryID)

	callPath := "/api/plans/" + strconv.FormatInt(plan.ID, 10) + "/call-roll"
	code, body := h.post(preparerIdx, callPath, nil)
	require.Equalf(t, http.StatusForbidden, code, "preparer (non-signatory) may not call the roll: %v", body)

	// The signatory can.
	code, body = h.post(pdPlayerIdx(t, h, *pd.SignatoryID), callPath, nil)
	require.Equalf(t, http.StatusOK, code, "signatory calls the roll: %v", body)
}

// TestProposeDecree_SkipAmend_AdvancesChain proves an amender may decline to
// change the law ("amend at will") via skip-amend, advancing the chain without
// editing the text, while the next member still amends.
func TestProposeDecree_SkipAmend_AdvancesChain(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	ctx := context.Background()

	// Preparer = players[2]; amenders lowest power first = players[1], players[0].
	plan := pdPrepareAndResolve(t, h, 2)
	pd := pdData(t, h, plan.ID)
	roll := pdCallRoll(t, h, plan.ID, pdPlayerIdx(t, h, *pd.SignatoryID))
	h.forceRoll(roll.ID, "mar", roll.Difficulty-1)

	pd = pdData(t, h, plan.ID)
	require.Len(t, pd.AmendmentOrder, 2)
	firstIdx := pdPlayerIdx(t, h, pd.AmendmentOrder[0])
	secondIdx := pdPlayerIdx(t, h, pd.AmendmentOrder[1])

	// First amender skips (leaves the body unchanged).
	skipPath := "/api/plans/" + strconv.FormatInt(plan.ID, 10) + "/skip-amend"
	code, body := h.post(firstIdx, skipPath, nil)
	require.Equalf(t, http.StatusOK, code, "skip-amend: %v", body)

	// The skip advanced the queue; the second amender now amends for real.
	amendPath := "/api/plans/" + strconv.FormatInt(plan.ID, 10) + "/amend-decree"
	code, body = h.post(secondIdx, amendPath, map[string]any{"text": "Only the second hand wrote"})
	require.Equalf(t, http.StatusOK, code, "second amend: %v", body)

	// Chain complete: signatory addenda, preparer enacts (auto-resolves).
	addPath := "/api/plans/" + strconv.FormatInt(plan.ID, 10) + "/set-addendum"
	code, body = h.post(
		pdPlayerIdx(t, h, *pd.SignatoryID),
		addPath,
		map[string]any{"connector": "and", "addendum": "so be it"},
	)
	require.Equalf(t, http.StatusOK, code, "addendum: %v", body)
	pdEnact(t, h, plan.ID, "")

	laws, err := h.q.ListLaws(ctx, h.tg.Game.ID)
	require.NoError(t, err)
	assert.Equal(t, "Only the second hand wrote", laws[len(laws)-1].Text,
		"a skip leaves the prior text; only the real amendment shows")

	// The skip is recorded in the action log.
	posts := pdSystemPostBodies(t, h)
	assert.Conditionf(t, func() bool {
		for _, b := range posts {
			if strings.Contains(b, "left the decree's text unchanged") {
				return true
			}
		}
		return false
	}, "expected a skip action-log post; got %v", posts)
}

// TestProposeDecree_Waitees_NamesSignatoryAndAmenders proves the WaitingOn bar
// names the actual actor at each sub-phase — the signatory pre-roll and for the
// addendum, each amender in turn during a mar, and the preparer to complete —
// rather than mis-attributing every wait to the preparer.
func TestProposeDecree_Waitees_NamesSignatoryAndAmenders(t *testing.T) {
	h := newPlanLifecycle(t, 3)

	// Preparer = players[2] (rank 3); signatory = players[0] (rank 1).
	plan := pdPrepareAndResolve(t, h, 2)
	pd := pdData(t, h, plan.ID)
	require.NotNil(t, pd.SignatoryID)
	sigID := *pd.SignatoryID
	preparerID := plan.PreparerID

	// Pre-roll: the council convenes; only the signatory can call the roll.
	h.assertWaitees("pre-roll", model.RowStatePlanResolving, sigID)

	roll := pdCallRoll(t, h, plan.ID, pdPlayerIdx(t, h, sigID))
	h.forceRoll(roll.ID, "mar", roll.Difficulty-1)

	// Mar amendment chain: each amender in turn (lowest power first).
	pd = pdData(t, h, plan.ID)
	require.Len(t, pd.AmendmentOrder, 2)
	first, second := pd.AmendmentOrder[0], pd.AmendmentOrder[1]
	h.assertWaitees("first amend", model.RowStatePlanResolving, first)

	amendPath := "/api/plans/" + strconv.FormatInt(plan.ID, 10) + "/amend-decree"
	code, body := h.post(pdPlayerIdx(t, h, first), amendPath, map[string]any{"text": "v1"})
	require.Equalf(t, http.StatusOK, code, "first amend: %v", body)
	h.assertWaitees("second amend", model.RowStatePlanResolving, second)

	code, body = h.post(pdPlayerIdx(t, h, second), amendPath, map[string]any{"text": "v2"})
	require.Equalf(t, http.StatusOK, code, "second amend: %v", body)

	// Amendments done → the signatory must place the addendum.
	h.assertWaitees("addendum", model.RowStatePlanResolving, sigID)

	addPath := "/api/plans/" + strconv.FormatInt(plan.ID, 10) + "/set-addendum"
	code, body = h.post(pdPlayerIdx(t, h, sigID), addPath, map[string]any{"connector": "and", "addendum": "so be it"})
	require.Equalf(t, http.StatusOK, code, "addendum: %v", body)

	// Addendum placed → the preparer enacts the law (which auto-completes).
	h.assertWaitees("enact", model.RowStatePlanResolving, preparerID)
	pdEnact(t, h, plan.ID, "")
}

// TestProposeDecree_DebateGate proves the pre-roll drafting step: until the
// preparer finalizes the decree's text and opens the debate, the table waits on
// the preparer and the roll cannot be called; opening the debate records the
// finalized text, posts the proposed law to the chat, and hands the wait to the
// signatory.
func TestProposeDecree_DebateGate(t *testing.T) {
	h := newPlanLifecycle(t, 3)

	// Preparer = players[2] (lowest power): everyone else is auto-seated, so the
	// only pre-roll gate is the preparer opening the debate.
	plan := pdPrepareResolveNoDebate(t, h, 2)
	pd := pdData(t, h, plan.ID)
	require.NotNil(t, pd.SignatoryID)
	sigID := *pd.SignatoryID
	require.False(t, pd.DebateStarted)

	// Pre-debate: the table waits on the preparer to finalize, not the signatory.
	h.assertWaitees("drafting", model.RowStatePlanResolving, plan.PreparerID)

	// The signatory cannot call the roll before the debate is opened.
	callPath := "/api/plans/" + strconv.FormatInt(plan.ID, 10) + "/call-roll"
	code, body := h.post(pdPlayerIdx(t, h, sigID), callPath, nil)
	require.Equalf(t, http.StatusConflict, code, "roll blocked before the debate opens: %v", body)

	// Only the preparer may open the debate.
	startPath := "/api/plans/" + strconv.FormatInt(plan.ID, 10) + "/start-debate"
	code, _ = h.post(pdPlayerIdx(t, h, sigID), startPath, map[string]any{"text": "x"})
	require.Equal(t, http.StatusForbidden, code, "only the preparer opens the debate")

	// The preparer finalizes an edited text and opens the debate.
	final := "Finalized: all trade taxes are abolished"
	code, body = h.post(h.preparerIdxFor(plan.ID), startPath, map[string]any{"text": final})
	require.Equalf(t, http.StatusOK, code, "start-debate: %v", body)

	pd = pdData(t, h, plan.ID)
	assert.True(t, pd.DebateStarted)
	assert.Equal(t, final, pd.LawText, "the finalized text is recorded")

	// The proposed law is posted to the chat to seed discussion.
	posts := pdSystemPostBodies(t, h)
	assert.Conditionf(t, func() bool {
		for _, b := range posts {
			if strings.Contains(b, "opened the council debate") && strings.Contains(b, final) {
				return true
			}
		}
		return false
	}, "expected a debate-opened post containing the proposed law; got %v", posts)

	// Debate open, no eligible joiners → the wait passes to the signatory, who can
	// now call the roll. The enacted law carries the finalized (edited) text.
	h.assertWaitees("debate open", model.RowStatePlanResolving, sigID)
	roll := pdCallRoll(t, h, plan.ID, pdPlayerIdx(t, h, sigID))
	h.forceRoll(roll.ID, "make", roll.Difficulty)
	// The law is enacted only after the signatory's addendum and the preparer's
	// enact-law.
	addPath := "/api/plans/" + strconv.FormatInt(plan.ID, 10) + "/set-addendum"
	code, body = h.post(pdPlayerIdx(t, h, sigID), addPath, map[string]any{"connector": "and", "addendum": "so be it"})
	require.Equalf(t, http.StatusOK, code, "set-addendum: %v", body)
	pdEnact(t, h, plan.ID, "Tax relief fund")
	laws, err := h.q.ListLaws(context.Background(), h.tg.Game.ID)
	require.NoError(t, err)
	assert.Equal(t, final, laws[len(laws)-1].Text, "the enacted law uses the finalized text")
}

// TestProposeDecree_JoinersWaitForTheDebate proves the game waits on one step at a
// time (RULINGS, Propose Decree): while the preparer is still drafting, the
// joiners are refused (409, saying why) and the bar names the preparer alone; once
// the debate is open they owe their join/decline and the bar names them.
func TestProposeDecree_JoinersWaitForTheDebate(t *testing.T) {
	h := newPlanLifecycle(t, 3)

	// Preparer = players[0] (rank 2); players[1] (rank 3) and players[2] (rank 4)
	// are the eligible joiners. Debate not yet opened.
	plan := pdPrepareResolveNoDebate(t, h, 0)
	preparerID := plan.PreparerID
	p1, p2 := h.tg.Players[1].ID, h.tg.Players[2].ID

	// Drafting: the preparer alone is owed.
	h.assertWaitees("drafting", model.RowStatePlanResolving, preparerID)

	// A joiner can neither decline nor join yet: they would be deciding on text
	// the preparer has not stated.
	declinePath := "/api/plans/" + strconv.FormatInt(plan.ID, 10) + "/decline-council"
	joinPath := "/api/plans/" + strconv.FormatInt(plan.ID, 10) + "/join-council"
	code, body := h.post(1, declinePath, nil)
	require.Equalf(t, http.StatusConflict, code, "decline before the debate: %v", body)
	assert.Contains(t, body["error"], "has not stated the decree")
	asset := h.seedPeer(1, "Too early")
	code, body = h.post(1, joinPath, map[string]any{"asset_ids": []int64{asset}})
	require.Equalf(t, http.StatusConflict, code, "join before the debate: %v", body)
	assert.Contains(t, body["error"], "has not stated the decree")
	h.assertWaitees("still drafting", model.RowStatePlanResolving, preparerID)

	// The preparer opens the debate → both joiners owe their decision, together.
	pdStartDebate(t, h, plan.ID)
	h.assertWaitees("debate open", model.RowStatePlanResolving, p1, p2)

	// A joiner decides → only the other stays.
	code, body = h.post(1, declinePath, nil)
	require.Equalf(t, http.StatusOK, code, "decline once the debate is open: %v", body)
	h.assertWaitees("one decided", model.RowStatePlanResolving, p2)
}

// TestProposeDecree_CouncilDecisionGate proves the pre-roll council gate: while
// any eligible (lower-power) player still owes a join/decline decision the bar
// names those players and the signatory cannot call the roll; once everyone has
// joined or declined the wait passes to the signatory and the roll can be called.
func TestProposeDecree_CouncilDecisionGate(t *testing.T) {
	h := newPlanLifecycle(t, 3)

	// Preparer = players[0] (rank 2); no higher-power real player (rank 1 is a
	// dummy), so the preparer is also the signatory. players[1] (rank 3) and
	// players[2] (rank 4) are the eligible joiners who must decide.
	plan := pdPrepareAndResolve(t, h, 0)
	pd := pdData(t, h, plan.ID)
	require.NotNil(t, pd.SignatoryID)
	sigID := *pd.SignatoryID
	require.Equal(t, plan.PreparerID, sigID, "preparer signs when no one outranks them")

	p1, p2 := h.tg.Players[1].ID, h.tg.Players[2].ID
	callPath := "/api/plans/" + strconv.FormatInt(plan.ID, 10) + "/call-roll"
	declinePath := "/api/plans/" + strconv.FormatInt(plan.ID, 10) + "/decline-council"
	joinPath := "/api/plans/" + strconv.FormatInt(plan.ID, 10) + "/join-council"

	// Pre-roll: the bar waits on both undecided eligible players, not the signatory.
	h.assertWaitees("undecided", model.RowStatePlanResolving, p1, p2)

	// The signatory cannot call the roll until everyone has decided.
	code, body := h.post(pdPlayerIdx(t, h, sigID), callPath, nil)
	require.Equalf(t, http.StatusConflict, code, "roll blocked while players are undecided: %v", body)

	// players[1] declines → only players[2] remains.
	code, body = h.post(1, declinePath, nil)
	require.Equalf(t, http.StatusOK, code, "decline: %v", body)
	h.assertWaitees("one left", model.RowStatePlanResolving, p2)

	// A decided player cannot decide again, by either route.
	code, _ = h.post(1, declinePath, nil)
	require.Equal(t, http.StatusConflict, code, "cannot decline twice")
	asset := h.seedPeer(1, "Second thoughts")
	code, _ = h.post(1, joinPath, map[string]any{"asset_ids": []int64{asset}})
	require.Equal(t, http.StatusConflict, code, "a declined player cannot then join")

	// players[2] joins (one asset) → everyone has decided; the wait passes to the
	// signatory and the roll can be called.
	a := h.seedPeer(2, "Harbor writ")
	code, body = h.post(2, joinPath, map[string]any{"asset_ids": []int64{a}})
	require.Equalf(t, http.StatusOK, code, "join: %v", body)
	h.assertWaitees("all decided", model.RowStatePlanResolving, sigID)

	code, body = h.post(pdPlayerIdx(t, h, sigID), callPath, nil)
	require.Equalf(t, http.StatusOK, code, "roll callable once all decided: %v", body)
}

// TestProposeDecree_LowPowerMonarch_SignsAndSeated proves ADR-007 Phase C: a
// monarch ranked BELOW the preparer (and below everyone else) is still
// auto-seated and still signs — power rank no longer fakes the monarch. The
// throne is established by stamping a monarch title + tripping the gate.
func TestProposeDecree_LowPowerMonarch_SignsAndSeated(t *testing.T) {
	h := newPlanLifecycle(t, 3)

	// Establish the throne with the monarch on players[2] (power rank 3 — the
	// lowest of the three). Preparer will be players[0] (rank 1).
	establishThrone(t, h.pool, h.tg.Game.ID)
	seedTitledAsset(t, h.q, h.pool, h.tg.Game.ID, h.tg.Players[2].ID, "Fallen Crown", game.TitleMonarch)

	plan := pdPrepareAndResolve(t, h, 0)
	pd := pdData(t, h, plan.ID)

	require.NotNil(t, pd.SignatoryID)
	assert.Equal(t, h.tg.Players[2].ID, *pd.SignatoryID,
		"the monarch signs even at the worst power rank")
	assert.Contains(t, pd.SignatoryPlayerIDs, h.tg.Players[2].ID,
		"the monarch is auto-seated despite ranking below the preparer")
	assert.Contains(t, pd.SignatoryPlayerIDs, plan.PreparerID, "the preparer is seated")
}

// TestProposeDecree_Throneless_FallsBackToPower proves the throneless table is
// unchanged from the post-audit behavior: a monarch title marginalia exists but
// the gate is NOT tripped, so currentMonarch returns "no monarch" and signatory
// selection falls back to pure power rank.
func TestProposeDecree_Throneless_FallsBackToPower(t *testing.T) {
	h := newPlanLifecycle(t, 3)

	// Stamp a monarch title on players[1] but DO NOT establish the throne — a
	// lone claim with no gate is a powerless pretender.
	seedTitledAsset(t, h.q, h.pool, h.tg.Game.ID, h.tg.Players[1].ID, "Pretender", game.TitleMonarch)

	// Preparer = players[2] (rank 3); the highest-power member is players[0].
	plan := pdPrepareAndResolve(t, h, 2)
	pd := pdData(t, h, plan.ID)

	require.NotNil(t, pd.SignatoryID)
	assert.Equal(t, h.tg.Players[0].ID, *pd.SignatoryID,
		"with no throne the highest-power member signs, ignoring the pretender")
}

// TestProposeDecree_MonarchKeepsSignatureWhenHigherPowerJoins proves the
// signatory is fixed at seating: a reigning low-power monarch keeps the pen
// even when a member ranked ABOVE them (but still below the preparer) leverages
// in. join-council adds the member and their dice but never moves the signature.
func TestProposeDecree_MonarchKeepsSignatureWhenHigherPowerJoins(t *testing.T) {
	h := newPlanLifecycle(t, 4)

	// Monarch = players[3] (rank 4, the lowest). Preparer = players[1] (rank 2).
	// Joiner = players[2] (rank 3): below the preparer (eligible to leverage in)
	// but higher power than the monarch.
	establishThrone(t, h.pool, h.tg.Game.ID)
	seedTitledAsset(t, h.q, h.pool, h.tg.Game.ID, h.tg.Players[3].ID, "Diminished Crown", game.TitleMonarch)

	plan := pdPrepareAndResolve(t, h, 1)
	pd := pdData(t, h, plan.ID)
	require.NotNil(t, pd.SignatoryID)
	require.Equal(t, h.tg.Players[3].ID, *pd.SignatoryID, "the monarch signs pre-join")

	joinerIdx := 2
	asset := h.seedPeer(joinerIdx, "Guild charter")
	joinPath := "/api/plans/" + strconv.FormatInt(plan.ID, 10) + "/join-council"
	code, body := h.post(joinerIdx, joinPath, map[string]any{"asset_ids": []int64{asset}})
	require.Equalf(t, http.StatusOK, code, "join-council: %v", body)

	pd = pdData(t, h, plan.ID)
	assert.Contains(t, pd.SignatoryPlayerIDs, h.tg.Players[joinerIdx].ID, "joiner is seated")
	require.NotNil(t, pd.SignatoryID)
	assert.Equal(t, h.tg.Players[3].ID, *pd.SignatoryID,
		"the monarch keeps the signature despite a higher-power joiner")
}

// TestProposeDecree_PerformStepsWinnerDrivesAddendumAndEnact proves a Make
// Demands perform_steps win transfers the preparer's resolution steps to the
// winner when the preparer IS the signatory: the winner places the addendum and
// enacts the law while the preparer (and any bystander) is locked out. The made
// decree still creates the resource, owned by the preparer (the winner drives,
// the preparer reaps).
func TestProposeDecree_PerformStepsWinnerDrivesAddendumAndEnact(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	ctx := context.Background()

	// Preparer = players[0] (power rank 1 / Monarch) → signatory == preparer, so
	// both the addendum and the enactment are the preparer's own role.
	plan := pdPrepareAndResolve(t, h, 0)
	preparerIdx := h.preparerIdxFor(plan.ID)
	demanderIdx := (preparerIdx + 1) % 3
	thirdIdx := (preparerIdx + 2) % 3
	preparerID := h.tg.Players[preparerIdx].ID

	pd := pdData(t, h, plan.ID)
	require.NotNil(t, pd.SignatoryID)
	require.Equal(t, preparerID, *pd.SignatoryID, "Monarch preparer is the signatory")

	pdDeclineRemaining(t, h, plan.ID)
	roll := pdCallRoll(t, h, plan.ID, preparerIdx)
	h.forceRoll(roll.ID, "make", roll.Difficulty)

	// A resolved, made demand hands perform_steps to the demander.
	h.seedMadeDemand(demanderIdx, plan.ID, game.DemandOptionWinners{
		game.DemandOptionPerformSteps: h.tg.Players[demanderIdx].ID,
	})

	addPath := "/api/plans/" + strconv.FormatInt(plan.ID, 10) + "/set-addendum"
	enactPath := "/api/plans/" + strconv.FormatInt(plan.ID, 10) + "/enact-law"

	// set-addendum: the preparer (signatory) is locked out; a bystander is still
	// rejected; the winner signs.
	code, body := h.post(preparerIdx, addPath, map[string]any{"connector": "and", "addendum": "exempting grain"})
	require.Equalf(t, http.StatusForbidden, code, "preparer locked out of set-addendum: %v", body)
	code, _ = h.post(thirdIdx, addPath, map[string]any{"connector": "and", "addendum": "meddling"})
	require.Equal(t, http.StatusForbidden, code, "a bystander cannot sign")
	code, body = h.post(demanderIdx, addPath, map[string]any{"connector": "and", "addendum": "exempting grain"})
	require.Equalf(t, http.StatusOK, code, "winner drives set-addendum: %v", body)

	// enact-law: the preparer is locked out; the winner enacts.
	assetsBefore := pdResourceCount(t, h)
	code, body = h.post(preparerIdx, enactPath, map[string]any{
		"resource_name": "The Royal Granary", "resource_marginalia": []string{"a trait"},
	})
	require.Equalf(t, http.StatusForbidden, code, "preparer locked out of enact-law: %v", body)
	code, body = h.post(demanderIdx, enactPath, map[string]any{
		"resource_name": "The Royal Granary", "resource_marginalia": []string{"a trait"},
	})
	require.Equalf(t, http.StatusOK, code, "winner drives enact-law: %v", body)

	resolved, err := h.q.GetPlanByID(ctx, plan.ID)
	require.NoError(t, err)
	assert.Equal(t, model.PlanResolved, resolved.Status, "enact-law auto-resolves the plan")
	require.Equal(t, assetsBefore+1, pdResourceCount(t, h), "a made decree still creates the resource")

	pd = pdData(t, h, plan.ID)
	require.NotNil(t, pd.ResourceAssetID)
	res, err := h.q.GetAssetByID(ctx, *pd.ResourceAssetID)
	require.NoError(t, err)
	assert.Equal(t, preparerID, res.OwnerID, "the resource is the preparer's spoils (no keep_assets demand)")
}

// TestProposeDecree_PerformStepsSkipsThirdPartyRoles proves the winner drives
// only the PREPARER's role, never a third party's: on a marred decree with a
// higher-power signatory, the winner enacts the law (the preparer's terminal
// step) but cannot amend (the council amenders' role) nor sign (the third-party
// signatory's addendum) — those third parties act as themselves.
func TestProposeDecree_PerformStepsSkipsThirdPartyRoles(t *testing.T) {
	h := newPlanLifecycle(t, 4)
	ctx := context.Background()

	// Preparer = players[2] (power rank 3): players[0] (r1) and players[1] (r2)
	// outrank them and are auto-seated; the signatory (highest power) is a THIRD
	// PARTY. Amenders (lowest power first) = players[1] then players[0].
	plan := pdPrepareAndResolve(t, h, 2)
	preparerIdx := h.preparerIdxFor(plan.ID)
	demanderIdx := 3 // lowest power → eligible joiner who declines; not a council role

	pd := pdData(t, h, plan.ID)
	require.NotNil(t, pd.SignatoryID)
	sigIdx := pdPlayerIdx(t, h, *pd.SignatoryID)
	require.NotEqual(t, preparerIdx, sigIdx, "signatory is a higher-power third party")

	pdDeclineRemaining(t, h, plan.ID)
	roll := pdCallRoll(t, h, plan.ID, sigIdx)
	h.forceRoll(roll.ID, "mar", roll.Difficulty-1)

	// A resolved, made demand hands perform_steps to players[3].
	h.seedMadeDemand(demanderIdx, plan.ID, game.DemandOptionWinners{
		game.DemandOptionPerformSteps: h.tg.Players[demanderIdx].ID,
	})

	amendPath := "/api/plans/" + strconv.FormatInt(plan.ID, 10) + "/amend-decree"
	addPath := "/api/plans/" + strconv.FormatInt(plan.ID, 10) + "/set-addendum"
	enactPath := "/api/plans/" + strconv.FormatInt(plan.ID, 10) + "/enact-law"

	// amend-decree is the council amenders' role: the winner does not inherit it.
	pd = pdData(t, h, plan.ID)
	require.NotEqual(t, h.tg.Players[demanderIdx].ID, pd.NextAmender(), "winner is not an amender")
	code, _ := h.post(demanderIdx, amendPath, map[string]any{"text": "the winner tries to amend"})
	require.Equal(t, http.StatusConflict, code, "the winner cannot amend (a third-party role)")

	// The real amenders take their turns (third-party roles work as themselves).
	for {
		pd = pdData(t, h, plan.ID)
		next := pd.NextAmender()
		if next == 0 {
			break
		}
		idx := pdPlayerIdx(t, h, next)
		code, body := h.post(idx, amendPath, map[string]any{"text": "amended by council"})
		require.Equalf(t, http.StatusOK, code, "amender %d amends: %v", idx, body)
	}

	// set-addendum is the SIGNATORY's role — a third party here — so the winner
	// cannot sign; only the signatory may.
	code, _ = h.post(demanderIdx, addPath, map[string]any{"connector": "and", "addendum": "so be it"})
	require.Equal(t, http.StatusForbidden, code, "the winner cannot sign a third-party signatory's addendum")
	code, body := h.post(sigIdx, addPath, map[string]any{"connector": "and", "addendum": "so be it"})
	require.Equalf(t, http.StatusOK, code, "the third-party signatory signs as themselves: %v", body)

	// enact-law IS the preparer's role: the preparer is locked out; the winner enacts.
	code, body = h.post(preparerIdx, enactPath, map[string]any{"resource_name": ""})
	require.Equalf(t, http.StatusForbidden, code, "preparer locked out of enact-law: %v", body)
	code, body = h.post(demanderIdx, enactPath, map[string]any{"resource_name": ""})
	require.Equalf(t, http.StatusOK, code, "winner drives enact-law: %v", body)

	resolved, err := h.q.GetPlanByID(ctx, plan.ID)
	require.NoError(t, err)
	assert.Equal(t, model.PlanResolved, resolved.Status, "enact-law auto-resolves the marred decree")
}

// The signatory's addendum is required, on a make and on a mar: the book puts the
// law in force "after the signatory adds an addendum" (p.47; rulings, Propose
// Decree, owner 2026-11-26). A blank is refused with a 400, and refusing it
// changes nothing: no addendum is recorded and nothing is logged, so the
// signatory can still write one.
func TestProposeDecree_Addendum_BlankIsRefused(t *testing.T) {
	for _, outcome := range []string{makeOutcome, marOutcome} {
		t.Run(outcome, func(t *testing.T) {
			h := newPlanLifecycle(t, 3)
			ctx := context.Background()

			var plan dbgen.Plan
			var sigIdx int
			resource := "" // a make names the resource its law creates; a mar creates none
			if outcome == makeOutcome {
				// The Monarch prepares and signs; nobody outranks them.
				plan = pdPrepareAndResolve(t, h, 0)
				sigIdx = h.preparerIdxFor(plan.ID)
				resource = "Salt Tax"
				pdDeclineRemaining(t, h, plan.ID)
				roll := pdCallRoll(t, h, plan.ID, sigIdx)
				h.forceRoll(roll.ID, makeOutcome, roll.Difficulty)
			} else {
				plan = pdPrepareAndResolve(t, h, 2)
				pd := pdData(t, h, plan.ID)
				sigIdx = pdPlayerIdx(t, h, *pd.SignatoryID)
				roll := pdCallRoll(t, h, plan.ID, sigIdx)
				h.forceRoll(roll.ID, marOutcome, roll.Difficulty-1)
				for _, amenderID := range pdData(t, h, plan.ID).AmendmentOrder {
					code, body := h.post(pdPlayerIdx(t, h, amenderID), planPath(plan.ID, "skip-amend"), nil)
					require.Equalf(t, http.StatusOK, code, "skip-amend: %v", body)
				}
			}

			for name, req := range map[string]map[string]any{
				"blank":                  {"connector": "", "addendum": ""},
				"blank with a connector": {"connector": "and", "addendum": ""},
				"only spaces":            {"connector": "but", "addendum": "   \n "},
				"text with no connector": {"connector": "", "addendum": "salt is exempt"},
			} {
				code, body := h.post(sigIdx, planPath(plan.ID, "set-addendum"), req)
				assert.Equalf(t, http.StatusBadRequest, code, "%s must be refused: %v", name, body)
			}
			pd := pdData(t, h, plan.ID)
			assert.False(t, pd.AddendumPlaced, "a refused addendum places nothing")
			assert.False(
				t,
				anyContains(gamePostBodies(t, h), "placed the signatory's addendum"),
				"a refused addendum logs nothing",
			)

			// The step is still open: a real addendum goes through and the law is enacted with it.
			code, body := h.post(sigIdx, planPath(plan.ID, "set-addendum"),
				map[string]any{"connector": "but", "addendum": "salt is exempt"})
			require.Equalf(t, http.StatusOK, code, "a written addendum: %v", body)
			pdEnact(t, h, plan.ID, resource)
			laws, err := h.q.ListLaws(ctx, h.tg.Game.ID)
			require.NoError(t, err)
			require.NotEmpty(t, laws)
			require.NotNil(t, laws[len(laws)-1].Addendum)
			assert.Equal(t, "but salt is exempt", *laws[len(laws)-1].Addendum)
		})
	}
}

// A mar's amendments rewrite law_text; debate_text keeps the words from before the roll.
func TestProposeDecree_DebateTextSurvivesTheAmendments(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan := pdPrepareAndResolve(t, h, 2) // two amenders
	stated := pdData(t, h, plan.ID).LawText
	require.NotEmpty(t, stated)
	require.Equal(t, stated, pdData(t, h, plan.ID).DebateText)

	amendAll(t, h, plan.ID)

	pd := pdData(t, h, plan.ID)
	assert.NotEqual(t, stated, pd.LawText)
	assert.Equal(t, stated, pd.DebateText)
}

// A debate opened before debate_text was kept has none, and nothing invents one:
// its words are law_text until someone amends it (DebateText's comment).
func TestProposeDecree_ADebateOpenedBeforeTheCopyHasNone(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	ctx := context.Background()
	plan := pdPrepareAndResolve(t, h, 2)
	// As the old server saved it.
	row, err := h.q.GetPlanByID(ctx, plan.ID)
	require.NoError(t, err)
	rd := loadResolutionData(row.ResolutionData)
	rd.EnsureProposeDecree().DebateText = ""
	require.NoError(t, saveResolutionData(ctx, h.q, plan.ID, rd))

	amendAll(t, h, plan.ID)

	pd := pdData(t, h, plan.ID)
	assert.Empty(t, pd.DebateText)
	assert.NotEmpty(t, pd.AmendedBy, "so law_text is no longer the stated words")
}

// amendAll calls a decree's roll, mars it and has every amender rewrite the law.
func amendAll(t *testing.T, h *planLifecycle, planID int64) {
	t.Helper()
	sig := pdData(t, h, planID)
	roll := pdCallRoll(t, h, planID, pdPlayerIdx(t, h, *sig.SignatoryID))
	h.forceRoll(roll.ID, "mar", roll.Difficulty-1)
	for i, amender := range pdData(t, h, planID).AmendmentOrder {
		code, body := h.post(pdPlayerIdx(t, h, amender), "/api/plans/"+strconv.FormatInt(planID, 10)+"/amend-decree",
			map[string]any{"text": "Amended body v" + strconv.Itoa(i+1)})
		require.Equalf(t, http.StatusOK, code, "amend: %v", body)
	}
}
