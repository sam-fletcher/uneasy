//go:build integration

package handler

// war_one_move_integration_test.go: each move in a war under way is one move. The peace
// routes, the surrender take, the join and the payment check and write under the war's
// lock (and an asset's, where they change one), so two requests can't both pass the same
// check, and a move that fails or is stopped leaves nothing behind.

import (
	"context"
	"fmt"
	"maps"
	"net/http"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
	"uneasy/game"
	"uneasy/model"
)

// lockWaiters is how many statements are waiting on a row of this database just now. The
// server's other databases are left out: a suite running beside this one waits there too.
func lockWaiters(t *testing.T, h *planLifecycle) int {
	t.Helper()
	var n int
	require.NoError(t, h.pool.QueryRow(context.Background(), `
		SELECT count(*) FROM pg_locks l JOIN pg_stat_activity a ON a.pid = l.pid
		WHERE NOT l.granted AND l.locktype IN ('transactionid','tuple') AND a.datname = current_database()`,
	).Scan(&n))
	return n
}

// heldWhile holds a row with lock, sends the calls one at a time (each once the one
// before is waiting on a row, or has answered), runs change in the holding transaction,
// commits it, and returns the answers in the order the calls were sent.
func heldWhile(
	t *testing.T,
	h *planLifecycle,
	lock string,
	change func(tx pgx.Tx),
	calls ...func() (int, map[string]any),
) []raceResult {
	t.Helper()
	ctx := context.Background()
	tx, err := h.pool.Begin(ctx)
	require.NoError(t, err)
	t.Cleanup(func() { _ = tx.Rollback(ctx) })
	_, err = tx.Exec(ctx, lock)
	require.NoError(t, err)

	answers := make([]chan raceResult, len(calls))
	early := make([]*raceResult, len(calls))
	waiting := 0
	for i, call := range calls {
		answers[i] = make(chan raceResult, 1)
		go func() {
			code, body := call()
			answers[i] <- raceResult{code, body}
		}()
		for deadline := time.Now().Add(5 * time.Second); ; time.Sleep(10 * time.Millisecond) {
			select {
			case r := <-answers[i]:
				early[i] = &r
			default:
			}
			if early[i] != nil {
				break
			}
			if lockWaiters(t, h) > waiting {
				waiting++
				break
			}
			require.Truef(t, time.Now().Before(deadline), "call %d neither answered nor waited", i)
		}
	}
	if change != nil {
		change(tx)
	}
	require.NoError(t, tx.Commit(ctx))
	out := make([]raceResult, len(calls))
	for i := range calls {
		if early[i] != nil {
			out[i] = *early[i]
			continue
		}
		out[i] = <-answers[i]
	}
	return out
}

func sending(h *planLifecycle, idx int, path string, body any) func() (int, map[string]any) {
	return func() (int, map[string]any) { return postConcurrently(h, idx, path, body) }
}

// warLines counts the war's log lines that say words.
func warLines(t *testing.T, h *planLifecycle, words string) int {
	t.Helper()
	n := 0
	for _, body := range warSystemPosts(t, h.q, h.tg.Game.ID) {
		if strings.Contains(body, words) {
			n++
		}
	}
	return n
}

// underWay is a war between the focus player and the next, on the row where the first
// cost of battle is due.
type underWay struct {
	h                *planLifecycle
	planID           int64
	prepIdx, enemy   int
	war              dbgen.War
	prepID, enemyID  int64
	marg             int64 // a note on a spare peer of the declarer's
	spare, spareTwin int64
}

func warUnderWay(t *testing.T) underWay {
	t.Helper()
	h := newPlanLifecycle(t, 5)
	planID, prepIdx, enemyIdx, warRow := seedActiveWar(t, h)
	h.jumpToRow(warRow + 1)
	war, err := h.q.GetWarByOriginPlan(context.Background(), planID)
	require.NoError(t, err)
	spare, marg := h.seedPeerWithMarginalia(prepIdx, "Frontline asset")
	return underWay{
		h: h, planID: planID, prepIdx: prepIdx, enemy: enemyIdx, war: war,
		prepID: h.tg.Players[prepIdx].ID, enemyID: h.tg.Players[enemyIdx].ID,
		marg: marg, spare: spare, spareTwin: h.seedPeer(prepIdx, "Second line"),
	}
}

func (w underWay) propose(terms string) func() (int, map[string]any) {
	return sending(w.h, w.prepIdx, warRoute(w.planID, "propose-peace"), map[string]any{"terms": terms})
}

func (w underWay) vote(idx int, proposalID int64, accepted bool) func() (int, map[string]any) {
	return sending(w.h, idx, warRoute(w.planID, "vote-peace"),
		map[string]any{"proposal_id": proposalID, "accepted": accepted})
}

