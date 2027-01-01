package handler

// handler/plan_spread_rumors_routes.go — HTTP route handlers for Spread
// Rumors' break/hide/take-consent/forfeit sub-flow (the ExtraRoutes
// registered in plan_spread_rumors.go). See that file for the plan's
// contract implementation and full lifecycle doc.

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"slices"
	"strings"

	dbgen "uneasy/db/gen"
	gamepkg "uneasy/game"
	"uneasy/model"
)

// ── Forfeit Step ──────────────────────────────────────────────────────────────

// srForfeitStepHandler handles POST /api/plans/:planId/sr-forfeit-step.
//
// Discharges the remaining picks of a depletable step as a no-op when no valid
// target remains: break_target with the target asset out of intact marginalia
// (make) or all the preparer's assets out of them (mar), or hide_source with no
// asset of the actor's own to tuck the source-secret under. Mirrors Seek Answers'
// seek-forfeit-step — without it a committed pick with no target wedges the plan,
// since CanComplete now blocks until break_target/hide_source picks are consumed.
// The server re-verifies that NO eligible target exists before discharging.
//
// Request body: {"step": "break_target" | "hide_source"}
func srForfeitStepHandler(deps *PlanDeps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		plan, player, ok := requirePlanForExtraRoute(w, r, deps.Q, model.PlanSpreadRumors)
		if !ok {
			return
		}
		if plan.Status != model.PlanResolving {
			respondErr(w, http.StatusConflict, "plan is not in resolving status")
			return
		}
		ctx := r.Context()
		onMar, authz := srAuthorizeActor(ctx, w, r, deps.Q, plan, player)
		if !authz {
			return
		}
		var body struct {
			Step string `json:"step"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			respondErr(w, http.StatusBadRequest, "invalid JSON")
			return
		}

		// Under the plan's lock (updatePlanLocked), so the counts and the discharge are
		// read and written together and can't race a pick that is landing.
		var remaining int
		err := updatePlanLocked(
			ctx,
			deps,
			plan.ID,
			func(tx *PlanDeps, locked *dbgen.Plan, resData *ResolutionData) error {
				var err error
				remaining, err = srForfeitLocked(ctx, tx, locked, resData, player, onMar, body.Step)
				return err
			},
		)
		if err != nil {
			respondHTTPErr(w, r, err)
			return
		}
		broadcastRowState(ctx, deps.Q, deps.Manager, plan.GameID)
		respond(w, http.StatusOK, map[string]any{"plan_id": plan.ID, "step": body.Step, "forfeited": remaining})
	}
}

// srForfeitLocked discharges the remaining picks of one step that has no valid target
// left, inside updatePlanLocked, and returns how many it discharged.
func srForfeitLocked(
	ctx context.Context, tx *PlanDeps, locked *dbgen.Plan, resData *ResolutionData,
	player *dbgen.Player, onMar bool, step string,
) (int, error) {
	sr := resData.EnsureSpreadRumors()

	var remaining, eligible int
	var noun string
	var err error
	switch step {
	case srOptBreakTarget:
		remaining = pickedChoiceCount(resData, srOptBreakTarget) - sr.BreakTargetDone
		eligible, err = srEligibleBreakTargets(ctx, tx, locked, onMar)
		noun = "marginalia to tear"
	case srOptHideSource:
		remaining = pickedChoiceCount(resData, srOptHideSource) - sr.HideSourceDone
		// Whose assets can shelter it: the preparer's for a stand-in on a make.
		shelterOwner := player.ID
		if !onMar {
			shelterOwner = locked.PreparerID
		}
		eligible, err = srEligibleHideAssets(ctx, tx, locked, shelterOwner)
		noun = "asset to hide the source under"
	default:
		return 0, httpErr(http.StatusBadRequest, "step must be break_target or hide_source")
	}
	if err != nil {
		return 0, fmt.Errorf("could not count eligible targets: %w", err)
	}
	if remaining <= 0 {
		return 0, httpErr(http.StatusConflict, "no remaining picks to forfeit for this step")
	}
	if eligible > 0 {
		return 0, httpErr(http.StatusConflict, "valid targets remain — complete the step instead of forfeiting")
	}

	switch step {
	case srOptBreakTarget:
		sr.BreakTargetDone += remaining
	case srOptHideSource:
		sr.HideSourceDone += remaining
	}

	picks := "picks"
	if remaining == 1 {
		picks = "pick"
	}
	srLog(ctx, tx, locked, model.SeverityDefault, fmt.Sprintf(
		"%s had no eligible %s — %d %s forfeited.",
		srStepActor(ctx, tx.Q, locked, player, onMar), noun, remaining, picks))

	broadcastEvent(ctx, tx.Manager, locked.GameID, model.EventPlanChoiceApplied,
		model.PlanChoiceAppliedPayload{PlanID: locked.ID})
	return remaining, nil
}

// srEligibleBreakTargets counts the breaks the actor could still perform with a
// break_target pick: on a make, against the (undestroyed) target asset; on a mar,
// against the preparer's main character as pinned when the options were applied
// (the counter-rumor is about that asset, so that is where its break lands).
//
// Each intact marginalia is one break. A *blank* asset — no marginalia rows at
// all — offers exactly one: the break destroys it outright (D3), and marginalia
// are append-only so no second one can ever appear.
func srEligibleBreakTargets(ctx context.Context, deps *PlanDeps, plan *dbgen.Plan, onMar bool) (int, error) {
	subject := plan.TargetAssetID
	if onMar {
		subject = nil
		if sr := loadResolutionData(plan.ResolutionData).SpreadRumors; sr != nil {
			subject = sr.CounterTargetAssetID
		}
	}
	if subject == nil {
		return 0, nil
	}
	asset, err := deps.Q.GetAssetByID(ctx, *subject)
	if err != nil {
		return 0, err
	}
	if asset.IsDestroyed {
		return 0, nil
	}
	return srBreaksAvailable(ctx, deps, asset.ID)
}

// srBreaksAvailable returns how many break_target picks one live asset can
// absorb: its intact-marginalia count, or 1 when it is blank. Mirrors the
// frontend's btMarginaliaCap.
func srBreaksAvailable(ctx context.Context, deps *PlanDeps, assetID int64) (int, error) {
	total, err := deps.Q.CountMarginalia(ctx, assetID)
	if err != nil {
		return 0, err
	}
	if total == 0 {
		return 1, nil
	}
	intact, err := deps.Q.CountIntactMarginalia(ctx, assetID)
	if err != nil {
		return 0, err
	}
	return int(intact), nil
}

// srEligibleHideAssets counts the undestroyed assets of ownerID (the actor, or the
// preparer when a Make Demands winner stands in) available to
// tuck a hidden-source secret under. A secret can stack on any one of them, so a
// single eligible asset satisfies every remaining hide_source pick — the count is
// only ever used as "is it zero?".
func srEligibleHideAssets(ctx context.Context, deps *PlanDeps, plan *dbgen.Plan, ownerID int64) (int, error) {
	assets, err := deps.Q.ListAssetsByOwner(ctx, ownerID)
	if err != nil {
		return 0, err
	}
	count := 0
	for _, a := range assets {
		if a.GameID == plan.GameID && !a.IsDestroyed {
			count++
		}
	}
	return count, nil
}

// stashSecretRumor implements the Spread Rumors "keep it secret for now" prep
// option: it moves the rumor text (currently in plan.PreparationNotes) into a
// hidden Secret on one of the preparer's own assets, clears the public note so
// ListPlans can't leak it, and records the secret metadata in resolution_data.
// plan is refreshed in place. Runs inside the prepare transaction (q tx-scoped);
// returns the holding asset (so the caller can announce after the commit), or an
// httpErr on a bad secret asset or a write failure.
func stashSecretRumor(
	ctx context.Context,
	q *dbgen.Queries,
	gameID, preparerID, secretAssetID int64,
	plan *dbgen.Plan,
) (*dbgen.Asset, error) {
	// A secret always has words: only an open rumor may be left unwritten at
	// preparation (book p.59; rulings, Spread Rumors, owner 2026-11-26).
	if plan.PreparationNotes == nil || strings.TrimSpace(*plan.PreparationNotes) == "" {
		return nil, httpErr(http.StatusBadRequest, "a secret rumor needs its text: write the rumor, or leave it open")
	}
	secretAsset, err := q.GetAssetByID(ctx, secretAssetID)
	if err != nil || secretAsset.GameID != gameID || secretAsset.OwnerID != preparerID || secretAsset.IsDestroyed {
		return nil, lookupErr(ctx, err, http.StatusBadRequest, "secret asset must be one of your own intact assets")
	}
	rumorText := ""
	if plan.PreparationNotes != nil {
		rumorText = *plan.PreparationNotes
	}
	secret, err := createSecret(ctx, q, secretAsset.ID, preparerID, rumorText)
	if err != nil {
		return nil, failedErr(ctx, "could not stash secret rumor", err)
	}
	if err := setPlanPreparationNotes(ctx, q, dbgen.SetPlanPreparationNotesParams{
		ID:               plan.ID,
		PreparationNotes: nil,
	}); err != nil {
		return nil, failedErr(ctx, "could not clear secret rumor note", err)
	}
	resData := loadResolutionData(plan.ResolutionData)
	sr := resData.EnsureSpreadRumors()
	sr.IsSecret = true
	sr.SecretAssetID = &secretAsset.ID
	sr.SecretID = &secret.ID
	if err := saveResolutionData(ctx, q, plan.ID, resData); err != nil {
		return nil, failedErr(ctx, "could not save secret rumor state", err)
	}
	// The copy in hand still carries the rumor's text in its note: announcing it would
	// publish the secret, so a failed re-read fails the prepare.
	refreshed, err := q.GetPlanByID(ctx, plan.ID)
	if err != nil {
		return nil, failedErr(ctx, "could not reload the secret rumor", err)
	}
	*plan = refreshed
	return &secretAsset, nil
}

// srActor says which branch the roll settled and whether player drives it, as an
// error that is ready to answer with. onMar is true when the roll resolved as a
// mar, in which case the player must be the mar actor — the live owner of the
// target asset ("the target player" of the book's mar text). On a make they must
// be whoever acts for the preparer (the preparer, or a Make Demands
// perform_steps winner in their place).
//
// The branch is read off the roll, not off who is calling: a preparer who is also
// the target asset's owner (a rumor about their own asset) is the mar actor on a
// mar, and a preparer who is NOT is locked out of it — the rumor just failed, the
// counter-rumor is the target's to write.
func srActor(
	ctx context.Context, q *dbgen.Queries, plan *dbgen.Plan, player *dbgen.Player,
) (onMar bool, err error) {
	isMar, err := planRollIsMar(ctx, q, plan)
	if err != nil {
		return false, lookupErr(ctx, err, http.StatusConflict, "could not read the roll")
	}
	if !isMar {
		return false, resolutionActorErr(ctx, q, plan, player.ID)
	}
	isActor, err := srIsMarActor(ctx, q, plan, player.ID)
	if err != nil {
		return false, lookupErr(ctx, err, http.StatusNotFound, "target asset not found")
	}
	if !isActor {
		return false, httpErr(http.StatusForbidden, "only the target asset's owner can act on a mar result")
	}
	return true, nil
}

// srAuthorizeActor is srActor for a route that has not taken the plan's lock: it
// writes the refusal itself.
func srAuthorizeActor(
	ctx context.Context,
	w http.ResponseWriter,
	r *http.Request,
	q *dbgen.Queries,
	plan *dbgen.Plan,
	player *dbgen.Player,
) (onMar bool, ok bool) {
	onMar, err := srActor(ctx, q, plan, player)
	if err != nil {
		respondHTTPErr(w, r, err)
		return false, false
	}
	return onMar, true
}

// ── Pre-roll ──────────────────────────────────────────────────────────────────

// srCastRollHandler handles POST /api/plans/:planId/sr-cast-roll. The preparer
// "state[s] the rumor you plan to spread and explain[s] how you're spreading it"
// (book p.59). Both are recorded, posted as the preparer's own scene post, and only
// then is the roll created — so everyone choosing whether to help or interfere has
// read them.
//
// The stated rumor is the COMMITTED one: preparation_notes (or the kept Secret)
// was a draft written rows ago (principle 2), and what is typed here is what a
// make puts on the Rumors sheet. For a rumor kept secret at preparation this is
// the moment it becomes public — "for now" — on a make or a mar alike; the Secret
// row on the asset stays, and the server never copies its text anywhere: the text
// is public because the PLAYER typed it here.
//
// Request body: {"rumor": "...", "how": "..."}
func srCastRollHandler(deps *PlanDeps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		plan, player, ok := requirePreRollOpen(w, r, deps.Q, model.PlanSpreadRumors)
		if !ok {
			return
		}
		var body struct {
			Rumor string `json:"rumor"`
			How   string `json:"how"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			respondErr(w, http.StatusBadRequest, "invalid JSON")
			return
		}
		rumor, ok := textField(w, "rumor", body.Rumor, maxNarrativeLen)
		if !ok {
			return
		}
		how, ok := textField(w, "how", body.How, maxNarrativeLen)
		if !ok {
			return
		}
		if rumor == "" || how == "" {
			respondErr(w, http.StatusBadRequest, "state the rumor and explain how you're spreading it before casting")
			return
		}

		ctx := r.Context()
		// The post, the roll and the closed step are one transaction (castPlanRoll).
		roll, err := castPlanRoll(ctx, deps, plan.ID,
			func(tx *PlanDeps, locked *dbgen.Plan, data *ResolutionData) (*dbgen.DiceRoll, error) {
				difficulty, err := srHandler{}.ComputeDifficulty(ctx, tx.Q, locked, data)
				if err != nil {
					return nil, fmt.Errorf("could not compute difficulty: %w", err)
				}
				// Post BEFORE the roll exists: the narration is what the table reads to decide
				// whether to help or interfere, so it must be on the record first.
				postPlanNarration(
					ctx,
					tx,
					locked,
					player.ID,
					fmt.Sprintf("The rumor: %s\n\nHow it's spreading: %s", rumor, how),
				)
				roll, err := openPreRollRoll(ctx, tx, locked, difficulty)
				if err != nil {
					return nil, fmt.Errorf("could not create dice roll: %w", err)
				}
				sr := data.EnsureSpreadRumors()
				sr.PreRollDone = true
				sr.RumorText = rumor
				sr.HowSpread = how
				return roll, nil
			})
		if err != nil {
			respondHTTPErr(w, r, err)
			return
		}

		respond(w, http.StatusOK, map[string]any{"plan_id": plan.ID, "roll": roll})
	}
}

