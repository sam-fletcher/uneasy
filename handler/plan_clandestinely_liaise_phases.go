package handler

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"slices"

	dbgen "uneasy/db/gen"
	"uneasy/model"
)

// ── Advance Liaise ────────────────────────────────────────────────────────────

// clAdvanceLiaiseHandler handles POST /api/plans/:planId/advance-liaise.
//
// The preparer advances the liaise to the next phase, or the Make Demands winner
// of the perform option does in their place (pressing it is a step, not a fact
// about whose plan it is; design principle 9). Valid transitions:
//
//	together_at_last → secrets_we_keep
//	secrets_we_keep  → things_we_share   (only after both keep-secret submitted)
//	things_we_share  → when_will_i_see_you_again (only after both share-choice submitted)
func clAdvanceLiaiseHandler(deps *PlanDeps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		_, plan, ok := requirePlanPreparerOrStandIn(w, r, deps.Q, model.PlanClandestinelyLiaise)
		if !ok {
			return
		}
		if plan.PlanType != model.PlanClandestinelyLiaise {
			respondErr(w, http.StatusBadRequest, "advance-liaise is only for Clandestinely Liaise")
			return
		}
		if !requireDemandAimSettled(w, r, deps.Q, plan) {
			return
		}
		if plan.Status != model.PlanResolving {
			respondErr(w, http.StatusConflict, "plan is not in resolving status")
			return
		}

		// Locked like the submissions it follows: the share-choice that finishes Things
		// We Share also opens the redelay reveal, and an advance overlapping it must see
		// that, not open a second reveal from an old copy.
		ctx := r.Context()
		var nextPhase LiaisePhase
		err := deps.InTx(ctx, func(tx *PlanDeps) error {
			var inErr error
			nextPhase, inErr = clAdvanceLiaiseInTx(ctx, tx.Q, plan.ID)
			return inErr
		})
		if err != nil {
			respondHTTPErr(w, r, err)
			return
		}

		broadcastEvent(ctx, deps.Manager, plan.GameID, model.EventLiaisePhaseChanged, model.LiaisePhaseChangedPayload{
			PlanID: plan.ID,
			Phase:  string(nextPhase),
		})

		// The preparer pressing it is the ordinary course; the Make Demands winner
		// doing it for them is worth a line, so the table can see who moved the meeting on.
		if standIn := clStandInAdvancer(ctx, deps.Q, plan); standIn != 0 {
			clLog(ctx, deps, plan, model.SeverityDefault, fmt.Sprintf(
				"%s moved the liaison on to %s.",
				demandActor(ctx, deps.Q, plan, plan.PreparerID), liaisePhaseLabel(nextPhase)))
		}

		// The new phase changes who the table is waiting on (e.g.
		// together_at_last names only whoever presses advance, but secrets_we_keep and
		// things_we_share name both participants). LiaisePhaseChanged alone only
		// refetches the plan on clients — it does not recompute row state — so
		// the WaitingOnBar would stay stale until a manual refresh. Recompute
		// and broadcast row state, as every other multi-actor sub-phase does.
		broadcastRowState(ctx, deps.Q, deps.Manager, plan.GameID)

		respond(w, http.StatusOK, map[string]any{
			"plan_id": plan.ID,
			"phase":   nextPhase,
		})
	}
}

