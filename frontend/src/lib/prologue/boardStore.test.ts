import { describe, expect, it, vi } from 'vitest';
import { BoardStore, boardToPublish } from './boardStore.svelte';
import type { LiveBoard } from '#lib/components/phases/prologue/TrackBoard.svelte';

const board = (): LiveBoard => ({
	ranked: { power: [1], knowledge: [1], esteem: [1] },
	points: new Map(),
	sealed: [],
});

describe('BoardStore: the Prologue board the title bar’s sheet reads', () => {
	it('holds what the view last published, both halves replaced together', () => {
		const store = new BoardStore();
		expect(store.live).toBeNull();
		expect(store.scores).toBeNull();
		const live = board();
		store.publish(live, null);
		expect(store.live).toBe(live);
		// The choosing gives way to the closing: the old live board must not outlive the mode.
		store.publish(null, [{ player_id: 1, track: 'power', points: 3 }]);
		expect(store.live).toBeNull();
		expect(store.scores).toHaveLength(1);
	});

	it('asks the view for a fresh board as the sheet opens, and is a no-op with no view mounted', () => {
		const store = new BoardStore();
		expect(() => store.refresh()).not.toThrow();
		const reread = vi.fn();
		store.attach(reread);
		store.refresh();
		expect(reread).toHaveBeenCalledTimes(1);
	});

	it('is emptied, and stops refreshing, when the view that owns it unmounts', () => {
		const store = new BoardStore();
		const reread = vi.fn();
		const release = store.attach(reread);
		store.publish(board(), [{ player_id: 1, track: 'power', points: 3 }]);
		release();
		expect(store.live).toBeNull();
		expect(store.scores).toBeNull();
		store.refresh();
		expect(reread).not.toHaveBeenCalled();
	});

	it('a remount attaches before the old view’s teardown runs: the old release neither wipes nor unregisters the new view', () => {
		const store = new BoardStore();
		const first = vi.fn();
		const second = vi.fn();
		const releaseFirst = store.attach(first);
		store.publish(board(), null);
		store.attach(second); // the new view mounts first...
		const mine = board();
		store.publish(mine, null); // ...and publishes
		releaseFirst(); // ...and then the old view's teardown runs
		expect(store.live).toBe(mine);
		store.refresh();
		expect(first).not.toHaveBeenCalled();
		expect(second).toHaveBeenCalledTimes(1);
	});
});

describe('boardToPublish', () => {
	const live = board();
	const scores = [{ player_id: 1, track: 'power' as const, points: 3 }];

	it('is the live board while choosing, once the server’s standing has been read', () => {
		expect(boardToPublish({ mode: 'choosing', ready: true, live, scores })).toEqual({ live, scores: null });
	});

	it('is nothing while the live board is only the all-100 stand-in: before the first read, and after a failed one', () => {
		expect(boardToPublish({ mode: 'choosing', ready: false, live, scores })).toEqual({ live: null, scores: null });
	});

	it('is the kept scores once closing, never the live board', () => {
		expect(boardToPublish({ mode: 'closing', ready: true, live, scores })).toEqual({ live: null, scores });
		expect(boardToPublish({ mode: 'closing', ready: true, live, scores: [] })).toEqual({
			live: null,
			scores: null,
		});
	});
});
