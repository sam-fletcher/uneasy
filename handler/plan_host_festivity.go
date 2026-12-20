package handler

// handler/plan_host_festivity.go — Host Festivity plan handler (Phase 3d).
//
// Host Festivity (esteem, delay 6). The host throws a social event; every
// other player at the table attends as a guest, then each guest independently
// rolls (or opts out) against the host's esteem status to pick a make or mar
// effect. The host does not roll: they've earned an extra make for hosting
// (recorded up front via OnResolve as FestivityOutcomeHost) rather than risk a
// mar that rolling would expose them to.
//
// There are no phases or turns — the whole event is one open stretch of
// socializing. All of these happen freely, in any order:
//
//   - guests roll/opt-out and pick a make or mar option;
//   - the host takes their extra makes (one for hosting, one per guest who
//     marred or opted out) — these are the host's spoils, not debts owed to
//     those guests, so they're tracked as a count, not per-guest;
//   - successful (make-rolling) guests insist the host take a mar — the book
//     (p.61) has the *host* choose which of the four, so the insist carries no
//     option and the host picks on their pending-mar card.
//
// The only ordering rule: a single roll-and-choice must conclude before the
// next action starts (see hfRefuseActiveRoll). The host winds the event down
// via the end-event route — gated on every guest having chosen, every earned
// make taken, and every outstanding mar inflicted (FestivityResolutionData.
// EventEndable). Generic /complete is refused (CanComplete) so the gate can't
// be skipped.
//
// Extra routes:
//
//	POST /api/plans/:planId/guest-roll        — {action:"roll"|"opt_out"}.
//	POST /api/plans/:planId/guest-choice      — {choice, ...option params}.
//	POST /api/plans/:planId/insist-host-mar   — no body; consumes the IOU and queues
//	                                            an *unchosen* mar for the host.
//	POST /api/plans/:planId/resolve-host-mar  — {insister_id, mar_option, ...}: the
//	                                            host chooses which mar to take in
//	                                            answer to an insistence and settles it.
//	POST /api/plans/:planId/host-choice       — {choice, ...option params}; a
//	                                            challenge_duel also names
//	                                            target_player_id, duel_type
//	                                            (arms|wits) and preparation_notes
//	                                            (the place).
//	POST /api/plans/:planId/challenge-duel    — {target_player_id, duel_type,
//	                                            preparation_notes}: the guest's
//	                                            challenge, with the duel's terms.
//	POST /api/plans/:planId/respond-challenge — {accept:bool}, target only.
//	POST /api/plans/:planId/end-event         — host winds the event down.
//
// Center-of-table: two kinds of peer sit in the play area, and players see one
// list of them.
//
//   - A peer shoved there by the `disagreement` mar keeps its current owner —
//     leverage is not applied — and is recorded by id in
//     state.CenteredAssetIDs. Unclaimed at the end, it rejoins its owner broken.
//   - A peer from the `introduce_peer` make belongs to nobody at all: it is a
//     *draft* in state.CenteredDrafts with no `assets` row until someone claims
//     it (D7 — see game/draft_peer.go). Unclaimed at the end, it materializes
//     into its introducer's retinue.
//
// Either can be claimed via `take_center_peer`, which names an asset_id or a
// draft_id accordingly.

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"strconv"

	dbgen "uneasy/db/gen"
	gamepkg "uneasy/game"
	"uneasy/model"
)

func init() {
	RegisterPlan(model.PlanHostFestivity, hfHandler{})
}

type hfHandler struct{}

// The two guest-roll actions accepted by POST /plans/:planId/guest-roll.
const (
	hfActionRoll   = "roll"
	hfActionOptOut = "opt_out"
)

func (hfHandler) Metadata() PlanMetadata {
	return PlanMetadata{Category: model.CategoryEsteem, Delay: 6}
}

func (hfHandler) ValidatePreparation(_ context.Context, v *ValidationContext) (*int16, string) {
	if v.Notes == "" {
		return nil, "host_festivity requires preparation_notes (event description)"
	}
	return nil, ""
}

func (hfHandler) ComputeDifficulty(
	ctx context.Context,
	q *dbgen.Queries,
	plan *dbgen.Plan,
	_ *ResolutionData,
) (int16, error) {
	rank, err := playerRankInCategory(ctx, q, plan.GameID, plan.PreparerID, model.CategoryEsteem)
	if err != nil {
		return 0, fmt.Errorf("host esteem rank: %w", err)
	}
	return gamepkg.HostFestivityDifficulty(rank), nil
}

