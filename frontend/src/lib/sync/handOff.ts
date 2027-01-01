// handOff.ts — what the page does with the messages of a move, and with the reads that race them.
//
// The server sends everything a move says as one frame (hub/outbox.go, ADR-010), so the table page
// applies a frame's messages in one synchronous run and Svelte draws once: a plan closing into the next
// step, a war opening or ending, a delay vote closing are never drawn half done. The page used to keep
// a list of which messages take a step away and hold them for the row state; with the move in one frame
// there is nothing to wait for, and the list is gone. A step built from now on needs no entry here.
//
// What is left is what the frame cannot settle:
//
//  - Chat lines go straight in, ahead of the rest of their frame: another player's words should not
//    wait on a step (`PASSES`). They are added at once even when the rest waits for the wars.
//  - A row state that opens a war's hold (`await_battle_cost`, a surrender claim) draws the war's panel
//    from the wars the page reads apart from the row state, so the page reads them first (`readAhead`),
//    and the whole frame but its chat lines waits until they are in. The row state it waits for is the
//    LAST in the frame: the earlier ones are steps the move passed through. A delay vote opening is read
//    for the same way (lib/sync/stepReadAhead says what each step needs). Nothing is let go while any
//    frame's read is still out, and a war read that answers meanwhile waits behind them: one answer can
//    already say what a later frame says.
//  - An HTTP read can take the step away, and the socket and the requests are separate connections: a
//    read sent after a tap can answer before the move's frame has even arrived. So the reads of the
//    plans, the scene and the wars come through here (`read`), and one that would draw another step
//    than the row state on screen waits for the row state, with every later frame behind it.
//
// Whatever is waited for is let go in the end: when a read fails, and at the cap.
//
// `newStep` is told when a step that was on screen has gone, so the page opens the next at its top.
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
 *  of the plans gives `plans` (the whole list as it would be), one of the scene `turnSceneID`, one
 *  that finds a war over with nothing left to take, `endsWar` (that war as the screen has it), and
 *  one that finds a plan's delay vote closed, `endsVote` (the plan's id): its faces turned up. One
 *  that drops a war gives the claims it still showed open, `dropsClaims`: if the row had been held on one,
 *  that war's pickers leave, though the row state now names the next claim (another war's), which by itself
 *  reads as the same panel. `keepsPlace`: the viewer's own pickers are in a war that stays, so nothing of
 *  theirs leaves and the page does not move them. */
export interface StepRead {
	plans?: Plan[];
	turnSceneID?: number | null;
	endsWar?: Pick<WarStateResponse, 'war_id' | 'open_claims'>;
	endsVote?: number;
	dropsClaims?: number[];
	keepsPlace?: boolean;
	/** A read of a war or of the wars that was asked for on its own (not ahead of a frame). Answering
	 *  while a frame waits for its wars, it goes in behind it: it may already say what that frame says. */
	war?: boolean;
	/** The read did not answer: it lands (an error to show) but does not count as an answer
	 *  (`inSendOrder`). */
	failed?: boolean;
	apply: () => void;
}

/** A plan's card, a turn scene, what holds the row for a war (the war's cost of battle, or the claims on
 *  a side that surrendered: every claim the war has, since the row state names one at a time), and a
 *  plan's delay vote, or which of them is named. */
interface Step {
	card: number | null;
	turnSceneID: number | null;
	war: number | null;
	claims: number[];
	vote: number | null;
}

