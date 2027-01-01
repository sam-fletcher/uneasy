package model

// RowStateKind is the discriminator for RowState — the single field that
// names the row's current "step" in the rulebook sense (steps 1–8) plus the
// pre-step gates (an open dice roll, war battle costs, Make War delay
// reveal, open surrender claims) that pause normal step progression.
//
// The eight rulebook steps collapse to fewer kinds because some steps don't
// need their own UI surface:
//
//   - Step 1 (pay battle costs):       AwaitBattleCost
//   - Step 2 (resolve pending plan):   PlanResolving / PlanPending
//     (sub-phase overrides: AwaitDemandCounter, AwaitDemandDraftPick,
//     AwaitFestivityGuestTurn,
//     AwaitFestivityChallengeResponse,
//     AwaitDuelStaking, AwaitDuelBout)
//   - Step 3 (set scene):              SceneSetting
//   - Step 4 (roleplay scene):         SceneActive
//   - Step 5 (prepare plan / refresh): PostSceneAction
//   - Step 6 (pass focus):             handled server-side; never a UI state
//   - Step 7 (repeat if plans remain): folded into PlanPending on the new focus
//   - Step 8 (advance row):            handled server-side; never a UI state
//
// Plus the cross-cutting gates that interrupt the normal flow:
//
//   - Open interactive dice roll:      AwaitDiceRoll          (top of the chain)
//   - Endgame vote open:               AwaitEndgameVote       (the row 7 → 8 gap)
//   - Open delay-reveal plan:          AwaitDelayReveal       (Make War, Clandestinely Liaise)
//   - Open surrender claim:            AwaitSurrenderClaim
//   - Delayed newcomer due:            AwaitLateArrival       (as the row opens)
//
// And the catch-all for phases other than main_event:
//
//   - Anything outside main_event:     PhaseNotMainEvent
type RowStateKind string

