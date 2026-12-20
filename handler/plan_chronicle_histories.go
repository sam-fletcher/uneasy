package handler

// handler/plan_chronicle_histories.go — Chronicle Histories plan handler (Phase 3b).
//
// Chronicle Histories (knowledge, delay 5): The preparer investigates a
// historical problem through invoked artifacts.
//
// Difficulty = max(preparer's knowledge rank, count of invoked artifacts).
// NOTE: artifacts may be invoked during the pre-roll scene, so difficulty is
// computed in the cast-roll route (after the invoke phase closes), not at
// kickoff.
//
// Preparing: preparation_notes required (the historical problem).
//
// Pre-Roll: OnResolve opens the invoke phase (status 'resolving',
// InvokePhaseClosed=false) without creating a roll. The preparer then sets the
// scene in one shot via cast-roll: it records the chosen artifact invocations,
// posts the scene narration, closes the phase, and creates the dice roll.
//
// Make: choose N options equal to the dice result. Options are repeatable
// (owner ruling, 2026-11-01): the best result is 6 and a mar has up to five
// players picking once each, so they could not all be distinct.
//   - "break_artifact"   → tear a marginalia on an invoked artifact
//   - "invoke_another"   → invoke another artifact (added to InvokedArtifactIDs)
//   - "echo_present"     → narrative only
//   - "total_control"    → requires consent from affected players (narrative)
//
// Mar: ALL players (not just preparer) each choose one option from the make list.
// Non-preparer choices go through the mar-choice extra route.
//
// NOTE: CH currently does not award any new asset to the preparer — artifacts
// are invoked, not gained, and marginalia are torn in place. If future rules
// add a preparer-gained asset to this plan, route its owner through
// AssetRecipientForPlan(ctx, q, plan).
//
// Extra routes:
//   POST /api/plans/:planId/cast-roll         {"artifact_ids": [N], "scene": "..."}
//   POST /api/plans/:planId/make-step         {"option": "...", "narration": "...", "asset_id": N, "marginalia_id": M}
//   POST /api/plans/:planId/mar-choice        {"choice": "...", "asset_id": N}

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"strings"

	dbgen "uneasy/db/gen"
	gamepkg "uneasy/game"
	"uneasy/model"
)

func init() {
	RegisterPlan(model.PlanChronicleHistories, chHandler{})
}

type chHandler struct{}

// The Chronicle Histories make-step choices, as stored in resolution_data.
const (
	chChoiceBreakArtifact = "break_artifact"
	chChoiceInvokeAnother = "invoke_another"
	chChoiceEchoPresent   = "echo_present"
	chChoiceTotalControl  = "total_control"
)

func (chHandler) Metadata() PlanMetadata {
	return PlanMetadata{Category: model.CategoryKnowledge, Delay: 5}
}

func (chHandler) ValidatePreparation(_ context.Context, v *ValidationContext) (*int16, string) {
	if v.Notes == "" {
		return nil, "chronicle_histories requires preparation_notes describing the historical problem"
	}
	return nil, ""
}

func (chHandler) ComputeDifficulty(
	ctx context.Context,
	q *dbgen.Queries,
	plan *dbgen.Plan,
	resData *ResolutionData,
) (int16, error) {
	rank, err := playerRankInCategory(ctx, q, plan.GameID, plan.PreparerID, model.CategoryKnowledge)
	if err != nil {
		return 0, fmt.Errorf("could not determine preparer knowledge rank: %w", err)
	}
	return gamepkg.ChronicleHistoriesDifficulty(rank, *resData), nil
}

// PlanSceneParticipants: every player, from the moment the plan-scene opens.
// Make is preparer-only, but a Mar requires every player in the game to
// submit one choice (chMarChoiceHandler, gated on CountPlayersInGame) — and
// the outcome isn't known until after the roll, which happens after the
// scene has already opened. Seeding the full roster up front (rather than
// growing it only if a mar occurs) means a mar-chooser can always speak in
// character the moment their turn comes.
func (chHandler) PlanSceneParticipants(ctx context.Context, q *dbgen.Queries, plan *dbgen.Plan) ([]int64, error) {
	players, err := q.GetPlayersByGame(ctx, plan.GameID)
	if err != nil {
		return nil, fmt.Errorf("load chronicle roster: %w", err)
	}
	ids := make([]int64, len(players))
	for i := range players {
		ids[i] = players[i].ID
	}
	return ids, nil
}

// OnResolve opens the pre-roll invoke phase and returns nil — no roll yet.
// Mirrors Propose Decree's council shape: the plan sits in 'resolving' with
// InvokePhaseClosed=false until the preparer sets the scene, chooses the
// artifacts to invoke, and casts the dice via the cast-roll route (which records
// the invocations, posts the scene, computes difficulty, and creates the roll).
// No log entry here — the standard plan.resolving post already marks the start,
// and the preparer's own scene text is logged by cast-roll.
func (chHandler) OnResolve(ctx context.Context, deps *PlanDeps, plan *dbgen.Plan) (*dbgen.DiceRoll, error) {
	resData := loadResolutionData(plan.ResolutionData)
	ch := resData.EnsureChronicleHistories()
	ch.InvokePhaseClosed = false
	if err := saveResolutionData(ctx, deps.Q, plan.ID, resData); err != nil {
		return nil, fmt.Errorf("could not open invoke phase: %w", err)
	}
	// Return nil — the roll is created later when the preparer calls cast-roll.
	return nil, nil
}

