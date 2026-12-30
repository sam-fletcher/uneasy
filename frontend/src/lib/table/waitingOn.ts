// waitingOn.ts
// Pure derivation of "whose action is the game waiting on?" for the main-event
// phase. Extracted from MainEventView.svelte so it can be unit-tested in
// isolation — this is the exact layer the June 2026 Clandestinely Liaise bug
// lived in (the bar named a bystander instead of the actor).
//
// The function is intentionally free of Svelte runes and component state: every
// input is passed explicitly. The backend's RowState is authoritative for who
// must act — `acting_player_ids` is read directly, with no client-side
// preparer/focus proxy (the proxy is what produced the original bug).

import type { DiceRoll, Plan, RowState } from '#lib/api/index.js';
import { REGISTRY } from '#lib/components/plans/registry.js';
import { activeDemandAgainst } from '#lib/components/plans/shared.js';
import { ownRoll, UNKNOWN_STEP } from '#lib/plans/stepLabel.js';
import { duelBoutLabel } from '#lib/plans/stepLabels/propose_duel.js';
import { FESTIVITY_LABEL } from '#lib/plans/stepLabels/host_festivity.js';
import { BATTLE_COST_LABEL, DELAY_REVEAL_LABEL } from '#lib/plans/stepLabels/make_war.js';

/** A single party the game is waiting on. */
export type Waitee =
	| {
			kind: 'player';
			playerID: number;
			/** Set when this player acts under a Make Demands draw (the server says so,
			 *  `RowState.demanded_player_ids`): the preparer it is demanded from. */
			demandedFrom?: number;
	  }
	| { kind: 'everyone' }
	| { kind: 'label'; text: string };

/** Who the game is waiting on, and for what. `stepLabel` is the step alone, the
 *  open step's heading under its who-line ("Your move", "Waiting on otto"): a
 *  lower-case phrase (the heading capitalises it) that never repeats the plan's
 *  name (the finished steps above already say that, as does the title bar while the
 *  plan is being played). */
export interface WaitingOnState {
	waitees: Waitee[];
	stepLabel?: string;
	/** The asset `stepLabel` ends with, when it names one: the heading sets it in italics. */
	stepAsset?: string;
	/** The screen waits on no one and still has something to say, so its heading is
	 *  drawn with no who-line (the end's "Final standings"). Only a state that means
	 *  this sets it: an empty `waitees` with a label is otherwise a beat with nothing
	 *  to state (a plan whose acting set is momentarily empty), and draws no heading. */
	alone?: boolean;
	/** Set while someone acts under a Make Demands draw: the plan the demand is on and the Make
	 *  Demands winner. The who-line's red hand opens that demand's card (stepHeading.ts). */
	demand?: { planID: number; demanderID: number };
}

/** Everything the main-event derivation reads. All server-authoritative or
 *  already-derived upstream — this function adds no fetches and no guesses. */
export interface MainEventWaitingOnInput {
	/** Authoritative row-state from the server; null briefly during first fetch. */
	rowState: RowState | null;
	/** Active (unresolved) dice roll, or null. Only its `stage` is read here —
	 *  purely for the AwaitDiceRoll step label; the waitees themselves come
	 *  from `rowState.acting_player_ids` like every other kind. */
	activeRoll: DiceRoll | null;
	/** Max assets the focus player may refresh (for the post-scene label). */
	maxRefresh: number;
	/** Every plan in the game. The row state names the plan it is about
	 *  (`plan_id`); that plan says which of its own steps is open (plans/stepLabel.ts).
	 *  Left out, a resolving plan is simply "the next step". */
	plans?: Plan[];
	/** The viewer. Only a dice roll's wording needs it: the actor's move is the
	 *  roll itself, everyone else's is to aid or interfere with it. */
	currentPlayerID?: number | null;
}

const player = (playerID: number, demandedFrom?: number): Waitee =>
	demandedFrom == null ? { kind: 'player', playerID } : { kind: 'player', playerID, demandedFrom };

/** The phrase the row's plan gives for its open step, or null when the plan can't
 *  say (no plan named or loaded, or a moment the plan has no step for). The plan
 *  answers from its own resolution data, so this is the same wherever it is asked:
 *  the page's heading and the plan's card can't disagree, and it is right before the
 *  plan's panel has loaded. */
