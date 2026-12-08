import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ToneTopic, ToneTopicStatus, ToneWriteResult } from '#lib/api/index.js';
import {
	TONE_CYCLE,
	nextToneStep,
	paintOwn,
	applyToneView,
	wearsFloorMark,
	acceptToneEcho,
	cycleToneStatus,
	refreshToneTopic,
	newToneCounters,
	type ToneWrite,
	type ToneWriteContext,
} from './toneWrites';

vi.mock('#lib/api/index.js', () => ({
	updateToneTopic: vi.fn(),
	listToneTopics: vi.fn(),
}));

import { updateToneTopic, listToneTopics } from '#lib/api/index.js';

const mockUpdate = vi.mocked(updateToneTopic);
const mockList = vi.mocked(listToneTopics);

type S = ToneTopicStatus;

function topic(id: number, tile: S, own: S = tile, floor: S = 'default'): ToneTopic {
	return { id, game_id: 7, topic: `topic-${id}`, status: tile, own_status: own, floor_status: floor, rev: 0 };
}

/** What the server answers a PUT with, for a writer standing on `floor`. */
function answer(own: S, floor: S = 'default', rev = 1): ToneWriteResult {
	const tile = TONE_CYCLE.indexOf(own) >= TONE_CYCLE.indexOf(floor) ? own : floor;
	return { topic_id: 1, status: tile, own_status: own, floor_status: floor, rev };
}

// A context over a plain array, standing in for the page's $state runes.
function makeCtx(topics: ToneTopic[] = [topic(1, 'default')]) {
	const state = {
		topics,
		error: '',
		blocked: [] as number[],
		inFlight: new Map<number, ToneWrite>(),
	};
	const ctx: ToneWriteContext = {
		gameID: 7,
		paint: (topicID, own) => {
			let tile = own;
			state.topics = state.topics.map((t) => {
				if (t.id !== topicID) return t;
				const p = paintOwn(t, own);
				tile = p.status;
				return p;
			});
			return tile;
		},
		applyView: (topicID, view, pendingOwn) => {
			state.topics = state.topics.map((t) => (t.id === topicID ? applyToneView(t, view, pendingOwn) : t));
		},
		blocked: (topicID) => {
			state.blocked.push(topicID);
		},
		setError: (message) => {
			state.error = message;
		},
		inFlight: state.inFlight,
		counters: newToneCounters(),
	};
	const find = (id: number) => state.topics.find((t) => t.id === id)!;
	return {
		ctx,
		state,
		statusOf: (id: number) => find(id).status,
		ownOf: (id: number) => find(id).own_status,
		floorOf: (id: number) => find(id).floor_status,
		// Taps as the page does: off the live topic.
		tap: (id: number) => cycleToneStatus(ctx, id, find(id)),
	};
}

