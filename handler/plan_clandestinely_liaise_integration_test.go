//go:build integration

// handler/plan_clandestinely_liaise_integration_test.go — Things We Share
// mechanical-effect coverage for Clandestinely Liaise. Guards the rules-correct
// behaviour added after the audit:
//
//   - all five options target the PARTNER's assets (validated server-side).
//   - break_peer tears the breaker's chosen marginalia on the partner's peer
//     via breakMarginalia (auto-destroy on the last), and the breaker may be a
//     different player than the owner.
//   - take_gift transfers a partner NON-peer and broadcasts AssetTakenPayload.
//   - foreign / wrong-type targets are rejected.

package handler

import (
	"context"
	"encoding/json"
	"net/http"
	"strconv"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
	"uneasy/game"
	"uneasy/model"
)

// clMeeting bundles a prepared liaison plan with the two meeting peers (one per
// player) and a tearable marginalia on each — what most Things We Share tests
// need to drive update_peer / break_peer. The meeting peers are only the convenient
// default target: the options take any of the partner's peers (see the tests below).
type clMeeting struct {
	plan           dbgen.Plan
	preparerPeerID int64
	preparerMargID int64
	partnerPeerID  int64
	partnerMargID  int64
}

// clDriveToThingsWeShare prepares a Clandestinely Liaise between players[0]
// (preparer) and players[1] (partner) with a meeting peer from each retinue,
// runs the delay reveal, and advances to the things_we_share phase.
func clDriveToThingsWeShare(t *testing.T, h *planLifecycle) clMeeting {
	t.Helper()
	ctx := context.Background()

	// Each player brings a specific peer to the meeting.
	preparerPeer, preparerMarg := h.seedPeerWithMarginalia(0, "preparer's confidant")
	partnerPeer, partnerMarg := h.seedPeerWithMarginalia(1, "partner's confidant")

	notes := "a meeting under the bridge"
	partnerID := h.tg.Players[1].ID
	plan := h.prepare(PreparePlanRequest{
		PlanType:         model.PlanClandestinelyLiaise,
		TargetPlayerID:   &partnerID,
		PreparerPeerID:   &preparerPeer,
		PartnerPeerID:    &partnerPeer,
		PreparationNotes: &notes,
	})

	// Delay reveal: both participants submit a face; the plan then gets a row.
	rd := loadResolutionData(plan.ResolutionData)
	ld := rd.EnsureLiaise()
	require.NotNil(t, ld.DelayRevealID, "delay reveal must be created at prep")
	require.Equal(t, preparerPeer, *ld.PreparerPeerID, "preparer peer stored at prep")
	require.Equal(t, partnerPeer, *ld.PartnerPeerID, "partner peer stored at prep")
	clSubmitReveal(t, h, *ld.DelayRevealID, 0, 2) // preparer
	clSubmitReveal(t, h, *ld.DelayRevealID, 1, 2) // partner

	// Jump to the resolved row and kick off resolution.
	refreshed, err := h.q.GetPlanByID(ctx, plan.ID)
	require.NoError(t, err)
	require.NotNil(t, refreshed.RowNumber, "row should be set after delay reveal")
	h.jumpToRow(*refreshed.RowNumber)
	require.Nil(t, h.resolve(plan.ID), "CL has no dice roll")

	// together_at_last → secrets_we_keep (the only manually-advanced phase).
	clAdvance(t, h, plan.ID)
	// Both keep a secret (any owned un-leveraged asset; the seeded MC works).
	// The second keep-secret auto-advances secrets_we_keep → things_we_share.
	clKeepSecret(t, h, plan.ID, 0)
	clKeepSecret(t, h, plan.ID, 1)

	refreshed, err = h.q.GetPlanByID(ctx, plan.ID)
	require.NoError(t, err)
	rd2 := loadResolutionData(refreshed.ResolutionData)
	require.Equal(t, string(LiaiseThingsWeShare), string(rd2.EnsureLiaise().Phase),
		"the second keep-secret submission must auto-advance to things_we_share")
	return clMeeting{
		plan:           refreshed,
		preparerPeerID: preparerPeer,
		preparerMargID: preparerMarg,
		partnerPeerID:  partnerPeer,
		partnerMargID:  partnerMarg,
	}
}

// clSubmitReveal drives the real reveal-submit endpoint so the delay-reveal
// completion side effects (row assignment) run.
func clSubmitReveal(t *testing.T, h *planLifecycle, revealID int64, playerIdx int, face int16) {
	t.Helper()
	path := "/api/reveals/" + strconv.FormatInt(revealID, 10) + "/submit"
	code, body := h.post(playerIdx, path, map[string]any{"face": face})
	require.Equalf(t, http.StatusOK, code, "reveal submit: %v", body)
}

// clFacesSeen is each entry's face as playerIdx reads the reveal, nil where hidden.
func clFacesSeen(t *testing.T, h *planLifecycle, playerIdx int, revealID int64) map[int64]any {
	t.Helper()
	code, body := h.get(playerIdx, "/api/reveals/"+strconv.FormatInt(revealID, 10))
	require.Equalf(t, http.StatusOK, code, "get reveal: %v", body)
	seen := map[int64]any{}
	for _, raw := range body["entries"].([]any) {
		e := raw.(map[string]any)
		seen[int64(e["player_id"].(float64))] = e["face"]
	}
	return seen
}

// clPostRedelay is one seat's face in "When will I see you again?", through the
// liaison's own route.
func clPostRedelay(t *testing.T, h *planLifecycle, planID int64, playerIdx int, face int16) {
	t.Helper()
	code, body := h.post(playerIdx, clPath(planID, "redelay-reveal"), map[string]any{"face": face})
	require.Equalf(t, http.StatusOK, code, "redelay reveal: %v", body)
}

func clAdvance(t *testing.T, h *planLifecycle, planID int64) {
	t.Helper()
	clAdvanceAs(t, h, planID, 0)
}

// clAdvanceAs presses advance-liaise as players[idx]: the preparer, or the Make
// Demands winner of the perform option standing in for them.
func clAdvanceAs(t *testing.T, h *planLifecycle, planID int64, idx int) {
	t.Helper()
	path := "/api/plans/" + strconv.FormatInt(planID, 10) + "/advance-liaise"
	code, body := h.post(idx, path, nil)
	require.Equalf(t, http.StatusOK, code, "advance-liaise: %v", body)
}

func clKeepSecret(t *testing.T, h *planLifecycle, planID int64, playerIdx int) {
	t.Helper()
	// Use the player's main character (seeded by the harness) to bear the secret.
	mc, err := h.q.GetMainCharacterByOwner(context.Background(), dbgen.GetMainCharacterByOwnerParams{
		GameID: h.tg.Game.ID, OwnerID: h.tg.Players[playerIdx].ID,
	})
	require.NoError(t, err)
	path := "/api/plans/" + strconv.FormatInt(planID, 10) + "/keep-secret"
	code, body := h.post(playerIdx, path, map[string]any{"asset_id": mc.ID})
	require.Equalf(t, http.StatusOK, code, "keep-secret: %v", body)
}

// TestLiaise_KeepSecret_RejectsDuplicateSubmission proves the keep-secret
// handler guards against a double-write: a second submission by the same
// participant (a stale client after a refresh, a retry, or a direct API call) is
// rejected with 409 and no second secret is written. Without the guard a second
// secret would land on a second asset and a duplicate KeptSecrets entry would be
// appended.
func TestLiaise_KeepSecret_RejectsDuplicateSubmission(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	ctx := context.Background()

	// Drive a liaison into the secrets_we_keep phase (mirrors the first half of
	// clDriveToThingsWeShare, stopping before both secrets are kept).
	preparerPeer, _ := h.seedPeerWithMarginalia(0, "preparer's confidant")
	partnerPeer, _ := h.seedPeerWithMarginalia(1, "partner's confidant")

	notes := "a meeting under the bridge"
	partnerID := h.tg.Players[1].ID
	plan := h.prepare(PreparePlanRequest{
		PlanType:         model.PlanClandestinelyLiaise,
		TargetPlayerID:   &partnerID,
		PreparerPeerID:   &preparerPeer,
		PartnerPeerID:    &partnerPeer,
		PreparationNotes: &notes,
	})

	rd := loadResolutionData(plan.ResolutionData)
	ld := rd.EnsureLiaise()
	require.NotNil(t, ld.DelayRevealID, "delay reveal must be created at prep")
	clSubmitReveal(t, h, *ld.DelayRevealID, 0, 2) // preparer
	clSubmitReveal(t, h, *ld.DelayRevealID, 1, 2) // partner

	refreshed, err := h.q.GetPlanByID(ctx, plan.ID)
	require.NoError(t, err)
	require.NotNil(t, refreshed.RowNumber, "row should be set after delay reveal")
	h.jumpToRow(*refreshed.RowNumber)
	require.Nil(t, h.resolve(plan.ID), "CL has no dice roll")

	// together_at_last → secrets_we_keep.
	clAdvance(t, h, plan.ID)

	// The preparer's main character bears the secret on the first submission.
	mc, err := h.q.GetMainCharacterByOwner(ctx, dbgen.GetMainCharacterByOwnerParams{
		GameID: h.tg.Game.ID, OwnerID: h.tg.Players[0].ID,
	})
	require.NoError(t, err)
	secretsBefore, err := h.q.ListSecretsByAsset(ctx, mc.ID)
	require.NoError(t, err)

	keepPath := "/api/plans/" + strconv.FormatInt(plan.ID, 10) + "/keep-secret"

	// First submission succeeds.
	code, body := h.post(0, keepPath, map[string]any{"asset_id": mc.ID})
	require.Equalf(t, http.StatusOK, code, "first keep-secret should succeed: %v", body)

	// Second submission by the SAME player is rejected.
	code, body = h.post(0, keepPath, map[string]any{"asset_id": mc.ID})
	assert.Equalf(t, http.StatusConflict, code,
		"a second keep-secret by the same player must be rejected: %v", body)

	// Exactly one secret was written on the asset (one more than before).
	secretsAfter, err := h.q.ListSecretsByAsset(ctx, mc.ID)
	require.NoError(t, err)
	assert.Len(t, secretsAfter, len(secretsBefore)+1,
		"exactly one secret must be written despite the duplicate submission")

	// The pick is announced once, by the generic secret line: the author and the
	// asset, never the text.
	posts, err := h.q.ListGamePosts(ctx, h.tg.Game.ID)
	require.NoError(t, err)
	announced := 0
	for _, p := range posts {
		if p.SystemCode != nil && *p.SystemCode == "secret.written" {
			announced++
			assert.Contains(t, p.Body, mc.Name, "the line names the asset holding the secret")
			assert.NotContains(t, p.Body, notes, "the meeting's text stays out of the log")
		}
	}
	assert.Equal(t, 1, announced, "one keep-secret, one secret.written line")

	// resolution_data carries a single KeptSecrets entry for the preparer.
	refreshed, err = h.q.GetPlanByID(ctx, plan.ID)
	require.NoError(t, err)
	rdAfter := loadResolutionData(refreshed.ResolutionData)
	ldAfter := rdAfter.EnsureLiaise()
	preparerEntries := 0
	for _, ks := range ldAfter.KeptSecrets {
		if ks.PlayerID == h.tg.Players[0].ID {
			preparerEntries++
		}
	}
	assert.Equal(t, 1, preparerEntries, "exactly one KeptSecrets entry for the preparer")
}