// CheckChoice refuses a make/mar before the invoke phase has ended in a cast: the
// plan has no roll until then, so a submission would commit with nothing rolled.
func (chHandler) CheckChoice(
	_ context.Context,
	_ *dbgen.Queries,
	_ *dbgen.Plan,
	_ *dbgen.Player,
	_ *ResolutionData,
	roll *dbgen.DiceRoll,
	_ string,
) error {
	if roll == nil {
		return errors.New("set the scene and cast the dice before choosing options")
	}
	return nil
}

// AutoApplyChoiceOnRoll opts Chronicle Histories into recording what its roll
// owes the moment the dice land. CanComplete has no roll access, so it can only
// enforce a budget that was copied into resolution_data — and that copy used to be
// made by the first make-step / mar-choice. Until then CanComplete saw no budget
// and passed, so the preparer could complete a made Chronicle with zero steps (or a
// marred one with nobody having chosen). Capturing it here closes that gap: the
// plan cannot complete before its steps are done, from the first instant.
func (chHandler) AutoApplyChoiceOnRoll() bool {
	return true
}

// ApplyChoice captures the gate each outcome sets and announces it (a make's
// success, a mar's opening). A make is
// "choose options equal to your result", one make-step at a time; a mar is "all
// players choose one", one mar-choice each. Mechanical effects go through those
// extra routes. Idempotent: the make-step and mar-choice routes keep their own
// capture as a fallback for plans rolled before this existed, and a second call
// finds the gate already set.
func (chHandler) ApplyChoice(
	ctx context.Context,
	deps *PlanDeps,
	plan *dbgen.Plan,
	resData *ResolutionData,
	_ []string,
	result string,
) error {
	ch := resData.EnsureChronicleHistories()
	if result == makeOutcome {
		if ch.MakeBudget != 0 {
			return nil
		}
		roll, err := deps.Q.GetDiceRollByPlanID(ctx, &plan.ID)
		if err != nil || roll.Result == nil {
			return fmt.Errorf("load chronicle roll: %w", err)
		}
		ch.MakeBudget = *roll.Result
		chLogSuccess(ctx, deps, plan)
		return nil
	}
	if ch.MarActive {
		return nil
	}
	count, err := deps.Q.CountPlayersInGame(ctx, plan.GameID)
	if err != nil {
		return fmt.Errorf("count chronicle choosers: %w", err)
	}
	ch.MarActive = true
	ch.MarRequiredChoices = int16(count)
	chLogMar(ctx, deps, plan)
	return nil
}

// MaxChoices caps the preparer's make picks at the dice result ("choose options
// equal to your result"). The mar path is per-player (one each) and is driven
// by the mar-choice route, not make-choice, so it carries no fixed budget here.
func (chHandler) MaxChoices(result string, rollResult, _ int16) int {
	if result == makeOutcome {
		return int(rollResult)
	}
	return -1
}

// CanComplete enforces both resolution gates without roll access:
//   - mar: every player present when the mar scene began must have submitted
//     exactly one choice ("all players choose one option from the make list");
//   - make: the preparer must have submitted all MakeBudget options
//     ("choose options equal to your result"), one per make-step.
func (chHandler) CanComplete(_ *dbgen.Plan, resData *ResolutionData) error {
	ch := resData.ChronicleHistories
	if ch == nil {
		return nil
	}
	if ch.MarActive {
		submitted := chDistinctMarChoosers(resData)
		if submitted < ch.MarRequiredChoices {
			return fmt.Errorf("%d of %d players still need to choose a mar option",
				ch.MarRequiredChoices-submitted, ch.MarRequiredChoices)
		}
		return nil
	}
	if ch.MakeBudget > 0 && ch.MakeChoicesDone < ch.MakeBudget {
		return fmt.Errorf("%d of %d make choices still need to be submitted",
			ch.MakeBudget-ch.MakeChoicesDone, ch.MakeBudget)
	}
	return nil
}

// chDistinctMarChoosers counts distinct players who have submitted a mar choice
// (entries in MakeMarChoices with a non-nil PlayerID).
func chDistinctMarChoosers(resData *ResolutionData) int16 {
	seen := map[int64]struct{}{}
	for _, c := range resData.MakeMarChoices {
		if c.PlayerID != nil {
			seen[*c.PlayerID] = struct{}{}
		}
	}
	return int16(len(seen))
}

// chLogSuccess announces a made Chronicle Histories roll. Both make paths (the
// generic ApplyChoice and the first make-step) say it, so the wording lives here.
//
// A perform-steps winner takes the steps after the dice land, so when there is one
// the line says they made the preparer's character shape it.
func chLogSuccess(ctx context.Context, deps *PlanDeps, plan *dbgen.Plan) {
	clause := ""
	if winner := demandedSeatShown(ctx, deps.Q, plan, plan.PreparerID); winner != 0 {
		clause = demandClause(ctx, deps.Q, winner)
	}
	chLog(ctx, deps, plan, model.SeverityImportant, fmt.Sprintf(
		"Chronicle Histories succeeded — %s%s shapes the scene from history.",
		clause, playerDisplayName(ctx, deps.Q, plan.PreparerID)))
}

