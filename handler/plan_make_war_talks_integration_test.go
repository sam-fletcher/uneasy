//go:build integration

package handler

// plan_make_war_talks_integration_test.go: a war's peace talks, the first offer, one
// answer each, one final offer, and what an agreed peace carries out (RULINGS, Make War,
// "Peace is one price per player, agreed in at most two rounds"). The one-move and
// two-at-once cases are in war_one_move_integration_test.go.

import (
	"context"
	"encoding/json"
	"net/http"
	"slices"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
	"uneasy/game"
	"uneasy/model"
)

// talks is a war of three on the row where its first cost of battle is due: the declarer
// (who proposes), their ally and one enemy, each with a peer that has a marginalia.
type talks struct {
	t                    *testing.T
	h                    *planLifecycle
	planID               int64
	prep, enemy, ally    int
	war                  dbgen.War
	warRow               int16
	prepM, enemyM, allyM int64 // a marginalia id on each one's peer
}

func newTalks(t *testing.T) talks {
	t.Helper()
	ctx := context.Background()
	h := newPlanLifecycle(t, 5)
	planID, prep, enemy, warRow := seedActiveWar(t, h)
	ally := (prep + 2) % 5
	war, err := h.q.GetWarByOriginPlan(ctx, planID)
	require.NoError(t, err)
	require.NoError(t, h.q.AddWarParticipant(ctx, dbgen.AddWarParticipantParams{
		WarID: war.ID, PlayerID: h.tg.Players[ally].ID, Side: game.WarSideDeclarer, JoinedAtRow: warRow,
	}))
	h.jumpToRow(warRow + 1)
	k := talks{t: t, h: h, planID: planID, prep: prep, enemy: enemy, ally: ally, war: war, warRow: warRow}
	_, k.prepM = h.seedPeerWithMarginalia(prep, "Granary")
	_, k.enemyM = h.seedPeerWithMarginalia(enemy, "Mill")
	_, k.allyM = h.seedPeerWithMarginalia(ally, "Ferry")
	return k
}

func (k talks) id(idx int) int64 { return k.h.tg.Players[idx].ID }

// breaks is the price that tears these marginalia, all on player idx's assets.
func breaks(t *testing.T, h *planLifecycle, idx int, margIDs ...int64) []game.PeacePrice {
	t.Helper()
	price := game.PeacePrice{PlayerID: h.tg.Players[idx].ID, Kind: game.PeacePriceBreak}
	for _, id := range margIDs {
		m, err := h.q.GetMarginaliaByID(context.Background(), id)
		require.NoError(t, err)
		price.Breaks = append(price.Breaks, game.PeaceBreak{AssetID: m.AssetID, MarginaliaID: id})
	}
	return []game.PeacePrice{price}
}

func gives(h *planLifecycle, from int, assetID int64, to int) game.PeacePrice {
	return game.PeacePrice{
		PlayerID: h.tg.Players[from].ID, Kind: game.PeacePriceGive, AssetID: assetID, ToPlayerID: h.tg.Players[to].ID,
	}
}

func answerBody(proposalID int64, offer int, answer string, prices []game.PeacePrice) map[string]any {
	return map[string]any{"proposal_id": proposalID, "offer": offer, "answer": answer, "prices": prices}
}

func finalBody(proposalID int64, terms string, prices []game.PeacePrice) map[string]any {
	return map[string]any{"proposal_id": proposalID, "terms": terms, "prices": prices}
}

func answerPeace(
	t *testing.T, h *planLifecycle, planID int64, idx int, proposalID int64, offer int, answer string,
	prices []game.PeacePrice,
) {
	t.Helper()
	code, body := h.post(idx, warRoute(planID, "answer-peace"), answerBody(proposalID, offer, answer, prices))
	require.Equalf(t, http.StatusOK, code, "answer-peace: %v", body)
}

func (k talks) propose(terms string, prices []game.PeacePrice) int64 {
	k.t.Helper()
	code, body := k.h.post(k.prep, warRoute(k.planID, "propose-peace"),
		map[string]any{"terms": terms, "prices": prices})
	require.Equalf(k.t, http.StatusOK, code, "propose-peace: %v", body)
	return int64(body["proposal_id"].(float64))
}

func (k talks) answer(idx int, id int64, offer int, answer string, prices []game.PeacePrice) {
	k.t.Helper()
	answerPeace(k.t, k.h, k.planID, idx, id, offer, answer, prices)
}

func (k talks) final(id int64, terms string, prices []game.PeacePrice) {
	k.t.Helper()
	code, body := k.h.post(k.prep, warRoute(k.planID, "final-peace"), finalBody(id, terms, prices))
	require.Equalf(k.t, http.StatusOK, code, "final-peace: %v", body)
}