function planStepLabel(rowState: RowState, plans: Plan[], activeRoll: DiceRoll | null): string | null {
	const plan = plans.find((p) => p.id === rowState.plan_id);
	// A plan that has not started resolving has no step yet: its data is the prepare-time
	// draft, which the labels would read as the open step's.
	if (!plan || plan.status !== 'resolving') return null;
	return (
		REGISTRY[plan.plan_type]?.stepLabel({
			plan,
			plans,
			roll: ownRoll(plan, activeRoll),
			acting: rowState.acting_player_ids ?? [],
		}) ?? null
	);
}

/** The roll step's ask. The actor's move is the roll, and everyone else's is
 *  to aid or interfere. It is "the roll" only while the ACTOR still owes it: to
 *  the actor looking (and still in the acting set), or to anyone, once the actor
 *  is the only one left. An actor who has readied is no longer owed anything, so
 *  what the table waits on is whatever the others owe (aid or interfere), however
 *  the actor reads it. */
const rollStepLabel = (roll: DiceRoll | null, acting: number[], viewerID: number | null): string => {
	switch (roll?.stage) {
		case 'decide_vote':
			return 'call a difficulty vote?';
		case 'voting':
			return 'difficulty vote';
		case 'leverage': {
			const actor = roll.actor_id;
			if (viewerID != null && viewerID === actor && acting.includes(actor)) return 'the roll';
			if (acting.length > 0 && acting.every((id) => id === actor)) return 'the roll';
			return 'aid or interfere';
		}
		default:
			return 'the roll';
	}
};

/**
 * Compute who the main-event phase is waiting on, and the phrase that finishes the open step's heading.
 *
 * The server's RowState kind selects the waitees for every kind, including
 * AwaitDiceRoll (an open dice roll — the backend checks this ahead of every
 * other gate, so it wins the same way the client's roll override used to) and
 * the focus-player kinds (scenes, post-scene). Every kind reads
 * `acting_player_ids` verbatim — the backend has already named the exact
 * decision-maker(s) from persisted state, so there is no client-side
 * preparer/focus/roll-participant proxy left to mis-attribute the wait.
 */
export function mainEventWaitingOn(input: MainEventWaitingOnInput): WaitingOnState {
	const state = mainEventWaitingState(input);
	const { rowState } = input;
	if (!rowState?.demanded_player_ids?.length || rowState.plan_id == null) return state;
	const plan = (input.plans ?? []).find((p) => p.id === rowState.plan_id);
	const demand = plan ? activeDemandAgainst(plan, input.plans ?? []) : null;
	return demand ? { ...state, demand: { planID: plan!.id, demanderID: demand.preparer_id } } : state;
}