// ── Counter-rumor (mar) ───────────────────────────────────────────────────────

// srCounterRumorHandler handles POST /api/plans/:planId/sr-counter-rumor. On a mar
// "the target player describes the rumor that spreads about you instead" (book
// p.59): the mar actor writes the counter-rumor before choosing any options. The
// text is recorded server-side — it is the gate on the option step (CheckChoice) —
// and posted as the author's own scene post, so the table reads it before the
// options land. The Rumors-sheet row itself is created with the options, once it is
// known whether the author hides themselves as its source.
//
// Request body: {"text": "..."}
func srCounterRumorHandler(deps *PlanDeps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		plan, player, ok := requirePlanForExtraRoute(w, r, deps.Q, model.PlanSpreadRumors)
		if !ok {
			return
		}
		ctx := r.Context()
		var body struct {
			Text string `json:"text"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			respondErr(w, http.StatusBadRequest, "invalid JSON")
			return
		}
		text, ok := textField(w, "text", body.Text, maxNarrativeLen)
		if !ok {
			return
		}
		if text == "" {
			respondErr(w, http.StatusBadRequest, "describe the rumor that spreads about the preparer instead")
			return
		}

		// The counter-rumor, its post and its line land together under the plan's lock: a
		// second tap waits and finds it written.
		err := updatePlanLocked(
			ctx,
			deps,
			plan.ID,
			func(tx *PlanDeps, locked *dbgen.Plan, resData *ResolutionData) error {
				return srCounterRumorLocked(ctx, tx, locked, resData, player, text)
			},
		)
		if err != nil {
			respondHTTPErr(w, r, err)
			return
		}
		broadcastRowState(ctx, deps.Q, deps.Manager, plan.GameID)
		respond(w, http.StatusOK, map[string]any{"plan_id": plan.ID})
	}
}

// srCounterRumorLocked is the counter-rumor step, run inside updatePlanLocked: the
// branch, the actor and "not written yet" are all decided on the locked row.
func srCounterRumorLocked(
	ctx context.Context, tx *PlanDeps, locked *dbgen.Plan, resData *ResolutionData,
	player *dbgen.Player, text string,
) error {
	onMar, err := srActor(ctx, tx.Q, locked, player)
	if err != nil {
		return err
	}
	if !onMar {
		return httpErr(http.StatusConflict, "a counter-rumor is only written when the rumor is marred")
	}
	sr := resData.EnsureSpreadRumors()
	if sr.CounterRumorText != "" || resData.ChoicesCommitted() {
		return httpErr(http.StatusConflict, "the counter-rumor has already been written")
	}
	sr.CounterRumorText = text
	sr.CounterRumorAuthorID = player.ID
	postPlanNarration(ctx, tx, locked, player.ID, "The rumor that spreads instead: "+text)
	srLog(ctx, tx, locked, model.SeverityDefault, fmt.Sprintf(
		"The rumor backfired — %s describes the rumor that spreads about %s instead.",
		playerDisplayName(ctx, tx.Q, player.ID), playerDisplayName(ctx, tx.Q, locked.PreparerID)))
	broadcastEvent(ctx, tx.Manager, locked.GameID, model.EventPlanChoiceApplied,
		model.PlanChoiceAppliedPayload{PlanID: locked.ID})
	return nil
}

// ── Break Target ──────────────────────────────────────────────────────────────

// srBreakTargetHandler handles POST /api/plans/:planId/break-target.
//
// On make (preparer): tears a marginalia on the plan's target asset.
//
// On mar (target-asset owner): tears a marginalia on the preparer's main
// character — the counter-rumor's subject; the actor picks the marginalia, not
// the asset.
//
// Request body: {"marginalia_id": M}
//
// marginalia_id may be omitted (or 0) when the chosen asset is blank — there is
// nothing to tear, so the break destroys it outright (see resolveBreakTarget).
func srBreakTargetHandler(deps *PlanDeps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		plan, player, ok := requirePlanAccess(w, r, deps.Q)
		if !ok {
			return
		}
		if plan.PlanType != model.PlanSpreadRumors {
			respondErr(w, http.StatusBadRequest, "break-target is only for Spread Rumors")
			return
		}
		if plan.Status != model.PlanResolving {
			respondErr(w, http.StatusConflict, "plan is not in resolving status")
			return
		}
		ctx := r.Context()
		onMar, authz := srAuthorizeActor(ctx, w, r, deps.Q, plan, player)
		if !authz {
			return
		}
		if !onMar && plan.TargetAssetID == nil {
			respondErr(w, http.StatusConflict, "plan has no target asset")
			return
		}

		var body struct {
			MarginaliaID int64 `json:"marginalia_id"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			respondErr(w, http.StatusBadRequest, "invalid JSON")
			return
		}

		// The whole step runs under the plan's lock (updatePlanLocked): the break, its
		// lines and the count land together, and a second tap waits and finds the pick spent.
		var out srBreakTargetOutcome
		err := updatePlanLocked(
			ctx,
			deps,
			plan.ID,
			func(tx *PlanDeps, locked *dbgen.Plan, resData *ResolutionData) error {
				var err error
				out, err = srBreakTargetLocked(ctx, tx, locked, resData, player.ID, body.MarginaliaID, onMar)
				return err
			},
		)
		if err != nil {
			respondHTTPErr(w, r, err)
			return
		}

		respond(w, http.StatusOK, map[string]any{
			"plan_id":       plan.ID,
			"marginalia_id": tornMarginaliaID(out.m),
			"destroyed":     out.destroyed,
		})
	}
}