// PlanSceneParticipants: every player at the table attends the festivity from
// the moment it opens (see hfRoster) — there's no separate "join as guest"
// action, so the plan-scene's participant set is the full roster up front,
// with no dynamic joins to wire.
func (hfHandler) PlanSceneParticipants(ctx context.Context, q *dbgen.Queries, plan *dbgen.Plan) ([]int64, error) {
	return hfRoster(ctx, q, plan.GameID)
}

// OnResolve opens the event. No plan-level dice roll; each guest creates their
// own via guest-roll. The host's outcome is recorded up front as
// FestivityOutcomeHost — they don't roll or opt out, they've earned an extra
// make for hosting. This both removes the footgun (rolling is strictly worse
// than the guaranteed make) and surfaces the earned make to the host from the
// start.
func (hfHandler) OnResolve(ctx context.Context, deps *PlanDeps, plan *dbgen.Plan) (*dbgen.DiceRoll, error) {
	// No guest list is stored — every player at the table attends as a guest
	// (the roster is fixed once a game starts), so it's derived where needed.
	// Pre-record the host's earned make so they're never prompted to roll.
	//
	// This is a write to the festivity's state outside the routes' plan lock, and it
	// runs after the plan.resolving broadcast, so a guest may already be acting.
	// Loading the blob and saving it whole would put back the copy read before their
	// opt-out. So it writes only its own two keys, in one statement
	// (SetFestivityHostOutcome): the host's outcome, and the first availability
	// answers if no save has made them yet. The statement waits for a route's row
	// lock like any UPDATE and then edits the row that route committed, so the
	// guest's edit stands whichever runs first.
	//
	// Not a transaction under the lock, as hfFestivityAfterDuel uses: startPlanResolution
	// builds deps from a bare *Queries, and its callers may already be inside a
	// transaction, where deps.InTx is only a savepoint of theirs. Not moved ahead
	// of the broadcast either: the status flip is committed before anything is
	// announced (startPlanResolution, shared by every plan), so a guest can act the
	// instant the plan is 'resolving' however the hook is ordered.
	roster, err := hfRoster(ctx, deps.Q, plan.GameID)
	if err != nil {
		return nil, fmt.Errorf("festivity roster: %w", err)
	}
	av, err := hfComputeAvailability(ctx, deps.Q, plan.GameID, roster)
	if err != nil {
		return nil, fmt.Errorf("festivity availability: %w", err)
	}
	avJSON, err := json.Marshal(av)
	if err != nil {
		return nil, fmt.Errorf("festivity availability: %w", err)
	}
	if err := deps.Q.SetFestivityHostOutcome(ctx, dbgen.SetFestivityHostOutcomeParams{
		ID:           plan.ID,
		PlayerKey:    strconv.FormatInt(plan.PreparerID, 10),
		Outcome:      gamepkg.FestivityOutcomeHost,
		Availability: avJSON,
	}); err != nil {
		return nil, fmt.Errorf("save festivity setup: %w", err)
	}
	// kickoffPlanResolution broadcasts plan.resolving *before* OnResolve runs,
	// so its payload carries the pre-resolve resolution_data (no host outcome).
	// Clients watching the kickoff live — notably the host — would otherwise
	// keep that stale snapshot, so nudge every client to refetch the plan.
	hfBroadcastUpdated(ctx, deps, plan)
	return nil, nil
}

// ApplyChoice is unused; all mechanical effects flow through extra routes.
func (hfHandler) ApplyChoice(
	_ context.Context,
	_ *PlanDeps,
	_ *dbgen.Plan,
	_ *ResolutionData,
	_ []string,
	_ string,
) error {
	return nil
}

// CanComplete blocks the generic /complete path. A festivity is wound down by
// the host via the dedicated end-event route, which loads the roster (every
// player) to gate on EventEndable — state the pure CanComplete contract can't
// reach. Routing here would skip that gate, so it is refused.
func (hfHandler) CanComplete(_ *dbgen.Plan, _ *ResolutionData) error {
	return errors.New("a festivity is wound down via the host's end-event action, not generic completion")
}

// ResolvedDescriptor gives the festivity's always-make resolution a flavor line
// instead of the tautological "Host Festivity succeeded." (it always succeeds —
// the event exists to benefit the host).
func (hfHandler) ResolvedDescriptor(_ context.Context, _ *dbgen.Queries, _ dbgen.Plan, result string) (string, bool) {
	if result == makeOutcome {
		return "The festivity drew to a close.", true
	}
	return "", false
}

func (hfHandler) ExtraRoutes(deps *PlanDeps) map[string]http.HandlerFunc {
	return map[string]http.HandlerFunc{
		"guest-roll":        hfGuestRollHandler(deps),
		"guest-choice":      hfGuestChoiceHandler(deps),
		"insist-host-mar":   hfInsistHostMarHandler(deps),
		"resolve-host-mar":  hfResolveHostMarHandler(deps),
		"host-choice":       hfHostChoiceHandler(deps),
		"challenge-duel":    hfChallengeDuelHandler(deps),
		"respond-challenge": hfRespondChallengeHandler(deps),
		"end-event":         hfEndEventHandler(deps),
	}
}