function mainEventWaitingState(input: MainEventWaitingOnInput): WaitingOnState {
	const { rowState, activeRoll, maxRefresh } = input;
	const plans = input.plans ?? [];
	const viewerID = input.currentPlayerID ?? null;

	// The server-authoritative acting set. The backend names the exact
	// decision-maker(s) from persisted state for every actor-naming kind —
	// including the generic plan_resolving case (the preparer) — so the bar
	// never guesses or mis-attributes.
	const demanded = rowState?.demanded_player_ids ?? [];
	const demandedFrom = rowState?.demanded_from_id ?? undefined;
	const actingWaitees = (): Waitee[] =>
		(rowState?.acting_player_ids ?? []).map((id) => player(id, demanded.includes(id) ? demandedFrom : undefined));

	switch (rowState?.kind) {
		case 'await_dice_roll':
			return {
				waitees: actingWaitees(),
				stepLabel: rollStepLabel(activeRoll, rowState?.acting_player_ids ?? [], viewerID),
			};
		case 'plan_resolving':
		case 'plan_pending':
			// Resolved by its preparer (named server-side), never the focus
			// player — a delayed plan routinely resolves on a row whose focus is
			// someone else. plan_pending is the brief pre-kickoff/recovery state.
			// The server only knows the plan is resolving; the plan knows which of its
			// own steps is open. UNKNOWN_STEP is for the plans and moments that can't
			// say (a plan not loaded yet, a step the server is about to finish itself).
			return {
				waitees: actingWaitees(),
				stepLabel: planStepLabel(rowState, plans, activeRoll) ?? UNKNOWN_STEP,
			};
		case 'await_demand_counter':
			return { waitees: actingWaitees(), stepLabel: 'the counter-demand' };
		case 'await_demand_draft_pick':
			return { waitees: actingWaitees(), stepLabel: 'draft pick' };
		case 'await_demand_leverage':
			// Control_leverage winner owes the leverage decision on the target
			// plan's open roll. Usually surfaced via the await_dice_roll case
			// above (they're seeded unready on that roll); this is the row-state
			// fallback for the gap before/after the roll itself is open.
			return { waitees: actingWaitees(), stepLabel: 'leverage on the roll' };
		case 'await_demand_retarget':
			// Keep_or_change_target Make Demands winner owes their call on where the
			// target plan is aimed — keeping it is as much a decision as re-aiming it,
			// so the table waits on them either way. On a plan with a roll of its own
			// (Exchange Courtiers, Spread Rumors) it usually surfaces via await_dice_roll
			// above (they're seeded unready on that roll) and this is the fallback. On a
			// Propose Duel or Clandestinely Liaise, which have no such roll, this IS the
			// wait: the plan holds before its first step.
			return { waitees: actingWaitees(), stepLabel: 'keep or change the target' };
		case 'await_plan_reaim':
			// A plan found its prepare-time target gone (destroyed, moved, no longer
			// pending) and holds until the preparer re-aims it — the book's "change
			// the target if the original intent no longer makes sense", forced. The
			// server names the preparer alone: every other route on the plan is
			// refused while it is paused, so nobody else has a move to be waited on.
			return { waitees: actingWaitees(), stepLabel: 'choose a new target' };
		case 'await_festivity_guest_turn':
			return { waitees: actingWaitees(), stepLabel: FESTIVITY_LABEL };
		case 'await_festivity_challenge_response':
			return { waitees: actingWaitees(), stepLabel: 'answer the challenge' };
		case 'await_duel_staking':
			// Both duellists stake simultaneously; the backend filters to whoever
			// still owes a stake (acting_player_ids).
			return { waitees: actingWaitees(), stepLabel: 'stake for the duel' };
		case 'await_duel_bout':
			// The verb survives from the old "alice to declare / to respond" line, which the
			// heading's who-line replaced: the label says which half of the bout is pending.
			return {
				waitees: actingWaitees(),
				stepLabel: duelBoutLabel(
					plans.find((p) => p.id === rowState.plan_id) ??
						plans.find((p) => p.plan_type === 'propose_duel' && p.status === 'resolving'),
					rowState.acting_player_ids ?? [],
				),
			};
		case 'await_take_consent':
			return { waitees: actingWaitees(), stepLabel: 'consent to the take' };
		case 'await_question_answer':
			// The target answers; the actor is named too while they still owe picks of
			// their own, so the plan says which asks are open ("the question and the
			// picks" when both).
			return {
				waitees: actingWaitees(),
				stepLabel: planStepLabel(rowState, plans, activeRoll) ?? 'answer the question',
			};
		case 'liaise_resolving':
			// Collaborative submit phase (secrets / things-we-share /
			// when-will-I-see-you-again). The backend names who still owes a
			// submission, or the preparer once both are in (must advance). The kind
			// spans three phases, so the plan says which; "the liaison" is for when it
			// can't (the plan not loaded yet).
			return {
				waitees: actingWaitees(),
				stepLabel: planStepLabel(rowState, plans, activeRoll) ?? 'the liaison',
			};
		case 'await_courtier_response':
			// Exchange Courtiers target-driven sub-step (offer / messy break / mar
			// choices / peer claims). Blocks on the target, not the preparer. The kind
			// spans three different asks, so the plan says which; "respond to the
			// exchange" is for when it can't (the plan not loaded yet).
			return {
				waitees: actingWaitees(),
				stepLabel: planStepLabel(rowState, plans, activeRoll) ?? 'respond to the exchange',
			};
		case 'await_introductions_marginalia':
			// Marred Make Introductions — a newcomer's marginalia is somebody
			// else's to write, and until they do the peer is still a draft with no
			// asset behind them.
			// Only after the actor has settled every fate (the server names the writers alone
			// then), so there is one ask; the plan's label says it.
			return {
				waitees: actingWaitees(),
				stepLabel: planStepLabel(rowState, plans, activeRoll) ?? 'describe a newcomer',
			};
		case 'await_counter_propaganda':
			// The top interferer was handed a counter-propaganda plan by the
			// preparer's mar: state their message and roll, or decline. It comes
			// after the preparer's other mar steps, so it names the interferer
			// alone — the server builds that set (spCounterWaitees); this just
			// renders it.
			return { waitees: actingWaitees(), stepLabel: 'counter-propaganda' };
		case 'await_chronicle_choices':
			// Marred Chronicle Histories — every present player owes one choice.
			return { waitees: actingWaitees(), stepLabel: 'everyone chooses' };
		case 'await_late_arrival':
			// A newcomer Make Introductions delayed has reached their row: their player finishes them.
			return {
				waitees: actingWaitees(),
				stepLabel: `describe ${rowState.late_arrival?.name ?? 'a newcomer'}`,
				stepAsset: rowState.late_arrival?.name,
			};
		case 'await_delay_reveal': {
			// Both plans (Make War, Clandestinely Liaise) reveal the same way, so one
			// phrase does. The title bar says "Prepare" here, not the plan's name.
			return { waitees: actingWaitees(), stepLabel: DELAY_REVEAL_LABEL };
		}
		case 'await_battle_cost':
			return { waitees: actingWaitees(), stepLabel: BATTLE_COST_LABEL };
		case 'await_surrender_claim':
			return { waitees: actingWaitees(), stepLabel: 'take the spoils of war' };
		case 'await_endgame_vote':
			// Row 7's advance is paused while the whole table votes on how the
			// game ends; the backend names every seated player who still owes a
			// vote. Nothing shortens this wait — no facilitator override, no
			// timeout, no skip (adr/FACILITATOR_POWERS_AUDIT.md) — so naming the
			// stragglers here is the entire pressure mechanism, alongside the
			// notification system.
			return { waitees: actingWaitees(), stepLabel: 'how will the game end?' };
		case 'await_main_character_choice':
			// One or more players lost their main character; each must choose a
			// replacement before play resumes. The backend names them all.
			return { waitees: actingWaitees(), stepLabel: 'choose a new main character' };
		case 'finale_row_complete':
			// Row 13's plans are all resolved and an Explosive Finale gives that
			// row no turns, so the row is over and nobody is being waited on. The
			// server ends the row itself off this kind, which makes it a beat the
			// bar should stay silent through rather than name anyone.
			return { waitees: [] };
		case 'scene_active':
			return { waitees: actingWaitees(), stepLabel: 'the scene' };
		case 'scene_setting':
			return { waitees: actingWaitees(), stepLabel: 'set the scene' };
		case 'post_scene_action': {
			return {
				waitees: actingWaitees(),
				stepLabel: `prepare a plan, or refresh ${maxRefresh} asset${maxRefresh === 1 ? '' : 's'}`,
			};
		}
	}
	return { waitees: [] };
}