// clAdvanceLiaiseInTx is advance-liaise's transaction (q is on it): lock the plan, check
// the transition is open on the row as it now stands, open the redelay reveal when
// entering that phase, and save the new phase.
func clAdvanceLiaiseInTx(ctx context.Context, q *dbgen.Queries, planID int64) (LiaisePhase, error) {
	plan, err := q.LockPlanForUpdate(ctx, planID)
	if err != nil {
		return "", fmt.Errorf("lock plan: %w", err)
	}
	if plan.Status != model.PlanResolving {
		return "", httpErr(http.StatusConflict, "plan is not in resolving status")
	}
	resData := loadResolutionData(plan.ResolutionData)
	ld := resData.EnsureLiaise()

	var nextPhase LiaisePhase
	// The terminal phases (WhenWillISeeYouAgain, Done) fall through to
	// default — advancing from them is intentionally an error.
	//nolint:exhaustive // terminal phases handled by default
	switch ld.Phase {
	case LiaiseTogetherAtLast:
		nextPhase = LiaiseSecretsWeKeep
	case LiaiseSecretsWeKeep:
		// Both players must have submitted keep-secret before advancing.
		if !clBothKeepSecretsSubmitted(*ld, plan.PreparerID) {
			return "", httpErr(http.StatusConflict, "both players must submit keep-secret before advancing")
		}
		nextPhase = LiaiseThingsWeShare
	case LiaiseThingsWeShare:
		// Both players must have submitted share-choice before advancing.
		count, cErr := q.CountLiaiseChoicesByPlan(ctx, plan.ID)
		if cErr != nil || count < 2 {
			return "", lookupErr(
				ctx,
				cErr,
				http.StatusConflict,
				"both players must submit share-choice before advancing",
			)
		}
		nextPhase = LiaiseWhenWillISeeYouAgain

		// Create the redelay reveal row if not already created.
		if err = clEnsureRedelayReveal(ctx, q, &plan, ld); err != nil {
			return "", fmt.Errorf("could not create redelay reveal: %w", err)
		}
	default:
		return "", httpErr(http.StatusConflict, fmt.Sprintf("cannot advance from phase %q", ld.Phase))
	}

	ld.Phase = nextPhase
	if err = saveResolutionData(ctx, q, plan.ID, resData); err != nil {
		return "", fmt.Errorf("could not save liaise phase: %w", err)
	}
	return nextPhase, nil
}

// clSecretHeader leads every stored Secrets We Keep secret: who the holder met,
// as "Met bob's Ser Ott", the OTHER seat's player and the peer they brought to the
// meeting. A secret outlives the meeting: whoever later looks under, takes or breaks
// the asset reads it, and without the name a player's "she asked about the ledger" can
// mean nothing. Who met whom is public from the preparation, so the header reveals
// nothing new, and the player is told it is added so they don't type it twice.
//
// The peer is named as it is now, at the time of writing. If the seat's meeting peer
// can't be found (never recorded, or gone from the game) it falls back to the other
// player alone, "Met bob", rather than leaving the secret unattributed. A destroyed
// peer is still found: its name is still what the meeting was with.
//
// The name is the OTHER player's, never the holder's: an earlier version named the
// holder, which made every secret say the holder met themself. Secrets stored by
// that version keep their old line; nothing rewrites them. Plain, not marked up:
// secret text is read on the asset's underside, not in the chat log, so it must not
// carry log markup. The panel previews this same line (liaiseSecretHeader in
// lib/plans/liaiseSecret.ts); keep the two in step.
func clSecretHeader(
	ctx context.Context,
	q *dbgen.Queries,
	plan *dbgen.Plan,
	ld *LiaiseResolutionData,
	seat int64,
) string {
	name := playerPlainName(ctx, q, clOtherParticipantID(plan, seat, *ld))
	if peerID := clPartnerMeetingPeerID(plan, seat, *ld); peerID != nil {
		if peer, err := q.GetAssetByID(ctx, *peerID); err == nil && peer.GameID == plan.GameID {
			return fmt.Sprintf("Met %s's %s", name, peer.Name)
		}
	}
	return "Met " + name
}

