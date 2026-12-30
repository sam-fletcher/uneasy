// The reads of the active roll and the viewer's banked dice.

import { getRoll, listBankedDice } from '#lib/api/index.js';
import type { DiceRoll, ActiveRollPayload } from '#lib/api/index.js';
import { startListRead } from './reads.js';
import type { WSContext } from './context.js';

/** The viewer's unspent banked dice, read again. The page's own spend patches the list too, and two
 *  reads can answer in either order: see `lib/sync/listReads.ts`. */
export function refreshBankedDice(ctx: WSContext) {
	const land = startListRead(ctx, 'bankedDice');
	listBankedDice(ctx.gameID)
		.then((d) => land(d.dice))
		.catch(() => {});
}

// Latest-wins guard for the active roll's fetch — the same shape as planSeq
// (./stepReads.ts), but the table shows one roll at a time, so one counter per page
// (keyed by its ctx) rather than one per id. One at a time holds because only
// one non-shake-up roll can be open (a partial unique index), and the shake-up
// opens the next roller's roll in the same request that resolves the previous
// one: roll.resolved(N) is followed at once by roll.created(N+1), and the
// single slot plus the sequence number below keep N's late answer out.
//
// roll.created fetches the roll, and the response can land after later events
// about that roll. The roll event handlers only patch a roll that is already
// on screen, so with the fetch still out they dropped the event, and the older
// response then installed the roll as it stood before it: "Dice roll in
// progress…" on a roll that had resolved, or a duel's choices that never came,
// until a reload. A fetch now applies only while it still holds the latest
// sequence number. Anything that would have patched a roll that is still
// loading takes a new number (dropping the stale fetch) and fetches again.
//
// The page's own resync (loadGameState, on load and on every reconnect) reads
// the active roll too, and is a third writer of the same four fields. It used
// to write them unguarded, which went wrong both ways: a snapshot read before
// a roll resolved could land after roll.resolved and put the unresolved roll
// back, and a snapshot that read "no roll" (the plan had finished) could be
// undone by a roll fetch still out for that roll. So the resync draws from this
// counter as well (syncActiveRoll): its answer applies only if no roll event or
// fetch took a newer number while it was out, and an answer that does apply
// takes a number itself, which drops any fetch still out. Resyncs also queue
// behind each other by generation: a reconnect can start one while another is
// still out, and only the newest answer may apply, however they land.
// While the newest resync is out, a roll event treats it like an in-flight
// fetch of the roll on screen: it supersedes it with a fetch, so the resync's
// older answer is not the last word and the roll still ends up complete.
interface RollFetchState {
	/** Every roll fetch, and every resync answer that applies, takes the next. */
	seq: number;
	/** The roll whose fetch is in flight (as announced, or as on screen), or
	 *  null once that fetch has landed or been superseded. */
	inFlight: DiceRoll | null;
	/** Taken by each page resync as it starts, so a later one supersedes an
	 *  earlier one. Separate from seq: a resync that fails must not cost a
	 *  fetch still out its number. */
	resyncGen: number;
	/** The newest resync is still out: no answer, failure or newer number yet. */
	resyncPending: boolean;
	/** Rolls the socket has announced (roll.created), or a cast's answer has brought: see `castRollAnswer`. */
	announced: Set<number>;
}
const rollFetchStates = new WeakMap<WSContext, RollFetchState>();
export function rollFetchState(ctx: WSContext): RollFetchState {
	let state = rollFetchStates.get(ctx);
	if (!state) {
		state = { seq: 0, inFlight: null, resyncGen: 0, resyncPending: false, announced: new Set() };
		rollFetchStates.set(ctx, state);
	}
	return state;
}

/** True while a fetch for this roll is in flight and nothing newer has landed. */
export function rollFetchInFlight(ctx: WSContext, rollID: number): boolean {
	return rollFetchState(ctx).inFlight?.id === rollID;
}

/** True while the newest page resync is out and nothing newer has taken a number. */
export function rollSyncPending(ctx: WSContext): boolean {
	return rollFetchState(ctx).resyncPending;
}