const (
	// RowStatePhaseNotMainEvent is returned for any phase other than
	// main_event. Row-steps don't exist in lobby/prologue/shake_up/ended.
	RowStatePhaseNotMainEvent RowStateKind = "phase_not_main_event"

	// RowStateAwaitDiceRoll — an interactive dice roll (a Shake-Up roll is a
	// separate mechanic and never reaches here) is open. It blocks everything
	// else in the row — war-conflict gates, plan resolution, scene turns —
	// until it resolves, codifying the client-side override that has always
	// taken precedence over the row state in the WaitingOnBar. ActingPlayerIDs
	// names whoever the roll's current stage blocks on: the actor
	// (decide_vote), players who haven't yet cast a difficulty vote (voting),
	// or participants who aren't ready (leverage). RollID names the roll.
	RowStateAwaitDiceRoll RowStateKind = "await_dice_roll"

	// RowStateAwaitEndgameVote — the table is voting on how the game ends
	// (adr/ENDGAME_VOTE_AND_FINALE_PLAN.md). The vote is pinned to the row 7 → 8
	// boundary and lives in the gap *inside* that advance: row 7 is over, row 8
	// has not begun, and the advance itself is what is paused — so current_row is
	// still 7 for the whole duration. It is not a mid-row gate.
	//
	// Driven by games.ending_vote_open rather than current_row, because
	// current_row cannot distinguish "row 7 is finished and the advance is
	// blocked" from "row 7 is in progress". Sits directly below AwaitDiceRoll and
	// above everything else: safe at the top precisely because the flag can only
	// be set once every other row-advance block is clear (no resolving or pending
	// plan, no open delay reveal, no outstanding battle cost, no open surrender
	// claim), so nothing can be in flight underneath it.
	//
	// ActingPlayerIDs names every seated player who has not yet voted. Every
	// player must vote — there is no facilitator override, no timeout and no
	// skip; a non-responder stalls the game, which is a social problem, not a
	// software one (adr/FACILITATOR_POWERS_AUDIT.md). The tie-break is an
	// automatic rule inside the tally, not an action anyone takes.
	RowStateAwaitEndgameVote RowStateKind = "await_endgame_vote"

	// RowStateAwaitSurrenderClaim — a surrender claim from a Make War
	// payment is still open. The claimant must take an asset from the
	// surrendering player before the row can advance. Blocks everything.
	RowStateAwaitSurrenderClaim RowStateKind = "await_surrender_claim"

	// RowStateAwaitMainCharacterChoice — at least one player has lost their
	// main character (it was taken, traded, or destroyed) and has no main
	// character anymore. Every player must always have exactly one, so the
	// table pauses until each such player picks a replacement: promoting an
	// existing peer, or — when they have no peers left — conscripting a brand
	// new one (at the cost of all their assets becoming leveraged). Sits below
	// the active plan-resolution gates (an in-progress resolution that caused
	// the loss finishes first) but above the focus-turn states. ActingPlayerIDs
	// names every player who still owes a choice. Derived, not stored: a player
	// owes a choice exactly when they have no non-destroyed main character.
	RowStateAwaitMainCharacterChoice RowStateKind = "await_main_character_choice"

	// RowStateAwaitBattleCost — at least one war participant owes a battle
	// cost on the current row. Per the rulebook this is step 1 of every
	// row with an active war; the server treats it as a gate on row
	// advance rather than a strict serial step, matching current handler
	// behaviour.
	RowStateAwaitBattleCost RowStateKind = "await_battle_cost"

	// RowStateAwaitLateArrival — a newcomer Make Introductions' mar delayed is due on
	// this row and their player has not finished them. It holds the row as it opens,
	// before any plan or turn on it, and takes no turn (RULINGS, Make Introductions).
	// LateArrival says who; ActingPlayerIDs names their player alone. Several due on
	// one row are settled one at a time.
	RowStateAwaitLateArrival RowStateKind = "await_late_arrival"

	// RowStateAwaitDelayReveal — a plan whose landing row is decided by a
	// simultaneous reveal has been prepared, and the reveal is still open.
	// All participants must submit a hidden die before the plan's row is
	// fixed and it enters the normal pending/resolving flow.
	//
	// Today this covers Make War and Clandestinely Liaise. The kind is
	// shared because the row-blocking semantics are identical; the client
	// dispatches to a plan-type-specific panel via RowState.PlanID.
	RowStateAwaitDelayReveal RowStateKind = "await_delay_reveal"

	// RowStatePlanResolving — a plan is currently in 'resolving' status.
	// Step 2, active.
	RowStatePlanResolving RowStateKind = "plan_resolving"

	// RowStateAwaitDemandCounter — a Make Demands plan is resolving, its
	// dice roll came up 'mar', and the target of the demand has not yet
	// placed (or deferred) their free counter-demand. The table is blocked
	// on the target's decision, who is typically *not* the focus player.
	// Narrower than PlanResolving so the WaitingOnBar can name the actual
	// waitee instead of mis-attributing the wait to the focus player.
	RowStateAwaitDemandCounter RowStateKind = "await_demand_counter"

	// RowStateAwaitDemandDraftPick — a made Make Demands plan is in the
	// alternating draft of demand options (control_leverage,
	// keep_or_change_target, keep_assets, perform_steps). Demander and
	// target-plan preparer alternate; ActingPlayerIDs names whoever owes
	// the next pick. Half of every draft blocks on a non-focus player.
	RowStateAwaitDemandDraftPick RowStateKind = "await_demand_draft_pick"

	// RowStateAwaitDemandLeverage — a plan targeted by a made Make Demands is
	// resolving, and the demand's control_leverage winner (someone other than
	// the target plan's preparer) still owes their leverage decision on the
	// still-open roll. They alone choose how many of the preparer's assets are
	// leveraged onto the roll — including none, to guarantee failure — so the
	// roll is held open until they finalize. ActingPlayerIDs names that winner,
	// who is typically not the focus player. Narrower than PlanResolving so the
	// WaitingOnBar names the actual decision-maker, not the preparer. The
	// pre-roll mirror of the post-roll perform_steps handoff.
	RowStateAwaitDemandLeverage RowStateKind = "await_demand_leverage"

	// RowStateAwaitDemandRetarget — the keep_or_change_target twin of
	// AwaitDemandLeverage. A plan targeted by a made Make Demands is resolving,
	// and the demand's keep_or_change_target winner (someone other than the
	// target plan's preparer) still owes their call on where the plan is aimed:
	// keep it where it is, or re-aim it. Both are real choices the rules give
	// them, and a kept target looks exactly like an untouched one — so the roll
	// is held open until they say which, and the option's clarification expects
	// a bargaining beat ("can of course bargain with the other player(s)"),
	// which needs the table to be visibly waiting on someone.
	//
	// ActingPlayerIDs names that winner, who is typically not the focus player.
	// Like AwaitDemandLeverage this is a fallback: while the roll is open the
	// top-of-chain AwaitDiceRoll gate usually wins, and the winner is seeded
	// unready so they land in that roll's acting set too.
	RowStateAwaitDemandRetarget RowStateKind = "await_demand_retarget"

	// RowStateAwaitFestivityGuestTurn — a Host Festivity plan is in the
	// 'socializing' phase and waiting on the next guest (in lowest-esteem-
	// first order, host goes last) to roll or opt out. ActingPlayerIDs names
	// that guest — typically not the focus player.
	RowStateAwaitFestivityGuestTurn RowStateKind = "await_festivity_guest_turn"

	// RowStateAwaitFestivityChallengeResponse — a Host Festivity plan has
	// an open duel challenge; all other festivity actions pause until the
	// challenged guest accepts or declines. ActingPlayerIDs names the
	// challenge target.
	RowStateAwaitFestivityChallengeResponse RowStateKind = "await_festivity_challenge_response"

	// RowStateAwaitDuelStaking — a Propose Duel is in 'setup' or 'staking'
	// phase: both duellists simultaneously submit stake counts (setup), then
	// the specific assets (staking). ActingPlayerIDs holds the duellists who
	// still owe a submission (preparer + target_player_id minus those already
	// in), filtered server-side.
	RowStateAwaitDuelStaking RowStateKind = "await_duel_staking"

	// RowStateAwaitDuelBout — a Propose Duel is in 'bouts' phase. The
	// initiative-holder declares; the responder responds. ActingPlayerIDs
	// names whichever side owes the next action: if a bout has been
	// declared and is unresolved, the responder; otherwise the declarer
	// (= InitiativePlayerID).
	RowStateAwaitDuelBout RowStateKind = "await_duel_bout"

	// RowStateAwaitTakeConsent — a Spread Rumors "take asset" choice is
	// waiting for the victim (the player who would lose the asset) to agree
	// or disagree. The aggressor's picks are not yet committed; nothing else
	// may happen until the victim responds. ActingPlayerIDs names the victim.
	RowStateAwaitTakeConsent RowStateKind = "await_take_consent"

	// RowStateAwaitQuestionAnswer — a Seek Answers "ask a player a question"
	// pick is waiting for the target to answer (or veto). Nothing else may
	// happen until they respond. ActingPlayerIDs names the target.
	RowStateAwaitQuestionAnswer RowStateKind = "await_question_answer"

	// RowStateLiaiseResolving — a Clandestinely Liaise plan is resolving and a
	// collaborative submit phase blocks on the participants, not the focus
	// player (who is often not even a participant). ActingPlayerIDs names the
	// participants who still owe a submission (or the preparer once both are in,
	// who must advance). The preparer-only phases (together_at_last, done) do
	// NOT use this kind — they ride the generic plan_resolving case, which names
	// the resolving plan's preparer.
	RowStateLiaiseResolving RowStateKind = "liaise_resolving"

	// RowStateAwaitCourtierResponse — an Exchange Courtiers plan is resolving
	// inside a target-driven sub-step (fair-trade offer, messy break, mar
	// choices, or peer claims). ActingPlayerIDs names the target player, who is
	// not the preparer (the normal resolver) and not the focus player.
	RowStateAwaitCourtierResponse RowStateKind = "await_courtier_response"

	// RowStateAwaitPlanReAim — a resolving plan found that the asset, player or
	// plan it was aimed at at preparation no longer stands (destroyed, moved, no
	// longer pending), and holds until its preparer names a new aim. The book
	// (p.12) lets a plan's target change at resolution when the original intent
	// no longer makes sense; here the change is forced. ActingPlayerIDs names the
	// preparer, plus anyone else the plan's own waiting-on would have named.
	// Shared by Exchange Courtiers, Spread Rumors and Make Demands.
	RowStateAwaitPlanReAim RowStateKind = "await_plan_reaim"

	// RowStateAwaitIntroductionsMarginalia — a marred Make Introductions plan
	// is waiting on another player to write a newcomer's marginalia: the
	// receiving player of an "other_retinue" peer, or the assigned author of a
	// "broken_arrival" one. The peer is still a draft until they write, so no
	// asset exists and the plan cannot complete. ActingPlayerIDs names every
	// player who still owes one — none of them the preparer.
	RowStateAwaitIntroductionsMarginalia RowStateKind = "await_introductions_marginalia"

	// RowStateAwaitChronicleChoices — a marred Chronicle Histories plan is
	// resolving and every player present when the mar scene began must each
	// submit one option. ActingPlayerIDs names those who still owe a choice.
	RowStateAwaitChronicleChoices RowStateKind = "await_chronicle_choices"

	// RowStateAwaitCounterPropaganda — a counter-propaganda plan (Spread
	// Propaganda mar option d) is waiting on its preparer, the top interferer: state
	// their message and open the roll, or decline. ActingPlayerIDs is the
	// interferer plus, while the parent plan still owes a step (a peer to give, an
	// asset to break), whoever performs it — everyone who can act is named.
	RowStateAwaitCounterPropaganda RowStateKind = "await_counter_propaganda"

	// RowStatePlanPending — a plan is in 'pending' status on the current
	// row and ready to be resolved. Step 2, queued.
	RowStatePlanPending RowStateKind = "plan_pending"

	// RowStateFinaleRowComplete — row 13 under an Explosive Finale, with every
	// plan on it resolved. That mode gives row 13 no turns and no scenes
	// (adr/ENDGAME_VOTE_AND_FINALE_PLAN.md §5), so the three turn-scene kinds
	// below are never reached there: when no plans remain, the row is simply
	// over. Nobody is named — there is nothing left for anyone to do.
	//
	// Transient by design: broadcastRowState reads this kind and advances the
	// row, which lands in the Shake-Up. A client only ever sees it if that
	// advance was itself blocked or failed.
	RowStateFinaleRowComplete RowStateKind = "finale_row_complete"

	// RowStateSceneActive — the focus player's turn-scene is in progress
	// (started, not yet ended). Step 4.
	RowStateSceneActive RowStateKind = "scene_active"

	// RowStatePostSceneAction — the focus player has ended their
	// turn-scene and must now prepare a plan or refresh assets before
	// focus passes. Step 5.
	RowStatePostSceneAction RowStateKind = "post_scene_action"

	// RowStateSceneSetting — default in-row state. The focus player needs
	// to set their turn-scene. Step 3.
	RowStateSceneSetting RowStateKind = "scene_setting"
)

