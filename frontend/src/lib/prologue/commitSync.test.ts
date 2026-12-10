import { describe, expect, it } from 'vitest';
import { CommitSync } from './commitSync';

// A screen holding `held`, a server holding `server`, and a POST that lands when the test says so.
function rig() {
	const sync = new CommitSync();
	const rows = { held: [] as number[], server: [] as number[] };
	const posts: number[][] = [];
	const pending: (() => void)[] = [];
	const send = () => {
		const body = [...rows.held];
		posts.push(body);
		return new Promise<void>((resolve) =>
			pending.push(() => {
				rows.server = body;
				resolve();
			}),
		);
	};
	const tap = (id: number) => {
		rows.held = [...rows.held, id];
		sync.markDirty('power');
		void sync.flush(send, () => {});
	};
	// What the page does with a broadcast about the viewer's own track.
	const echo = (ids: number[]) => {
		if (!sync.ignoresEcho(1, 1)) rows.held = ids;
	};
	return { sync, rows, posts, pending, tap, echo };
}

describe('two quick taps, with the first one echoed back between them', () => {
	it('keeps both: the echo of the first POST does not reset the screen', async () => {
		const r = rig();
		r.tap(3);
		r.tap(5); // while POST 1 is in flight
		r.echo([3]); // the server's broadcast of POST 1, ahead of its HTTP response
		expect(r.rows.held).toEqual([3, 5]);
		r.pending.shift()!(); // POST 1 lands
		await Promise.resolve();
		await Promise.resolve();
		expect(r.posts).toEqual([[3], [3, 5]]); // the loop sent the newer state
		r.pending.shift()!();
		await Promise.resolve();
		await Promise.resolve();
		expect(r.rows.server).toEqual([3, 5]);
		expect(r.sync.busy).toBe(false);
	});

	it("applies other players' echoes, and the viewer's own once nothing is in flight", async () => {
		const r = rig();
		expect(r.sync.ignoresEcho(1, 2)).toBe(false); // someone else's, always applied
		r.tap(3);
		expect(r.sync.ignoresEcho(1, 2)).toBe(false);
		expect(r.sync.ignoresEcho(1, 1)).toBe(true);
		r.pending.shift()!();
		await Promise.resolve();
		await Promise.resolve();
		expect(r.sync.ignoresEcho(1, 1)).toBe(false);
		expect(r.sync.ignoresEcho(null, 1)).toBe(false); // a spectator has no own echo
	});

	it('clears the dirt and reports when a POST fails, so the caller can reload', async () => {
		const sync = new CommitSync();
		let seen: unknown = null;
		sync.markDirty('power');
		await sync.flush(
			() => Promise.reject(new Error('refused')),
			(e) => (seen = e),
		);
		expect((seen as Error).message).toBe('refused');
		expect(sync.busy).toBe(false);
	});
});