// srBreakTargetOutcome is what a break-target leaves for the response.
type srBreakTargetOutcome struct {
	m         *dbgen.Marginalium
	destroyed bool
}

// srBreakTargetLocked is the break-target step, run inside updatePlanLocked: every
// guard is checked against the locked plan, so a second tap finds the pick spent.
func srBreakTargetLocked(
	ctx context.Context, tx *PlanDeps, locked *dbgen.Plan, resData *ResolutionData,
	actorID, marginaliaID int64, onMar bool,
) (srBreakTargetOutcome, error) {
	var out srBreakTargetOutcome
	// Server-authoritative completion: a stale client (re-prompted after a
	// refresh) must not tear more marginalia than were picked.
	sr := resData.EnsureSpreadRumors()
	if sr.BreakTargetDone >= pickedChoiceCount(resData, srOptBreakTarget) {
		return out, httpErr(http.StatusConflict, "break-target already completed for this plan")
	}

	// The break lands on the rumor's subject: the plan's target on a make, the
	// preparer's main character (pinned when the options were applied) on a mar.
	// The mar actor picks which MARGINALIA, not which asset (ruling Q2).
	targetID := locked.TargetAssetID
	if onMar {
		targetID = sr.CounterTargetAssetID
		if targetID == nil {
			return out, httpErr(http.StatusConflict, "the preparer has no main character to break")
		}
	}
	asset, err := tx.Q.GetAssetByID(ctx, *targetID)
	if err != nil {
		return out, lookupErr(ctx, err, http.StatusNotFound, "asset not found")
	}
	if asset.IsDestroyed {
		return out, httpErr(http.StatusConflict, "asset is already destroyed")
	}

	// nil m = a blank asset, destroyed outright rather than torn.
	if out.m, err = resolveBreakTarget(ctx, tx.Q, &asset, marginaliaID); err != nil {
		return out, err
	}

	// On a make the winner of the perform option breaks in the preparer's stead,
	// so the secrets go to the preparer. On a mar the actor is the target asset's
	// owner in their own role: no stand-in is involved.
	by := ownBreak(actorID)
	if !onMar {
		if by, err = breakerFor(ctx, tx.Q, locked, actorID); err != nil {
			return out, fmt.Errorf("could not check who breaks: %w", err)
		}
	}
	if out.destroyed, err = breakAsset(ctx, tx.Q, tx.Manager, &asset, out.m, by); err != nil {
		return out, fmt.Errorf("could not break target asset: %w", err)
	}
	// breakAsset logs the asset.destroyed post when the break removes the
	// asset, but not the tear itself — emit the canonical marginalia.torn
	// post so the break shows in the action log either way. A blank asset had
	// no marginalia to tear, so the destroyed post is the whole story there.
	if g, gErr := tx.Q.GetGameByID(ctx, locked.GameID); gErr == nil && out.m != nil {
		EmitMarginaliaTorn(ctx, tx.Q, tx.Manager, locked.GameID, asset, *out.m, by, out.destroyed, logRow(g))
	}

	sr.BreakTargetDone++
	sr.BrokenAssetIDs = append(sr.BrokenAssetIDs, asset.ID)
	return out, nil
}

// ── Take Asset (consent-gated) ─────────────────────────────────────────────────

// srTakeConsentPreconditions checks what a take needs before it may be asked
// for, and returns the settled roll. On a problem it writes the HTTP error and
// returns ok=false. The checks read plan state and the caller writes it later
// with no lock between, so two simultaneous requests could both pass.
func srTakeConsentPreconditions(
	ctx context.Context,
	w http.ResponseWriter,
	r *http.Request,
	deps *PlanDeps,
	plan *dbgen.Plan,
	result string,
) (*dbgen.DiceRoll, bool) {
	// A take commits the whole pick list (via ApplyChoice) on agreement, so it
	// needs the same preconditions make-choice has: the options are not already
	// chosen (a second commit would create a second rumor row), no earlier request
	// is still open, and on a mar, the counter-rumor first.
	resData := loadResolutionData(plan.ResolutionData)
	if resData.ChoicesCommitted() || (resData.SpreadRumors != nil && resData.SpreadRumors.TakeResolved) {
		respondErr(w, http.StatusConflict, "the options have already been chosen")
		return nil, false
	}
	if resData.SpreadRumors != nil && resData.SpreadRumors.TakeAssetDenied {
		respondHTTPErr(w, r, errTakeRefused)
		return nil, false
	}
	if resData.SpreadRumors != nil && resData.SpreadRumors.PendingTakeConsent != nil {
		respondErr(w, http.StatusConflict, "a take-asset consent request is already open")
		return nil, false
	}
	if result == marOutcome {
		if sr := resData.SpreadRumors; sr == nil || sr.CounterRumorText == "" {
			respondErr(w, http.StatusConflict, "write the counter-rumor before choosing options")
			return nil, false
		}
	}

	// The roll must exist and be settled, and the result must match it; the picks
	// must fit the dice budget.
	roll, rollErr := deps.Q.GetDiceRollByPlanID(ctx, &plan.ID)
	if isNoRows(rollErr) {
		respondErr(w, http.StatusConflict, "state the rumor and cast the dice before choosing options")
		return nil, false
	}
	if rollErr != nil {
		respondInternalErr(w, r, "could not load the roll", rollErr)
		return nil, false
	}
	rollPtr := &roll
	if !checkChoiceMatchesRoll(w, rollPtr, result) {
		return nil, false
	}
	return rollPtr, true
}