// TitleStep is which step of the row the table's title names. The words are the
// client's (frontend/src/lib/table/tableTitle.ts).
type TitleStep string

const (
	// TitleStepPlan is everything inside a plan's resolution, its own scenes and
	// rolls included: the title is the plan's name.
	TitleStepPlan TitleStep = "plan"
	// TitleStepWar is a cost of battle owed, a peace offer voted on there
	// included, or spoils being taken after a surrender.
	TitleStepWar TitleStep = "war"
	// TitleStepArrival is a delayed newcomer's arrival holding the row.
	TitleStepArrival TitleStep = "arrival"
	// TitleStepScene is the row's scene being set or played, a plan's follow
	// scene included.
	TitleStepScene TitleStep = "scene"
	// TitleStepPrepare is the step after the scene: preparing a plan or
	// refreshing, a delay reveal included.
	TitleStepPrepare TitleStep = "prepare"
	// TitleStepMainCharacter is a replacement main character owed.
	TitleStepMainCharacter TitleStep = "main_character"
	// TitleStepEndingVote is the vote before row 8.
	TitleStepEndingVote TitleStep = "ending_vote"
	// TitleStepRowOver is a row with nothing left to do, which the server moves
	// on from by itself: the title is the bare row.
	TitleStepRowOver TitleStep = "row_over"
)