// TestLiaise_ShareChoice_RejectsResubmitAfterBothIn proves the share-choice
// phase guard makes the Things We Share step refresh-safe. Once both
// participants have submitted, the phase auto-advances to "when will I see you
// again", so a stale client re-prompted after a refresh (or a retry) cannot
// re-run a share-choice — the second pass rides the phase check and is rejected
// with 409, applying no further effect. This is the share-choice analogue of
// the keep-secret double-write guard (TestLiaise_KeepSecret_RejectsDuplicateSubmission).
func TestLiaise_ShareChoice_RejectsResubmitAfterBothIn(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	ctx := context.Background()
	m := clDriveToThingsWeShare(t, h)

	sharePath := "/api/plans/" + strconv.FormatInt(m.plan.ID, 10) + "/share-choice"

	// Both participants look at their partner's meeting peer — narrative-only
	// (no asset is torn or moved). The second submission auto-advances the
	// phase out of things_we_share.
	code, body := h.post(0, sharePath, map[string]any{
		"choice": "look_at_secret", "target_asset_id": m.partnerPeerID,
	})
	require.Equalf(t, http.StatusOK, code, "preparer look_at_secret: %v", body)
	code, body = h.post(1, sharePath, map[string]any{
		"choice": "look_at_secret", "target_asset_id": m.preparerPeerID,
	})
	require.Equalf(t, http.StatusOK, code, "partner look_at_secret: %v", body)

	// The phase advanced past things_we_share once both were in.
	refreshed, err := h.q.GetPlanByID(ctx, m.plan.ID)
	require.NoError(t, err)
	rd := loadResolutionData(refreshed.ResolutionData)
	phase := rd.EnsureLiaise().Phase
	require.NotEqualf(t, string(LiaiseThingsWeShare), string(phase),
		"both submissions must auto-advance out of things_we_share (got %q)", phase)

	// A stale re-submit by a participant is now rejected by the phase guard.
	code, body = h.post(0, sharePath, map[string]any{
		"choice": "look_at_secret", "target_asset_id": m.partnerPeerID,
	})
	assert.Equalf(t, http.StatusConflict, code,
		"a re-submitted share-choice after the phase advanced must 409: %v", body)
}

// TestLiaise_ShareChoice_RejectsForeignTarget proves Things We Share options
// must target the PARTNER's assets — a third party's asset is rejected.
func TestLiaise_ShareChoice_RejectsForeignTarget(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	m := clDriveToThingsWeShare(t, h)

	// players[2] is not a participant; their asset is an invalid look_at_secret
	// target (look_at_secret accepts any asset type, so ownership is what trips).
	foreign, _ := h.seedPeerWithMarginalia(2, "outsider's peer")

	sharePath := "/api/plans/" + strconv.FormatInt(m.plan.ID, 10) + "/share-choice"
	code, body := h.post(0, sharePath, map[string]any{
		"choice": "look_at_secret", "target_asset_id": foreign,
	})
	assert.Equalf(t, http.StatusForbidden, code,
		"targeting a non-partner's asset should 403: %v", body)
}

// TestLiaise_ShareChoice_TakeGift_RejectsPeer proves take_gift must be a
// non-peer.
func TestLiaise_ShareChoice_TakeGift_RejectsPeer(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	m := clDriveToThingsWeShare(t, h)

	partnerPeer, _ := h.seedPeerWithMarginalia(1, "partner's peer")
	sharePath := "/api/plans/" + strconv.FormatInt(m.plan.ID, 10) + "/share-choice"
	code, body := h.post(0, sharePath, map[string]any{
		"choice": "take_gift", "target_asset_id": partnerPeer,
	})
	assert.Equalf(t, http.StatusBadRequest, code, "gift must be non-peer: %v", body)
}

// TestLiaise_ShareChoice_BreakPartnerPeer_AutoDestroys proves break_peer tears
// the chosen marginalia on the PARTNER's peer and auto-destroys on the last,
// applied once both players submit.
func TestLiaise_ShareChoice_BreakPartnerPeer_AutoDestroys(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	ctx := context.Background()
	m := clDriveToThingsWeShare(t, h)

	// Preparer (player 0) breaks one of the PARTNER's (player 1) peers: here the meeting peer.
	partnerPeer, partnerMarg := m.partnerPeerID, m.partnerMargID
	// Partner (player 1) takes a gift from the preparer (player 0) — needs a
	// non-peer owned by player 0.
	gift, err := h.q.CreateAsset(ctx, dbgen.CreateAssetParams{
		GameID: h.tg.Game.ID, OwnerID: h.tg.Players[0].ID,
		CreatorID: h.tg.Players[0].ID, AssetType: model.AssetArtifact, Name: "preparer's trinket",
	})
	require.NoError(t, err)
	giftID := gift.ID

	sharePath := "/api/plans/" + strconv.FormatInt(m.plan.ID, 10) + "/share-choice"

	// Preparer: break partner's meeting peer at the chosen marginalia.
	code, body := h.post(0, sharePath, map[string]any{
		"choice": "break_peer", "target_asset_id": partnerPeer, "target_marginalia_id": partnerMarg,
	})
	require.Equalf(t, http.StatusOK, code, "preparer break_peer: %v", body)

	// Effects haven't applied yet (partner hasn't submitted).
	stillThere, err := h.q.GetMarginaliaByID(ctx, partnerMarg)
	require.NoError(t, err)
	assert.False(t, stillThere.IsTorn, "effects apply only once both submit")

	// Partner: take the preparer's non-peer gift. This is the second submission,
	// so both effects now apply.
	code, body = h.post(1, sharePath, map[string]any{
		"choice": "take_gift", "target_asset_id": giftID,
	})
	require.Equalf(t, http.StatusOK, code, "partner take_gift: %v", body)

	// Partner's peer lost its last marginalia → destroyed.
	destroyed, err := h.q.GetAssetByID(ctx, partnerPeer)
	require.NoError(t, err)
	assert.True(t, destroyed.IsDestroyed, "breaking the last marginalia destroys the peer")

	// Gift transferred to the partner (player 1).
	movedGift, err := h.q.GetAssetByID(ctx, giftID)
	require.NoError(t, err)
	assert.Equal(t, h.tg.Players[1].ID, movedGift.OwnerID, "gift should belong to the partner now")
}

// TestLiaise_TakeGift_KeepAssetsDemandScoping proves a resolved Make Demands
// keep_assets winner intercepts the PREPARER's take_gift (the gift lands with the
// demander), while the PARTNER's own take from the preparer is left untouched —
// only the preparer's gains are the demand's to claim.
func TestLiaise_TakeGift_KeepAssetsDemandScoping(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	ctx := context.Background()
	m := clDriveToThingsWeShare(t, h)

	// A non-peer each player can gift the other.
	partnerGift, err := h.q.CreateAsset(ctx, dbgen.CreateAssetParams{
		GameID: h.tg.Game.ID, OwnerID: h.tg.Players[1].ID,
		CreatorID: h.tg.Players[1].ID, AssetType: model.AssetArtifact, Name: "partner's locket",
	})
	require.NoError(t, err)
	preparerGift, err := h.q.CreateAsset(ctx, dbgen.CreateAssetParams{
		GameID: h.tg.Game.ID, OwnerID: h.tg.Players[0].ID,
		CreatorID: h.tg.Players[0].ID, AssetType: model.AssetArtifact, Name: "preparer's trinket",
	})
	require.NoError(t, err)

	// Player 2 holds a resolved, made demand against the liaison with keep_assets.
	h.seedMadeDemand(2, m.plan.ID, game.DemandOptionWinners{
		game.DemandOptionKeepAssets: h.tg.Players[2].ID,
	})

	sharePath := "/api/plans/" + strconv.FormatInt(m.plan.ID, 10) + "/share-choice"

	// Partner (1) takes the preparer's trinket; no effects until both submit.
	code, body := h.post(1, sharePath, map[string]any{
		"choice": "take_gift", "target_asset_id": preparerGift.ID,
	})
	require.Equalf(t, http.StatusOK, code, "partner take_gift: %v", body)

	// Preparer (0) takes the partner's locket — second submission applies both.
	code, body = h.post(0, sharePath, map[string]any{
		"choice": "take_gift", "target_asset_id": partnerGift.ID,
	})
	require.Equalf(t, http.StatusOK, code, "preparer take_gift: %v", body)

	// Preparer's gain is intercepted by the demand winner (player 2).
	movedLocket, err := h.q.GetAssetByID(ctx, partnerGift.ID)
	require.NoError(t, err)
	assert.Equal(t, h.tg.Players[2].ID, movedLocket.OwnerID,
		"keep_assets demand winner should receive the preparer's gift")

	// The partner's take from the preparer is unaffected — it stays with the partner.
	movedTrinket, err := h.q.GetAssetByID(ctx, preparerGift.ID)
	require.NoError(t, err)
	assert.Equal(t, h.tg.Players[1].ID, movedTrinket.OwnerID,
		"partner's own take must not be redirected by the demand")
}