// refused sends a move that must be refused with want and words, and changes nothing.
func (k talks) refused(idx int, path string, body any, want int, words string) {
	k.t.Helper()
	before := warBoard(k.t, k.h)
	code, out := k.h.post(idx, warRoute(k.planID, path), body)
	require.Equalf(k.t, want, code, "%s: %v", path, out)
	assert.Contains(k.t, out["error"], words)
	require.JSONEqf(k.t, before, warBoard(k.t, k.h), "%s was refused, so nothing changed", path)
}

// state is the war as every page reads it.
func (k talks) state() WarStateResponse {
	k.t.Helper()
	s, err := warState(context.Background(), k.h.q, k.war)
	require.NoError(k.t, err)
	return s
}

func (k talks) torn(margID int64) bool {
	k.t.Helper()
	m, err := k.h.q.GetMarginaliaByID(context.Background(), margID)
	require.NoError(k.t, err)
	return m.IsTorn
}

func (k talks) warStatus() string {
	k.t.Helper()
	w, err := k.h.q.GetWarByOriginPlan(context.Background(), k.planID)
	require.NoError(k.t, err)
	return w.Status
}

// waits asserts who the talks wait on, in the row state and in the war's view.
func (k talks) waits(msg string, idxs ...int) {
	k.t.Helper()
	want := make([]int64, len(idxs))
	for i, idx := range idxs {
		want[i] = k.id(idx)
	}
	k.h.assertWaitees(msg, model.RowStateAwaitBattleCost, want...)
	assert.ElementsMatchf(k.t, want, k.state().OpenProposal.WaitingOn, "%s: the war view's waiting_on", msg)
}

// ── Two rounds ───────────────────────────────────────────────────────────────

func TestPeaceTalks_EveryoneAnswersThenTheProposerMakesOneFinalOffer(t *testing.T) {
	k := newTalks(t)
	first := breaks(t, k.h, k.enemy, k.enemyM)
	id := k.propose("Old borders.", first)
	k.waits("the first offer", k.enemy, k.ally)
	k.refused(k.prep, "final-peace", finalBody(id, "Old borders.", first),
		http.StatusConflict, "the final offer comes once they have")
	k.refused(k.enemy, "answer-peace", answerBody(id, 2, "accept", nil),
		http.StatusConflict, "no final offer has been made yet")

	suggestion := breaks(t, k.h, k.ally, k.allyM)
	lines := len(warSystemPosts(t, k.h.q, k.h.tg.Game.ID))
	k.answer(k.enemy, id, 1, "changes", suggestion)
	k.waits("one answered", k.ally)
	// The same answer again is nothing; another is refused, since a player has one.
	k.answer(k.enemy, id, 1, "changes", suggestion)
	k.refused(k.enemy, "answer-peace", answerBody(id, 1, "accept", nil),
		http.StatusConflict, "already answered")
	k.answer(k.ally, id, 1, "accept", nil)
	k.answer(k.ally, id, 1, "accept", nil)
	k.waits("all in: the proposer", k.prep)
	assert.Len(t, warSystemPosts(t, k.h.q, k.h.tg.Game.ID), lines, "answers post no line")

	open := k.state().OpenProposal
	assert.Equal(t, game.PeaceStepRevising, open.Step)
	assert.Equal(t, 1, open.Offer)
	require.Len(t, open.Answers, 2, "every player's answer is on show")
	for _, a := range open.Answers {
		if a.PlayerID == k.id(k.enemy) {
			assert.Equal(t, "changes", a.Kind)
			assert.Equal(t, suggestion, a.Prices)
		} else {
			assert.Equal(t, first, a.Prices, "an accept stands for the offer's own prices")
		}
	}

	k.refused(k.enemy, "final-peace", finalBody(id, "Old borders.", suggestion),
		http.StatusForbidden, "only the player who proposed")
	// The enemy's own suggestion, words unchanged: they have already said yes.
	k.final(id, "Old borders.", suggestion)
	k.waits("the final offer: only whoever hasn't agreed to it", k.ally)
	k.final(id, "Old borders.", suggestion) // a second tap
	k.refused(k.prep, "final-peace", finalBody(id, "New borders.", suggestion),
		http.StatusConflict, "can't be changed")
	k.refused(k.ally, "answer-peace", answerBody(id, 1, "accept", nil),
		http.StatusConflict, "reload")
	k.refused(k.ally, "answer-peace", answerBody(id, 2, "changes", first),
		http.StatusConflict, "accept")

	open = k.state().OpenProposal
	assert.Equal(t, game.PeaceStepFinal, open.Step)
	assert.Equal(t, 2, open.Offer)
	assert.Equal(t, first, open.First.Prices, "both offers stay readable")
	require.NotNil(t, open.Final)
	assert.Equal(t, suggestion, open.Final.Prices)

	k.answer(k.ally, id, 2, "accept", nil)
	require.Equal(t, "ended", k.warStatus())
	assert.True(t, k.torn(k.allyM), "the final offer's break is carried out")
	assert.False(t, k.torn(k.enemyM), "the first offer's is not")
	assert.Equal(t, 1, warLines(t, k.h, "war is over"))
	treaties := treatiesFor(t, k.h, k.prep)
	require.Len(t, treaties, 1)
	assert.Equal(t, "Old borders.", treaties[0]["terms"])
}