// RowState is the single source of truth for "which step of the row are we
// in?" — computed server-side from the persisted state of games, plans,
// scenes, wars, and reveals. Carried in every main-event game-state snapshot
// and broadcast as EventRowStateChanged when it transitions.
//
// Kind is always set. The other fields are populated only for the kinds
// that need them, as documented per-field.
type RowState struct {
	Kind RowStateKind `json:"kind"`

	// PlanID is the relevant plan for: PlanResolving, PlanPending,
	// AwaitDelayReveal, AwaitDemandCounter, AwaitDemandDraftPick,
	// AwaitDemandLeverage, AwaitDemandRetarget, AwaitPlanReAim, AwaitFestivityGuestTurn,
	// AwaitFestivityChallengeResponse, AwaitDuelStaking, AwaitDuelBout. Nil
	// otherwise.
	PlanID *int64 `json:"plan_id,omitempty"`

	// VotePlanType is the type of the plan named by PlanID, set with AwaitDelayReveal
	// and no other kind. A client reads what that plan's vote draws (a Make War's
	// sides, the panel) before it opens the step, including when the plan was
	// declared while it was away and so is not yet among its plans.
	VotePlanType *PlanType `json:"vote_plan_type,omitempty"`

	// SceneID is the focus player's active scene id for: SceneActive. This
	// covers both a blank-row turn-scene and the follow-scene set after a
	// plan resolves (when two plans share a row, the focus player roleplays
	// the resolved plan's follow-scene before the next plan resolves). Nil
	// for all other kinds.
	SceneID *int64 `json:"scene_id,omitempty"`

	// WarID is the war that owes battle costs for: AwaitBattleCost. If
	// multiple wars owe costs on the same row, this is one of them
	// (clients fetch full war state separately to render specifics).
	WarID *int64 `json:"war_id,omitempty"`

	// ClaimID is the open surrender claim for: AwaitSurrenderClaim.
	ClaimID *int64 `json:"claim_id,omitempty"`

	// LateArrival is the newcomer the row is held on, for: AwaitLateArrival. The whole
	// of what the step draws, so that a client needs no second read to show it.
	LateArrival *RowLateArrival `json:"late_arrival,omitempty"`

	// RollID is the open interactive roll for: AwaitDiceRoll.
	RollID *int64 `json:"roll_id,omitempty"`

	// ActingPlayerIDs names the full set of players whose action the table is
	// blocked on. The single, authoritative home for "who must act" — set
	// server-side for every actor-naming kind, including the generic
	// PlanResolving / PlanPending case (where it holds the resolving plan's
	// preparer, who owns the resolution), the single-actor sub-phase gates
	// (AwaitDemandCounter, AwaitDemandDraftPick, AwaitFestivityGuestTurn,
	// AwaitFestivityChallengeResponse, AwaitDuelBout, AwaitTakeConsent,
	// AwaitQuestionAnswer, AwaitCourtierResponse — each a one-element slice),
	// the multi-actor gates (LiaiseResolving submit phases,
	// AwaitChronicleChoices, AwaitDuelStaking), AwaitDiceRoll (the roll's
	// current-stage actor set), AwaitDelayReveal (participants who still owe a
	// hidden die), AwaitEndgameVote (players who still owe an ending-mode vote),
	// AwaitBattleCost / AwaitSurrenderClaim (the union of
	// outstanding payers / open claimants across every war), and the
	// focus-player kinds (SceneSetting, SceneActive, PostSceneAction).
	//
	// Computed from persisted state (resolution_data, rankings, reveals), so the
	// WaitingOnBar reflects exactly who still owes an action — never the focus
	// player (who, for a delayed plan, is often not even a participant) and never
	// a stale client guess. The frontend reads it directly; there is no
	// client-side preparer/focus proxy. Nil only for kinds with no actor to name.
	ActingPlayerIDs []int64 `json:"acting_player_ids,omitempty"`

	// DemandedPlayerIDs is the part of ActingPlayerIDs acting under a Make Demands
	// draw: a stand-in doing the preparer's steps (in the preparer's seat, not one of
	// their own) or the Make Demands winner who still owes the demand's target or leverage choice.
	// DemandedFromID is that plan's preparer, whom the who-line says it is demanded
	// from. Both are set where the substitution is made (markStandIn in
	// handler/demands.go, the choosers in planResolvingGate and diceRollGate), never
	// inferred from the acting list: a player can hold two seats, one of them the
	// preparer's. Absent when nobody acts under a demand, so a client that predates
	// them draws the who-line it always did.
	DemandedPlayerIDs []int64 `json:"demanded_player_ids,omitempty"`
	DemandedFromID    *int64  `json:"demanded_from_id,omitempty"`

	// SceneTurn is set with SceneActive on a turn scene: what the scene's screens
	// draw their buttons from, decided by the same read as ActingPlayerIDs.
	SceneTurn *SceneTurn `json:"scene_turn,omitempty"`

	// SceneMarks is set with SceneTurn, for the reminder check only.
	SceneMarks *SceneMarks `json:"-"`

	// TitleStep is the step of the row the table's title names ("Row 6 · Scene",
	// "Row 6 · Prepare"). Set on every main-event state. Decided once, server-side,
	// from the Kind the gates chose (setRowTitle in handler/table_title.go), so the
	// table's title bar and the profile list read one answer and cannot disagree.
	TitleStep TitleStep `json:"title_step,omitempty"`

	// TitlePlanType is the plan the title names, with TitleStepPlan and no other
	// step. TitleOuterPlanType is the plan that one is resolving inside ("Row 6 ·
	// Festivity · Duel"), nil when it is inside none.
	TitlePlanType      *PlanType `json:"title_plan_type,omitempty"`
	TitleOuterPlanType *PlanType `json:"title_outer_plan_type,omitempty"`

	// MainCharacterSwapOpen is whether a player who already has a main character
	// may replace it now: true only in a turn's scene and the plan step after it.
	// Decided once, server-side, from the allowlist in handler/assets_main_character.go,
	// so the retinue reads the server's answer and keeps no list of its own.
	// Absent (false) on a state the allowlist does not name, so a state added
	// later starts closed. Does not govern the forced replacement, which has no
	// main character to break.
	MainCharacterSwapOpen bool `json:"main_character_swap_open,omitempty"`

	// PlanEligibility is what the focus player may prepare, for: PostSceneAction.
	// The whole of what the plan rows draw, so that a client needs no second read
	// to show them. Set only on a row state sent to a client (fillPlanEligibility
	// in handler/plans.go), and absent when that read failed: the client then asks
	// GET /plan-eligibility.
	PlanEligibility *PlanEligibility `json:"plan_eligibility,omitempty"`
}

