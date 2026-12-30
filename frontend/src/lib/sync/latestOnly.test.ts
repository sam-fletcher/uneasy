import { describe, expect, it } from 'vitest';
import { latestOnly } from './latestOnly';

// A promise the test settles by hand, so two calls can answer in either order.
function deferred<T>() {
	let resolve!: (v: T) => void;
	let reject!: (e: unknown) => void;
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

describe('latestOnly: only the newest call may land', () => {
	it('drops an older answer that arrives after a newer one', async () => {
		const first = deferred<string>();
		const second = deferred<string>();
		const queue = [first, second];
		const seen: string[] = [];
		const run = latestOnly(
			() => queue.shift()!.promise,
			(v) => seen.push(v),
			() => seen.push('error'),
		);

		const a = run();
		const b = run();
		second.resolve('round 2');
		await b;
		first.resolve('round 1');
		await a;

		expect(seen).toEqual(['round 2']);
	});

	it('drops an older answer that lands first too: it is stale the moment a newer call starts', async () => {
		const first = deferred<string>();
		const second = deferred<string>();
		const queue = [first, second];
		const seen: string[] = [];
		const run = latestOnly(
			() => queue.shift()!.promise,
			(v) => seen.push(v),
			() => seen.push('error'),
		);

		const a = run();
		const b = run();
		first.resolve('round 1');
		await a;
		second.resolve('round 2');
		await b;

		expect(seen).toEqual(['round 2']);
	});

	it("drops the failure of an older call, and reports the newest one's", async () => {
		const first = deferred<string>();
		const second = deferred<string>();
		const queue = [first, second];
		const errors: unknown[] = [];
		const run = latestOnly(
			() => queue.shift()!.promise,
			() => {},
			(e) => errors.push(e),
		);

		const a = run();
		const b = run();
		first.reject(new Error('old'));
		await a;
		second.reject(new Error('new'));
		await b;

		expect(errors).toHaveLength(1);
		expect((errors[0] as Error).message).toBe('new');
	});

	it('a lone call applies', async () => {
		const seen: number[] = [];
		await latestOnly(
			async () => 7,
			(v) => seen.push(v),
			() => {},
		)();
		expect(seen).toEqual([7]);
	});
});