func TestPeaceTalks_NewWordsNeedEveryonesYesAgain(t *testing.T) {
	k := newTalks(t)
	id := k.propose("Old borders.", nil)
	k.answer(k.enemy, id, 1, "accept", nil)
	k.answer(k.ally, id, 1, "changes", breaks(t, k.h, k.prep, k.prepM))
	k.final(id, "New borders.", nil) // the same prices as first, other words
	k.waits("the words changed", k.enemy, k.ally)
	k.answer(k.enemy, id, 2, "accept", nil)
	k.answer(k.ally, id, 2, "accept", nil)
	require.Equal(t, "ended", k.warStatus())
	treaties := treatiesFor(t, k.h, k.prep)
	require.Len(t, treaties, 1)
	assert.Equal(t, "New borders.", treaties[0]["terms"], "the treaty quotes the words agreed")
}

func TestPeaceTalks_AFinalEveryoneAskedForIsPeaceAtOnce(t *testing.T) {
	k := newTalks(t)
	id := k.propose("Old borders.", nil)
	suggestion := breaks(t, k.h, k.prep, k.prepM)
	k.answer(k.enemy, id, 1, "changes", suggestion)
	k.answer(k.ally, id, 1, "changes", suggestion)
	require.Equal(t, "active", k.warStatus())
	k.final(id, "Old borders.", suggestion)
	require.Equal(t, "ended", k.warStatus())
	assert.True(t, k.torn(k.prepM))
	k.final(id, "Old borders.", suggestion) // the second tap of the one that made peace
}

// A suggestion that is the offer itself is an accept.
func TestPeaceTalks_SuggestingTheOfferIsAcceptingIt(t *testing.T) {
	k := newTalks(t)
	offer := breaks(t, k.h, k.enemy, k.enemyM)
	id := k.propose("Old borders.", offer)
	k.answer(k.enemy, id, 1, "changes", offer)
	k.answer(k.ally, id, 1, "accept", nil)
	require.Equal(t, "ended", k.warStatus())
}

// ── Refusals and withdrawals ─────────────────────────────────────────────────

func TestPeaceTalks_ARefusalEndsThemAndBarsTheProposerForTheRow(t *testing.T) {
	k := newTalks(t)
	offer := breaks(t, k.h, k.enemy, k.enemyM)
	id := k.propose("Old borders.", offer)
	k.answer(k.ally, id, 1, "accept", nil)
	k.answer(k.enemy, id, 1, "refuse", nil)

	assert.Equal(t, 1, warLines(t, k.h, "refused"))
	assert.Equal(t, 1, warLines(t, k.h, "would have torn"),
		"the refusal's line says what each would have paid: %v", warSystemPosts(t, k.h.q, k.h.tg.Game.ID))
	assert.False(t, k.torn(k.enemyM))
	require.Equal(t, "active", k.warStatus())
	assert.Equal(t, []int64{k.id(k.prep)}, k.state().PeaceBarred)
	k.refused(k.prep, "propose-peace", map[string]any{"terms": "Again."},
		http.StatusConflict, "on a later row")

	k.h.jumpToRow(k.warRow + 2)
	assert.Empty(t, k.state().PeaceBarred)
	k.propose("Again.", nil)
}

// A refusal bars its proposer from offering again in that war, not in another
// (the coordinator's reading of the ruling, not the owner's words).
func TestPeaceTalks_TheBarIsPerWar(t *testing.T) {
	k := newTalks(t)
	originB, _ := addWar(t, k.h, k.warRow, []int{k.prep}, []int{(k.prep + 3) % 5})
	id := k.propose("Old borders.", nil)
	k.answer(k.enemy, id, 1, "refuse", nil)

	// The older war pays first; then the younger one's turn is the same player's.
	for range 8 {
		owed, err := mwOutstandingCostsForGame(context.Background(), k.h.q, k.h.tg.Game.ID, k.warRow+1)
		require.NoError(t, err)
		if len(owed[k.war.ID]) == 0 {
			break
		}
		next := owed[k.war.ID][0]
		idx := pdPlayerIdx(t, k.h, next.PayerID)
		_, marg := k.h.seedPeerWithMarginalia(idx, "Payment")
		code, body := k.h.payCost(idx, k.planID, breakPay(next.OpponentID, marg))
		require.Equalf(t, http.StatusOK, code, "pay: %v", body)
	}
	code, body := k.h.post(k.prep, warRoute(originB, "propose-peace"), map[string]any{"terms": "A truce."})
	require.Equalf(t, http.StatusOK, code, "offer in the other war: %v", body)
}

