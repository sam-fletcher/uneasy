// channel.ts — the Prologue's live events, from the table page's WebSocket handler to PrologueView.
//
// These went over `window` as CustomEvents named `uneasy:prologue.*`, and each listener cast
// `.detail` by hand, so nothing tied a listener's idea of a payload to the server's. This is one
// channel per table with one map from event name to payload type: `on` hands the subscriber the
// typed payload, and `emit` will not take a payload of the wrong shape. A table owns its own
// channel, so nothing is global and a test can build one.
//
// The payload types follow the Go structs in model/ws.go (`Prologue*Payload`). A server that
// predates a field still sends the event, so the optional fields are the ones an older server
// omits; the subscriber that needs one checks it (`isApplicableClaim`, `hasRoundState`).

import type { PrologueClaimOutcome, PrologueRoundState } from './claimApply.js';

export interface PrologueEvents {
	/** A claim: the claim row, the hand rows it touched. */
	'prologue.choice_claimed': PrologueClaimOutcome;
	/** The round state after a claim (see PrologueRoundState); a server that predates it sends
	 *  only `current_player_id` and `turn_number`. */
	'prologue.turn_advanced': Partial<PrologueRoundState> & { current_player_id?: number | null; turn_number?: number };
	'prologue.ranking_step_changed': { step: string };
	'prologue.track_ranked': { track: string; ranked: number[] };
	'prologue.extra_peer_created': { player_id: number; tile_id: string; asset_id: number };
	'prologue.closing_ready_changed': { player_id: number; ready: boolean };
}

export type PrologueEventName = keyof PrologueEvents;

/** Every event the channel carries, as a list for `relay` to check a wire message against. */
const NAMES: Record<PrologueEventName, true> = {
	'prologue.choice_claimed': true,
	'prologue.turn_advanced': true,
	'prologue.ranking_step_changed': true,
	'prologue.track_ranked': true,
	'prologue.extra_peer_created': true,
	'prologue.closing_ready_changed': true,
};

export function isPrologueEvent(type: string): type is PrologueEventName {
	return Object.hasOwn(NAMES, type);
}

type Handler<K extends PrologueEventName> = (payload: PrologueEvents[K]) => void;

export class PrologueChannel {
	// eslint-disable-next-line @typescript-eslint/no-explicit-any -- one set per event name; `on` and `emit` keep each set's handler type honest
	readonly #handlers = new Map<PrologueEventName, Set<Handler<any>>>();

	/** Subscribe; returns the function that unsubscribes (call it when the component goes). */
	on<K extends PrologueEventName>(type: K, handler: Handler<K>): () => void {
		let set = this.#handlers.get(type);
		if (!set) this.#handlers.set(type, (set = new Set()));
		set.add(handler);
		return () => {
			set.delete(handler);
		};
	}

	/** Deliver to everyone subscribed now, in subscription order. One subscriber throwing does not
	 *  stop the rest (as a window event's listeners did not): the error is rethrown outside the
	 *  loop so it still reaches the console and the test runner. */
	emit<K extends PrologueEventName>(type: K, payload: PrologueEvents[K]): void {
		const set = this.#handlers.get(type);
		if (!set) return;
		for (const handler of [...set]) {
			try {
				handler(payload);
			} catch (e) {
				setTimeout(() => {
					throw e;
				});
			}
		}
	}

	/** Deliver a WebSocket message of a type the channel carries; false for any other type. The
	 *  wire's JSON is untyped, so this is the one place a payload is taken on trust, and the
	 *  Go structs named above are what it is trusted to match. */
	relay(type: string, payload: unknown): boolean {
		if (!isPrologueEvent(type)) return false;
		this.emit(type, payload as PrologueEvents[typeof type]);
		return true;
	}

	// The page's own signal, not a wire event: the socket (re)connected and the page re-read the
	// table. It is kept apart from `PrologueEvents` so `relay` never accepts it off the wire.
	readonly #resyncs = new Set<() => void>();

	/** Subscribe to "the page just re-read the table after a reconnect"; returns the unsubscribe.
	 *  The round store takes the page's read, but the claims, hands and slot ANYs are PrologueView's
	 *  own, and only a claim event or a round change reloads them: a phone that slept while others
	 *  claimed would otherwise keep showing its old tiles until a reload. */
	onResync(handler: () => void): () => void {
		this.#resyncs.add(handler);
		return () => {
			this.#resyncs.delete(handler);
		};
	}

	/** The page calls this after a resync that follows an earlier load (a reconnect, a tab made
	 *  visible again), never after the first load. Same delivery rules as `emit`. */
	resync(): void {
		for (const handler of [...this.#resyncs]) {
			try {
				handler();
			} catch (e) {
				setTimeout(() => {
					throw e;
				});
			}
		}
	}

	/** How many subscribers an event has, for tests of release on unmount. */
	listenerCount(type: PrologueEventName): number {
		return this.#handlers.get(type)?.size ?? 0;
	}
}