// clSecretText is what is stored: the header, then the words. A seat whose
// keep-secret arrived with no text (a tab that predates the text box) gets the
// prep note in the words' place, so both paths read alike. The note is public, so
// that line holds nothing the table doesn't know; it exists only so a liaison
// already in Secrets We Keep when the text box deployed can finish.
func clSecretText(
	ctx context.Context,
	q *dbgen.Queries,
	plan *dbgen.Plan,
	ld *LiaiseResolutionData,
	seat int64,
	written *string,
) string {
	words := ""
	switch {
	case written != nil:
		words = *written
	case plan.PreparationNotes != nil:
		words = *plan.PreparationNotes
	}
	return clSecretHeader(ctx, q, plan, ld, seat) + " — " + words
}

// clBothKeepSecretsSubmitted checks whether both participants have submitted
// their keep-secret choice.
func clBothKeepSecretsSubmitted(ld LiaiseResolutionData, preparerID int64) bool {
	prepSubmitted := false
	partnerSubmitted := false
	for _, ks := range ld.KeptSecrets {
		if ks.PlayerID == preparerID {
			prepSubmitted = true
		} else if ld.PartnerID != nil && ks.PlayerID == *ld.PartnerID {
			partnerSubmitted = true
		}
	}
	return prepSubmitted && partnerSubmitted
}

// ── Keep Secret ───────────────────────────────────────────────────────────────