func TestPeaceTalks_WithdrawingBarsTheProposerToo(t *testing.T) {
	k := newTalks(t)
	id := k.propose("Old borders.", nil)
	code, body := withdrawPeace(k.h, k.prep, k.planID, id)
	require.Equalf(t, http.StatusOK, code, "withdraw: %v", body)
	k.refused(k.prep, "propose-peace", map[string]any{"terms": "Again."}, http.StatusConflict, "on a later row")
	// The same answer, sent to terms that are gone.
	k.refused(k.enemy, "answer-peace", answerBody(id, 1, "accept", nil), http.StatusConflict, "already resolved")
}

// ── What an offer may ask ────────────────────────────────────────────────────

func TestPeaceTalks_APriceThatCantBeAskedIsRefused(t *testing.T) {
	k := newTalks(t)
	ctx := context.Background()
	outsider := (k.prep + 3) % 5
	enemyAsset := breaks(t, k.h, k.enemy, k.enemyM)[0].Breaks[0].AssetID
	price := func(idx int, kind string) game.PeacePrice {
		return game.PeacePrice{PlayerID: k.id(idx), Kind: kind}
	}
	unnamed := price(k.enemy, game.PeacePriceBreak)
	unnamed.Breaks = []game.PeaceBreak{{AssetID: enemyAsset}}
	notTheirs := price(k.ally, game.PeacePriceBreak)
	notTheirs.Breaks = breaks(t, k.h, k.enemy, k.enemyM)[0].Breaks
	blank := k.h.seedPeer(k.enemy, "Blank")
	blankBreak := price(k.enemy, game.PeacePriceBreak)
	blankBreak.Breaks = []game.PeaceBreak{{AssetID: blank}}
	_, tornM := k.h.seedPeerWithMarginalia(k.enemy, "Scarred")
	_, err := k.h.pool.Exec(ctx, `UPDATE marginalia SET is_torn = TRUE WHERE id = $1`, tornM)
	require.NoError(t, err)
	_, outsiderM := k.h.seedPeerWithMarginalia(outsider, "Elsewhere")

	cases := []struct {
		name   string
		prices []game.PeacePrice
		code   int
		words  string
	}{
		{"leverage", []game.PeacePrice{price(k.enemy, game.PeacePriceLeverage)}, 409, "leverage"},
		{"unnamed marginalia", []game.PeacePrice{unnamed}, 409, "name the marginalia"},
		{"a blank asset", []game.PeacePrice{blankBreak}, 409, "name the marginalia"},
		{"no asset named", []game.PeacePrice{price(k.enemy, game.PeacePriceBreak)}, 400, "at least one"},
		{"someone else's asset", []game.PeacePrice{notTheirs}, 409, "their own assets"},
		{"a torn marginalia", breaks(t, k.h, k.enemy, tornM), 409, "torn"},
		{"an outsider pays", breaks(t, k.h, outsider, outsiderM), 409, "still fighting"},
		{"a gift to an outsider", []game.PeacePrice{gives(k.h, k.enemy, enemyAsset, outsider)}, 409, "still fighting"},
		{"a gift to oneself", []game.PeacePrice{gives(k.h, k.enemy, enemyAsset, k.enemy)}, 409, "still fighting"},
		{"two prices for one player",
			[]game.PeacePrice{price(k.enemy, game.PeacePriceNothing), gives(k.h, k.enemy, enemyAsset, k.prep)},
			400, "one price"},
		{"an unknown kind", []game.PeacePrice{price(k.enemy, "gold")}, 400, "nothing, a break or a gift"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			k.refused(k.prep, "propose-peace", map[string]any{"terms": "Terms.", "prices": c.prices}, c.code, c.words)
		})
	}
	// A suggestion and a final offer are checked the same way.
	id := k.propose("Terms.", nil)
	k.refused(k.enemy, "answer-peace", answerBody(id, 1, "changes", []game.PeacePrice{unnamed}),
		http.StatusConflict, "name the marginalia")
	k.answer(k.enemy, id, 1, "accept", nil)
	k.answer(k.ally, id, 1, "changes", breaks(t, k.h, k.prep, k.prepM))
	k.refused(
		k.prep,
		"final-peace",
		finalBody(id, "Terms.", []game.PeacePrice{price(k.enemy, game.PeacePriceLeverage)}),
		http.StatusConflict,
		"leverage",
	)
}