func (w underWay) withdraw(proposalID int64) func() (int, map[string]any) {
	return sending(w.h, w.prepIdx, warRoute(w.planID, "withdraw-peace"),
		map[string]any{"proposal_id": proposalID})
}

func (w underWay) pay(extra map[string]any) func() (int, map[string]any) {
	body := map[string]any{"opponent_id": w.enemyID, "choice": "break_asset", "marginalia_id": w.marg}
	maps.Copy(body, extra)
	return sending(w.h, w.prepIdx, warRoute(w.planID, "pay-battle-cost"), body)
}

func lockRow(table string, id int64, mode string) string {
	return fmt.Sprintf("SELECT 1 FROM %s WHERE id = %d %s", table, id, mode)
}

// ── Two at once ──────────────────────────────────────────────────────────────

func TestWarOneMove_TwoProposalsAtOnce(t *testing.T) {
	w := warUnderWay(t)
	res := heldWhile(t, w.h, lockRow("wars", w.war.ID, "FOR UPDATE"), nil,
		w.propose("Old borders."), w.propose("New borders."))
	oneLands(t, res, http.StatusConflict, "an open peace proposal already exists")
	assert.Equal(t, 1, warLines(t, w.h, "proposed peace terms"))
}

func TestWarOneMove_TheLastAcceptTwiceSaysItOnce(t *testing.T) {
	w := warUnderWay(t)
	id := proposePeace(t, w.h, w.planID, w.prepIdx, "Old borders.")
	// FOR UPDATE holds the votes' inserts too, so without the war's lock both taps
	// would find no accept of theirs yet.
	res := heldWhile(t, w.h, lockRow("war_peace_proposals", id, "FOR UPDATE"), nil,
		w.vote(w.enemy, id, true), w.vote(w.enemy, id, true))
	assert.Equal(t, 1, warLines(t, w.h, "war is over"))
	assert.ElementsMatch(t, []int{http.StatusOK, http.StatusConflict}, []int{res[0].code, res[1].code},
		"%v %v", res[0].body, res[1].body)
}

func TestWarOneMove_AcceptAndRejectAtOnce(t *testing.T) {
	w := warUnderWay(t)
	id := proposePeace(t, w.h, w.planID, w.prepIdx, "Old borders.")
	res := heldWhile(t, w.h, lockRow("war_peace_proposals", id, "FOR NO KEY UPDATE"), nil,
		w.vote(w.enemy, id, true), w.vote(w.enemy, id, false))
	oneLands(t, res, http.StatusConflict, "proposal is already resolved")
	assert.Len(t, treatiesFor(t, w.h, 0), 1, "the accepted terms are a treaty")
	assert.Zero(t, warLines(t, w.h, "refused"))
}

// These hold the offer's row, which every write under it needs, so without the wars' lock
// both requests would read the talks before either wrote.

// The two last answers sent together: one peace, said once.
func TestWarOneMove_TheTwoLastAnswersAtOnce(t *testing.T) {
	k := newTalks(t)
	id := k.propose("Old borders.", breaks(t, k.h, k.enemy, k.enemyM))
	yes := func(idx int) func() (int, map[string]any) {
		return sending(k.h, idx, warRoute(k.planID, "answer-peace"), answerBody(id, 1, "accept", nil))
	}
	res := heldWhile(t, k.h, lockRow("war_peace_proposals", id, "FOR UPDATE"), nil, yes(k.enemy), yes(k.ally))
	assert.Equal(t, http.StatusOK, res[0].code, "%v", res[0].body)
	assert.Equal(t, http.StatusOK, res[1].code, "%v", res[1].body)
	require.Equal(t, "ended", k.warStatus())
	assert.Equal(t, 1, warLines(t, k.h, "war is over"))
}

// One player's two different answers: one counts.
func TestWarOneMove_TwoAnswersFromOnePlayerAtOnce(t *testing.T) {
	k := newTalks(t)
	id := k.propose("Old borders.", nil)
	answer := func(kind string, prices []game.PeacePrice) func() (int, map[string]any) {
		return sending(k.h, k.enemy, warRoute(k.planID, "answer-peace"), answerBody(id, 1, kind, prices))
	}
	res := heldWhile(t, k.h, lockRow("war_peace_proposals", id, "FOR UPDATE"), nil,
		answer("accept", nil), answer("changes", breaks(t, k.h, k.prep, k.prepM)))
	oneLands(t, res, http.StatusConflict, "already answered")
	require.Len(t, k.state().OpenProposal.Answers, 1)
}