/** A deferred promise, for holding a request open while further taps arrive. */
function deferred<T>() {
	let resolve!: (v: T) => void;
	let reject!: (e: unknown) => void;
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

beforeEach(() => {
	vi.resetAllMocks();
	mockUpdate.mockImplementation(async (_g, _t, status) => answer(status));
	mockList.mockResolvedValue({ topics: [] });
});

describe('nextToneStep — a tap', () => {
	it('with no floor is the full cycle, and wrapping clears your own setting', () => {
		expect(TONE_CYCLE).toEqual(['default', 'include', 'avoid_detail', 'never']);
		expect(nextToneStep('default', 'default')).toBe('include');
		expect(nextToneStep('include', 'default')).toBe('avoid_detail');
		expect(nextToneStep('avoid_detail', 'default')).toBe('never');
		expect(nextToneStep('never', 'default')).toBe('default');
	});

	it("steps up from a floor, and from the top wraps back to the floor, storing No opinion, never the floor's level", () => {
		// Someone holds Include: the tile starts there, and the player can go on up.
		expect(nextToneStep('include', 'include')).toBe('avoid_detail');
		expect(nextToneStep('default', 'include')).toBe('avoid_detail');
		// From Never it comes back down to their level, and the setting stored is
		// No opinion: they never hold a level they didn't choose.
		expect(nextToneStep('never', 'include')).toBe('default');
		expect(nextToneStep('never', 'avoid_detail')).toBe('default');
	});

	it('never starts below the floor, even from a stale own setting', () => {
		expect(nextToneStep('default', 'avoid_detail')).toBe('never');
		expect(nextToneStep('include', 'avoid_detail')).toBe('never');
	});

	it("finds nothing higher only when someone else's Never is over yours", () => {
		expect(nextToneStep('default', 'never')).toBeNull();
		expect(nextToneStep('include', 'never')).toBeNull();
		expect(nextToneStep('avoid_detail', 'never')).toBeNull();
	});

	it('wraps on a tie at the top like any other top: two Nevers do not lock each other', () => {
		// Both players at Never. The tap clears the tapper's own (stores No
		// opinion); the tile stays Never because the other still holds it.
		expect(nextToneStep('never', 'never')).toBe('default');
	});

	it('walks a tie at Avoid detail: to your Never, then back down to the floor', () => {
		expect(nextToneStep('avoid_detail', 'avoid_detail')).toBe('never');
		expect(nextToneStep('never', 'avoid_detail')).toBe('default');
	});
});

describe('wearsFloorMark', () => {
	it('shows when someone else holds the tile above your own setting', () => {
		expect(wearsFloorMark(topic(1, 'avoid_detail', 'default', 'avoid_detail'))).toBe(true);
		expect(wearsFloorMark(topic(1, 'never', 'default', 'never'))).toBe(true);
		expect(wearsFloorMark(topic(1, 'never', 'include', 'never'))).toBe(true);
		expect(wearsFloorMark(topic(1, 'avoid_detail', 'include', 'avoid_detail'))).toBe(true);
	});

	it('shows nothing on a tie: yours wins, and it is yours to take down', () => {
		expect(wearsFloorMark(topic(1, 'never', 'never', 'never'))).toBe(false);
		expect(wearsFloorMark(topic(1, 'avoid_detail', 'avoid_detail', 'avoid_detail'))).toBe(false);
		expect(wearsFloorMark(topic(1, 'include', 'include', 'include'))).toBe(false);
	});

	it("is absent on your own tiles and untouched ones, and over someone's lower setting (the board's Gore)", () => {
		expect(wearsFloorMark(topic(1, 'never', 'never', 'avoid_detail'))).toBe(false);
		expect(wearsFloorMark(topic(1, 'include', 'include', 'default'))).toBe(false);
		expect(wearsFloorMark(topic(1, 'default'))).toBe(false);
		// A server that sends no floor reads as none.
		expect(wearsFloorMark({})).toBe(false);
		expect(wearsFloorMark({ own_status: 'never' })).toBe(false);
	});

	it('reads an absent own setting as No opinion', () => {
		expect(wearsFloorMark({ floor_status: 'include' })).toBe(true);
	});
});

describe('paintOwn — the optimistic paint', () => {
	it('sets your own setting, and the tile to the stricter of it and the floor', () => {
		expect(paintOwn(topic(1, 'include', 'include'), 'never')).toMatchObject({ own_status: 'never', status: 'never' });
		// Coming back down to a floor of Avoid detail: your setting clears, the tile stays up.
		expect(paintOwn(topic(1, 'never', 'never', 'avoid_detail'), 'default')).toMatchObject({
			own_status: 'default',
			status: 'avoid_detail',
			floor_status: 'avoid_detail',
		});
		// A setting under the floor is yours, but the tile doesn't move.
		expect(paintOwn(topic(1, 'never', 'default', 'never'), 'include')).toMatchObject({
			own_status: 'include',
			status: 'never',
		});
	});
});

describe('applyToneView', () => {
	it("takes the server's view whole when nothing is pending", () => {
		const t = { ...topic(1, 'include', 'include'), rev: 4 };
		expect(applyToneView(t, { status: 'never', own_status: 'include', floor_status: 'never', rev: 9 })).toMatchObject({
			status: 'never',
			own_status: 'include',
			floor_status: 'never',
			rev: 9,
		});
	});

	it('keeps a setting tapped since the request went out, and puts the tile over the floor just heard', () => {
		const t = topic(1, 'never', 'never');
		const next = applyToneView(
			t,
			{ status: 'include', own_status: 'include', floor_status: 'avoid_detail', rev: 2 },
			'never',
		);
		expect(next).toMatchObject({ own_status: 'never', floor_status: 'avoid_detail', status: 'never' });
	});

	it('never walks the rev back', () => {
		const t = { ...topic(1, 'include'), rev: 8 };
		expect(applyToneView(t, { status: 'include', rev: 3 }).rev).toBe(8);
	});
});

describe('cycleToneStatus — optimistic paint', () => {
	it('paints before the request resolves', async () => {
		const { ctx, statusOf, ownOf, tap } = makeCtx();
		const gate = deferred<ToneWriteResult>();
		mockUpdate.mockReturnValueOnce(gate.promise);

		const run = tap(1);
		expect(statusOf(1)).toBe('include'); // already painted, request still open
		expect(ownOf(1)).toBe('include');

		gate.resolve(answer('include'));
		await run;
		expect(statusOf(1)).toBe('include');
		expect(ctx.inFlight.size).toBe(0);
	});

	it('under a floor, paints the tile at the stricter level and sends only your own setting', async () => {
		const { statusOf, ownOf, tap } = makeCtx([topic(1, 'include', 'default', 'include')]);
		mockUpdate.mockImplementation(async (_g, _t, status) => answer(status, 'include'));
		await tap(1);
		expect(mockUpdate.mock.calls.map((c) => c[2])).toEqual(['avoid_detail']);
		expect(statusOf(1)).toBe('avoid_detail');
		expect(ownOf(1)).toBe('avoid_detail');
		await tap(1); // up to Never
		await tap(1); // and back down: clears your own setting, the tile returns to the floor
		expect(mockUpdate.mock.calls.map((c) => c[2])).toEqual(['avoid_detail', 'never', 'default']);
		expect(statusOf(1)).toBe('include');
		expect(ownOf(1)).toBe('default');
	});

	it('clears a stale error on each tap', async () => {
		const { state, tap } = makeCtx();
		state.error = 'previous failure';
		await tap(1);
		expect(state.error).toBe('');
	});
});

describe('cycleToneStatus — a floor of Never over your own setting', () => {
	it('sends nothing, paints nothing, and tells the page to wiggle', async () => {
		const { state, statusOf, tap } = makeCtx([topic(1, 'never', 'default', 'never')]);
		await tap(1);
		expect(mockUpdate).not.toHaveBeenCalled();
		expect(statusOf(1)).toBe('never');
		expect(state.blocked).toEqual([1]);
		await tap(1);
		expect(state.blocked).toEqual([1, 1]);
	});
});

describe('cycleToneStatus — two Nevers (a tie at the top)', () => {
	// Both players hold Never on one topic (every Never the migration copied is
	// like this). Neither may be stuck: the first tap clears the tapper's own and
	// the tile stays Never; the arrow appears; the next tap finds nothing higher.
	it('clears the tapper’s own setting, keeps the tile, and grows the arrow; the next tap wiggles', async () => {
		const { state, statusOf, ownOf, floorOf, tap } = makeCtx([topic(1, 'never', 'never', 'never')]);
		mockUpdate.mockImplementation(async (_g, _t, status) => answer(status, 'never'));
		expect(wearsFloorMark(state.topics[0])).toBe(false); // a tie: no arrow

		await tap(1);
		expect(mockUpdate.mock.calls.map((c) => c[2])).toEqual(['default']);
		expect(statusOf(1)).toBe('never'); // the other still holds it
		expect(ownOf(1)).toBe('default');
		expect(floorOf(1)).toBe('never');
		expect(wearsFloorMark(state.topics[0])).toBe(true); // now it is theirs alone
		expect(state.blocked).toEqual([]);

		await tap(1);
		expect(mockUpdate).toHaveBeenCalledTimes(1); // nothing further sent
		expect(state.blocked).toEqual([1]);
		expect(statusOf(1)).toBe('never');
	});

	it('lets the other player take theirs down once the first has: the tile drops', async () => {
		// Bob's view after Alice cleared hers: his own Never, and no floor under it.
		const { state, statusOf, ownOf, tap } = makeCtx([topic(1, 'never', 'never', 'default')]);
		await tap(1);
		expect(mockUpdate.mock.calls.map((c) => c[2])).toEqual(['default']);
		expect(statusOf(1)).toBe('default');
		expect(ownOf(1)).toBe('default');
		expect(wearsFloorMark(state.topics[0])).toBe(false);
	});

	it('walks a tie at Avoid detail: up to your Never with no arrow, then back down to the floor with the arrow', async () => {
		const { state, statusOf, ownOf, tap } = makeCtx([topic(1, 'avoid_detail', 'avoid_detail', 'avoid_detail')]);
		mockUpdate.mockImplementation(async (_g, _t, status) => answer(status, 'avoid_detail'));
		expect(wearsFloorMark(state.topics[0])).toBe(false);

		await tap(1);
		expect(statusOf(1)).toBe('never');
		expect(ownOf(1)).toBe('never');
		expect(wearsFloorMark(state.topics[0])).toBe(false); // yours is higher

		await tap(1);
		expect(mockUpdate.mock.calls.map((c) => c[2])).toEqual(['never', 'default']);
		expect(statusOf(1)).toBe('avoid_detail'); // back down to the floor
		expect(ownOf(1)).toBe('default');
		expect(wearsFloorMark(state.topics[0])).toBe(true);
		expect(state.blocked).toEqual([]);
	});
});

describe('cycleToneStatus — coalescing', () => {
	it('sends only the setting the player stopped on', async () => {
		const { statusOf, tap } = makeCtx();
		const first = deferred<ToneWriteResult>();
		mockUpdate.mockReturnValueOnce(first.promise);

		// Tap 1 goes on the wire; taps 2 and 3 land while it is still open.
		const run = tap(1);
		await tap(1);
		await tap(1);
		expect(statusOf(1)).toBe('never');
		expect(mockUpdate).toHaveBeenCalledTimes(1);

		first.resolve(answer('include'));
		await run;

		// Two requests total for three taps: the one already on the wire, then the
		// value cycled to since. 'avoid_detail' is never sent.
		expect(mockUpdate.mock.calls.map((c) => c[2])).toEqual(['include', 'never']);
		expect(statusOf(1)).toBe('never');
	});

	it("does not repaint over a tap made since the answer's request went out", async () => {
		const { ownOf, statusOf, tap } = makeCtx();
		const first = deferred<ToneWriteResult>();
		mockUpdate.mockReturnValueOnce(first.promise);
		const run = tap(1);
		await tap(1); // queued: avoid_detail

		// The first answer (own: include) lands while avoid_detail is queued: it
		// must not repaint the tile back to include.
		first.resolve(answer('include'));
		await Promise.resolve();
		expect(ownOf(1)).toBe('avoid_detail');
		expect(statusOf(1)).toBe('avoid_detail');
		await run;
		expect(statusOf(1)).toBe('avoid_detail');
	});

	it('keeps different topics fully parallel', async () => {
		const { tap } = makeCtx([topic(1, 'default'), topic(2, 'default')]);
		const held = deferred<ToneWriteResult>();
		mockUpdate.mockReturnValueOnce(held.promise);

		const run = tap(1);
		await tap(2); // must not queue behind topic 1

		expect(mockUpdate).toHaveBeenCalledTimes(2);
		held.resolve(answer('include'));
		await run;
	});

	it('takes the floor from the writer’s own answer, without fetching', async () => {
		const { floorOf, tap } = makeCtx();
		mockUpdate.mockResolvedValueOnce(answer('include', 'avoid_detail'));
		await tap(1);
		expect(floorOf(1)).toBe('avoid_detail');
		expect(mockList).not.toHaveBeenCalled();
	});
});

describe('acceptToneEcho', () => {
	it('accepts echoes for topics with nothing in flight', () => {
		const inFlight = new Map<number, ToneWrite>();
		expect(acceptToneEcho(inFlight, 1, 'never')).toBe(true);
	});

	it("drops this client's own echo, including a coalesced earlier step", () => {
		const inFlight = new Map<number, ToneWrite>([[1, { sent: 'never', seen: new Set<S>(['include', 'never']) }]]);
		expect(acceptToneEcho(inFlight, 1, 'include')).toBe(false); // earlier step
		expect(acceptToneEcho(inFlight, 1, 'never')).toBe(false); // current step
		expect(inFlight.get(1)?.sawForeignEcho).toBeUndefined();
	});

	it('flags a foreign edit landing mid-flight', () => {
		const inFlight = new Map<number, ToneWrite>([[1, { sent: 'include', seen: new Set<S>(['include']) }]]);
		expect(acceptToneEcho(inFlight, 1, 'avoid_detail')).toBe(false);
		expect(inFlight.get(1)?.sawForeignEcho).toBe(true);
	});

	it('recognises its own echoes by the TILE it painted, not the setting it sent, under a floor', async () => {
		// Someone holds Avoid detail. Our writes of include/avoid_detail/never show
		// tiles avoid_detail/avoid_detail/never, and those are the echoes that come back.
		const { ctx, tap } = makeCtx([topic(1, 'avoid_detail', 'default', 'avoid_detail')]);
		const first = deferred<ToneWriteResult>();
		mockUpdate.mockReturnValueOnce(first.promise);

		const run = tap(1); // own: never, tile never
		expect(ctx.inFlight.get(1)?.seen).toEqual(new Set(['never']));
		expect(acceptToneEcho(ctx.inFlight, 1, 'never')).toBe(false);
		expect(ctx.inFlight.get(1)?.sawForeignEcho).toBeUndefined();

		first.resolve(answer('never', 'avoid_detail'));
		await run;
	});

	it('records the tile of each setting that actually goes out, not the ones tapped past', async () => {
		const { ctx, tap } = makeCtx();
		const first = deferred<ToneWriteResult>();
		mockUpdate.mockReturnValueOnce(first.promise);
		const run = tap(1); // include
		await tap(1); // avoid_detail, overwritten
		await tap(1); // never, queued
		const write = ctx.inFlight.get(1)!;
		expect([...write.seen]).toEqual(['include']);
		first.resolve(answer('include'));
		await run;
	});
});

describe('cycleToneStatus — echo suppression end to end', () => {
	it('does not walk the tile backwards when its own echo lands', async () => {
		const { ctx, statusOf, tap } = makeCtx();
		const first = deferred<ToneWriteResult>();
		mockUpdate.mockReturnValueOnce(first.promise);

		const run = tap(1); // sends include
		await tap(1); // queues avoid_detail
		expect(statusOf(1)).toBe('avoid_detail');

		// The broadcast for tap 1 arrives while tap 2 is still queued. This is the
		// regression: applying it would repaint the tile 'include'.
		expect(acceptToneEcho(ctx.inFlight, 1, 'include')).toBe(false);
		expect(statusOf(1)).toBe('avoid_detail');

		first.resolve(answer('include'));
		await run;
		expect(statusOf(1)).toBe('avoid_detail');
	});

	it('fetches once when a foreign edit was dropped mid-flight', async () => {
		const { ctx, statusOf, floorOf, tap } = makeCtx();
		const first = deferred<ToneWriteResult>();
		mockUpdate.mockReturnValueOnce(first.promise);
		mockList.mockResolvedValue({ topics: [topic(1, 'never', 'include', 'never')] });

		const run = tap(1);
		acceptToneEcho(ctx.inFlight, 1, 'avoid_detail'); // another player's edit

		first.resolve(answer('include'));
		await run;

		expect(mockList).toHaveBeenCalledTimes(1);
		expect(statusOf(1)).toBe('never');
		expect(floorOf(1)).toBe('never');
	});

	it('does not fetch when every dropped echo was its own', async () => {
		const { ctx, tap } = makeCtx();
		const first = deferred<ToneWriteResult>();
		mockUpdate.mockReturnValueOnce(first.promise);

		const run = tap(1);
		acceptToneEcho(ctx.inFlight, 1, 'include');

		first.resolve(answer('include'));
		await run;

		expect(mockList).not.toHaveBeenCalled();
	});
});

describe('refreshToneTopic — never over the player’s own taps', () => {
	it('takes the fetched view of that topic only, leaving the others as painted', async () => {
		const { ctx, state, statusOf } = makeCtx([topic(1, 'default'), topic(2, 'include')]);
		mockList.mockResolvedValue({ topics: [topic(1, 'never', 'default', 'never'), topic(2, 'never')] });
		await refreshToneTopic(ctx, 1);
		expect(statusOf(1)).toBe('never');
		expect(statusOf(2)).toBe('include');
		expect(state.topics.find((t) => t.id === 1)?.floor_status).toBe('never');
	});

	it('does not fetch while the topic has a write in flight, and remembers it for the episode’s end', async () => {
		const { ctx, tap } = makeCtx();
		const first = deferred<ToneWriteResult>();
		mockUpdate.mockReturnValueOnce(first.promise);
		const run = tap(1);

		await refreshToneTopic(ctx, 1);
		expect(mockList).not.toHaveBeenCalled();
		expect(ctx.inFlight.get(1)?.sawForeignEcho).toBe(true);

		first.resolve(answer('include'));
		await run;
		expect(mockList).toHaveBeenCalledTimes(1); // the catch-up, once the write settled
	});

	it('throws away an answer for a topic whose write began after the fetch was sent', async () => {
		const { ctx, statusOf, ownOf, tap } = makeCtx();
		const fetching = deferred<{ topics: ToneTopic[] }>();
		mockList.mockReturnValueOnce(fetching.promise);

		const refresh = refreshToneTopic(ctx, 1); // fetch sent, nothing in flight

		const gate = deferred<ToneWriteResult>();
		mockUpdate.mockReturnValueOnce(gate.promise);
		const run = tap(1); // the player taps: a write begins after the fetch

		// The fetch answers with a view that predates the tap.
		fetching.resolve({ topics: [topic(1, 'default')] });
		await refresh;
		expect(statusOf(1)).toBe('include');
		expect(ownOf(1)).toBe('include');

		gate.resolve(answer('include'));
		await run;
		expect(statusOf(1)).toBe('include');
	});

	it('throws away the answer even once that write has settled: the fetch still predates the tap', async () => {
		const { ctx, statusOf, ownOf, tap } = makeCtx();
		const fetching = deferred<{ topics: ToneTopic[] }>();
		mockList.mockReturnValueOnce(fetching.promise);

		const refresh = refreshToneTopic(ctx, 1); // fetch sent
		await tap(1); // the tap and its whole write finish before the fetch answers
		expect(ctx.inFlight.size).toBe(0);

		fetching.resolve({ topics: [topic(1, 'default')] }); // a view from before the tap
		await refresh;
		expect(statusOf(1)).toBe('include');
		expect(ownOf(1)).toBe('include');
	});

	it('uses only the newest fetch for a topic', async () => {
		const { ctx, statusOf } = makeCtx();
		const older = deferred<{ topics: ToneTopic[] }>();
		const newer = deferred<{ topics: ToneTopic[] }>();
		mockList.mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise);

		const a = refreshToneTopic(ctx, 1);
		const b = refreshToneTopic(ctx, 1);
		newer.resolve({ topics: [topic(1, 'never', 'default', 'never')] });
		await b;
		older.resolve({ topics: [topic(1, 'include', 'default', 'include')] });
		await a;
		expect(statusOf(1)).toBe('never');
	});

	it('keeps what is painted when the fetch fails', async () => {
		const { ctx, statusOf } = makeCtx([topic(1, 'include')]);
		mockList.mockRejectedValue(new Error('offline'));
		await refreshToneTopic(ctx, 1);
		expect(statusOf(1)).toBe('include');
	});
});