/** Whether the row state speaks of any of them. */
function names(rowState: RowState | null | undefined, step: Step): boolean {
	return (
		(step.card != null && rowState?.plan_id === step.card) ||
		(step.turnSceneID != null && rowState?.scene_id === step.turnSceneID) ||
		(step.war != null && rowState?.war_id === step.war) ||
		(rowState?.claim_id != null && step.claims.includes(rowState.claim_id)) ||
		(step.vote != null && rowState?.kind === 'await_delay_reveal' && rowState.plan_id === step.vote)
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
	// A war's panel is the whole step only while the row is held for that war, by its cost or by one of
	// its claims. Then any row state still naming the war or one of its claims is the old step's.
	const over = read.endsWar;
	const holds =
		over != null &&
		(view.rowState?.war_id === over.war_id || over.open_claims.some((c) => c.id === view.rowState?.claim_id));
	const war = holds ? over.war_id : null;
	const claims = holds ? over.open_claims.map((c) => c.id) : [];
	// A delay vote is the step only while the row waits on it.
	const vote =
		read.endsVote != null && view.rowState?.kind === 'await_delay_reveal' && view.rowState.plan_id === read.endsVote
			? read.endsVote
			: null;
	if (card === nextCard && scene === nextScene && war === null && vote === null) return null;
	const arriving = {
		card: card === nextCard ? null : nextCard,
		turnSceneID: scene === nextScene ? null : nextScene,
		war: null,
		claims: [],
		vote: null,
	};
	if (names(view.rowState, arriving)) return null;
	return { card: card === nextCard ? null : card, turnSceneID: scene === nextScene ? null : scene, war, claims, vote };
}

/** The step on screen, as far as telling whether it has gone: a plan's card, a turn scene, the war that
 *  holds the row (its cost of battle, or a claim on a side that surrendered: one panel), a plan's delay
 *  vote, a delayed newcomer, scene setup, the focus player's step 5. */
interface OnScreen {
	card: number | null;
	scene: number | null;
	/** The war that holds the row by its cost, if the row is held for one. */
	war: number | null;
	/** Whether the row is held for a claim of a war. The row state names the claim and no war. */
	claim: boolean;
	vote: number | null;
	/** The delayed newcomer the row is held on, by arrival: two can be due on one row. */
	arrival: number | null;
	setting: boolean;
	afterScene: boolean;
}

function onScreen(view: HandOffView): OnScreen | null {
	if (view.phase !== 'main_event') return null;
	const row = view.rowState;
	return {
		card: activeResolvingPlan(view.plans, view.viewerID)?.id ?? null,
		scene: view.turnSceneID,
		war: row?.kind === 'await_battle_cost' ? (row.war_id ?? null) : null,
		claim: row?.kind === 'await_surrender_claim' && row.claim_id != null,
		vote: row?.kind === 'await_delay_reveal' ? (row.plan_id ?? null) : null,
		arrival: row?.kind === 'await_late_arrival' ? (row.late_arrival?.id ?? null) : null,
		setting: row?.kind === 'scene_setting',
		afterScene: row?.kind === 'post_scene_action',
	};
}

/** Whether a step that was on screen at `before` is no longer, at `after`: any of its parts gone or
 *  replaced. A step appearing where there was none (the first draw) is not one.
 *
 *  The question for each part is whether anyone's form stays on screen when it changes. If one does,
 *  the page must not open the next step at its top, which would throw that player's place away:
 *
 *   - a card: it is keyed by the plan, so every form in it goes with it. Gone when it is another.
 *   - a turn scene: the scene's forms go with it, for everyone.
 *   - a war: while claimants take their spoils their pickers stay, so claim to claim is the same
 *     panel (the row state then names the next claim), and so is a claim followed by the war's
 *     cost. A cost followed by a claim is not: the surrender that opens the claim ends the payer's
 *     form and no picker was open, and with two wars the other war's payment form is below, so the
 *     spoils open at their top. Gone too when the row is held for neither, or for another war's
 *     cost. The next claim can also be another war's, which only the war read can tell: see
 *     `dropsClaims`.
 *   - a delay vote: the tiles go once the row has left it; while it still waits on someone (a face
 *     fewer owed) it is the same vote.
 *   - a delayed newcomer: the form is theirs, so the next newcomer due on the row is a new step.
 *   - scene setup: the focus player's form, and the watchers' copy of it, go when the row leaves it,
 *     for the scene it opens.
 *   - step 5: the focus player's preparation, and the watchers' copy of it, go when the row leaves it.
 */
export function stepHasGone(before: HandOffView, after: HandOffView): boolean {
	const was = onScreen(before);
	const now = onScreen(after);
	if (!was) return false;
	const warPanel = (s: OnScreen) => s.war != null || s.claim;
	if (!now) {
		return (
			was.card != null ||
			was.scene != null ||
			warPanel(was) ||
			was.vote != null ||
			was.arrival != null ||
			was.setting ||
			was.afterScene
		);
	}
	return (
		(was.card != null && was.card !== now.card) ||
		(was.scene != null && was.scene !== now.scene) ||
		(warPanel(was) && !warPanel(now)) ||
		(was.war != null && now.claim) ||
		(was.war != null && now.war != null && was.war !== now.war) ||
		(was.vote != null && was.vote !== now.vote) ||
		(was.arrival != null && was.arrival !== now.arrival) ||
		(was.setting && !now.setting) ||
		(was.afterScene && !now.afterScene)
	);
}

/** Never held, whatever else is: chat, which never changes the step, and typing and presence. Added
 *  ahead of the rest of their frame. (Typing and presence are the hub's own and never travel in a move's
 *  frame; they are here so one that arrives while something is held is not held with it.) */
const PASSES: ReadonlySet<string> = new Set([
	EventTypes.ScenePostCreated,
	EventTypes.ScenePostEdited,
	EventTypes.TypingUpdate,
	EventTypes.PresenceSnapshot,
]);

/** What ends a hand-off: the row state, or a new phase, which reads the whole table again. */
const RELEASES: ReadonlySet<string> = new Set([EventTypes.RowStateChanged, EventTypes.PhaseChanged]);

/** The write of a read made ahead of a frame. `late`: the hand-off had let go without it (its cap, a resync),
 *  so it was read before reads the page has sent since. */
export type AheadWrite = (late?: boolean) => void;

export interface HandOffDeps {
	view: () => HandOffView;
	/** The page's own handling of a message. */
	apply: (msg: WSMessage) => void;
	/** A step that was on screen has gone (`stepHasGone`): the page opens the new one at its top, as
	 *  the frame with nothing in the column used to by collapsing it. Not for a conscripted main
	 *  character: anyone still choosing keeps their place in the same form. */
	newStep?: () => void;
	/** Runs `fn` after `ms`; returns how to cancel it. */
	after: (ms: number, fn: () => void) => () => void;
	/** What the page must read before it can draw this row state: the wars of a war's step, a delay
	 *  vote's panel and its war (lib/sync/stepReadAhead). Starts the
	 *  read and answers with the write that puts it on the page, or null when it failed; returns null
	 *  when the page can draw it as it is. The frame is held meanwhile, and let go at the cap. `frame` is
	 *  the messages that bring the row state: without it (the page's resync) any move may have been
	 *  missed. */
	readAhead?: (rowState: RowState, frame?: readonly WSMessage[]) => Promise<AheadWrite | null> | null;
}

export interface HandOff {
	/** The messages of one frame from the socket, in the order the server made them: chat lines at
	 *  once, the rest in one synchronous run (or held, behind a read or for the wars to be read). */
	receive: (msgs: WSMessage[]) => void;
	/** A read's answer: applied now, or held for the row state. Messages that arrive while it is
	 *  held are applied after it, so it never undoes them. */
	read: (read: StepRead) => void;
	/** Applies whatever is held, now. */
	flush: () => void;
	/** A resync is about to read the whole table: what is held for a read ahead is dropped, since the
	 *  resync brings the row state and the read with it; anything else held is applied, as `flush`. */
	supersede: () => void;
	/** Resolves once no frame is waiting for a read ahead: at once when none is. A control that made a
	 *  move shows it is working until then, or the step it was on would look live again while it waits. */
	idle: () => Promise<void>;
	/** The page is going: forget what is held. */
	destroy: () => void;
}

/**
 * For a caller with other reads to wait for as well (the page's resync): `read`'s write if it answers
 * within `ms`, else null, so a read that never answers holds nothing up. A write that comes later is
 * still made, once the page has what it was waiting for.
 */
export function within(
	read: Promise<AheadWrite | null>,
	ms: number,
	after: HandOffDeps['after'],
): Promise<AheadWrite | null> {
	return new Promise((resolve) => {
		let late = false;
		const cancel = after(ms, () => {
			late = true;
			resolve(null);
		});
		read.then(
			(write) => {
				cancel();
				if (late) write?.(true);
				else resolve(write);
			},
			() => {
				cancel();
				resolve(null);
			},
		);
	});
}

/**
 * Latest-wins for a reader of its own (the wars, one war): call the returned function as each read
 * goes out, and give its answer to what that returns. Once a newer answer is on the page, an older
 * one neither starts a wait nor lands after it, though a wait is what made it late. A failed read
 * (`failed`) is no answer: it leaves an older one, still out, free to land.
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
					if (!read.failed) applied = mine;
					read.apply();
				},
			});
		};
	};
}

/** A message or a read waiting its turn. */
interface Held {
	apply: () => void;
	/** The message itself; a read has none. */
	msg?: WSMessage;
	/** What a held read takes away: a row state that still names it is the old step's. */
	left?: Step;
	/** A held read still waiting for the row state that replaces what it takes away. */
	awaits?: boolean;
	keepsPlace?: boolean;
}

export function createHandOff(deps: HandOffDeps): HandOff {
	/** Everything held, in order: it goes together, once no read ahead is out and no held read is still
	 *  waiting for its row state. */
	let queue: Held[] = [];
	let cancel: (() => void) | null = null;
	/** The reads ahead still out, and how many writes of the answered ones are at the front of the queue. */
	let reading = 0;
	let written = 0;
	/** Goes up each time the queue is emptied: an answer to a read of an earlier one lets nothing go. */
	let round = 0;
	const idlers: Array<() => void> = [];
	let destroyed = false;
	/** The claim the row was held on before the last run moved it. */
	let claimLeft: number | undefined;

	function take(): Held[] {
		const taken = queue;
		queue = [];
		cancel?.();
		cancel = null;
		round++;
		reading = 0;
		written = 0;
		for (const done of idlers.splice(0)) done();
		return taken;
	}

	function flush() {
		// Emptied first: applying one may flush again (a phase change re-reads the table, which flushes).
		const taken = take();
		if (taken.length === 0) return;
		applyRun(taken);
	}

	/** Lets go once nothing is left to wait for. */
	function drain() {
		if (reading === 0 && !queue.some((h) => h.awaits)) flush();
	}

	/** Applies in one synchronous run, so the page draws them together, and tells the page if the step
	 *  that was on screen has gone. */
	function applyRun(run: Held[]) {
		const before = deps.view();
		for (const held of run) {
			// A handler that throws must not cost what is behind it, the row state among it.
			try {
				held.apply();
			} catch (e) {
				console.error('[uneasy] could not apply', held.msg?.type ?? 'a read', e);
			}
		}
		// Anyone still choosing their main character keeps their place in the same form when another's is
		// conscripted: decided by the step that was on screen, not by the first message of the frame (Make
		// Introductions' last arrival, Propose Decree and others open with `asset.created` too).
		const choosing = before.rowState?.kind === 'await_main_character_choice';
		if (before.rowState?.claim_id !== deps.view().rowState?.claim_id)
			claimLeft = before.rowState?.claim_id ?? undefined;
		// A read that was held was held because it takes a step away: a war that has ended goes with its panel,
		// though the row state that follows may name a claim again (the other war's), which by itself reads as
		// the same panel.
		const tookAway = run.some((held) => held.left && !held.keepsPlace);
		if (!choosing && (tookAway || stepHasGone(before, deps.view()))) openNewStep();
	}

	/** Once for a move: the war's list and its panel each read the war a move ended, either of them late,
	 *  and by then the player may be writing on the new step. */
	function openNewStep() {
		claimLeft = undefined;
		deps.newStep?.();
	}

	function hold(held: Held) {
		// Timed from the first only: a stream of others must not hold it for ever.
		if (queue.length === 0) cancel = deps.after(HAND_OFF_MAX_MS, flush);
		queue.push(held);
	}

	/** Whether this message ends the wait of the reads held for a row state. A row state sent before the
	 *  change a held read saw (still on its way when the read landed) names what the read takes away, and
	 *  does not.
	 *
	 *  Not every kind can be early like that. A claim can: two claimants, and the second one's own
	 *  read answers before the row state the first one's take sent, which names the second's claim
	 *  (the `claims` of a step are all of a war's). `await_dice_roll` is not named, and was never seen
	 *  early: it carries only a roll id, so it names nothing a held read takes away. For it to be sent
	 *  ahead of a change a read saw, a tap would have to be made from a screen already showing the
	 *  roll's outcome, while the row state behind it is on its way. No answer to a tap carries an
	 *  outcome, but a roll read or a resync can bring one (a festivity host's End needs none on
	 *  screen), so this is unproven, not impossible. If it is ever seen, name the roll on screen in
	 *  the step (`roll_id`) as the claims are. */
	function releases(msg: WSMessage): boolean {
		if (!RELEASES.has(msg.type)) return false;
		if (msg.type === EventTypes.PhaseChanged) return true;
		const rowState = (msg.payload as { row_state?: RowState } | undefined)?.row_state;
		return !queue.some((h) => h.awaits && h.left && names(rowState, h.left));
	}

	/** Counts a read ahead out, and in when it answers, what it read written ahead of what waited for it.
	 *  A read that failed writes nothing: the page reads again once the row has changed.
	 *
	 *  An answer that comes after the hand-off has let go (the cap, a resync) is still written: it is what
	 *  the screen is waiting for, and the page's own send order (`inSendOrder`) drops it if a newer one
	 *  is already on the page. It is written as `late`: that order knows nothing of a panel's own reads. */
	function waitFor(read: Promise<AheadWrite | null>) {
		const mine = round;
		reading++;
		const land = (write: AheadWrite | null) => {
			if (destroyed) return;
			if (mine !== round) {
				try {
					write?.(true);
				} catch (e) {
					console.error('[uneasy] could not write what was read ahead', e);
				}
				return;
			}
			reading--;
			if (write) queue.splice(written++, 0, { apply: write });
			drain();
		};
		read.then(land, () => land(null));
	}

	/** The row state that replaces the step, in the last frame held that brings one. */
	function heldRow(): RowState | undefined {
		const last = queue.findLast((h) => h.msg?.type === EventTypes.RowStateChanged);
		return (last?.msg?.payload as { row_state?: RowState } | undefined)?.row_state;
	}

	function landRead(read: StepRead) {
		const left = leftBy(read, deps.view());
		if (left) {
			// Behind a frame whose row state has already replaced what this takes away, it goes with that
			// frame; otherwise it waits for a row state that does.
			const row = heldRow();
			hold({ left, awaits: !row || names(row, left), apply: read.apply, keepsPlace: read.keepsPlace });
			return;
		}
		if (read.war && reading > 0) {
			hold({ apply: () => landRead(read) });
			return;
		}
		read.apply();
		// It lands after the move's frame, so nothing else says this step has gone. A war the row was not
		// held on takes nothing from anyone choosing in the one it is.
		const dropped = claimLeft != null && !!read.dropsClaims?.includes(claimLeft);
		if (dropped && !read.keepsPlace && deps.view().phase === 'main_event') openNewStep();
	}

	return {
		receive(msgs) {
			// Chat first and at once: it never changes the step, and another player's words should not
			// wait on one, nor on the wars being read.
			for (const msg of msgs) {
				if (!PASSES.has(msg.type)) continue;
				try {
					deps.apply(msg);
				} catch (e) {
					console.error('[uneasy] could not apply', msg.type, e);
				}
			}
			const rest = msgs.filter((m) => !PASSES.has(m.type));
			if (rest.length === 0) return;
			// One frame can pass through several row states; the page draws the last, and reads ahead for it.
			const last = rest.findLast((m) => m.type === EventTypes.RowStateChanged);
			const lastRow = (last?.payload as { row_state?: RowState } | undefined)?.row_state;
			const releasing = rest.some(releases);
			const ahead =
				last && lastRow && releases(last)
					? (deps.readAhead?.(lastRow, [...queue.flatMap((h) => h.msg ?? []), ...rest]) ?? null)
					: null;
			const run: Held[] = rest.map((msg) => ({ msg, apply: () => deps.apply(msg) }));
			if (!ahead && queue.length === 0) {
				applyRun(run);
				return;
			}
			// A row state lets go of every read held for one.
			if (releasing) for (const h of queue) h.awaits = false;
			for (const held of run) hold(held);
			if (ahead) waitFor(ahead);
			else drain();
		},
		read: landRead,
		flush,
		supersede() {
			// What waits for a read ahead is older than a resync, which reads the wars itself and brings
			// the row state: applied first, it would put the new step up without them.
			if (reading > 0) take();
			else flush();
		},
		idle() {
			return reading > 0 ? new Promise((resolve) => idlers.push(resolve)) : Promise.resolve();
		},
		destroy() {
			destroyed = true;
			take();
		},
	};
}