// A screen that shows no prices can't accept an offer that has any.
func TestPeaceTalks_AVoteThatCantSeePricesAcceptsNone(t *testing.T) {
	k := newTalks(t)
	id := k.propose("Old borders.", breaks(t, k.h, k.enemy, k.enemyM))
	k.refused(k.enemy, "vote-peace", map[string]any{"proposal_id": id, "accepted": true},
		http.StatusConflict, "reload")
	votePeace(t, k.h, k.planID, k.enemy, id, false)
	require.Equal(t, 1, warLines(t, k.h, "refused"))
	require.Equal(t, 0, warLines(t, k.h, "final peace terms"), "the first offer is what fell")
}

// Once the final offer is sent, a screen that names no offer can still refuse it, and no
// other answer meant for the first counts. The line says it was the final one that fell.
func TestPeaceTalks_TheFinalCanBeRefusedByAScreenThatNamesNoOffer(t *testing.T) {
	k := newTalks(t)
	id := k.propose("Old borders.", nil)
	k.answer(k.enemy, id, 1, "changes", breaks(t, k.h, k.prep, k.prepM))
	k.answer(k.ally, id, 1, "accept", nil)
	k.final(id, "New borders.", nil)

	for _, accepted := range []map[string]any{
		{"proposal_id": id, "accepted": true},
		{"proposal_id": id, "accepted": false, "offer": 1},
	} {
		k.refused(k.ally, "vote-peace", accepted, http.StatusConflict, "reload")
	}
	// The ally accepted the first offer, and can't take that back from a second screen.
	k.refused(k.ally, "answer-peace", answerBody(id, 1, "refuse", nil), http.StatusConflict, "reload")

	votePeace(t, k.h, k.planID, k.ally, id, false)
	require.Nil(t, k.state().OpenProposal)
	require.Equal(t, 1, warLines(t, k.h, "final peace terms"))
}

// A price the board no longer allows refuses the yes that would have made peace, and
// changes nothing.
func TestPeaceTalks_APeaceThatCantBeCarriedOutIsRefusedWhole(t *testing.T) {
	k := newTalks(t)
	gift := breaks(t, k.h, k.enemy, k.enemyM)[0].Breaks[0].AssetID
	_, allyM := k.h.seedPeerWithMarginalia(k.ally, "Second")
	prices := append(breaks(t, k.h, k.ally, allyM), gives(k.h, k.enemy, gift, k.prep))
	id := k.propose("Old borders.", prices)
	k.answer(k.ally, id, 1, "accept", nil)
	require.NoError(t, k.h.q.DestroyAsset(context.Background(), gift))

	k.refused(k.enemy, "answer-peace", answerBody(id, 1, "accept", nil),
		http.StatusConflict, "can't be carried out")
	assert.False(t, k.torn(allyM), "nothing else is paid either")
	require.Equal(t, "active", k.warStatus())
}

// A promised asset stays put until the talks end, so none open while spoils are untaken.
func TestPeaceTalks_NoneOpenWhileSpoilsAreUntaken(t *testing.T) {
	k := newTalks(t)
	k.h.stripOwned(k.ally)
	_, marg := k.h.seedPeerWithMarginalia(k.ally, "Tribute")
	spare := k.h.seedPeer(k.ally, "The last thing they own")
	pinPowerRank(t, k.h, k.id(k.ally), 5)
	code, body := k.h.payCost(k.ally, k.planID, map[string]any{
		"opponent_id": k.id(k.enemy), "choice": "break_asset", "marginalia_id": marg, "surrender": true,
	})
	require.Equalf(t, http.StatusOK, code, "surrender: %v", body)
	pinPowerRank(t, k.h, k.id(k.prep), 5)
	k.refused(k.prep, "propose-peace", map[string]any{"terms": "A truce."},
		http.StatusConflict, "spoils of war are still to be taken")
	code, body = k.h.post(k.enemy, warRoute(k.planID, "take-surrender-asset"),
		map[string]any{"surrendered_id": k.id(k.ally), "asset_id": spare})
	require.Equalf(t, http.StatusOK, code, "take: %v", body)
	id := k.propose("A truce.", nil)
	k.waits("the surrendered player is no party to it", k.enemy)
	k.answer(k.enemy, id, 1, "accept", nil)
}

