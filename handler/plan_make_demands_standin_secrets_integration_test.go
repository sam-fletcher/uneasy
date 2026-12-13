//go:build integration

// handler/plan_make_demands_standin_secrets_integration_test.go — what a Make
// Demands perform-steps winner (the stand-in) can read (owner, 2026-12-06,
// principle 9 "What the demander knows").
//
// The demander knows what their own choices make, and nothing a step they direct
// uncovers: in the story it is the preparer's character who breaks or looks.
//
//   - A break or a reveal the stand-in performs: the secrets go to the PREPARER
//     and not the stand-in; the tear is stored as the preparer's (torn_by); the
//     preparer's blue dots light for the tear and each secret learned; the
//     stand-in, who chose the tear, gets none.
//   - A secret the stand-in's own choice puts on the preparer's asset (Liaise's
//     Secrets We Keep): both can read it, and only the preparer is told.
//
// The secret on each broken asset is written by a THIRD player: a secret the
// preparer wrote would never be news to them, and one the stand-in wrote would
// prove nothing about what the break uncovers.

package handler

import (
	"net/http"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
	"uneasy/game"
	"uneasy/model"
)

// demanderSecretsCase is one plan's break or reveal driven by a stand-in: the
// players, the asset it lands on, and the third player's secret under it.
type demanderSecretsCase struct {
	h        *planLifecycle
	prepIdx  int
	standIdx int
	thirdIdx int
	assetID  int64
	secretID int64
}

// seedTwoNotes gives an asset two intact marginalia (so one tear leaves it alive)
// and returns their ids.
func seedTwoNotes(t *testing.T, h *planLifecycle, assetID int64) (first, second int64) {
	t.Helper()
	ctx := t.Context()
	a, err := h.q.CreateMarginalia(ctx, dbgen.CreateMarginaliaParams{AssetID: assetID, Position: 1, Text: "first note"})
	require.NoError(t, err)
	b, err := h.q.CreateMarginalia(
		ctx,
		dbgen.CreateMarginaliaParams{AssetID: assetID, Position: 2, Text: "second note"},
	)
	require.NoError(t, err)
	return a.ID, b.ID
}

// demanderWins makes players[standIdx] the plan's perform-steps winner.
func demanderWins(h *planLifecycle, planID int64, standIdx int) {
	h.t.Helper()
	h.seedMadeDemand(standIdx, planID, game.DemandOptionWinners{
		game.DemandOptionPerformSteps: h.tg.Players[standIdx].ID,
	})
}

func (c demanderSecretsCase) reads(idx int) bool {
	c.h.t.Helper()
	rows, err := c.h.q.ListVisibleSecrets(c.h.t.Context(), dbgen.ListVisibleSecretsParams{
		AssetID: c.assetID, PlayerID: c.h.tg.Players[idx].ID,
	})
	require.NoError(c.h.t, err)
	for _, s := range rows {
		if s.ID == c.secretID {
			return true
		}
	}
	return false
}

// assertUncoveredForThePreparer checks the three things the ruling decides after a
// stand-in's break or reveal. margID is 0 for a reveal, which tears nothing.
func (c demanderSecretsCase) assertUncoveredForThePreparer(margID int64) {
	t := c.h.t
	t.Helper()
	prepID := c.h.tg.Players[c.prepIdx].ID

	assert.True(t, c.reads(c.prepIdx), "the preparer's character uncovered it, so the preparer reads the secret")
	assert.False(t, c.reads(c.standIdx), "the demander directed the step but learns nothing from it")
	assert.True(t, c.reads(c.thirdIdx), "its author still reads it")

	if margID != 0 {
		m, err := c.h.q.GetMarginaliaByID(t.Context(), margID)
		require.NoError(t, err)
		require.True(t, m.IsTorn, "the note was torn")
		require.NotNil(t, m.TornByID)
		assert.Equal(t, prepID, *m.TornByID, "the record stays the preparer's: torn_by names them, not the demander")
	}

	prepKinds := unseenKinds(t, c.h, c.prepIdx, c.assetID)
	assert.Contains(t, prepKinds, "secret_learned", "the preparer learned a secret: a blue dot")
	if margID != 0 {
		assert.Contains(t, prepKinds, "note_torn", "the preparer did not choose the tear, so it is news to them")
	}
	// Not Empty: a later hand-over of the asset (the riposte's surrender) is news to
	// every player, the stand-in included; it is the tear and the secrets that aren't.
	assert.NotContains(t, unseenKinds(t, c.h, c.standIdx, c.assetID), "note_torn",
		"the demander chose the tear: it is not news to them")
	assert.NotContains(t, unseenKinds(t, c.h, c.standIdx, c.assetID), "secret_learned",
		"the demander learned no secret")
	assert.NotContains(t, unseenKinds(t, c.h, c.thirdIdx, c.assetID), "secret_learned",
		"the author wrote the secret, so it is never news to them")
}