// srBuildTakeConsentRequest decodes and validates a take-consent request body:
// the result must match the roll and fit the dice budget, there must be exactly
// one asset per "take_asset" pick, and every named asset must be a distinct,
// intact asset owned by the victim (the target-asset owner on make, the
// preparer on mar). On any problem it writes the HTTP error and returns ok=false.
func srBuildTakeConsentRequest(
	ctx context.Context,
	w http.ResponseWriter,
	r *http.Request,
	deps *PlanDeps,
	plan *dbgen.Plan,
	player *dbgen.Player,
	onMar bool,
) (*gamepkg.TakeConsentRequest, bool) {
	var body struct {
		Choices      []string `json:"choices"`
		Result       string   `json:"result"`
		TakeAssetIDs []int64  `json:"take_asset_ids"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		respondErr(w, http.StatusBadRequest, "invalid JSON")
		return nil, false
	}
	if body.Result != makeOutcome && body.Result != marOutcome {
		respondErr(w, http.StatusBadRequest, "result must be 'make' or 'mar'")
		return nil, false
	}

	rollPtr, ok := srTakeConsentPreconditions(ctx, w, r, deps, plan, body.Result)
	if !ok {
		return nil, false
	}
	if !enforceChoiceBudget(w, srHandler{}, rollPtr, body.Result, body.Choices) {
		return nil, false
	}

	// Exactly one asset per "take_asset" pick.
	k := 0
	for _, c := range body.Choices {
		if c == "take_asset" {
			k++
		}
	}
	if k == 0 {
		respondErr(w, http.StatusBadRequest, "choices contain no take_asset to consent to")
		return nil, false
	}
	if len(body.TakeAssetIDs) != k {
		respondErr(w, http.StatusBadRequest,
			fmt.Sprintf("expected %d take_asset_ids to match your take_asset picks", k))
		return nil, false
	}

	victimID, err := srVictim(ctx, deps.Q, plan, onMar)
	if err != nil {
		respondHTTPErr(w, r, err)
		return nil, false
	}

	// Every named asset must be a distinct, intact asset the victim owns.
	seen := make(map[int64]bool, len(body.TakeAssetIDs))
	for _, aid := range body.TakeAssetIDs {
		if seen[aid] {
			respondErr(w, http.StatusBadRequest, "take_asset_ids must be distinct")
			return nil, false
		}
		seen[aid] = true
		asset, err := deps.Q.GetAssetByID(ctx, aid)
		if err != nil {
			respondLookup(r.Context(), w, err, http.StatusNotFound, "asset not found")
			return nil, false
		}
		if asset.GameID != plan.GameID || asset.OwnerID != victimID {
			respondErr(w, http.StatusBadRequest, "each asset must belong to the player losing it")
			return nil, false
		}
		if asset.IsDestroyed {
			respondErr(w, http.StatusBadRequest, "cannot take a destroyed asset")
			return nil, false
		}
	}

	return &gamepkg.TakeConsentRequest{
		Choices:     body.Choices,
		Result:      body.Result,
		AssetIDs:    body.TakeAssetIDs,
		VictimID:    victimID,
		RequestedBy: player.ID,
	}, true
}

// errTakeRefused refuses a second request to take an asset after the owner said no:
// "If they refuse, choose a different option" (book p.59). The page disables the
// option; a stale or hand-built request is refused here.
var errTakeRefused = httpErr(http.StatusConflict,
	"the owner has refused a take on this plan — choose a different option")

// srVictim is who would lose the assets of a take: the preparer on a mar, the owner of
// the target asset on a make. Errors are ready to answer with.
func srVictim(ctx context.Context, q *dbgen.Queries, plan *dbgen.Plan, onMar bool) (int64, error) {
	if onMar {
		return plan.PreparerID, nil
	}
	if plan.TargetAssetID == nil {
		return 0, httpErr(http.StatusConflict, "plan has no target asset")
	}
	target, err := q.GetAssetByID(ctx, *plan.TargetAssetID)
	if err != nil {
		return 0, lookupErr(ctx, err, http.StatusNotFound, "target asset not found")
	}
	return target.OwnerID, nil
}

// srRequestTakeConsentHandler handles POST /api/plans/:planId/request-take-consent.
//
// The aggressor (preparer on make, target-asset owner on mar) submits their full
// set of make/mar picks together with the specific assets they want to take
// (one asset_id per "take_asset" pick). Nothing is committed: the picks and
// asset list are stashed in resolution_data and the victim — the player who owns
// those assets — is asked to agree or disagree. ComputeRowState then surfaces
// await_take_consent so the WaitingOnBar names the victim and the table holds.
//
// The take may claim ANY of the victim's assets (not only the rumor's target
// asset). On make the victim is the target asset's owner; on mar the victim is
// the preparer. If the aggressor would be taking from themselves (a rumor about
// their own asset), no one else's consent is needed and the choices commit
// immediately.
//
// Request body: {"choices": [...], "result": "make"|"mar", "take_asset_ids": [A, …]}
func srRequestTakeConsentHandler(deps *PlanDeps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		plan, player, ok := requirePlanForExtraRoute(w, r, deps.Q, model.PlanSpreadRumors)
		if !ok {
			return
		}
		ctx := r.Context()
		onMar, authz := srAuthorizeActor(ctx, w, r, deps.Q, plan, player)
		if !authz {
			return
		}

		req, ok := srBuildTakeConsentRequest(ctx, w, r, deps, plan, player, onMar)
		if !ok {
			return
		}

		// Asking is a move in its own right, made under the plan's lock like the answer to it
		// and the choice: a request that lands just after a choice used to save the state it had
		// read before the choice, wiping it, and the victim's Agree then wrote a second rumor.
		// Whether this is a request to someone else or a take from yourself (which needs no one
		// else's agreement, and commits here) is decided there too, from who owns the rumor's
		// subject on the locked row.
		var committed bool
		err := updatePlanLocked(ctx, deps, plan.ID, func(tx *PlanDeps, locked *dbgen.Plan, rd *ResolutionData) error {
			if err := srRecheckTakeRequest(ctx, tx, locked, rd, player, onMar, req); err != nil {
				return err
			}
			if committed = req.VictimID == player.ID; committed {
				return srCommitTakeConsent(ctx, tx, locked, rd, req)
			}
			sr := rd.EnsureSpreadRumors()
			sr.PendingTakeConsent = req
			// Without a post a refused grab left no trace at either level, and the victim's
			// consent had nothing to answer.
			srLog(ctx, tx, locked, model.SeverityDefault, fmt.Sprintf(
				"%s asked %s's consent to take %s.",
				srRequesterActor(ctx, tx.Q, locked, req), playerDisplayName(ctx, tx.Q, req.VictimID),
				srAssetList(ctx, tx.Q, req.AssetIDs)))
			broadcastEvent(ctx, tx.Manager, locked.GameID, model.EventRumorTakeConsentRequested,
				model.RumorTakeConsentPayload{PlanID: locked.ID})
			return nil
		})
		if err != nil {
			respondChoiceErr(w, r, err)
			return
		}
		broadcastRowState(ctx, deps.Q, deps.Manager, plan.GameID)
		if committed {
			respond(w, http.StatusOK, map[string]any{"plan_id": plan.ID, "committed": true})
			return
		}
		respond(w, http.StatusOK, map[string]any{
			"plan_id":   plan.ID,
			"pending":   true,
			"victim_id": req.VictimID,
		})
	}
}

// srRespondTakeConsentHandler handles POST /api/plans/:planId/respond-take-consent.
//
// Only the victim named in the open request may respond. On agree the stashed
// choices are committed (rumor created, leverage/reveal applied) and each named
// asset transfers to the aggressor. On disagree nothing is committed, the option
// is flagged denied (so the aggressor's picker disables it), and the aggressor
// returns to the option picker.
//
// Request body: {"agree": true|false, "asset_ids"?: [A, …]}. An answer names the assets
// the victim's page showed: after a lapse and a fresh request, a late retry of the old
// Agree must not give away assets they never saw, and a late Disagree must not refuse
// them (a refusal is for good). A page from before this sends none, and its answer is
// to whatever stands.
func srRespondTakeConsentHandler(deps *PlanDeps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		plan, player, ok := requirePlanForExtraRoute(w, r, deps.Q, model.PlanSpreadRumors)
		if !ok {
			return
		}
		ctx := r.Context()

		resData := loadResolutionData(plan.ResolutionData)
		sr := resData.SpreadRumors
		if sr == nil || sr.PendingTakeConsent == nil {
			respondErr(w, http.StatusConflict, "no pending take-asset consent request")
			return
		}
		req := sr.PendingTakeConsent
		if player.ID != req.VictimID {
			respondErr(w, http.StatusForbidden, "only the asset owner may respond to this consent request")
			return
		}

		var body struct {
			Agree    bool    `json:"agree"`
			AssetIDs []int64 `json:"asset_ids"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			respondErr(w, http.StatusBadRequest, "invalid JSON")
			return
		}

		// Everything below is decided on the locked row, not on the copy read above: the victim's
		// answer, the aggressor's own change of mind, a make-choice and a second answer all
		// land on one plan, and each must see what the one before it did. Before, a refusal and
		// an agreement sent together both answered 200 (the log said "refused", then the asset
		// was taken), and an agreement followed by a stale refusal saved the state it had read
		// before the choice, wiping the choice while the asset and the rumor stayed.
		var outcome takeAnswer
		var stale []int64
		err := updatePlanLocked(
			ctx,
			deps,
			plan.ID,
			func(tx *PlanDeps, locked *dbgen.Plan, rd *ResolutionData) error {
				err := srAnswerTakeLocked(ctx, tx, locked, rd, player, body.Agree, body.AssetIDs, &outcome, &stale)
				if err != nil {
					return err
				}
				// Whichever way the request ended, the table is told in the move's own transaction,
				// ahead of the plan's "resolved" if the answer closed it.
				broadcastEvent(ctx, tx.Manager, plan.GameID, model.EventRumorTakeConsentResolved,
					model.RumorTakeConsentPayload{PlanID: plan.ID})
				return nil
			},
		)
		if err != nil {
			respondChoiceErr(w, r, err)
			return
		}
		broadcastRowState(ctx, deps.Q, deps.Manager, plan.GameID)
		switch outcome {
		case takeRefused:
			respond(w, http.StatusOK, map[string]any{"plan_id": plan.ID, "agreed": false})
		case takeLapsedStale:
			respondErr(
				w,
				http.StatusConflict,
				"an asset in this request has changed hands or been destroyed since it was made; the request has lapsed",
			)
		case takeLapsedChosen:
			// The plan may owe nothing and be waiting to close: the lapse frees it, and it did so
			// in the move's own transaction (updatePlanLocked closes a plan that owes nothing, whether
			// or not this move is what finished it), so a plan stranded before that was added closes
			// here too and there is nothing left to do after the commit.
			respondHTTPErr(w, r, errChoiceAlreadyMade)
		case takeAgreed:
			respond(w, http.StatusOK, map[string]any{"plan_id": plan.ID, "agreed": true})
		}
	}
}

