package handler

// handler/plan_make_introductions.go — Make Introductions plan handler (Phase 3b).
//
// Make Introductions (knowledge, delay 3): The preparer brings 1–4 new peers
// into the game. Difficulty = 2 + peer_count.
//
// Peers named here are DRAFTS, not assets, until they turn up: nothing exists in
// any retinue until arrival, and arrival is creation (game.DraftPeer, and
// adr/DRAFT_PEERS_AND_BLANK_ASSETS_PLAN.md D4). That is what keeps a peer who is
// still on the road — or who never arrives at all — off the table, where they
// used to be breakable, takeable, leverageable and stakeable for up to six rows.
//
// Pre-roll flow: the preparer names every peer at once via
// POST /api/plans/:planId/finalize-peers, which records them as drafts in
// resolution_data.make_introductions.drafts and casts the dice in the same
// transaction. Names only, exactly as printed (D5).
//
// Make: the peers arrive successfully, and the rule's "add marginalia to each"
// is paid one draft at a time via POST /api/plans/:planId/introductions-arrival —
// the arrival form. Each arrival materializes the draft into the plan's asset
// recipient's retinue (AssetRecipientForPlan, so a resolved Make Demands
// keep_assets winner claims them). Completion is gated until every draft has
// arrived.
//
// Mar (per-peer): on a mar the preparer resolves EACH introduced peer with a
// different one of four outcomes (p.52) via POST /api/plans/:planId/introductions-mar:
//   - other_retinue  → the peer joins another player's retinue, and THAT player
//     writes their marginalia (D6) via introductions-marginalia, which is also
//     when they materialize
//   - broken_arrival → the peer arrives but "isn't who you thought they were":
//     another player authors the peer's marginalia (again via
//     introductions-marginalia), then the peer materializes into the
//     recipient's retinue. (Internal key; nothing is broken — it's a deception.)
//   - delayed        → the draft rides to a row d6 ahead on a synthetic plan and
//     materializes there; if that row exceeds the public record the draft is
//     dropped and no asset ever exists
//   - broken_journey → the preparer writes the peer's marginalia AND the mark of
//     the journey; the peer arrives carrying both, with the journey mark torn
//
// A synthetic delayed-arrival plan resolves on its row later: OnResolve returns
// no roll, the travelling draft arrives through the same arrival route, and
// submitting that form closes the plan — it never rolled, so there is no
// outcome for CompletePlan to read.

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"

	dbgen "uneasy/db/gen"
	gamepkg "uneasy/game"
	"uneasy/hub"
	"uneasy/model"
)

func init() {
	RegisterPlan(model.PlanMakeIntroductions, miHandler{})
}

type miHandler struct{}

// miOptPeersArrive is the make's single option: the peers arrive and each is
// described. It is recorded as the committed choice when the make applies itself.
const miOptPeersArrive = "peers_arrive"

// miOutcomeDelayed is matched by name in applyMIPeerOutcome.
const miOutcomeDelayed = "delayed"

func (miHandler) Metadata() PlanMetadata {
	return PlanMetadata{Category: model.CategoryKnowledge, Delay: 3}
}

func (miHandler) ValidatePreparation(_ context.Context, v *ValidationContext) (*int16, string) {
	if v.PeerCount < 1 || v.PeerCount > 4 {
		return nil, "make_introductions requires peer_count between 1 and 4"
	}
	return nil, "" // fixed delay; target row computed from Metadata().Delay
}

func (miHandler) ComputeDifficulty(
	_ context.Context,
	_ *dbgen.Queries,
	_ *dbgen.Plan,
	resData *ResolutionData,
) (int16, error) {
	return gamepkg.MakeIntroductionsDifficulty(*resData), nil
}

// OnResolve defers the dice roll until the preparer has named the
// peer_count peers (/finalize-peers). That
// matches the rule's "pre-roll: create new peer assets with names only"
// step. Synthetic delayed-arrival plans skip the roll entirely.
func (miHandler) OnResolve(_ context.Context, _ *PlanDeps, _ *dbgen.Plan) (*dbgen.DiceRoll, error) {
	return nil, nil
}

// CanComplete holds the plan until every peer it introduced has landed
// somewhere definite:
//
//   - a synthetic delayed-arrival plan, until its travelling peer has arrived;
//   - a made plan, until every draft has been through the arrival form (the
//     rule's "add marginalia to each");
//   - a marred plan, until every draft has a resolved per-peer outcome, and any
//     peer whose marginalia another player owes has had it written.
func (miHandler) CanComplete(_ *dbgen.Plan, resData *ResolutionData) error {
	mi := resData.MakeIntroductions
	if mi == nil {
		return nil
	}
	if mi.DelayedArrival {
		if d := mi.DelayedDraft; d != nil && !mi.HasArrived(d.ID) {
			return fmt.Errorf("%s has not arrived yet", d.Name)
		}
		return nil
	}
	if mi.MakePending {
		for _, d := range mi.Drafts {
			if !mi.HasArrived(d.ID) {
				return fmt.Errorf("describe %s before completing — every newcomer needs a marginalia", d.Name)
			}
		}
		return nil
	}
	if !mi.MarPending {
		return nil
	}
	if int16(len(mi.MarOutcomes)) < mi.PeerCount {
		return fmt.Errorf("resolve all %d introduced peers before completing (%d resolved)",
			mi.PeerCount, len(mi.MarOutcomes))
	}
	for _, o := range mi.MarOutcomes {
		if !o.Done {
			return errors.New("a newcomer is still waiting for another player to write their marginalia")
		}
	}
	return nil
}