// PlanEligibility is which plan types one player may prepare now, and why not the
// rest. Public: it is worked out from plans, tokens and ranks, which every player sees.
type PlanEligibility struct {
	// PlayerID is whose answers these are: the focus player's.
	PlayerID   int64            `json:"player_id"`
	Eligible   []EligiblePlan   `json:"eligible"`
	Ineligible []IneligiblePlan `json:"ineligible"`
}

// EligiblePlan is a plan type the player may prepare.
type EligiblePlan struct {
	PlanType  PlanType        `json:"plan_type"`
	Category  RankingCategory `json:"category"`
	Delay     int16           `json:"delay"`
	TargetRow int16           `json:"target_row"`
	// FinaleBonus marks a tile whose preparation would spend the
	// player's one Explosive Finale plan — TargetRow already reads 13.
	// Make War / Clandestinely Liaise are never marked: they report
	// target_row -1 and whether they overflow is the reveal's business.
	FinaleBonus bool `json:"finale_bonus"`
	// RankMark is what preparing this plan does to the player's rank on
	// its track at the NEXT ranking update: "up" (RankShift places),
	// "down" (RankShift places, even so), "hold" (stops a fall they'd
	// otherwise take), or "" for nothing worth marking. Empty once no
	// update is ahead. See handler/ranking_projection.go.
	RankMark  string `json:"rank_mark"`
	RankShift int16  `json:"rank_shift"`
}