// The final offer tapped twice is sent once, and both taps are told so.
func TestWarOneMove_TheFinalOfferTwiceAtOnce(t *testing.T) {
	k := newTalks(t)
	id := k.propose("Old borders.", nil)
	k.answer(k.enemy, id, 1, "accept", nil)
	k.answer(k.ally, id, 1, "changes", breaks(t, k.h, k.prep, k.prepM))
	final := sending(k.h, k.prep, warRoute(k.planID, "final-peace"), finalBody(id, "New borders.", nil))
	frames := captureFrames(t, k.h.manager, k.h.tg.Game.ID, k.h.tg.Players[0])
	res := heldWhile(t, k.h, lockRow("war_peace_proposals", id, "FOR UPDATE"), nil, final, final)
	assert.Equal(t, http.StatusOK, res[0].code, "%v", res[0].body)
	assert.Equal(t, http.StatusOK, res[1].code, "%v", res[1].body)
	assert.Equal(t, game.PeaceStepFinal, k.state().OpenProposal.Step)
	sent := 0
	for _, e := range eventTypes(t, frames()) {
		if e == model.EventWarPeaceVote {
			sent++
		}
	}
	assert.Equal(t, 1, sent, "the second tap found it sent")
}

// An answer to the first offer sent behind the final one counts for neither.
func TestWarOneMove_AnAnswerBehindTheFinalOffer(t *testing.T) {
	k := newTalks(t)
	id := k.propose("Old borders.", nil)
	k.answer(k.enemy, id, 1, "accept", nil)
	k.answer(k.ally, id, 1, "accept", nil) // peace
	require.Equal(t, "ended", k.warStatus())

	k = newTalks(t)
	id = k.propose("Old borders.", nil)
	k.answer(k.enemy, id, 1, "changes", breaks(t, k.h, k.prep, k.prepM))
	k.answer(k.ally, id, 1, "accept", nil)
	res := heldWhile(t, k.h, lockRow("war_peace_proposals", id, "FOR UPDATE"), nil,
		sending(k.h, k.prep, warRoute(k.planID, "final-peace"), finalBody(id, "New borders.", nil)),
		sending(k.h, k.ally, warRoute(k.planID, "answer-peace"), answerBody(id, 1, "accept", nil)))
	require.Equal(t, http.StatusOK, res[0].code, "%v", res[0].body)
	require.Equalf(t, http.StatusConflict, res[1].code, "%v", res[1].body)
	assert.Contains(t, res[1].body["error"], "reload")
	require.Equal(t, "active", k.warStatus())
}

