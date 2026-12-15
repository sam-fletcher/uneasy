import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { refresher } from './refresher';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

/** A loader whose answers the test gives by hand, in the order it asks. */
function loader() {
	const asked: { ok: (v: string) => void; fail: () => void }[] = [];
	const load = () =>
		new Promise<string>((ok, fail) => {
			asked.push({ ok, fail: () => fail(new Error('down')) });
		});
	return { asked, load };
}
function make() {
	const l = loader();
	const landed: string[] = [];
	const errors: string[] = [];
	const r = refresher(
		l.load,
		(v) => landed.push(v),
		(e) => errors.push((e as Error).message),
		3000,
	);
	return { ...l, landed, errors, r };
}
const settle = () => vi.advanceTimersByTimeAsync(0);

describe('refresher', () => {
	it('a failed read assigns nothing and is asked again once, after the delay', async () => {
		const t = make();
		void t.r.refresh();
		t.asked[0].fail();
		await settle();
		expect(t.landed).toEqual([]);
		expect(t.errors).toEqual(['down']);
		expect(t.asked).toHaveLength(1);
		await vi.advanceTimersByTimeAsync(3000);
		expect(t.asked, 'the retry').toHaveLength(2);
		t.asked[1].fail(); // the retry fails too
		await settle();
		await vi.advanceTimersByTimeAsync(60_000);
		expect(t.asked, 'asked twice in all, never for ever').toHaveLength(2);
	});

	it('an outside reason to read makes the budget whole again (the read after the spent retry gets a retry of its own)', async () => {
		const t = make();
		void t.r.refresh();
		t.asked[0].fail();
		await settle();
		await vi.advanceTimersByTimeAsync(3000);
		t.asked[1].fail();
		await settle(); // the budget is spent
		void t.r.refresh(); // an event, a resync, the player's own move
		t.asked[2].fail();
		await settle();
		await vi.advanceTimersByTimeAsync(3000);
		expect(t.asked, 'asked again').toHaveLength(4);
		t.asked[3].ok('caught up');
		await settle();
		expect(t.landed).toEqual(['caught up']);
	});

	it('an outside reason to read drops a retry that is waiting', async () => {
		const t = make();
		void t.r.refresh();
		t.asked[0].fail();
		await settle();
		void t.r.refresh(); // before the retry is due
		t.asked[1].ok('fresh');
		await settle();
		await vi.advanceTimersByTimeAsync(60_000);
		expect(t.asked, 'the waiting retry did not go out').toHaveLength(2);
	});

	it('a read that succeeds makes the budget whole too', async () => {
		const t = make();
		void t.r.refresh();
		t.asked[0].fail();
		await settle();
		await vi.advanceTimersByTimeAsync(3000);
		t.asked[1].ok('found'); // the retry lands
		await settle();
		expect(t.landed).toEqual(['found']);
		void t.r.refresh();
		t.asked[2].fail();
		await settle();
		await vi.advanceTimersByTimeAsync(3000);
		expect(t.asked, 'the next failure has its retry').toHaveLength(4);
	});

	it('only the newest read lands, and an older one failing neither reports nor retries', async () => {
		const t = make();
		void t.r.refresh();
		void t.r.refresh();
		t.asked[1].ok('newer');
		await settle();
		t.asked[0].ok('older'); // answers last
		await settle();
		expect(t.landed).toEqual(['newer']);

		const u = make();
		void u.r.refresh();
		void u.r.refresh();
		u.asked[1].ok('newer');
		await settle();
		u.asked[0].fail();
		await settle();
		await vi.advanceTimersByTimeAsync(60_000);
		expect(u.errors, 'a stale failure says nothing').toEqual([]);
		expect(u.asked, 'and asks nothing').toHaveLength(2);
	});

	it('nothing is asked after destroy, even by a read that answers late', async () => {
		const t = make();
		void t.r.refresh();
		t.asked[0].fail();
		await settle();
		t.r.destroy();
		await vi.advanceTimersByTimeAsync(60_000);
		expect(t.asked).toHaveLength(1);

		const u = make();
		void u.r.refresh();
		u.r.destroy();
		u.asked[0].fail(); // late
		await settle();
		await vi.advanceTimersByTimeAsync(60_000);
		expect(u.asked).toHaveLength(1);
	});
});
