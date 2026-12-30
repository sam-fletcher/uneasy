import { describe, it, expect, vi } from 'vitest';
import { inflateSync } from 'node:zlib';
import { openFromNotification, receivePush, STATUS_BAR_ICON, type PushPayload, type PushWorker } from './pushReceived';
import type { BadgeTarget } from './appBadge';

const push: PushPayload = { title: 'Uneasy — your move', body: 'Waiting on you', tag: 'game-7', url: '/table/7' };

const origin = 'https://uneasy.test';

/** An open page at this path, recording what the worker asks of it. */
function page(path: string, calls: string[] = []) {
	return {
		url: origin + path,
		focused: false,
		postMessage: vi.fn((message: unknown) => {
			calls.push(`message ${JSON.stringify(message)}`);
		}),
		focus: vi.fn(async () => {
			calls.push(`focus ${path}`);
		}),
	};
}

/** A worker, recording what it was asked to do, in order. */
function fakeWorker(pages: ReturnType<typeof page>[] = [], calls: string[] = []) {
	const showNotification = vi.fn(async () => {
		calls.push('show');
	});
	const openWindow = vi.fn(async (url: string) => {
		calls.push(`open ${url}`);
	});
	const matchAll = vi.fn(async () => pages);
	const worker: PushWorker = {
		registration: { showNotification },
		clients: { matchAll, openWindow },
		location: { origin },
	};
	const badge = {
		setAppBadge: vi.fn(async (n: number) => {
			calls.push(`badge ${n}`);
		}),
		clearAppBadge: vi.fn(async () => {
			calls.push('badge cleared');
		}),
	} satisfies BadgeTarget;
	return { worker, badge, calls, showNotification, openWindow, matchAll };
}

/** How opaque a PNG is at a point, 0 to 255. Reads 8-bit RGBA, not interlaced. */
function pngAlpha(png: Buffer): (x: number, y: number) => number {
	expect([png[24], png[25], png[28]], '8-bit RGBA, not interlaced').toEqual([8, 6, 0]);
	const data: Buffer[] = [];
	for (let at = 8; at < png.length; at += png.readUInt32BE(at) + 12) {
		if (png.toString('latin1', at + 4, at + 8) === 'IDAT')
			data.push(png.subarray(at + 8, at + 8 + png.readUInt32BE(at)));
	}
	const raw = inflateSync(Buffer.concat(data));
	const row = png.readUInt32BE(16) * 4;
	// Each row is stored as differences from the pixels left (a), above (b) and above left (c).
	const px = new Uint8Array(row * png.readUInt32BE(20));
	for (let i = 0; i < px.length; i++) {
		const x = i % row;
		const start = Math.floor(i / row) * (row + 1);
		const a = x >= 4 ? px[i - 4] : 0;
		const b = i >= row ? px[i - row] : 0;
		const c = x >= 4 && i >= row ? px[i - row - 4] : 0;
		const [da, db, dc] = [Math.abs(b - c), Math.abs(a - c), Math.abs(a + b - 2 * c)];
		const nearest = da <= db && da <= dc ? a : db <= dc ? b : c;
		px[i] = raw[start + 1 + x] + [0, a, b, (a + b) >> 1, nearest][raw[start]];
	}
	return (x, y) => px[y * row + x * 4 + 3];
}

describe('STATUS_BAR_ICON', () => {
	const inline = 'data:image/png;base64,';

	it('is carried in the worker, so that no push waits on a download', () => {
		expect(STATUS_BAR_ICON.startsWith(inline)).toBe(true);
	});

	// Android draws whatever isn't transparent, so a crown on a tile is a solid block, and
	// nothing says so. The gaps between the peaks show it even when a tile's corners are round.
	it('is a crown on nothing: solid in the middle, clear between the peaks', () => {
		const alpha = pngAlpha(Buffer.from(STATUS_BAR_ICON.slice(inline.length), 'base64'));
		expect({ middle: alpha(48, 60), left: alpha(28, 36), right: alpha(68, 36) }).toEqual({
			middle: 255,
			left: 0,
			right: 0,
		});
	});
});

describe('receivePush', () => {
	it('sets the badge from the payload and shows the notification', async () => {
		const w = fakeWorker();
		await receivePush({ ...push, badge: 3 }, w.worker, w.badge);
		expect(w.calls).toEqual(['badge 3', 'show']);
		expect(w.showNotification).toHaveBeenCalledWith(push.title, {
			body: push.body,
			badge: STATUS_BAR_ICON,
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
		// A window at the push's own address is open and focused. The old code
		// returned here without showing anything.
		const w = fakeWorker([{ ...page('/table/7'), focused: true }]);
		await receivePush({ ...push, badge: 2 }, w.worker, w.badge);
		expect(w.calls).toEqual(['badge 2', 'show']);
		expect(w.showNotification).toHaveBeenCalledWith(push.title, {
			body: push.body,
			badge: STATUS_BAR_ICON,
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

const test: PushPayload = {
	title: 'Test notification',
	body: 'This device can hear from your tables.',
	tag: 'test',
	url: '/profile',
	test_id: 'abc-123',
};

describe('receivePush, a test notification', () => {
	it('tells every open page its id, after the notification is shown', async () => {
		const calls: string[] = [];
		const pages = [page('/profile', calls), page('/table/7', calls)];
		const w = fakeWorker(pages, calls);
		await receivePush(test, w.worker, w.badge);
		const message = 'message {"type":"push-test-shown","test_id":"abc-123"}';
		// No badge in the payload, so the icon is left alone.
		expect(w.calls).toEqual(['show', message, message]);
		expect(w.matchAll).toHaveBeenCalledWith({ type: 'window', includeUncontrolled: true });
	});

	it('tells nobody when the notification could not be shown', async () => {
		const open = page('/profile');
		const w = fakeWorker([open]);
		w.showNotification.mockRejectedValueOnce(new Error('no permission'));
		await expect(receivePush(test, w.worker, w.badge)).rejects.toThrow('no permission');
		expect(open.postMessage).not.toHaveBeenCalled();
	});

	it('tells nobody of a push with no id, or one that is not text', async () => {
		for (const id of [undefined, '', 7]) {
			const open = page('/profile');
			const w = fakeWorker([open]);
			await receivePush({ ...push, test_id: id as string }, w.worker, w.badge);
			expect(open.postMessage).not.toHaveBeenCalled();
			expect(w.showNotification).toHaveBeenCalledTimes(1);
		}
	});
});

describe('openFromNotification', () => {
	it('focuses a page showing the path, whatever hash it has moved to', async () => {
		const open = page('/profile#notifications');
		const w = fakeWorker([open]);
		await openFromNotification('/profile', w.worker);
		expect(w.calls).toEqual([]);
		expect(open.focus).toHaveBeenCalledTimes(1);
	});

	it("focuses a table's own page, and not another table's", async () => {
		const calls: string[] = [];
		const w = fakeWorker([page('/table/77', calls), page('/table/7', calls)], calls);
		await openFromNotification('/table/7', w.worker);
		expect(w.calls).toEqual(['focus /table/7']);
	});

	it('opens a window when no page shows the path', async () => {
		const w = fakeWorker([page('/table/77'), page('/')]);
		await openFromNotification('/table/7', w.worker);
		expect(w.openWindow).toHaveBeenCalledWith(`${origin}/table/7`);
		expect(w.calls).toEqual([`open ${origin}/table/7`]);
	});
});