/**
 * Takes the next number. Any fetch or resync answer that holds an older one is
 * dropped when it lands, and the resync still out has been outdated, so it is
 * no longer pending. Every writer of the counter goes through here.
 */
function takeNumber(state: RollFetchState): number {
	state.inFlight = null;
	state.resyncPending = false;
	return ++state.seq;
}

/**
 * The page's resync of the active roll: awaits `read` and installs the answer
 * (or clears the roll, when the answer has none), unless it has been
 * outdated. The ticket is taken before the await, in the caller's own tick, so
 * an event that arrives while the read is out counts as newer than it:
 *
 * - a roll event or fetch took a number since: that one is newer than this
 *   snapshot, whenever the server read it;
 * - a later resync started: it owns the answer now (a reconnect can start one
 *   while another is out, and landing order says nothing about which read is
 *   newer).
 *
 * An answer that applies takes a number itself, which drops a fetch still out;
 * otherwise a fetch for a roll this answer just cleared would put it straight
 * back. A read that fails costs nothing: it rejects, and a fetch still out is
 * untouched. Shake-up rolls never reach the voting stage, so the
 * endgame resync passes `votes: false` to leave the ballot as it is.
 */
export async function syncActiveRoll(
	ctx: WSContext,
	read: Promise<ActiveRollPayload>,
	{ votes = true }: { votes?: boolean } = {},
): Promise<void> {
	const state = rollFetchState(ctx);
	const seq = state.seq;
	const gen = ++state.resyncGen;
	state.resyncPending = true;
	let data: ActiveRollPayload;
	try {
		data = await read;
	} finally {
		// This resync is over, answered or failed; unless a later one has taken
		// over the flag.
		if (state.resyncGen === gen) state.resyncPending = false;
	}
	if (state.resyncGen !== gen || state.seq !== seq) return;
	takeNumber(state);
	if (data.roll) {
		state.announced.add(data.roll.id); // as far as castRollAnswer goes, the server told us of it
		ctx.activeRoll = data.roll;
		ctx.activeRollDice = data.dice;
		if (votes) ctx.activeRollVotes = data.votes;
		ctx.activeRollParticipants = data.participants;
	} else {
		// No active roll server-side (none open, and any plan-linked roll's plan
		// has finished resolving): clear any stale one.
		ctx.activeRoll = null;
		ctx.activeRollDice = [];
		if (votes) ctx.activeRollVotes = [];
		ctx.activeRollParticipants = [];
	}
	// After the roll, and only for an answer that applies: a stale "nothing waits" must not drop a
	// roll an event has just brought.
	ctx.rollWaiting(data.waiting);
}

/** How many times a roll's fetch is asked in all, and how long it waits between asks. */
export const ROLL_FETCH_TRIES = 3;
export const ROLL_RETRY_MS = 1500;

/**
 * Fetches `roll` and installs the answer, unless something newer has started
 * since. A fetch that fails is asked again after a short wait, up to
 * ROLL_FETCH_TRIES in all, and only while it is still the latest: the server
 * answers a roll whole or not at all (its dice, votes and participants come
 * together), so one failed ask leaves all three missing, and nothing else would
 * bring them. The screen is left as it is until an answer lands. After the last
 * failure the page asks for the whole table, which reads the roll and is asked
 * again until it lands (`loadGameState`); until then `roll`, as it was announced
 * and marked unread, is what a screen empty of it shows.
 */
export function fetchRoll(ctx: WSContext, roll: DiceRoll) {
	const state = rollFetchState(ctx);
	const seq = takeNumber(state);
	state.inFlight = roll;
	// True, and clears the in-flight mark, only if this fetch is still the latest.
	const claimLatest = () => {
		if (state.seq !== seq) return false;
		state.inFlight = null;
		return true;
	};
	const ask = (left: number) => {
		getRoll(roll.id)
			.then((data) => {
				if (!claimLatest()) return;
				ctx.activeRoll = data.roll;
				ctx.activeRollDice = data.dice;
				ctx.activeRollVotes = data.votes;
				ctx.activeRollParticipants = data.participants;
			})
			.catch(() => {
				if (state.seq !== seq) return;
				if (left > 1) {
					// Still marked in flight, so an event for this roll in the meantime
					// supersedes the wait with a fetch of its own.
					setTimeout(() => {
						if (state.seq === seq) ask(left - 1);
					}, ROLL_RETRY_MS);
					return;
				}
				if (!claimLatest()) return;
				// A resolution that got here first has already put the roll on screen;
				// the announced roll predates it, so only fill an empty screen.
				if (ctx.activeRoll?.id !== roll.id) showUnread(ctx, roll);
				// Also for a roll already on screen: it has gone without what the fetch was for.
				void ctx.loadGameState();
			});
	};
	ask(ROLL_FETCH_TRIES);
}