// ResolvingWaitees names the players Make Introductions is waiting on, one step at a
// time (the owner's rule: the game waits on one step at a time, 2026-12-02):
//
//   - the resolution actor — the preparer, or the perform_steps winner standing
//     in for them — while they owe anything: naming the peers, the roll's choice,
//     an arrival form for a newcomer, or a mar fate for a peer not yet settled;
//   - only then, on a mar, every player who owes a newcomer's marginalia — the
//     receiving player of an "other_retinue" peer, the assigned author of a
//     "broken_arrival" one. Their writing follows the fates (introductionsMarginaliaHandler
//     refuses it until every fate is settled), so the bar never names an author
//     beside the actor.
//
// Nothing owed → the plan has already closed itself, in the move that settled its last step
// (closeIfDone, or the arrival route's named outcome), so a plan still resolving here was stranded by
// an older version of the server. The preparer is named so the bar says who it waits on.
func (miHandler) ResolvingWaitees(ctx context.Context, q *dbgen.Queries, plan *dbgen.Plan) (model.RowState, bool) {
	mi := loadPlanResolutionData(plan).MakeIntroductions
	if mi == nil {
		return model.RowState{}, false
	}
	if miActorStillOwes(mi) {
		actor := plan.PreparerID
		// The winner takes over only once the roll has landed (or for a delayed
		// traveller's own plan); naming and rolling stay with the preparer.
		if mi.DelayedArrival || mi.MakePending || mi.MarPending {
			if winner := performStepsWinnerShown(ctx, q, plan); winner != 0 {
				actor = winner
			}
		}
		return markStandIn(
			model.RowState{Kind: model.RowStatePlanResolving, ActingPlayerIDs: []int64{actor}},
			plan,
			actor,
		), true
	}
	if authors := mi.PendingArrivalAuthors(); len(authors) > 0 {
		return model.RowState{Kind: model.RowStateAwaitIntroductionsMarginalia, ActingPlayerIDs: authors}, true
	}
	// Nothing owed. The plan closes itself in the move that settled the last step, so this
	// is a plan stranded by an older version of the server. Past the branch point the preparer
	// is named explicitly, because MI commits with no picks (MakeMarChoices stays empty), which
	// the generic case reads as "a perform_steps winner has not chosen yet" and would keep
	// naming the winner. Before it, ride the generic case.
	if mi.DelayedArrival || mi.MakePending || mi.MarPending {
		return model.RowState{Kind: model.RowStatePlanResolving, ActingPlayerIDs: []int64{plan.PreparerID}}, true
	}
	return model.RowState{}, false
}

// miActorStillOwes reports whether the resolution actor has a step left. Which
// steps exist depends on the branch the plan is in: a synthetic delayed arrival
// owes its one traveller; a made plan owes an arrival form per draft; a marred
// plan owes an outcome per draft. Before any branch is chosen the actor still owes
// the naming, the roll and its choice — the pre-commit window.
func miActorStillOwes(mi *gamepkg.MakeIntroductionsResolutionData) bool {
	switch {
	case mi.DelayedArrival:
		return mi.DelayedDraft != nil && !mi.HasArrived(mi.DelayedDraft.ID)
	case mi.MakePending:
		for _, d := range mi.Drafts {
			if !mi.HasArrived(d.ID) {
				return true
			}
		}
		return false
	case mi.MarPending:
		return int16(len(mi.MarOutcomes)) < mi.PeerCount
	default:
		return true
	}
}

func (miHandler) ExtraRoutes(deps *PlanDeps) map[string]http.HandlerFunc {
	return map[string]http.HandlerFunc{
		"finalize-peers":           finalizePeersHandler(deps),
		"introductions-arrival":    introductionsArrivalHandler(deps),
		"introductions-mar":        introductionsMarHandler(deps),
		"introductions-marginalia": introductionsMarginaliaHandler(deps),
	}
}

// ForcedChoice: Make Introductions never asks for a post-roll pick. The make has
// the one option ("peers arrive — add marginalia to each", paid by the arrival
// forms that follow) and the mar is resolved per peer afterwards, so applying the
// roll's outcome is an acknowledgement and nothing else (design
// principle 3). Both outcomes therefore apply the moment the dice land.
func (miHandler) ForcedChoice(result string, _, _ int16) ([]string, bool) {
	if result == makeOutcome {
		return []string{miOptPeersArrive}, true
	}
	return nil, true
}

// AutoCompleteAfterChoice resolves the plan when its last arrival or fate lands:
// CanComplete already holds the plan until every newcomer has arrived (make) or
// been resolved and, where another player owes a marginalia, written (mar), so
// the extra "Complete plan" click only acknowledged what the server had checked.
func (miHandler) AutoCompleteAfterChoice(_ *dbgen.Plan, _ *ResolutionData) bool {
	return true
}

func (miHandler) ApplyChoice(
	ctx context.Context,
	deps *PlanDeps,
	plan *dbgen.Plan,
	resData *ResolutionData,
	_ []string,
	result string,
) error {
	if result == makeOutcome {
		// The pre-roll named the peers but created nothing — they are drafts
		// until they arrive (D4). The make step is where the rule's "add
		// marginalia to each" is paid, one arrival form per draft, gated by
		// CanComplete.
		resData.EnsureMakeIntroductions().MakePending = true
		miLog(ctx, deps, plan, model.SeverityImportant,
			"The new peers arrived at court — each must now be described.")
		return nil
	}
	// Mar: the preparer resolves each introduced peer individually via the
	// introductions-mar route. Flag it so completion is gated until all done.
	resData.EnsureMakeIntroductions().MarPending = true
	miLog(ctx, deps, plan, model.SeverityImportant, fmt.Sprintf(
		"The introductions were marred — %s must now settle each newcomer's fate.",
		playerDisplayName(ctx, deps.Q, plan.PreparerID)))
	return nil
}

// miLog emits a Make Introductions action-log entry anchored to the plan row.
func miLog(ctx context.Context, deps *PlanDeps, plan *dbgen.Plan, severity int32, body string) {
	EmitSystemPost(ctx, deps.Q, deps.Manager, plan.GameID, "plan.make_introductions",
		severity, body, plan.RowNumber, &plan.ID, nil,
		map[string]any{"plan_id": plan.ID})
}

// miStoreResData stores peer_count in resolution_data during plan preparation.
func miStoreResData(ctx context.Context, q *dbgen.Queries, planID int64, peerCount int16) error {
	d := ResolutionData{
		MakeIntroductions: &MakeIntroductionsResolutionData{PeerCount: peerCount},
	}
	return saveResolutionData(ctx, q, planID, d)
}