// ── The six steps a stand-in can reach ───────────────────────────────────────

// Spread Propaganda: break yourself, on a mar.
func TestStandInSecrets_SpreadPropaganda_BreakYourself(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan, prepIdx := spPrepareToMar(t, h)
	standIdx, thirdIdx := (prepIdx+1)%3, (prepIdx+2)%3
	demanderWins(h, plan.ID, standIdx)

	peer := h.seedPeer(prepIdx, "the preparer's peer")
	marg, _ := seedTwoNotes(t, h, peer)
	secretID := h.seedSecret(peer, thirdIdx, "what the third player knows")
	c := demanderSecretsCase{h, prepIdx, standIdx, thirdIdx, peer, secretID}

	h.makeChoiceAs(standIdx, plan.ID, "mar", []string{"break_self"})
	code, body := h.post(standIdx, planPath(plan.ID, "break-self"), map[string]any{"marginalia_id": marg})
	require.Equalf(t, http.StatusOK, code, "the winner breaks the preparer's asset: %v", body)

	c.assertUncoveredForThePreparer(marg)
}

// Spread Rumors: break the target asset, on a make.
func TestStandInSecrets_SpreadRumors_BreakTarget(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan, prepIdx, ownerIdx, subject := srRumorAbout(t, h, nil)
	standIdx := (prepIdx + 2) % 3
	thirdIdx := ownerIdx // the rumor's subject belongs to the third player
	demanderWins(h, plan.ID, standIdx)
	marg, _ := seedTwoNotes(t, h, subject)
	secretID := h.seedSecret(subject, thirdIdx, "what the duchess keeps")
	c := demanderSecretsCase{h, prepIdx, standIdx, thirdIdx, subject, secretID}

	h.jumpToRow(*plan.RowNumber)
	h.resolve(plan.ID)
	roll := srCast(t, h, plan.ID, "The Duchess sold the northern pass.")
	h.forceRoll(roll.ID, makeOutcome, 1)
	h.makeChoiceAs(standIdx, plan.ID, makeOutcome, []string{"break_target"})
	code, body := h.post(standIdx, srPath(plan.ID, "break-target"), map[string]any{"marginalia_id": marg})
	require.Equalf(t, http.StatusOK, code, "the winner breaks the target: %v", body)

	c.assertUncoveredForThePreparer(marg)
}

// Seek Answers: break a resource.
func TestStandInSecrets_SeekAnswers_BreakResource(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan, prepIdx, _ := saPrepareToRoll(t, h, "make", 2)
	standIdx, thirdIdx := (prepIdx+1)%3, (prepIdx+2)%3
	demanderWins(h, plan.ID, standIdx)
	resource, margs := saSeedResource(t, h, thirdIdx, "the third player's ledger", 2)
	secretID := h.seedSecret(resource, thirdIdx, "the ledger's last page")
	c := demanderSecretsCase{h, prepIdx, standIdx, thirdIdx, resource, secretID}

	h.makeChoiceAs(standIdx, plan.ID, "make", []string{"break_resource"})
	code, body := h.post(standIdx, planPath(plan.ID, "break-resource"),
		map[string]any{"asset_id": resource, "marginalia_id": margs[0]})
	require.Equalf(t, http.StatusOK, code, "the winner breaks the resource: %v", body)

	c.assertUncoveredForThePreparer(margs[0])
}

// Seek Answers: "show me the underside". The preparer's character is shown it.
func TestStandInSecrets_SeekAnswers_RevealSecret(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan, prepIdx, _ := saPrepareToRoll(t, h, "make", 2)
	standIdx, thirdIdx := (prepIdx+1)%3, (prepIdx+2)%3
	demanderWins(h, plan.ID, standIdx)
	holder := h.seedPeer(thirdIdx, "secret holder")
	secretID := h.seedSecret(holder, thirdIdx, "the vault code is 1789")
	c := demanderSecretsCase{h, prepIdx, standIdx, thirdIdx, holder, secretID}

	h.makeChoiceAs(standIdx, plan.ID, "make", []string{"reveal_secret"})
	code, body := h.post(standIdx, planPath(plan.ID, "reveal-secret"), map[string]any{"asset_id": holder})
	require.Equalf(t, http.StatusOK, code, "the winner asks to see the underside: %v", body)

	c.assertUncoveredForThePreparer(0)
}

