import { describe, it, expect, vi } from 'vitest';
import { receivePush, type PushPayload, type PushWorker } from './pushReceived';
import type { BadgeTarget } from './appBadge';

const push: PushPayload = { title: 'Uneasy — your move', body: 'Waiting on you', tag: 'game-7', url: '/table/7' };

/** A worker, recording what it was asked to do, in order. */
function fakeWorker() {
	const calls: string[] = [];
	const showNotification = vi.fn(async () => {
		calls.push('show');
	});
	const worker: PushWorker = {
		registration: { showNotification },
	};
	const badge = {
		setAppBadge: vi.fn(async (n: number) => {
			calls.push(`badge ${n}`);
		}),
		clearAppBadge: vi.fn(async () => {
			calls.push('badge cleared');
		}),
	} satisfies BadgeTarget;
	return { worker, badge, calls, showNotification };
}

const focusedTable = [{ url: 'https://uneasy.test/table/7', focused: true }];

describe('receivePush', () => {
	it('sets the badge from the payload and shows the notification', async () => {
		const w = fakeWorker();
		await receivePush({ ...push, badge: 3 }, w.worker, w.badge);
		expect(w.calls).toEqual(['badge 3', 'show']);
		expect(w.showNotification).toHaveBeenCalledWith(push.title, {
			body: push.body,
			tag: push.tag,
			renotify: true,
			data: { url: push.url },
		});
	});

	it('clears the badge at 0', async () => {
		const w = fakeWorker();
		await receivePush({ ...push, badge: 0 }, w.worker, w.badge);
		expect(w.calls).toEqual(['badge cleared', 'show']);
	});

	it("leaves the badge alone for an older server's push, which has none", async () => {
		const w = fakeWorker();
		await receivePush(push, w.worker, w.badge);
		expect(w.calls).toEqual(['show']);
	});

	it('shows the notification, after the badge, even when its page is open and focused', async () => {
		const w = fakeWorker();
		// A window at the push's own address is open and focused. The old code
		// returned here without showing anything.
		const worker = { ...w.worker, clients: { matchAll: async () => focusedTable } };
		await receivePush({ ...push, badge: 2 }, worker, w.badge);
		expect(w.calls).toEqual(['badge 2', 'show']);
		expect(w.showNotification).toHaveBeenCalledWith(push.title, {
			body: push.body,
			tag: push.tag,
			renotify: true,
			data: { url: push.url },
		});
	});

	it('shows the notification where the browser has no badge, or refuses it', async () => {
		for (const target of [
			{},
			{ setAppBadge: () => Promise.reject(new Error('not allowed')) },
			{
				setAppBadge: () => {
					throw new TypeError('not a function of this object');
				},
			},
		] satisfies BadgeTarget[]) {
			const w = fakeWorker();
			await receivePush({ ...push, badge: 1 }, w.worker, target);
			expect(w.calls).toEqual(['show']);
		}
	});
});