// chLogMar announces a marred Chronicle Histories roll, from the same once-only
// gate as chLogSuccess (ApplyChoice's MarActive check). Nobody shapes the scene on
// a mar, so the line names no one: every player chooses one option.
func chLogMar(ctx context.Context, deps *PlanDeps, plan *dbgen.Plan) {
	chLog(ctx, deps, plan, model.SeverityImportant,
		"Chronicle Histories marred — every player now chooses one option.")
}

// chLogInvoked announces the artifacts the pre-roll invoked. They set the
// difficulty (the higher of the preparer's knowledge rank and how many are
// invoked), so the table should be able to read them in the log. Worded like
// the in-scene "invoked" line (chApplyMarEffect). Nothing invoked, nothing to
// announce.
func chLogInvoked(
	ctx context.Context,
	deps *PlanDeps,
	plan *dbgen.Plan,
	invoked []int64,
	assetByID map[int64]dbgen.Asset,
) {
	if len(invoked) == 0 {
		return
	}
	names := make([]string, 0, len(invoked))
	for _, id := range invoked {
		names = append(names, assetMark(id, assetByID[id].Name))
	}
	chLog(ctx, deps, plan, model.SeverityDefault, fmt.Sprintf(
		"%s invoked %s.", playerDisplayName(ctx, deps.Q, plan.PreparerID), joinWithAnd(names)))
}

// chLog emits a Chronicle Histories action-log entry anchored to the plan row.
func chLog(ctx context.Context, deps *PlanDeps, plan *dbgen.Plan, severity int32, body string) {
	planID := plan.ID
	EmitSystemPost(ctx, deps.Q, deps.Manager, plan.GameID, "plan.chronicle_histories",
		severity, body, plan.RowNumber, &planID, nil,
		map[string]any{"plan_id": plan.ID})
}

func (chHandler) ExtraRoutes(deps *PlanDeps) map[string]http.HandlerFunc {
	return map[string]http.HandlerFunc{
		"cast-roll":  chCastRollHandler(deps),
		"make-step":  chMakeStepHandler(deps),
		"mar-choice": chMarChoiceHandler(deps),
	}
}

// ── Cast Roll ─────────────────────────────────────────────────────────────────

// chValidateInvoked dedupes the pre-roll's artifact ids and checks each is a
// live artifact in this game. A destroyed one is 409, the same as
// invoke_another: the id is well-formed, the board has moved on.
func chValidateInvoked(ids []int64, assetByID map[int64]dbgen.Asset, gameID int64) ([]int64, int, string) {
	invoked := make([]int64, 0, len(ids))
	for _, id := range ids {
		if slices.Contains(invoked, id) {
			continue
		}
		asset, found := assetByID[id]
		if !found || asset.GameID != gameID || asset.AssetType != model.AssetArtifact {
			return nil, http.StatusBadRequest, "each artifact_id must be an artifact in this game"
		}
		if asset.IsDestroyed {
			return nil, http.StatusConflict, "a destroyed artifact cannot be invoked"
		}
		invoked = append(invoked, id)
	}
	return invoked, 0, ""
}

// chCastRollHandler handles POST /api/plans/:planId/cast-roll.
//
// The preparer sets the pre-roll scene in one shot: they choose the artifacts to
// invoke (all at once, so the difficulty meter settles before the roll) and
// optionally write the scene. This route records the invoked artifacts, posts
// the scene as the preparer's narration anchored to the plan row, closes the
// invoke phase, computes difficulty = max(knowledge rank, #invoked), and casts
// the dice.
//
// Request body: {"artifact_ids": [N, ...], "scene": "..."}
//