// IneligiblePlan is a plan type the player may not prepare.
type IneligiblePlan struct {
	PlanType PlanType        `json:"plan_type"`
	Category RankingCategory `json:"category"`
	// Code is what the client words (ineligibleCode in handler/eligibility.go);
	// Reason is the developer sentence, for logs and direct API callers.
	Code   string `json:"code"`
	Reason string `json:"reason"`
}

// RowLateArrival is a delayed newcomer whose row has come. PlayerID is whose
// newcomer they are, who writes them. OriginPlanID is the introduction they were
// delayed on, whose Make Demands may give them to someone else.
type RowLateArrival struct {
	ID           int64  `json:"id"`
	Name         string `json:"name"`
	PlayerID     int64  `json:"player_id"`
	OriginPlanID int64  `json:"origin_plan_id"`
}

// SceneTurn is where a turn scene in play stands (DECISIONS, "Who the scene
// waits on"). The lists are players other than the scene's owner, never nil.
type SceneTurn struct {
	// Cast is those with a character in the scene.
	Cast []int64 `json:"cast"`
	// CharacterFree is whether a character in the scene is still nobody's.
	CharacterFree bool `json:"character_free"`
	// NothingToAdd is the players of the cast who have pressed that.
	NothingToAdd []int64 `json:"nothing_to_add"`
	// SittingOut is those without a character who have pressed "Sit this one
	// out", while one is free.
	SittingOut []int64 `json:"sitting_out"`
	// EveryoneDone is that all of the cast have nothing to add and nobody still
	// owes an answer on a free character: ending the scene is then the owner's
	// next move.
	EveryoneDone bool `json:"everyone_done"`
	// NobodyPlaying is that a character is free and every player without one has
	// sat out: its card then says "Nobody is playing them".
	NobodyPlaying bool `json:"nobody_playing"`
}

// SceneMarks is what the reminder check compares a scene wait with.
type SceneMarks struct {
	SceneID int64
	// Spoke is each player's last in-character post in the scene, 0 for none.
	Spoke map[int64]int64
	// Opening is whether a wait first seen now began with the scene.
	Opening map[int64]bool
}

// RowStateChangedPayload is the payload for EventRowStateChanged.
type RowStateChangedPayload struct {
	RowState RowState `json:"row_state"`
}