// TestLiaise_ShareChoice_UpdatePeer_RewritesMarginalia proves update_peer edits
// (rewrites) one marginalia on the partner's meeting peer — it does NOT tear it
// (tearing is reserved for break_peer). The authored text applies once both
// players submit.
func TestLiaise_ShareChoice_UpdatePeer_RewritesMarginalia(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	ctx := context.Background()
	m := clDriveToThingsWeShare(t, h)

	sharePath := "/api/plans/" + strconv.FormatInt(m.plan.ID, 10) + "/share-choice"

	// Preparer (0) rewrites a note on the partner's (1) meeting peer.
	const newText = "now sworn to a rival house"
	code, body := h.post(0, sharePath, map[string]any{
		"choice": "update_peer", "target_asset_id": m.partnerPeerID,
		"target_marginalia_id": m.partnerMargID, "update_text": newText,
	})
	require.Equalf(t, http.StatusOK, code, "preparer update_peer: %v", body)

	// Not applied until both submit.
	before, err := h.q.GetMarginaliaByID(ctx, m.partnerMargID)
	require.NoError(t, err)
	assert.NotEqual(t, newText, before.Text, "effects apply only once both submit")

	// Partner (1) rewrites a note on the preparer's (0) meeting peer.
	code, body = h.post(1, sharePath, map[string]any{
		"choice": "update_peer", "target_asset_id": m.preparerPeerID,
		"target_marginalia_id": m.preparerMargID, "update_text": "a closely guarded ally",
	})
	require.Equalf(t, http.StatusOK, code, "partner update_peer: %v", body)

	// The note was rewritten, not torn, and the peer survives (no destruction).
	after, err := h.q.GetMarginaliaByID(ctx, m.partnerMargID)
	require.NoError(t, err)
	assert.Equal(t, newText, after.Text)
	assert.False(t, after.IsTorn, "update rewrites, never tears")
	peer, err := h.q.GetAssetByID(ctx, m.partnerPeerID)
	require.NoError(t, err)
	assert.False(t, peer.IsDestroyed, "updating a note never destroys the peer")

	// The second share submission auto-advances things_we_share →
	// when_will_i_see_you_again and creates the redelay reveal — no manual
	// advance click. (Pre-fix the preparer had to press "Advance" here.)
	refreshed, err := h.q.GetPlanByID(ctx, m.plan.ID)
	require.NoError(t, err)
	rd := loadResolutionData(refreshed.ResolutionData)
	ld := rd.EnsureLiaise()
	assert.Equal(t, string(LiaiseWhenWillISeeYouAgain), string(ld.Phase),
		"both share-choices in → auto-advance to when_will_i_see_you_again")
	require.NotNil(t, ld.RedelayRevealID, "redelay reveal must be created on auto-advance")
}

// TestLiaise_ShareChoice_UpdatePeer_RequiresMarginaliaAndText proves update_peer
// is rejected without a target marginalia or without replacement text.
func TestLiaise_ShareChoice_UpdatePeer_RequiresMarginaliaAndText(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	m := clDriveToThingsWeShare(t, h)
	sharePath := "/api/plans/" + strconv.FormatInt(m.plan.ID, 10) + "/share-choice"

	// Missing marginalia.
	code, body := h.post(0, sharePath, map[string]any{
		"choice": "update_peer", "target_asset_id": m.partnerPeerID, "update_text": "x",
	})
	assert.Equalf(t, http.StatusBadRequest, code, "update_peer needs a marginalia: %v", body)

	// Missing replacement text.
	code, body = h.post(0, sharePath, map[string]any{
		"choice": "update_peer", "target_asset_id": m.partnerPeerID,
		"target_marginalia_id": m.partnerMargID,
	})
	assert.Equalf(t, http.StatusBadRequest, code, "update_peer needs update_text: %v", body)
}

// ── Update / break: any of the partner's peers (owner, 2026-12-06, p.69) ─────
//
// Whoever updates or breaks their partner's peer chooses which. The meeting peer is
// only the default a screen starts from; the server accepts any peer the partner
// owns that is alive and has an untorn note.

// clSharePath is the share-choice route of a plan.
func clSharePath(planID int64) string { return clPath(planID, "share-choice") }

// clPreparerGift is a gift the preparer's seat can answer with, so a test can fill the
// partner's seat and reveal both picks.
func clPreparerGift(t *testing.T, h *planLifecycle) int64 { return clGiftFrom(t, h, 0) }

func TestLiaise_ShareChoice_BreakPeer_AnyPartnerPeer(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	ctx := context.Background()
	m := clDriveToThingsWeShare(t, h)

	// A second peer the partner owns that is NOT the meeting peer. It has two notes,
	// so one tear leaves it alive.
	other, otherMarg := h.seedPeerWithMarginalia(1, "partner's other peer")
	clSecondNote(t, h, other)

	code, body := h.post(0, clSharePath(m.plan.ID), map[string]any{
		"choice": "break_peer", "target_asset_id": other, "target_marginalia_id": otherMarg,
	})
	require.Equalf(t, http.StatusOK, code, "break a non-meeting partner peer: %v", body)
	code, body = h.post(1, clSharePath(m.plan.ID), map[string]any{
		"choice": "take_gift", "target_asset_id": clPreparerGift(t, h),
	})
	require.Equalf(t, http.StatusOK, code, "partner take_gift: %v", body)

	torn, err := h.q.GetMarginaliaByID(ctx, otherMarg)
	require.NoError(t, err)
	assert.True(t, torn.IsTorn, "the chosen peer's note is torn")
	meeting, err := h.q.GetMarginaliaByID(ctx, m.partnerMargID)
	require.NoError(t, err)
	assert.False(t, meeting.IsTorn, "the meeting peer is untouched: the chooser picked another")
	peer, err := h.q.GetAssetByID(ctx, other)
	require.NoError(t, err)
	assert.False(t, peer.IsDestroyed, "a second note keeps the peer alive")
	requireLogContaining(t, h, "their partner's peer")
}

func TestLiaise_ShareChoice_UpdatePeer_AnyPartnerPeer(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	ctx := context.Background()
	m := clDriveToThingsWeShare(t, h)
	other, otherMarg := h.seedPeerWithMarginalia(1, "partner's other peer")

	code, body := h.post(0, clSharePath(m.plan.ID), map[string]any{
		"choice": "update_peer", "target_asset_id": other, "target_marginalia_id": otherMarg,
		"update_text": "now a double agent",
	})
	require.Equalf(t, http.StatusOK, code, "update a non-meeting partner peer: %v", body)
	code, body = h.post(1, clSharePath(m.plan.ID), map[string]any{
		"choice": "take_gift", "target_asset_id": clPreparerGift(t, h),
	})
	require.Equalf(t, http.StatusOK, code, "partner take_gift: %v", body)

	got, err := h.q.GetMarginaliaByID(ctx, otherMarg)
	require.NoError(t, err)
	assert.Equal(t, "now a double agent", got.Text)
	assert.False(t, got.IsTorn, "an update rewrites, never tears")
	meeting, err := h.q.GetMarginaliaByID(ctx, m.partnerMargID)
	require.NoError(t, err)
	assert.Equal(t, "a note", meeting.Text, "the meeting peer is untouched")
}

// The partner's main character is a peer like any other: breaking its last note
// destroys it (the owner then replaces it once the plan ends).
func TestLiaise_ShareChoice_BreakPeer_PartnersMainCharacter(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	ctx := context.Background()
	m := clDriveToThingsWeShare(t, h)
	mc := h.mainCharacterID(1)
	note, err := h.q.CreateMarginalia(ctx, dbgen.CreateMarginaliaParams{AssetID: mc, Position: 1, Text: "the heir"})
	require.NoError(t, err)
	mcNote := note.ID

	code, body := h.post(0, clSharePath(m.plan.ID), map[string]any{
		"choice": "break_peer", "target_asset_id": mc, "target_marginalia_id": mcNote,
	})
	require.Equalf(t, http.StatusOK, code, "break the partner's main character: %v", body)
	code, body = h.post(1, clSharePath(m.plan.ID), map[string]any{
		"choice": "take_gift", "target_asset_id": clPreparerGift(t, h),
	})
	require.Equalf(t, http.StatusOK, code, "partner take_gift: %v", body)

	got, err := h.q.GetAssetByID(ctx, mc)
	require.NoError(t, err)
	assert.True(t, got.IsDestroyed, "the last note torn destroys the main character")
}

// The ruling widens the partner's peers, nothing else: a peer a third player owns, a
// partner's non-peer asset and a torn note are still refused, and a tab on old code
// that sends the meeting peer is still accepted.
func TestLiaise_ShareChoice_UpdateBreak_StillRefuseWhatIsNotThePartnersLivePeer(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	ctx := context.Background()
	m := clDriveToThingsWeShare(t, h)
	path := clSharePath(m.plan.ID)

	thirdPeer, thirdMarg := h.seedPeerWithMarginalia(2, "a third player's peer")
	trinket, err := h.q.CreateAsset(ctx, dbgen.CreateAssetParams{
		GameID: h.tg.Game.ID, OwnerID: h.tg.Players[1].ID, CreatorID: h.tg.Players[1].ID,
		AssetType: model.AssetArtifact, Name: "partner's trinket",
	})
	require.NoError(t, err)
	tornPeer, tornMarg := h.seedPeerWithMarginalia(1, "partner's wrecked peer")
	_, err = h.q.TearMarginalia(ctx, dbgen.TearMarginaliaParams{ID: tornMarg})
	require.NoError(t, err)

	for _, choice := range []string{"break_peer", "update_peer"} {
		withText := func(b map[string]any) map[string]any {
			if choice == "update_peer" {
				b["update_text"] = "rewritten"
			}
			return b
		}
		code, body := h.post(0, path, withText(map[string]any{
			"choice": choice, "target_asset_id": thirdPeer, "target_marginalia_id": thirdMarg}))
		assert.Equalf(t, http.StatusForbidden, code, "%s: a third player's peer: %v", choice, body)
		code, body = h.post(0, path, withText(map[string]any{
			"choice": choice, "target_asset_id": trinket.ID, "target_marginalia_id": nil}))
		assert.Equalf(t, http.StatusBadRequest, code, "%s: a non-peer: %v", choice, body)
		code, body = h.post(0, path, withText(map[string]any{
			"choice": choice, "target_asset_id": tornPeer, "target_marginalia_id": tornMarg}))
		assert.Equalf(t, http.StatusConflict, code, "%s: a torn note: %v", choice, body)
		code, body = h.post(0, path, withText(map[string]any{
			"choice": choice, "target_asset_id": m.partnerPeerID}))
		assert.Equalf(t, http.StatusBadRequest, code, "%s: a note must be chosen: %v", choice, body)
	}

	// The old tab's pick, the meeting peer, is still valid.
	code, body := h.post(0, path, map[string]any{
		"choice": "break_peer", "target_asset_id": m.partnerPeerID, "target_marginalia_id": m.partnerMargID,
	})
	assert.Equalf(t, http.StatusOK, code, "the meeting peer stays a valid pick: %v", body)
}