func chCastRollHandler(deps *PlanDeps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		plan, player, ok := requirePlanAccess(w, r, deps.Q)
		if !ok {
			return
		}
		if plan.PlanType != model.PlanChronicleHistories {
			respondErr(w, http.StatusBadRequest, "cast-roll is only for Chronicle Histories")
			return
		}
		if plan.Status != model.PlanResolving {
			respondErr(w, http.StatusConflict, "plan is not in resolving status")
			return
		}
		if player.ID != plan.PreparerID {
			respondErr(w, http.StatusForbidden, "only the preparer can cast the roll")
			return
		}

		ctx := r.Context()

		var body struct {
			ArtifactIDs []int64 `json:"artifact_ids"`
			Scene       string  `json:"scene"`
		}
		// The body is optional (a scene with no invocations is valid): an empty one
		// (io.EOF) resolves to the zero struct, and any other decode error is refused,
		// because half a body is not an empty one (a cut-off request must not cast the
		// dice without its artifacts and scene).
		if !decodeOptionalBody(w, r, &body) {
			return
		}
		scene, ok := textField(w, "scene", body.Scene, maxLongTextLen)
		if !ok {
			return
		}
		body.Scene = scene

		resData := loadResolutionData(plan.ResolutionData)
		if resData.EnsureChronicleHistories().InvokePhaseClosed {
			respondErr(w, http.StatusConflict, "the dice have already been cast")
			return
		}

		// Validate the invoked artifacts (deduped). Each must be a live artifact in this
		// game (409 if destroyed, as invoke_another does). These reads come before the
		// transaction, so a failed one changes nothing.
		//
		// The whole candidate list is fetched in one query rather than a
		// GetAssetByID per id: artifact_ids comes off the request body, so the
		// old per-id loop let the client decide how many round trips the scene
		// cost — ~25ms each on Neon. An id with no row is simply absent from
		// the map, which is the err != nil arm the loop used to take.
		candidates, err := deps.Q.ListAssetsByIDs(ctx, body.ArtifactIDs)
		if err != nil {
			respondInternalErr(w, r, "could not load invoked artifacts", err)
			return
		}
		assetByID := make(map[int64]dbgen.Asset, len(candidates))
		for _, a := range candidates {
			assetByID[a.ID] = a
		}

		invoked, status, msg := chValidateInvoked(body.ArtifactIDs, assetByID, plan.GameID)
		if status != 0 {
			respondErr(w, status, msg)
			return
		}

		game, err := deps.Q.GetGameByID(ctx, plan.GameID)
		if err != nil {
			respondInternalErr(w, r, "could not load game", err)
			return
		}

		// Closing the invoke phase, the difficulty, the roll with its dice and
		// participants, the scene and the invoked line are one transaction
		// (castPlanRoll): a failure anywhere leaves the phase open and the table with
		// nothing, and the retry casts.
		roll, err := castPlanRoll(ctx, deps, plan.ID,
			func(tx *PlanDeps, locked *dbgen.Plan, data *ResolutionData) (*dbgen.DiceRoll, error) {
				ch := data.EnsureChronicleHistories()
				if ch.InvokePhaseClosed {
					return nil, httpErr(http.StatusConflict, "the dice have already been cast")
				}
				// Close the invoke phase so the difficulty we compute is final.
				ch.InvokedArtifactIDs = invoked
				ch.InvokePhaseClosed = true
				difficulty, err := chHandler{}.ComputeDifficulty(ctx, tx.Q, locked, data)
				if err != nil {
					return nil, fmt.Errorf("could not compute difficulty: %w", err)
				}
				roll, err := createPlanRoll(ctx, tx.Q, tx.Manager, &game, locked, difficulty, locked.PreparerID)
				if err != nil {
					return nil, fmt.Errorf("could not create dice roll: %w", err)
				}
				// Log the preparer's scene as their own narration, anchored to the plan
				// row (replaces the old OnResolve pre-roll system message).
				if body.Scene != "" {
					postPlanNarration(ctx, tx, locked, player.ID, body.Scene)
				}
				chLogInvoked(ctx, tx, locked, invoked, assetByID)
				return roll, nil
			})
		if err != nil {
			respondHTTPErr(w, r, err)
			return
		}

		respond(w, http.StatusOK, map[string]any{
			"plan_id": plan.ID,
			"roll":    roll,
		})
	}
}

// ── Make Step ───────────────────────────────────────────────────────────────

// chMakeStepBody is make-step's request. Step is how many picks the page had seen when it
// was first sent: a second copy of a pick that landed (a double tap, a retry after a lost
// answer) says the same number, so it is answered and not spent again. A page that sends
// none (an old tab) is not checked.
type chMakeStepBody struct {
	Option       string `json:"option"`
	Narration    string `json:"narration"`
	AssetID      *int64 `json:"asset_id"`
	MarginaliaID *int64 `json:"marginalia_id"`
	Step         *int16 `json:"step"`
}

// errStepAlreadyTaken refuses a different pick at a step the plan has already filled.
var errStepAlreadyTaken = httpErr(http.StatusConflict, "that choice is already recorded")

// chStepRecorded is what a step's pick records, and what a repeat of it has to match.
func chStepRecorded(body chMakeStepBody) ChronicleStep {
	return ChronicleStep{
		Option:       body.Option,
		AssetID:      chStepTarget(body.Option, body.AssetID),
		MarginaliaID: chStepNote(body.Option, body.MarginaliaID),
		Narration:    strings.TrimSpace(body.Narration),
	}
}

// chStepNote is chStepTarget for the note: only break_artifact tears one.
func chStepNote(option string, marginaliaID *int64) *int64 {
	if option != chChoiceBreakArtifact {
		return nil
	}
	return marginaliaID
}

// chSamePick reports whether a recorded step is the same pick: the option, what it landed on
// and the words with it. A retry with other words is refused rather than answered as done,
// so the player's words are not dropped unread.
func chSamePick(recorded, sent ChronicleStep) bool {
	same := func(a, b *int64) bool { return (a == nil && b == nil) || (a != nil && b != nil && *a == *b) }
	return recorded.Option == sent.Option && same(recorded.AssetID, sent.AssetID) &&
		same(recorded.MarginaliaID, sent.MarginaliaID) && recorded.Narration == sent.Narration
}