// Exchange Courtiers: the riposte's break of the peer about to be surrendered.
func TestStandInSecrets_ExchangeCourtiers_RiposteBreak(t *testing.T) {
	h := newPlanLifecycle(t, 4)
	plan, prepIdx, targetIdx, _, requestedPeer := ecToMarWithRequest(t, h)
	standIdx := -1
	for i := range h.tg.Players {
		if i != prepIdx && i != targetIdx {
			standIdx = i
			break
		}
	}
	thirdIdx := 6 - prepIdx - targetIdx - standIdx
	demanderWins(h, plan.ID, standIdx)
	marg, _ := seedTwoNotes(t, h, requestedPeer)
	secretID := h.seedSecret(requestedPeer, thirdIdx, "what the peer once saw")
	c := demanderSecretsCase{h, prepIdx, standIdx, thirdIdx, requestedPeer, secretID}

	code, body := ecMakeChoice(t, h, targetIdx, plan.ID, []string{"riposte"})
	require.Equalf(t, http.StatusOK, code, "the target chooses riposte: %v", body)
	code, body = h.post(standIdx, planPath(plan.ID, "riposte-break"), map[string]any{"marginalia_id": marg})
	require.Equalf(t, http.StatusOK, code, "the winner breaks the peer first: %v", body)

	// The peer then passes to the target, who is handed its secrets by the
	// take: that part is the take's, and no concern of this test. The stand-in
	// still reads nothing, and the preparer, who no longer owns it, still learned.
	c.assertUncoveredForThePreparer(marg)
}

// Chronicle Histories: a make's break of an invoked artifact.
func TestStandInSecrets_Chronicle_BreakArtifact(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan, prepIdx, _ := chPrepareToRoll(t, h, "make", 2)
	standIdx, thirdIdx := (prepIdx+1)%3, (prepIdx+2)%3
	demanderWins(h, plan.ID, standIdx)
	artifact, margs := chSeedArtifact(t, h, thirdIdx, "the third player's codex", 2)
	secretID := h.seedSecret(artifact, thirdIdx, "the codex's margin")
	c := demanderSecretsCase{h, prepIdx, standIdx, thirdIdx, artifact, secretID}

	step := planPath(plan.ID, "make-step")
	code, body := h.post(standIdx, step, map[string]any{"option": "invoke_another", "asset_id": artifact})
	require.Equalf(t, http.StatusOK, code, "the winner invokes it: %v", body)
	code, body = h.post(standIdx, step,
		map[string]any{"option": "break_artifact", "asset_id": artifact, "marginalia_id": margs[0]})
	require.Equalf(t, http.StatusOK, code, "the winner breaks it: %v", body)

	c.assertUncoveredForThePreparer(margs[0])
}

// Without a demand nothing changes: whoever breaks learns the secrets, and the
// tear is theirs. (The existing break tests pin this too; this one sits beside
// the stand-in cases so a reader sees the contrast.)
func TestStandInSecrets_WithoutADemandTheBreakerLearns(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan, prepIdx := spPrepareToMar(t, h)
	thirdIdx := (prepIdx + 2) % 3
	peer := h.seedPeer(prepIdx, "the preparer's peer")
	marg, _ := seedTwoNotes(t, h, peer)
	secretID := h.seedSecret(peer, thirdIdx, "what the third player knows")

	h.makeChoice(plan.ID, "mar", []string{"break_self"})
	code, body := h.post(prepIdx, planPath(plan.ID, "break-self"), map[string]any{"marginalia_id": marg})
	require.Equalf(t, http.StatusOK, code, "the preparer breaks their own asset: %v", body)

	h.assertSecretVisible("the breaker learns", peer, secretID, prepIdx)
	m, err := h.q.GetMarginaliaByID(t.Context(), marg)
	require.NoError(t, err)
	require.NotNil(t, m.TornByID)
	assert.Equal(t, h.tg.Players[prepIdx].ID, *m.TornByID)
	assert.NotContains(t, unseenKinds(t, h, prepIdx, peer), "note_torn", "your own tear is never news to you")
}

