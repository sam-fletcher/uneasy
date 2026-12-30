package handler

// handler/plan_spread_propaganda.go — Spread Propaganda plan handler (Phase 3b).
//
// Spread Propaganda (esteem, delay 3): The preparer spreads a message.
// Difficulty = preparer's rank on the esteem track.
//
// Make option: "create_artifact" — the preparer authors the societal-shift
// artifact (narrative + asset creation).
// Mar options (the preparer picks (difficulty − result) total; (a) and (c) may
// repeat, (b) and (d) are capped at one — deliberate deviations from the book's
// repeatable options, see ApplyChoice):
//   (a) "give_peer"    — a peer leaves the preparer's retinue, given to
//                        another player (sub-flow, once per pick)
//   (b) "lay_low"      — esteem lockout: preparer's next plan cannot be an
//                        esteem plan (applied on commit; one pick only)
//   (c) "break_self"   — the preparer breaks one of their own assets
//                        (sub-flow, once per pick)
//   (d) "counter_prop" — top interferer is handed a counter-propaganda plan at
//                        its pre-roll step: state a message and roll, or
//                        decline (created on commit; one pick only)
//
// Esteem lockout (b): sets ResData.SpreadPropaganda.EsteemLockout = true.
// Checked in validatePlanPreparation for all esteem-category plan types.
//
// (a) and (c) are depletable — a retinue runs out of peers, a player runs out
// of breakable assets — so each committed pick that has no target left is
// discharged through sp-forfeit-step. Without that hatch CanComplete blocks on
// a pick nobody can satisfy and the row can never be completed.
//
// Counter-propaganda (d): finds the top interferer by dice count (ties broken
// by best esteem rank), creates a new SP plan at current_row with status
// 'resolving' with no roll yet: its preparer opens the roll with sp-cast-roll or
// declines with sp-decline-counter. Depth capped at 1.

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"slices"

	"github.com/jackc/pgx/v5"

	dbgen "uneasy/db/gen"
	gamepkg "uneasy/game"
	"uneasy/model"
)

func init() {
	RegisterPlan(model.PlanSpreadPropaganda, spHandler{})
}

type spHandler struct{}

// Mar option keys for Spread Propaganda. Defined as constants because each is
// referenced across ApplyChoice, CanComplete, the sub-flow routes and the
// forfeit hatch. Mirrors Spread Rumors' srOpt* block.
const (
	spOptGivePeer    = "give_peer"
	spOptLayLow      = "lay_low"
	spOptBreakSelf   = "break_self"
	spOptCounterProp = "counter_prop"
)

func (spHandler) Metadata() PlanMetadata {
	return PlanMetadata{Category: model.CategoryEsteem, Delay: 3}
}

func (spHandler) ValidatePreparation(_ context.Context, _ *ValidationContext) (*int16, string) {
	return nil, "" // no plan-specific prerequisites; fixed delay
}

func (spHandler) ComputeDifficulty(
	ctx context.Context,
	q *dbgen.Queries,
	plan *dbgen.Plan,
	_ *ResolutionData,
) (int16, error) {
	preparerRank, err := playerRankInCategory(ctx, q, plan.GameID, plan.PreparerID, model.CategoryEsteem)
	if err != nil {
		return 0, fmt.Errorf("could not determine preparer ranking: %w", err)
	}
	return gamepkg.SpreadPropagandaDifficulty(preparerRank), nil
}

// OnResolve opens the pre-roll narration step and returns nil — no roll yet. The
// plan sits in 'resolving' until the preparer summarises the message and how
// they have been spreading it, which sp-cast-roll posts for the table to read
// before it creates the roll (plan_preroll.go). No log entry here: the standard
// plan.resolving post marks the start and cast-roll posts the narration itself.
func (spHandler) OnResolve(ctx context.Context, deps *PlanDeps, plan *dbgen.Plan) (*dbgen.DiceRoll, error) {
	resData := loadResolutionData(plan.ResolutionData)
	resData.EnsureSpreadPropaganda().PreRollDone = false
	if err := saveResolutionData(ctx, deps.Q, plan.ID, resData); err != nil {
		return nil, fmt.Errorf("could not open pre-roll step: %w", err)
	}
	return nil, nil
}

// CheckChoice refuses a make/mar before the pre-roll narration has been cast, or
// while the roll it opened is still unsettled.
func (spHandler) CheckChoice(
	_ context.Context,
	_ *dbgen.Queries,
	_ *dbgen.Plan,
	_ *dbgen.Player,
	resData *ResolutionData,
	roll *dbgen.DiceRoll,
	result string,
) error {
	if roll == nil {
		return errors.New("summarize your message and cast the dice before choosing options")
	}
	// A mar is committed once. Without this a second request could re-post the
	// head-down line and overwrite the committed picks, dropping an owed step.
	if result == marOutcome && resData.ChoicesCommitted() {
		return httpErr(http.StatusConflict, "this mar's options are already chosen")
	}
	return nil
}