// ── Pre-roll peer naming extra route ─────────────────────────────────────────

// miNamesThePeersMsg fences the naming to the preparer. A Make Demands perform_steps win is post-roll
// only — the preparer still names the peers and rolls — so the route deliberately does not use the
// resolution actor.
const miNamesThePeersMsg = "only the plan's preparer names the peers and rolls"

// finalizePeersHandler handles POST /api/plans/:planId/finalize-peers.
//
// The whole pre-roll in one move: the preparer sends a name for every newcomer — names only, as printed
// (D5) — and the server records them as DRAFTS in resolution_data.make_introductions.drafts and casts
// the dice. No `assets` row is created: a peer does not exist in anybody's retinue until they arrive,
// which may be after the roll (make), after another player writes their marginalia (mar), several rows
// later (delayed), or never at all.
//
// It is one transaction under the plan's row lock (castPlanRoll), so there is no moment at which the
// peers are named and the dice are not cast, and a second submit is refused on the locked row. Names a
// plan already holds (saved one at a time by an older version) are replaced by the list sent.
//
// It also posts the named peers to the action log. Naming used to be visible through the assets it
// created; now that it only records drafts, this post is the table's one sight of who is being
// introduced before the dice decide their fate.
//
// Request body: {"names": ["...", ...]} — exactly peer_count of them.
func finalizePeersHandler(deps *PlanDeps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		plan, player, ok := requirePlanForExtraRoute(w, r, deps.Q, model.PlanMakeIntroductions)
		if !ok {
			return
		}

		var body struct {
			Names []string `json:"names"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			respondErr(w, http.StatusBadRequest, "names (one for each newcomer) are required")
			return
		}
		names := make([]string, len(body.Names))
		for i, raw := range body.Names {
			name, ok := textField(w, "name", raw, maxAssetNameLen)
			if !ok {
				return
			}
			if name == "" {
				respondErr(w, http.StatusBadRequest, "name is required")
				return
			}
			names[i] = name
		}

		ctx := r.Context()
		// An early answer for a cast already made; castPlanRoll asks again on the locked row.
		if rolled, err := planHasRoll(ctx, deps.Q, plan.ID); err != nil || rolled {
			respondLookup(ctx, w, err, http.StatusConflict, "plan roll already exists")
			return
		}
		roll, err := castPlanRoll(ctx, deps, plan.ID,
			func(tx *PlanDeps, locked *dbgen.Plan, resData *ResolutionData) (*dbgen.DiceRoll, error) {
				if player.ID != locked.PreparerID {
					return nil, httpErr(http.StatusForbidden, miNamesThePeersMsg)
				}
				mi := resData.EnsureMakeIntroductions()
				// A delayed arrival's plan carries its one traveller and never rolls.
				if mi.DelayedArrival {
					return nil, httpErr(
						http.StatusConflict,
						"this plan brings a delayed peer to court: it names nobody",
					)
				}
				if len(names) != int(mi.PeerCount) {
					return nil, httpErr(http.StatusBadRequest,
						fmt.Sprintf("expected %d peers named, got %d", mi.PeerCount, len(names)))
				}
				mi.Drafts = make([]DraftPeer, len(names))
				for i, name := range names {
					mi.Drafts[i] = DraftPeer{ID: gamepkg.NewDraftPeerID(), Name: name, CreatorID: player.ID}
				}
				g, err := tx.Q.GetGameByID(ctx, locked.GameID)
				if err != nil {
					return nil, fmt.Errorf("could not load game: %w", err)
				}
				difficulty := gamepkg.MakeIntroductionsDifficulty(*resData)
				roll, err := createPlanRoll(ctx, tx.Q, tx.Manager, &g, locked, difficulty, locked.PreparerID)
				if err != nil {
					return nil, fmt.Errorf("could not create dice roll: %w", err)
				}
				miLog(ctx, tx, locked, model.SeverityDefault, fmt.Sprintf(
					"%s sent word ahead of %s.",
					playerDisplayName(ctx, tx.Q, player.ID), miDraftList(mi.Drafts)))
				return roll, nil
			})
		if err != nil {
			respondHTTPErr(w, r, err)
			return
		}
		respond(w, http.StatusCreated, map[string]any{"plan_id": plan.ID, "roll": roll})
	}
}

// miDraftList renders drafts as an English list of marked-up names, for log
// lines that name several newcomers at once.
func miDraftList(drafts []DraftPeer) string {
	names := make([]string, 0, len(drafts))
	for _, d := range drafts {
		names = append(names, assetMark(0, d.Name))
	}
	switch len(names) {
	case 0:
		return "nobody"
	case 1:
		return names[0]
	case 2:
		return names[0] + " and " + names[1]
	default:
		return strings.Join(names[:len(names)-1], ", ") + " and " + names[len(names)-1]
	}
}

// ── Arrival: the crossing from draft to asset ────────────────────────────────

// introductionsArrivalHandler handles POST /api/plans/:planId/introductions-arrival.
//
// The arrival form. It pays the rule's "*Make:* Peers arrive successfully; add
// marginalia to each" one peer at a time, and it is also how a delayed peer
// turns up on the row they were rescheduled to. Either way this is the moment
// the draft becomes a real asset in the plan recipient's retinue
// (AssetRecipientForPlan, so a Make Demands keep_assets winner claims them).
//
// The two mar outcomes whose marginalia another player owes arrive through
// introductions-marginalia instead — same crossing, different author and, for
// other_retinue, a different retinue.
//
// The arrival is one move under the plan's row lock: every check is on the locked row, the peer, the
// plan's record of them, their lines and the plan's close land together, and a second request for the
// same newcomer is refused. A delayed arrival's plan never rolled, so it has no outcome for the close to
// read: it closes with a named make, its one traveller's arrival being its whole content.
//
// Request body: {"draft_id": "...", "name": "...", "marginalia": "..."}
// The name is pre-filled from the draft and may be corrected here; the
// marginalia is required, which is what keeps a materialized peer from ever
// being blank.
func introductionsArrivalHandler(deps *PlanDeps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		plan, player, ok := requirePlanForExtraRoute(w, r, deps.Q, model.PlanMakeIntroductions)
		if !ok {
			return
		}
		ctx := r.Context()

		// Who stands in comes from a Make Demands, which resolves before the plan it targets, so it
		// can't change while this plan resolves: read once, here, and passed down.
		_, winners, err := DemandWinnersForTargetPlan(ctx, deps.Q, plan)
		if err != nil {
			respondReadFailed(ctx, w, "the Make Demands against this plan", err)
			return
		}
		arrival := miArrival{actorID: player.ID, standIn: winners[gamepkg.DemandOptionPerformSteps]}
		if !actsFor(plan, arrival.standIn, player.ID) {
			respondErr(w, http.StatusForbidden, notResolutionActorMsg)
			return
		}

		var body struct {
			DraftID    string `json:"draft_id"`
			Name       string `json:"name"`
			Marginalia string `json:"marginalia"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.DraftID == "" {
			respondErr(w, http.StatusBadRequest, "draft_id is required")
			return
		}
		arrival.draftID = body.DraftID
		if arrival.name, ok = textField(w, "name", body.Name, maxAssetNameLen); !ok {
			return
		}
		if arrival.marginalia, ok = textField(w, "marginalia", body.Marginalia, maxMarginaliaLen); !ok {
			return
		}
		if arrival.marginalia == "" {
			respondErr(w, http.StatusBadRequest, "a newcomer needs one marginalia to arrive")
			return
		}

		// A delayed arrival's plan is created as one and stays one, so the copy read before the lock
		// can say how the move closes.
		early := loadResolutionData(plan.ResolutionData)
		rule := closeWhenSettled
		if early.EnsureMakeIntroductions().DelayedArrival {
			rule = closeRule{outcome: makeOutcome}
		}
		var assetID int64
		closed, err := lockAndUpdatePlan(ctx, deps, plan.ID, rule,
			func(tx *PlanDeps, locked *dbgen.Plan, rd *ResolutionData) error {
				var inErr error
				assetID, inErr = miArriveLocked(ctx, tx, locked, rd, arrival)
				return inErr
			})
		if err != nil {
			respondHTTPErr(w, r, err)
			return
		}
		// A close sent the row state itself (afterPlanClosed).
		if closed == nil {
			broadcastRowState(ctx, deps.Q, deps.Manager, plan.GameID)
		}
		respond(w, http.StatusCreated, map[string]any{
			"plan_id":  plan.ID,
			"draft_id": arrival.draftID,
			"asset_id": assetID,
		})
	}
}