// ── Shake-Up ─────────────────────────────────────────────────────────────────
// Both steps are strictly sequential turn order (reverse rank — lowest status
// first), so exactly one party is ever named: never "everyone", unlike the
// old self-reported-roll skeleton this replaced.

/** Everything the shake-up derivation reads, all server-authoritative. */
export interface ShakeUpWaitingOnInput {
	/** game.shake_up_step: 1 (rolling), 2 (spending), or null before it's set. */
	step: number | null;
	/** Step 1: the player whose turn it is to roll this category
	 *  (GetShakeUp's current_roller_id), or null once everyone has rolled. */
	currentRollerID: number | null;
	/** Step 2: the open spend, if any. While reactors are still pending
	 *  (ruling 5), the table waits on THEM, not the spender; once every
	 *  reactor has adjusted or passed, the wait shifts to the spender's
	 *  commit. */
	openSpend: {
		spend: { player_id: number };
		/** Other token-holding players who haven't yet adjusted or passed
		 *  (GetShakeUp's open_spend.pending_reactor_ids). */
		pendingReactorIDs: number[];
		/** GetShakeUp's open_spend.commit_ready. */
		commitReady: boolean;
	} | null;
	/** Step 2: whose turn it is to announce a spend (reverse-rank order,
	 *  GetShakeUp's current_actor), or null when no one holds tokens. */
	currentActor: number | null;
}

/** Compute who the shake-up phase is waiting on, and the phrase that finishes the open step's heading. */
export function shakeUpWaitingOn(input: ShakeUpWaitingOnInput): WaitingOnState {
	const { step, currentRollerID, openSpend, currentActor } = input;
	if (step === 1) {
		if (currentRollerID == null) return { waitees: [] };
		return { waitees: [player(currentRollerID)], stepLabel: 'roll for tokens' };
	}
	if (step === 2) {
		if (openSpend) {
			if (!openSpend.commitReady) {
				return { waitees: openSpend.pendingReactorIDs.map((id) => player(id)), stepLabel: 'react to the choice' };
			}
			return { waitees: [player(openSpend.spend.player_id)], stepLabel: 'pay or abandon the choice' };
		}
		if (currentActor != null) {
			return { waitees: [player(currentActor)], stepLabel: 'spend a token' };
		}
		return { waitees: [] };
	}
	return { waitees: [] };
}