// spCastRollHandler handles POST /api/plans/:planId/sp-cast-roll. The preparer
// "summarize[s] the message you want the public to take from your propaganda and
// describe[s] again how you've been spreading it" (book p.58). The text is
// recorded, posted as the preparer's own scene post, and only then is the roll
// created — so everyone choosing whether to help or interfere has read it.
//
// Request body: {"narration": "..."}
func spCastRollHandler(deps *PlanDeps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		plan, player, ok := requirePreRollOpen(w, r, deps.Q, model.PlanSpreadPropaganda)
		if !ok {
			return
		}
		var body struct {
			Narration string `json:"narration"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			respondErr(w, http.StatusBadRequest, "invalid JSON")
			return
		}
		narration, ok := textField(w, "narration", body.Narration, maxLongTextLen)
		if !ok {
			return
		}
		if narration == "" {
			respondErr(w, http.StatusBadRequest,
				"summarize your message and describe how you've been spreading it before casting")
			return
		}

		ctx := r.Context()
		resData := loadResolutionData(plan.ResolutionData)
		waits, err := spCounterWaitsOnParent(ctx, deps.Q, &resData)
		if err != nil {
			respondInternalErr(w, r, "could not check the parent plan", err)
			return
		}
		if waits {
			respondErr(w, http.StatusConflict, spCounterWaitMsg)
			return
		}
		// The post, the roll and the closed step are one transaction (castPlanRoll); the
		// checks above are early answers, and the parent's are made again on the locked row.
		roll, err := castPlanRoll(ctx, deps, plan.ID,
			func(tx *PlanDeps, locked *dbgen.Plan, data *ResolutionData) (*dbgen.DiceRoll, error) {
				waits, err := spCounterWaitsOnParent(ctx, tx.Q, data)
				if err != nil {
					return nil, fmt.Errorf("could not check the parent plan: %w", err)
				}
				if waits {
					return nil, httpErr(http.StatusConflict, spCounterWaitMsg)
				}
				difficulty, err := spHandler{}.ComputeDifficulty(ctx, tx.Q, locked, data)
				if err != nil {
					return nil, fmt.Errorf("could not compute difficulty: %w", err)
				}
				// Post BEFORE the roll exists: the narration is what the table reads to decide
				// whether to help or interfere, so it must be on the record first.
				postPlanNarration(ctx, tx, locked, player.ID, narration)
				roll, err := openPreRollRoll(ctx, tx, locked, difficulty)
				if err != nil {
					return nil, fmt.Errorf("could not create dice roll: %w", err)
				}
				sp := data.EnsureSpreadPropaganda()
				sp.PreRollDone = true
				sp.PreRollText = narration
				return roll, nil
			})
		if err != nil {
			respondHTTPErr(w, r, err)
			return
		}

		respond(w, http.StatusOK, map[string]any{"plan_id": plan.ID, "roll": roll})
	}
}

// ApplyChoice resolves a Spread Propaganda make/mar.
//
// Make: opens the artifact-authoring sub-flow (the rules' only make effect;
// "create_artifact" is the single make option in the UI). The artifact itself is
// created — and named — later by the preparer via create-artifact, in one
// transaction (no placeholder); see applySpreadPropagandaMake.
//
// Mar (option keys match frontend MAR_OPTIONS.spread_propaganda):
//   - "lay_low"      → esteem lockout (preparer's next plan cannot be esteem)
//   - "break_self"   → preparer breaks one of their own assets (extra route)
//   - "give_peer"    → a peer leaves the preparer's retinue (extra route)
//   - "counter_prop" → the top interferer may spread their own propaganda now,
//     or decline (spDeclineCounterHandler)
func (spHandler) ApplyChoice(
	ctx context.Context,
	deps *PlanDeps,
	plan *dbgen.Plan,
	resData *ResolutionData,
	choices []string,
	result string,
) error {
	if result == makeOutcome {
		return applySpreadPropagandaMake(ctx, deps, plan, resData)
	}

	// "Keep your head down" is capped at one pick, a deliberate deviation from the
	// book's repeatable options (design principle 7: the table's
	// disapproval is what keeps a repeat in check, and online it is far weaker).
	// The picker enforces it too, but a hand-made request must not repeat it. This
	// runs before anything is applied, so a rejected request leaves no effect and
	// no post.
	if countOf(choices, spOptLayLow) > 1 {
		return httpErr(http.StatusUnprocessableEntity,
			"keep your head down can be chosen only once on a mar")
	}
	// Counter-propaganda is capped at one for the same reason: one option must not
	// absorb a whole mar, and a second pick would only spend budget on nothing.
	if countOf(choices, spOptCounterProp) > 1 {
		return httpErr(http.StatusUnprocessableEntity,
			"counter-propaganda can be chosen only once on a mar")
	}

	// Check co-opt can fire BEFORE anything is applied. A later pick in the same
	// submission failing would otherwise leave the earlier ones half-applied —
	// lay_low has already posted its log line by the time counter_prop errors —
	// and the picker greys counter_prop out in exactly this case, so reaching
	// here means a stale client.
	if slices.Contains(choices, spOptCounterProp) && !spCoOptAlreadyFired(resData) {
		_, reason, err := spCoOptInterferers(ctx, deps.Q, plan, resData)
		if err != nil {
			return err
		}
		if reason != "" {
			// A refusal written for the player, not a failure: a stale client picked an
			// option the board has since closed. It rode a 500's text before, which
			// serverFailedMsg now keeps from the player.
			return httpErr(http.StatusConflict, reason)
		}
	}

	for _, choice := range choices {
		switch choice {
		case spOptLayLow:
			// Capped at one pick (validated above), so this logs once.
			resData.EnsureSpreadPropaganda().EsteemLockout = true
			spLog(ctx, deps, plan, model.SeverityDefault,
				fmt.Sprintf("%s must keep their head down — their next plan cannot involve esteem.",
					playerDisplayName(ctx, deps.Q, plan.PreparerID)))

		case spOptGivePeer, spOptBreakSelf:
			// Asset pickers — the actual transfer/break happens via the
			// give-peer / break-self routes, once per pick. How many are owed
			// comes from pickedChoiceCount, not an immediate action here.

		case spOptCounterProp:
			// Fires its side effect on commit (unlike give_peer/break_self,
			// which defer to a sub-flow). Capped at one pick (validated above);
			// the guard stays for an idempotent re-apply.
			if spCoOptAlreadyFired(resData) {
				continue
			}
			if err := applyCoOpt(ctx, deps, plan, resData); err != nil {
				return err
			}
		}
	}
	return nil
}

// ForcedChoice: a made Spread Propaganda has one option — author the artifact —
// so the outcome is fixed by the roll and applies itself when the dice land. The
// artifact (and the narration that comes with it) is the step that follows. The
// mar's picks are real decisions and are never forced.
func (spHandler) ForcedChoice(result string, _, _ int16) ([]string, bool) {
	if result == makeOutcome {
		return []string{"create_artifact"}, true
	}
	return nil, false
}

// applySpreadPropagandaMake opens the artifact-authoring sub-flow the make step
// mandates. It does NOT create the artifact: the rules call for the preparer to
// author it ("Create an artifact representing the societal shift"), so the asset
// is created — and named — in one transaction by create-artifact (spCreateArtifact),
// never as a placeholder. Here we only flag that the artifact is owed; CanComplete
// gates the plan until it exists. Idempotent.
func applySpreadPropagandaMake(
	ctx context.Context,
	deps *PlanDeps,
	plan *dbgen.Plan,
	resData *ResolutionData,
) error {
	sp := resData.EnsureSpreadPropaganda()
	if sp.ArtifactID != nil {
		return nil // already authored (idempotent re-apply)
	}
	sp.ArtifactRequired = true

	spLog(ctx, deps, plan, model.SeverityDefault,
		fmt.Sprintf("%s reshaped society — they must now author the artifact embodying the shift.",
			playerDisplayName(ctx, deps.Q, plan.PreparerID)))
	return nil
}

// CanComplete blocks completion until the made artifact has been authored and
// every committed give_peer / break_self pick has been performed — or
// discharged through sp-forfeit-step, the hatch for a pick whose last target is
// gone. The mar is repeatable, so "how many are owed" is server-authoritative
// from the committed choices (pickedChoiceCount), not a boolean flag — see
// subflowPicksRemaining.
func (spHandler) CanComplete(_ *dbgen.Plan, resData *ResolutionData) error {
	// Unlike a plain nil-check, EnsureSpreadPropaganda() also covers the case
	// where give_peer/break_self were picked but ApplyChoice never allocated
	// SpreadPropaganda (it has no immediate effect to record — the sub-flow
	// routes are the only writers) — subflowPicksRemaining below still needs
	// to run in that case.
	sp := resData.EnsureSpreadPropaganda()
	if sp.ArtifactRequired && sp.ArtifactID == nil {
		return errors.New("preparer must author the societal-shift artifact (POST /plans/{planId}/create-artifact)")
	}
	return subflowPicksRemaining(resData,
		subflowProgress{spOptGivePeer, "give-peer", sp.GivePeerDone},
		subflowProgress{spOptBreakSelf, "break-self", sp.BreakSelfDone},
	)
}

// ResolvingWaitees names a Make Demands perform_steps winner while the committed
// make/mar still owes them work. The winner stands in for the preparer on every
// post-commit step — the artifact, the peer handed over, the asset broken, the
// forfeit — and the server refuses the preparer all of them (requireResolutionActor),
// so the generic plan_resolving case, which names the preparer, would point the
// table at the one player who cannot act.
//
// The pre-commit window is covered by pendingPerformStepsChooser, and once
// nothing is owed the preparer completes (completion stays theirs), so both fall
// through to the generic case.
func (spHandler) ResolvingWaitees(ctx context.Context, q *dbgen.Queries, plan *dbgen.Plan) (model.RowState, bool) {
	resData := loadPlanResolutionData(plan)
	// A counter-propaganda step in flight (this plan's own, or its child's) names
	// the interferer alone, once the parent owes no step of its own: it comes
	// after the preparer's other mar steps (spCounterWaitees).
	// planResolvingGate asks the FIRST resolving plan on the row, and the child is created
	// after its parent so normally sorts after it (row_order). Were it ever asked first,
	// the generic case would name the interferer before their turn, so a counter still
	// waiting on its parent names the parent's actor here too.
	if spCounterAwaitsInterfererShown(ctx, q, plan, &resData) {
		if parent, parentData, err := spCounterParent(ctx, q, &resData); err == nil && parent != nil {
			if actor := spOwedStepActor(ctx, q, parent, parentData); actor != 0 {
				return markStandIn(
					model.RowState{Kind: model.RowStatePlanResolving, ActingPlayerIDs: []int64{actor}},
					parent,
					actor,
				), true
			}
		}
	}
	if ids := spCounterWaitees(ctx, q, plan, &resData); len(ids) > 0 {
		return model.RowState{Kind: model.RowStateAwaitCounterPropaganda, ActingPlayerIDs: ids}, true
	}
	winner, owed := performStepsStillOwed(ctx, q, plan, &resData, spHandler{}.CanComplete)
	if !owed {
		return model.RowState{}, false
	}
	return markStandIn(
		model.RowState{Kind: model.RowStatePlanResolving, ActingPlayerIDs: []int64{winner}},
		plan,
		winner,
	), true
}

func (spHandler) ExtraRoutes(deps *PlanDeps) map[string]http.HandlerFunc {
	return map[string]http.HandlerFunc{
		"sp-cast-roll":       spCastRollHandler(deps),
		"sp-decline-counter": spDeclineCounterHandler(deps),
		"give-peer":          spGivePeerHandler(deps),
		"break-self":         spBreakSelfHandler(deps),
		"create-artifact":    spCreateArtifactHandler(deps),
		"sp-forfeit-step":    spForfeitStepHandler(deps),
	}
}

// AutoCompleteAfterChoice resolves the plan the moment its last step lands
// (CanComplete holds it until every committed pick is performed or forfeited).
// Spread Propaganda has no embedded scene to play out, and the follow scene is a separate step
// after resolution, so the preparer's "Complete plan" click only agreed to what the
// server had already checked (design principle 3). Every move that can be the last
// step closes the plan in its own transaction (updatePlanLocked).
func (spHandler) AutoCompleteAfterChoice(_ *dbgen.Plan, _ *ResolutionData) bool {
	return true
}

// spCreateArtifactHandler handles POST /api/plans/:planId/create-artifact.
//
// On a made plan the preparer "describe[s] the changes that come from this, and
// create[s] an artifact that embodies the shift in society" (book p.58). Both
// halves are one step — no extra gate (principle 3): the narration of the changes
// rides in the same request as the artifact and is posted as the author's own
// scene post, so it is on the record whether or not anyone reads the artifact.
//
// The artifact is created under the chosen name in a single transaction (no placeholder)
// and routes ownership through AssetRecipientForPlan, so a resolved Make Demands
// keep_assets winner claims it. Preparer-gated and required — it gates completion
// (CanComplete) until the artifact exists. Mirrors Propose Decree's enact-law.
//
// Request body: {"narration": "the changes society undergoes",
//
//	"name": "the artifact's name", "marginalia": ["one entry"]}
func spCreateArtifactHandler(deps *PlanDeps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		plan, player, ok := requirePlanForExtraRoute(w, r, deps.Q, model.PlanSpreadPropaganda)
		if !ok {
			return
		}
		var body struct {
			Narration  string   `json:"narration"`
			Name       string   `json:"name"`
			Marginalia []string `json:"marginalia"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			respondErr(w, http.StatusBadRequest, "invalid JSON")
			return
		}
		narration, ok := textField(w, "narration", body.Narration, maxLongTextLen)
		if !ok {
			return
		}
		if narration == "" {
			respondErr(
				w,
				http.StatusBadRequest,
				"describe the changes that come from this before authoring the artifact",
			)
			return
		}
		name, ok := textField(w, "name", body.Name, maxAssetNameLen)
		if !ok {
			return
		}
		if name == "" {
			respondErr(w, http.StatusBadRequest, "name is required to author the artifact")
			return
		}
		margText, err := requireOneMarginalia(body.Marginalia)
		if err != nil {
			respondErr(w, http.StatusBadRequest, err.Error())
			return
		}

		// The artifact, the plan's note of it and what is said about it land together
		// under the plan's lock: a second tap waits and finds it authored.
		ctx := r.Context()
		var asset dbgen.Asset
		err = updatePlanLocked(
			ctx,
			deps,
			plan.ID,
			func(tx *PlanDeps, locked *dbgen.Plan, resData *ResolutionData) error {
				var err error
				asset, err = spCreateArtifactLocked(ctx, tx, locked, resData, player, narration, name, margText)
				return err
			},
		)
		if err != nil {
			respondHTTPErr(w, r, err)
			return
		}
		respond(w, http.StatusOK, map[string]any{"plan_id": plan.ID, "asset": asset})
	}
}