// ── Liaise's Secrets We Keep ─────────────────────────────────────────────────

// clStandInKeeps files the stand-in's keep-secret for the preparer's seat and
// returns the response. The preparer's seat has written nothing yet.
func clStandInKeeps(t *testing.T, h *planLifecycle, planID int64, standIdx int, text string) (int, map[string]any) {
	t.Helper()
	return h.post(standIdx, clPath(planID, "keep-secret"),
		map[string]any{"asset_id": clMC(t, h, 0), "text": text})
}

func secretsReadBy(t *testing.T, h *planLifecycle, assetID int64, idx int) []dbgen.ListVisibleSecretsRow {
	t.Helper()
	rows, err := h.q.ListVisibleSecrets(t.Context(), dbgen.ListVisibleSecretsParams{
		AssetID: assetID, PlayerID: h.tg.Players[idx].ID,
	})
	require.NoError(t, err)
	return rows
}

// The stand-in's keep-secret is their choice, so both they and the preparer can
// read it, and only the preparer is told. The preparer's seat had written nothing:
// a game parked mid-Liaise finishes on this code.
func TestStandInSecrets_Liaise_BothReadAndOnlyThePreparerIsTold(t *testing.T) {
	h := newPlanLifecycle(t, 4)
	const standIdx, bystander = 2, 3
	m := clAtSecretsWeKeep(t, h)
	demanderWins(h, m.plan.ID, standIdx)
	require.Empty(t, clLiaiseData(t, h, m.plan.ID).KeptSecrets, "nothing is written yet")
	preparerMC := clMC(t, h, 0)

	const written = "She never did say where the ledger went."
	code, body := clStandInKeeps(t, h, m.plan.ID, standIdx, written)
	require.Equalf(t, http.StatusOK, code, "the winner fills the preparer's seat: %v", body)
	assert.EqualValues(t, h.tg.Players[0].ID, body["seat"], "the seat is still the preparer's")

	secrets := clSecretsOn(t, h, preparerMC)
	require.Len(t, secrets, 1)
	assert.Equal(t, clHeader(h, 0)+" — "+written, secrets[0].Text)
	assert.Equal(t, h.tg.Players[standIdx].ID, secrets[0].AuthorID, "the winner wrote it")

	assert.Len(t, secretsReadBy(t, h, preparerMC, 0), 1, "the preparer's character kept it: they read it")
	assert.Len(t, secretsReadBy(t, h, preparerMC, standIdx), 1, "the winner's own choice made it: they read it back")
	assert.Empty(t, secretsReadBy(t, h, preparerMC, 1), "the partner does not")
	assert.Empty(t, secretsReadBy(t, h, preparerMC, bystander), "nor the bystander")

	assert.Equal(t, []string{"secret_learned"}, unseenKinds(t, h, 0, preparerMC), "the preparer gets the blue dot")
	assert.Empty(t, unseenKinds(t, h, standIdx, preparerMC), "the winner wrote it, so it is not news to them")
	assert.Empty(t, unseenKinds(t, h, 1, preparerMC))
	assert.Empty(t, unseenKinds(t, h, bystander, preparerMC))

	// The partner then writes theirs and the liaison moves on: the preparer's
	// seat, written by the stand-in, counts as submitted.
	code, body = clKeepSecretWith(t, h, m.plan.ID, 1, new("My own meeting."))
	require.Equalf(t, http.StatusOK, code, "the partner writes theirs: %v", body)
	assert.Equal(t, LiaiseThingsWeShare, clLiaiseData(t, h, m.plan.ID).Phase)
}

// A double tap is a 409 that leaves nothing behind: no second secret, no second
// grant, no second dot.
func TestStandInSecrets_Liaise_ADoubleTapLeavesNothingBehind(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	const standIdx = 2
	m := clAtSecretsWeKeep(t, h)
	demanderWins(h, m.plan.ID, standIdx)
	preparerMC := clMC(t, h, 0)

	code, body := clStandInKeeps(t, h, m.plan.ID, standIdx, "first")
	require.Equalf(t, http.StatusOK, code, "first tap: %v", body)
	code, _ = clStandInKeeps(t, h, m.plan.ID, standIdx, "second")
	assert.Equal(t, http.StatusConflict, code, "the second tap is refused")

	require.Len(t, clSecretsOn(t, h, preparerMC), 1, "one secret")
	assert.Len(t, secretsReadBy(t, h, preparerMC, 0), 1)
	assert.Equal(t, []string{"secret_learned"}, unseenKinds(t, h, 0, preparerMC), "one dot")
}