// The pick is sealed until both are in: neither the first submitter's response, the
// partner's plan snapshot nor the table's frames say which peer was chosen.
func TestLiaise_ShareChoice_ChosenPeerIsSealedUntilBothSubmit(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	m := clDriveToThingsWeShare(t, h)
	other, otherMarg := h.seedPeerWithMarginalia(1, "partner's other peer")
	frames := captureFrames(t, h.manager, h.tg.Game.ID, h.tg.Players[1])

	code, body := h.post(0, clSharePath(m.plan.ID), map[string]any{
		"choice": "break_peer", "target_asset_id": other, "target_marginalia_id": otherMarg,
	})
	require.Equalf(t, http.StatusOK, code, "break: %v", body)
	assert.NotContains(t, body, "target_asset_id", "the response names no target")

	// The partner's snapshot of the plan: the liaison's own data says who has
	// submitted and nothing of what they chose.
	_, snap := h.get(1, "/api/plans/"+strconv.FormatInt(m.plan.ID, 10))
	liaise := snap["resolution_data"].(map[string]any)["liaise"].(map[string]any)
	for key := range liaise {
		assert.NotContainsf(t, key, "target", "the snapshot's liaise data carries no %q", key)
		assert.NotContainsf(t, key, "choice", "the snapshot's liaise data carries no %q", key)
	}
	assert.Contains(t, liaise, "share_submitter_ids", "who has submitted is public")
	rowSent := false
	for _, f := range frames() {
		rowSent = rowSent || strings.Contains(f, "share_submitter_ids")
		// plan.updated carries the plan row, whose own target column a liaison leaves null.
		assert.NotContains(t, strings.Replace(f, `"target_asset_id":null`, "", 1), "target_asset_id",
			"no frame carries the chosen peer before the reveal")
		assert.NotContains(t, f, "liaise.choices_revealed", "nothing is revealed with one pick in")
	}
	assert.True(t, rowSent, "the plan row went to the table, so the check above has read it")
	ld := clLiaiseData(t, h, m.plan.ID)
	assert.Equal(t, []int64{h.tg.Players[0].ID}, ld.ShareSubmitterIDs, "only who has submitted is recorded")
}

// Two taps at once from one seat, on two different peers: one pick stands, and once
// the partner is in exactly one of the two peers is touched.
func TestLiaise_SameSeatBreaksTwoPeersAtOnce_OneStands(t *testing.T) {
	for round := range raceRounds {
		h := newPlanLifecycle(t, 3)
		ctx := context.Background()
		m := clDriveToThingsWeShare(t, h)
		other, otherMarg := h.seedPeerWithMarginalia(1, "partner's other peer")
		clSecondNote(t, h, other)
		clSecondNote(t, h, m.partnerPeerID)

		res := fireTogether(
			clShareCall(h, 0, m.plan.ID, map[string]any{
				"choice": "break_peer", "target_asset_id": m.partnerPeerID, "target_marginalia_id": m.partnerMargID}),
			clShareCall(h, 0, m.plan.ID, map[string]any{
				"choice": "break_peer", "target_asset_id": other, "target_marginalia_id": otherMarg}),
		)
		for _, r := range res {
			assert.Equalf(t, http.StatusOK, r.code, "round %d: %v", round, r.body)
		}
		assert.Lenf(t, clLiaiseData(t, h, m.plan.ID).ShareSubmitterIDs, 1, "round %d: the seat is recorded once", round)
		code, body := h.post(1, clSharePath(m.plan.ID), map[string]any{
			"choice": "take_gift", "target_asset_id": clPreparerGift(t, h),
		})
		require.Equalf(t, http.StatusOK, code, "round %d: partner: %v", round, body)

		a, err := h.q.GetMarginaliaByID(ctx, m.partnerMargID)
		require.NoError(t, err)
		b, err := h.q.GetMarginaliaByID(ctx, otherMarg)
		require.NoError(t, err)
		assert.Equalf(t, 1, boolCount(a.IsTorn, b.IsTorn), "round %d: exactly one peer was broken", round)
		assert.Equalf(t, 1, clLogCount(t, h, "their partner's peer"), "round %d: one break announced", round)
	}
}

func boolCount(bs ...bool) int {
	n := 0
	for _, b := range bs {
		if b {
			n++
		}
	}
	return n
}

// TestLiaise_Prepare_RejectsPeerNotOwned proves prep validates each meeting peer
// belongs to the right player — a partner_peer_id the partner doesn't own fails.
func TestLiaise_Prepare_RejectsPeerNotOwned(t *testing.T) {
	h := newPlanLifecycle(t, 3)

	preparerPeer, _ := h.seedPeerWithMarginalia(0, "preparer's peer")
	// A peer owned by the PREPARER, wrongly passed as the partner's meeting peer.
	notPartnersPeer, _ := h.seedPeerWithMarginalia(0, "preparer's second peer")

	notes := "a meeting"
	partnerID := h.tg.Players[1].ID
	path := "/api/tables/" + strconv.FormatInt(h.tg.Game.ID, 10) + "/prepare-plan"
	h.finishTurnScene(h.focusPlayerIdx())
	code, body := h.post(h.focusPlayerIdx(), path, PreparePlanRequest{
		PlanType:         model.PlanClandestinelyLiaise,
		TargetPlayerID:   &partnerID,
		PreparerPeerID:   &preparerPeer,
		PartnerPeerID:    &notPartnersPeer,
		PreparationNotes: &notes,
	})
	assert.Equalf(t, http.StatusBadRequest, code,
		"partner's meeting peer must be owned by the partner: %v", body)
}

// TestLiaise_PrepareResponse_CarriesPartnerAndReveal proves the prepare-plan
// HTTP response carries the resolution_data fields OnPrepare writes —
// partner_id and delay_reveal_id. The plan.prepared broadcast reuses the same
// struct, and non-preparer clients rely solely on that broadcast (they don't
// refetch). Regression for a bug where the response/broadcast plan was a
// pre-OnPrepare snapshot, so observers saw a "?" partner and no waiting-on bar.
func TestLiaise_PrepareResponse_CarriesPartnerAndReveal(t *testing.T) {
	h := newPlanLifecycle(t, 3)

	preparerPeer, _ := h.seedPeerWithMarginalia(0, "preparer's confidant")
	partnerPeer, _ := h.seedPeerWithMarginalia(1, "partner's confidant")

	notes := "under a bridge"
	partnerID := h.tg.Players[1].ID
	path := "/api/tables/" + strconv.FormatInt(h.tg.Game.ID, 10) + "/prepare-plan"
	h.finishTurnScene(h.focusPlayerIdx())
	code, body := h.post(h.focusPlayerIdx(), path, PreparePlanRequest{
		PlanType:         model.PlanClandestinelyLiaise,
		TargetPlayerID:   &partnerID,
		PreparerPeerID:   &preparerPeer,
		PartnerPeerID:    &partnerPeer,
		PreparationNotes: &notes,
	})
	require.Equalf(t, http.StatusCreated, code, "prepare-plan failed: %v", body)

	// Inspect the response plan directly — NOT a DB refetch — since that is what
	// the broadcast ships to other clients.
	planBlob, _ := json.Marshal(body["plan"])
	var p dbgen.Plan
	require.NoError(t, json.Unmarshal(planBlob, &p))

	rd := loadResolutionData(p.ResolutionData)
	ld := rd.EnsureLiaise()
	require.NotNil(t, ld.PartnerID, "response plan must include partner_id")
	assert.Equal(t, partnerID, *ld.PartnerID)
	require.NotNil(t, ld.DelayRevealID, "response plan must include delay_reveal_id")
	require.NotNil(t, ld.PreparerPeerID, "response plan must include preparer_peer_id")
	assert.Equal(t, preparerPeer, *ld.PreparerPeerID)
	require.NotNil(t, ld.PartnerPeerID, "response plan must include partner_peer_id")
	assert.Equal(t, partnerPeer, *ld.PartnerPeerID)
}