// srAnswerTakeLocked is the victim's answer to a take request, decided on the locked plan: a refusal,
// a lapse (the options were chosen meanwhile, or an asset named has moved), or the agreement that
// takes. It says which in *outcome (and the assets that moved in *stale).
func srAnswerTakeLocked(
	ctx context.Context, tx *PlanDeps, locked *dbgen.Plan, rd *ResolutionData,
	player *dbgen.Player, agree bool, seen []int64, outcome *takeAnswer, stale *[]int64,
) error {
	sr := rd.SpreadRumors
	if sr == nil || sr.PendingTakeConsent == nil {
		return httpErr(http.StatusConflict, "no pending take-asset consent request")
	}
	req := sr.PendingTakeConsent
	if player.ID != req.VictimID {
		return httpErr(http.StatusForbidden, "only the asset owner may respond to this consent request")
	}
	// Either answer is to the request the page showed. 412 (the ids are its precondition)
	// tells the page this line is about the request that stands now.
	if seen != nil && !sameIDs(seen, req.AssetIDs) {
		return httpErr(http.StatusPreconditionFailed,
			"the request has changed since you saw it — look at what it asks for now")
	}
	if !agree {
		sr.PendingTakeConsent = nil
		if !choiceAlreadyMade(srHandler{}, rd) {
			sr.TakeAssetDenied = true // a made choice has nothing left to deny
		}
		srLog(ctx, tx, locked, model.SeverityDefault, fmt.Sprintf(
			"%s refused %s's request to take %s.",
			playerDisplayName(ctx, tx.Q, player.ID), srRequesterName(ctx, tx.Q, locked, req),
			srAssetList(ctx, tx.Q, req.AssetIDs)))
		*outcome = takeRefused
		return nil
	}
	// The plan's options were chosen while the request was open (a game that was in this
	// state when this change deployed: the choice recorded and a request still open): the request
	// lapses, so it stops holding the row, and the choice stands.
	if choiceAlreadyMade(srHandler{}, rd) {
		sr.PendingTakeConsent = nil
		srLog(ctx, tx, locked, model.SeverityDefault, fmt.Sprintf(
			"%s's request to take %s lapsed: the plan's options were already chosen.",
			srRequesterName(ctx, tx.Q, locked, req), srAssetListOr(ctx, tx.Q, req.AssetIDs, "assets")))
		*outcome = takeLapsedChosen
		return nil
	}
	// The board may have changed since the request was stashed. The victim agreed to
	// give up these assets as they stood; if any has since moved or been destroyed
	// the consent no longer describes anything, so drop the request and let the
	// aggressor pick again (the option is not flagged denied — nobody refused).
	// The assets are held before they are read again, so another plan's move can't change one
	// between the check and the transfer.
	if err := srLockTakeAssets(ctx, tx.Q, locked, req); err != nil {
		return err
	}
	var staleErr error
	if *stale, staleErr = srStaleTakeAssets(ctx, tx.Q, locked, req); staleErr != nil {
		return fmt.Errorf("re-check the requested assets: %w", staleErr)
	}
	if len(*stale) > 0 {
		sr.PendingTakeConsent = nil
		srLog(ctx, tx, locked, model.SeverityDefault, fmt.Sprintf(
			"%s's request to take %s lapsed: %s no longer %s's to give. They can choose again.",
			srRequesterName(ctx, tx.Q, locked, req), srAssetListOr(ctx, tx.Q, req.AssetIDs, "assets"),
			srAssetListOr(ctx, tx.Q, *stale, "an asset"), playerDisplayName(ctx, tx.Q, req.VictimID)))
		*outcome = takeLapsedStale
		return nil
	}
	// The consent is announced once the transfer has gone through (and still ahead of
	// the "took" line it licenses).
	announceConsent := func(tx *PlanDeps) {
		srLog(ctx, tx, locked, model.SeverityDefault, fmt.Sprintf(
			"%s consented to %s's request.",
			playerDisplayName(ctx, tx.Q, player.ID), srRequesterName(ctx, tx.Q, locked, req)))
	}
	*outcome = takeAgreed
	return srApplyTake(ctx, tx, locked, rd, req, announceConsent)
}