// chMakeStepHandler handles POST /api/plans/:planId/make-step.
//
// On a made roll the preparer chooses options "equal to your result", one at a
// time, so any surrounding narration can be posted to chat between picks. Each
// step applies its mechanical effect inline (reusing chApplyMarEffect, the same
// helper the mar path uses) and folds the player's optional narration into the
// single action-log entry alongside the mechanical note.
//
// Completion is server-authoritative: MakeBudget (the dice result) is captured
// on the first step, MakeChoicesDone counts submitted steps, and the route
// rejects any step beyond MakeBudget so a stale client can't over-pick. The whole
// step (who may act, the roll, the budget, the effect, the record and the lines) is
// one transaction under the plan's row lock.
//
// Request body: {"option": "...", "narration": "...", "asset_id": N, "marginalia_id": M, "step": K}
func chMakeStepHandler(deps *PlanDeps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		plan, player, ok := requirePlanAccess(w, r, deps.Q)
		if !ok {
			return
		}
		if plan.PlanType != model.PlanChronicleHistories {
			respondErr(w, http.StatusBadRequest, "make-step is only for Chronicle Histories")
			return
		}
		if plan.Status != model.PlanResolving {
			respondErr(w, http.StatusConflict, "plan is not in resolving status")
			return
		}

		ctx := r.Context()

		var body chMakeStepBody
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.Option == "" {
			respondErr(w, http.StatusBadRequest, "option is required")
			return
		}
		validChoices := []string{
			chChoiceBreakArtifact,
			chChoiceInvokeAnother,
			chChoiceEchoPresent,
			chChoiceTotalControl,
		}
		if !slices.Contains(validChoices, body.Option) {
			respondErr(w, http.StatusBadRequest, fmt.Sprintf("option must be one of: %v", validChoices))
			return
		}
		narration, ok := textField(w, "narration", body.Narration, maxNarrativeLen)
		if !ok {
			return
		}
		body.Narration = narration

		var done, budget int16
		err := updatePlanLocked(ctx, deps, plan.ID,
			func(tx *PlanDeps, locked *dbgen.Plan, data *ResolutionData) error {
				ch := data.EnsureChronicleHistories()
				if err := chMakeStepInTx(ctx, tx, locked, ch, data, player.ID, body); err != nil {
					return err
				}
				done, budget = ch.MakeChoicesDone, ch.MakeBudget
				return nil
			})
		if err != nil {
			respondHTTPErr(w, r, err)
			return
		}

		respond(w, http.StatusOK, map[string]any{
			"plan_id":      plan.ID,
			"option":       body.Option,
			"choices_done": done,
			"make_budget":  budget,
		})
	}
}

// chMakeStepInTx is one make-step on the locked plan: the checks, the effect, the record
// and the lines. A repeat of a step already taken changes nothing.
func chMakeStepInTx(
	ctx context.Context, tx *PlanDeps, plan *dbgen.Plan,
	ch *ChronicleHistoriesResolutionData, data *ResolutionData, playerID int64, body chMakeStepBody,
) error {
	// The preparer resolves their own plan; a perform_steps demand winner
	// drives the make steps in their place (and locks out the preparer).
	if err := resolutionActorErr(ctx, tx.Q, plan, playerID); err != nil {
		return err
	}

	// Make steps are only valid on a made roll; capture the result as the budget.
	roll, rollErr := tx.Q.GetDiceRollByPlanID(ctx, &plan.ID)
	if rollErr != nil || roll.Outcome == nil || *roll.Outcome != makeOutcome {
		return lookupErr(ctx, rollErr, http.StatusConflict, "make-step is only valid when the plan rolled a make")
	}
	if roll.Result == nil || *roll.Result < 1 {
		return httpErr(http.StatusConflict, "the roll has no result yet")
	}

	sent := chStepRecorded(body)
	if body.Step != nil && *body.Step != ch.MakeChoicesDone {
		i := int(*body.Step)
		if i >= 0 && i < len(ch.Steps) && chSamePick(ch.Steps[i], sent) {
			return nil // the pick landed; this is its second copy
		}
		return errStepAlreadyTaken
	}

	// Capture the budget once, on the first step, and announce the success.
	// (Chronicle's make path uses make-step, not the generic make-choice
	// route that would otherwise emit this via ApplyChoice.)
	announceSuccess := ch.MakeBudget == 0
	if announceSuccess {
		ch.MakeBudget = *roll.Result
	}
	// Server-authoritative completion: never accept more than the budget.
	if ch.MakeChoicesDone >= ch.MakeBudget {
		return httpErr(http.StatusConflict, "all make choices have already been submitted")
	}

	// Apply the mechanical effect (break_artifact / invoke_another mutate
	// state and DB; echo_present / total_control are narrative). Reuses the
	// same helper as the mar path.
	// The make path is the preparer's own steps, so a perform-steps winner who
	// drives them breaks as the preparer's character (breakerFor).
	by, err := breakerFor(ctx, tx.Q, plan, playerID)
	if err != nil {
		return fmt.Errorf("who breaks: %w", err)
	}
	effect, err := chApplyMarEffect(ctx, tx.Q, plan, ch, by,
		marEffectInput{choice: body.Option, assetID: body.AssetID, marginaliaID: body.MarginaliaID})
	if err != nil {
		return err
	}
	effect.announce(ctx, tx)
	logBody, logSeverity := effect.logLine(ctx, tx.Q)

	// Record as a make-path Choice (PlayerID nil) and advance the counter.
	data.MakeMarChoices = append(data.MakeMarChoices, Choice{Option: body.Option})
	// …and the step's specifics alongside it, so the panel can show what was
	// actually done rather than a bare option count (Tier-1, ADR-006).
	ch.Steps = append(ch.Steps, sent)
	ch.MakeChoicesDone++

	if announceSuccess {
		chLogSuccess(ctx, tx, plan)
	}
	chLog(ctx, tx, plan, logSeverity, chronicleLogBody(logBody, body.Narration))
	return nil
}