describe('cycleToneStatus — failure', () => {
	it('reports the error and takes the server’s view of the topic', async () => {
		const { ctx, state, statusOf, tap } = makeCtx();
		mockUpdate.mockRejectedValueOnce(new Error('tones are locked'));
		mockList.mockResolvedValue({ topics: [topic(1, 'default')] });

		await tap(1);

		expect(state.error).toBe('tones are locked');
		expect(statusOf(1)).toBe('default'); // optimistic paint corrected
		expect(ctx.inFlight.size).toBe(0);
	});

	it('abandons queued taps behind a failure', async () => {
		const { tap } = makeCtx();
		const first = deferred<ToneWriteResult>();
		mockUpdate.mockReturnValueOnce(first.promise);
		mockList.mockResolvedValue({ topics: [topic(1, 'default')] });

		const run = tap(1);
		await tap(1); // queues avoid_detail

		first.reject(new Error('offline'));
		await run;

		// Only the first PUT was attempted; the fetch is the truth now.
		expect(mockUpdate).toHaveBeenCalledTimes(1);
		expect(mockList).toHaveBeenCalledTimes(1);
	});

	it('keeps the optimistic value when the fetch also fails', async () => {
		const { ctx, statusOf, tap } = makeCtx();
		mockUpdate.mockRejectedValueOnce(new Error('offline'));
		mockList.mockRejectedValue(new Error('offline'));

		await tap(1);

		expect(statusOf(1)).toBe('include');
		expect(ctx.inFlight.size).toBe(0);
	});
});