// miArrival is one submitted arrival form, with the seat a Make Demands may have moved to drive it
// (who receives the peer is read inside the move: AssetRecipientForPlan).
type miArrival struct {
	draftID, name, marginalia string
	actorID                   int64
	// standIn is the perform_steps winner against this plan, 0 for none.
	standIn int64
}

// miArriveLocked is the arrival's move, run by lockAndUpdatePlan on the locked plan: check on the
// row as it now stands that the newcomer is still on the way, then materialise them, record the
// arrival and write its lines (the caller saves the state and closes the plan). A refusal comes back
// as an *httpError, which rolls everything back. It returns the new asset.
func miArriveLocked(
	ctx context.Context, tx *PlanDeps, plan *dbgen.Plan, resData *ResolutionData, req miArrival,
) (int64, error) {
	mi := resData.EnsureMakeIntroductions()
	if !mi.MakePending && !mi.DelayedArrival {
		return 0, httpErr(http.StatusConflict, "this plan is not waiting on any arrivals")
	}
	draft := mi.Draft(req.draftID)
	if draft == nil {
		return 0, httpErr(http.StatusBadRequest, "that peer was not introduced by this plan")
	}
	if mi.HasArrived(draft.ID) {
		return 0, httpErr(http.StatusConflict, "that peer has already arrived")
	}

	// Whose retinue the peer joins, read in the move's own transaction.
	recipient, err := AssetRecipientForPlan(ctx, tx.Q, plan)
	if err != nil {
		return 0, fmt.Errorf("resolve asset recipient: %w", err)
	}
	arriving := *draft
	arriving.Name = cmp.Or(req.name, arriving.Name)
	arriving.Marginalia = req.marginalia
	credit := miCredit(plan, arriving.CreatorID, req.standIn, req.actorID)
	asset, _, err := materializeDraftPeer(ctx, tx.Q, tx.Manager, plan.GameID, arriving, recipient, credit)
	if err != nil {
		return 0, fmt.Errorf("could not bring the newcomer to court: %w", err)
	}
	draft.Name = arriving.Name
	draft.Marginalia = arriving.Marginalia
	mi.Arrivals = append(mi.Arrivals, MIArrival{DraftID: draft.ID, AssetID: asset.ID})

	// Ahead of the plan's "resolved" line, which the close writes after the save.
	if mi.DelayedArrival {
		miLog(ctx, tx, plan, model.SeverityImportant,
			fmt.Sprintf("%s finally arrived at court.", assetMark(asset.ID, asset.Name)))
	}
	return asset.ID, nil
}

// ── Delayed arrival scheduling ───────────────────────────────────────────────