// srLockTakeAssets locks every asset a take is about to write: the ones it names, and the
// rumor's subject when a pick leverages it (the target asset on a make, the preparer's main
// character on a mar). One call, so they are taken in id order.
func srLockTakeAssets(
	ctx context.Context, q *dbgen.Queries, plan *dbgen.Plan, req *gamepkg.TakeConsentRequest,
) error {
	ids := slices.Clone(req.AssetIDs)
	if slices.Contains(req.Choices, "leverage_target") {
		if req.Result == marOutcome {
			mc, err := srPreparerMainCharacter(ctx, q, plan)
			if err != nil {
				return fmt.Errorf("find the preparer's main character: %w", err)
			}
			if mc != nil {
				ids = append(ids, mc.ID)
			}
		} else if plan.TargetAssetID != nil {
			ids = append(ids, *plan.TargetAssetID)
		}
	}
	if _, err := q.LockAssetsByIDs(ctx, ids); err != nil {
		return fmt.Errorf("lock the assets: %w", err)
	}
	return nil
}

// sameIDs reports whether a and b name the same ids, in any order.
func sameIDs(a, b []int64) bool {
	x, y := slices.Clone(a), slices.Clone(b)
	slices.Sort(x)
	slices.Sort(y)
	return slices.Equal(x, y)
}

// takeAnswer is how a victim's answer to a take request ended, on the locked row.
type takeAnswer int

const (
	takeAgreed       takeAnswer = iota // the take was committed
	takeRefused                        // the victim refused; the option is flagged denied
	takeLapsedStale                    // an asset has moved or been destroyed; nobody refused
	takeLapsedChosen                   // the plan's options were chosen while the request was open
)

// srStaleTakeAssets returns the ids in a stashed take request that can no longer
// be taken: destroyed, gone, or no longer owned by the victim the request named.
// It checks the stashed assets, not whether the victim is still the player the
// rumor's target asset belongs to. Only a missing row counts as stale; any other
// database error is returned so a hiccup can't lapse a valid consent.
func srStaleTakeAssets(
	ctx context.Context,
	q *dbgen.Queries,
	plan *dbgen.Plan,
	req *gamepkg.TakeConsentRequest,
) ([]int64, error) {
	var stale []int64
	for _, aid := range req.AssetIDs {
		a, err := q.GetAssetByID(ctx, aid)
		if err != nil && !isNoRows(err) {
			return nil, fmt.Errorf("load asset %d: %w", aid, err)
		}
		if err != nil || a.GameID != plan.GameID || a.OwnerID != req.VictimID || a.IsDestroyed {
			stale = append(stale, aid)
		}
	}
	return stale, nil
}

// srAssetList renders asset ids as a marked, comma-joined list for log bodies
// ("**Ring**, **Crown**"); an asset that cannot be loaded is skipped.
func srAssetList(ctx context.Context, q *dbgen.Queries, ids []int64) string {
	names := make([]string, 0, len(ids))
	for _, id := range ids {
		if a, err := q.GetAssetByID(ctx, id); err == nil {
			names = append(names, assetMark(a.ID, a.Name))
		}
	}
	return joinWithAnd(names)
}

// srAssetListOr is srAssetList with a fallback for when no named asset can be
// loaded, so a log line never reads with a hole in it.
func srAssetListOr(ctx context.Context, q *dbgen.Queries, ids []int64, fallback string) string {
	if list := srAssetList(ctx, q, ids); list != "" {
		return list
	}
	return fallback
}

// srCommitTakeConsent commits a self-consented take (the aggressor taking from themselves needs
// no one else's agreement), inside the request's locked move: srApplyTake, then the event that
// ends the wait. It is one transaction, so a transfer that fails part-way leaves no asset moved.
func srCommitTakeConsent(
	ctx context.Context, tx *PlanDeps, locked *dbgen.Plan, resData *ResolutionData,
	req *gamepkg.TakeConsentRequest,
) error {
	if err := srApplyTake(ctx, tx, locked, resData, req, nil); err != nil {
		return err
	}
	// Part of the move: the commit can be the plan's last step, which closes it in this
	// transaction, and the table hears of the take before it hears the plan resolved.
	broadcastEvent(ctx, tx.Manager, locked.GameID, model.EventRumorTakeConsentResolved,
		model.RumorTakeConsentPayload{PlanID: locked.ID})
	return nil
}

// srRecheckTakeRequest re-decides, on the locked plan, what the take-request route decided before
// taking the lock, because another request can change each of them in between: the options are not
// already chosen or taken, no earlier request is still open (a second one would replace it, and the
// victim's Agree meant for the first would give away the second) or refused, the counter-rumor is
// written on a mar, the roll is the branch it was, the asker may still act (a Make Demands stand-in
// or the target asset's owner can change), and every asset named is still the victim's. It sets
// req.VictimID to who would lose them now.
func srRecheckTakeRequest(
	ctx context.Context,
	tx *PlanDeps,
	locked *dbgen.Plan,
	rd *ResolutionData,
	player *dbgen.Player,
	onMar bool,
	req *gamepkg.TakeConsentRequest,
) error {
	if choiceAlreadyMade(srHandler{}, rd) || (rd.SpreadRumors != nil && rd.SpreadRumors.TakeResolved) {
		return errChoiceAlreadyMade
	}
	if rd.SpreadRumors != nil && rd.SpreadRumors.PendingTakeConsent != nil {
		return errTakeConsentOpen
	}
	if rd.SpreadRumors != nil && rd.SpreadRumors.TakeAssetDenied {
		return errTakeRefused
	}
	if onMar && (rd.SpreadRumors == nil || rd.SpreadRumors.CounterRumorText == "") {
		return httpErr(http.StatusConflict, "write the counter-rumor before choosing options")
	}
	const stopped = "you can no longer ask for this take"
	isMar, err := planRollIsMar(ctx, tx.Q, locked)
	if err != nil {
		return fmt.Errorf("re-read the roll: %w", err)
	}
	if isMar != onMar {
		return httpErr(http.StatusForbidden, stopped)
	}
	var acts bool
	if onMar {
		acts, err = srIsMarActor(ctx, tx.Q, locked, player.ID)
	} else {
		acts, err = actsForPreparer(ctx, tx.Q, locked, player.ID)
	}
	if err != nil {
		return fmt.Errorf("re-check who may ask: %w", err)
	}
	if !acts {
		return httpErr(http.StatusForbidden, stopped)
	}
	if req.VictimID, err = srVictim(ctx, tx.Q, locked, onMar); err != nil {
		return err
	}
	// Asking writes no asset, so only a take from yourself, which commits here, holds them.
	if req.VictimID == player.ID {
		if err := srLockTakeAssets(ctx, tx.Q, locked, req); err != nil {
			return err
		}
	}
	stale, err := srStaleTakeAssets(ctx, tx.Q, locked, req)
	if err != nil {
		return fmt.Errorf("re-check the requested assets: %w", err)
	}
	if len(stale) > 0 {
		return httpErr(http.StatusConflict, "an asset in this request has changed hands or been destroyed")
	}
	return nil
}