// TestLiaise_GetReveal_PartialSubmission_ExposesRevealedAtNotFace proves the
// GET reveal endpoint lets clients tell who has submitted (revealed_at) before
// the reveal completes, WITHOUT leaking the hidden faces. Regression for a bug
// where clients keyed "has submitted" off face (always null pre-completion), so
// a submitting player got no feedback and the other player's waiting-on list
// never shrank.
func TestLiaise_GetReveal_PartialSubmission_ExposesRevealedAtNotFace(t *testing.T) {
	h := newPlanLifecycle(t, 3)

	preparerPeer, _ := h.seedPeerWithMarginalia(0, "preparer's confidant")
	partnerPeer, _ := h.seedPeerWithMarginalia(1, "partner's confidant")

	notes := "under a bridge"
	partnerID := h.tg.Players[1].ID
	plan := h.prepare(PreparePlanRequest{
		PlanType:         model.PlanClandestinelyLiaise,
		TargetPlayerID:   &partnerID,
		PreparerPeerID:   &preparerPeer,
		PartnerPeerID:    &partnerPeer,
		PreparationNotes: &notes,
	})
	rd := loadResolutionData(plan.ResolutionData)
	ld := rd.EnsureLiaise()
	require.NotNil(t, ld.DelayRevealID)
	revealID := *ld.DelayRevealID

	// Only the preparer (player 0) submits so far.
	clSubmitReveal(t, h, revealID, 0, 4)

	// The partner (player 1) reads the reveal.
	code, body := h.get(1, "/api/reveals/"+strconv.FormatInt(revealID, 10))
	require.Equalf(t, http.StatusOK, code, "get reveal: %v", body)

	assert.Equal(t, false, body["is_complete"], "reveal not complete after one submission")

	entries, ok := body["entries"].([]any)
	require.Truef(t, ok, "entries should be a list: %v", body["entries"])
	require.Len(t, entries, 2)

	preparerPID := float64(h.tg.Players[0].ID)
	partnerPID := float64(h.tg.Players[1].ID)
	for _, raw := range entries {
		e := raw.(map[string]any)
		switch e["player_id"] {
		case preparerPID:
			assert.NotNil(t, e["revealed_at"], "submitter's revealed_at must be set")
			assert.Nil(t, e["face"], "face stays hidden until the reveal completes")
		case partnerPID:
			assert.Nil(t, e["revealed_at"], "non-submitter's revealed_at must be null")
			assert.Nil(t, e["face"], "non-submitter has no face")
		default:
			t.Fatalf("unexpected entry player_id: %v", e["player_id"])
		}
	}

	// The submitter reading their OWN reveal sees their own face (it leaks
	// nothing) so the UI can keep the pick highlighted, but still not the
	// partner's, and the reveal is still incomplete.
	code, body = h.get(0, "/api/reveals/"+strconv.FormatInt(revealID, 10))
	require.Equalf(t, http.StatusOK, code, "get reveal as submitter: %v", body)
	assert.Equal(t, false, body["is_complete"])
	for _, raw := range body["entries"].([]any) {
		e := raw.(map[string]any)
		if e["player_id"] == preparerPID {
			assert.EqualValues(t, 4, e["face"], "submitter sees their own face")
		} else {
			assert.Nil(t, e["face"], "submitter still can't see the partner's face")
		}
	}
}

// TestLiaise_ShareChoice_MeetingPeerDestroyed_Graceful proves that if the
// meeting peer is destroyed before the liaison resolves, break_peer/update_peer
// fail gracefully (a clear 4xx, never a 500) rather than crashing.
func TestLiaise_ShareChoice_MeetingPeerDestroyed_Graceful(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	ctx := context.Background()
	m := clDriveToThingsWeShare(t, h)

	// The partner's meeting peer is destroyed in some other plan before the
	// liaison's Things We Share resolves.
	require.NoError(t, h.q.DestroyAsset(ctx, m.partnerPeerID))

	sharePath := "/api/plans/" + strconv.FormatInt(m.plan.ID, 10) + "/share-choice"
	code, body := h.post(0, sharePath, map[string]any{
		"choice": "break_peer", "target_asset_id": m.partnerPeerID, "target_marginalia_id": m.partnerMargID,
	})
	assert.GreaterOrEqualf(t, code, http.StatusBadRequest, "should reject: %v", body)
	assert.Lessf(t, code, http.StatusInternalServerError,
		"a destroyed meeting peer must be handled gracefully, not as a 500: %v", body)
}

// The update's no-op line is public, so it says what really happened: a note already torn
// is not "no longer exists" (the peer lives), while a destroyed peer is.
func TestLiaise_ShareChoice_UpdateNoop_SaysNoteTornOrPeerGone(t *testing.T) {
	for _, tc := range []struct {
		name    string
		undo    func(t *testing.T, h *planLifecycle, m clMeeting)
		want    string
		wantNot string
	}{
		{
			name: "the note was torn first",
			undo: func(t *testing.T, h *planLifecycle, m clMeeting) {
				_, err := h.q.TearMarginalia(t.Context(), dbgen.TearMarginaliaParams{ID: m.partnerMargID})
				require.NoError(t, err)
			},
			want:    "that note was already torn.",
			wantNot: "no longer exists",
		},
		{
			name: "the peer was destroyed first",
			undo: func(t *testing.T, h *planLifecycle, m clMeeting) {
				require.NoError(t, h.q.DestroyAsset(t.Context(), m.partnerPeerID))
			},
			want:    "it no longer exists.",
			wantNot: "already torn",
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			h := newPlanLifecycle(t, 3)
			m := clDriveToThingsWeShare(t, h)
			clSecondNote(t, h, m.partnerPeerID) // so the peer is alive when only the first note is torn

			code, body := h.post(0, clSharePath(m.plan.ID), map[string]any{
				"choice": "update_peer", "target_asset_id": m.partnerPeerID,
				"target_marginalia_id": m.partnerMargID, "update_text": "rewritten",
			})
			require.Equalf(t, http.StatusOK, code, "update: %v", body)
			tc.undo(t, h, m)
			code, body = h.post(1, clSharePath(m.plan.ID), map[string]any{
				"choice": "take_gift", "target_asset_id": clPreparerGift(t, h),
			})
			require.Equalf(t, http.StatusOK, code, "partner take_gift: %v", body)

			line := requireLogContaining(t, h, "could not update their partner's peer", tc.want)
			assert.NotContains(t, line, tc.wantNot)
		})
	}
}

// clDriveToRedelay drives a liaison through Things We Share (both players read
// the other's secret — the lowest-friction share choice) into the
// when_will_i_see_you_again phase, and returns the meeting plus the redelay
// reveal id ready for both faces.
func clDriveToRedelay(t *testing.T, h *planLifecycle) (clMeeting, int64) {
	t.Helper()
	m := clDriveToThingsWeShare(t, h)
	sharePath := "/api/plans/" + strconv.FormatInt(m.plan.ID, 10) + "/share-choice"

	// look_at_secret targets any partner-owned asset — each player peeks at the
	// other's meeting peer. The second submission auto-advances to the redelay.
	code, body := h.post(0, sharePath, map[string]any{
		"choice": "look_at_secret", "target_asset_id": m.partnerPeerID,
	})
	require.Equalf(t, http.StatusOK, code, "preparer look_at_secret: %v", body)
	code, body = h.post(1, sharePath, map[string]any{
		"choice": "look_at_secret", "target_asset_id": m.preparerPeerID,
	})
	require.Equalf(t, http.StatusOK, code, "partner look_at_secret: %v", body)

	refreshed, err := h.q.GetPlanByID(context.Background(), m.plan.ID)
	require.NoError(t, err)
	rd := loadResolutionData(refreshed.ResolutionData)
	ld := rd.EnsureLiaise()
	require.Equal(t, string(LiaiseWhenWillISeeYouAgain), string(ld.Phase),
		"both share-choices in → auto-advance to when_will_i_see_you_again")
	require.NotNil(t, ld.RedelayRevealID, "redelay reveal must exist")
	m.plan = refreshed
	return m, *ld.RedelayRevealID
}

// TestLiaise_Redelay_SchedulesFollowUp proves that completing the "When will I
// see you again?" reveal through the liaison's route finalizes the liaison: it marks the phase done and schedules
// a new Clandestinely Liaise plan on the result-delay row, carrying forward the
// same partner and meeting peers. Regression test for the soft-lock where the
// reveal completed but nothing downstream ran.
func TestLiaise_Redelay_SchedulesFollowUp(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	ctx := context.Background()
	m, _ := clDriveToRedelay(t, h)

	currentRow := h.tg.Game.CurrentRow
	preparerID := h.tg.Players[0].ID
	partnerID := h.tg.Players[1].ID

	// Sam=2, Charlie=1 → ceil(avg)=2, scheduling a meeting two rows ahead.
	clPostRedelay(t, h, m.plan.ID, 0, 2)
	clPostRedelay(t, h, m.plan.ID, 1, 1)

	// The liaison auto-resolves on the final reveal — no manual Complete step.
	refreshed, err := h.q.GetPlanByID(ctx, m.plan.ID)
	require.NoError(t, err)
	rd := loadResolutionData(refreshed.ResolutionData)
	ld := rd.EnsureLiaise()
	assert.Equal(t, string(LiaiseDone), string(ld.Phase),
		"completing the redelay reveal must finalize the liaison to done")
	assert.Equal(t, model.PlanResolved, refreshed.Status,
		"the liaison must auto-resolve when the redelay reveal finalizes")
	require.NotNil(t, refreshed.Result)
	assert.Equal(t, "make", *refreshed.Result, "a liaison always resolves as a make")

	// A follow-up Clandestinely Liaise was scheduled two rows ahead.
	wantRow := currentRow + 2
	plans, err := h.q.ListPlansByRow(ctx, dbgen.ListPlansByRowParams{
		GameID: h.tg.Game.ID, RowNumber: new(wantRow),
	})
	require.NoError(t, err)
	var followUp *dbgen.Plan
	for i := range plans {
		if plans[i].PlanType == model.PlanClandestinelyLiaise && plans[i].ID != m.plan.ID {
			followUp = &plans[i]
		}
	}
	require.NotNilf(t, followUp, "a follow-up liaison must be scheduled on row %d", wantRow)
	assert.Equal(t, preparerID, followUp.PreparerID, "same preparer")
	require.NotNil(t, followUp.TargetPlayerID)
	assert.Equal(t, partnerID, *followUp.TargetPlayerID, "same partner")

	// The follow-up carries forward both meeting peers (the same pair reconvenes).
	frd := loadResolutionData(followUp.ResolutionData)
	fld := frd.EnsureLiaise()
	require.NotNil(t, fld.PreparerPeerID)
	require.NotNil(t, fld.PartnerPeerID)
	assert.Equal(t, m.preparerPeerID, *fld.PreparerPeerID)
	assert.Equal(t, m.partnerPeerID, *fld.PartnerPeerID)
}

// TestLiaise_Redelay_CancelSchedulesNothing proves that when either player picks
// face 0, the redelay is cancelled: the liaison finalizes to done but no
// follow-up plan is scheduled.
func TestLiaise_Redelay_CancelSchedulesNothing(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	ctx := context.Background()
	m, _ := clDriveToRedelay(t, h)

	before, err := h.q.ListPlansByGame(ctx, h.tg.Game.ID)
	require.NoError(t, err)

	// The partner cancels with a 0.
	clPostRedelay(t, h, m.plan.ID, 0, 3)
	clPostRedelay(t, h, m.plan.ID, 1, 0)

	refreshed, err := h.q.GetPlanByID(ctx, m.plan.ID)
	require.NoError(t, err)
	rd := loadResolutionData(refreshed.ResolutionData)
	ld := rd.EnsureLiaise()
	assert.Equal(t, string(LiaiseDone), string(ld.Phase),
		"a cancelled redelay still finalizes the liaison to done")
	assert.Equal(t, model.PlanResolved, refreshed.Status,
		"a cancelled liaison still auto-resolves")

	after, err := h.q.ListPlansByGame(ctx, h.tg.Game.ID)
	require.NoError(t, err)
	assert.Len(t, after, len(before), "a face-0 cancel must not schedule a follow-up plan")
}