// ── Mar Choice ────────────────────────────────────────────────────────────────

// chMarChoiceHandler handles POST /api/plans/:planId/mar-choice.
//
// During a Chronicle Histories mar result, ALL players present choose one
// option from the make list. Each player submits exactly once via this route;
// the plan cannot complete until every player has chosen (enforced by
// CanComplete against the player count captured on the first submission).
//
// Mechanical effects are applied immediately and atomically, in one transaction
// under the plan's row lock (chMarChoiceInTx); the announcements and the log line
// follow the commit:
//   - break_artifact: requires asset_id + marginalia_id (an invoked artifact);
//     tears the marginalia via breakAssetWrites (auto-destroy on the last).
//   - invoke_another: requires asset_id; adds the artifact to the invoked list.
//   - echo_present / total_control: narrative only.
//
// Request body: {"choice": "...", "asset_id": N, "marginalia_id": M}
//

func chMarChoiceHandler(deps *PlanDeps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		plan, player, ok := requirePlanAccess(w, r, deps.Q)
		if !ok {
			return
		}
		if plan.PlanType != model.PlanChronicleHistories {
			respondErr(w, http.StatusBadRequest, "mar-choice is only for Chronicle Histories")
			return
		}
		if plan.Status != model.PlanResolving {
			respondErr(w, http.StatusConflict, "plan is not in resolving status")
			return
		}

		ctx := r.Context()

		// Mar choices are only valid on a marred roll. The roll's outcome is fixed
		// before any choice can be made, so this one read can stay outside the lock.
		isMar, err := planRollIsMar(ctx, deps.Q, plan)
		if err != nil {
			respondInternalErr(w, r, "could not read the roll", err)
			return
		}
		if !isMar {
			respondErr(w, http.StatusConflict, "mar-choice is only valid when the plan rolled a mar")
			return
		}

		var body struct {
			Choice       string `json:"choice"`
			AssetID      *int64 `json:"asset_id"`
			MarginaliaID *int64 `json:"marginalia_id"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.Choice == "" {
			respondErr(w, http.StatusBadRequest, "choice is required")
			return
		}

		validChoices := []string{
			chChoiceBreakArtifact,
			chChoiceInvokeAnother,
			chChoiceEchoPresent,
			chChoiceTotalControl,
		}
		if !slices.Contains(validChoices, body.Choice) {
			respondErr(w, http.StatusBadRequest, fmt.Sprintf("choice must be one of: %v", validChoices))
			return
		}

		// Every player chooses at once, so the whole decision is one transaction under
		// the plan's row lock (chMarChoiceInTx): two players choosing together each
		// see the other's recorded choice and effect, and neither save can erase the
		// other. The announcements and the log line wait for the commit.
		var res chMarChoiceResult
		err = deps.InTx(ctx, func(tx *PlanDeps) error {
			var inErr error
			res, inErr = chMarChoiceInTx(ctx, tx.Q, plan.ID, player.ID, marEffectInput{
				choice: body.Choice, assetID: body.AssetID, marginaliaID: body.MarginaliaID,
			})
			return inErr
		})
		if err != nil {
			respondHTTPErr(w, r, err)
			return
		}

		res.effect.announce(ctx, deps)
		logBody, logSeverity := res.effect.logLine(ctx, deps.Q)
		chLog(ctx, deps, plan, logSeverity, logBody)

		respond(w, http.StatusOK, map[string]any{
			"plan_id":          plan.ID,
			"player_id":        player.ID,
			"choice":           body.Choice,
			"submitted":        res.submitted,
			"required_choices": res.required,
		})
	}
}

// chMarChoiceResult is what a committed mar-choice leaves for the announcement and
// the response.
type chMarChoiceResult struct {
	effect    marEffect
	submitted int16
	required  int16
}

// chMarChoiceInTx is mar-choice's transaction (q is on it): lock the plan, check on
// the row as it now stands that this player has not chosen, apply the effect and
// record the choice and its step. A refusal comes back as an *httpError, which rolls
// back — a break that lost the race is torn up with it.
func chMarChoiceInTx(
	ctx context.Context, q *dbgen.Queries, planID, playerID int64, in marEffectInput,
) (chMarChoiceResult, error) {
	plan, err := q.LockPlanForUpdate(ctx, planID)
	if err != nil {
		return chMarChoiceResult{}, fmt.Errorf("lock plan: %w", err)
	}
	if plan.Status != model.PlanResolving {
		return chMarChoiceResult{}, httpErr(http.StatusConflict, "plan is not in resolving status")
	}
	resData := loadResolutionData(plan.ResolutionData)
	ch := resData.EnsureChronicleHistories()

	// One choice per player.
	for _, c := range resData.MakeMarChoices {
		if c.PlayerID != nil && *c.PlayerID == playerID {
			return chMarChoiceResult{}, httpErr(http.StatusConflict, "you have already chosen a mar option")
		}
	}

	// Capture the gate target once, when the mar scene begins.
	if !ch.MarActive {
		count, countErr := q.CountPlayersInGame(ctx, plan.GameID)
		if countErr != nil {
			return chMarChoiceResult{}, fmt.Errorf("could not count players: %w", countErr)
		}
		ch.MarActive = true
		ch.MarRequiredChoices = int16(count)
	}

	// Apply the mechanical effect (break_artifact / invoke_another mutate
	// state and DB; echo_present / total_control are narrative).
	// A mar choice is made in each player's own role, never as a stand-in.
	effect, err := chApplyMarEffect(ctx, q, &plan, ch, ownBreak(playerID), in)
	if err != nil {
		return chMarChoiceResult{}, err
	}

	// Record as a Choice with PlayerID set so the panel can attribute it,
	// plus the step's specifics for the Tier-1 display (ADR-006).
	resData.MakeMarChoices = append(resData.MakeMarChoices, Choice{
		PlayerID: &playerID,
		Option:   in.choice,
	})
	ch.Steps = append(ch.Steps, ChronicleStep{
		PlayerID: &playerID,
		Option:   in.choice,
		AssetID:  chStepTarget(in.choice, in.assetID),
	})
	if err := saveResolutionData(ctx, q, planID, resData); err != nil {
		return chMarChoiceResult{}, fmt.Errorf("could not save mar choice: %w", err)
	}
	return chMarChoiceResult{
		effect:    effect,
		submitted: chDistinctMarChoosers(&resData),
		required:  ch.MarRequiredChoices,
	}, nil
}

// chStepTarget returns the artifact a choice landed on, for the Tier-1 step
// record. Only break_artifact and invoke_another touch an asset; returning nil
// for the narrative-only options stops a client that sends a stale asset_id
// alongside echo_present / total_control from recording a target that was
// never touched.
func chStepTarget(option string, assetID *int64) *int64 {
	switch option {
	case chChoiceBreakArtifact, chChoiceInvokeAnother:
		return assetID
	default:
		return nil
	}
}

// marEffectInput bundles the request params for one mar choice's mechanical
// effect.
type marEffectInput struct {
	choice       string
	assetID      *int64
	marginaliaID *int64
}

// marEffect is what applying one mar choice did: enough for the announcements and
// the action-log line, which run once the writes have committed.
type marEffect struct {
	choice     string
	by         breaker
	artifact   dbgen.Asset        // break_artifact / invoke_another: the artifact
	marginalia *dbgen.Marginalium // break_artifact: the one torn
	destroyed  bool               // break_artifact: the tear destroyed the artifact
}

// chApplyMarEffect performs the database part of one mar choice through q, which may
// be a transaction's: it changes rows and `ch`, and sends and logs nothing (see
// announce and logLine). A validation or lookup failure comes back as an *httpError.
// break_artifact and invoke_another mutate `ch`/DB; the narrative options are no-ops.
func chApplyMarEffect(
	ctx context.Context,
	q *dbgen.Queries,
	plan *dbgen.Plan,
	ch *ChronicleHistoriesResolutionData,
	by breaker,
	in marEffectInput,
) (marEffect, error) {
	eff := marEffect{choice: in.choice, by: by}
	switch in.choice {
	case chChoiceBreakArtifact:
		if in.assetID == nil || in.marginaliaID == nil {
			return eff, httpErr(http.StatusBadRequest, "break_artifact requires asset_id and marginalia_id")
		}
		if !slices.Contains(ch.InvokedArtifactIDs, *in.assetID) {
			return eff, httpErr(http.StatusBadRequest, "artifact has not been invoked in this plan")
		}
		artifact, err := q.GetAssetByID(ctx, *in.assetID)
		if err != nil {
			return eff, lookupErr(ctx, err, http.StatusNotFound, "artifact not found")
		}
		m, err := q.GetMarginaliaByID(ctx, *in.marginaliaID)
		if err != nil {
			return eff, lookupErr(ctx, err, http.StatusNotFound, "marginalia not found")
		}
		if m.AssetID != *in.assetID {
			return eff, httpErr(http.StatusBadRequest, "marginalia does not belong to the specified artifact")
		}
		if m.IsTorn {
			return eff, httpErr(http.StatusConflict, "marginalia is already torn")
		}
		destroyed, err := breakAssetWrites(ctx, q, &artifact, &m, by)
		if err != nil {
			return eff, fmt.Errorf("could not break artifact: %w", err)
		}
		eff.artifact, eff.marginalia, eff.destroyed = artifact, &m, destroyed
	case chChoiceInvokeAnother:
		if in.assetID == nil {
			return eff, httpErr(http.StatusBadRequest, "invoke_another requires asset_id")
		}
		asset, err := q.GetAssetByID(ctx, *in.assetID)
		if err != nil || asset.GameID != plan.GameID || asset.AssetType != model.AssetArtifact {
			return eff, lookupErr(ctx, err, http.StatusBadRequest, "asset must be an artifact in this game")
		}
		if asset.IsDestroyed {
			return eff, httpErr(http.StatusConflict, "that artifact has been destroyed and cannot be invoked")
		}
		if !slices.Contains(ch.InvokedArtifactIDs, *in.assetID) {
			ch.InvokedArtifactIDs = append(ch.InvokedArtifactIDs, *in.assetID)
		}
		eff.artifact = asset
	default:
		// echo_present / total_control: purely narrative.
	}
	return eff, nil
}

// announce sends what a break tells clients (the tear, the visibility grant, the
// destruction and its post). Call it after the writes have committed.
func (e marEffect) announce(ctx context.Context, deps *PlanDeps) {
	if e.choice == chChoiceBreakArtifact {
		announceBreak(ctx, deps.Q, deps.Manager, &e.artifact, e.marginalia, e.by, e.destroyed)
	}
}

// logLine is the action-log body and severity for the effect. Call it after the
// writes have committed: it reads the board as the effect left it.
func (e marEffect) logLine(ctx context.Context, q *dbgen.Queries) (string, int32) {
	// A make step a Make Demands winner drives reads "At bob's demand, alice …": the
	// preparer's character acts. A mar pick is every player's own (ownBreak), so it
	// never carries the prefix.
	who := breakerActor(ctx, q, e.by)
	switch e.choice {
	case chChoiceBreakArtifact:
		return fmt.Sprintf("%s %s %s. %s", who, breakVerb(e.destroyed), assetMark(e.artifact.ID, e.artifact.Name),
				brokenAssetDetail(ctx, q, e.artifact.OwnerID, e.marginalia, e.destroyed)),
			breakSeverity(e.artifact.OwnerID, e.by.ChosenBy)
	case chChoiceInvokeAnother:
		return fmt.Sprintf("%s invoked %s.", who, assetMark(e.artifact.ID, e.artifact.Name)), model.SeverityDefault
	default:
		return fmt.Sprintf("%s %s.", who, chNarrativeChoicePhrase(e.choice)), model.SeverityDefault
	}
}

// chNarrativeChoicePhrase renders the narrative-only options as prose for the
// action log. The mechanical options (break_artifact, invoke_another) carry
// their own wording; without this the log echoed the raw option key at the
// table ("carol chose \"total_control\".").
func chNarrativeChoicePhrase(option string) string {
	switch option {
	case chChoiceEchoPresent:
		return "cut to the present to show history's impact"
	case chChoiceTotalControl:
		return "took narrative control of a moment"
	default:
		return fmt.Sprintf("chose %q", option)
	}
}

// chStandInWrapper returns the Make Demands winner of the perform option who
// stands in for the preparer on this plan (and so presses "Wrap the scene"), or 0
// when there is none and the preparer wraps it themselves.
func chStandInWrapper(ctx context.Context, q *dbgen.Queries, plan *dbgen.Plan) int64 {
	if winner := performStepsWinnerShown(ctx, q, plan); winner != plan.PreparerID {
		return winner
	}
	return 0
}

// ResolvingWaitees narrows a marred Chronicle Histories to AwaitChronicleChoices:
// every player present when the mar scene began must each submit one option. The
// bar names those who still owe a choice (game players minus the distinct
// submitters in MakeMarChoices). A fully-chosen mar, and a make path that owes
// nothing to a perform_steps winner, return false and ride the generic
// plan_resolving case (the preparer completes).
func (chHandler) ResolvingWaitees(ctx context.Context, q *dbgen.Queries, plan *dbgen.Plan) (model.RowState, bool) {
	resData := loadPlanResolutionData(plan)
	if !planRollIsMarShown(ctx, q, plan) {
		// The make path is a run of make-steps; a perform_steps winner drives them
		// all (and the preparer is refused), so name the winner until the budget is
		// spent. Otherwise the preparer's, and the generic case names them.
		// "Wrap the scene" is a step too, so the Make Demands winner is still the one owed once
		// the budget is spent (completion is theirs here, not the preparer's).
		if winner := chStandInWrapper(ctx, q, plan); winner != 0 && resData.ChoicesCommitted() {
			return markStandIn(
				model.RowState{Kind: model.RowStatePlanResolving, ActingPlayerIDs: []int64{winner}},
				plan,
				winner,
			), true
		}
		return model.RowState{}, false
	}
	submitted := map[int64]bool{}
	for _, c := range resData.MakeMarChoices {
		if c.PlayerID != nil {
			submitted[*c.PlayerID] = true
		}
	}
	players, err := q.GetPlayersByGame(ctx, plan.GameID)
	if err != nil {
		return model.RowState{}, false
	}
	var pending []int64
	for i := range players {
		if !submitted[players[i].ID] {
			pending = append(pending, players[i].ID)
		}
	}
	if len(pending) == 0 {
		// Every player has chosen; wrapping the scene is all that is left.
		if winner := chStandInWrapper(ctx, q, plan); winner != 0 {
			return markStandIn(
				model.RowState{Kind: model.RowStatePlanResolving, ActingPlayerIDs: []int64{winner}},
				plan,
				winner,
			), true
		}
		return model.RowState{}, false
	}
	return model.RowState{Kind: model.RowStateAwaitChronicleChoices, ActingPlayerIDs: pending}, true
}

// chronicleLogBody folds the chronicler's narration into the single mechanical
// log entry. The narration is the player's own words, so it is quoted in curly
// marks and fenced: the chat shows it as typed (a typed **Old Keep** stays as
// written). A blank narration adds nothing.
func chronicleLogBody(logBody, narration string) string {
	if n := strings.TrimSpace(narration); n != "" {
		return logBody + " The chronicler's notes say: " + curlyQuote(n)
	}
	return logBody
}