// ── helpers ──────────────────────────────────────────────────────────────────

// hfRefusePaused returns the 409 that stops a festivity action while the table is
// paused for a duel — either a challenge awaiting the target's answer or the
// nested Propose Duel it became — or nil when the table is not paused. While
// paused, every festivity game action (but not chat) waits: the duel is the one
// thing happening at the table, for host and guests alike, and the play area
// shows the duel, not the party. q is the transaction's, and a finished nested
// duel's id is cleared from state as a side effect (hfNestedDuelInProgress).
func hfRefusePaused(ctx context.Context, q *dbgen.Queries, state *gamepkg.FestivityResolutionData) error {
	if state.PendingChallenge != nil {
		return httpErr(http.StatusConflict, "a duel challenge is awaiting the target's response")
	}
	if hfNestedDuelInProgress(ctx, q, state) {
		return httpErr(http.StatusConflict, "a duel is under way — the festivity resumes when it ends")
	}
	return nil
}

// hfRefuseMarOwed returns the 409 that stops, while an insisted mar waits on the
// host's choice, the guest actions that would start another step: a roll or
// opt-out, a new insist, a duel challenge. An insist's only lever is when it lands
// (RULINGS, Host Festivity: an insisted mar pauses the event until the host has
// chosen it), and the game waits on one step at a time. The host's own moves
// (their choice, their earned makes) and the guest still finishing a roll they
// began before the insist are not blocked: nobody else is owed those, and a game
// parked mid-roll must be able to finish it.
func hfRefuseMarOwed(state *gamepkg.FestivityResolutionData, roster []int64, actorID int64) error {
	if state.HostMarsOwed() == 0 || state.ActiveRoller(roster) == actorID {
		return nil
	}
	return httpErr(
		http.StatusConflict,
		"a guest has insisted on a mar: no other guest can roll, opt out, insist or challenge until the host has chosen it",
	)
}

// planSuspendedByNested reports whether plan is a Host Festivity paused for a
// duel it spawned that is itself still resolving. Two plans are then 'resolving'
// at once, but the table is playing only the inner one: the waiting bar must name
// the duel's actors, not the party's. Everything that has to pick "the" resolving
// plan (this, and the play area via activeResolvingPlan in the frontend) uses
// the same rule.
func planSuspendedByNested(plan *dbgen.Plan, plans []dbgen.Plan) bool {
	if plan.PlanType != model.PlanHostFestivity {
		return false
	}
	nested := gamepkg.LoadFestivityData(plan.ResolutionData).PendingDuelPlanID
	if nested == nil {
		return false
	}
	return slices.ContainsFunc(plans, func(p dbgen.Plan) bool {
		return p.ID == *nested && p.Status == model.PlanResolving
	})
}

// hfRoster returns the festivity guest list: every player at the table. The
// guest set is not stored — the roster is fixed once a game starts, and every
// player attends.
func hfRoster(ctx context.Context, q *dbgen.Queries, gameID int64) ([]int64, error) {
	players, err := q.GetPlayersByGame(ctx, gameID)
	if err != nil {
		return nil, fmt.Errorf("load festivity roster: %w", err)
	}
	ids := make([]int64, len(players))
	for i := range players {
		ids[i] = players[i].ID
	}
	return ids, nil
}

// hfBroadcastUpdated nudges every client to refetch the festivity plan. Used
// where state changed without a more specific event (notably OnResolve, before
// any guest action).
func hfBroadcastUpdated(ctx context.Context, deps *PlanDeps, plan *dbgen.Plan) {
	broadcastEvent(ctx, deps.Manager, plan.GameID, model.EventFestivityUpdated, model.FestivityUpdatedPayload{
		PlanID: plan.ID,
	})
}

// hfRefuseActiveRoll returns the 409 for an action while another guest's
// roll-and-choice is in progress, or nil. A single roll-and-choice must conclude
// (dice resolved *and* a make/mar option chosen) before any other festivity
// action starts, so the table reads clearly. The active roller themselves is
// exempt — they are the one completing the sequence. roster is the full guest
// list (every player).
func hfRefuseActiveRoll(state *gamepkg.FestivityResolutionData, roster []int64, actorID int64) error {
	if roller := state.ActiveRoller(roster); roller != 0 && roller != actorID {
		return httpErr(http.StatusConflict,
			"a dice roll is in progress — wait for it to conclude, then try again")
	}
	return nil
}

