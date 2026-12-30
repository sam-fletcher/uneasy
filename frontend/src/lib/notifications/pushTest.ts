// pushTest.ts — the Profile's "Not getting them?" row: what it says from the tap on "Send a test"
// (DECISIONS "Notification help").
//
// The rules:
// 1. Each tap that sends makes a new id. The service worker's message for the newest one wins,
//    whatever the server says or fails to say; an older id is ignored.
// 2. A request's answer counts only for the newest id, and only while it is still awaited.
// 3. While a test is out the view keeps the words it had (PushTestRow says it is sending), and no
//    second tap sends.
// 4. A request has 20 s to answer. A test the server took has 20 s more to arrive, and a second on
//    top, so that a message held while the phone slept is heard first.
// 5. Turning the device on or off, or losing permission, resets the row. A device that merely reads
//    off doesn't: once a test has gone, the row stays to the end of what it has to say, so that it
//    can't vanish from under a tap.
//
// Plain module so the orders are unit-tested: its inputs are the taps, the answers, the message and
// the clock.

import type { PushTestAnswer } from '#lib/api/index.js';
import { ApiError } from '#lib/api/client.js';
import type { PushState } from './push';
import type { PushTestShown } from './pushReceived';

export const ANSWER_LIMIT_MS = 20_000;
export const ARRIVAL_LIMIT_MS = 20_000;
export const HELD_MESSAGE_MS = 1000;
/** "Try again" failed and the server didn't say why. Not the words for a failed "Turn both on": the
 *  section may still read On. */
const SET_UP_FAILED = "Couldn't set it up. Try again in a moment.";

/** How "Try again" ended (`renewPush`). `replaced`: another tab set this device up meanwhile.
 *  `blocked`: notifications aren't allowed here any more. Neither sent anything. */
export type Renewal = 'sending' | 'limited' | 'unavailable' | 'replaced' | 'blocked';

export interface PushTestView {
	/** Whose words the row shows. */
	shows: 'ready' | 'arrived' | 'yes' | 'no' | 'lost' | 'failed' | 'limited';
	/** A test is out. */
	busy: boolean;
	/** Why "Try again" failed, under the lost words. */
	error: string;
	/** Counts the sends, so that the same words after another one are said again. */
	attempt: number;
}

export interface PushTestDeps {
	/** Asks the server to send a test to this browser's device. */
	send: (testID: string) => Promise<PushTestAnswer>;
	/** "Try again": a new subscription, saved, with the test sent by the save. */
	renew: (testID: string) => Promise<Renewal>;
	/** Reads the account again, after the server said it doesn't hold this device. */
	reread: () => void;
	/** Calls back with the id of each test the service worker has shown. Returns an unsubscribe. */
	listen: (shown: (testID: string) => void) => () => void;
	newID: () => string;
}

/** Whether the row is drawn: on a device that is on, and on one that reads off once the row has more
 *  to say than "Send one". */
export function pushTestRowShows(state: PushState | null, serverCanPush: boolean, view: PushTestView): boolean {
	if (!serverCanPush) return false;
	return state === 'on' || (state === 'off' && (view.busy || view.shows !== 'ready'));
}

export function createPushTest(deps: PushTestDeps) {
	let view: PushTestView = { shows: 'ready', busy: false, error: '', attempt: 0 };
	/** The newest test's id, until its message has come. */
	let newest: string | null = null;
	/** Its request has yet to answer. */
	let asking = false;
	/** The section draws this device off. */
	let off = false;
	let timer: ReturnType<typeof setTimeout> | null = null;

	const subscribers = new Set<(view: PushTestView) => void>();
	function set(next: Partial<PushTestView>) {
		view = { ...view, ...next };
		for (const run of subscribers) run(view);
	}

	function stopClock() {
		if (timer !== null) clearTimeout(timer);
		timer = null;
	}
	function end(shows: PushTestView['shows'], error = '') {
		stopClock();
		asking = false;
		set({ shows, busy: false, error });
	}
	function begin(): string {
		stopClock();
		newest = deps.newID();
		asking = true;
		set({ busy: true, attempt: view.attempt + 1 });
		return newest;
	}
	const awaited = (id: string) => asking && id === newest;

	function awaitArrival() {
		stopClock();
		asking = false;
		timer = setTimeout(() => {
			timer = setTimeout(() => end('lost'), HELD_MESSAGE_MS);
		}, ARRIVAL_LIMIT_MS);
	}

	function reset() {
		newest = null;
		end('ready');
	}

	const unlisten = deps.listen((id) => {
		if (id !== newest) return;
		newest = null;
		end('arrived');
	});

	return {
		/** The view, as a Svelte store. */
		subscribe(run: (view: PushTestView) => void): () => void {
			subscribers.add(run);
			run(view);
			return () => subscribers.delete(run);
		},

		/** "Send a test" or "Send another". */
		async send() {
			if (view.busy || !['ready', 'no', 'failed'].includes(view.shows)) return;
			const id = begin();
			timer = setTimeout(() => end('failed'), ANSWER_LIMIT_MS);
			let answer: PushTestAnswer;
			try {
				answer = await deps.send(id);
			} catch {
				// Nothing it says is about the device, so "Try again" isn't offered.
				if (awaited(id)) end('failed');
				return;
			}
			if (!awaited(id)) return;
			if (answer === 'sent') awaitArrival();
			else if (answer === 'limited') end('limited');
			else if (answer === 'gone' || answer === 'unknown_device') {
				end('lost');
				deps.reread();
			} else end('failed');
		},

		/** "Try again", offered only for a lost test. */
		async tryAgain() {
			if (view.busy || view.shows !== 'lost') return;
			const id = begin();
			let renewal: Renewal;
			try {
				renewal = await deps.renew(id);
			} catch (e) {
				if (awaited(id)) end('lost', e instanceof ApiError ? e.message : SET_UP_FAILED);
				return;
			}
			if (!awaited(id)) return;
			if (renewal === 'sending') awaitArrival();
			else if (renewal === 'limited') end('limited');
			else if (renewal === 'unavailable') end('failed');
			else reset();
		},

		/** "No" or "Yes" to "Did you see it?". */
		saw(yes: boolean) {
			if (view.shows === 'arrived') set({ shows: yes ? 'yes' : 'no' });
		},

		/** The row is opened. After "Yes" or the limit there is no button, so it starts over, but not on
		 *  a device that reads off, where starting over would take the row away. */
		opened() {
			if (!off && (view.shows === 'yes' || view.shows === 'limited')) set({ shows: 'ready' });
		},

		/** A tap on "Turn both on" or "Turn off both". */
		reset,

		/** What the section draws this browser as. */
		reads(state: PushState | null) {
			off = state === 'off';
			if (state === null || state === 'on' || state === 'off') return;
			if (view.shows !== 'ready' || view.busy) reset();
		},

		/** The page is left. A "Try again" still out finishes by itself. */
		destroy() {
			stopClock();
			newest = null;
			asking = false;
			unlisten();
		},
	};
}

/** The worker's message, sent to every open page once it has shown a test
 *  (lib/notifications/pushReceived.ts). */
export function listenForTests(shown: (testID: string) => void): () => void {
	const worker = typeof navigator === 'undefined' ? undefined : navigator.serviceWorker;
	if (!worker) return () => {};
	const hear = (event: MessageEvent) => {
		const message = event.data as Partial<PushTestShown> | null;
		if (message?.type === 'push-test-shown' && typeof message.test_id === 'string') shown(message.test_id);
	};
	worker.addEventListener('message', hear);
	worker.startMessages?.();
	return () => worker.removeEventListener('message', hear);
}