// The demander who is also the partner: their own seat writes and reads its own
// secret as always, and the preparer's seat follows the rule above. The preparer
// reads the secret written for them and not the partner's own.
func TestStandInSecrets_Liaise_TheDemanderWhoIsAlsoThePartner(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	const partnerIdx = 1
	m := clAtSecretsWeKeep(t, h)
	demanderWins(h, m.plan.ID, partnerIdx)
	preparerMC, partnerMC := clMC(t, h, 0), clMC(t, h, partnerIdx)

	code, body := clStandInKeeps(t, h, m.plan.ID, partnerIdx, "what the preparer's character kept")
	require.Equalf(t, http.StatusOK, code, "the preparer's seat: %v", body)
	code, body = clKeepSecretWith(t, h, m.plan.ID, partnerIdx, new("what my own character kept"))
	require.Equalf(t, http.StatusOK, code, "their own seat: %v", body)
	assert.EqualValues(t, h.tg.Players[partnerIdx].ID, body["seat"])

	assert.Len(t, secretsReadBy(t, h, preparerMC, 0), 1, "the preparer reads the secret written for them")
	assert.Len(t, secretsReadBy(t, h, preparerMC, partnerIdx), 1, "and so does the demander")
	assert.Len(t, secretsReadBy(t, h, partnerMC, partnerIdx), 1, "the demander reads their own seat's secret")
	assert.Empty(t, secretsReadBy(t, h, partnerMC, 0), "the preparer does not read the partner's own secret")
	assert.Empty(t, secretsReadBy(t, h, preparerMC, 2), "the bystander reads neither")
	assert.Empty(t, secretsReadBy(t, h, partnerMC, 2))

	assert.Equal(t, []string{"secret_learned"}, unseenKinds(t, h, 0, preparerMC), "the dot for the preparer")
	assert.Empty(t, unseenKinds(t, h, 0, partnerMC), "nothing of the partner's own seat reaches the preparer")
	assert.Empty(t, unseenKinds(t, h, partnerIdx, preparerMC))
	assert.Empty(t, unseenKinds(t, h, partnerIdx, partnerMC))
	assert.Equal(t, LiaiseThingsWeShare, clLiaiseData(t, h, m.plan.ID).Phase, "both seats are in")
}

// A secret written under the old shape (authored by the preparer's seat) stays as
// it is: this code never rewrites one. A preparer who writes their own is unchanged.
func TestStandInSecrets_Liaise_ThePreparersOwnSecretIsUnchanged(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	m := clAtSecretsWeKeep(t, h)
	preparerMC := clMC(t, h, 0)
	code, body := clKeepSecretWith(t, h, m.plan.ID, 0, new("mine alone"))
	require.Equalf(t, http.StatusOK, code, "the preparer writes their own: %v", body)

	secrets := clSecretsOn(t, h, preparerMC)
	require.Len(t, secrets, 1)
	assert.Equal(t, h.tg.Players[0].ID, secrets[0].AuthorID)
	assert.Empty(t, unseenKinds(t, h, 0, preparerMC), "you are never news to yourself")
	assert.Empty(t, secretsReadBy(t, h, preparerMC, 1))
}

// ── Things We Share: a break a stand-in drives in the preparer's seat ────────
//
// The tear is stored as the preparer's (torn_by) and its secrets go to the preparer,
// but the stand-in chose it, so the tear is no news to them. The partner owns the
// peer, so the tear is news to them as well.

// clSecondNote gives a meeting peer a second intact note, so one tear leaves it alive
// (a peer's last tear destroys it, and a destroyed peer is not what these check).
func clSecondNote(t *testing.T, h *planLifecycle, assetID int64) {
	t.Helper()
	_, err := h.q.CreateMarginalia(t.Context(), dbgen.CreateMarginaliaParams{
		AssetID: assetID, Position: 2, Text: "a second note",
	})
	require.NoError(t, err)
}

// clGiftFrom makes a non-peer artifact owned by players[ownerIdx], for a take_gift.
func clGiftFrom(t *testing.T, h *planLifecycle, ownerIdx int) int64 {
	t.Helper()
	a, err := h.q.CreateAsset(t.Context(), dbgen.CreateAssetParams{
		GameID: h.tg.Game.ID, OwnerID: h.tg.Players[ownerIdx].ID,
		CreatorID: h.tg.Players[ownerIdx].ID, AssetType: model.AssetArtifact, Name: "a gift",
	})
	require.NoError(t, err)
	return a.ID
}

