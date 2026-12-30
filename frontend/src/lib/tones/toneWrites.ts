// toneWrites.ts — the client half of the tone-tile write path.
//
// Each player keeps their OWN setting for each topic, and the tile shows the
// strictest of everyone's (migration 072; RULINGS, "Lobby and table setup").
// What this client knows of a topic is exactly three levels: the tile
// (`status`), its own setting (`own_status`) and its floor (`floor_status`, the
// strictest of everyone else's). A tap steps through the player's own levels
// from the tile up and, from the top, back down to the floor; the floor is a
// floor under the tile, never under their setting, so the server refuses no
// level and a tap can never lower anyone else's choice. The arrow is for a tile
// someone else holds above you; a tie is yours to take down.
//
// Three problems live here.
//
//  1. A rapidly-cycled tile used to repaint instantly and then visibly replay
//     the whole cycle in slow motion, one step per round trip. A tone PUT sets
//     an *absolute* setting, not a delta, so only the value the player stopped
//     on ever has to reach the server. We keep at most one request per topic on
//     the wire and hold just the newest setting behind it; the settings cycled
//     past are dropped.
//
//  2. UpdateToneTopic broadcasts tone.updated to every client *including the
//     sender*, and ToneUpdatedPayload (model/ws.go) carries no originating
//     player id: tones are anonymous. So a client cannot tell its own echo from
//     another player's edit by who sent it. The broadcast carries the TILE, so
//     `seen` remembers the tiles this client painted for the writes it put on
//     the wire: an echo for one of those is ours and is dropped, because
//     applying it would walk the tile backwards. Anything else, arriving while
//     a write is in flight, is another player's: it is dropped too (our own
//     write is about to overwrite it) but the episode owes one catch-up fetch
//     when it ends.
//
//  3. A foreign tone.updated also means "your floor may have moved" (a write
//     under the tile still changes what the others stand on), so the page
//     fetches its own view of that topic. That fetch must never repaint over the
//     player's own taps: see refreshToneTopic for the three rules.
//
// Same shape as chatFeed.ts and the table page's live handlers: plain functions
// over a context whose reactive accessors the page supplies, so the logic is
// unit-testable without a component harness.

import { updateToneTopic, listToneTopics } from '#lib/api/index.js';
import type { ToneTopic, ToneTopicStatus, ToneWriteResult } from '#lib/api/index.js';

/** The order of the levels, lowest to highest. */
export const TONE_CYCLE: ToneTopicStatus[] = ['default', 'include', 'avoid_detail', 'never'];

const rank = (s: ToneTopicStatus): number => Math.max(0, TONE_CYCLE.indexOf(s));

/** The stricter of two levels. */
export function strictestTone(a: ToneTopicStatus, b: ToneTopicStatus): ToneTopicStatus {
	return rank(a) >= rank(b) ? a : b;
}

/** The floor a topic carries beneath its tile. Absent reads as No opinion. */
export const floorToneOf = (t: Pick<ToneTopic, 'floor_status'>): ToneTopicStatus => t.floor_status ?? 'default';

/** The player's own setting for a topic. Absent reads as No opinion. */
const ownToneOf = (t: Pick<ToneTopic, 'own_status'>): ToneTopicStatus => t.own_status ?? 'default';

/**
 * Whether the tile wears the floor arrow: someone else holds it ABOVE your own
 * setting, so you can only raise it. A tie shows none (two Nevers, or two Avoid
 * detail): yours is as strict as theirs, so it is yours to take down, and the
 * tile drops when everyone holding it has. Your own Never over someone's Avoid
 * detail has none either (the board's "Gore"); it appears on THEIR sheet.
 */
export function wearsFloorMark(t: Pick<ToneTopic, 'own_status' | 'floor_status'>): boolean {
	const floor = floorToneOf(t);
	return floor !== 'default' && rank(floor) > rank(ownToneOf(t));
}

/**
 * What a tap stores as the player's own setting, given what they hold and the
 * floor under the tile, or null when nothing is higher: the floor is Never and
 * their own isn't (the tile can't go up, and their setting can't hold more).
 *
 * It steps up through the levels from the tile (the stricter of the two). From
 * the top it wraps back to the FLOOR, and that clears the player's own setting
 * (stores No opinion): it never copies the floor's level into their row, or they
 * would hold a level they never chose and the tile would stay up after the other
 * player lowered theirs. So a tie at the top wraps like any other top: with both
 * players at Never the tap stores No opinion, the tile stays Never and the arrow
 * appears (their Never is now the only one); the next tap finds nothing higher.
 * With no floor it is the full cycle, as it always was.
 */
export function nextToneStep(own: ToneTopicStatus, floor: ToneTopicStatus): ToneTopicStatus | null {
	const at = strictestTone(own, floor); // the tile
	if (at !== 'never') return TONE_CYCLE[rank(at) + 1];
	return own === 'never' ? 'default' : null;
}