// spCreateArtifactLocked is the create-artifact step, run inside updatePlanLocked: who
// may author it and that it is still owed are decided on the locked row.
func spCreateArtifactLocked(
	ctx context.Context, tx *PlanDeps, locked *dbgen.Plan, resData *ResolutionData,
	player *dbgen.Player, narration, name, margText string,
) (dbgen.Asset, error) {
	if err := resolutionActorErr(ctx, tx.Q, locked, player.ID); err != nil {
		return dbgen.Asset{}, err
	}
	sp := resData.EnsureSpreadPropaganda()
	if !sp.ArtifactRequired {
		return dbgen.Asset{}, httpErr(http.StatusConflict, "this plan does not call for an artifact")
	}
	if sp.ArtifactID != nil {
		return dbgen.Asset{}, httpErr(http.StatusConflict, "the artifact has already been authored")
	}
	recipient, err := AssetRecipientForPlan(ctx, tx.Q, locked)
	if err != nil {
		return dbgen.Asset{}, failedErr(ctx, "could not resolve asset recipient", err)
	}

	// Created already named (deliberately NOT derived from the propaganda message —
	// the artifact represents the societal shift the preparer narrates, not a copy of
	// their talking points).
	asset, marginalia, err := createAssetWithFirstMarginalia(ctx, tx.Q, dbgen.CreateAssetParams{
		GameID:    locked.GameID,
		OwnerID:   recipient,
		CreatorID: locked.PreparerID,
		AssetType: model.AssetArtifact,
		Name:      name,
	}, margText)
	if err != nil {
		return dbgen.Asset{}, failedErr(ctx, "could not create societal-shift artifact", err)
	}
	sp.ArtifactID = &asset.ID

	broadcastEvent(ctx, tx.Manager, locked.GameID, model.EventAssetCreated,
		model.AssetPayload{Asset: assetWithMarginalia{Asset: asset, Marginalia: marginalia}})
	// What the preparer says stays their post. A perform-steps winner's words are the
	// preparer's character's at the demander's demand, so they are a log line, with the
	// text in curly quotes exactly as typed (a player post would carry the winner's byline).
	if winner := demandedSeatShown(ctx, tx.Q, locked, locked.PreparerID); winner != 0 {
		spLog(ctx, tx, locked, model.SeverityDefault, fmt.Sprintf("%s described the changes society undergoes: %s",
			demandActor(ctx, tx.Q, locked, locked.PreparerID), curlyQuote(narration)))
	} else {
		postPlanNarration(ctx, tx, locked, player.ID, "The changes society undergoes: "+narration)
	}
	// The changes are a truth on the Public Record (owner, 2026-12-25; DECISIONS, Screen
	// anatomy, "Who, when and editing on the record"), written in the same move, so a
	// refused or repeated step writes none. The text is the narration alone; author_id is
	// whoever typed it, a Make Demands stand-in included, and the line on the record names
	// the plan's preparer instead.
	truth, err := tx.Q.CreateTruth(ctx, dbgen.CreateTruthParams{
		GameID:       locked.GameID,
		OriginPlanID: locked.ID,
		Text:         narration,
		AuthorID:     &player.ID,
	})
	if err != nil {
		return dbgen.Asset{}, failedErr(ctx, "could not record the changes society undergoes", err)
	}
	broadcastEvent(ctx, tx.Manager, locked.GameID, model.EventTruthDeclared,
		model.TruthDeclaredPayload{Truth: truth})
	spLog(ctx, tx, locked, model.SeverityDefault,
		fmt.Sprintf("%s authored a new artifact, %s, embodying the societal shift, with marginalia: %s.",
			demandActor(ctx, tx.Q, locked, locked.PreparerID), assetMark(asset.ID, asset.Name), curlyQuote(margText)))
	// make-choice's panel watches for the artifact to appear; nudge non-actors.
	broadcastEvent(ctx, tx.Manager, locked.GameID, model.EventPlanChoiceApplied, model.PlanChoiceAppliedPayload{
		PlanID: locked.ID,
	})
	return asset, nil
}