/** Puts a roll on screen before its dice, votes and players have been read. The panel says it is
 *  loading rather than drawing a roll with nobody on it. */
function showUnread(ctx: WSContext, roll: DiceRoll): void {
	ctx.activeRoll = { ...roll, unread: true };
	ctx.activeRollDice = [];
	ctx.activeRollVotes = [];
	ctx.activeRollParticipants = [];
}

/**
 * An event arrived about a roll. If that roll's fetch is still out, the fetch
 * predates the event and the handler's patch may have found no roll to patch,
 * so supersede the fetch with a new one. A no-op once the fetch has landed.
 *
 * A page resync still out is the same: its snapshot may predate the event, and
 * would overwrite what the handler patches in. When the roll is on screen,
 * supersede the resync too, with a fetch of that roll. A roll that isn't on
 * screen is left to the resync, which may be the only thing that brings it.
 */
export function supersedeRollFetch(ctx: WSContext, rollID: number) {
	const state = rollFetchState(ctx);
	if (state.inFlight?.id === rollID) fetchRoll(ctx, state.inFlight);
	else if (state.resyncPending && ctx.activeRoll?.id === rollID) fetchRoll(ctx, ctx.activeRoll);
}

/**
 * The answer to a cast (the request that opens a plan's roll), with the roll as it was cast. The
 * socket announces every roll too, with roll.created and the events after it, and the two
 * connections don't keep order, so the answer can reach the page after the socket's roll has been
 * fetched, patched, resolved and even cleared. It is the older word then: putting it on screen
 * reset the roller's page to the vote with nobody on the roll, for good.
 *
 * So the answer is put on screen, as cast, only while nothing newer says anything about the roll:
 *  - the roll is already on screen: the socket's copy is fresher, leave it;
 *  - the socket announced it (roll.created, or a resync brought it) and its fetch has landed or been
 *    dropped: whatever it showed since is the newer word, even when that was nothing (the roll was
 *    resolved and cleared), so drop the answer;
 *  - the socket announced it without its dice and players (a server before they were carried) and
 *    its fetch is still out: nothing is on screen yet, and the caster would keep seeing the step
 *    before until the fetch lands (seconds, on a slow line, or with retries). Show the answer now;
 *    the fetch, which is still the latest, overwrites it;
 *  - the socket has not spoken (late, or down): show it now and fetch the rest, which a page with
 *    no socket event never had; roll.created arriving after that is only a second fetch.
 */
export function castRollAnswer(ctx: WSContext, roll: DiceRoll): void {
	const state = rollFetchState(ctx);
	if (ctx.activeRoll?.id === roll.id) return;
	const fetchOut = state.inFlight?.id === roll.id;
	if (state.announced.has(roll.id) && !fetchOut) return;
	showUnread(ctx, roll);
	if (!fetchOut) {
		state.announced.add(roll.id);
		fetchRoll(ctx, roll);
	}
}

/**
 * The plan finished and its roll is cleared with it (plan.resolved). A fetch
 * for that roll still in flight would put it straight back, so drop it. So
 * would a resync still out, if the roll on screen is this plan's.
 */
export function dropRollFetchOfPlan(ctx: WSContext, planID: number) {
	const state = rollFetchState(ctx);
	if (state.inFlight?.plan_id === planID || (state.resyncPending && ctx.activeRoll?.plan_id === planID)) {
		takeNumber(state);
	}
}