// A third player (the partner, who owns the peer) and the stand-in break the
// partner's peer from the preparer's seat. The tear is the preparer's, the
// preparer learns the peer's secret and gets the dot for the tear, and the stand-in
// who chose it gets neither. The partner, who owns the peer, is told of the tear.
func TestStandInSecrets_Liaise_BreakPeerFromThePreparersSeat(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	const standIdx, partnerIdx, prepIdx = 2, 1, 0
	m := clDriveToThingsWeShare(t, h)
	demanderWins(h, m.plan.ID, standIdx)
	clSecondNote(t, h, m.partnerPeerID)
	// The partner wrote the secret, so it is not news to the partner and is news to
	// the preparer once they learn it. The stand-in wrote nothing.
	h.seedSecret(m.partnerPeerID, partnerIdx, "the partner's own confidence")
	sharePath := clPath(m.plan.ID, "share-choice")

	// The stand-in fills the preparer's seat: break the partner's meeting peer.
	code, body := h.post(standIdx, sharePath, map[string]any{
		"choice": "break_peer", "target_asset_id": m.partnerPeerID, "target_marginalia_id": m.partnerMargID,
	})
	require.Equalf(t, http.StatusOK, code, "stand-in break_peer: %v", body)
	code, body = h.post(partnerIdx, sharePath, map[string]any{
		"choice": "take_gift", "target_asset_id": clGiftFrom(t, h, prepIdx),
	})
	require.Equalf(t, http.StatusOK, code, "partner take_gift: %v", body)

	m2, err := h.q.GetMarginaliaByID(t.Context(), m.partnerMargID)
	require.NoError(t, err)
	require.True(t, m2.IsTorn, "the note was torn")
	require.NotNil(t, m2.TornByID)
	assert.Equal(t, h.tg.Players[prepIdx].ID, *m2.TornByID, "the record is the preparer's, not the demander's")

	peer := m.partnerPeerID
	assert.Contains(t, unseenKinds(t, h, prepIdx, peer), "note_torn", "the preparer did not choose the tear")
	assert.Contains(t, unseenKinds(t, h, prepIdx, peer), "secret_learned", "the preparer learned the secret")
	assert.NotContains(t, unseenKinds(t, h, standIdx, peer), "note_torn", "the stand-in chose the tear")
	assert.NotContains(t, unseenKinds(t, h, standIdx, peer), "secret_learned", "the stand-in learned nothing")
	assert.Contains(t, unseenKinds(t, h, partnerIdx, peer), "note_torn", "the peer's owner is told of the tear")

	assert.Len(t, secretsReadBy(t, h, peer, prepIdx), 1, "the preparer's character uncovered the secret")
	assert.Empty(t, secretsReadBy(t, h, peer, standIdx), "the demander reads nothing")
	requireLogContaining(t, h, demandedBy(h, standIdx, prepIdx)+" ", "their partner's peer")
}

// The demander is also the partner. Breaking from their own seat is their own break:
// the tear is theirs, and the preparer (the peer's owner) is told of it.
func TestStandInSecrets_Liaise_DemanderPartnerBreaksFromTheirOwnSeat(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	const partnerIdx, prepIdx = 1, 0
	m := clDriveToThingsWeShare(t, h)
	demanderWins(h, m.plan.ID, partnerIdx)
	clSecondNote(t, h, m.preparerPeerID)
	sharePath := clPath(m.plan.ID, "share-choice")

	// Their own seat: break the preparer's meeting peer.
	code, body := h.post(partnerIdx, sharePath, map[string]any{
		"choice": "break_peer", "target_asset_id": m.preparerPeerID, "target_marginalia_id": m.preparerMargID,
	})
	require.Equalf(t, http.StatusOK, code, "own-seat break_peer: %v", body)
	// The preparer's seat, which they fill as the stand-in: a gift from the partner.
	code, body = h.post(partnerIdx, sharePath, map[string]any{
		"choice": "take_gift", "target_asset_id": clGiftFrom(t, h, partnerIdx),
	})
	require.Equalf(t, http.StatusOK, code, "preparer-seat take_gift: %v", body)

	m2, err := h.q.GetMarginaliaByID(t.Context(), m.preparerMargID)
	require.NoError(t, err)
	require.True(t, m2.IsTorn)
	require.NotNil(t, m2.TornByID)
	assert.Equal(t, h.tg.Players[partnerIdx].ID, *m2.TornByID, "their own break is theirs")

	assert.NotContains(t, unseenKinds(t, h, partnerIdx, m.preparerPeerID), "note_torn", "they chose it")
	assert.Contains(t, unseenKinds(t, h, prepIdx, m.preparerPeerID), "note_torn", "the peer's owner is told")
}