// A younger war's peace that empties a player writes the older war too (here it ends it:
// they were alone on their side), so every peace move takes all the wars' locks. With only
// its own war's, the peace and a payment in the older war would each hold the war the
// other wants next: a deadlock.
func TestWarOneMove_APeaceThatEmptiesAndAPaymentInTheOlderWar(t *testing.T) {
	k := newTalks(t)
	ctx := context.Background()
	foe := (k.prep + 3) % 5
	originB, warB := addWar(t, k.h, k.warRow, []int{k.enemy}, []int{foe})
	// The older war is paid up, so the younger one can talk.
	for range 8 {
		owed, err := mwOutstandingCostsForGame(ctx, k.h.q, k.h.tg.Game.ID, k.warRow+1)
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
	k.h.stripOwned(k.enemy)
	last := k.h.seedPeer(k.enemy, "The last thing they own")
	_, spare := k.h.seedPeerWithMarginalia(k.prep, "Spare")
	// Whoever's turn it is in the younger war proposes, and the other accepts.
	owed, err := mwOutstandingCostsForGame(ctx, k.h.q, k.h.tg.Game.ID, k.warRow+1)
	require.NoError(t, err)
	require.NotEmpty(t, owed[warB.ID])
	proposer := pdPlayerIdx(t, k.h, owed[warB.ID][0].PayerID)
	other := k.enemy + foe - proposer
	code, body := k.h.post(proposer, warRoute(originB, "propose-peace"), map[string]any{
		"terms": "Tribute.", "prices": []game.PeacePrice{gives(k.h, k.enemy, last, foe)},
	})
	require.Equalf(t, http.StatusOK, code, "propose: %v", body)
	id := int64(body["proposal_id"].(float64))

	// Holding the asset stops the peace after it has taken the wars' locks.
	res := heldWhile(t, k.h, lockRow("assets", last, "FOR UPDATE"), nil,
		sending(k.h, other, warRoute(originB, "answer-peace"), answerBody(id, 1, "accept", nil)),
		sending(k.h, k.prep, warRoute(k.planID, "pay-battle-cost"), breakPay(k.id(k.enemy), spare)))
	require.Equalf(t, http.StatusOK, res[0].code, "the peace: %v", res[0].body)
	require.Equalf(t, http.StatusConflict, res[1].code, "the payment: %v", res[1].body)
	requireInWar(t, k.h, k.war.ID, k.enemy, false)
}

// The vote that ends the war and a surrender sent behind it: the surrender finds no war.
func TestWarOneMove_AVoteAndASurrenderAtOnce(t *testing.T) {
	w := warUnderWay(t)
	id := proposePeace(t, w.h, w.planID, w.prepIdx, "Old borders.")
	res := heldWhile(t, w.h, lockRow("war_peace_proposals", id, "FOR NO KEY UPDATE"), nil,
		w.vote(w.enemy, id, true), w.pay(map[string]any{"surrender": true}))
	oneLands(t, res, http.StatusConflict, "war is no longer active")
	assert.Equal(t, 1, warLines(t, w.h, "war is over"))
	assert.Len(t, treatiesFor(t, w.h, 0), 1)
}

// A withdrawal and the accept that would end the war: the terms end up agreed or withdrawn,
// never both.
func TestWarOneMove_AWithdrawalAndTheLastAcceptAtOnce(t *testing.T) {
	for _, first := range []string{"withdraw", "accept"} {
		t.Run(first+" first", func(t *testing.T) {
			w := warUnderWay(t)
			id := proposePeace(t, w.h, w.planID, w.prepIdx, "Old borders.")
			calls := []func() (int, map[string]any){w.withdraw(id), w.vote(w.enemy, id, true)}
			status, treaties, ended, withdrew := game.PeaceRejected, 0, 0, 1
			if first == "accept" {
				calls[0], calls[1] = calls[1], calls[0]
				status, treaties, ended, withdrew = game.PeaceAccepted, 1, 1, 0
			}
			res := heldWhile(t, w.h, lockRow("war_peace_proposals", id, "FOR NO KEY UPDATE"), nil, calls...)
			oneLands(t, res, http.StatusConflict, "proposal is already resolved")
			assert.Equal(t, status, proposalStatus(t, w.h, id))
			assert.Len(t, treatiesFor(t, w.h, 0), treaties)
			assert.Equal(t, ended, warLines(t, w.h, "war is over"))
			assert.Equal(t, withdrew, warLines(t, w.h, "withdrew"))
		})
	}
}

func TestWarOneMove_TwoWithdrawalsAtOnce(t *testing.T) {
	w := warUnderWay(t)
	id := proposePeace(t, w.h, w.planID, w.prepIdx, "Old borders.")
	res := heldWhile(t, w.h, lockRow("war_peace_proposals", id, "FOR NO KEY UPDATE"), nil,
		w.withdraw(id), w.withdraw(id))
	oneLands(t, res, http.StatusConflict, "proposal is already resolved")
	assert.Equal(t, 1, warLines(t, w.h, "withdrew"))
}

// A payment sent while a proposal is being made waits, then sees the terms.
func TestWarOneMove_APaymentBehindAProposalIsRefused(t *testing.T) {
	w := warUnderWay(t)
	res := heldWhile(t, w.h, lockRow("wars", w.war.ID, "FOR UPDATE"), nil,
		w.propose("Old borders."), w.pay(map[string]any{"surrender": true}))
	oneLands(t, res, http.StatusConflict, "withdraw them before you pay")
	assert.Zero(t, warLines(t, w.h, "surrender"))
}

// Paying and proposing are the same step, taken once.
func TestWarOneMove_APaymentAndAProposalAtOnce(t *testing.T) {
	w := warUnderWay(t)
	res := heldWhile(t, w.h, lockRow("wars", w.war.ID, "FOR UPDATE"), nil,
		w.pay(nil), w.propose("Old borders."))
	oneLands(t, res, http.StatusConflict, "turn it is to pay")
	assert.Zero(t, warLines(t, w.h, "proposed peace terms"))
}

// surrendered is a war whose declarer has just surrendered to claimants enemies, each
// holding an unfilled claim on the declarer's assets.
type surrendered struct {
	h                *planLifecycle
	planID, prepID   int64
	claimants        []int
	spare, spareTwin int64
	war              dbgen.War
}

func warSurrendered(t *testing.T, claimants int) surrendered {
	t.Helper()
	ctx := context.Background()
	h := newPlanLifecycle(t, 5)
	prepIdx := h.focusPlayerIdx()
	var idxs []int
	var enemyIDs []int64
	for i := 1; i <= claimants; i++ {
		idxs = append(idxs, (prepIdx+i)%5)
		enemyIDs = append(enemyIDs, h.tg.Players[(prepIdx+i)%5].ID)
	}
	notes := "The realm shall burn"
	plan := h.prepare(PreparePlanRequest{
		PlanType: model.PlanMakeWar, EnemyPlayerIDs: enemyIDs, PreparationNotes: &notes,
	})
	pinPowerRank(t, h, h.tg.Players[prepIdx].ID, 5)
	for i, id := range enemyIDs {
		pinPowerRank(t, h, id, int16(i+1))
	}
	mw := game.LoadMakeWarData(plan.ResolutionData)
	require.NotNil(t, mw.DelayRevealID)
	for _, idx := range append([]int{prepIdx}, idxs...) {
		code, body := h.post(idx, "/api/reveals/"+itoa(*mw.DelayRevealID)+"/submit", map[string]any{"face": 2})
		require.Equalf(t, http.StatusOK, code, "reveal submit: %v", body)
	}
	plan, err := h.q.GetPlanByID(ctx, plan.ID)
	require.NoError(t, err)
	require.NotNil(t, plan.RowNumber)
	h.jumpToRow(*plan.RowNumber + 1)
	war, err := h.q.GetWarByOriginPlan(ctx, plan.ID)
	require.NoError(t, err)
	_, marg := h.seedPeerWithMarginalia(prepIdx, "Frontline asset")
	s := surrendered{
		h: h, planID: plan.ID, prepID: h.tg.Players[prepIdx].ID, claimants: idxs, war: war,
		spare: h.seedPeer(prepIdx, "The harbourmaster"), spareTwin: h.seedPeer(prepIdx, "The chaplain"),
	}
	code, body := h.post(prepIdx, warRoute(plan.ID, "pay-battle-cost"), map[string]any{
		"opponent_id": enemyIDs[0], "choice": "break_asset", "marginalia_id": marg, "surrender": true,
	})
	require.Equalf(t, http.StatusOK, code, "surrender: %v", body)
	return s
}

func (s surrendered) take(claimant int, assetID int64) func() (int, map[string]any) {
	return sending(s.h, s.claimants[claimant], warRoute(s.planID, "take-surrender-asset"),
		map[string]any{"surrendered_id": s.prepID, "asset_id": assetID})
}

func (s surrendered) claimID(t *testing.T, claimant int) int64 {
	t.Helper()
	claim, err := s.h.q.GetSurrenderClaim(context.Background(), dbgen.GetSurrenderClaimParams{
		WarID: s.war.ID, SurrenderedID: s.prepID, ClaimantID: s.h.tg.Players[s.claimants[claimant]].ID,
	})
	require.NoError(t, err)
	return claim.ID
}

func assetOwner(t *testing.T, h *planLifecycle, assetID int64) int64 {
	t.Helper()
	a, err := h.q.GetAssetByID(context.Background(), assetID)
	require.NoError(t, err)
	return a.OwnerID
}

func TestWarOneMove_OneClaimTakesOneAsset(t *testing.T) {
	s := warSurrendered(t, 1)
	res := heldWhile(t, s.h, lockRow("war_surrender_claims", s.claimID(t, 0), "FOR UPDATE"), nil,
		s.take(0, s.spare), s.take(0, s.spareTwin))
	oneLands(t, res, http.StatusConflict, "claim already fulfilled")
	assert.Equal(t, s.prepID, assetOwner(t, s.h, s.spareTwin), "the second asset stays")
	assert.Equal(t, 1, warLines(t, s.h, "seized"))
}

func TestWarOneMove_TwoClaimantsOneAsset(t *testing.T) {
	s := warSurrendered(t, 2)
	res := heldWhile(t, s.h, lockRow("assets", s.spare, "FOR UPDATE"), nil,
		s.take(0, s.spare), s.take(1, s.spare))
	oneLands(t, res, http.StatusForbidden, "does not belong to the surrendered player")
	assert.Equal(t, s.h.tg.Players[s.claimants[0]].ID, assetOwner(t, s.h, s.spare))
	assert.Equal(t, 1, warLines(t, s.h, "seized"))
}

// A join that waited while its war ended is refused, even with another war still owing.
func TestWarOneMove_AJoinThatWaitedOutItsWarIsRefused(t *testing.T) {
	h := newPlanLifecycle(t, 5)
	f := twoWarsOwing(t, h)
	joiner := (f.prepIdx + 4) % 5
	_, marg := h.seedPeerWithMarginalia(joiner, "Keeper of the gate")
	res := heldWhile(t, h, lockRow("wars", f.warA.ID, "FOR UPDATE"),
		func(tx pgx.Tx) {
			_, err := tx.Exec(context.Background(),
				"UPDATE wars SET status = 'ended', end_reason = 'peace', ended_at_row = 1 WHERE id = $1", f.warA.ID)
			require.NoError(t, err)
		},
		sending(h, joiner, warRoute(f.planID, "join-war"),
			joinBody(game.WarSideEnemy, breakPay(h.tg.Players[f.prepIdx].ID, marg))))
	require.Equalf(t, http.StatusConflict, res[0].code, "%v", res[0].body)
	assert.Contains(t, res[0].body["error"], "war is no longer active")
	_, err := h.q.GetWarParticipant(context.Background(),
		dbgen.GetWarParticipantParams{WarID: f.warA.ID, PlayerID: h.tg.Players[joiner].ID})
	assert.Error(t, err, "nobody joins an ended war")
}

// The note a payment tears is read under its asset's lock: an asset that moved while the
// payment waited is not the payer's to break.
func TestWarOneMove_APaymentCannotBreakAnAssetThatMoved(t *testing.T) {
	w := warUnderWay(t)
	res := heldWhile(t, w.h, lockRow("assets", w.spare, "FOR UPDATE"),
		func(tx pgx.Tx) {
			_, err := tx.Exec(context.Background(), "UPDATE assets SET owner_id = $1 WHERE id = $2", w.enemyID, w.spare)
			require.NoError(t, err)
		},
		w.pay(nil))
	require.Equalf(t, http.StatusForbidden, res[0].code, "%v", res[0].body)
	assert.Contains(t, res[0].body["error"], "an asset you own")
	m, err := w.h.q.GetMarginaliaByID(context.Background(), w.marg)
	require.NoError(t, err)
	assert.False(t, m.IsTorn)
}

func TestWarOneMove_APaymentCannotLeverageAnAssetSpentMeanwhile(t *testing.T) {
	w := warUnderWay(t)
	res := heldWhile(t, w.h, lockRow("assets", w.spare, "FOR UPDATE"),
		func(tx pgx.Tx) {
			_, err := tx.Exec(context.Background(), "UPDATE assets SET is_leveraged = TRUE WHERE id = $1", w.spare)
			require.NoError(t, err)
		},
		w.pay(map[string]any{"choice": "leverage_two", "asset_id_1": w.spare, "asset_id_2": w.spareTwin}))
	require.Equalf(t, http.StatusConflict, res[0].code, "%v", res[0].body)
	assert.Contains(t, res[0].body["error"], "already leveraged")
}

// ── Stopped part-way ─────────────────────────────────────────────────────────

// warBoard is everything a war's moves and a re-aim can write, as one string.
func warBoard(t *testing.T, h *planLifecycle) string {
	t.Helper()
	var out string
	require.NoError(t, h.pool.QueryRow(context.Background(), `
		SELECT json_build_object(
		  'wars', (SELECT json_agg(json_build_array(status, end_reason) ORDER BY id) FROM wars WHERE game_id = g.id),
		  'sides', (SELECT json_agg(json_build_array(p.war_id, p.player_id, p.surrendered_at_row) ORDER BY p.war_id, p.player_id)
		            FROM war_participants p JOIN wars w ON w.id = p.war_id WHERE w.game_id = g.id),
		  'proposals', (SELECT json_agg(json_build_array(p.id, p.status, p.rev IS NOT NULL, p.step, p.row_number,
		                       p.prices, p.final_terms, p.final_prices) ORDER BY p.id)
		                FROM war_peace_proposals p JOIN wars w ON w.id = p.war_id WHERE w.game_id = g.id),
		  'answers', (SELECT json_agg(json_build_array(a.proposal_id, a.player_id, a.kind, a.prices)
		                     ORDER BY a.proposal_id, a.player_id)
		              FROM war_peace_answers a JOIN war_peace_proposals p ON p.id = a.proposal_id
		              JOIN wars w ON w.id = p.war_id WHERE w.game_id = g.id),
		  'votes', (SELECT json_agg(json_build_array(v.proposal_id, v.player_id, v.accepted) ORDER BY v.proposal_id, v.player_id)
		            FROM war_peace_votes v JOIN war_peace_proposals p ON p.id = v.proposal_id
		            JOIN wars w ON w.id = p.war_id WHERE w.game_id = g.id),
		  'claims', (SELECT json_agg(json_build_array(c.id, c.asset_id) ORDER BY c.id)
		             FROM war_surrender_claims c JOIN wars w ON w.id = c.war_id WHERE w.game_id = g.id),
		  'assets', (SELECT json_agg(json_build_array(id, owner_id, is_main_character, is_destroyed) ORDER BY id)
		             FROM assets WHERE game_id = g.id),
		  'news', (SELECT count(*) FROM asset_news WHERE game_id = g.id),
		  'plans', (SELECT json_agg(json_build_array(id, status, target_player_id, target_asset_id,
		                   targeted_plan_id, resolution_data) ORDER BY id) FROM plans WHERE game_id = g.id),
		  'lines', (SELECT json_agg(body ORDER BY id) FROM scene_posts WHERE game_id = g.id))::text
		FROM games g WHERE g.id = $1`, h.tg.Game.ID).Scan(&out))
	return out
}

// everyStop is one request, fresh each time, and what the board shows once it has
// landed whole.
type everyStop struct {
	name  string
	setup func(t *testing.T) (h *planLifecycle, idx int, path string, body any, whole func(t *testing.T))
}

// stopAtEveryStatement stops the move at each statement it runs, in turn. A move that
// answers anything but 200 has written nothing and sent nothing, and the same request
// then lands; one that answers 200 is whole.
func stopAtEveryStatement(t *testing.T, m everyStop) {
	t.Helper()
	for k := range 100 {
		h, idx, path, body, whole := m.setup(t)
		before := warBoard(t, h)
		frames := captureFrames(t, h.manager, h.tg.Game.ID, h.tg.Players[0])
		stop := newStopAt(h, anyStatement, true, true)
		stop.poison, stop.once = true, true
		stop.pass.Store(int32(k))
		stop.armed.Store(true)

		code, resp := postVia(t, h, stoppedRouter(h, stop), idx, path, body)

		if stop.hits.Load() == 0 {
			require.Equalf(t, http.StatusOK, code, "nothing was stopped: %v", resp)
			whole(t)
			return
		}
		if code == http.StatusOK {
			whole(t)
		} else {
			require.JSONEqf(t, before, warBoard(t, h), "statement %d answered %d %v", k, code, resp)
			sent := slices.DeleteFunc(eventTypes(t, frames()), func(e string) bool {
				return e == model.EventPlanUpdated || e == model.EventRowStateChanged
			})
			require.Emptyf(t, sent, "statement %d: a move that failed announced itself", k)
			code, resp = h.post(idx, path, body)
			require.Equalf(t, http.StatusOK, code, "the retry after statement %d: %v", k, resp)
			whole(t)
		}
		if t.Failed() {
			t.Fatalf("stopped at statement %d", k)
		}
	}
	t.Fatal("more statements than expected")
}

func proposalStatus(t *testing.T, h *planLifecycle, id int64) string {
	t.Helper()
	p, err := h.q.GetPeaceProposal(context.Background(), id)
	require.NoError(t, err)
	return p.Status
}

func TestWarOneMove_AStopAtAnyStatementLeavesTheMoveWholeOrUndone(t *testing.T) {
	vote := func(accepted bool, status string, lines ...string) everyStop {
		return everyStop{
			name: "vote: " + status,
			setup: func(t *testing.T) (*planLifecycle, int, string, any, func(*testing.T)) {
				w := warUnderWay(t)
				id := proposePeace(t, w.h, w.planID, w.prepIdx, "Old borders.")
				return w.h, w.enemy, warRoute(w.planID, "vote-peace"),
					map[string]any{"proposal_id": id, "accepted": accepted},
					func(t *testing.T) {
						assert.Equal(t, status, proposalStatus(t, w.h, id))
						for _, words := range lines {
							assert.Equalf(t, 1, warLines(t, w.h, words), "lines saying %q", words)
						}
					}
			},
		}
	}
	moves := []everyStop{
		{
			name: "propose",
			setup: func(t *testing.T) (*planLifecycle, int, string, any, func(*testing.T)) {
				w := warUnderWay(t)
				return w.h, w.prepIdx, warRoute(w.planID, "propose-peace"), map[string]any{"terms": "Old borders."},
					func(t *testing.T) {
						p, err := w.h.q.GetOpenPeaceProposal(context.Background(), w.war.ID)
						require.NoError(t, err)
						votes, err := w.h.q.ListPeaceVotes(context.Background(), p.ID)
						require.NoError(t, err)
						assert.Len(t, votes, 1, "the proposer has accepted their own terms")
						assert.Equal(t, 1, warLines(t, w.h, "proposed peace terms"))
					}
			},
		},
		vote(false, game.PeaceRejected, "refused"),
		vote(true, game.PeaceAccepted, "war is over"),
		{
			name: "withdraw",
			setup: func(t *testing.T) (*planLifecycle, int, string, any, func(*testing.T)) {
				w := warUnderWay(t)
				id := proposePeace(t, w.h, w.planID, w.prepIdx, "Old borders.")
				return w.h, w.prepIdx, warRoute(w.planID, "withdraw-peace"), map[string]any{"proposal_id": id},
					func(t *testing.T) {
						assert.Equal(t, game.PeaceRejected, proposalStatus(t, w.h, id))
						assert.Equal(t, 1, warLines(t, w.h, "withdrew"))
					}
			},
		},
		{
			name: "take",
			setup: func(t *testing.T) (*planLifecycle, int, string, any, func(*testing.T)) {
				s := warSurrendered(t, 1)
				return s.h, s.claimants[0], warRoute(s.planID, "take-surrender-asset"),
					map[string]any{"surrendered_id": s.prepID, "asset_id": s.spare},
					func(t *testing.T) {
						assert.Equal(t, s.h.tg.Players[s.claimants[0]].ID, assetOwner(t, s.h, s.spare))
						assert.Equal(t, 1, warLines(t, s.h, "seized"))
					}
			},
		},
	}
	for _, m := range moves {
		t.Run(m.name, func(t *testing.T) { stopAtEveryStatement(t, m) })
	}
}

// ── The held-route table ─────────────────────────────────────────────────────

// warHeldCases are the peace routes and the surrender take in the held-route table
// (broadcast_after_commit_integration_test.go).
func warHeldCases() []heldRouteCase {
	vote := func(name string, accepted bool) heldRouteCase {
		return heldRouteCase{
			name: name, players: 3,
			setup: func(t *testing.T, h *planLifecycle) heldRoute {
				planID, prepIdx, enemyIdx, warRow := seedActiveWar(t, h)
				h.jumpToRow(warRow + 1)
				id := proposePeace(t, h, planID, prepIdx, "Old borders.")
				before := warBoard(t, h)
				return heldRoute{
					plan: true,
					idx:  enemyIdx, path: warRoute(planID, "vote-peace"), okCode: http.StatusOK,
					body:      map[string]any{"proposal_id": id, "accepted": accepted},
					unchanged: func(t *testing.T) { require.JSONEq(t, before, warBoard(t, h)) },
				}
			},
		}
	}
	return []heldRouteCase{
		{
			name: "make_war propose-peace", players: 3,
			setup: func(t *testing.T, h *planLifecycle) heldRoute {
				planID, prepIdx, _, warRow := seedActiveWar(t, h)
				h.jumpToRow(warRow + 1)
				before := warBoard(t, h)
				return heldRoute{
					plan: true,
					idx:  prepIdx, path: warRoute(planID, "propose-peace"), okCode: http.StatusOK,
					body:      map[string]any{"terms": "Old borders."},
					unchanged: func(t *testing.T) { require.JSONEq(t, before, warBoard(t, h)) },
				}
			},
		},
		vote("make_war vote-peace (reject)", false),
		vote("make_war vote-peace (the last accept)", true),
		{
			name: "make_war answer-peace (changes)", players: 3,
			setup: func(t *testing.T, h *planLifecycle) heldRoute {
				planID, prepIdx, enemyIdx, warRow := seedActiveWar(t, h)
				h.jumpToRow(warRow + 1)
				_, marg := h.seedPeerWithMarginalia(enemyIdx, "Granary")
				id := proposePeace(t, h, planID, prepIdx, "Old borders.")
				before := warBoard(t, h)
				return heldRoute{
					plan: true,
					idx:  enemyIdx, path: warRoute(planID, "answer-peace"), okCode: http.StatusOK,
					body:      answerBody(id, 1, "changes", breaks(t, h, enemyIdx, marg)),
					unchanged: func(t *testing.T) { require.JSONEq(t, before, warBoard(t, h)) },
				}
			},
		},
		{
			name: "make_war final-peace", players: 3,
			setup: func(t *testing.T, h *planLifecycle) heldRoute {
				planID, prepIdx, enemyIdx, warRow := seedActiveWar(t, h)
				h.jumpToRow(warRow + 1)
				_, marg := h.seedPeerWithMarginalia(enemyIdx, "Granary")
				id := proposePeace(t, h, planID, prepIdx, "Old borders.")
				answerPeace(t, h, planID, enemyIdx, id, 1, "changes", breaks(t, h, enemyIdx, marg))
				before := warBoard(t, h)
				return heldRoute{
					plan: true,
					idx:  prepIdx, path: warRoute(planID, "final-peace"), okCode: http.StatusOK,
					body:      finalBody(id, "New borders.", nil),
					unchanged: func(t *testing.T) { require.JSONEq(t, before, warBoard(t, h)) },
				}
			},
		},
		{
			name: "make_war withdraw-peace", players: 3,
			setup: func(t *testing.T, h *planLifecycle) heldRoute {
				planID, prepIdx, _, warRow := seedActiveWar(t, h)
				h.jumpToRow(warRow + 1)
				id := proposePeace(t, h, planID, prepIdx, "Old borders.")
				before := warBoard(t, h)
				return heldRoute{
					plan: true,
					idx:  prepIdx, path: warRoute(planID, "withdraw-peace"), okCode: http.StatusOK,
					body:      map[string]any{"proposal_id": id},
					unchanged: func(t *testing.T) { require.JSONEq(t, before, warBoard(t, h)) },
				}
			},
		},
		{
			name: "make_war take-surrender-asset", players: 3,
			setup: func(t *testing.T, h *planLifecycle) heldRoute {
				planID, prepIdx, enemyIdx, warRow := seedActiveWar(t, h)
				h.jumpToRow(warRow + 1)
				_, marg := h.seedPeerWithMarginalia(prepIdx, "Frontline asset")
				spare := h.seedPeer(prepIdx, "The harbourmaster")
				h.seedSecret(spare, prepIdx, "The tide tables are forged.")
				code, body := h.post(prepIdx, warRoute(planID, "pay-battle-cost"), map[string]any{
					"opponent_id": h.tg.Players[enemyIdx].ID, "choice": "break_asset",
					"marginalia_id": marg, "surrender": true,
				})
				require.Equalf(t, http.StatusOK, code, "surrender: %v", body)
				before := warBoard(t, h)
				return heldRoute{
					plan: true,
					idx:  enemyIdx, path: warRoute(planID, "take-surrender-asset"), okCode: http.StatusOK,
					body:      map[string]any{"surrendered_id": h.tg.Players[prepIdx].ID, "asset_id": spare},
					unchanged: func(t *testing.T) { require.JSONEq(t, before, warBoard(t, h)) },
				}
			},
		},
	}
}
