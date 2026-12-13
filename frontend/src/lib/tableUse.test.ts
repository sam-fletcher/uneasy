import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
	trackTableUse,
	SERVER_MIN_GAP_MS,
	USE_EVENTS,
	USE_MEMORY_MS,
	USE_REPORT_GAP_MS,
	type UseDocument,
} from './tableUse';

const MINUTE = 60_000;

/** A document that can be shown, hidden and poked. */
function fakeDoc(visibility: 'visible' | 'hidden' = 'visible') {
	const target = new EventTarget();
	const doc = {
		visibilityState: visibility as DocumentVisibilityState,
		addEventListener: target.addEventListener.bind(target),
		removeEventListener: target.removeEventListener.bind(target),
	};
	return {
		doc: doc as UseDocument,
		fire: (type: string) => target.dispatchEvent(new Event(type)),
		set(state: 'visible' | 'hidden') {
			doc.visibilityState = state;
			target.dispatchEvent(new Event('visibilitychange'));
		},
	};
}

/** A socket that records the age of each report it takes. */
function fakeSocket() {
	const ages: number[] = [];
	const socket = {
		open: true,
		ages,
		send: (msg: object) => {
			if (!socket.open) return false;
			const { type, payload } = msg as { type: string; payload: { seconds_ago: number } };
			expect(type).toBe('table.used');
			ages.push(payload.seconds_ago);
			return true;
		},
	};
	return socket;
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const wait = (ms: number) => vi.advanceTimersByTime(ms);

/** A table opened in a visible tab, its socket connected. */
function opened(visibility: 'visible' | 'hidden' = 'visible') {
	const page = fakeDoc(visibility);
	const socket = fakeSocket();
	const use = trackTableUse(page.doc);
	use.connected(socket.send);
	return { page, socket, use };
}

describe('trackTableUse: what counts', () => {
	it('counts opening the table in a visible tab', () => {
		expect(opened().socket.ages).toEqual([0]);
	});

	it('sends nothing for a tab opened hidden, until it is first shown', () => {
		const { page, socket } = opened('hidden');
		wait(10 * MINUTE);
		page.fire('pointerdown');
		expect(socket.ages).toEqual([]);

		page.set('visible');
		expect(socket.ages).toEqual([0]);
	});

	it.each(USE_EVENTS)('counts %s', (type) => {
		const { page, socket } = opened();
		wait(USE_REPORT_GAP_MS);
		page.fire(type);
		expect(socket.ages).toEqual([0, 0]);
	});

	// The chat feed raises `scroll` by itself when a message arrives.
	it.each(['pointermove', 'mousemove', 'scroll', 'focus'])('does not count %s', (type) => {
		const { page, socket } = opened();
		wait(USE_REPORT_GAP_MS);
		page.fire(type);
		expect(socket.ages).toEqual([0]);
	});

	it('sends nothing while a visible tab is left untouched', () => {
		const { socket } = opened();
		wait(8 * 60 * MINUTE);
		expect(socket.ages).toEqual([0]);
	});

	it('stops listening', () => {
		const { page, socket, use } = opened();
		use.stop();
		wait(USE_REPORT_GAP_MS);
		page.fire('keydown');
		page.set('visible');
		expect(socket.ages).toEqual([0]);
	});
});

describe('trackTableUse: the throttle', () => {
	it('reports at most once in five minutes however much is typed', () => {
		const { page, socket } = opened();
		for (let i = 0; i < 29; i++) {
			wait(10_000);
			page.fire('keydown');
		}
		expect(socket.ages).toEqual([0]);

		wait(10_000);
		page.fire('keydown');
		expect(socket.ages).toEqual([0, 0]);
	});
});

describe('trackTableUse: a reconnect', () => {
	it('sends how old the last use is, not "now"', () => {
		const { socket, use } = opened();
		wait(30 * MINUTE);
		use.connected(socket.send);
		expect(socket.ages).toEqual([0, 30 * 60]);
	});

	// The owner's check: the game left open overnight, then a morning deploy.
	it('stops counting an untouched visible tab an hour after its last input', () => {
		const { page, socket, use } = opened();
		wait(20 * MINUTE);
		page.fire('pointerdown');

		wait(USE_MEMORY_MS - MINUTE);
		use.connected(socket.send);
		wait(MINUTE);
		use.connected(socket.send);
		wait(9 * 60 * MINUTE);
		use.connected(socket.send);

		expect(socket.ages).toEqual([0, 0, 59 * 60]);
	});

	it('sends nothing for a tab that was never shown', () => {
		const { socket, use } = opened('hidden');
		use.connected(socket.send);
		expect(socket.ages).toEqual([]);
	});

	it('reports input made while the socket was down', () => {
		const { page, socket, use } = opened();
		wait(USE_REPORT_GAP_MS);
		socket.open = false;
		page.fire('pointerdown');
		wait(2 * MINUTE);
		socket.open = true;
		use.connected(socket.send);
		expect(socket.ages).toEqual([0, 2 * 60]);
	});

	it('reports new input soon after an old use, but not within the server’s gap', () => {
		const { page, socket, use } = opened();
		wait(30 * MINUTE);
		use.connected(socket.send);

		wait(SERVER_MIN_GAP_MS - 1);
		page.fire('pointerdown');
		expect(socket.ages).toEqual([0, 30 * 60]);

		wait(1);
		page.fire('pointerdown');
		expect(socket.ages).toEqual([0, 30 * 60, 0]);
	});
});