// The demander is also the partner, and breaks the partner's own peer from the
// preparer's seat. The tear is the preparer's; the preparer gets the dot, and the
// demander, who owns the peer and chose the tear, gets none.
func TestStandInSecrets_Liaise_DemanderPartnerBreaksPreparersSeatOnTheirPeer(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	const partnerIdx, prepIdx = 1, 0
	m := clDriveToThingsWeShare(t, h)
	demanderWins(h, m.plan.ID, partnerIdx)
	clSecondNote(t, h, m.partnerPeerID)
	sharePath := clPath(m.plan.ID, "share-choice")

	// The preparer's seat, filled as the stand-in: the partner's own meeting peer.
	code, body := h.post(partnerIdx, sharePath, map[string]any{
		"choice": "break_peer", "target_asset_id": m.partnerPeerID, "target_marginalia_id": m.partnerMargID,
	})
	require.Equalf(t, http.StatusOK, code, "preparer-seat break_peer: %v", body)
	// Their own seat: a gift from the preparer.
	code, body = h.post(partnerIdx, sharePath, map[string]any{
		"choice": "take_gift", "target_asset_id": clGiftFrom(t, h, prepIdx),
	})
	require.Equalf(t, http.StatusOK, code, "own-seat take_gift: %v", body)

	m2, err := h.q.GetMarginaliaByID(t.Context(), m.partnerMargID)
	require.NoError(t, err)
	require.True(t, m2.IsTorn)
	require.NotNil(t, m2.TornByID)
	assert.Equal(t, h.tg.Players[prepIdx].ID, *m2.TornByID, "the tear is the preparer's character's")

	assert.Contains(t, unseenKinds(t, h, prepIdx, m.partnerPeerID), "note_torn", "the preparer did not choose it")
	assert.NotContains(t, unseenKinds(t, h, partnerIdx, m.partnerPeerID), "note_torn", "the demander chose it")
	requireLogContaining(t, h, demandedBy(h, partnerIdx, prepIdx)+" ", "their partner's peer")
}

// The demander is also the partner, and from the preparer's seat aims at one of their
// OWN peers that is not the meeting peer (owner, 2026-12-06: any of the partner's
// peers). The target's owner puts the pick in the preparer's seat, so the tear is the
// preparer's and the demander, who owns the peer and chose the tear, gets no dot.
func TestStandInSecrets_Liaise_DemanderPartnerBreaksAnotherOfTheirOwnPeersFromThePreparersSeat(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	const partnerIdx, prepIdx = 1, 0
	m := clDriveToThingsWeShare(t, h)
	demanderWins(h, m.plan.ID, partnerIdx)
	other, otherMarg := h.seedPeerWithMarginalia(partnerIdx, "the partner's other peer")
	clSecondNote(t, h, other)
	sharePath := clPath(m.plan.ID, "share-choice")

	// The preparer's seat, filled as the stand-in, on a peer that is not the meeting peer.
	code, body := h.post(partnerIdx, sharePath, map[string]any{
		"choice": "break_peer", "target_asset_id": other, "target_marginalia_id": otherMarg,
	})
	require.Equalf(t, http.StatusOK, code, "preparer-seat break_peer on another peer: %v", body)
	// Their own seat: a gift from the preparer.
	code, body = h.post(partnerIdx, sharePath, map[string]any{
		"choice": "take_gift", "target_asset_id": clGiftFrom(t, h, prepIdx),
	})
	require.Equalf(t, http.StatusOK, code, "own-seat take_gift: %v", body)

	m2, err := h.q.GetMarginaliaByID(t.Context(), otherMarg)
	require.NoError(t, err)
	require.True(t, m2.IsTorn)
	require.NotNil(t, m2.TornByID)
	assert.Equal(t, h.tg.Players[prepIdx].ID, *m2.TornByID, "the tear is the preparer's character's")
	assert.Contains(t, unseenKinds(t, h, prepIdx, other), "note_torn", "the preparer did not choose it")
	assert.NotContains(t, unseenKinds(t, h, partnerIdx, other), "note_torn", "the demander chose it")
	requireLogContaining(t, h, demandedBy(h, partnerIdx, prepIdx)+" ", "their partner's peer")
}