// TestLiaise_Redelay_OverflowSaysWhyNoMeetingIsPlanned: a redelay whose chosen
// delay lands past row 13 schedules nothing, like a face-0 cancel, but the log
// has to say which it was. Both used to post the same "parted ways" line, so a
// table that had simply asked for too long a wait read it as a deliberate
// parting. The 0-face line is unchanged.
func TestLiaise_Redelay_OverflowSaysWhyNoMeetingIsPlanned(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	ctx := context.Background()
	m, _ := clDriveToRedelay(t, h)

	before, err := h.q.ListPlansByGame(ctx, h.tg.Game.ID)
	require.NoError(t, err)

	// Row 12 plus a ceil-average delay of 3 is row 15: no room on the record.
	h.jumpToRow(12)
	clPostRedelay(t, h, m.plan.ID, 0, 2)
	clPostRedelay(t, h, m.plan.ID, 1, 3)

	refreshed, err := h.q.GetPlanByID(ctx, m.plan.ID)
	require.NoError(t, err)
	assert.Equal(t, model.PlanResolved, refreshed.Status, "an overflowing redelay still resolves the liaison")
	after, err := h.q.ListPlansByGame(ctx, h.tg.Game.ID)
	require.NoError(t, err)
	assert.Len(t, after, len(before), "an overflowing delay must not schedule a follow-up plan")

	lines := h.logBodies("plan.clandestinely_liaise")
	assert.Contains(
		t,
		lines,
		"The pair parted ways with no future meeting planned: the chosen delay landed past row 13.",
	)
	assert.NotContains(t, lines, "The pair parted ways with no future meeting planned.",
		"the bare line is for a deliberate zero; an overflow must give its cause")
}

// TestLiaise_PerformStepsWinnerDrivesPreparerSlot proves a Make Demands
// perform_steps win transfers ONLY the preparer's Things We Share slot to the
// winner (locking the preparer out), while the partner's slot stays the
// partner's. The winner's choice is recorded against the preparer's slot — so it
// targets the preparer's partner and its spoils flow as the preparer's — not the
// winner's own id.
func TestLiaise_PerformStepsWinnerDrivesPreparerSlot(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	ctx := context.Background()

	m := clDriveToThingsWeShare(t, h) // players[0] preparer, players[1] partner
	preparerID := h.tg.Players[0].ID
	partnerID := h.tg.Players[1].ID
	demanderIdx := 2

	// A resolved, made demand hands perform_steps to players[2].
	h.seedMadeDemand(demanderIdx, m.plan.ID, game.DemandOptionWinners{
		game.DemandOptionPerformSteps: h.tg.Players[demanderIdx].ID,
	})

	sharePath := "/api/plans/" + strconv.FormatInt(m.plan.ID, 10) + "/share-choice"

	// The preparer is locked out of their own share slot.
	code, body := h.post(0, sharePath, map[string]any{
		"choice": "look_at_secret", "target_asset_id": m.partnerPeerID,
	})
	require.Equalf(t, http.StatusForbidden, code, "preparer locked out of their share slot: %v", body)

	// The winner fills the preparer's slot, targeting the preparer's PARTNER.
	code, body = h.post(demanderIdx, sharePath, map[string]any{
		"choice": "look_at_secret", "target_asset_id": m.partnerPeerID,
	})
	require.Equalf(t, http.StatusOK, code, "winner drives the preparer's share slot: %v", body)

	// The partner's own slot is untouched — they still submit for themselves,
	// targeting the preparer's asset.
	code, body = h.post(1, sharePath, map[string]any{
		"choice": "look_at_secret", "target_asset_id": m.preparerPeerID,
	})
	require.Equalf(t, http.StatusOK, code, "partner still fills their own slot: %v", body)

	// The winner's choice was recorded against the PREPARER's slot (not the
	// winner's own id); the partner's under their own.
	choices, err := h.q.ListLiaiseChoicesByPlan(ctx, m.plan.ID)
	require.NoError(t, err)
	bySlot := map[int64]string{}
	for _, c := range choices {
		bySlot[c.PlayerID] = c.Choice
	}
	assert.Equal(t, "look_at_secret", bySlot[preparerID], "winner's choice recorded under the preparer's slot")
	assert.Equal(t, "look_at_secret", bySlot[partnerID], "partner's choice recorded under their own slot")
	_, winnerHasOwnRow := bySlot[h.tg.Players[demanderIdx].ID]
	assert.False(t, winnerHasOwnRow, "the winner does not get their own liaise-choice row")
}

// TestLiaise_KeepSecret_PickIsPublicImmediately: owner ruling 2026-11-01 — which
// asset holds a secret is public, so the first submitter's pick is visible to
// their partner (and anyone else) as soon as it lands, on every read path.
// Only the secret's text is gated. This replaces the earlier hidden-pick
// regression test (the first submitter's pick was masked until both were in).
func TestLiaise_KeepSecret_PickIsPublicImmediately(t *testing.T) {
	h := newPlanLifecycle(t, 2)
	ctx := context.Background()

	preparerPeer, _ := h.seedPeerWithMarginalia(0, "preparer's confidant")
	partnerPeer, _ := h.seedPeerWithMarginalia(1, "partner's confidant")

	notes := "a meeting under the bridge"
	partnerID := h.tg.Players[1].ID
	plan := h.prepare(PreparePlanRequest{
		PlanType:         model.PlanClandestinelyLiaise,
		TargetPlayerID:   &partnerID,
		PreparerPeerID:   &preparerPeer,
		PartnerPeerID:    &partnerPeer,
		PreparationNotes: &notes,
	})

	rd := loadResolutionData(plan.ResolutionData)
	ld := rd.EnsureLiaise()
	clSubmitReveal(t, h, *ld.DelayRevealID, 0, 2)
	clSubmitReveal(t, h, *ld.DelayRevealID, 1, 2)

	refreshed, err := h.q.GetPlanByID(ctx, plan.ID)
	require.NoError(t, err)
	h.jumpToRow(*refreshed.RowNumber)
	require.Nil(t, h.resolve(plan.ID), "CL has no dice roll")

	clAdvance(t, h, plan.ID) // together_at_last -> secrets_we_keep

	mc0, err := h.q.GetMainCharacterByOwner(ctx, dbgen.GetMainCharacterByOwnerParams{
		GameID: h.tg.Game.ID, OwnerID: h.tg.Players[0].ID,
	})
	require.NoError(t, err)
	frames := captureFrames(t, h.manager, h.tg.Game.ID, h.tg.Players[1])
	clKeepSecret(t, h, plan.ID, 0)
	assertSecretCreatedFrame(t, frames, mc0.ID) // the partner's open page hears of it

	planPath := "/api/plans/" + strconv.FormatInt(plan.ID, 10)

	// Which asset holds the secret is public by ruling (the count and the holder
	// are public; only the text is gated), so the partner — who has not
	// submitted — sees the pick on every read path: the single plan and the plans
	// list.
	code, body := h.get(1, planPath)
	require.Equalf(t, http.StatusOK, code, "get plan as partner: %v", body)
	keptSecrets := keptSecretsFromPlanResponse(t, body)
	require.Len(t, keptSecrets, 1, "one submission recorded so far")
	entry := keptSecrets[0].(map[string]any)
	assert.EqualValues(t, h.tg.Players[0].ID, entry["player_id"])
	assert.EqualValues(t, mc0.ID, entry["asset_id"], "the pick is public to the partner")

	gid := strconv.FormatInt(h.tg.Game.ID, 10)
	code, body = h.get(1, "/api/tables/"+gid+"/plans")
	require.Equalf(t, http.StatusOK, code, "list plans as partner: %v", body)
	for _, pl := range body["plans"].([]any) {
		pm := pl.(map[string]any)
		if int64(pm["id"].(float64)) != plan.ID {
			continue
		}
		var rdMap map[string]any
		require.NoError(t, json.Unmarshal([]byte(pm["resolution_data"].(string)), &rdMap))
		ks := keptSecretsFromPlanResponse(t, map[string]any{"resolution_data": rdMap})
		require.Len(t, ks, 1)
		assert.EqualValues(t, mc0.ID, ks[0].(map[string]any)["asset_id"], "plans list shows the pick")
	}

	// The text itself never reaches the partner.
	secrets, err := h.q.ListVisibleSecrets(
		ctx,
		dbgen.ListVisibleSecretsParams{AssetID: mc0.ID, PlayerID: h.tg.Players[1].ID},
	)
	require.NoError(t, err)
	assert.Empty(t, secrets, "the secret's text stays gated")
}

// keptSecretsFromPlanResponse digs resolution_data.liaise.kept_secrets out of
// a decoded GET /api/plans/:id response body.
func keptSecretsFromPlanResponse(t *testing.T, body map[string]any) []any {
	t.Helper()
	resData, ok := body["resolution_data"].(map[string]any)
	require.True(t, ok, "response missing resolution_data: %v", body)
	liaise, ok := resData["liaise"].(map[string]any)
	require.True(t, ok, "resolution_data missing liaise: %v", resData)
	kept, _ := liaise["kept_secrets"].([]any)
	return kept
}

// ── Seat model: Make Demands perform_steps on a liaison ──────────────────────
//
// A liaison has two SEATS (the preparer's and the partner's). A resolved, made
// demand's perform_steps winner stands in for the preparer, who is locked out. Two
// guards — keep-secret and redelay-reveal — tested only "is this caller the
// preparer or the partner?", so the winner was refused, the locked-out preparer was
// shown a form the server refused, and the step was performed by NOBODY: the row
// could never finish. The tests below drive the whole liaison as the winner.

