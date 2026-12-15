import { describe, it, expect } from 'vitest';
import type { Asset } from '#lib/api/index.js';
import { createAssetReads, MAX_ASSET_READS } from './assetReads';

// Each test holds the answers by hand and lets them land in one chosen order, so the order is pinned
// rather than hoped for (no timers, no real network).

const asset = (id: number, is_leveraged: boolean) => ({ id, is_leveraged }) as Asset;

/** A read whose answers are handed out by the test, one `answer()` per call, in the order it chooses. */
function heldReads() {
	const waiting: ((a: Asset[]) => void)[] = [];
	return {
		read: () => new Promise<{ assets: Asset[] }>((resolve) => waiting.push((assets) => resolve({ assets }))),
		get out() {
			return waiting.length;
		},
		answer(i: number, assets: Asset[]) {
			waiting[i](assets);
		},
	};
}
const tick = () => new Promise((r) => setTimeout(r, 0));

describe('assetReads', () => {
	it('returns a read that no event overlapped, as it is', async () => {
		const reads = createAssetReads();
		const held = heldReads();
		const p = reads.read(held.read);
		held.answer(0, [asset(1, false)]);
		expect((await p).assets).toEqual([asset(1, false)]);
		expect(held.out).toBe(1);
	});

	it('does not count an event that landed before the read went out', async () => {
		const reads = createAssetReads();
		reads.touch();
		const held = heldReads();
		const p = reads.read(held.read);
		held.answer(0, [asset(1, true)]);
		await p;
		expect(held.out).toBe(1);
	});

	it('drops an answer an event overlapped and returns the next read, which starts after the event', async () => {
		const reads = createAssetReads();
		const held = heldReads();
		const p = reads.read(held.read);
		// the server answered the first read before carol's leverage; her asset.leveraged arrives first
		reads.touch();
		held.answer(0, [asset(1, false)]);
		await tick();
		expect(held.out).toBe(2); // read again: the stale answer was not returned
		held.answer(1, [asset(1, true)]);
		expect((await p).assets).toEqual([asset(1, true)]);
	});

	it('reads again for an event that lands while the second read is out', async () => {
		const reads = createAssetReads();
		const held = heldReads();
		const p = reads.read(held.read);
		reads.touch();
		held.answer(0, [asset(1, false)]);
		await tick();
		reads.touch();
		held.answer(1, [asset(1, false)]);
		await tick();
		expect(held.out).toBe(3);
		held.answer(2, [asset(1, true)]);
		expect((await p).assets).toEqual([asset(1, true)]);
	});

	it('gives up after MAX_ASSET_READS and returns the newest answer, so a busy socket cannot hold a load for ever', async () => {
		const reads = createAssetReads();
		const held = heldReads();
		const p = reads.read(held.read);
		for (let i = 0; i < MAX_ASSET_READS; i++) {
			reads.touch();
			held.answer(i, [asset(1, i === MAX_ASSET_READS - 1)]);
			await tick();
		}
		expect(held.out).toBe(MAX_ASSET_READS);
		expect((await p).assets).toEqual([asset(1, true)]);
	});

	it("rejects with the read's own failure and does not read again", async () => {
		const reads = createAssetReads();
		let calls = 0;
		await expect(
			reads.read(() => {
				calls++;
				return Promise.reject(new Error('offline'));
			}),
		).rejects.toThrow('offline');
		expect(calls).toBe(1);
	});

	it('keeps two overlapping reads apart: each judges only the events since it went out', async () => {
		const reads = createAssetReads();
		const held = heldReads();
		const first = reads.read(held.read);
		reads.touch();
		const second = reads.read(held.read); // out after the event
		held.answer(1, [asset(1, true)]);
		expect((await second).assets).toEqual([asset(1, true)]);
		held.answer(0, [asset(1, false)]);
		await tick();
		expect(held.out).toBe(3); // the first one's answer predates the event, so it reads again
		held.answer(2, [asset(1, true)]);
		expect((await first).assets).toEqual([asset(1, true)]);
	});
});