// ── guest-roll ───────────────────────────────────────────────────────────────

// hfGuestRollHandler is a guest rolling against the host's esteem or opting out.
// The access check and the request's shape are read before the lock; everything
// that decides the answer is read again inside hfGuestRollInTx, on the locked row.
func hfGuestRollHandler(deps *PlanDeps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		plan, player, ok := requirePlanForExtraRoute(w, r, deps.Q, model.PlanHostFestivity)
		if !ok {
			return
		}
		var body struct {
			Action string `json:"action"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			respondErr(w, http.StatusBadRequest, "invalid JSON")
			return
		}
		if body.Action != hfActionRoll && body.Action != hfActionOptOut {
			respondErr(w, http.StatusBadRequest, "action must be 'roll' or 'opt_out'")
			return
		}
		if player.ID == plan.PreparerID {
			respondErr(w, http.StatusForbidden,
				"the host doesn't roll — you hold a free make, earned for hosting, to take as the event winds down")
			return
		}

		ctx := r.Context()
		var roll *dbgen.DiceRoll
		var lp leveragePlan
		err := hfRunLocked(ctx, deps, plan.ID, func(tx *hfTx) error {
			var inErr error
			roll, lp, inErr = hfGuestRollInTx(ctx, tx, player.ID, body.Action)
			return inErr
		})
		if err != nil {
			respondHTTPErr(w, r, err)
			return
		}

		// Committed. From here a failure leaves the festivity saved (the opt-out, or
		// the roll and its id) and the table to learn of it on its next fetch.
		if roll == nil {
			broadcastEvent(ctx,
				deps.Manager,
				plan.GameID,
				model.EventFestivityGuestRolled,
				model.FestivityGuestRolledPayload{
					PlanID: plan.ID, PlayerID: player.ID, Action: hfActionOptOut,
				},
			)
			broadcastRowState(ctx, deps.Q, deps.Manager, plan.GameID)
			respond(w, http.StatusOK, map[string]any{"plan_id": plan.ID, "action": hfActionOptOut})
			return
		}
		if h, ok := deps.Manager.Get(plan.GameID); ok {
			h.SendEvent(ctx, model.EventRollCreated, model.RollCreatedPayload{Roll: *roll})
			h.SendEvent(ctx, model.EventFestivityGuestRolled, model.FestivityGuestRolledPayload{
				PlanID: plan.ID, PlayerID: player.ID, Action: hfActionRoll, RollID: roll.ID,
			})
		}
		// Run the leverage-entry short-circuit (force-ready anyone with no dice,
		// emit the skip-leverage log, auto-resolve if nobody can commit). It is the
		// roll's own flow, with its own writes, so it runs after the festivity's
		// transaction, as it always did; the roll was created at the leverage stage,
		// so if this step fails the roll is left there for its own routes to carry on.
		// The resolution data above is already persisted, so an immediate
		// auto-resolve sees GuestRollIDs. Mirrors the SkipVote path.
		if err := advanceToLeverage(ctx, deps.Q, deps.Manager, roll, lp); err != nil {
			respondInternalErr(w, r, "could not advance to leverage", err)
			return
		}
		respond(w, http.StatusCreated, map[string]any{"plan_id": plan.ID, "roll": roll})
	}
}

// hfGuestRollInTx is guest-roll's transaction (tx is on it, plan locked). An
// opt-out returns a nil roll. A roll returns the new roll, whose dice,
// participants and recorded id are written with the festivity state, so a roll
// that loses the one-open-roll index (a 409) leaves nothing behind.
func hfGuestRollInTx(
	ctx context.Context,
	tx *hfTx,
	playerID int64,
	action string,
) (*dbgen.DiceRoll, leveragePlan, error) {
	plan, state, q := tx.plan, tx.state, tx.deps.Q
	if err := tx.requireResolving("the festivity is over"); err != nil {
		return nil, leveragePlan{}, err
	}
	if err := hfRefusePaused(ctx, q, state); err != nil {
		return nil, leveragePlan{}, err
	}
	// Every player at the table is a guest, so no membership check is needed.
	roster, err := hfRoster(ctx, q, plan.GameID)
	if err != nil {
		return nil, leveragePlan{}, fmt.Errorf("could not load roster: %w", err)
	}
	// A roll-and-choice already in flight blocks any new action.
	if err := hfRefuseActiveRoll(state, roster, playerID); err != nil {
		return nil, leveragePlan{}, err
	}
	if err := hfRefuseMarOwed(state, roster, playerID); err != nil {
		return nil, leveragePlan{}, err
	}
	key := strconv.FormatInt(playerID, 10)
	if _, acted := state.Outcomes[key]; acted {
		return nil, leveragePlan{}, httpErr(http.StatusConflict, "you have already rolled or opted out")
	}

	if action == hfActionOptOut {
		if state.Outcomes == nil {
			state.Outcomes = map[string]string{}
		}
		state.Outcomes[key] = gamepkg.FestivityOutcomeOptOut
		if err := tx.save(ctx); err != nil {
			return nil, leveragePlan{}, fmt.Errorf("could not save opt-out: %w", err)
		}
		// Opting out is announced aloud at the table, and it is what earns the
		// host a make (rules: a make "for each guest that either rolled a mar
		// or opted out") — so it is as much a board change as the roll.
		hfLog(ctx, tx.deps, plan, model.SeverityDefault, fmt.Sprintf(
			"%s opted out of rolling — %s earns a make.",
			playerDisplayName(ctx, q, playerID), playerDisplayName(ctx, q, plan.PreparerID)))
		return nil, leveragePlan{}, nil
	}

	// action == "roll": create a dice roll for the guest. One in-flight
	// interactive roll per game (friendly pre-check; uq_one_open_roll_per_game
	// is the atomic backstop on the CreateDiceRoll below).
	if open, err := gameHasOpenRoll(ctx, q, plan.GameID); err != nil {
		return nil, leveragePlan{}, fmt.Errorf("could not check for an in-progress roll: %w", err)
	} else if open {
		return nil, leveragePlan{}, httpErr(http.StatusConflict, openRollBusyMsg)
	}
	game, err := q.GetGameByID(ctx, plan.GameID)
	if err != nil {
		return nil, leveragePlan{}, fmt.Errorf("could not load game: %w", err)
	}
	difficulty, err := hfHandler{}.ComputeDifficulty(ctx, q, plan, &tx.resData)
	if err != nil {
		return nil, leveragePlan{}, fmt.Errorf("could not compute difficulty: %w", err)
	}
	// Festivity rolls skip the difficulty-vote step entirely to keep the
	// event moving — the guest goes straight to leverage, exactly as if
	// "Skip vote" had been pressed (advanceToLeverage runs the same
	// short-circuit). Duels likewise start at leverage; only generic
	// scene/plan rolls offer the vote.
	roll, err := q.CreateDiceRoll(ctx, dbgen.CreateDiceRollParams{
		GameID:     plan.GameID,
		PlanID:     &plan.ID,
		RowNumber:  &game.CurrentRow,
		ActorID:    playerID,
		Difficulty: difficulty,
		Stage:      stageLeverage,
	})
	if err != nil {
		if isUniqueViolation(err, openRollConstraint) {
			return nil, leveragePlan{}, httpErr(http.StatusConflict, openRollBusyMsg)
		}
		return nil, leveragePlan{}, fmt.Errorf("could not create roll: %w", err)
	}
	for range 2 {
		if _, err := q.CreateDiceRollDie(ctx, dbgen.CreateDiceRollDieParams{
			RollID:           roll.ID,
			PlayerID:         playerID,
			IsInterference:   false,
			LeveragedAssetID: nil,
		}); err != nil {
			return nil, leveragePlan{}, fmt.Errorf("could not create base dice: %w", err)
		}
	}
	if err := seedRollParticipants(ctx, q, plan.GameID, roll.ID, playerID, new(plan.ID)); err != nil {
		return nil, leveragePlan{}, fmt.Errorf("could not seed participants: %w", err)
	}
	// What entering the leverage stage will do is read here, inside the transaction: a
	// read that failed after the commit would answer 500 with the roll already made, and
	// the retry would be refused.
	lp, err := planLeverageAdvance(ctx, q, &roll)
	if err != nil {
		return nil, leveragePlan{}, fmt.Errorf("could not check who can commit: %w", err)
	}
	if state.GuestRollIDs == nil {
		state.GuestRollIDs = map[string]int64{}
	}
	state.GuestRollIDs[key] = roll.ID
	if err := tx.save(ctx); err != nil {
		return nil, leveragePlan{}, fmt.Errorf("could not save guest roll id: %w", err)
	}
	return &roll, lp, nil
}

// ── guest-choice ─────────────────────────────────────────────────────────────

// hfGuestChoiceError checks the option's name for a guest's pick: a make or a mar
// from its list, and a duel only through /challenge-duel. It returns the 400
// message, or "" when the name is fine.
func hfGuestChoiceError(isMake bool, choice string) string {
	if !isMake {
		if !gamepkg.IsValidFestivityMarOption(choice) {
			return "invalid mar option for festivity"
		}
		return ""
	}
	if !gamepkg.IsValidFestivityMakeOption(choice) {
		return "invalid make option for festivity"
	}
	if choice == gamepkg.FestivityMakeChallengeDuel {
		return "use /challenge-duel to trigger a duel"
	}
	return ""
}

// hfGuestChoiceBody is guest-choice's request: the option and whatever it needs.
//
//	{"choice": "<key>",
//	 "rumor_text": "...",       // spread_rumor, rumor_about_you
//	 "peer_name": "...",        // introduce_peer (+ peer_marginalia)
//	 "asset_id": N,             // disagreement; take_center_peer of a real peer
//	 "draft_id": "..."}         // take_center_peer of an introduced peer
//
// challenge_duel goes through /challenge-duel, not here.
type hfGuestChoiceBody struct {
	Choice         string   `json:"choice"`
	RumorText      string   `json:"rumor_text"`
	PeerName       string   `json:"peer_name"`
	PeerMarginalia []string `json:"peer_marginalia"`
	AssetID        int64    `json:"asset_id"`
	DraftID        string   `json:"draft_id"`
	MarginaliaID   int64    `json:"marginalia_id"`
}

func hfGuestChoiceHandler(deps *PlanDeps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		plan, player, ok := requirePlanForExtraRoute(w, r, deps.Q, model.PlanHostFestivity)
		if !ok {
			return
		}
		var body hfGuestChoiceBody
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			respondErr(w, http.StatusBadRequest, "invalid JSON")
			return
		}
		// Every player at the table is a guest, so no membership check is needed.
		if player.ID == plan.PreparerID {
			respondErr(w, http.StatusForbidden,
				"the host takes their earned make via host-choice, not guest-choice")
			return
		}

		ctx := r.Context()
		var outcome string
		err := hfRunLocked(ctx, deps, plan.ID, func(tx *hfTx) error {
			var inErr error
			outcome, inErr = hfGuestChoiceInTx(ctx, tx, player.ID, body)
			return inErr
		})
		if err != nil {
			respondHTTPErr(w, r, err)
			return
		}
		broadcastEvent(ctx, deps.Manager, plan.GameID, model.EventFestivityGuestChose, model.FestivityGuestChosePayload{
			PlanID: plan.ID, PlayerID: player.ID,
			Outcome: outcome, Choice: body.Choice,
		})
		broadcastRowState(ctx, deps.Q, deps.Manager, plan.GameID)
		respond(w, http.StatusOK, map[string]any{
			"plan_id": plan.ID, "outcome": outcome, "choice": body.Choice,
		})
	}
}

// hfGuestChoiceInTx is guest-choice's transaction (tx is on it, plan locked): the
// guards, the option's own effect (a rumor, a peer, a break, a take) and the
// recorded outcome commit together. It returns the guest's outcome, "make" or "mar".
func hfGuestChoiceInTx(ctx context.Context, tx *hfTx, playerID int64, body hfGuestChoiceBody) (string, error) {
	plan, state, q := tx.plan, tx.state, tx.deps.Q
	key := strconv.FormatInt(playerID, 10)
	if err := hfRefusePaused(ctx, q, state); err != nil {
		return "", err
	}
	rollID, ok := state.GuestRollIDs[key]
	if !ok {
		return "", httpErr(http.StatusConflict, "call guest-roll with action=roll first")
	}
	if _, already := state.Outcomes[key]; already {
		return "", httpErr(http.StatusConflict, "you have already submitted your choice")
	}
	roll, err := q.GetDiceRollByID(ctx, rollID)
	if err != nil {
		return "", fmt.Errorf("could not load roll: %w", err)
	}
	if roll.Outcome == nil {
		return "", httpErr(http.StatusConflict, "your roll has not resolved yet")
	}
	isMake := *roll.Outcome == makeOutcome
	if msg := hfGuestChoiceError(isMake, body.Choice); msg != "" {
		return "", httpErr(http.StatusBadRequest, msg)
	}

	// "Break yourself" needs a main character to tear: none left (their last peer
	// went mid-plan) is refused with its reason, so the guest picks another mar.
	if !isMake && body.Choice == gamepkg.FestivityMarBreakSelf {
		reason, err := hfBreakSelfRefusal(ctx, q, plan.GameID, playerID)
		if err != nil {
			return "", fmt.Errorf("could not inspect your main character: %w", err)
		}
		if err := hfReasonErr(reason); err != nil {
			return "", err
		}
	}

	// Apply effect.
	if err := hfApplyOption(ctx, tx.deps, plan, &tx.resData, festivityOptionInput{
		ActingPlayerID: playerID, AuthorID: playerID,
		Choice:         body.Choice,
		RumorText:      body.RumorText,
		PeerName:       body.PeerName,
		PeerMarginalia: body.PeerMarginalia,
		AssetID:        body.AssetID,
		DraftID:        body.DraftID,
		MarginaliaID:   body.MarginaliaID,
		IsMake:         isMake,
	}); err != nil {
		return "", httpErr(http.StatusBadRequest, err.Error())
	}

	if state.Outcomes == nil {
		state.Outcomes = map[string]string{}
	}
	if isMake {
		state.Outcomes[key] = gamepkg.FestivityOutcomeMake
		if state.GuestMakes == nil {
			state.GuestMakes = map[string]string{}
		}
		state.GuestMakes[key] = body.Choice
		state.GuestIOUs = append(state.GuestIOUs, playerID)
	} else {
		state.Outcomes[key] = gamepkg.FestivityOutcomeMar
		if state.GuestMars == nil {
			state.GuestMars = map[string]string{}
		}
		state.GuestMars[key] = body.Choice
		hfLog(ctx, tx.deps, plan, model.SeverityDefault, fmt.Sprintf(
			"%s's mar earns %s a make.",
			playerDisplayName(ctx, q, playerID), playerDisplayName(ctx, q, plan.PreparerID)))
	}

	// The choosing guest is the active roller concluding their own
	// roll-and-choice; no active-roll guard is needed for them.
	if err := tx.save(ctx); err != nil {
		return "", fmt.Errorf("could not save guest choice: %w", err)
	}
	return state.Outcomes[key], nil
}

// ResolvingWaitees names every player who must still act for a resolving Host
// Festivity to be windable-down. Precedence:
//
//  1. an open duel challenge blocks on the target alone;
//  2. a roll-and-choice in progress blocks on that guest alone (it must conclude
//     before anything else happens);
//  3. an insisted mar the host hasn't chosen blocks on whoever drives the host's
//     steps (the host, or a Make Demands perform_steps winner) alone: it pauses
//     the event, as a challenge does;
//  4. otherwise the table waits on everyone who still owes an action — guests
//     who haven't chosen and successful guests who haven't inflicted their mar.
//     Earned makes are NOT owed: the host may leave them unclaimed;
//  5. when nothing is outstanding, it waits on whoever may end the event: the
//     Make Demands perform_steps winner if one holds the host's steps (ending
//     is a step, so it goes to the stand-in, as Chronicle Histories' "Wrap the
//     scene" does), otherwise the host.
func (hfHandler) ResolvingWaitees(ctx context.Context, q *dbgen.Queries, plan *dbgen.Plan) (model.RowState, bool) {
	if plan.Status != model.PlanResolving {
		return model.RowState{}, false
	}
	state := gamepkg.LoadFestivityData(plan.ResolutionData)
	if state.PendingChallenge != nil {
		return model.RowState{
			Kind:            model.RowStateAwaitFestivityChallengeResponse,
			ActingPlayerIDs: []int64{state.PendingChallenge.TargetID},
		}, true
	}
	roster, err := hfRoster(ctx, q, plan.GameID)
	if err != nil {
		return model.RowState{}, false
	}
	if roller := state.ActiveRoller(roster); roller != 0 {
		return model.RowState{
			Kind:            model.RowStateAwaitFestivityGuestTurn,
			ActingPlayerIDs: []int64{roller},
		}, true
	}
	stepActor := plan.PreparerID
	if winner := performStepsWinnerShown(ctx, q, plan); winner != 0 {
		stepActor = winner
	}
	// An insisted mar pauses the event until the host has chosen it, so it is the
	// one step owed and names whoever plays the host's part alone: guests can't
	// roll, opt out, insist or challenge meanwhile (hfRefuseMarOwed).
	if state.HostMarsOwed() > 0 {
		return markStandIn(model.RowState{
			Kind:            model.RowStateAwaitFestivityGuestTurn,
			ActingPlayerIDs: []int64{stepActor},
		}, plan, stepActor), true
	}
	// Everyone with an outstanding obligation: unchosen guests, then successful
	// guests still holding a mar to inflict. Earned makes are optional, so they
	// owe nothing.
	waiters := state.PendingGuests(roster)
	for _, id := range state.GuestIOUs {
		if !slices.Contains(waiters, id) {
			waiters = append(waiters, id)
		}
	}
	// Nothing outstanding → whoever acts for the host may now end the event.
	if len(waiters) == 0 {
		waiters = []int64{stepActor}
		return markStandIn(
			model.RowState{Kind: model.RowStateAwaitFestivityGuestTurn, ActingPlayerIDs: waiters},
			plan,
			stepActor,
		), true
	}
	return model.RowState{Kind: model.RowStateAwaitFestivityGuestTurn, ActingPlayerIDs: waiters}, true
}

// ── end-event ────────────────────────────────────────────────────────────────

// hfEndEventHandler resolves the festivity. Ending is a step of the host's, so
// it belongs to whoever acts for the host (requireResolutionActor): the host, or
// a Make Demands perform_steps winner who holds the host's steps — and then the
// host is refused. Gated on EventEndable: every guest has chosen and every
// outstanding mar has been inflicted. Earned makes left untaken lapse (and are
// logged, naming who ended it). Mirrors the tail of CompletePlan (festivity
// can't use the generic path — see CanComplete).
func hfEndEventHandler(deps *PlanDeps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		plan, player, ok := requirePlanForExtraRoute(w, r, deps.Q, model.PlanHostFestivity)
		if !ok {
			return
		}
		ctx := r.Context()
		err := hfRunLocked(ctx, deps, plan.ID, func(tx *hfTx) error {
			return hfEndEventInTx(ctx, tx, player.ID)
		})
		if err != nil {
			respondHTTPErr(w, r, err)
			return
		}
		// Committed: the plan is resolved and announced (the events its helpers made
		// were sent with the commit). If the row-state push below fails, the plan is
		// still resolved and the table sees it on its next fetch.
		broadcastRowState(ctx, deps.Q, deps.Manager, plan.GameID)
		respond(w, http.StatusOK, map[string]any{"plan_id": plan.ID, "result": makeOutcome})
	}
}

// hfEndEventInTx is end-event's transaction (tx is on it, plan locked). The lapsed
// makes, the abandoned peers, the unclaimed drafts that arrive, the saved state and
// the plan's resolution commit together: an end that is refused, or that fails
// halfway, leaves the festivity as it was.
func hfEndEventInTx(ctx context.Context, tx *hfTx, playerID int64) error {
	plan, state, q := tx.plan, tx.state, tx.deps.Q
	if acts, err := actsForPreparer(ctx, q, plan, playerID); err != nil || !acts {
		return lookupErr(ctx, err,
			http.StatusForbidden,
			"only the plan's preparer (or a demand's perform-steps winner) can do this",
		)
	}
	if err := tx.requireResolving("the festivity is already over"); err != nil {
		return err
	}
	if err := hfRefusePaused(ctx, q, state); err != nil {
		return err
	}
	roster, err := hfRoster(ctx, q, plan.GameID)
	if err != nil {
		return fmt.Errorf("could not load roster: %w", err)
	}
	// Mid-roll the event can't end (the roller has no outcome yet), but say so
	// in the roll lock's words like every other host action, not with the
	// end-of-event refusal.
	if err := hfRefuseActiveRoll(state, roster, playerID); err != nil {
		return err
	}
	if !state.EventEndable(roster) {
		return httpErr(http.StatusConflict,
			"the festivity is still in full swing: every guest must choose "+
				"and all mars must be inflicted")
	}

	// Earned makes the host leaves behind lapse here. That is a state change,
	// so it is posted before the plan resolves, like the peers settled below.
	if lapsed := state.RemainingHostMakes(roster); lapsed > 0 {
		plural := "s"
		if lapsed == 1 {
			plural = ""
		}
		// The host's character ends the event; when a Make Demands winner pressed
		// End, the line reads "At bob's demand, alice ended the event" (the makes
		// are still the host's, so the host is who it names).
		hfLog(ctx, tx.deps, plan, model.SeverityDefault, fmt.Sprintf(
			"%s ended the event, leaving %d earned make%s unclaimed.",
			demandActor(ctx, q, plan, plan.PreparerID), lapsed, plural))
	}

	// Settle the two kinds of peer left in the centre before resolving, so
	// both land while the plan (and its action-log row) is still open: a
	// disagreement peer no one took rejoins its owner broken, and a peer
	// introduced at the party whom no one claimed leaves with the player who
	// introduced them — becoming a real asset only now (D7).
	if err := hfBreakAbandonedDisagreementPeers(ctx, tx.deps, plan, state); err != nil {
		return fmt.Errorf("could not settle abandoned peers: %w", err)
	}
	if err := hfSettleUnclaimedCenteredDrafts(ctx, tx.deps, plan, &tx.resData); err != nil {
		return fmt.Errorf("could not settle unclaimed peers: %w", err)
	}
	if err := tx.save(ctx); err != nil {
		return fmt.Errorf("could not save festivity wind-down: %w", err)
	}

	// The festivity always benefits the host, so its result is a make.
	// The announcement renders the festivity's custom "drew to a close" line
	// (via hfHandler.ResolvedDescriptor) in place of "Host Festivity succeeded."
	if err := resolvePlan(ctx, q, tx.deps.Manager, plan, makeOutcome); err != nil {
		return fmt.Errorf("could not end the festivity: %w", err)
	}
	return nil
}
