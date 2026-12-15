// handOff.ts — lands the two halves of a step's hand-over in one frame.
//
// A step hands over in two socket messages: a content event takes something off the screen
// (`scene.ended`, `plan.resolved`, …) and `row_state.changed` brings what comes next, after the
// server's database work in between. Applied as they arrive, the table shows the half of it: the
// heading over nothing, the heading's words turning to "The next step" and then again, the next
// player's preparation step before their scene setup. In production that work is 0.1–1.7s (about
// 25ms per database round trip), so it is seen, not a flicker.
//
// So a message that takes the step on screen away is held, with every message after it, until the
// row state arrives; then they are all applied in one go, in order, and Svelte draws once. Nothing
// is changed on the wire. While they are held the screen is exactly what it was, so a held panel
// can show nothing the viewer could not already see. Chat and presence pass straight through: they
// never change the step, and another player's words should not wait on it.
//
// An HTTP read can take the step away too, and the socket and the requests are separate
// connections: a read sent after a tap can answer before `plan.resolved` has even arrived. So the
// reads of the plans, the scene and the wars come through here as well (`read`), and one that would
// draw another step than the row state on screen speaks for waits in the same queue.
//
// Pure (no Svelte, no DOM; timers are passed in) so the order of things is unit-tested.

import type { Plan, RowState, WarStateResponse } from '#lib/api/index.js';
import { activeResolvingPlan } from '#lib/plans/resolutionData/host_festivity.js';
import { EventTypes, type WSMessage } from './ws.js';

/** The longest a message or a read is held for a row state that has not come (a server error, a
 *  lost message, a socket that is down), after which it is applied anyway: the screen must never
 *  stay stale for good. Well over the longest hand-off measured with production-like database
 *  latency (1.7s: a turn's end that advances the row and updates the rankings). It adds next to
 *  nothing to the wait of the player who acted: the server queues the row state before it answers
 *  their request. The answer can still arrive first (the socket has its own writer), and then their
 *  button is live on the old step until the row state lands: a second tap is refused by the server,
 *  and its error goes with the card. */
export const HAND_OFF_MAX_MS = 3000;

/** What the page is showing, as far as telling whether a write takes it away. */
export interface HandOffView {
	/** `game.phase`. Only the Main Event hands over by row state. */
	phase: string | null;
	/** The row state the screen is drawn from. */
	rowState: RowState | null;
	/** The turn scene on screen (a plan's own scene draws no step of its own). */
	turnSceneID: number | null;
	plans: Plan[];
	/** Which of two resolving plans is drawn can depend on who is looking. */
	viewerID: number | null;
}

/** A read's answer on its way to the page: what it would draw the step from, and the write. A read
 *  of the plans gives `plans` (the whole list as it would be), one of the scene `turnSceneID`, and
 *  one that finds a war over with nothing left to take, `endsWar`: that war as the screen has it. */
export interface StepRead {
	plans?: Plan[];
	turnSceneID?: number | null;
	endsWar?: Pick<WarStateResponse, 'war_id' | 'open_claims'>;
	apply: () => void;
}

/** A plan's card, a turn scene, and what holds the row for a war (the war's cost of battle, or a
 *  claim on a side that surrendered), or which of them is named. */
interface Step {
	card: number | null;
	turnSceneID: number | null;
	war: number | null;
	claim: number | null;
}

/** Whether the row state speaks of any of them. */
function names(rowState: RowState | null | undefined, step: Step): boolean {
	return (
		(step.card != null && rowState?.plan_id === step.card) ||
		(step.turnSceneID != null && rowState?.scene_id === step.turnSceneID) ||
		(step.war != null && rowState?.war_id === step.war) ||
		(step.claim != null && rowState?.claim_id === step.claim)
	);
}

/** What `read` would take off the screen before the row state has said what replaces it, or null
 *  when it can be applied now. Something new that the row state on screen already names (a duel
 *  inside a festivity, read after the row state came) has nothing to wait for. */
function leftBy(read: StepRead, view: HandOffView): Step | null {
	if (view.phase !== 'main_event') return null;
	const cardOf = (plans: Plan[]) => activeResolvingPlan(plans, view.viewerID)?.id ?? null;
	const card = cardOf(view.plans);
	const nextCard = read.plans ? cardOf(read.plans) : card;
	const scene = view.turnSceneID;
	const nextScene = read.turnSceneID === undefined ? scene : read.turnSceneID;
	// A war's panel is the whole step only while the row is held for that war.
	const over = read.endsWar;
	const war = over && view.rowState?.war_id === over.war_id ? over.war_id : null;
	const claim = over?.open_claims.find((c) => c.id === view.rowState?.claim_id)?.id ?? null;
	if (card === nextCard && scene === nextScene && war === null && claim === null) return null;
	const arriving = {
		card: card === nextCard ? null : nextCard,
		turnSceneID: scene === nextScene ? null : nextScene,
		war: null,
		claim: null,
	};
	if (names(view.rowState, arriving)) return null;
	return { card: card === nextCard ? null : card, turnSceneID: scene === nextScene ? null : scene, war, claim };
}

/** True when applying `msg` on its own would leave the step on screen half handed over: gone, or
 *  redrawn from a row state that no longer holds. Every message named here is one the server
 *  follows with `row_state.changed` (or `phase.changed`) in the same request. */