// scheduleDelayedArrival rolls d6 and either schedules a synthetic per-peer
// arrival plan d6 rows ahead — carrying the draft, which materializes on that
// row — or, if the target row is past the public record, reports the peer lost.
// A lost peer leaves nothing behind: no asset was ever created, so there is
// nothing to destroy and nothing that could have been broken, taken or staked
// in the meantime. That is the whole point of D4.
//
// It runs in the caller's transaction (q is on it) and sends nothing: the
// plan.delayed_arrival event is queued on post, which the transaction runs last. It appends the
// synthetic plan ID to parentResData.MakeIntroductions.DelayedPeerPlanIDs but does NOT
// persist parentResData; the caller saves it (so a caller updating other resData
// fields writes once). Returns the delay, target row, the synthetic plan ID
// (0 when lost), and whether the peer was lost.
func scheduleDelayedArrival(
	ctx context.Context,
	q *dbgen.Queries,
	plan *dbgen.Plan,
	parentResData *ResolutionData,
	draft DraftPeer,
	post *afterWrites,
) (delay, targetRow int16, syntheticPlanID int64, lost bool, err error) {
	g, err := q.GetGameByID(ctx, plan.GameID)
	if err != nil {
		return 0, 0, 0, false, err
	}
	delay = rollDie() // 1–6
	targetRow = g.CurrentRow + delay

	if targetRow > publicRecordRowCount {
		return delay, targetRow, 0, true, nil
	}

	count, cErr := q.CountPlansOnRow(ctx, dbgen.CountPlansOnRowParams{
		GameID:    g.ID,
		RowNumber: new(targetRow),
	})
	if cErr != nil {
		return 0, 0, 0, false, fmt.Errorf("count plans on the arrival row: %w", cErr)
	}

	parentPlanID := plan.ID
	syntheticResData := ResolutionData{
		MakeIntroductions: &MakeIntroductionsResolutionData{
			DelayedArrival: true,
			DelayedDraft:   &draft,
			OriginalPlanID: &parentPlanID,
			// One peer is riding on this plan, whatever the parent introduced.
			PeerCount: 1,
		},
	}

	syntheticPlan, err := q.CreatePlan(ctx, dbgen.CreatePlanParams{
		GameID:        g.ID,
		PlanType:      model.PlanMakeIntroductions,
		Category:      model.CategoryKnowledge,
		PreparerID:    plan.PreparerID,
		RowNumber:     new(targetRow),
		RowOrder:      int16(count),
		PreparedAtRow: g.CurrentRow,
	})
	if err != nil {
		return 0, 0, 0, false, fmt.Errorf("could not create delayed arrival plan: %w", err)
	}
	if err = saveResolutionData(ctx, q, syntheticPlan.ID, syntheticResData); err != nil {
		return 0, 0, 0, false, fmt.Errorf("could not save delayed arrival data: %w", err)
	}

	pmi := parentResData.EnsureMakeIntroductions()
	pmi.DelayedPeerPlanIDs = append(pmi.DelayedPeerPlanIDs, syntheticPlan.ID)

	gameID, peerName := g.ID, draft.Name
	post.add(func(_ context.Context, deps *PlanDeps) {
		broadcastEvent(ctx, deps.Manager, gameID, model.EventPlanDelayedArrival, model.PlanDelayedArrivalPayload{
			PlanID:     syntheticPlan.ID,
			PeerName:   peerName,
			ArrivalRow: targetRow,
		})
	})
	return delay, targetRow, syntheticPlan.ID, false, nil
}

// ── Mar per-peer resolution ───────────────────────────────────────────────────

