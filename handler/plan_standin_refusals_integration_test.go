//go:build integration

// handler/plan_standin_refusals_integration_test.go — the refusal messages a Make
// Demands perform-steps winner (the stand-in) reads when a request they send breaks
// a rule about the preparer's (or host's) things.
//
// The stand-in fills the preparer's seat, so a refusal that says "your" about the
// preparer's asset would tell the stand-in it is theirs. Each message below names
// no one (or names the preparer or host, the player whose thing it is). One test
// per message: the stand-in drives the real route, the demand is in place, and the
// test asserts the text the stand-in reads.

package handler

import (
	"net/http"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// assertRefusal checks a refused request's status and the error text it returns.
func assertRefusal(t *testing.T, code int, body map[string]any, wantCode int, wantMsg string) {
	t.Helper()
	require.Equalf(t, wantCode, code, "refusal status: %v", body)
	assert.Equal(t, wantMsg, body["error"], "the text the stand-in reads")
}

// ── Spread Propaganda (mar) ───────────────────────────────────────────────────

// The give-peer picks a peer that is not the preparer's.
func TestStandInRefusal_SpreadPropaganda_GivePeer(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan, prepIdx := spPrepareToMar(t, h)
	standIdx, thirdIdx := (prepIdx+1)%3, (prepIdx+2)%3
	demanderWins(h, plan.ID, standIdx)
	h.makeChoiceAs(standIdx, plan.ID, "mar", []string{"give_peer"})

	foreign := h.seedPeer(thirdIdx, "the third player's peer")
	code, body := h.post(standIdx, planPath(plan.ID, "give-peer"), map[string]any{
		"peer_asset_id": foreign, "to_player_id": h.tg.Players[thirdIdx].ID,
	})
	assertRefusal(t, code, body, http.StatusForbidden, "peer must be one of the preparer's assets")
}

// The break-self tears a note on an asset that is not the preparer's.
func TestStandInRefusal_SpreadPropaganda_BreakSelf(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan, prepIdx := spPrepareToMar(t, h)
	standIdx, thirdIdx := (prepIdx+1)%3, (prepIdx+2)%3
	demanderWins(h, plan.ID, standIdx)
	h.makeChoiceAs(standIdx, plan.ID, "mar", []string{"break_self"})

	_, marg := h.seedPeerWithMarginalia(thirdIdx, "the third player's peer")
	code, body := h.post(standIdx, planPath(plan.ID, "break-self"), map[string]any{"marginalia_id": marg})
	assertRefusal(t, code, body, http.StatusForbidden, "the asset must be one of the preparer's assets")
}

// ── Exchange Courtiers (make) ─────────────────────────────────────────────────

// An option above the preparer's margin is refused when the stand-in makes the choice.
func TestStandInRefusal_ExchangeCourtiers_MarginOption(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan, prepIdx, _, _, _, rollID, difficulty := ecToRoll(t, h)
	standIdx := (prepIdx + 2) % 3
	// Margin 0: a bare make, so conspiracy (level 2) is beyond it.
	h.forceRoll(rollID, "make", int16(difficulty))
	demanderWins(h, plan.ID, standIdx)

	code, body := h.post(standIdx, planPath(plan.ID, "make-choice"),
		map[string]any{"result": "make", "choices": []string{"conspiracy"}})
	assertRefusal(t, code, body, http.StatusUnprocessableEntity,
		`option "conspiracy" is beyond the roll's margin of 0 — pick a lower option`)
}

// ── Host Festivity ────────────────────────────────────────────────────────────

// hfStandInHost prepares a Host Festivity with a stand-in driving the host's steps.
// It returns the plan id, the host's index, and the stand-in's index.
func hfStandInHost(t *testing.T, h *planLifecycle) (planID int64, hostIdx, standIdx int) {
	t.Helper()
	plan, hostIdx := hfPrepareToSocializing(t, h)
	standIdx = (hostIdx + 1) % len(h.tg.Players)
	demanderWins(h, plan.ID, standIdx)
	return plan.ID, hostIdx, standIdx
}

// hfStandInInsisted is hfStandInHost after a guest insists on a host mar, so the
// host's insisted mar waits for the stand-in to choose it. It returns the guest's
// index (the insister) as well.
func hfStandInInsisted(t *testing.T, h *planLifecycle) (planID int64, hostIdx, standIdx, insisterIdx int) {
	t.Helper()
	planID, hostIdx, standIdx = hfStandInHost(t, h)
	insisterIdx = (hostIdx + 2) % len(h.tg.Players)
	hfGuestRoll(t, h, planID, insisterIdx, "make", "spread_rumor", map[string]any{"rumor_text": "a whisper"})
	code, body := h.post(insisterIdx, hfPath(planID, "insist-host-mar"), nil)
	require.Equalf(t, http.StatusOK, code, "guest insists on the host: %v", body)
	return planID, hostIdx, standIdx, insisterIdx
}

// take_center_peer names a peer that is not in the centre.
func TestStandInRefusal_HostFestivity_TakeCenterPeerNotInCentre(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	planID, hostIdx, standIdx := hfStandInHost(t, h)
	off := h.seedPeer((hostIdx+2)%len(h.tg.Players), "a peer off the centre")

	code, body := h.post(standIdx, hfPath(planID, "host-choice"),
		map[string]any{"choice": "take_center_peer", "asset_id": off})
	assertRefusal(t, code, body, http.StatusBadRequest, "asset is not available to take into a retinue")
}

// take_center_peer on a draft that is no longer in the centre.
func TestStandInRefusal_HostFestivity_TakeCenterDraftGone(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	planID, _, standIdx := hfStandInHost(t, h)

	code, body := h.post(standIdx, hfPath(planID, "host-choice"),
		map[string]any{"choice": "take_center_peer", "draft_id": "not-a-real-draft"})
	assertRefusal(t, code, body, http.StatusBadRequest, "that peer is no longer available to take into a retinue")
}

// The host's disagreement names a peer that the insisting guest owns, not the host.
func TestStandInRefusal_HostFestivity_DisagreementForeignPeer(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	planID, _, standIdx, insisterIdx := hfStandInInsisted(t, h)
	foreign := h.seedPeer(insisterIdx, "the insister's peer")

	code, body := h.post(standIdx, hfPath(planID, "resolve-host-mar"), map[string]any{
		"insister_id": h.tg.Players[insisterIdx].ID, "mar_option": "disagreement", "asset_id": foreign,
	})
	assertRefusal(t, code, body, http.StatusBadRequest,
		"a disagreement must be with one of the marred player's own peers")
}

// The host's disagreement names the host's own main character.
func TestStandInRefusal_HostFestivity_DisagreementMainCharacter(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	planID, hostIdx, standIdx, insisterIdx := hfStandInInsisted(t, h)
	mcID, _ := hfSeedMCMarginalia(t, h, hostIdx, 1)

	code, body := h.post(standIdx, hfPath(planID, "resolve-host-mar"), map[string]any{
		"insister_id": h.tg.Players[insisterIdx].ID, "mar_option": "disagreement", "asset_id": mcID,
	})
	assertRefusal(t, code, body, http.StatusBadRequest,
		"a main character can't have a disagreement with themselves — pick another peer")
}

// The host's break_self tears a note that is not on the host's main character.
func TestStandInRefusal_HostFestivity_BreakSelfNoteOffMainCharacter(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	planID, hostIdx, standIdx, insisterIdx := hfStandInInsisted(t, h)
	_, marg := h.seedPeerWithMarginalia(hostIdx, "the host's peer")

	code, body := h.post(standIdx, hfPath(planID, "resolve-host-mar"), map[string]any{
		"insister_id": h.tg.Players[insisterIdx].ID, "mar_option": "break_self", "marginalia_id": marg,
	})
	assertRefusal(t, code, body, http.StatusBadRequest,
		"marginalia does not belong to the main character")
}

// A second host make, once the host has none left to take.
func TestStandInRefusal_HostFestivity_NoExtraMakes(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	planID, _, standIdx := hfStandInHost(t, h)
	path := hfPath(planID, "host-choice")

	code, body := h.post(standIdx, path, map[string]any{
		"choice": "introduce_peer", "peer_name": "First Gift", "peer_marginalia": []string{"a trait"},
	})
	require.Equalf(t, http.StatusOK, code, "the host's one make: %v", body)

	code, body = h.post(standIdx, path, map[string]any{
		"choice": "introduce_peer", "peer_name": "Second Gift", "peer_marginalia": []string{"a trait"},
	})
	assertRefusal(t, code, body, http.StatusConflict, "the host has no extra makes left to take")
}

// ── Clandestinely Liaise (Things We Share) ────────────────────────────────────

// A Things We Share option that targets the preparer's own peer, not the partner's.
func TestStandInRefusal_Liaise_ThingsWeShareTargetsPartner(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	const standIdx = 2
	m := clDriveToThingsWeShare(t, h)
	demanderWins(h, m.plan.ID, standIdx)

	code, body := h.post(standIdx, clPath(m.plan.ID, "share-choice"), map[string]any{
		"choice": "break_peer", "target_asset_id": m.preparerPeerID, "target_marginalia_id": m.preparerMargID,
	})
	assertRefusal(t, code, body, http.StatusForbidden,
		"Things We Share options target the other player's assets")
}

// The partner fills their own seat and targets their own peer. The other player
// for that seat is the preparer, so the refusal must name "the other player", not
// "the preparer's partner" (which would be the partner themselves).
func TestStandInRefusal_Liaise_ThingsWeShareFromThePartnersSeat(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	const partnerIdx = 1
	m := clDriveToThingsWeShare(t, h)

	code, body := h.post(partnerIdx, clPath(m.plan.ID, "share-choice"), map[string]any{
		"choice": "break_peer", "target_asset_id": m.partnerPeerID, "target_marginalia_id": m.partnerMargID,
	})
	assertRefusal(t, code, body, http.StatusForbidden,
		"Things We Share options target the other player's assets")
}
