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
// Pure (no Svelte, no DOM; timers are passed in) so the order of things is unit-tested.

import { EventTypes, type WSMessage } from './ws.js';

/** The longest a message is held for a row state that has not come (a server error, a lost
 *  message), after which it is applied anyway: the screen must never stay stale for good. Well over
 *  the longest hand-off measured with production-like database latency (1.7s: a turn's end that
 *  advances the row and updates the rankings). It adds next to nothing to the wait of the player
 *  who acted: the server queues the row state before it answers their request. The answer can still
 *  arrive first (the socket has its own writer), and then their button is live on the old step until
 *  the row state lands. */
export const HAND_OFF_MAX_MS = 3000;

/** What the page is showing, as far as telling whether a message takes it away. */
export interface HandOffView {
	/** `game.phase`. Only the Main Event hands over by row state. */
	phase: string | null;
	/** The row state the screen is drawn from. */
	rowKind: string | null;
	/** The turn scene on screen (a plan's own scene draws no step of its own). */
	turnSceneID: number | null;
	/** Whether this plan's resolving card is on screen. */
	isResolving: (planID: number) => boolean;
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
			return view.isResolving(payload.plan_id as number);
		// The focus player's step 5 ends their turn. Each of these comes ahead of the row state:
		// the focus passing redraws the preparation as the NEXT player's, who is not preparing.
		case EventTypes.PlanPrepared:
		case EventTypes.AssetRefreshed:
		case EventTypes.FocusChanged:
			return view.rowKind === 'post_scene_action';
		// A conscripted main character: the chooser's form would turn into a picker of the one peer.
		case EventTypes.AssetCreated:
			return (
				view.rowKind === 'await_main_character_choice' &&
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
	/** Told of each message as it is held, before it is applied. */
	held?: (msg: WSMessage) => void;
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
	/** Applies whatever is held, now. */
	flush: () => void;
	/** The page is going: forget what is held. */
	destroy: () => void;
}

export function createHandOff(deps: HandOffDeps): HandOff {
	let queue: WSMessage[] = [];
	let cancel: (() => void) | null = null;

	function take(): WSMessage[] {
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
		for (const msg of taken) {
			// A handler that throws must not cost the messages behind it, the row state among them.
			try {
				deps.apply(msg);
			} catch (e) {
				console.error('[uneasy] could not apply', msg.type, e);
			}
		}
		if (taken[0].type !== EventTypes.AssetCreated) deps.newStep?.();
	}

	function hold(msg: WSMessage) {
		queue.push(msg);
		deps.held?.(msg);
	}

	return {
		receive(msg) {
			if (PASSES.has(msg.type)) {
				deps.apply(msg);
			} else if (queue.length > 0) {
				hold(msg);
				if (RELEASES.has(msg.type)) flush();
			} else if (takesStepAway(msg, deps.view())) {
				hold(msg);
				// Timed from the first message only: a stream of others must not hold it for ever.
				cancel = deps.after(HAND_OFF_MAX_MS, flush);
			} else {
				deps.apply(msg);
			}
		},
		flush,
		destroy() {
			take();
		},
	};
}
