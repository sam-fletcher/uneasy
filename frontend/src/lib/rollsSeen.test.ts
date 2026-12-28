import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ASKING_MS, createRollsSeen, FIRST_PAINT_WAIT_MS, TRY_AGAIN_MS } from './rollsSeen.svelte';

interface Answer {
	seen_roll_ids: number[];
	unseen_roll_ids: number[];
}
const answer = (seen: number[] = [], unseen: number[] = []): Answer => ({
	seen_roll_ids: seen,
	unseen_roll_ids: unseen,
});

/** A request the test answers when it chooses. */
function held<T>() {
	let resolve!: (value: T) => void;
	let reject!: (error: unknown) => void;
	const promise = new Promise<T>((yes, no) => {
		resolve = yes;
		reject = no;
	});
	return { promise, resolve, reject };
}

function setup() {
	const lists: ReturnType<typeof held<Answer>>[] = [];
	const marks: (ReturnType<typeof held<void>> & { rollID: number })[] = [];
	const store = createRollsSeen(() => 7, {
		list: () => {
			const request = held<Answer>();
			lists.push(request);
			return request.promise;
		},
		mark: (_game, rollID) => {
			const request = { ...held<void>(), rollID };
			marks.push(request);
			return request.promise;
		},
	});
	return { store, lists, marks };
}

/** Lets the answers given so far be acted on. */
const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => void vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('rollsSeen: what a list says', () => {
	it('keeps a roll back until a list has named it, then says which kind it is', async () => {
		const { store, lists } = setup();
		void store.load();
		expect(store.state(1)).toBe('asking');
		lists[0].resolve(answer([1], [2]));
		await settle();
		expect([store.state(1), store.state(2), store.state(3)]).toEqual(['seen', 'unseen', 'asking']);
	});

	it('never takes a roll for seen because a list sent before it landed does not name it', async () => {
		const { store, lists } = setup();
		void store.load();
		// Roll 9 resolves while that list is out: the chat draws its line and asks.
		store.ask([9]);
		lists[0].resolve(answer([1]));
		await settle();
		expect(store.state(9)).toBe('asking');
		lists[1].resolve(answer([1], [9]));
		await settle();
		expect(store.state(9)).toBe('unseen');
	});

	it('asks once about a roll however often it is drawn, and not about one a list has named', async () => {
		const { store, lists } = setup();
		void store.load();
		lists[0].resolve(answer([1], [2]));
		await settle();
		store.ask([1, 2]);
		expect(lists).toHaveLength(1);
		store.ask([3]);
		store.ask([3]);
		expect(lists).toHaveLength(2);
	});

	it('takes nothing back when an older list answers after a mark', async () => {
		const { store, lists } = setup();
		void store.load();
		store.mark(5);
		lists[0].resolve(answer([], [5]));
		await settle();
		expect(store.state(5)).toBe('seen');
	});
});

describe('rollsSeen: reveal and mark', () => {
	it('shows a fallen roll on this page without telling the server, and tells it at the close', async () => {
		const { store, lists, marks } = setup();
		void store.load();
		lists[0].resolve(answer([], [5]));
		await settle();
		store.reveal(5);
		expect(store.state(5)).toBe('revealed');
		expect(marks).toHaveLength(0);
		store.mark(5);
		expect(store.state(5)).toBe('seen');
		expect(marks.map((m) => m.rollID)).toEqual([5]);
	});

	it('sends nothing for a roll the server already has as seen', async () => {
		const { store, lists, marks } = setup();
		void store.load();
		lists[0].resolve(answer([5]));
		await settle();
		store.reveal(5);
		store.mark(5);
		expect(store.state(5)).toBe('seen');
		expect(marks).toHaveLength(0);
	});

	it('keeps a roll seen when the mark fails, sends it once more, and again when the player comes back', async () => {
		const { store, marks } = setup();
		store.mark(5);
		marks[0].reject(new Error('offline'));
		await settle();
		expect(store.state(5)).toBe('seen');
		await vi.advanceTimersByTimeAsync(TRY_AGAIN_MS);
		expect(marks).toHaveLength(2);
		marks[1].reject(new Error('offline'));
		await vi.advanceTimersByTimeAsync(TRY_AGAIN_MS * 3);
		expect(marks).toHaveLength(2);
		store.reread();
		expect(marks).toHaveLength(3);
		marks[2].resolve();
		await settle();
		store.reread();
		expect(marks).toHaveLength(3);
	});

	it('is unseen again after a reload when the mark never landed', async () => {
		const before = setup();
		before.store.mark(5);
		before.marks[0].reject(new Error('offline'));
		await settle();
		before.store.destroy();

		const after = setup();
		void after.store.load();
		after.lists[0].resolve(answer([], [5]));
		await settle();
		expect(after.store.state(5)).toBe('unseen');
	});
});

describe('rollsSeen: hearing the sheet close', () => {
	it('tells a listener of every mark, one of a roll already seen included, until it stops listening', async () => {
		const { store, lists } = setup();
		void store.load();
		lists[0].resolve(answer([5]));
		await settle();
		const heard: number[] = [];
		const stop = store.onMarked((id) => heard.push(id));
		store.reveal(6);
		store.mark(5);
		store.mark(6);
		stop();
		store.mark(7);
		expect(heard).toEqual([5, 6]);
	});
});