/** The optimistic paint: the player's own setting, and the tile at max(own,
 *  floor). The floor stays whatever this client last knew it to be. */
export function paintOwn(t: ToneTopic, own: ToneTopicStatus): ToneTopic {
	return { ...t, own_status: own, status: strictestTone(own, floorToneOf(t)) };
}

/** What the server says about one topic, from a PUT's answer or a refetch. */
export type ToneViewLike = Pick<ToneWriteResult, 'status'> &
	Partial<Pick<ToneWriteResult, 'own_status' | 'floor_status' | 'rev'>>;

/**
 * Takes a server view of one topic. `pendingOwn` is the setting the player has
 * tapped to since the request this view answers went out: the view must not
 * repaint over it (it is newer than anything the server has seen), so their
 * setting stays, and the tile is recomputed from it over the floor just heard.
 * The rev only moves forward.
 */
export function applyToneView(t: ToneTopic, view: ToneViewLike, pendingOwn?: ToneTopicStatus): ToneTopic {
	const floor = view.floor_status ?? 'default';
	const own = pendingOwn ?? view.own_status ?? 'default';
	return {
		...t,
		own_status: own,
		floor_status: floor,
		status: pendingOwn === undefined ? view.status : strictestTone(own, floor),
		rev: Math.max(t.rev ?? 0, view.rev ?? 0),
	};
}

/** One topic's in-flight episode: from the first tap that finds the wire
 *  clear, until the last queued value has been acknowledged. */
export interface ToneWrite {
	/** The own setting currently on the wire. */
	sent: ToneTopicStatus;
	/** The newest own setting the player has cycled to since `sent` went out, or
	 *  undefined when they have stopped on `sent`. Each further tap overwrites
	 *  it: the values in between are deliberately never sent. */
	queued?: ToneTopicStatus;
	/** The tile painted for `queued`, which `seen` takes when it goes out. */
	queuedTile?: ToneTopicStatus;
	/** The tile painted for every write this client has put on the wire this
	 *  episode (the broadcast carries the tile, not the setting). Bounded by the
	 *  four levels, so it cannot grow with tap count. */
	seen: Set<ToneTopicStatus>;
	/** Set when a dropped echo carried a tile we never painted, i.e. another
	 *  player wrote this topic while we held the wire. Triggers one fetch of our
	 *  view when the episode ends. */
	sawForeignEcho?: boolean;
}

/** What the refetch rules count, per topic. Plain Maps, not reactive state:
 *  nothing renders from them. */
export interface ToneCounters {
	/** Taps that began a write (a paint). A fetch's answer is thrown away if this
	 *  moved since the fetch was sent. */
	writes: Map<number, number>;
	/** Fetches sent. Only the newest one's answer is used. */
	fetches: Map<number, number>;
}

export function newToneCounters(): ToneCounters {
	return { writes: new Map(), fetches: new Map() };
}

export interface ToneWriteContext {
	readonly gameID: string | number;
	/** Paints the player's own setting and the tile (optimistic update) and
	 *  returns the tile it painted. */
	paint: (topicID: number, own: ToneTopicStatus) => ToneTopicStatus;
	/** Takes a server view of one topic (see applyToneView). */
	applyView: (topicID: number, view: ToneViewLike, pendingOwn?: ToneTopicStatus) => void;
	/** A tap found nothing higher (someone else holds Never over the player's own
	 *  setting): the tile wiggles and the key's line lights. No write, no sentence. */
	blocked: (topicID: number) => void;
	/** Tells the page the revision a write came back with (migration 068), so it
	 *  can decide whether the player's own change moves their Tones marker (see
	 *  ownWriteMovesMarker). Reports no one: a revision is a bare counter. */
	noteWritten?: (topicID: number, rev: number | undefined) => void;
	/** Surfaces a failure inside the Tones sheet. */
	setError: (message: string) => void;
	/** In-flight episodes keyed by topic id. Shared with the table page's tone.updated handler,
	 *  which reads it through acceptToneEcho. */
	readonly inFlight: Map<number, ToneWrite>;
	readonly counters: ToneCounters;
}

const bump = (m: Map<number, number>, id: number): number => {
	const n = (m.get(id) ?? 0) + 1;
	m.set(id, n);
	return n;
};

/**
 * Decides whether an incoming tone.updated should be applied to local state,
 * recording (as a side effect) that a foreign edit was dropped so the write
 * loop can correct itself afterwards.
 *
 * Returns true whenever this client has nothing in flight for the topic, which
 * is every echo from every other player at any other time, and every echo for a
 * topic someone just added. The caller then also fetches its view (a foreign
 * write can move its floor without moving the tile).
 */