// clPrepareAndResolve prepares a liaison between players[0] (preparer) and
// players[1] (partner), runs the delay reveal and kicks off resolution, leaving it
// in together_at_last.
func clPrepareAndResolve(t *testing.T, h *planLifecycle) clMeeting {
	t.Helper()
	ctx := context.Background()
	preparerPeer, preparerMarg := h.seedPeerWithMarginalia(0, "preparer's confidant")
	partnerPeer, partnerMarg := h.seedPeerWithMarginalia(1, "partner's confidant")
	notes := "a meeting under the bridge"
	partnerID := h.tg.Players[1].ID
	plan := h.prepare(PreparePlanRequest{
		PlanType:         model.PlanClandestinelyLiaise,
		TargetPlayerID:   &partnerID,
		PreparerPeerID:   &preparerPeer,
		PartnerPeerID:    &partnerPeer,
		PreparationNotes: &notes,
	})
	rd := loadResolutionData(plan.ResolutionData)
	ld := rd.EnsureLiaise()
	clSubmitReveal(t, h, *ld.DelayRevealID, 0, 2)
	clSubmitReveal(t, h, *ld.DelayRevealID, 1, 2)
	refreshed, err := h.q.GetPlanByID(ctx, plan.ID)
	require.NoError(t, err)
	h.jumpToRow(*refreshed.RowNumber)
	require.Nil(t, h.resolve(plan.ID), "CL has no dice roll")
	return clMeeting{
		plan: refreshed, preparerPeerID: preparerPeer, preparerMargID: preparerMarg,
		partnerPeerID: partnerPeer, partnerMargID: partnerMarg,
	}
}

// clPath is the URL of one of a plan's routes.
func clPath(planID int64, route string) string {
	return "/api/plans/" + strconv.FormatInt(planID, 10) + "/" + route
}

func clMC(t *testing.T, h *planLifecycle, playerIdx int) int64 {
	t.Helper()
	mc, err := h.q.GetMainCharacterByOwner(context.Background(), dbgen.GetMainCharacterByOwnerParams{
		GameID: h.tg.Game.ID, OwnerID: h.tg.Players[playerIdx].ID,
	})
	require.NoError(t, err)
	return mc.ID
}

func clLiaiseData(t *testing.T, h *planLifecycle, planID int64) *LiaiseResolutionData {
	t.Helper()
	plan, err := h.q.GetPlanByID(context.Background(), planID)
	require.NoError(t, err)
	rd := loadResolutionData(plan.ResolutionData)
	return rd.EnsureLiaise()
}

// TestLiaise_PerformStepsWinner_DrivesWholeLiaison walks a demanded liaison to
// completion as the winner (players[2]) and proves each step: the preparer is
// refused (and told so, not shown a dead form), the winner is admitted and fills
// the PREPARER's seat, and the Waiting-On bar names the winner — never the
// locked-out preparer — at every submit phase.
func TestLiaise_PerformStepsWinner_DrivesWholeLiaison(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	ctx := context.Background()
	preparerID, partnerID := h.tg.Players[0].ID, h.tg.Players[1].ID
	const winnerIdx = 2
	winnerID := h.tg.Players[winnerIdx].ID

	m := clPrepareAndResolve(t, h)
	h.seedMadeDemand(winnerIdx, m.plan.ID, game.DemandOptionWinners{
		game.DemandOptionPerformSteps: winnerID,
	})

	// Moving the meeting on is a step, so it is the Make Demands winner's too.
	clAdvanceAs(t, h, m.plan.ID, winnerIdx)
	keepPath := clPath(m.plan.ID, "keep-secret")

	// ── Secrets We Keep ──
	// Both seats are open; the bar names the WINNER (holding the preparer's seat)
	// and the partner — not the preparer.
	h.assertWaitees("keep-secret, nothing in", model.RowStateLiaiseResolving, winnerID, partnerID)

	preparerMC, winnerMC := clMC(t, h, 0), clMC(t, h, winnerIdx)
	code, body := h.post(0, keepPath, map[string]any{"asset_id": preparerMC})
	require.Equalf(t, http.StatusForbidden, code, "the locked-out preparer is refused: %v", body)
	assert.Contains(t, body["error"], "holds the preparer's slot", "and told why")

	code, body = h.post(winnerIdx, keepPath, map[string]any{"asset_id": winnerMC})
	assert.Equalf(t, http.StatusForbidden, code,
		"the winner cannot nominate their OWN asset for the preparer's seat: %v", body)

	code, body = h.post(winnerIdx, keepPath, map[string]any{"asset_id": preparerMC})
	require.Equalf(t, http.StatusOK, code, "the winner fills the preparer's seat: %v", body)
	assert.EqualValues(t, preparerID, body["seat"])

	code, body = h.post(winnerIdx, keepPath, map[string]any{"asset_id": preparerMC})
	assert.Equalf(t, http.StatusConflict, code, "the preparer's seat is already kept: %v", body)

	// Recorded under the SEAT (not the winner's id). The secret is authored by the
	// winner who typed it and granted to the preparer, whose character it is (principle 9:
	// the winner's own choice made it, so both read it).
	ld := clLiaiseData(t, h, m.plan.ID)
	require.Len(t, ld.KeptSecrets, 1)
	assert.Equal(t, preparerID, ld.KeptSecrets[0].PlayerID)
	secrets, err := h.q.ListSecretsByAsset(ctx, preparerMC)
	require.NoError(t, err)
	require.NotEmpty(t, secrets)
	assert.Equal(t, winnerID, secrets[len(secrets)-1].AuthorID)
	h.assertSecretVisible("the preparer reads it", preparerMC, secrets[len(secrets)-1].ID, 0)

	h.assertWaitees("keep-secret, partner owes", model.RowStateLiaiseResolving, partnerID)
	clKeepSecret(t, h, m.plan.ID, 1)
	assert.Equal(t, LiaiseThingsWeShare, clLiaiseData(t, h, m.plan.ID).Phase)

	// ── Things We Share ──
	sharePath := clPath(m.plan.ID, "share-choice")
	h.assertWaitees("share, nothing in", model.RowStateLiaiseResolving, winnerID, partnerID)
	code, body = h.post(0, sharePath, map[string]any{"choice": "look_at_secret", "target_asset_id": m.partnerPeerID})
	assert.Equalf(t, http.StatusForbidden, code, "the preparer is locked out of share: %v", body)
	code, body = h.post(
		winnerIdx,
		sharePath,
		map[string]any{"choice": "look_at_secret", "target_asset_id": m.partnerPeerID},
	)
	require.Equalf(t, http.StatusOK, code, "the winner picks for the preparer's seat: %v", body)
	code, body = h.post(1, sharePath, map[string]any{"choice": "look_at_secret", "target_asset_id": m.preparerPeerID})
	require.Equalf(t, http.StatusOK, code, "the partner picks for their own: %v", body)
	assert.Equal(t, LiaiseWhenWillISeeYouAgain, clLiaiseData(t, h, m.plan.ID).Phase)

	// ── When will I see you again? ──
	// The reveal's entries are keyed by seat, so the winner has none under their own
	// id. A route that went by player id refused them in play.
	redelayID := *clLiaiseData(t, h, m.plan.ID).RedelayRevealID
	revealPath := clPath(m.plan.ID, "redelay-reveal")
	h.assertWaitees("redelay, nothing in", model.RowStateLiaiseResolving, winnerID, partnerID)

	// The preparer IS a registered entry on this reveal, but the winner holds that
	// seat: being keyed by their id must not let them submit past the lock-out.
	code, body = h.post(0, revealPath, map[string]any{"face": 0})
	assert.Equalf(
		t,
		http.StatusForbidden,
		code,
		"the locked-out preparer is refused: %v",
		body,
	)

	code, body = h.post(winnerIdx, revealPath, map[string]any{"face": 0})
	require.Equalf(t, http.StatusOK, code, "the winner submits the preparer's redelay face: %v", body)
	h.assertWaitees("redelay, partner owes", model.RowStateLiaiseResolving, partnerID)

	// The winner sees the face they chose for that seat (a viewer always sees their
	// own pick) while the reveal is still open.
	assert.Equal(t, map[int64]any{preparerID: float64(0), partnerID: nil}, clFacesSeen(t, h, winnerIdx, redelayID),
		"a stand-in sees the face chosen for the seat they hold")
	assert.Equal(t, map[int64]any{preparerID: nil, partnerID: nil}, clFacesSeen(t, h, 0, redelayID),
		"the preparer they replaced sees neither, though the seat is under their id")
	assert.Equal(t, map[int64]any{preparerID: nil, partnerID: nil}, clFacesSeen(t, h, 1, redelayID),
		"the partner can't see the other seat's face")

	clPostRedelay(t, h, m.plan.ID, 1, 0)
	done, err := h.q.GetPlanByID(ctx, m.plan.ID)
	require.NoError(t, err)
	assert.Equal(t, model.PlanResolved, done.Status, "the demanded liaison runs to completion")
	assert.Equal(t, LiaiseDone, clLiaiseData(t, h, m.plan.ID).Phase)
}

// TestLiaise_PerformStepsWinner_RedelayViaLiaiseRoute proves the liaison's own
// redelay-reveal route (the second guard the report named) admits the winner too.
// The browser doesn't use it, but it is the documented API for the step.
func TestLiaise_PerformStepsWinner_RedelayViaLiaiseRoute(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	const winnerIdx = 2
	m := clDriveToThingsWeShare(t, h)
	h.seedMadeDemand(winnerIdx, m.plan.ID, game.DemandOptionWinners{
		game.DemandOptionPerformSteps: h.tg.Players[winnerIdx].ID,
	})
	sharePath := clPath(m.plan.ID, "share-choice")
	code, body := h.post(
		winnerIdx,
		sharePath,
		map[string]any{"choice": "look_at_secret", "target_asset_id": m.partnerPeerID},
	)
	require.Equalf(t, http.StatusOK, code, "winner share: %v", body)
	code, body = h.post(1, sharePath, map[string]any{"choice": "look_at_secret", "target_asset_id": m.preparerPeerID})
	require.Equalf(t, http.StatusOK, code, "partner share: %v", body)

	path := clPath(m.plan.ID, "redelay-reveal")
	code, body = h.post(0, path, map[string]any{"face": 0})
	assert.Equalf(t, http.StatusForbidden, code, "the locked-out preparer is refused: %v", body)
	code, body = h.post(winnerIdx, path, map[string]any{"face": 0})
	require.Equalf(t, http.StatusOK, code, "the winner is admitted: %v", body)
	assert.EqualValues(t, h.tg.Players[0].ID, body["player_id"], "recorded under the preparer's seat")
	code, body = h.post(1, path, map[string]any{"face": 0})
	require.Equalf(t, http.StatusOK, code, "partner: %v", body)

	done, err := h.q.GetPlanByID(context.Background(), m.plan.ID)
	require.NoError(t, err)
	assert.Equal(t, model.PlanResolved, done.Status)
}