describe('rollsSeen: a read that fails or is slow', () => {
	it('offers the dice for a roll it could not ask about, and asks once more', async () => {
		const { store, lists } = setup();
		store.ask([5]);
		lists[0].reject(new Error('offline'));
		await settle();
		expect(store.state(5)).toBe('unseen');
		await vi.advanceTimersByTimeAsync(TRY_AGAIN_MS);
		lists[1].resolve(answer([5]));
		await settle();
		expect(store.state(5)).toBe('seen');
	});

	it('holds the load until the list answers', async () => {
		const { store, lists } = setup();
		let done = false;
		void store.load().then(() => (done = true));
		await settle();
		expect(done).toBe(false);
		lists[0].resolve(answer());
		await settle();
		expect(done).toBe(true);
	});

	it('lets the load go on without a slow list, and takes it when it comes', async () => {
		const { store, lists } = setup();
		let done = false;
		void store.load().then(() => (done = true));
		await vi.advanceTimersByTimeAsync(FIRST_PAINT_WAIT_MS);
		expect(done).toBe(true);
		lists[0].resolve(answer([1]));
		await settle();
		expect(store.state(1)).toBe('seen');
	});

	it('does not fail the load when the list fails', async () => {
		const { store, lists } = setup();
		const load = store.load();
		lists[0].reject(new Error('500'));
		await expect(load).resolves.toBeUndefined();
	});
});

describe('rollsSeen: no roll is kept back for good', () => {
	it('offers the dice for a roll whose read never answers, and still takes a late list’s word', async () => {
		const { store, lists } = setup();
		store.ask([5]);
		await vi.advanceTimersByTimeAsync(ASKING_MS - 1);
		expect(store.state(5)).toBe('asking');
		await vi.advanceTimersByTimeAsync(1);
		expect(store.state(5)).toBe('unseen');
		lists[0].resolve(answer([5]));
		await settle();
		expect(store.state(5)).toBe('seen');
	});

	it('offers them when its own read fails and an older one then answers without it', async () => {
		const { store, lists } = setup();
		void store.load();
		store.ask([9]);
		lists[1].reject(new Error('offline'));
		lists[0].resolve(answer([1]));
		await settle();
		await vi.advanceTimersByTimeAsync(ASKING_MS);
		expect(store.state(9)).toBe('unseen');
		// And asks about it again when the player comes back.
		const asked = lists.length;
		store.reread();
		expect(lists).toHaveLength(asked + 1);
	});

	it('leaves a roll a list has named as it was when the wait ends', async () => {
		const { store, lists } = setup();
		store.ask([5]);
		lists[0].resolve(answer([5]));
		await vi.advanceTimersByTimeAsync(ASKING_MS);
		expect(store.state(5)).toBe('seen');
	});
});

describe('rollsSeen: what a failure leaves to do', () => {
	it('sends a failed mark again with the table’s next load', async () => {
		const { store, marks } = setup();
		store.mark(5);
		marks[0].reject(new Error('offline'));
		await vi.advanceTimersByTimeAsync(TRY_AGAIN_MS);
		marks[1].reject(new Error('offline'));
		await settle();
		void store.load();
		expect(marks).toHaveLength(3);
	});

	it('sends again a mark that a page before this one lost, when the list names the roll unseen', async () => {
		const before = setup();
		before.store.mark(5);
		before.marks[0].reject(new Error('offline'));
		await settle();
		const cached = before.store.memory;
		before.store.destroy();

		const after = setup();
		after.store.restore(cached);
		expect(after.store.state(5)).toBe('seen');
		void after.store.load();
		after.lists[0].resolve(answer([], [5]));
		await settle();
		expect(after.marks.map((m) => m.rollID)).toEqual([5]);
		expect(after.store.state(5)).toBe('seen');
	});

	it('reads again on coming back when the last read failed, though no roll is known to be unseen', async () => {
		const { store, lists } = setup();
		void store.load();
		lists[0].reject(new Error('offline'));
		await vi.advanceTimersByTimeAsync(TRY_AGAIN_MS);
		lists[1].reject(new Error('offline'));
		await settle();
		store.reread();
		expect(lists).toHaveLength(3);
	});

	it('stops offering the dice for unnamed rolls once a read succeeds', async () => {
		const { store, lists } = setup();
		void store.load();
		lists[0].reject(new Error('offline'));
		await settle();
		expect(store.state(9)).toBe('unseen');
		store.reread();
		lists[1].resolve(answer([1]));
		await settle();
		expect(store.state(9)).toBe('asking');
	});
});

describe('rollsSeen: coming back', () => {
	it('reads again only while a roll is still unseen', async () => {
		const { store, lists } = setup();
		void store.load();
		lists[0].resolve(answer([1], [2]));
		await settle();
		store.reread();
		expect(lists).toHaveLength(2);
		// Marked on the other device.
		lists[1].resolve(answer([1, 2]));
		await settle();
		expect(store.state(2)).toBe('seen');
		store.reread();
		expect(lists).toHaveLength(2);
	});

	it('draws a table from the page cache as it was left, marks made since the load included', async () => {
		const before = setup();
		void before.store.load();
		before.lists[0].resolve(answer([1], [2, 3]));
		await settle();
		const cached = before.store.memory;
		before.store.mark(2);
		before.store.destroy();

		const after = setup();
		after.store.restore(cached);
		expect([1, 2, 3].map((id) => after.store.state(id))).toEqual(['seen', 'seen', 'unseen']);
	});
});