// srApplyTake applies an agreed-to (or self-consented) take on the locked plan: it records the
// make/mar choices and runs srHandler.ApplyChoice exactly as MakeChoice would (creating the
// rumor row and applying inline leverage/reveal effects), then transfers each named asset to the
// aggressor and marks the take resolved. Clears the pending request. Mirrors the commit half of
// MakeChoice so the two paths stay in sync. The caller holds the plan's lock and has already
// refused a choice made and a request no longer open.
//
// announceConsent, when non-nil, is called once the assets have changed hands and before the
// "took" lines are posted: the victim's "consented" line reads ahead of the take it licenses. A
// self-consented take has no one else's consent to announce and passes nil. It is handed the
// transaction's deps and must post through them.
func srApplyTake(
	ctx context.Context,
	tx *PlanDeps,
	locked *dbgen.Plan,
	resData *ResolutionData,
	req *gamepkg.TakeConsentRequest,
	announceConsent func(tx *PlanDeps),
) error {
	resData.MakeMarChoices = make([]Choice, len(req.Choices))
	for i, opt := range req.Choices {
		resData.MakeMarChoices[i] = Choice{Option: opt}
	}
	// Who receives the assets is worked out before ApplyChoice writes the rumor: a failed
	// read here must refuse with nothing written, not leave a rumor a retry would repeat.
	// The aggressor receives the assets on a mar: the target-asset owner's riposte
	// stays with them. On a make the take is the preparer's own gain, so it goes to
	// whoever receives what the preparer gains: a resolved Make Demands keep_assets
	// winner, else the preparer. That holds whoever asks, because on a make the
	// asker is whoever acts for the preparer, and a perform_steps stand-in asks on
	// the preparer's behalf, not for themselves. Sources, in the rulings
	// file: a stand-in replaces the preparer one-to-one, and keep_assets gives its
	// winner what the preparer would gain (Make Demands); and a stand-in makes the
	// choices while the plan, and so its outcome, stays the preparer's (design
	// principle 9).
	recipient := req.RequestedBy
	if req.Result == makeOutcome {
		acts, aerr := actsForPreparer(ctx, tx.Q, locked, req.RequestedBy)
		if aerr != nil {
			return fmt.Errorf("check who acts for the preparer: %w", aerr)
		}
		if acts {
			var rerr error
			if recipient, rerr = AssetRecipientForPlan(ctx, tx.Q, locked); rerr != nil {
				return fmt.Errorf("resolve asset recipient: %w", rerr)
			}
		}
	}
	if err := (srHandler{}).ApplyChoice(ctx, tx, locked, resData, req.Choices, req.Result); err != nil {
		return fmt.Errorf("apply choices: %w", err)
	}
	taken := make([]rumorTake, 0, len(req.AssetIDs))
	for _, aid := range req.AssetIDs {
		t, err := takeRumorAsset(ctx, tx, locked, aid, recipient)
		if err != nil {
			return err
		}
		taken = append(taken, t)
	}
	if len(taken) > 0 {
		if announceConsent != nil {
			announceConsent(tx)
		}
		for _, t := range taken {
			announceRumorTake(ctx, tx, locked, t, recipient)
		}
	}
	sr := resData.EnsureSpreadRumors()
	sr.TakeResolved = true
	sr.TakenAssetIDs = append(sr.TakenAssetIDs, req.AssetIDs...)
	sr.PendingTakeConsent = nil
	return nil
}

// rumorTake is one asset a consented take has moved, held until the take's
// "took" line is posted (see srCommitTakeConsent).
type rumorTake struct {
	asset            dbgen.Asset
	oldOwnerID       int64
	wasMainCharacter bool
}

// takeRumorAsset transfers a single asset to newOwnerID and broadcasts the
// asset.taken event, but posts nothing: the caller announces the take with
// announceRumorTake once the whole take has gone through.
func takeRumorAsset(
	ctx context.Context,
	deps *PlanDeps,
	plan *dbgen.Plan,
	assetID, newOwnerID int64,
) (rumorTake, error) {
	asset, err := deps.Q.GetAssetByID(ctx, assetID)
	if err != nil {
		return rumorTake{}, fmt.Errorf("asset not found: %w", err)
	}
	updated, err := takeAssetEffect(ctx, deps.Q, deps.Manager, plan.GameID, asset.ID, asset.OwnerID, newOwnerID)
	if err != nil {
		return rumorTake{}, fmt.Errorf("could not transfer asset: %w", err)
	}
	return rumorTake{
		asset:            updated,
		oldOwnerID:       asset.OwnerID,
		wasMainCharacter: asset.IsMainCharacter && !updated.IsMainCharacter,
	}, nil
}

// announceRumorTake posts the action-log line for a take takeRumorAsset made. A take
// by the asset's own owner (a Make Demands keep_assets winner who is the victim, or a
// preparer taking their own) moved nothing: the line says they keep it, as the duel does
// (pduelClaimLine), under the plan's own code so it wears no taking's blue icon.
func announceRumorTake(ctx context.Context, deps *PlanDeps, plan *dbgen.Plan, t rumorTake, newOwnerID int64) {
	if t.oldOwnerID == newOwnerID {
		srLog(ctx, deps, plan, model.SeverityDefault, fmt.Sprintf("%s keeps %s.",
			playerDisplayName(ctx, deps.Q, newOwnerID), assetMark(t.asset.ID, t.asset.Name)))
		return
	}
	if g, gErr := deps.Q.GetGameByID(ctx, plan.GameID); gErr == nil {
		EmitAssetTaken(
			ctx,
			deps.Q,
			deps.Manager,
			plan.GameID,
			t.asset,
			t.oldOwnerID,
			newOwnerID,
			t.wasMainCharacter,
			logRow(g),
		)
	}
}

// ── Hide Source ───────────────────────────────────────────────────────────────

// srShelteringAsset loads the asset a hidden source's secret will sit under and
// checks it belongs to shelterOwner (the caller, or the preparer when a Make
// Demands winner stands in), as an error for the caller to answer with.
func srShelteringAsset(
	ctx context.Context, q *dbgen.Queries, plan *dbgen.Plan, callerID, shelterOwner, assetID int64,
) (dbgen.Asset, error) {
	asset, err := q.GetAssetByID(ctx, assetID)
	if err != nil {
		return asset, lookupErr(ctx, err, http.StatusNotFound, "secret asset not found")
	}
	if asset.OwnerID != shelterOwner || asset.GameID != plan.GameID {
		msg := "secret asset must be your own asset in this game"
		if shelterOwner != callerID {
			msg = "secret asset must be one of the preparer's assets"
		}
		return asset, httpErr(http.StatusForbidden, msg)
	}
	return asset, nil
}

// srSourceSecretText is the secret hide-source stores. By default it records the rumor
// it conceals the source of; typed text overrides it. The client's hide-source box
// starts from this sentence (hideSourcePrefill in
// frontend/src/lib/components/plans/rumors/shared.ts), and sends ” while it is
// unedited; keep the two in step.
func srSourceSecretText(
	ctx context.Context, q *dbgen.Queries, rumorID int64, typed string, shelterOwner, actorID int64,
) (string, error) {
	if text := strings.TrimSpace(typed); text != "" {
		return text, nil
	}
	rumor, err := q.GetRumorByID(ctx, rumorID)
	if err != nil {
		return "", fmt.Errorf("could not load the rumor: %w", err)
	}
	if shelterOwner != actorID {
		// A Make Demands winner wrote this about the preparer, so "you" would be false.
		return playerPlainName(ctx, q, shelterOwner) + " was the source of the rumor: " +
			plainCurlyQuote(rumor.Text), nil
	}
	return "You were the source of the rumor: " + plainCurlyQuote(rumor.Text), nil
}