// TestLiaise_DemanderIsPartner_HoldsBothSeats covers the case where the winner is
// ALSO the partner (Make Demands only forbids demanding against your own plan).
// They hold both seats; the old share guard always routed them to their own and
// left the preparer's seat unfillable by anyone. Every step is told apart by what
// it names: an asset's owner picks the seat for keep-secret, the target's owner for
// a share pick, the first open seat for a redelay face.
func TestLiaise_DemanderIsPartner_HoldsBothSeats(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	ctx := context.Background()
	preparerID, partnerID := h.tg.Players[0].ID, h.tg.Players[1].ID
	const dualIdx = 1 // the partner, who also won perform_steps

	m := clPrepareAndResolve(t, h)
	h.seedMadeDemand(dualIdx, m.plan.ID, game.DemandOptionWinners{
		game.DemandOptionPerformSteps: partnerID,
	})
	clAdvanceAs(t, h, m.plan.ID, dualIdx)

	// One player now owes everything: the bar names them once, not twice.
	h.assertWaitees("both seats open", model.RowStateLiaiseResolving, partnerID)

	// Secrets We Keep: an asset per seat.
	keepPath := clPath(m.plan.ID, "keep-secret")
	code, body := h.post(0, keepPath, map[string]any{"asset_id": clMC(t, h, 0)})
	require.Equalf(t, http.StatusForbidden, code, "the locked-out preparer is refused: %v", body)
	code, body = h.post(dualIdx, keepPath, map[string]any{"asset_id": clMC(t, h, dualIdx)})
	require.Equalf(t, http.StatusOK, code, "their own seat: %v", body)
	assert.EqualValues(t, partnerID, body["seat"])
	h.assertWaitees("one seat left", model.RowStateLiaiseResolving, partnerID)
	code, body = h.post(dualIdx, keepPath, map[string]any{"asset_id": clMC(t, h, 0)})
	require.Equalf(t, http.StatusOK, code, "and the preparer's seat: %v", body)
	assert.EqualValues(t, preparerID, body["seat"])
	require.Equal(t, LiaiseThingsWeShare, clLiaiseData(t, h, m.plan.ID).Phase)

	// Things We Share: each pick targets the OTHER seat's assets, which names the seat.
	sharePath := clPath(m.plan.ID, "share-choice")
	code, body = h.post(dualIdx, sharePath, map[string]any{"choice": "look_at_secret"})
	assert.Equalf(t, http.StatusBadRequest, code,
		"with two seats and no target there is nothing to tell them apart by: %v", body)
	code, body = h.post(
		dualIdx,
		sharePath,
		map[string]any{"choice": "look_at_secret", "target_asset_id": m.preparerPeerID},
	)
	require.Equalf(t, http.StatusOK, code, "as the partner's seat, targeting the preparer: %v", body)
	assert.EqualValues(t, partnerID, body["player_id"])
	code, body = h.post(
		dualIdx,
		sharePath,
		map[string]any{"choice": "look_at_secret", "target_asset_id": m.partnerPeerID},
	)
	require.Equalf(t, http.StatusOK, code, "as the preparer's seat, targeting the partner: %v", body)
	assert.EqualValues(t, preparerID, body["player_id"])
	require.Equal(t, LiaiseWhenWillISeeYouAgain, clLiaiseData(t, h, m.plan.ID).Phase)

	// Redelay: two faces, the second filling whichever seat is still open.
	revealPath := clPath(m.plan.ID, "redelay-reveal")
	code, body = h.post(dualIdx, revealPath, map[string]any{"face": 0})
	require.Equalf(t, http.StatusOK, code, "first face: %v", body)
	assert.EqualValues(t, partnerID, body["player_id"], "their own seat first")
	require.Equal(t, LiaiseWhenWillISeeYouAgain, clLiaiseData(t, h, m.plan.ID).Phase, "one seat is still open")
	code, body = h.post(dualIdx, revealPath, map[string]any{"face": 0})
	require.Equalf(t, http.StatusOK, code, "second face fills the other seat: %v", body)
	assert.EqualValues(t, preparerID, body["player_id"])

	done, err := h.q.GetPlanByID(ctx, m.plan.ID)
	require.NoError(t, err)
	assert.Equal(t, model.PlanResolved, done.Status, "the liaison finishes with one player at both seats")
}

// TestLiaise_NoDemand_SeatsAreUnchanged pins the ordinary case: with no demand the
// preparer and partner each fill their own seat, a third player holds none, and the
// bar names the two participants.
func TestLiaise_NoDemand_SeatsAreUnchanged(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	m := clPrepareAndResolve(t, h)
	clAdvance(t, h, m.plan.ID)

	keepPath := clPath(m.plan.ID, "keep-secret")
	code, body := h.post(2, keepPath, map[string]any{"asset_id": clMC(t, h, 2)})
	assert.Equalf(t, http.StatusForbidden, code, "an outsider holds no seat: %v", body)

	h.assertWaitees("two seats open", model.RowStateLiaiseResolving, h.tg.Players[0].ID, h.tg.Players[1].ID)
	clKeepSecret(t, h, m.plan.ID, 0)
	h.assertWaitees("preparer in", model.RowStateLiaiseResolving, h.tg.Players[1].ID)
}

// TestLiaise_Redelay_FollowUpPreparedOnCurrentRow proves that the follow-up
// meeting records the row the game is on when it is set up (prepared_at_row),
// not the future row it resolves on. The esteem lockout and the "prepared this
// plan on row N" copy both read prepared_at_row as "when it was prepared".
func TestLiaise_Redelay_FollowUpPreparedOnCurrentRow(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	m, _ := clDriveToRedelay(t, h)
	currentRow := h.tg.Game.CurrentRow

	clPostRedelay(t, h, m.plan.ID, 0, 2)
	clPostRedelay(t, h, m.plan.ID, 1, 1)

	followUp := clFollowUpOf(t, h, m.plan.ID, currentRow+2)
	assert.Equal(t, currentRow, followUp.PreparedAtRow,
		"the follow-up was prepared on the current row, not on the row it resolves on")
}

// TestLiaise_FollowUp_ThenSpreadPropagandaCensuresEsteem proves the esteem ban
// still works across a follow-up meeting: the preparer's next plan after the
// meeting is set up is Spread Propaganda, which mars with the esteem lockout on
// a later row. The lockout must apply, so an esteem plan is refused before the
// meeting's row is reached. This fails if the follow-up's prepared_at_row is
// later than the Spread Propaganda's, because the meeting then sorts first
// and clears the lockout.
func TestLiaise_FollowUp_ThenSpreadPropagandaCensuresEsteem(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	ctx := context.Background()
	m, _ := clDriveToRedelay(t, h)
	currentRow := h.tg.Game.CurrentRow
	preparerID := h.tg.Players[0].ID

	clPostRedelay(t, h, m.plan.ID, 0, 2)
	clPostRedelay(t, h, m.plan.ID, 1, 1)
	clFollowUpOf(t, h, m.plan.ID, currentRow+2)

	// The game moves on one row, and the preparer's Spread Propaganda is
	// prepared there and mars with the esteem lockout (option b "censured").
	laterRow := currentRow + 1
	require.NoError(t, h.q.SetCurrentRow(ctx, dbgen.SetCurrentRowParams{
		ID: h.tg.Game.ID, CurrentRow: laterRow,
	}))
	sp, err := h.q.CreatePlan(ctx, dbgen.CreatePlanParams{
		GameID:        h.tg.Game.ID,
		PlanType:      model.PlanSpreadPropaganda,
		Category:      model.CategoryEsteem,
		PreparerID:    preparerID,
		RowNumber:     new(laterRow),
		RowOrder:      0,
		PreparedAtRow: laterRow,
	})
	require.NoError(t, err)
	spData, _ := json.Marshal(map[string]any{"spread_propaganda": map[string]any{"esteem_lockout": true}})
	spDataStr := string(spData)
	require.NoError(t, h.q.SetPlanResolutionData(ctx, dbgen.SetPlanResolutionDataParams{
		ID: sp.ID, ResolutionData: &spDataStr,
	}))

	lockedOut, err := hasEsteemLockout(ctx, h.q, h.tg.Game.ID, preparerID)
	require.NoError(t, err)
	assert.True(t, lockedOut, "the Spread Propaganda mar must bar the next esteem plan")

	game, err := h.q.GetGameByID(ctx, h.tg.Game.ID)
	require.NoError(t, err)
	handler, ok := GetHandler(model.PlanSpreadRumors)
	require.True(t, ok)
	why, _, _ := planIneligibilityReason(boardFor(t, h.q, game.ID), &game, preparerID,
		model.PlanSpreadRumors, handler, lockedOut)
	assert.Equal(t, ineligibleCensured, why.Code,
		"an esteem plan is refused while the lockout holds, before the meeting's row")
}

// clFollowUpOf returns the follow-up Clandestinely Liaise scheduled on row, and
// fails the test unless it exists.
func clFollowUpOf(t *testing.T, h *planLifecycle, originalID int64, row int16) dbgen.Plan {
	t.Helper()
	plans, err := h.q.ListPlansByRow(context.Background(), dbgen.ListPlansByRowParams{
		GameID: h.tg.Game.ID, RowNumber: new(row),
	})
	require.NoError(t, err)
	for i := range plans {
		if plans[i].PlanType == model.PlanClandestinelyLiaise && plans[i].ID != originalID {
			return plans[i]
		}
	}
	require.Failf(t, "missing follow-up", "a follow-up liaison must be scheduled on row %d", row)
	return dbgen.Plan{}
}