// introductionsMarHandler handles POST /api/plans/:planId/introductions-mar.
//
// On a marred Make Introductions, the preparer resolves each introduced peer
// with one of four outcomes. Request body:
//
//	{"draft_id": D, "outcome": "other_retinue", "target_player_id": P}
//	{"draft_id": D, "outcome": "broken_arrival", "target_player_id": P}
//	{"draft_id": D, "outcome": "delayed"}
//	{"draft_id": D, "outcome": "broken_journey", "text": "...", "journey_text": "..."}
//
// The peers are still drafts here — only broken_journey materializes one on the
// spot. other_retinue and broken_arrival hand the marginalia (and so the
// arrival) to another player via introductions-marginalia; delayed sends the
// draft to a later row, or drops it entirely.
func introductionsMarHandler(deps *PlanDeps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		plan, player, ok := requirePlanForExtraRoute(w, r, deps.Q, model.PlanMakeIntroductions)
		if !ok {
			return
		}
		if !requireResolutionActor(w, r.Context(), deps.Q, plan, player.ID) {
			return
		}

		var body struct {
			DraftID      string `json:"draft_id"`
			Outcome      string `json:"outcome"`
			TargetPlayer *int64 `json:"target_player_id"`
			Text         string `json:"text"`
			JourneyText  string `json:"journey_text"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.DraftID == "" {
			respondErr(w, http.StatusBadRequest, "draft_id and outcome are required")
			return
		}
		text, ok := textField(w, "text", body.Text, maxMarginaliaLen)
		if !ok {
			return
		}
		journeyText, ok := textField(w, "journey_text", body.JourneyText, maxMarginaliaLen)
		if !ok {
			return
		}

		// The preparer resolves peers one at a time while the authors of earlier peers
		// may be writing their marginalia, so this decision is one transaction under the
		// plan's row lock (updatePlanLockedClosing), the same lock introductions-marginalia
		// takes: neither save can drop the other's Done flag or arrival. A peer whose fate
		// leaves nothing owed ends the plan in the same transaction, so there is no moment
		// between the outcome and the close for a stopped server to strand the plan.
		ctx := r.Context()
		var res miMarOutcomeResult
		closed, err := updatePlanLockedClosing(
			ctx,
			deps,
			plan.ID,
			func(tx *PlanDeps, locked *dbgen.Plan, rd *ResolutionData) error {
				var inErr error
				res, inErr = miMarOutcomeLocked(ctx, tx, locked, rd, miPeerOutcomeRequest{
					kind:         body.Outcome,
					targetPlayer: body.TargetPlayer,
					text:         text,
					journeyText:  journeyText,
					actorID:      player.ID,
				}, body.DraftID)
				return inErr
			},
		)
		if err != nil {
			respondHTTPErr(w, r, err)
			return
		}
		// A close sent the row state itself (afterPlanClosed).
		if closed == nil {
			broadcastRowState(ctx, deps.Q, deps.Manager, plan.GameID)
		}
		respond(w, http.StatusOK, map[string]any{
			"plan_id":    plan.ID,
			"draft_id":   body.DraftID,
			"outcome":    body.Outcome,
			"resolved":   res.resolved,
			"peer_count": res.peerCount,
		})
	}
}

// miMarOutcomeResult is what a committed introductions-mar leaves for the announcements
// and the response.
type miMarOutcomeResult struct {
	resolved, peerCount int
	after               afterWrites
}

// miMarOutcomeLocked is introductions-mar's move, run by updatePlanLockedClosing on the locked
// plan: check on the row as it now stands that the peer is still unresolved and the outcome
// untaken, apply the outcome, record it and write its lines (the caller saves the state and
// closes the plan). A refusal comes back as an *httpError, which rolls everything back, a peer
// materialised or a delayed arrival scheduled included.
func miMarOutcomeLocked(
	ctx context.Context,
	tx *PlanDeps,
	plan *dbgen.Plan,
	resData *ResolutionData,
	req miPeerOutcomeRequest,
	draftID string,
) (miMarOutcomeResult, error) {
	mi := resData.EnsureMakeIntroductions()
	if !mi.MarPending {
		return miMarOutcomeResult{}, httpErr(http.StatusConflict, "this plan is not resolving a mar")
	}
	draft := gamepkg.FindDraftPeer(mi.Drafts, draftID)
	if draft == nil {
		return miMarOutcomeResult{}, httpErr(http.StatusBadRequest, "that peer was not introduced by this plan")
	}
	if mi.MarOutcomeFor(draft.ID) != nil {
		return miMarOutcomeResult{}, httpErr(http.StatusConflict, "that peer has already been resolved")
	}
	// "Choose a different one of these options for each new peer" (rulebook
	// p.52): an outcome one peer already took is closed to the rest.
	if mi.MarOutcomeTaken(req.kind) {
		return miMarOutcomeResult{}, httpErr(http.StatusUnprocessableEntity,
			"another peer already has that outcome — choose a different one for each new peer")
	}

	var res miMarOutcomeResult
	req.draft = *draft
	outcome, err := applyMIPeerOutcome(ctx, tx.Q, plan, resData, req, tx.Manager, &res.after)
	if err != nil {
		return miMarOutcomeResult{}, err
	}
	mi.MarOutcomes = append(mi.MarOutcomes, outcome)
	// The outcome's lines go ahead of the plan's "resolved" line, which the close writes after the save.
	res.after.run(ctx, tx)
	res.resolved, res.peerCount = len(mi.MarOutcomes), int(mi.PeerCount)
	return res, nil
}

// miPeerOutcomeRequest is one introduced peer's mar resolution as the preparer
// submitted it.
type miPeerOutcomeRequest struct {
	draft        DraftPeer
	kind         string
	targetPlayer *int64
	// text is the peer's own marginalia — who arrived — for broken_journey.
	text string
	// journeyText is the mark the road left on them, torn on arrival so the peer
	// lands broken rather than destroyed (see the broken_journey case).
	journeyText string
	actorID     int64
}

// applyMIPeerOutcome applies one introduced peer's mar outcome in the caller's
// transaction (q is on it) and returns the recorded outcome. A caller error comes back
// as an *httpError; an internal failure as any other error. Every event and log line is
// queued on post, which the transaction runs last; manager is the transaction's held
// one. The caller persists resData (the outcome is
// appended to MarOutcomes there).
//
// Only broken_journey materializes its draft here. other_retinue and
// broken_arrival record who owes the marginalia and leave the draft in limbo
// until they write it (introductions-marginalia); delayed hands the draft to a
// synthetic plan on a later row, or drops it.
func applyMIPeerOutcome(
	ctx context.Context,
	q *dbgen.Queries,
	plan *dbgen.Plan,
	resData *ResolutionData,
	req miPeerOutcomeRequest,
	manager *hub.Manager,
	post *afterWrites,
) (MIMarOutcome, error) {
	draft := req.draft
	outcome := MIMarOutcome{DraftID: draft.ID, Outcome: req.kind}
	planCopy := *plan
	logLater := func(line func(ctx context.Context, deps *PlanDeps) string) {
		post.add(func(ctx context.Context, deps *PlanDeps) {
			miLog(ctx, deps, &planCopy, model.SeverityDefault, line(ctx, deps))
		})
	}

	switch req.kind {
	case "other_retinue":
		recipient, vErr := miValidateOtherPlayer(ctx, q, plan, req.targetPlayer)
		if vErr != "" {
			return outcome, httpErr(http.StatusBadRequest, vErr)
		}
		// D6: the receiving player writes the marginalia, so this peer arrives
		// only once they have — the owner describes their own assets. That makes
		// (a) gate completion the same way (b) does.
		outcome.AuthorPlayerID = &recipient
		outcome.OwnerPlayerID = &recipient
		logLater(func(ctx context.Context, deps *PlanDeps) string {
			return fmt.Sprintf(
				"%s is joining %s's retinue instead — %s will describe them.",
				assetMark(0, draft.Name),
				playerDisplayName(ctx, deps.Q, recipient),
				playerDisplayName(ctx, deps.Q, recipient),
			)
		})

	case "broken_arrival":
		author, vErr := miValidateOtherPlayer(ctx, q, plan, req.targetPlayer)
		if vErr != "" {
			return outcome, httpErr(http.StatusBadRequest, vErr)
		}
		recipient, err := AssetRecipientForPlan(ctx, q, plan)
		if err != nil {
			return outcome, err
		}
		outcome.AuthorPlayerID = &author // Done stays false until the author writes
		outcome.OwnerPlayerID = &recipient
		logLater(func(ctx context.Context, deps *PlanDeps) string {
			return fmt.Sprintf(
				"%s arrives, but isn't who %s thought they were — %s will say who they really are.",
				assetMark(0, draft.Name),
				playerDisplayName(ctx, deps.Q, planCopy.PreparerID),
				playerDisplayName(ctx, deps.Q, author),
			)
		})

	case miOutcomeDelayed:
		_, targetRow, _, lost, err := scheduleDelayedArrival(ctx, q, plan, resData, draft, post)
		if err != nil {
			return outcome, err
		}
		if lost {
			// Nothing to destroy: the peer never had an assets row, so being lost
			// is simply the draft going nowhere.
			logLater(func(context.Context, *PlanDeps) string {
				return fmt.Sprintf("%s was lost on the journey and never reached court.", assetMark(0, draft.Name))
			})
		} else {
			logLater(func(context.Context, *PlanDeps) string {
				return fmt.Sprintf("%s was delayed and will arrive on row %d.", assetMark(0, draft.Name), targetRow)
			})
		}
		outcome.Done = true

	case "broken_journey":
		if req.text == "" || req.journeyText == "" {
			return outcome, httpErr(http.StatusBadRequest,
				"broken_journey needs the peer's marginalia and the mark the journey left")
		}
		if err := applyMIBrokenJourney(ctx, q, plan, resData, req, &outcome, manager, post); err != nil {
			return outcome, err
		}

	default:
		return outcome, httpErr(http.StatusBadRequest,
			"outcome must be other_retinue, broken_arrival, delayed, or broken_journey")
	}

	return outcome, nil
}

// applyMIBrokenJourney materializes a peer who arrives broken from the road.
//
// The peer lands carrying two marginalia — who they are, and what the journey
// cost them — and only the second is torn, so they arrive broken rather than
// destroyed. Writing just the torn one would tear the asset's only marginalia,
// which is exactly the destroy-on-arrival bug this replaces (see the audit in
// adr/DRAFT_PEERS_AND_BLANK_ASSETS_PLAN.md). It fills in outcome's owner and
// Done, and records the arrival on resData. It writes through q (the caller's
// transaction); the tear's announcement and the log line go on post. (The peer's own
// asset.created event and its generic "created" post come from materializeDraftPeer
// as it runs, through the transaction's held manager, so they too wait for the
// commit.)
func applyMIBrokenJourney(
	ctx context.Context,
	q *dbgen.Queries,
	plan *dbgen.Plan,
	resData *ResolutionData,
	req miPeerOutcomeRequest,
	outcome *MIMarOutcome,
	manager *hub.Manager,
	post *afterWrites,
) error {
	recipient, err := AssetRecipientForPlan(ctx, q, plan)
	if err != nil {
		return err
	}
	arriving := req.draft
	arriving.Marginalia = req.text

	credit, err := miCreditedBreaker(ctx, q, plan, arriving.CreatorID, req.actorID)
	if err != nil {
		return err
	}
	a, written, mErr := materializeDraftPeer(ctx, q, manager, plan.GameID, arriving, recipient, credit)
	if mErr != nil {
		return mErr
	}
	m, cErr := q.CreateMarginalia(ctx, dbgen.CreateMarginaliaParams{
		AssetID: a.ID, Position: int16(len(written) + 1), Text: req.journeyText,
	})
	if cErr != nil {
		return cErr
	}
	// The journey's note (asset_news.go). The peer is new to the retinue as well,
	// so the client draws the arrival, not this, while the arrival is unseen.
	if nErr := recordAssetNews(ctx, q, a.ID, newsNoteAdded, &m.ID, &req.actorID); nErr != nil {
		return nErr
	}
	// The journey's tear is the preparer's character's when a perform-steps winner brought
	// the peer in for them (the "created" line above says so too): torn_by is the
	// preparer, and the winner is who chose it.
	by, err := breakerFor(ctx, q, plan, req.actorID)
	if err != nil {
		return err
	}
	destroyed, bErr := breakAssetWrites(ctx, q, &a, &m, by)
	if bErr != nil {
		return bErr
	}

	mi := resData.EnsureMakeIntroductions()
	mi.Arrivals = append(mi.Arrivals, MIArrival{DraftID: req.draft.ID, AssetID: a.ID})
	outcome.OwnerPlayerID = &recipient
	outcome.Done = true
	planCopy := *plan
	post.add(func(ctx context.Context, deps *PlanDeps) {
		announceBreak(ctx, deps.Q, deps.Manager, &a, &m, by, destroyed)
		// The newcomer lands in the recipient's retinue, and the actor may be a Make
		// Demands winner rather than the owner, so the severity follows who owns it.
		miLog(ctx, deps, &planCopy, breakSeverity(recipient, req.actorID),
			fmt.Sprintf("%s survived an arduous journey — arrived broken, marked by %s.",
				assetMark(a.ID, a.Name), curlyQuote(req.journeyText)))
	})
	return nil
}

// miValidateOtherPlayer checks that target points at a player at this table who
// is not the preparer. Returns the player ID, or a non-empty error message.
func miValidateOtherPlayer(ctx context.Context, q *dbgen.Queries, plan *dbgen.Plan, target *int64) (int64, string) {
	if target == nil {
		return 0, "target_player_id is required for this outcome"
	}
	if *target == plan.PreparerID {
		return 0, "must be another player, not the preparer"
	}
	p, err := q.GetPlayerByID(ctx, *target)
	if err != nil || p.GameID != plan.GameID {
		return 0, "target_player_id must be a player at this table"
	}
	return *target, ""
}

// introductionsMarginaliaHandler handles POST /api/plans/:planId/introductions-marginalia.
//
// The other-player arrival form. Two mar outcomes put a peer's marginalia in
// somebody else's hands — "broken_arrival" (another player defines them) and
// "other_retinue" (the receiving player does, D6) — and since arrival is
// creation, writing it is also what brings the peer into a retinue: the one
// named in the outcome's OwnerPlayerID.
//
// Request body: {"draft_id": D, "text": "..."}
func introductionsMarginaliaHandler(deps *PlanDeps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		plan, player, ok := requirePlanForExtraRoute(w, r, deps.Q, model.PlanMakeIntroductions)
		if !ok {
			return
		}

		var body struct {
			DraftID string `json:"draft_id"`
			Text    string `json:"text"`
		}
		if err := json.NewDecoder(r.Body).
			Decode(&body); err != nil || body.DraftID == "" ||
			strings.TrimSpace(body.Text) == "" {
			respondErr(w, http.StatusBadRequest, "draft_id and text are required")
			return
		}
		text, ok := textField(w, "text", body.Text, maxMarginaliaLen)
		if !ok {
			return
		}

		// Several authors may write at once (each mar outcome names its own), so the
		// whole decision is one transaction under the plan's row lock: the outcome,
		// its Done flag, the author and the arrival are read and written from the
		// locked row, and one author's save cannot erase another's. The last marginalia
		// owed ends the plan in the same transaction (updatePlanLockedClosing), so a
		// server that stops after the arrival cannot leave a finished plan open.
		ctx := r.Context()
		var res miMarginaliaResult
		closed, err := updatePlanLockedClosing(
			ctx,
			deps,
			plan.ID,
			func(tx *PlanDeps, locked *dbgen.Plan, rd *ResolutionData) error {
				var inErr error
				res, inErr = miMarginaliaLocked(ctx, tx, locked, rd, player.ID, body.DraftID, text)
				return inErr
			},
		)
		if err != nil {
			respondHTTPErr(w, r, err)
			return
		}
		if closed == nil {
			broadcastRowState(ctx, deps.Q, deps.Manager, plan.GameID)
		}

		respond(w, http.StatusOK, map[string]any{
			"plan_id":  plan.ID,
			"draft_id": res.draft.ID,
			"asset_id": res.asset.ID,
		})
	}
}

// miMarginaliaResult is what a committed introductions-marginalia leaves for the response.
type miMarginaliaResult struct {
	asset dbgen.Asset
	owner int64
	draft gamepkg.DraftPeer
}

// miMarginaliaLocked is introductions-marginalia's move, run by updatePlanLockedClosing on the locked
// plan: check on the row as it now stands that the outcome still awaits this author, then
// materialise the peer, record the arrival and the Done flag, and write the arrival's lines (the
// caller saves the state and closes the plan). A refusal comes back as an *httpError, which rolls
// everything back, so a refused or losing request leaves no peer behind. (materializeDraftPeer's
// generic "created" post rides the transaction, and its asset.created broadcast is held with it:
// tx.Manager is the transaction's held one.)
func miMarginaliaLocked(
	ctx context.Context,
	tx *PlanDeps,
	plan *dbgen.Plan,
	resData *ResolutionData,
	authorID int64,
	draftID, text string,
) (miMarginaliaResult, error) {
	mi := resData.EnsureMakeIntroductions()

	// The fates come first (owner, 2026-12-02): nobody writes a newcomer's marginalia
	// while the preparer still has a fate to settle, so the game never waits on two
	// different steps at once. Decided here, on the row the lock just returned, so a fate
	// and a write racing can't both pass: the write either sees an unsettled fate and is
	// refused, or waits on the lock and sees them all settled. Writes already saved (a
	// game parked on code that allowed them early) stay; only the rest wait.
	if mi.MarPending && len(mi.MarOutcomes) < int(mi.PeerCount) {
		return miMarginaliaResult{}, httpErr(http.StatusConflict, fmt.Sprintf(
			"wait until every newcomer's fate is settled before writing a marginalia (%d of %d settled)",
			len(mi.MarOutcomes), mi.PeerCount))
	}

	out := mi.MarOutcomeFor(draftID)
	if out == nil || out.AuthorPlayerID == nil {
		return miMarginaliaResult{}, httpErr(http.StatusConflict, "no newcomer awaits a marginalia here")
	}
	if out.Done {
		return miMarginaliaResult{}, httpErr(http.StatusConflict, "that peer's marginalia has already been written")
	}
	if *out.AuthorPlayerID != authorID {
		return miMarginaliaResult{}, httpErr(http.StatusForbidden, "only the assigned author may write this marginalia")
	}
	draft := gamepkg.FindDraftPeer(mi.Drafts, draftID)
	if draft == nil {
		return miMarginaliaResult{}, httpErr(http.StatusNotFound, "that peer was not introduced by this plan")
	}
	owner := plan.PreparerID
	if out.OwnerPlayerID != nil {
		owner = *out.OwnerPlayerID
	}

	arriving := *draft
	arriving.Marginalia = text
	asset, _, err := materializeDraftPeer(ctx, tx.Q, tx.Manager, plan.GameID, arriving, owner, ownBreak(authorID))
	if err != nil {
		return miMarginaliaResult{}, fmt.Errorf("could not write marginalia: %w", err)
	}
	draft.Marginalia = text
	out.Done = true
	mi.Arrivals = append(mi.Arrivals, MIArrival{DraftID: draft.ID, AssetID: asset.ID})

	// The generic "created" line (credited to the player who wrote them) says
	// who made the newcomer and how they read; this one adds only where they
	// landed. It used to repeat the author's act as "defined the newcomer",
	// so one arrival was announced twice. It goes ahead of the plan's "resolved"
	// line, which the close writes after the save.
	miLog(ctx, tx, plan, model.SeverityDefault, fmt.Sprintf(
		"%s joined %s's retinue.", assetMark(asset.ID, asset.Name), playerDisplayName(ctx, tx.Q, owner)))
	return miMarginaliaResult{asset: asset, owner: owner, draft: *draft}, nil
}

// miCreditedBreaker is who an arriving peer's "created" line credits and who made
// them arrive. The credit stays with the draft's creator, but when that is the
// preparer and a Make Demands winner performed the arrival in their place, the line
// reads "At bob's demand, alice created …" (demand_log.go). A peer another player
// writes into being is that player's own act, so no prefix.
func miCreditedBreaker(
	ctx context.Context, q *dbgen.Queries, plan *dbgen.Plan, creatorID, actorID int64,
) (breaker, error) {
	standIn, err := performStepsWinner(ctx, q, plan)
	return miCredit(plan, creatorID, standIn, actorID), err
}

// miCredit is miCreditedBreaker with the stand-in (0 for none) already read.
func miCredit(plan *dbgen.Plan, creatorID, standIn, actorID int64) breaker {
	if creatorID == plan.PreparerID {
		return breaker{Player: creatorID, ChosenBy: breakerWith(plan, standIn, actorID).ChosenBy}
	}
	return ownBreak(creatorID)
}