// MaxChoices: make creates exactly one artifact; the mar list is chosen equal
// to (difficulty − result).
func (spHandler) MaxChoices(result string, rollResult, difficulty int16) int {
	if result == makeOutcome {
		return 1
	}
	return int(difficulty - rollResult)
}

// spLog emits a Spread Propaganda action-log entry anchored to the plan's row.
func spLog(ctx context.Context, deps *PlanDeps, plan *dbgen.Plan, severity int32, body string) {
	EmitSystemPost(ctx, deps.Q, deps.Manager, plan.GameID, "plan.spread_propaganda",
		severity, body, plan.RowNumber, &plan.ID, nil,
		map[string]any{"plan_id": plan.ID})
}

// ── Co-opt (recursive propaganda) ────────────────────────────────────────────

// spCoOptAlreadyFired reports whether this plan already spawned its recursive
// propaganda plan — the idempotence guard for a duplicate counter_prop pick.
func spCoOptAlreadyFired(resData *ResolutionData) bool {
	return resData.SpreadPropaganda != nil && resData.SpreadPropaganda.RecursivePlanID != nil
}

// spCoOptInterferers is the single source of truth for whether mar option (d)
// can fire. It returns the roll's interferers (ordered top first) when it can,
// or a user-facing reason when it cannot — a recursive plan (depth is capped at
// 1) or a roll nobody interfered with, in which case there is no one to spread
// propaganda of their own. err is for genuine failures only.
//
// The picker mirrors this to grey the option out with the same reason
// (SpreadPropagandaPanel.svelte coOptBlocker); keep the two in step.
func spCoOptInterferers(
	ctx context.Context,
	q *dbgen.Queries,
	plan *dbgen.Plan,
	resData *ResolutionData,
) (interferers []dbgen.ListInterferenceDiceByRollRow, reason string, err error) {
	if sp := resData.SpreadPropaganda; sp != nil && sp.OriginalPlanID != nil {
		return nil, "Counter-propaganda can't be chosen on a plan that is itself counter-propaganda.", nil
	}
	roll, err := q.GetDiceRollByPlanID(ctx, &plan.ID)
	if err != nil {
		return nil, "", fmt.Errorf("could not find dice roll for plan: %w", err)
	}
	interferers, err = q.ListInterferenceDiceByRoll(ctx, roll.ID)
	if err != nil {
		return nil, "", fmt.Errorf("could not list interference dice: %w", err)
	}
	if len(interferers) == 0 {
		return nil, "Nobody interfered with this roll, so there is no one to spread propaganda of their own.", nil
	}
	return interferers, "", nil
}

// applyCoOpt implements SP mar option (d): the top interferer gets one step at
// the current row — state their message and open the roll, or decline.
func applyCoOpt(
	ctx context.Context,
	deps *PlanDeps,
	plan *dbgen.Plan,
	resData *ResolutionData,
) error {
	interferers, reason, err := spCoOptInterferers(ctx, deps.Q, plan, resData)
	if err != nil {
		return err
	}
	if reason != "" {
		return httpErr(http.StatusConflict, reason)
	}

	topCount := interferers[0].DiceCount
	topPlayerID, err := pickBestEsteemRanked(ctx, deps.Q, plan.GameID, interferers, topCount)
	if err != nil {
		return fmt.Errorf("could not determine top interferer: %w", err)
	}

	game, err := deps.Q.GetGameByID(ctx, plan.GameID)
	if err != nil {
		return fmt.Errorf("could not load game: %w", err)
	}

	count, err := deps.Q.CountPlansOnRow(ctx, dbgen.CountPlansOnRowParams{
		GameID:    game.ID,
		RowNumber: new(game.CurrentRow),
	})
	if err != nil {
		return fmt.Errorf("could not count the row's plans: %w", err)
	}

	// Create the recursive SP plan.
	recursivePlan, err := deps.Q.CreatePlan(ctx, dbgen.CreatePlanParams{
		GameID:           game.ID,
		PlanType:         model.PlanSpreadPropaganda,
		Category:         model.CategoryEsteem,
		PreparerID:       topPlayerID,
		TargetPlayerID:   nil,
		TargetAssetID:    nil,
		RowNumber:        new(game.CurrentRow),
		RowOrder:         int16(count),
		PreparedAtRow:    game.CurrentRow,
		PreparationNotes: nil,
	})
	if err != nil {
		return fmt.Errorf("could not create recursive propaganda plan: %w", err)
	}

	// Mark it as resolving immediately (skips the pending phase).
	err = setPlanStatus(ctx, deps.Q, dbgen.SetPlanStatusParams{
		ID:     recursivePlan.ID,
		Status: model.PlanResolving,
	})
	if err != nil {
		return fmt.Errorf("could not mark recursive plan as resolving: %w", err)
	}

	// Tag it in ResData so its own co-opt option is blocked. It opens at the same
	// pre-roll step as any Spread Propaganda (PreRollDone false, no roll): the
	// interferer states their message and opens the roll with sp-cast-roll, or
	// declines with sp-decline-counter. The roll — and with it the table's
	// help-or-interfere decision — waits for that message.
	parentID := plan.ID
	recursiveResData := ResolutionData{
		SpreadPropaganda: &SpreadPropagandaResolutionData{OriginalPlanID: &parentID},
	}
	if err = saveResolutionData(ctx, deps.Q, recursivePlan.ID, recursiveResData); err != nil {
		return fmt.Errorf("could not save recursive plan data: %w", err)
	}

	// Record the recursive plan ID in the parent's ResData.
	resData.EnsureSpreadPropaganda().RecursivePlanID = &recursivePlan.ID

	// counter_plan_id is how spCounterAnchor finds this line: the parent has others of its code.
	EmitSystemPost(ctx, deps.Q, deps.Manager, plan.GameID, "plan.spread_propaganda",
		model.SeverityImportant,
		fmt.Sprintf("%s was the top interferer and may now spread propaganda of their own, or decline.",
			playerDisplayName(ctx, deps.Q, topPlayerID)),
		plan.RowNumber, &plan.ID, nil,
		map[string]any{"plan_id": plan.ID, "counter_plan_id": recursivePlan.ID})
	// The counter starts here, not through PlanResolution. The plan.resolving event
	// carries the whole plan, so an open page adds the counter to the Public Record at
	// once (PlanResolving in ws-handlers.ts). Its "is resolving" log line waits for the
	// parent's close (spPostCounterResolving), so it opens its own block in the chat
	// after the parent's closing line, not inside the parent's block. Until then the record's
	// line for it opens the line above (spCounterAnchor).
	if fresh, err := deps.Q.GetPlanByID(ctx, recursivePlan.ID); err != nil {
		logFailure(ctx, "could not load the counter-propaganda to send its resolving event", err,
			"recursive_plan_id", recursivePlan.ID)
	} else {
		broadcastEvent(ctx, deps.Manager, game.ID, model.EventPlanResolving, model.PlanPayload{Plan: fresh})
	}

	return nil
}