// While terms are open nothing can take a player out of the war, so the talks can't be
// left with nobody to answer: nobody in the war pays or surrenders, a younger war's
// payments wait on this one, and no spoils claim exists to take.
func TestPeaceTalks_NoSurrenderCanReachAWarInTalks(t *testing.T) {
	k := newTalks(t)
	foe := (k.prep + 3) % 5
	originB, _ := addWar(t, k.h, k.warRow, []int{k.prep, k.ally}, []int{foe})
	k.propose("Old borders.", nil)

	marg := map[int]int64{k.prep: k.prepM, k.enemy: k.enemyM, k.ally: k.allyM}
	_, marg[foe] = k.h.seedPeerWithMarginalia(foe, "Toll")
	try := func(idx int, planID int64, opponent int) {
		t.Helper()
		before := warBoard(t, k.h)
		pay := breakPay(k.id(opponent), marg[idx])
		pay["surrender"] = true
		code, body := k.h.payCost(idx, planID, pay)
		require.Equalf(t, http.StatusConflict, code, "surrender: %v", body)
		require.JSONEq(t, before, warBoard(t, k.h))
	}
	try(k.prep, k.planID, k.enemy)
	try(k.ally, k.planID, k.enemy)
	try(k.enemy, k.planID, k.prep)
	try(k.prep, originB, foe)
	try(k.ally, originB, foe)
	try(foe, originB, k.prep)
	claims, err := k.h.q.ListOpenSurrenderClaimsByGame(context.Background(), k.h.tg.Game.ID)
	require.NoError(t, err)
	assert.Empty(t, claims)
}

// ── Joiners ──────────────────────────────────────────────────────────────────

func TestPeaceTalks_AJoinerAnswersWhatStands(t *testing.T) {
	k := newTalks(t)
	joiner := (k.prep + 3) % 5
	_, pay := k.h.seedPeerWithMarginalia(joiner, "Joiner's peer")
	offer := breaks(t, k.h, k.enemy, k.enemyM)
	id := k.propose("Old borders.", offer)
	k.answer(k.enemy, id, 1, "accept", nil)
	k.answer(k.ally, id, 1, "changes", breaks(t, k.h, k.prep, k.prepM))
	code, body := k.h.post(joiner, warRoute(k.planID, "join-war"),
		joinBody(game.WarSideDeclarer, breakPay(k.id(k.enemy), pay)))
	require.Equalf(t, http.StatusOK, code, "join: %v", body)

	// Joined with everyone else in: the first offer has closed to them, the final is theirs.
	k.refused(joiner, "answer-peace", answerBody(id, 1, "accept", nil),
		http.StatusConflict, "final offer")
	k.final(id, "Old borders.", offer)
	// The enemy's yes still matches, with a newcomer who pays nothing; the joiner is asked.
	k.waits("the final offer", k.ally, joiner)
}

func TestPeaceTalks_AJoinerCanAnswerTheFirstOffer(t *testing.T) {
	k := newTalks(t)
	joiner := (k.prep + 3) % 5
	_, pay := k.h.seedPeerWithMarginalia(joiner, "Joiner's peer")
	id := k.propose("Old borders.", nil)
	k.answer(k.enemy, id, 1, "accept", nil)
	code, body := k.h.post(joiner, warRoute(k.planID, "join-war"),
		joinBody(game.WarSideDeclarer, breakPay(k.id(k.enemy), pay)))
	require.Equalf(t, http.StatusOK, code, "join: %v", body)
	k.waits("the newcomer has an answer to give", k.ally, joiner)
	k.answer(k.ally, id, 1, "accept", nil)
	k.answer(joiner, id, 1, "accept", nil)
	require.Equal(t, "ended", k.warStatus())
}

// A yes cast before answers were kept has only its vote. The final offer rebuilds the
// votes from the answers, and must count it as an accept of the first offer.
func TestPeaceTalks_AnOldYesVoteStillCountsAtTheFinal(t *testing.T) {
	k := newTalks(t)
	id := k.propose("Old borders.", nil)
	require.NoError(t, k.h.q.UpsertPeaceVote(context.Background(), dbgen.UpsertPeaceVoteParams{
		ProposalID: id, PlayerID: k.id(k.ally), Accepted: true,
	}))
	k.answer(k.enemy, id, 1, "changes", breaks(t, k.h, k.prep, k.prepM))
	k.final(id, "Old borders.", nil)
	k.waits("the ally accepted this already", k.enemy)
}

// ── Carrying it out ──────────────────────────────────────────────────────────