export function acceptToneEcho(inFlight: Map<number, ToneWrite>, topicID: number, tile: ToneTopicStatus): boolean {
	const write = inFlight.get(topicID);
	if (!write) return true;
	// One of ours coming back. The tile already shows the value the player
	// stopped on; applying this would walk it back a step.
	if (write.seen.has(tile)) return false;
	// Someone else moved this tile while our PUT was in flight. Dropping it
	// too, because our own write is about to overwrite it server-side and
	// painting it would flash a value nobody ends on, but the episode owes
	// the player a catch-up fetch once it drains.
	write.sawForeignEcho = true;
	return false;
}

/**
 * Takes the player's tap on a tile: paints locally, then coalesces the write as
 * described at the top of this file.
 *
 * `current` is read by the caller off the live topic list rather than off a
 * render snapshot, since taps can outrun the array the tile was rendered from.
 */
export async function cycleToneStatus(
	ctx: ToneWriteContext,
	topicID: number,
	current: Pick<ToneTopic, 'own_status' | 'floor_status'>,
): Promise<void> {
	const own = nextToneStep(ownToneOf(current), floorToneOf(current));
	if (own === null) {
		// Nothing is higher than someone else's Never. Not an error: the wiggle and
		// the key's line are the whole answer.
		ctx.blocked(topicID);
		return;
	}
	bump(ctx.counters.writes, topicID);

	// Recolour first, ask the server after. The tile used to change only when
	// the tone.updated broadcast came back, which is several sequential DB
	// round trips and two network hops away, and because `.tone-tile:active`
	// fires instantly, that gap read as the tile registering the tap and then
	// ignoring it.
	const tile = ctx.paint(topicID, own);
	ctx.setError('');

	const open = ctx.inFlight.get(topicID);
	if (open) {
		// A PUT for this tile is already on the wire. Keep only the newest
		// value; the episode below will send it when the wire clears.
		open.queued = own;
		open.queuedTile = tile;
		return;
	}

	const write: ToneWrite = { sent: own, seen: new Set([tile]) };
	ctx.inFlight.set(topicID, write);
	let failed = false;
	try {
		for (;;) {
			const res = await updateToneTopic(ctx.gameID, topicID, write.sent);
			ctx.noteWritten?.(topicID, res.rev);
			// The writer's own view comes back with the answer, so this client never
			// fetches for its own write. A setting tapped since must not be repainted
			// over: it is newer than anything the server has.
			ctx.applyView(topicID, res, write.queued);
			if (write.queued === undefined) break;
			write.sent = write.queued;
			if (write.queuedTile) write.seen.add(write.queuedTile);
			write.queued = undefined;
			write.queuedTile = undefined;
		}
	} catch (e) {
		ctx.setError(e instanceof Error ? e.message : 'Could not update topic.');
		// Resync rather than roll back. A rollback would be guesswork once taps
		// have been coalesced or another player's broadcast has landed mid-flight;
		// the server's view is the one answer that is right in every case. Any
		// value still queued behind this failure is abandoned with it.
		failed = true;
	} finally {
		// Only our own entry: a tap during the resync below may have started the
		// next episode.
		if (ctx.inFlight.get(topicID) === write) ctx.inFlight.delete(topicID);
	}
	if (failed || write.sawForeignEcho) await refreshToneTopic(ctx, topicID);
}

/**
 * Fetches this player's own view of one topic and takes it, never over their own
 * taps. There is no per-topic GET, so this lists the game's topics and keeps
 * only this one (one fetch per foreign write keeps it cheap). Three rules:
 *
 *  1. The writer never fetches for its own write: the PUT's answer is its view.
 *  2. No fetch while this topic has a write in flight. The foreign echo is
 *     remembered (`sawForeignEcho`) and the episode's end catches up.
 *  3. A stale answer is dropped. If a write began after the fetch was sent, the
 *     answer predates the player's own tap and would repaint over it; that
 *     write's own answer carries a fresher view. Likewise if a newer fetch for
 *     the topic is out.
 *
 * Best effort: if the fetch fails the player is offline, and either the error
 * already shown or the next reconnect resync covers it.
 */
export async function refreshToneTopic(ctx: ToneWriteContext, topicID: number): Promise<void> {
	const open = ctx.inFlight.get(topicID);
	if (open) {
		open.sawForeignEcho = true;
		return;
	}
	const writesThen = ctx.counters.writes.get(topicID) ?? 0;
	const fetchNo = bump(ctx.counters.fetches, topicID);
	try {
		const { topics } = await listToneTopics(ctx.gameID);
		if ((ctx.counters.writes.get(topicID) ?? 0) !== writesThen) return;
		if (ctx.counters.fetches.get(topicID) !== fetchNo) return;
		if (ctx.inFlight.has(topicID)) return;
		const fresh = topics.find((t) => t.id === topicID);
		if (fresh) ctx.applyView(topicID, fresh);
	} catch {
		/* keep what is painted; the next event or resync corrects it */
	}
}