// pickBestEsteemRanked selects the player with the lowest esteem rank
// (= highest status) among those tied at topCount interference dice.
func pickBestEsteemRanked(
	ctx context.Context,
	q *dbgen.Queries,
	gameID int64,
	interferers []dbgen.ListInterferenceDiceByRollRow,
	topCount int64,
) (int64, error) {
	bestRank := int16(999)
	bestPlayerID := int64(0)

	for _, row := range interferers {
		if row.DiceCount < topCount {
			break // rows are ordered by dice_count DESC
		}
		rank, err := playerRankInCategory(ctx, q, gameID, row.PlayerID, model.CategoryEsteem)
		if errors.Is(err, pgx.ErrNoRows) {
			continue // no ranking yet: they can't be the best ranked
		}
		if err != nil {
			return 0, fmt.Errorf("could not read an interferer's esteem rank: %w", err)
		}
		if rank < bestRank {
			bestRank = rank
			bestPlayerID = row.PlayerID
		}
	}

	if bestPlayerID == 0 {
		if len(interferers) > 0 {
			return interferers[0].PlayerID, nil // fallback
		}
		return 0, errors.New("no interferers found")
	}
	return bestPlayerID, nil
}

// hasEsteemLockout lives in handler/eligibility.go (it queries Postgres).

// ── Give Peer (mar option a) ──────────────────────────────────────────────────

// spGivePeerHandler handles POST /api/plans/:planId/give-peer.
//
// Mar option (a): a peer leaves the preparer's retinue and is handed to
// another player. Only the preparer may call it, only after "give_peer" was
// chosen. Request body: {"peer_asset_id": A, "to_player_id": P}
func spGivePeerHandler(deps *PlanDeps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		plan, player, ok := requirePlanAccess(w, r, deps.Q)
		if !ok {
			return
		}
		if plan.PlanType != model.PlanSpreadPropaganda {
			respondErr(w, http.StatusBadRequest, "give-peer is only for Spread Propaganda")
			return
		}
		if plan.Status != model.PlanResolving {
			respondErr(w, http.StatusConflict, "plan is not in resolving status")
			return
		}
		var body struct {
			PeerAssetID int64 `json:"peer_asset_id"`
			ToPlayerID  int64 `json:"to_player_id"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.PeerAssetID == 0 || body.ToPlayerID == 0 {
			respondErr(w, http.StatusBadRequest, "peer_asset_id and to_player_id are required")
			return
		}

		// The transfer, the count and the line land together under the plan's lock, with the
		// peer held still while it is checked and moved.
		ctx := r.Context()
		err := updatePlanLocked(
			ctx,
			deps,
			plan.ID,
			func(tx *PlanDeps, locked *dbgen.Plan, resData *ResolutionData) error {
				return spGivePeerLocked(ctx, tx, locked, resData, player, body.PeerAssetID, body.ToPlayerID)
			},
		)
		if err != nil {
			respondHTTPErr(w, r, err)
			return
		}

		respond(w, http.StatusOK, map[string]any{
			"plan_id":       plan.ID,
			"peer_asset_id": body.PeerAssetID,
			"to_player_id":  body.ToPlayerID,
		})
	}
}

// spGivePeerLocked is the give-peer step, run inside updatePlanLocked: every guard is
// checked against the locked plan and the locked asset, so a second tap finds the pick
// spent and a peer that left meanwhile is not given twice.
func spGivePeerLocked(
	ctx context.Context, tx *PlanDeps, locked *dbgen.Plan, resData *ResolutionData,
	player *dbgen.Player, peerID, toPlayerID int64,
) error {
	if err := resolutionActorErr(ctx, tx.Q, locked, player.ID); err != nil {
		return err
	}
	sp := resData.EnsureSpreadPropaganda()
	// Server-authoritative completion: a stale client (re-prompted after a
	// refresh) must not give away more peers than were picked.
	if sp.GivePeerDone >= pickedChoiceCount(resData, spOptGivePeer) {
		return httpErr(http.StatusConflict, "give-peer already completed for this plan")
	}

	asset, err := lockAsset(ctx, tx.Q, peerID, "peer asset not found")
	if err != nil {
		return err
	}
	if asset.GameID != locked.GameID || asset.OwnerID != locked.PreparerID {
		return httpErr(http.StatusForbidden, "peer must be one of the preparer's assets")
	}
	if asset.AssetType != model.AssetPeer {
		return httpErr(http.StatusBadRequest, "asset must be a peer")
	}
	// A destroyed peer has already left the retinue, so it is not a target
	// this pick can be spent on — spEligibleGivePeers excludes it too, and
	// the two must agree or the forfeit hatch and the route disagree about
	// whether a target remains.
	if asset.IsDestroyed {
		return httpErr(http.StatusConflict, "that peer is destroyed")
	}
	if toPlayerID == locked.PreparerID {
		return httpErr(http.StatusBadRequest, "give the peer to another player, not yourself")
	}
	recipient, err := tx.Q.GetPlayerByID(ctx, toPlayerID)
	if err != nil || recipient.GameID != locked.GameID {
		return lookupErr(ctx, err, http.StatusBadRequest, "recipient must be a player at this table")
	}

	if _, err := takeAssetEffect(
		ctx, tx.Q, tx.Manager, locked.GameID, asset.ID, locked.PreparerID, toPlayerID,
	); err != nil {
		return failedErr(ctx, "could not transfer peer", err)
	}
	sp.GivePeerDone++

	spLog(ctx, tx, locked, model.SeverityDefault,
		fmt.Sprintf("%s lost the peer %s to %s.",
			demandActor(ctx, tx.Q, locked, locked.PreparerID), assetMark(asset.ID, asset.Name),
			playerDisplayName(ctx, tx.Q, toPlayerID)))
	return nil
}

// ── Break Self (mar option c) ─────────────────────────────────────────────────

// spBreakSelfHandler handles POST /api/plans/:planId/break-self.
//
// Mar option (c): "word of your laughable ideas gets around — break yourself."
// The preparer breaks one of their own assets: tearing one marginalia, or — on
// a blank asset — destroying it outright. Only the resolution actor may call
// it, only after "break_self" was chosen.
//
// Request body: {"asset_id": A, "marginalia_id": M}
//
// marginalia_id may be omitted (or 0) when the asset is blank; asset_id may be
// omitted when a marginalia_id is given, which names its asset anyway.
func spBreakSelfHandler(deps *PlanDeps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		plan, player, ok := requirePlanAccess(w, r, deps.Q)
		if !ok {
			return
		}
		if plan.PlanType != model.PlanSpreadPropaganda {
			respondErr(w, http.StatusBadRequest, "break-self is only for Spread Propaganda")
			return
		}
		if plan.Status != model.PlanResolving {
			respondErr(w, http.StatusConflict, "plan is not in resolving status")
			return
		}
		var body struct {
			AssetID      int64 `json:"asset_id"`
			MarginaliaID int64 `json:"marginalia_id"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil ||
			(body.AssetID == 0 && body.MarginaliaID == 0) {
			respondErr(w, http.StatusBadRequest, "asset_id is required")
			return
		}

		// The tear, the count and the line land together under the plan's lock, with the
		// asset held still while it is checked and broken.
		ctx := r.Context()
		var out spBreakSelfOutcome
		err := updatePlanLocked(
			ctx,
			deps,
			plan.ID,
			func(tx *PlanDeps, locked *dbgen.Plan, resData *ResolutionData) error {
				var err error
				out, err = spBreakSelfLocked(ctx, tx, locked, resData, player, body.AssetID, body.MarginaliaID)
				return err
			},
		)
		if err != nil {
			respondHTTPErr(w, r, err)
			return
		}

		var tornMargID *int64
		if out.m != nil {
			tornMargID = &out.m.ID
		}
		respond(w, http.StatusOK, map[string]any{
			"plan_id":       plan.ID,
			"marginalia_id": tornMargID,
			"asset_id":      out.assetID,
			"destroyed":     out.destroyed,
		})
	}
}

