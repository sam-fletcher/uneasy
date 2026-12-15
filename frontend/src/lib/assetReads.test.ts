import { describe, it, expect } from 'vitest';
import type { Asset } from '#lib/api/index.js';
import { createAssetReads } from './assetReads';

// Each test plays the order of sends, socket writes and landings by hand, so the order is pinned
// rather than hoped for (no timers, no network).

const asset = (id: number, is_leveraged = false) => ({ id, is_leveraged }) as Asset;
const flags = (list: Asset[] | null) => list?.map((a) => `${a.id}:${a.is_leveraged ? 'lev' : 'free'}`);

/** The socket's write, as the page's setter does it: a copy of the list with one asset replaced or added. */
function socketSets(reads: ReturnType<typeof createAssetReads>, screen: Asset[], changed: Asset): Asset[] {
	const next = screen.some((a) => a.id === changed.id)
		? screen.map((a) => (a.id === changed.id ? changed : a))
		: [...screen, changed];
	reads.wrote(screen, next);
	return next;
}

describe('assetReads', () => {
	it('applies an answer no event overlapped, whole', () => {
		const reads = createAssetReads();
		const t = reads.send();
		expect(flags(reads.land(t, [asset(1), asset(2, true)], [asset(1)]))).toEqual(['1:free', '2:lev']);
	});

	it('does not count an event that landed before the read went out', () => {
		const reads = createAssetReads();
		let screen = [asset(1)];
		screen = socketSets(reads, screen, asset(1, true));
		const t = reads.send();
		expect(flags(reads.land(t, [asset(1, true)], screen))).toEqual(['1:lev']);
	});

	it("keeps the screen's copy of an asset the socket changed after the read went out", () => {
		const reads = createAssetReads();
		let screen = [asset(1), asset(2)];
		const t = reads.send(); // the server answers before carol's leverage ...
		screen = socketSets(reads, screen, asset(1, true)); // ... and her event arrives first
		expect(flags(reads.land(t, [asset(1), asset(2)], screen))).toEqual(['1:lev', '2:free']);
	});

	it('takes every other asset from the answer: what no event said comes only from the read', () => {
		const reads = createAssetReads();
		let screen = [asset(1), asset(2)];
		const t = reads.send();
		screen = socketSets(reads, screen, asset(1, true));
		// asset 2 changed on the server with no event the page heard; asset 3 is new to the page
		expect(flags(reads.land(t, [asset(1), asset(2, true), asset(3)], screen))).toEqual(['1:lev', '2:lev', '3:free']);
	});

	it('keeps an asset only the screen has, whether the socket brought it or the page appended it itself', () => {
		const reads = createAssetReads();
		let screen = [asset(1)];
		const t = reads.send();
		screen = socketSets(reads, screen, asset(7)); // a peer made by an event
		screen = [...screen, asset(8)]; // a peer the page appended itself (the Prologue's closing): no write noticed
		expect(flags(reads.land(t, [asset(1)], screen))).toEqual(['1:free', '7:free', '8:free']);
	});

	it('decides in the tick that assigns: an event between the answer landing and the assignment still counts', () => {
		const reads = createAssetReads();
		let screen = [asset(1)];
		const t = reads.send();
		// the answer is in hand, but the page's other reads hold the assignment back, and the event comes
		screen = socketSets(reads, screen, asset(1, true));
		expect(flags(reads.land(t, [asset(1)], screen))).toEqual(['1:lev']);
	});

	it('events on every read: each answer is merged on its own, and the screen ends as the server is', () => {
		const reads = createAssetReads();
		const server = [asset(1), asset(2), asset(3)];
		let screen = [...server];
		for (let i = 0; i < 6; i++) {
			const t = reads.send();
			const answer = server.map((a) => ({ ...a })); // the server answers now ...
			const leveraged = asset(1 + (i % 3), true);
			server[i % 3] = leveraged; // ... and changes one more asset before the answer lands
			screen = socketSets(reads, screen, leveraged); // whose event reaches the page first
			screen = reads.land(t, answer, screen) ?? screen;
		}
		expect(flags(screen)).toEqual(['1:lev', '2:lev', '3:lev']);
	});

	it('two reads landing in order: both apply', () => {
		const reads = createAssetReads();
		const first = reads.send();
		const second = reads.send();
		const a = reads.land(first, [asset(1)], []);
		expect(flags(a)).toEqual(['1:free']);
		expect(flags(reads.land(second, [asset(1), asset(2)], a!))).toEqual(['1:free', '2:free']);
	});

	it('two reads landing the other way: the older one is dropped, so it cannot take back what the newer brought', () => {
		const reads = createAssetReads();
		const older = reads.send();
		const newer = reads.send();
		const screen = reads.land(newer, [asset(1), asset(2)], [asset(1)])!;
		expect(reads.land(older, [asset(1)], screen)).toBeNull();
		expect(flags(screen)).toEqual(['1:free', '2:free']);
	});

	it('an older read that lands first still applies; the newer one lands after it', () => {
		const reads = createAssetReads();
		const older = reads.send();
		const newer = reads.send();
		const a = reads.land(older, [asset(1)], [])!;
		expect(flags(reads.land(newer, [asset(1), asset(2)], a))).toEqual(['1:free', '2:free']);
	});
});