// srHideSourceHandler handles POST /api/plans/:planId/hide-source.
//
// Removes source attribution from the rumor and writes a secret on one of the
// actor's own assets recording the hidden source. On a make result the actor
// is the preparer; on a mar result the actor is the target-asset owner (who
// is hiding themselves as the source of the counter-rumor).
//
// The secret's text is auto-derived from the rumor itself ("You were the
// source of the rumor: …") so the actor only has to pick the asset to tuck it
// under. secret_text is an optional override.
// Request body: {"secret_asset_id": N, "secret_text"?: "..."}
func srHideSourceHandler(deps *PlanDeps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		plan, player, ok := requirePlanAccess(w, r, deps.Q)
		if !ok {
			return
		}
		if plan.PlanType != model.PlanSpreadRumors {
			respondErr(w, http.StatusBadRequest, "hide-source is only for Spread Rumors")
			return
		}
		ctx := r.Context()
		onMar, authz := srAuthorizeActor(ctx, w, r, deps.Q, plan, player)
		if !authz {
			return
		}
		// Whose asset shelters the secret. Normally the caller's own. A Make Demands
		// winner who stands in for the preparer on a make picks one of the
		// PREPARER's assets instead: it is the preparer's rumor, so uncovering it
		// should lead there (design principle 9). On a mar the actor is the target
		// asset's owner, a third party who keeps their own role, and stays on their own.
		shelterOwner := player.ID
		if !onMar {
			shelterOwner = plan.PreparerID
		}

		var body struct {
			SecretAssetID int64  `json:"secret_asset_id"`
			SecretText    string `json:"secret_text"`
			Step          *int   `json:"step"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.SecretAssetID == 0 {
			respondErr(w, http.StatusBadRequest, "secret_asset_id is required")
			return
		}
		secretTextField, ok := textField(w, "secret_text", body.SecretText, maxNarrativeLen)
		if !ok {
			return
		}
		body.SecretText = secretTextField

		// Hiding the source, storing the secret, recording the completion and the lines
		// that announce them land together under the plan's lock (updatePlanStep): a
		// failed save must not leave a secret behind for a retry to duplicate, a second
		// tap waits and finds the pick spent, and an overlapping step's lines can't come
		// out of order. The sheltering asset is read on the locked row too. The events
		// are held until the commit.
		var rumorID int64
		var secretAsset dbgen.Asset
		var done int
		_, err := updatePlanStep(
			ctx,
			deps,
			plan.ID,
			// The plan keeps no words to compare, so a step already passed is always refused.
			func(_ *PlanDeps, _ *dbgen.Plan, resData *ResolutionData) (bool, error) {
				return stepLanded(body.Step, resData.EnsureSpreadRumors().HideSourceDone, nil)
			},
			func(tx *PlanDeps, locked *dbgen.Plan, resData *ResolutionData) error {
				var err error
				if secretAsset, err = srShelteringAsset(
					ctx,
					tx.Q,
					locked,
					player.ID,
					shelterOwner,
					body.SecretAssetID,
				); err != nil {
					return err
				}
				rumorID, err = srHideSourceLocked(
					ctx,
					tx,
					locked,
					resData,
					player,
					onMar,
					shelterOwner,
					secretAsset,
					body.SecretText,
				)
				done = resData.EnsureSpreadRumors().HideSourceDone
				return err
			},
		)
		if err != nil {
			respondHTTPErr(w, r, err)
			return
		}

		respond(w, http.StatusOK, map[string]any{
			"plan_id":         plan.ID,
			"rumor_id":        rumorID,
			"secret_asset_id": body.SecretAssetID,
			"done":            done,
		})
	}
}

// srHideSourceLocked is the hide-source step, run inside updatePlanLocked: the guards on
// the locked row, the secret, the counter and the lines that announce them.
func srHideSourceLocked(
	ctx context.Context, tx *PlanDeps, locked *dbgen.Plan, resData *ResolutionData,
	player *dbgen.Player, onMar bool, shelterOwner int64, secretAsset dbgen.Asset, typedText string,
) (int64, error) {
	sr := resData.SpreadRumors
	if sr == nil || sr.RumorID == nil {
		return 0, httpErr(http.StatusConflict, "rumor has not been created yet; call make-choice first")
	}
	// Server-authoritative completion: a stale client (re-prompted after a
	// refresh) must not write more source-secrets than were picked.
	if sr.HideSourceDone >= pickedChoiceCount(resData, srOptHideSource) {
		return 0, httpErr(http.StatusConflict, "hide-source already completed for this plan")
	}
	rumorID := *sr.RumorID

	secretText, err := srSourceSecretText(ctx, tx.Q, rumorID, typedText, shelterOwner, player.ID)
	if err != nil {
		return 0, err
	}

	sr.SourceHidden = true
	sr.HideSourceDone++
	sr.HideSourceAssetIDs = append(sr.HideSourceAssetIDs, secretAsset.ID)
	if err := srStoreSourceSecret(ctx, tx, rumorID, secretAsset, player.ID, shelterOwner, secretText); err != nil {
		return 0, err
	}

	// The event carries the typist (the stored author); the line names the
	// preparer's character behind the demander's prefix when a Make Demands
	// winner hid it for them. On a mar the actor is the asset's owner in their
	// own role.
	by := ownBreak(player.ID)
	if !onMar {
		by = breakerShown(ctx, tx.Q, locked, player.ID)
	}
	announceSecret(ctx, tx.Q, tx.Manager, secretAsset, player.ID,
		secretNotice{Row: locked.RowNumber, PlanID: &locked.ID, By: by})
	if shelterOwner != player.ID {
		broadcastEvent(ctx,
			tx.Manager,
			locked.GameID,
			model.EventSecretVisibilityGrant,
			model.SecretVisibilityGrantPayload{
				AssetID:  secretAsset.ID,
				PlayerID: shelterOwner,
			},
		)
	}

	// The dramatic-irony pair: EmitRumorCreated carries the character-level
	// "unknown source" record, and this is its player-level counterpart. The
	// fiction hides the spreader from the characters, never from the players,
	// so the table sees the gap between what it knows and what the characters
	// do. The secret line above already names the sheltering asset; this one
	// says what the hiding means. Secret text never appears.
	srLog(ctx, tx, locked, model.SeverityDefault, fmt.Sprintf(
		"%s hid themselves as the source — no one at court knows the rumor came from them.",
		breakerActor(ctx, tx.Q, by)))
	return rumorID, nil
}

// srStoreSourceSecret hides the rumor's source and stores the secret under
// secretAsset, inside the caller's transaction. writerID wrote the secret; when
// shelterOwner is someone else (a Make Demands winner writing it for the preparer)
// shelterOwner may read it too. The secret was written about their own rumor on
// their own asset, so they get that one secret only: granting the asset's secrets
// wholesale would show them everything else tucked under it.
func srStoreSourceSecret(
	ctx context.Context,
	tx *PlanDeps,
	rumorID int64,
	secretAsset dbgen.Asset,
	writerID, shelterOwner int64,
	text string,
) error {
	if err := tx.Q.SetRumorSourceHidden(ctx, rumorID); err != nil {
		return err
	}
	secret, err := createSecret(ctx, tx.Q, secretAsset.ID, writerID, text)
	if err != nil {
		return err
	}
	if shelterOwner != writerID {
		return tx.Q.AddSecretVisibility(ctx, dbgen.AddSecretVisibilityParams{
			SecretID: secret.ID, PlayerID: shelterOwner,
		})
	}
	return nil
}

// srStepActor names who acts in a Spread Rumors step for the log. On a make the
// actor is whoever acts for the preparer, so the preparer's character, behind a
// Make Demands winner's prefix when one drove it. On a mar it is the target asset's
// owner in their own role (srAuthorizeActor): never prefixed, even when that owner
// happens to be the preparer.
func srStepActor(ctx context.Context, q *dbgen.Queries, plan *dbgen.Plan, player *dbgen.Player, onMar bool) string {
	if onMar {
		return playerDisplayName(ctx, q, player.ID)
	}
	return demandActor(ctx, q, plan, plan.PreparerID)
}

// srRequesterSeat is whose character asked for a take: on a make the preparer's
// (the asker is whoever acts for them, a stand-in included, since a perform_steps
// stand-in asks on the preparer's behalf), on a mar the asset owner who asked in their own right.
func srRequesterSeat(plan *dbgen.Plan, req *gamepkg.TakeConsentRequest) int64 {
	if req.Result == makeOutcome {
		return plan.PreparerID
	}
	return req.RequestedBy
}

// srRequesterActor opens a take-consent line: the requester's character, behind a
// Make Demands winner's prefix when they asked in the preparer's place.
func srRequesterActor(ctx context.Context, q *dbgen.Queries, plan *dbgen.Plan, req *gamepkg.TakeConsentRequest) string {
	if req.Result == makeOutcome {
		return demandActor(ctx, q, plan, plan.PreparerID)
	}
	return playerDisplayName(ctx, q, req.RequestedBy)
}

// srRequesterName names the requester's character in a line about someone else's
// answer to the request (the victim refusing or consenting acts in their own
// role, so the line carries no prefix; the ask line already named the demander).
func srRequesterName(ctx context.Context, q *dbgen.Queries, plan *dbgen.Plan, req *gamepkg.TakeConsentRequest) string {
	return playerDisplayName(ctx, q, srRequesterSeat(plan, req))
}

// SavePrepData implements PrepDataSaver: Spread Rumors "keep it secret for now" moves
// the rumor text into a hidden Secret on one of the preparer's own assets (see
// stashSecretRumor) so other players can't read it until a Make publishes it.
func (srHandler) SavePrepData(
	ctx context.Context, q *dbgen.Queries, plan *dbgen.Plan, body *PreparePlanRequest,
) (*dbgen.Asset, error) {
	if body.SecretAssetID == nil {
		return nil, nil
	}
	return stashSecretRumor(ctx, q, plan.GameID, plan.PreparerID, *body.SecretAssetID, plan)
}