// spBreakSelfOutcome is what a break-self leaves for the response.
type spBreakSelfOutcome struct {
	assetID   int64
	m         *dbgen.Marginalium
	destroyed bool
}

// spBreakSelfLocked is the break-self step, run inside updatePlanLocked: the guards on the
// locked plan and the locked asset. The marginalia is read after the asset is locked, so a
// tear made meanwhile is seen and the pick is not spent on nothing.
func spBreakSelfLocked(
	ctx context.Context, tx *PlanDeps, locked *dbgen.Plan, resData *ResolutionData,
	player *dbgen.Player, assetID, marginaliaID int64,
) (spBreakSelfOutcome, error) {
	var out spBreakSelfOutcome
	if err := resolutionActorErr(ctx, tx.Q, locked, player.ID); err != nil {
		return out, err
	}
	sp := resData.EnsureSpreadPropaganda()
	// Server-authoritative completion: a stale client (re-prompted after a
	// refresh) must not break more assets than were picked.
	if sp.BreakSelfDone >= pickedChoiceCount(resData, spOptBreakSelf) {
		return out, httpErr(http.StatusConflict, "break-self already completed for this plan")
	}

	// A client that sent only a marginalia_id (the route's original shape)
	// still names its asset unambiguously, so derive it rather than 400.
	if assetID == 0 {
		m, err := tx.Q.GetMarginaliaByID(ctx, marginaliaID)
		if err != nil {
			return out, lookupErr(ctx, err, http.StatusNotFound, "marginalia not found")
		}
		assetID = m.AssetID
	}

	asset, err := lockAsset(ctx, tx.Q, assetID, "asset not found")
	if err != nil {
		return out, err
	}
	if asset.GameID != locked.GameID || asset.OwnerID != locked.PreparerID {
		return out, httpErr(http.StatusForbidden, "the asset must be one of the preparer's assets")
	}
	if asset.IsDestroyed {
		return out, httpErr(http.StatusConflict, "asset is already destroyed")
	}

	// nil m = a blank asset: there is nothing to tear, so the break destroys
	// it outright (adr/DRAFT_PEERS_AND_BLANK_ASSETS_PLAN.md D3). Blank assets
	// are breakable by design, so the picker offers them and this route must
	// accept one with no marginalia_id.
	if out.m, err = resolveBreakTarget(ctx, tx.Q, &asset, marginaliaID); err != nil {
		return out, err
	}

	by, err := breakerFor(ctx, tx.Q, locked, player.ID)
	if err != nil {
		return out, failedErr(ctx, "could not check who breaks", err)
	}
	if out.destroyed, err = breakLockedAssetWrites(ctx, tx.Q, &asset, out.m, by); err != nil {
		return out, failedErr(ctx, "could not break asset", err)
	}
	announceBreak(ctx, tx.Q, tx.Manager, &asset, out.m, by, out.destroyed)
	sp.BreakSelfDone++
	out.assetID = asset.ID

	spLog(ctx, tx, locked, breakSeverity(asset.OwnerID, by.ChosenBy),
		fmt.Sprintf("%s broke their own %s amid the backlash.%s",
			breakerActor(ctx, tx.Q, by), assetMark(asset.ID, asset.Name),
			brokenAssetDetail(ctx, tx.Q, asset.OwnerID, out.m, out.destroyed)))
	return out, nil
}

// ── Forfeit Step (escape hatch for a depletable mar pick) ─────────────────────