// Everything a peace asks is worked out before anything moves, and only then is anyone
// looked at for having nothing: two players who give each other their only assets keep
// their place in their other war, whichever of them is paid first.
func TestPeaceTalks_GiftsAreExchangedBeforeAnyoneIsLeftWithNothing(t *testing.T) {
	for _, order := range []string{"enemy gives first", "ally gives first"} {
		t.Run(order, func(t *testing.T) {
			k := newTalks(t)
			ctx := context.Background()
			x, y := k.enemy, k.ally
			if (k.id(x) > k.id(y)) == (order == "enemy gives first") {
				x, y = y, x
			}
			_, warB := addWar(t, k.h, k.warRow, []int{k.enemy, k.ally}, []int{(k.prep + 3) % 5})
			k.h.stripOwned(x)
			k.h.stripOwned(y)
			xs, ys := k.h.seedPeer(x, "Heirloom"), k.h.seedPeer(y, "Charter")
			id := k.propose("Exchange.", []game.PeacePrice{gives(k.h, x, xs, y), gives(k.h, y, ys, x)})
			k.answer(k.ally, id, 1, "accept", nil)
			k.answer(k.enemy, id, 1, "accept", nil)
			require.Equal(t, "ended", k.warStatus())

			for asset, owner := range map[int64]int{xs: y, ys: x} {
				a, err := k.h.q.GetAssetByID(ctx, asset)
				require.NoError(t, err)
				assert.Equal(t, k.id(owner), a.OwnerID)
			}
			for _, idx := range []int{x, y} {
				requireInWar(t, k.h, warB.ID, idx, true)
			}
		})
	}
}

// A player the peace leaves with nothing is taken out of their other wars.
func TestPeaceTalks_APlayerLeftWithNothingSurrendersTheirOtherWars(t *testing.T) {
	k := newTalks(t)
	_, warB := addWar(t, k.h, k.warRow, []int{k.enemy}, []int{(k.prep + 3) % 5})
	k.h.stripOwned(k.enemy)
	last := k.h.seedPeer(k.enemy, "The last thing they own")
	id := k.propose("Tribute.", []game.PeacePrice{gives(k.h, k.enemy, last, k.prep)})
	k.answer(k.ally, id, 1, "accept", nil)
	k.answer(k.enemy, id, 1, "accept", nil)
	requireInWar(t, k.h, warB.ID, k.enemy, false)
	// Their other war had nobody else on their side, so it ended too, by surrender.
	assert.Equal(t, 1, warLines(t, k.h, "agreed to peace terms"), "%v", warSystemPosts(t, k.h.q, k.h.tg.Game.ID))
}