// ── The carve-outs: a player acting in their own role is not a stand-in ──────
//
// A mar is picked in each player's own role, so a perform-steps winner who also
// holds the mar seat breaks as themselves and learns what the break uncovers. These
// pin the `ownBreak` calls on those two paths while a demand is active: swapping
// them for `breakerFor` would send the secrets to the preparer.

// Spread Rumors' mar: the target asset's owner breaks a marginalia on the preparer's
// main character. Here that owner is also the demand's perform-steps winner.
func TestStandInSecrets_SpreadRumors_MarBreakIsTheActorsOwnRole(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan, prepIdx, actorIdx, _, _ := srMar(t, h)
	thirdIdx := 3 - prepIdx - actorIdx
	demanderWins(h, plan.ID, actorIdx)
	mc := h.mainCharacterID(prepIdx)
	marg, _ := seedTwoNotes(t, h, mc)
	secretID := h.seedSecret(mc, thirdIdx, "what the third player knows of the preparer")

	h.post(actorIdx, srPath(plan.ID, "sr-counter-rumor"),
		map[string]any{"text": "Her accuser keeps a second set of books."})
	h.makeChoiceAs(actorIdx, plan.ID, marOutcome, []string{"break_target"})
	code, body := h.post(actorIdx, srPath(plan.ID, "break-target"), map[string]any{"marginalia_id": marg})
	require.Equalf(t, http.StatusOK, code, "the mar actor breaks the main character: %v", body)

	h.assertSecretVisible("the breaker, acting in their own role, learns", mc, secretID, actorIdx)
	rows, err := h.q.ListVisibleSecrets(t.Context(), dbgen.ListVisibleSecretsParams{
		AssetID: mc, PlayerID: h.tg.Players[prepIdx].ID,
	})
	require.NoError(t, err)
	assert.Empty(t, rows, "the preparer is not who broke it")
	m, err := h.q.GetMarginaliaByID(t.Context(), marg)
	require.NoError(t, err)
	require.NotNil(t, m.TornByID)
	assert.Equal(t, h.tg.Players[actorIdx].ID, *m.TornByID, "torn_by is the breaker")
}

// Chronicle Histories' mar: every player picks one option in their own role. The
// perform-steps winner picks break_artifact as themselves.
func TestStandInSecrets_Chronicle_MarBreakIsThePickersOwnRole(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	notes := "the lost charter"
	plan := h.prepare(PreparePlanRequest{PlanType: model.PlanChronicleHistories, PreparationNotes: &notes})
	prepIdx := h.preparerIdxFor(plan.ID)
	standIdx, thirdIdx := (prepIdx+1)%3, (prepIdx+2)%3
	saPinKnowledgeRank(t, h, plan.PreparerID, 3)
	artifact, margs := chSeedArtifact(t, h, thirdIdx, "ancient codex", 2)
	secretID := h.seedSecret(artifact, thirdIdx, "the codex's margin")
	demanderWins(h, plan.ID, standIdx)

	h.jumpToRow(*plan.RowNumber)
	require.Nil(t, h.resolve(plan.ID))
	roll := chCastRoll(t, h, plan.ID, artifact)
	h.forceRoll(roll.ID, "mar", roll.Difficulty-1)

	marPath := planPath(plan.ID, "mar-choice")
	for i := range 3 {
		pick := map[string]any{"choice": "echo_present"}
		if i == standIdx {
			pick = map[string]any{"choice": "break_artifact", "asset_id": artifact, "marginalia_id": margs[0]}
		}
		code, body := h.post(i, marPath, pick)
		require.Equalf(t, http.StatusOK, code, "player %d picks: %v", i, body)
	}

	h.assertSecretVisible("the picker, acting in their own role, learns", artifact, secretID, standIdx)
	rows, err := h.q.ListVisibleSecrets(t.Context(), dbgen.ListVisibleSecretsParams{
		AssetID: artifact, PlayerID: h.tg.Players[prepIdx].ID,
	})
	require.NoError(t, err)
	assert.Empty(t, rows, "the preparer did not break it")
	m, err := h.q.GetMarginaliaByID(t.Context(), margs[0])
	require.NoError(t, err)
	require.NotNil(t, m.TornByID)
	assert.Equal(t, h.tg.Players[standIdx].ID, *m.TornByID)
}