// spForfeitStepHandler handles POST /api/plans/:planId/sp-forfeit-step.
//
// Discharges the remaining picks of a depletable mar step as a no-op when no
// valid target is left: give_peer with the preparer's retinue emptied, or
// break_self with nothing of theirs still breakable. Both are repeatable, so
// the mar budget can be spent on more of them than the preparer has targets
// for — and then CanComplete blocks forever on picks that can never be
// satisfied, leaving the panel a dead disabled button and the row
// uncompletable by anyone at the table. The picker now caps each option at its
// live target count, so an over-pick needs a stale client or a target lost
// between commit and resolution; this is the hatch for both.
//
// Mirrors Seek Answers' seek-forfeit-step and Spread Rumors' sr-forfeit-step,
// including the server-side re-verification: NO eligible target may exist
// before anything is discharged, so a stale or hand-rolled client cannot
// forfeit its way out of an obligation it could still meet. Nothing happens to
// any asset; the forfeit is logged for transparency.
//
// Request body: {"step": "give_peer" | "break_self"}
func spForfeitStepHandler(deps *PlanDeps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		plan, player, ok := requirePlanForExtraRoute(w, r, deps.Q, model.PlanSpreadPropaganda)
		if !ok {
			return
		}
		var body struct {
			Step string `json:"step"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			respondErr(w, http.StatusBadRequest, "invalid JSON")
			return
		}

		// The counts, the discharge and its line are read and written together under the
		// plan's lock, so they can't race a pick that is landing.
		ctx := r.Context()
		var remaining int
		closed, err := updatePlanLockedClosing(ctx, deps, plan.ID,
			func(tx *PlanDeps, locked *dbgen.Plan, resData *ResolutionData) error {
				var err error
				remaining, err = spForfeitLocked(ctx, tx, locked, resData, player, body.Step)
				return err
			})
		if err != nil {
			respondHTTPErr(w, r, err)
			return
		}
		if closed == nil {
			broadcastRowState(ctx, deps.Q, deps.Manager, plan.GameID)
		}
		respond(w, http.StatusOK, map[string]any{"plan_id": plan.ID, "step": body.Step, "forfeited": remaining})
	}
}

// spForfeitLocked discharges the remaining picks of one step that has no valid target
// left, inside updatePlanLocked, and returns how many it discharged.
func spForfeitLocked(
	ctx context.Context, tx *PlanDeps, locked *dbgen.Plan, resData *ResolutionData,
	player *dbgen.Player, step string,
) (int, error) {
	if err := resolutionActorErr(ctx, tx.Q, locked, player.ID); err != nil {
		return 0, err
	}
	sp := resData.EnsureSpreadPropaganda()

	var remaining, eligible int
	var noun string
	var err error
	switch step {
	case spOptGivePeer:
		remaining = pickedChoiceCount(resData, spOptGivePeer) - sp.GivePeerDone
		eligible, err = spEligibleGivePeers(ctx, tx, locked)
		noun = "peer to give up"
	case spOptBreakSelf:
		remaining = pickedChoiceCount(resData, spOptBreakSelf) - sp.BreakSelfDone
		eligible, err = spEligibleSelfBreaks(ctx, tx, locked)
		noun = "asset of their own to break"
	default:
		return 0, httpErr(http.StatusBadRequest, "step must be give_peer or break_self")
	}
	if err != nil {
		return 0, failedErr(ctx, "could not count eligible targets", err)
	}
	if remaining <= 0 {
		return 0, httpErr(http.StatusConflict, "no remaining picks to forfeit for this step")
	}
	if eligible > 0 {
		return 0, httpErr(http.StatusConflict, "valid targets remain — complete the step instead of forfeiting")
	}

	switch step {
	case spOptGivePeer:
		sp.GivePeerDone += remaining
	case spOptBreakSelf:
		sp.BreakSelfDone += remaining
	}

	// The count stays unit-less ("2 forfeited"): Seek Answers' and Spread Rumors'
	// forfeit logs each spell out pick/picks, and a third copy of those literals
	// trips goconst package-wide.
	spLog(ctx, tx, locked, model.SeverityDefault, fmt.Sprintf(
		"%s had no eligible %s — %d forfeited.",
		demandActor(ctx, tx.Q, locked, locked.PreparerID), noun, remaining))

	// The forfeit advances a done-counter inside resolution_data; nudge
	// non-actors to refetch the plan, since broadcastRowState alone won't
	// refresh resolution_data on their clients.
	broadcastEvent(ctx, tx.Manager, locked.GameID, model.EventPlanChoiceApplied,
		model.PlanChoiceAppliedPayload{PlanID: locked.ID})
	return remaining, nil
}

// spEligibleGivePeers counts the live peers still in the preparer's retinue —
// the targets a give_peer pick can be spent on. There is always another player
// to hand one to (a table seats at least two), so the retinue is the whole
// constraint. Mirror of the frontend preparerPeers picker.
func spEligibleGivePeers(ctx context.Context, deps *PlanDeps, plan *dbgen.Plan) (int, error) {
	assets, err := deps.Q.ListAssetsByOwner(ctx, plan.PreparerID)
	if err != nil {
		return 0, err
	}
	count := 0
	for _, a := range assets {
		if a.GameID == plan.GameID && a.AssetType == model.AssetPeer && !a.IsDestroyed {
			count++
		}
	}
	return count, nil
}

// spEligibleSelfBreaks counts the preparer's own assets a break_self pick could
// still land on. A blank asset counts: the break destroys it outright
// (adr/DRAFT_PEERS_AND_BLANK_ASSETS_PLAN.md D3), which is why this goes through
// assetIsBreakable rather than an intact-marginalia test.
//
// It counts ASSETS, not available breaks — an asset with three intact
// marginalia absorbs three picks. That is enough here, because the count is
// only ever used as "is it zero?"; the picker's own cap (shared.ts
// breaksAvailable) is what has to be per-break exact.
func spEligibleSelfBreaks(ctx context.Context, deps *PlanDeps, plan *dbgen.Plan) (int, error) {
	assets, err := deps.Q.ListAssetsByOwner(ctx, plan.PreparerID)
	if err != nil {
		return 0, err
	}
	count := 0
	for _, a := range assets {
		if a.GameID != plan.GameID || a.IsDestroyed {
			continue
		}
		breakable, err := assetIsBreakable(ctx, deps.Q, a.ID)
		if err != nil {
			return 0, err
		}
		if breakable {
			count++
		}
	}
	return count, nil
}

// ── Counter-propaganda: decline ──────────────────────────────────────────────

// spCounterAwaitsInterferer reports whether plan is a counter-propaganda plan
// (mar option d) still at its pre-roll step: resolving, not yet rolled, not yet
// declined. The roll's existence is the authority for "rolled", as in
// requirePreRollOpen. It is the single source of truth for this wait, shared by
// ResolvingWaitees and the decline route.
//
// A failed read of the roll is an error, never "no roll yet": that would let the
// interferer decline a plan that has rolled. spCounterAwaitsInterfererShown is the
// best-effort twin for the Waiting On bar.
func spCounterAwaitsInterferer(
	ctx context.Context, q *dbgen.Queries, plan *dbgen.Plan, resData *ResolutionData,
) (bool, error) {
	sp := resData.SpreadPropaganda
	if plan.Status != model.PlanResolving || sp == nil || sp.OriginalPlanID == nil ||
		sp.PreRollDone || sp.CounterDeclined {
		return false, nil
	}
	rolled, err := planHasRoll(ctx, q, plan.ID)
	return !rolled && err == nil, err
}

func spCounterAwaitsInterfererShown(
	ctx context.Context, q *dbgen.Queries, plan *dbgen.Plan, resData *ResolutionData,
) bool {
	awaits, err := spCounterAwaitsInterferer(ctx, q, plan, resData)
	return err == nil && awaits
}

// spCounterWaitMsg is the 409 for a counter-propaganda cast or decline made while
// the preparer's own plan still owes a step.
const spCounterWaitMsg = "counter-propaganda comes after the preparer's other steps: " +
	"wait until they have finished them"

// spDeclineCounterHandler handles POST /api/plans/:planId/sp-decline-counter.
//
// The top interferer, handed a counter-propaganda plan by the preparer's mar,
// may decline to spread a message of their own (owner ruling 2026-11-03):
// declining is a political act, since a flop would land on them. Declining is
// logged and closes the plan with no effect — no roll was made, so it takes the
// same "closed with no effect" ending as a fizzled plan. The parent plan is
// unaffected: any step it still owes carries on, as it did while the child was
// rolling, and if it owes none it has already resolved.
func spDeclineCounterHandler(deps *PlanDeps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		plan, player, ok := requirePlanForExtraRoute(w, r, deps.Q, model.PlanSpreadPropaganda)
		if !ok {
			return
		}
		if player.ID != plan.PreparerID {
			respondErr(w, http.StatusForbidden, "only the plan's preparer can use this route")
			return
		}
		// The decline, its line and the plan's end (no roll was made, so no result) are one
		// move: a second tap waits and finds the plan closed, and a cast sent beside it
		// either wins the lock and is what stands, or finds the plan gone.
		ctx := r.Context()
		_, err := lockAndUpdatePlan(ctx, deps, plan.ID, closeRule{outcome: fizzledOutcome},
			func(tx *PlanDeps, locked *dbgen.Plan, resData *ResolutionData) error {
				return spDeclineCounterLocked(ctx, tx, locked, resData, player)
			})
		if err != nil {
			respondHTTPErr(w, r, err)
			return
		}
		respond(w, http.StatusOK, map[string]any{"plan_id": plan.ID})
	}
}

// spDeclineCounterLocked is the decline, run inside the plan's lock: that there is still a
// counter-propaganda to decline, and that the parent owes no step first, are decided on the
// locked row.
func spDeclineCounterLocked(
	ctx context.Context, tx *PlanDeps, locked *dbgen.Plan, resData *ResolutionData, player *dbgen.Player,
) error {
	if player.ID != locked.PreparerID {
		return httpErr(http.StatusForbidden, "only the plan's preparer can use this route")
	}
	awaits, err := spCounterAwaitsInterferer(ctx, tx.Q, locked, resData)
	if err != nil {
		return failedErr(ctx, "could not check the counter-propaganda", err)
	}
	if !awaits {
		return httpErr(http.StatusConflict, "there is no counter-propaganda to decline")
	}
	waits, err := spCounterWaitsOnParent(ctx, tx.Q, resData)
	if err != nil {
		return failedErr(ctx, "could not check the parent plan", err)
	}
	if waits {
		return httpErr(http.StatusConflict, spCounterWaitMsg)
	}
	resData.EnsureSpreadPropaganda().CounterDeclined = true
	spLog(ctx, tx, locked, model.SeverityImportant, fmt.Sprintf(
		"%s declined to spread propaganda of their own.",
		playerDisplayName(ctx, tx.Q, locked.PreparerID)))
	return nil
}

// countOf returns how many times v appears in s.
func countOf(s []string, v string) int {
	n := 0
	for _, x := range s {
		if x == v {
			n++
		}
	}
	return n
}

// spOwedStepActor is who must act on a resolving Spread Propaganda that still
// owes a step (artifact, give_peer, break_self): the Make Demands perform_steps
// winner standing in for the preparer, else the preparer. 0 when nothing is owed.
func spOwedStepActor(ctx context.Context, q *dbgen.Queries, plan *dbgen.Plan, resData *ResolutionData) int64 {
	if plan.Status != model.PlanResolving || (spHandler{}).CanComplete(plan, resData) == nil {
		return 0
	}
	if w := performStepsWinnerShown(ctx, q, plan); w != 0 {
		return w
	}
	return plan.PreparerID
}

// spCounterParent loads the parent of a counter-propaganda plan (mar option d)
// and its resolution data. nil when plan is not a counter or the parent is gone; a
// failed read is an error, never "gone", which would stop the counter waiting for the
// parent's steps.
func spCounterParent(
	ctx context.Context, q *dbgen.Queries, resData *ResolutionData,
) (*dbgen.Plan, *ResolutionData, error) {
	sp := resData.SpreadPropaganda
	if sp == nil || sp.OriginalPlanID == nil {
		return nil, nil, nil
	}
	pp, err := q.GetPlanByID(ctx, *sp.OriginalPlanID)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil, nil
	}
	if err != nil {
		return nil, nil, err
	}
	pd := loadPlanResolutionData(&pp)
	return &pp, &pd, nil
}

// spCounterWaitsOnParent reports whether a counter-propaganda plan must still
// wait because the preparer's own plan owes a step (artifact, give_peer,
// break_self). Counter-propaganda comes after the preparer's other mar steps
// (RULINGS, Spread Propaganda; the game waits on one step at a time), so the
// interferer's cast and decline are refused until the parent has performed or
// forfeited them all. The parent exists from the commit but its picks come first.
// A failed read is an error, never "no wait": sp-cast-roll would stop waiting for the
// parent. spCounterWaitsOnParentShown is the best-effort twin for the Waiting On bar.
func spCounterWaitsOnParent(ctx context.Context, q *dbgen.Queries, resData *ResolutionData) (bool, error) {
	parent, parentData, err := spCounterParent(ctx, q, resData)
	if err != nil || parent == nil {
		return false, err
	}
	return spOwedStepActor(ctx, q, parent, parentData) != 0, nil
}

func spCounterWaitsOnParentShown(ctx context.Context, q *dbgen.Queries, resData *ResolutionData) bool {
	waits, err := spCounterWaitsOnParent(ctx, q, resData)
	return err == nil && waits
}

// spCounterWaitees names who the table waits on while a counter-propaganda plan
// sits at its pre-roll step: the interferer alone (cast or decline), and only once
// the parent owes no step of its own. While it does, the counter is not open and
// nil comes back, so the parent's own waitees name whoever performs its step. It is
// computed the same way from either plan of the pair. nil when no
// counter-propaganda step is waiting.
func spCounterWaitees(ctx context.Context, q *dbgen.Queries, plan *dbgen.Plan, resData *ResolutionData) []int64 {
	sp := resData.SpreadPropaganda
	if sp == nil {
		return nil
	}
	switch {
	case spCounterAwaitsInterfererShown(ctx, q, plan, resData):
		if spCounterWaitsOnParentShown(ctx, q, resData) {
			return nil
		}
		return []int64{plan.PreparerID}
	case sp.RecursivePlanID != nil:
		child, err := q.GetPlanByID(ctx, *sp.RecursivePlanID)
		if err != nil {
			return nil
		}
		cd := loadPlanResolutionData(&child)
		if !spCounterAwaitsInterfererShown(ctx, q, &child, &cd) || spCounterWaitsOnParentShown(ctx, q, &cd) {
			return nil
		}
		return []int64{child.PreparerID}
	}
	return nil
}

// spCounterAnchor is where the record's line for a counter-propaganda lands while
// it has no "is resolving" line: on the parent's line announcing it (owner,
// 2026-12-27, RULINGS Spread Propaganda), until spPostCounterResolving runs. One
// played before 2026-12-24 never got its own line, and its announcement carries
// no id, so it lands on the parent's "is resolving" line for good.
// pgx.ErrNoRows for a plan that is no counter-propaganda.
func spCounterAnchor(ctx context.Context, q *dbgen.Queries, gameID, planID int64) (int64, error) {
	plan, err := q.GetPlanByID(ctx, planID)
	if err != nil {
		return 0, err
	}
	sp := loadResolutionData(plan.ResolutionData).SpreadPropaganda
	if sp == nil || sp.OriginalPlanID == nil {
		return 0, pgx.ErrNoRows
	}
	return q.FindCounterPropagandaAnchor(ctx, dbgen.FindCounterPropagandaAnchorParams{
		GameID: gameID, ParentID: *sp.OriginalPlanID, CounterID: planID,
	})
}

// spPostCounterResolving posts the "is resolving" line of the counter-propaganda
// that a parent's mar created. It runs when the parent closes, inside the close's
// transaction and after the parent's closing line, so the counter's block opens in
// the chat after the parent's, not inside it. The parent closes once (its close is a
// conditional store), so the line is posted once; a close that rolls back posts
// nothing. A counter that is no longer resolving (already closed) gets no line.
func spPostCounterResolving(ctx context.Context, tx *PlanDeps, parent *dbgen.Plan) error {
	rd := loadResolutionData(parent.ResolutionData)
	if rd.SpreadPropaganda == nil || rd.SpreadPropaganda.RecursivePlanID == nil {
		return nil
	}
	counter, err := tx.Q.GetPlanByID(ctx, *rd.SpreadPropaganda.RecursivePlanID)
	if err != nil {
		return fmt.Errorf("load the counter-propaganda to announce it: %w", err)
	}
	if counter.PlanType != model.PlanSpreadPropaganda || counter.Status != model.PlanResolving {
		return nil
	}
	EmitPlanResolving(ctx, tx.Q, tx.Manager, counter)
	return nil
}

// AfterCloseInTx implements CloseFollower: a parent that spawned a counter-propaganda
// posts the counter's "is resolving" line after its own closing line.
func (spHandler) AfterCloseInTx(ctx context.Context, tx *PlanDeps, closed *dbgen.Plan) error {
	return spPostCounterResolving(ctx, tx, closed)
}