// What a peace asks is done as anywhere else: the payer is the one breaking, so only they
// read what the break uncovers; a last marginalia destroys its asset; a gift hands over
// the secrets; and each posts its own line and sends its own events.
func TestPeaceTalks_WhatIsPaidIsDoneAsAnywhereElse(t *testing.T) {
	k := newTalks(t)
	ctx := context.Background()
	assetOf := func(margID int64) int64 {
		m, err := k.h.q.GetMarginaliaByID(ctx, margID)
		require.NoError(t, err)
		return m.AssetID
	}
	author := (k.prep + 3) % 5
	kept, lost, given := assetOf(k.prepM), assetOf(k.allyM), assetOf(k.enemyM)
	_, err := k.h.q.CreateMarginalia(ctx, dbgen.CreateMarginaliaParams{AssetID: kept, Position: 2, Text: "another"})
	require.NoError(t, err)
	keptSecret := k.h.seedSecret(kept, author, "under the granary")
	lostSecret := k.h.seedSecret(lost, author, "under the ferry")
	givenSecret := k.h.seedSecret(given, author, "under the mill")
	// What they give is their main character, whose seat it is until it changes hands.
	require.NoError(t, k.h.q.ClearMainCharacter(ctx, dbgen.ClearMainCharacterParams{
		OwnerID: k.id(k.enemy), GameID: k.h.tg.Game.ID,
	}))
	require.NoError(t, k.h.q.SetMainCharacter(ctx, dbgen.SetMainCharacterParams{ID: given, IsMainCharacter: true}))

	prices := slices.Concat(breaks(t, k.h, k.prep, k.prepM), breaks(t, k.h, k.ally, k.allyM),
		[]game.PeacePrice{gives(k.h, k.enemy, given, k.prep)})
	id := k.propose("Old borders.", prices)
	k.answer(k.ally, id, 1, "accept", nil)
	listen := k.h.watch(k.ally)
	k.answer(k.enemy, id, 1, "accept", nil)
	require.Equal(t, "ended", k.warStatus())

	// The board.
	for marg, payer := range map[int64]int{k.prepM: k.prep, k.allyM: k.ally} {
		m, err := k.h.q.GetMarginaliaByID(ctx, marg)
		require.NoError(t, err)
		require.True(t, m.IsTorn)
		require.NotNil(t, m.TornByID)
		assert.Equal(t, k.id(payer), *m.TornByID, "the payer tore it")
	}
	for asset, destroyed := range map[int64]bool{kept: false, lost: true, given: false} {
		a, err := k.h.q.GetAssetByID(ctx, asset)
		require.NoError(t, err)
		assert.Equalf(t, destroyed, a.IsDestroyed, "asset %d destroyed", asset)
	}
	reads := func(asset, secret int64, idx int) bool {
		visible, err := k.h.q.ListVisibleSecrets(ctx, dbgen.ListVisibleSecretsParams{
			AssetID: asset, PlayerID: k.id(idx),
		})
		require.NoError(t, err)
		return slices.ContainsFunc(visible, func(s dbgen.ListVisibleSecretsRow) bool { return s.ID == secret })
	}
	k.h.assertSecretVisible("the payer who tore it", kept, keptSecret, k.prep)
	k.h.assertSecretVisible("the payer who tore it", lost, lostSecret, k.ally)
	k.h.assertSecretVisible("its new owner", given, givenSecret, k.prep)
	for _, other := range []int{k.enemy, k.ally} {
		assert.Falsef(t, reads(kept, keptSecret, other), "player %d learns nothing from another's tear", other)
	}
	for _, other := range []int{k.enemy, k.prep} {
		assert.Falsef(t, reads(lost, lostSecret, other), "player %d learns nothing from another's tear", other)
	}

	// The log.
	posts, err := k.h.q.ListGamePosts(ctx, k.h.tg.Game.ID)
	require.NoError(t, err)
	lines, data := map[string][]string{}, map[string][]byte{}
	for _, p := range posts {
		if p.SystemCode != nil {
			lines[*p.SystemCode] = append(lines[*p.SystemCode], p.Body)
			data[*p.SystemCode] = p.SystemData
		}
		assert.NotContains(t, p.Body, "under the", "no line says a secret")
	}
	name := func(idx int) string { return playerDisplayName(ctx, k.h.q, k.id(idx)) }
	require.Len(t, lines["marginalia.torn"], 2, "a line for each tear")
	for _, payer := range []int{k.prep, k.ally} {
		assert.Truef(t, slices.ContainsFunc(lines["marginalia.torn"], func(l string) bool {
			return strings.HasPrefix(l, name(payer)+" tore their own marginalia")
		}), "%s tore their own: %v", name(payer), lines["marginalia.torn"])
	}
	require.Len(t, lines["asset.taken"], 1, "a line for the gift")
	gift, err := k.h.q.GetAssetByID(ctx, given)
	require.NoError(t, err)
	assert.Equal(t,
		name(k.enemy)+" gave **"+gift.Name+"** to "+name(k.prep)+". That was "+name(k.enemy)+"'s main character.",
		lines["asset.taken"][0], "the giver is who did it, and whose main character it was")
	var moved struct {
		Old int64 `json:"old_owner_id"`
		New int64 `json:"new_owner_id"`
	}
	require.NoError(t, json.Unmarshal(data["asset.taken"], &moved))
	assert.Equal(t, [2]int64{k.id(k.enemy), k.id(k.prep)}, [2]int64{moved.Old, moved.New}, "who it left and who has it")
	assert.Len(t, lines["asset.destroyed"], 1, "a line for the asset destroyed")

	// What an open page is sent.
	sent := map[string][]map[string]any{}
	for _, frame := range listen() {
		var msg struct {
			Type    string         `json:"type"`
			Payload map[string]any `json:"payload"`
		}
		require.NoError(t, json.Unmarshal([]byte(frame), &msg))
		sent[msg.Type] = append(sent[msg.Type], msg.Payload)
	}
	pairs := func(event, player string) map[[2]int64]bool {
		out := map[[2]int64]bool{}
		for _, p := range sent[event] {
			asset, _ := p["asset_id"].(float64)
			who, _ := p[player].(float64)
			out[[2]int64{int64(asset), int64(who)}] = true
		}
		return out
	}
	assert.Equal(t, map[[2]int64]bool{{kept, k.id(k.prep)}: true, {lost, k.id(k.ally)}: true},
		pairs(model.EventMarginaliaTorn, "torn_by_id"), "a tear's event each")
	assert.Equal(t, map[[2]int64]bool{
		{kept, k.id(k.prep)}: true, {lost, k.id(k.ally)}: true, {given, k.id(k.prep)}: true,
	}, pairs(model.EventSecretVisibilityGrant, "player_id"), "who may now read what")
	require.Len(t, sent[model.EventAssetTaken], 1)
	assert.EqualValues(t, k.id(k.prep), sent[model.EventAssetTaken][0]["new_owner_id"])
	assert.Len(t, sent[model.EventAssetDestroyed], 1)
}