export function takesStepAway(msg: WSMessage, view: HandOffView): boolean {
	if (view.phase !== 'main_event') return false;
	const payload = (msg.payload ?? {}) as Record<string, unknown>;
	switch (msg.type) {
		case EventTypes.SceneEnded:
			return view.turnSceneID != null && payload.scene_id === view.turnSceneID;
		case EventTypes.PlanResolved:
			return view.plans.some((p) => p.id === payload.plan_id && p.status === 'resolving');
		// The focus player's step 5 ends their turn. Each of these comes ahead of the row state:
		// the focus passing redraws the preparation as the NEXT player's, who is not preparing.
		case EventTypes.PlanPrepared:
		case EventTypes.AssetRefreshed:
		case EventTypes.FocusChanged:
			return view.rowState?.kind === 'post_scene_action';
		// A conscripted main character: the chooser's form would turn into a picker of the one peer.
		case EventTypes.AssetCreated:
			return (
				view.rowState?.kind === 'await_main_character_choice' &&
				(payload.asset as { is_main_character?: boolean } | undefined)?.is_main_character === true
			);
		default:
			return false;
	}
}

/** Never held, whatever else is. */
const PASSES: ReadonlySet<string> = new Set([
	EventTypes.ScenePostCreated,
	EventTypes.ScenePostEdited,
	EventTypes.TypingUpdate,
	EventTypes.PresenceSnapshot,
]);

/** What ends a hand-off: the row state, or a new phase, which reads the whole table again. */
const RELEASES: ReadonlySet<string> = new Set([EventTypes.RowStateChanged, EventTypes.PhaseChanged]);

export interface HandOffDeps {
	view: () => HandOffView;
	/** The page's own handling of a message. */
	apply: (msg: WSMessage) => void;
	/** A hand-off that replaced the step has just been applied. The page opens the new step at its
	 *  top, as the frame with nothing in the column used to by collapsing it. Not for a conscripted
	 *  main character: anyone still choosing keeps their place in the same form. */
	newStep?: () => void;
	/** Runs `fn` after `ms`; returns how to cancel it. */
	after: (ms: number, fn: () => void) => () => void;
}

export interface HandOff {
	/** A message from the socket: applied now, or held for the row state. */
	receive: (msg: WSMessage) => void;
	/** A read's answer: applied now, or held for the row state. Messages that arrive while it is
	 *  held are applied after it, so it never undoes them. */
	read: (read: StepRead) => void;
	/** Applies whatever is held, now. */
	flush: () => void;
	/** The page is going: forget what is held. */
	destroy: () => void;
}

/**
 * Latest-wins for a reader of its own (the wars, one war): call the returned function as each read
 * goes out, and give its answer to what that returns. Once a newer answer is on the page, an older
 * one neither starts a wait nor lands after it, though a wait is what made it late. A failed read's
 * answer counts too.
 */
export function inSendOrder(land: (read: StepRead) => void) {
	let sent = 0;
	let applied = 0;
	return () => {
		const mine = ++sent;
		return (read: StepRead) => {
			if (mine < applied) return;
			land({
				...read,
				apply: () => {
					if (mine < applied) return;
					applied = mine;
					read.apply();
				},
			});
		};
	};
}

/** A message or a read waiting its turn. */
interface Held {
	apply: () => void;
	/** The message's type; a read has none. */
	type?: string;
	/** What a held read takes away: a row state that still names it is the old step's. */
	left?: Step;
}

export function createHandOff(deps: HandOffDeps): HandOff {
	let queue: Held[] = [];
	let cancel: (() => void) | null = null;

	function take(): Held[] {
		const taken = queue;
		queue = [];
		cancel?.();
		cancel = null;
		return taken;
	}

	function flush() {
		// Emptied first: applying one may flush again (a phase change re-reads the table, which flushes).
		const taken = take();
		if (taken.length === 0) return;
		// In one synchronous run, so the page draws them together.
		for (const held of taken) {
			// A handler that throws must not cost what is behind it, the row state among it.
			try {
				held.apply();
			} catch (e) {
				console.error('[uneasy] could not apply', held.type ?? 'a read', e);
			}
		}
		if (taken[0].type !== EventTypes.AssetCreated) deps.newStep?.();
	}

	function hold(held: Held) {
		// Timed from the first only: a stream of others must not hold it for ever.
		if (queue.length === 0) cancel = deps.after(HAND_OFF_MAX_MS, flush);
		queue.push(held);
	}

	/** Whether this message ends the wait. A row state sent before the change a held read saw (still
	 *  on its way when the read landed) names what the read takes away, and does not. */
	function releases(msg: WSMessage): boolean {
		if (!RELEASES.has(msg.type)) return false;
		if (msg.type === EventTypes.PhaseChanged) return true;
		const rowState = (msg.payload as { row_state?: RowState } | undefined)?.row_state;
		return !queue.some((h) => h.left && names(rowState, h.left));
	}

	return {
		receive(msg) {
			if (PASSES.has(msg.type) || (queue.length === 0 && !takesStepAway(msg, deps.view()))) {
				deps.apply(msg);
				return;
			}
			hold({ type: msg.type, apply: () => deps.apply(msg) });
			if (releases(msg)) flush();
		},
		read(read) {
			const left = leftBy(read, deps.view());
			if (left) hold({ left, apply: read.apply });
			else read.apply();
		},
		flush,
		destroy() {
			take();
		},
	};
}