// clKeepSecretHandler handles POST /api/plans/:planId/keep-secret.
//
// Phase 2 — Secrets We Keep: each seat (the preparer's and the partner's)
// nominates one of its own assets to hold the secret of this meeting and writes
// the meeting on its underside (the book's "write the meeting on the underside of
// that asset"). Which asset holds it is public the moment it is picked; only the
// secret's text is gated, and the text reaches nobody but its author: it is stored
// in a Secret and appears in no broadcast, no log line and no plan payload.
//
// Which seat a submission fills is read off the asset: the seat is its owner. That
// is what lets a perform_steps winner stand in for the preparer (they nominate
// one of the PREPARER's assets, recorded under the preparer's seat) and what lets
// a winner who is also the partner fill both seats, one asset each. See clSeatsFor.
// TODO: Should this reject destroyed assets? The UI is hiding them but what's the right call here?
//
// Request body: {"asset_id": N, "text": "the meeting, as the player wrote it"}
//
// text is required and must not be blank, but it is read as a pointer so that a tab
// that predates the text box (loaded before a deploy and still mid-liaison) can
// still submit: with no "text" key at all the server writes the prep note in its
// place (see clSecretText) instead of refusing a player who was never shown a box.
// A key that is present and blank is refused. Whatever is written, the stored secret
// starts with a header naming who the holder met (see clSecretHeader).
func clKeepSecretHandler(deps *PlanDeps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		plan, player, ok := requirePlanAccess(w, r, deps.Q)
		if !ok {
			return
		}
		if plan.PlanType != model.PlanClandestinelyLiaise {
			respondErr(w, http.StatusBadRequest, "keep-secret is only for Clandestinely Liaise")
			return
		}
		if plan.Status != model.PlanResolving {
			respondErr(w, http.StatusConflict, "plan is not in resolving status")
			return
		}

		var body struct {
			AssetID int64   `json:"asset_id"`
			Text    *string `json:"text"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.AssetID == 0 {
			respondErr(w, http.StatusBadRequest, "asset_id is required")
			return
		}
		// Checked before anything is stored, so a refused box leaves the seat open
		// for the player to write again.
		var sent *string
		if body.Text != nil {
			text, ok := textField(w, "text", *body.Text, maxNarrativeLen)
			if !ok {
				return
			}
			if text == "" {
				respondErr(w, http.StatusBadRequest, "write the meeting you are keeping secret")
				return
			}
			sent = &text
		}

		// Both seats submit "simultaneously", so the whole decision is one transaction
		// under the plan's row lock (clKeepSecretInTx): the phase, the seat, the
		// "already kept" guard, the secret, the record and the advance are read and
		// written from the locked row, and the second seat always sees the first.
		ctx := r.Context()
		var res clKeepSecretResult
		err := deps.InTx(ctx, func(tx *PlanDeps) error {
			var inErr error
			res, inErr = clKeepSecretInTx(ctx, tx.Q, plan.ID, player.ID, body.AssetID, sent)
			return inErr
		})
		if err != nil {
			respondHTTPErr(w, r, err)
			return
		}

		// The secret's text is in no announcement: asset and author ids only. The event
		// carries the stored author, who typed it. The log line names the character
		// whose seat it is: "At bob's demand, alice wrote a secret on X" when a Make
		// Demands winner wrote the preparer's seat, and just the typist for any other
		// seat (the demander can also be the partner, writing their own).
		by := ownBreak(player.ID)
		if res.seat == plan.PreparerID {
			by = breakerShown(ctx, deps.Q, plan, player.ID)
		}
		announceSecret(ctx, deps.Q, deps.Manager, res.asset, player.ID,
			secretNotice{Row: plan.RowNumber, PlanID: &plan.ID, By: by})
		if res.grantedTo != 0 {
			announceSecretGrant(ctx, deps.Manager, plan.GameID, res.asset.ID, res.grantedTo)
		}

		// The other participant must refetch the plan to see this submission.
		// Without this they'd be soft-locked on the secrets-we-keep panel until a
		// manual refresh.
		broadcastEvent(ctx, deps.Manager, plan.GameID, model.EventLiaiseKeepSecretSubmitted,
			model.LiaiseKeepSecretSubmittedPayload{PlanID: plan.ID})

		// When both are in we auto-advanced in the transaction; tell clients so their
		// panels move to Things We Share live (LiaisePhaseChanged drives a plan refetch).
		if res.bothKept {
			broadcastEvent(ctx, deps.Manager, plan.GameID, model.EventLiaisePhaseChanged,
				model.LiaisePhaseChangedPayload{PlanID: plan.ID, Phase: string(LiaiseThingsWeShare)})
		}

		// This submission narrows the acting set (the submitter no longer owes a
		// keep-secret; once both are in the phase moves on and names both share
		// pickers). KeepSecretSubmitted/PhaseChanged only trigger a plan refetch on
		// clients, not a row state recompute, so without this the WaitingOnBar
		// keeps naming the submitter until a manual refresh — the reported bug.
		broadcastRowState(ctx, deps.Q, deps.Manager, plan.GameID)

		respond(w, http.StatusOK, map[string]any{
			"plan_id":  plan.ID,
			"asset_id": body.AssetID,
			"seat":     res.seat,
		})
	}
}

// clKeepSecretResult is what a committed keep-secret leaves for the announcements.
type clKeepSecretResult struct {
	asset dbgen.Asset
	seat  int64
	// grantedTo is the seat granted a secret its stand-in wrote; 0 when the seat's
	// own player wrote it.
	grantedTo int64
	bothKept  bool
}

// clKeepSecretInTx is keep-secret's transaction (q is on it): lock the plan, then
// check the phase, the seat, the asset and the "already kept" guard on the row as it
// now stands, store the secret and record the choice, and, once both seats are in,
// move the phase on to Things We Share. The secret and the record land together, so a
// failed save leaves nothing for a retry to duplicate. A refusal comes back as an
// *httpError, which rolls everything back, the secret included.
//
// The secret is authored by whoever typed it, as Spread Rumors' hidden source is
// (srStoreSourceSecret). A stand-in who fills the preparer's seat is the author, and
// the preparer, whose character kept the secret, is granted it: both can read it, and
// only the preparer is told (the grant's blue dot). The stand-in's own choice made it,
// so it is no news to them (owner, 2026-12-06, principle 9 "What the demander knows").
// The grant is in this transaction, so a refused double tap leaves nothing behind.
// A seat's own player is both author and holder, and no grant is needed.
// sent is nil for a tab that sent no text (see clSecretText).
func clKeepSecretInTx(
	ctx context.Context, q *dbgen.Queries, planID, callerID, assetID int64, sent *string,
) (clKeepSecretResult, error) {
	plan, err := q.LockPlanForUpdate(ctx, planID)
	if err != nil {
		return clKeepSecretResult{}, fmt.Errorf("lock plan: %w", err)
	}
	if plan.Status != model.PlanResolving {
		return clKeepSecretResult{}, httpErr(http.StatusConflict, "plan is not in resolving status")
	}
	resData := loadResolutionData(plan.ResolutionData)
	ld := resData.EnsureLiaise()

	if ld.Phase != LiaiseSecretsWeKeep {
		return clKeepSecretResult{}, httpErr(http.StatusConflict, fmt.Sprintf(
			"keep-secret requires phase %q, currently %q", LiaiseSecretsWeKeep, ld.Phase))
	}

	// Only a seat-holder may submit: the partner, or whoever holds the
	// preparer's slot (the preparer, unless a perform_steps winner stands in).
	seats, err := clSeatsOrErr(ctx, q, &plan, ld, callerID, "keep-secret")
	if err != nil {
		return clKeepSecretResult{}, err
	}

	asset, err := q.GetAssetByID(ctx, assetID)
	if err != nil {
		return clKeepSecretResult{}, lookupErr(ctx, err, http.StatusNotFound, "asset not found")
	}
	if asset.GameID != plan.GameID {
		return clKeepSecretResult{}, httpErr(http.StatusBadRequest, "asset does not belong to this game")
	}
	// The asset's owner is the seat this fills; the caller must hold it.
	seat := asset.OwnerID
	if !slices.Contains(seats, seat) {
		return clKeepSecretResult{}, httpErr(http.StatusForbidden, "that asset belongs to a seat you are not filling")
	}

	// Reject a duplicate submission for this seat. The UI hides the form after
	// submitting (it derives "already kept" from the server-side kept_secrets),
	// so a stale client, a retry, a direct API call or a double tap is the only way to
	// reach here a second time — and without this guard it would write a second
	// secret on a second asset and append a duplicate KeptSecrets entry. Mirror
	// the share-choice idempotence guard below and Spread Rumors' principle
	// that a stale client can't write a duplicate.
	if slices.ContainsFunc(ld.KeptSecrets, func(ks KeptSecret) bool { return ks.PlayerID == seat }) {
		return clKeepSecretResult{}, httpErr(http.StatusConflict, "this seat has already submitted a keep-secret")
	}

	// The secret is what the player wrote, verbatim, under a header naming who
	// they met. Only a tab that sent no text gets the prep note in its place.
	secretText := clSecretText(ctx, q, &plan, ld, seat, sent)
	secret, err := createSecret(ctx, q, asset.ID, callerID, secretText)
	if err != nil {
		return clKeepSecretResult{}, fmt.Errorf("could not save keep-secret choice: %w", err)
	}
	var grantedTo int64
	if seat != callerID {
		if err = q.AddSecretVisibility(ctx, dbgen.AddSecretVisibilityParams{
			SecretID: secret.ID, PlayerID: seat,
		}); err != nil {
			return clKeepSecretResult{}, fmt.Errorf("could not show the preparer their secret: %w", err)
		}
		grantedTo = seat
	}
	ld.KeptSecrets = append(ld.KeptSecrets, KeptSecret{
		PlayerID: seat,
		AssetID:  assetID,
	})

	// Once both participants have nominated an asset, advance straight to
	// Things We Share. Secrets We Keep has no post-submission decision — each
	// pick is already logged as it lands — so a manual "Advance" click would be
	// pure friction (and left the second submitter staring at a "Waiting for …"
	// with nobody named). The phase change is server-authoritative, so a
	// refresh can't re-prompt the keep-secret form.
	bothKept := clBothKeepSecretsSubmitted(*ld, plan.PreparerID)
	if bothKept {
		ld.Phase = LiaiseThingsWeShare
	}
	if err = saveResolutionData(ctx, q, plan.ID, resData); err != nil {
		return clKeepSecretResult{}, fmt.Errorf("could not save keep-secret choice: %w", err)
	}
	return clKeepSecretResult{asset: asset, seat: seat, grantedTo: grantedTo, bothKept: bothKept}, nil
}

// ── Share Choice ──────────────────────────────────────────────────────────────

// clShareChoiceHandler handles POST /api/plans/:planId/share-choice.
//
// Phase 3 — Things We Share: both players simultaneously choose one option.
// Choices are stored and revealed when both have submitted.
//
// Request body:
//
//	{"choice": "look_at_secret|update_peer|break_peer|take_gift|leverage_partner",
//	 "target_asset_id": N,  // required for look_at_secret, take_gift, leverage_partner
//	 "die_face": N}         // required for leverage_partner (1–6)
//

func clShareChoiceHandler(deps *PlanDeps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		plan, player, ok := requirePlanAccess(w, r, deps.Q)
		if !ok {
			return
		}
		if plan.PlanType != model.PlanClandestinelyLiaise {
			respondErr(w, http.StatusBadRequest, "share-choice is only for Clandestinely Liaise")
			return
		}
		if plan.Status != model.PlanResolving {
			respondErr(w, http.StatusConflict, "plan is not in resolving status")
			return
		}

		var body clShareChoiceBody
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.Choice == "" {
			respondErr(w, http.StatusBadRequest, "choice is required")
			return
		}
		updateText, ok := textField(w, "update_text", body.UpdateText, maxMarginaliaLen)
		if !ok {
			return
		}
		body.UpdateText = updateText

		validChoices := []string{
			liaiseChoiceLookAtSecret, liaiseChoiceUpdatePeer, liaiseChoiceBreakPeer,
			liaiseChoiceTakeGift, liaiseChoiceLeveragePartner,
		}
		if !slices.Contains(validChoices, body.Choice) {
			respondErr(w, http.StatusBadRequest, fmt.Sprintf("choice must be one of: %v", validChoices))
			return
		}

		// Both players choose "simultaneously", so the whole decision is one
		// transaction under the plan's row lock (clShareChoiceInTx): the "both are in"
		// count, the reveal and its effects, and the advance are taken from the locked
		// row, so the second pick always sees the first and is the one that reveals.
		ctx := r.Context()
		var res clShareChoiceResult
		err := deps.InTx(ctx, func(tx *PlanDeps) error {
			var inErr error
			res, inErr = clShareChoiceInTx(ctx, tx.Q, plan.ID, player.ID, body)
			if inErr != nil {
				return inErr
			}
			res.after.run(ctx, tx)
			return nil
		})
		if err != nil {
			respondHTTPErr(w, r, err)
			return
		}

		// After the commit, in the order the writes were made: each applied choice's
		// events and log lines (sent by the commit, ahead of these), then the reveal,
		// then the phase change.
		if res.bothShared {
			broadcastEvent(ctx, deps.Manager, plan.GameID, model.EventLiaiseChoicesRevealed,
				model.LiaiseChoicesRevealedPayload{PlanID: plan.ID, Choices: res.revealed})
			broadcastEvent(ctx, deps.Manager, plan.GameID, model.EventLiaisePhaseChanged,
				model.LiaisePhaseChangedPayload{PlanID: plan.ID, Phase: string(LiaiseWhenWillISeeYouAgain)})
		}

		// The submitter no longer owes a share-choice; once both are in the phase
		// moves on to the redelay reveal (which names both who still owe a face).
		// Recompute row state so the WaitingOnBar reflects the new acting set live,
		// not just on refresh.
		broadcastRowState(ctx, deps.Q, deps.Manager, plan.GameID)

		respond(w, http.StatusOK, map[string]any{
			"plan_id":   plan.ID,
			"player_id": res.seat,
			"choice":    body.Choice,
		})
	}
}

// clShareChoiceBody is a share-choice request.
type clShareChoiceBody struct {
	Choice        string `json:"choice"`
	TargetAssetID *int64 `json:"target_asset_id"`
	TargetMargID  *int64 `json:"target_marginalia_id"`
	UpdateText    string `json:"update_text"`
}

// clShareChoiceResult is what a committed share-choice leaves for the announcements.
type clShareChoiceResult struct {
	seat int64
	// bothShared is true when this was the second pick: the same transaction applied
	// both choices and moved the liaison on to "When will I see you again?".
	bothShared bool
	revealed   []dbgen.ListLiaiseChoicesByPlanRow
	after      afterWrites
}

// clShareChoiceInTx is share-choice's transaction (q is on it): lock the plan, check
// the phase and the seat on the row as it now stands, validate the target, record the
// pick, and — when it is the second — apply both choices' effects and move the
// liaison on to "When will I see you again?" (opening the redelay reveal). Every
// effect (a break, a leverage and its banked die, a transfer, a grant, an update)
// writes through q, so a refused or losing request leaves none of them behind. A
// refusal comes back as an *httpError, which rolls back.
//
// Hidden information: nothing here widens what is announced. The choices that go out
// in the reveal are the same rows the old route broadcast; a seat's secret text is not
// touched.
func clShareChoiceInTx(
	ctx context.Context, q *dbgen.Queries, planID, callerID int64, body clShareChoiceBody,
) (clShareChoiceResult, error) {
	plan, err := q.LockPlanForUpdate(ctx, planID)
	if err != nil {
		return clShareChoiceResult{}, fmt.Errorf("lock plan: %w", err)
	}
	if plan.Status != model.PlanResolving {
		return clShareChoiceResult{}, httpErr(http.StatusConflict, "plan is not in resolving status")
	}
	resData := loadResolutionData(plan.ResolutionData)
	ld := resData.EnsureLiaise()

	if ld.Phase != LiaiseThingsWeShare {
		return clShareChoiceResult{}, httpErr(http.StatusConflict,
			fmt.Sprintf("share-choice requires phase %q", LiaiseThingsWeShare))
	}
	// The Things We Share seats the caller may fill (a 403 if none). The partner fills
	// their own; the preparer's belongs to the resolution actor, so a perform_steps
	// winner stands in (and the preparer is locked out). A caller holding both seats —
	// the demander is also the partner — is told apart by whose assets they target.
	seats, err := clSeatsOrErr(ctx, q, &plan, ld, callerID, "share-choice")
	if err != nil {
		return clShareChoiceResult{}, err
	}

	// The seat this fills. One seat leaves no choice; a caller holding both picks
	// by target, since every option targets the OTHER seat's assets.
	slotID, ok := clShareSeat(ctx, q, seats, &plan, ld, body.TargetAssetID)
	if !ok {
		return clShareChoiceResult{}, httpErr(http.StatusBadRequest,
			"target_asset_id must belong to the other player in the meeting")
	}

	// Validate the target. Every Things We Share option targets the
	// PARTNER's assets (the rules are second-person — "your partner's …").
	// Each option carries a target asset (and break_peer a marginalia too).
	// slotID (not callerID) keys the seat: a winner driving the preparer's
	// slot still targets the preparer's partner.
	partnerID := clOtherParticipantID(&plan, slotID, *ld)
	// For update_peer/break_peer the target is any of the partner's live peers: the
	// chooser picks which (owner, 2026-12-06, p.69), so no meeting peer is passed in.
	if status, msg := clValidateShareTarget(ctx, q, &plan, partnerID,
		body.Choice, body.TargetAssetID, body.TargetMargID, body.UpdateText); status != 0 {
		return clShareChoiceResult{}, httpErr(status, msg)
	}

	// Record the choice in liaise_choices. Effects are applied once both
	// players have submitted. update_text is only meaningful for update_peer
	// (the authored replacement marginalia text).
	var updateTextPtr *string
	if body.Choice == liaiseChoiceUpdatePeer && body.UpdateText != "" {
		updateTextPtr = &body.UpdateText
	}
	if _, err = q.CreateLiaiseChoice(ctx, dbgen.CreateLiaiseChoiceParams{
		PlanID:             plan.ID,
		PlayerID:           slotID,
		Choice:             body.Choice,
		TargetAssetID:      body.TargetAssetID,
		TargetMarginaliaID: body.TargetMargID,
		UpdateText:         updateTextPtr,
	}); err != nil {
		return clShareChoiceResult{}, fmt.Errorf("could not record share-choice: %w", err)
	}

	// Mirror the submission into resolution_data so it rides the game-state
	// snapshot: the panel derives "I've submitted" from this (refresh-safe,
	// no client-local flag) and the WaitingOnBar names who still owes a
	// pick. The liaise_choices upsert is idempotent (UNIQUE plan_id,
	// player_id), so record the submitter at most once here too.
	if !slices.Contains(ld.ShareSubmitterIDs, slotID) {
		ld.ShareSubmitterIDs = append(ld.ShareSubmitterIDs, slotID)
	}
	res := clShareChoiceResult{seat: slotID}

	// Once both have submitted, reveal and apply both choices.
	count, err := q.CountLiaiseChoicesByPlan(ctx, plan.ID)
	if err != nil {
		return clShareChoiceResult{}, fmt.Errorf("could not count choices: %w", err)
	}
	if count >= 2 {
		choices, lErr := q.ListLiaiseChoicesByPlan(ctx, plan.ID)
		if lErr != nil {
			return clShareChoiceResult{}, fmt.Errorf("could not load choices: %w", lErr)
		}
		if err = clApplyShareChoices(ctx, q, &plan, choices, &res.after); err != nil {
			return clShareChoiceResult{}, fmt.Errorf("could not apply share choices: %w", err)
		}
		res.bothShared, res.revealed = true, choices

		// With both picks revealed and applied, advance straight to "When will I
		// see you again?" — there is no preparer decision left in this phase, so a
		// manual "Advance" click would be pure friction (and left the second
		// submitter staring at "Waiting for your partner…"). Mirrors the
		// auto-advance out of Secrets We Keep; server-authoritative so a refresh
		// can't re-prompt the share form. Opens the redelay reveal (both seats).
		ld.Phase = LiaiseWhenWillISeeYouAgain
		if err = clEnsureRedelayReveal(ctx, q, &plan, ld); err != nil {
			return clShareChoiceResult{}, fmt.Errorf("could not create redelay reveal: %w", err)
		}
	}
	if err = saveResolutionData(ctx, q, plan.ID, resData); err != nil {
		return clShareChoiceResult{}, fmt.Errorf("could not save liaise data: %w", err)
	}
	return res, nil
}

// clStandInAdvancer returns the Make Demands winner of the perform option who
// presses "advance" for this liaison, or 0 when the preparer does.
func clStandInAdvancer(ctx context.Context, q *dbgen.Queries, plan *dbgen.Plan) int64 {
	if winner := performStepsWinnerShown(ctx, q, plan); winner != plan.PreparerID {
		return winner
	}
	return 0
}

// liaisePhaseLabel names a phase for the log. The first two are the rulebook's own
// words; the last follows its step heading ("the parting"), per the owner's rulings
// of 2026-12-03 and 2026-12-05.
func liaisePhaseLabel(p LiaisePhase) string {
	// Its only caller passes an advance target, and advancing never lands on the
	// terminal phases, so they fall through to default.
	//nolint:exhaustive // terminal phases are never an advance target
	switch p {
	case LiaiseSecretsWeKeep:
		return "Secrets We Keep"
	case LiaiseThingsWeShare:
		return "Things We Share"
	case LiaiseWhenWillISeeYouAgain:
		return "the parting"
	default:
		return string(p)
	}
}
