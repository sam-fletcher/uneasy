import { describe, it, expect, vi } from 'vitest';
import { receivePush, type PushPayload, type PushWorker } from './pushReceived';
import type { BadgeTarget } from './appBadge';

const push: PushPayload = { title: 'Uneasy — your move', body: 'Waiting on you', tag: 'game-7', url: '/table/7' };

/** A worker with the given open windows, recording what it was asked to do, in order. */
function fakeWorker(windows: { url: string; focused?: boolean }[] = []) {
	const calls: string[] = [];
	const showNotification = vi.fn(async () => {
		calls.push('show');
	});
	const worker: PushWorker = {
		clients: { matchAll: async () => windows },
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

	it('still updates the badge when the focused table suppresses the notification', async () => {
		const w = fakeWorker(focusedTable);
		await receivePush({ ...push, badge: 2 }, w.worker, w.badge);
		expect(w.calls).toEqual(['badge 2']);
	});

	it('shows the notification over a window that is not focused, or is another page', async () => {
		for (const windows of [
			[{ url: 'https://uneasy.test/table/7', focused: false }],
			[{ url: 'https://uneasy.test/profile', focused: true }],
		]) {
			const w = fakeWorker(windows);
			await receivePush(push, w.worker, w.badge);
			expect(w.calls).toEqual(['show']);
		}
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
