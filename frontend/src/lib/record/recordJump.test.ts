import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { ChatPost, PostWindow } from '#lib/api/index.js';
import { ApiError, OFFLINE_MESSAGE } from '#lib/api/client.js';
import { replacePost, returnToNow, type ChatFeedContext } from '#lib/chat/chatFeed.js';
import { GIVE_UP_AFTER_MS, RecordJump } from './recordJump.svelte.js';

vi.mock('#lib/api/index.js', () => ({
	listGamePosts: vi.fn(),
	getPostAnchor: vi.fn(),
	updateReadMarker: vi.fn(),
	rewindReadMarker: vi.fn(),
}));

import { listGamePosts, getPostAnchor } from '#lib/api/index.js';

const post = (id: number) => ({ id, system_code: null }) as ChatPost;
const around = (id: number): PostWindow => ({
	posts: [post(id)],
	has_more_before: true,
	has_more_after: true,
	last_read_post_id: 0,
});
const offline = () => new ApiError(OFFLINE_MESSAGE, 0);
/** The anchor route's answer: the post and the window around it. */
const found = (id: number) => ({ post_id: id, ...around(id) });

/** A live chat whose window holds none of the posts a jump looks for. */
function setup() {
	const ctx = {
		gameID: 1,
		posts: [post(500)],
		mode: 'live',
		hasMoreBefore: false,
		hasMoreAfter: false,
		ownPosts: [] as ChatPost[],
	} as ChatFeedContext;
	const arrive = vi.fn();
	const jump = new RecordJump(ctx, arrive);
	// Taps as the record makes them: a plan's line, and the two kinds of pip.
	const tapPlan = (planID: number) => jump.to({ code: 'plan.prepared', planID }, `plan:${planID}`);
	const tapRound = (round: number) => jump.to({ prologueRound: round }, `round:${round}`);
	const tapAct = (act: string) => jump.to({ shakeUpAct: act }, `act:${act}`);
	return { ctx, arrive, jump, tapPlan, tapRound, tapAct };
}

/** Holds each request to the anchor route, to be answered or failed by hand. */
function holdAnchors() {
	const held: { answer: (a: ReturnType<typeof found>) => void; fail: (e: unknown) => void }[] = [];
	vi.mocked(getPostAnchor).mockImplementation(() => new Promise((answer, fail) => held.push({ answer, fail })));
	return held;
}

beforeEach(() => {
	vi.mocked(getPostAnchor).mockReset();
	vi.mocked(listGamePosts).mockReset();
});

describe('a jump from the Public Record', () => {
	it.each(['finding the post', 'fetching around it'])('says so when %s fails, and stays put', async (step) => {
		const { ctx, arrive, jump, tapPlan } = setup();
		if (step === 'finding the post') vi.mocked(getPostAnchor).mockRejectedValue(offline());
		else vi.mocked(getPostAnchor).mockResolvedValue({ post_id: 9 });
		vi.mocked(listGamePosts).mockRejectedValue(offline());

		await tapPlan(1);

		expect(jump.error).toBe(OFFLINE_MESSAGE);
		expect(arrive).not.toHaveBeenCalled();
		expect(ctx.mode).toBe('live');
		expect(ctx.posts.map((p) => p.id)).toEqual([500]);
	});

	it('clears the message when tapped again and it gets through', async () => {
		const { arrive, jump, tapPlan } = setup();
		vi.mocked(getPostAnchor).mockRejectedValueOnce(offline()).mockResolvedValue(found(9));
		await tapPlan(1);
		await tapPlan(1);
		expect(jump.error).toBe('');
		expect(arrive).toHaveBeenCalledExactlyOnceWith(9);
	});

	it('says nothing, and goes nowhere, when no post anchors it', async () => {
		const { arrive, jump, tapPlan } = setup();
		vi.mocked(getPostAnchor).mockRejectedValue(new ApiError('no matching post', 404));
		await tapPlan(1);
		expect(jump.error).toBe('');
		expect(arrive).not.toHaveBeenCalled();
	});

	it('makes one request, which brings the window', async () => {
		const { ctx, arrive, tapPlan } = setup();
		vi.mocked(getPostAnchor).mockResolvedValue(found(9));
		await tapPlan(1);
		expect(listGamePosts).not.toHaveBeenCalled();
		expect(ctx.mode).toBe('history');
		expect(ctx.posts.map((p) => p.id)).toEqual([9]);
		expect([ctx.hasMoreBefore, ctx.hasMoreAfter]).toEqual([true, true]);
		expect(arrive).toHaveBeenCalledExactlyOnceWith(9);
	});

	// A server still on older code sends the id alone, which a new page can meet during a deploy.
	it('asks for the window itself of a server that sends the post’s id alone', async () => {
		const { ctx, arrive, tapPlan } = setup();
		vi.mocked(getPostAnchor).mockResolvedValue({ post_id: 9 });
		vi.mocked(listGamePosts).mockResolvedValue(around(9));
		await tapPlan(1);
		expect(listGamePosts).toHaveBeenCalledExactlyOnceWith(1, { aroundID: 9, signal: expect.any(AbortSignal) });
		expect(ctx.posts.map((p) => p.id)).toEqual([9]);
		expect(arrive).toHaveBeenCalledExactlyOnceWith(9);
	});

	// Two taps while the first is out: the later tap is where the player meant to go.
	it.each([
		['the newer answers first', [1, 0]],
		['the older answers first', [0, 1]],
	])('lands on the newer of two taps when %s', async (_, order) => {
		const { ctx, arrive, tapPlan } = setup();
		const held = holdAnchors();

		const taps = [tapPlan(1), tapPlan(2)];
		for (const i of order) held[i].answer(found([9, 20][i]));
		await Promise.all(taps);

		expect(arrive).toHaveBeenCalledExactlyOnceWith(20);
		expect(ctx.posts.map((p) => p.id)).toEqual([20]);
	});

	it('words a throw that is a bug of ours, not a request failing', async () => {
		const { jump, tapPlan } = setup();
		vi.mocked(getPostAnchor).mockRejectedValue(new TypeError("Cannot read properties of null (reading 'post_id')"));
		await tapPlan(1);
		expect(jump.error).toBe('Could not open that in the chat.');
	});

	it('asks an old server for no window for a tap a newer one has overtaken', async () => {
		const { tapPlan } = setup();
		const held = holdAnchors();
		vi.mocked(listGamePosts).mockResolvedValue(around(20));

		const older = tapPlan(1);
		const newer = tapPlan(2);
		held[1].answer({ post_id: 20 } as ReturnType<typeof found>);
		await newer;
		held[0].answer({ post_id: 9 } as ReturnType<typeof found>);
		await older;

		expect(listGamePosts).toHaveBeenCalledExactlyOnceWith(1, { aroundID: 20, signal: expect.any(AbortSignal) });
	});

	it('does not report an older tap failing after a newer one has landed', async () => {
		const { jump, tapPlan } = setup();
		const held = holdAnchors();

		const older = tapPlan(1);
		const newer = tapPlan(2);
		held[1].answer(found(20));
		await newer;
		held[0].fail(offline());
		await older;

		expect(jump.error).toBe('');
	});
});

// A round or act pip: the server picks the post, so the window is looked in only after it answers.
describe('a jump from a pip', () => {
	it('stays in the live window, newer posts and all, when the post it names is already loaded', async () => {
		const { ctx, arrive, tapRound } = setup();
		ctx.posts = [post(400), post(500)];
		vi.mocked(getPostAnchor).mockResolvedValue({ ...found(400), posts: [post(400)] });
		await tapRound(2);
		expect(getPostAnchor).toHaveBeenCalledExactlyOnceWith(1, { prologueRound: 2 }, expect.any(AbortSignal));
		expect(listGamePosts).not.toHaveBeenCalled();
		expect(ctx.mode).toBe('live');
		expect(ctx.posts.map((p) => p.id)).toEqual([400, 500]);
		expect(arrive).toHaveBeenCalledExactlyOnceWith(400);
	});

	it('says nothing, and goes nowhere, when there is nothing to land on', async () => {
		const { arrive, jump, tapAct } = setup();
		vi.mocked(getPostAnchor).mockRejectedValue(new ApiError('no matching post', 404));
		await tapAct('esteem');
		expect(jump.error).toBe('');
		expect(arrive).not.toHaveBeenCalled();
	});

	// The first press is out, a second is made, and only the second says anything.
	it.each(['answers', 'fails'])('takes the last pip pressed when the first %s late', async (end) => {
		const { ctx, arrive, jump, tapRound } = setup();
		const held = holdAnchors();

		const older = tapRound(1);
		const newer = tapRound(2);
		held[1].answer(found(20));
		await newer;
		if (end === 'answers') held[0].answer(found(9));
		else held[0].fail(offline());
		await older;

		expect(arrive).toHaveBeenCalledExactlyOnceWith(20);
		expect(ctx.posts.map((p) => p.id)).toEqual([20]);
		expect(jump.error).toBe('');
	});
});

// What the record draws "…" on.
describe('what is waiting', () => {
	it.each([
		['lands', (held: ReturnType<typeof holdAnchors>) => held[0].answer(found(9))],
		['fails', (held: ReturnType<typeof holdAnchors>) => held[0].fail(offline())],
		['finds nothing', (held: ReturnType<typeof holdAnchors>) => held[0].fail(new ApiError('no matching post', 404))],
	])('is what was tapped, from the tap until the jump %s', async (_, end) => {
		const { jump, tapRound } = setup();
		const held = holdAnchors();
		const tap = tapRound(2);
		expect(jump.waiting).toBe('round:2');
		end(held);
		await tap;
		expect(jump.waiting).toBeNull();
	});

	it.each(['answers', 'fails'])('moves to a second tap, and stays there when the first %s late', async (end) => {
		const { jump, tapPlan, tapRound } = setup();
		const held = holdAnchors();

		const older = tapPlan(1);
		const newer = tapRound(2);
		expect(jump.waiting).toBe('round:2');
		if (end === 'answers') held[0].answer(found(9));
		else held[0].fail(offline());
		await older;
		expect(jump.waiting).toBe('round:2');
		held[1].answer(found(20));
		await newer;
		expect(jump.waiting).toBeNull();
	});

	it('leaves the request out alone when the same thing is tapped again', async () => {
		const { arrive, jump, tapRound } = setup();
		const held = holdAnchors();

		const first = tapRound(2);
		await tapRound(2);
		expect(getPostAnchor).toHaveBeenCalledOnce();
		expect(jump.waiting).toBe('round:2');
		held[0].answer(found(20));
		await first;
		expect(arrive).toHaveBeenCalledExactlyOnceWith(20);
	});

	it('is nothing for a line whose post is loaded, which has nothing to wait on', () => {
		const { ctx, jump, tapPlan } = setup();
		ctx.posts = [{ id: 40, system_code: 'plan.prepared', plan_id: 1 } as ChatPost];
		void tapPlan(1);
		expect(jump.waiting).toBeNull();
	});

	// A second tap on a line already loaded is still where the player meant to go.
	it('is nothing once a loaded line is tapped over a jump that is out', () => {
		const { ctx, jump, tapPlan, tapRound } = setup();
		ctx.posts = [{ id: 40, system_code: 'plan.prepared', plan_id: 1 } as ChatPost];
		holdAnchors();
		void tapRound(2);
		void tapPlan(1);
		expect(jump.waiting).toBeNull();
	});

	it('is nothing as soon as "Return to now" overtakes it', () => {
		const { ctx, jump, tapRound } = setup();
		holdAnchors();
		vi.mocked(listGamePosts).mockImplementation(() => new Promise(() => {}));
		void tapRound(2);
		void returnToNow(ctx);
		expect(jump.waiting).toBeNull();
	});
});

// A request that is lost rather than failed: nothing comes back to end the "…".
describe('a jump that is never answered', () => {
	beforeEach(() => void vi.useFakeTimers());
	afterEach(() => void vi.useRealTimers());

	const giveUp = () => vi.advanceTimersByTimeAsync(GIVE_UP_AFTER_MS);

	it('is given up after the wait: the "…" goes, the request is cancelled and the record says so', async () => {
		const { jump, tapRound } = setup();
		holdAnchors();
		void tapRound(2);
		await vi.advanceTimersByTimeAsync(GIVE_UP_AFTER_MS - 1);
		expect(jump.waiting).toBe('round:2');
		expect(jump.error).toBe('');
		await vi.advanceTimersByTimeAsync(1);
		expect(jump.waiting).toBeNull();
		expect(jump.error).toBe(OFFLINE_MESSAGE);
		expect(vi.mocked(getPostAnchor).mock.calls[0][2]?.aborted).toBe(true);
	});

	it.each(['answers', 'fails'])('moves nothing when it %s after all', async (end) => {
		const { ctx, arrive, jump, tapRound } = setup();
		const held = holdAnchors();
		const tap = tapRound(2);
		await giveUp();
		if (end === 'answers') held[0].answer(found(9));
		else held[0].fail(new ApiError('could not load posts', 500));
		await tap;
		expect(arrive).not.toHaveBeenCalled();
		expect(ctx.mode).toBe('live');
		expect(ctx.posts.map((p) => p.id)).toEqual([500]);
		expect(jump.error).toBe(OFFLINE_MESSAGE);
	});

	it('asks again at the next tap on the same thing', async () => {
		const { arrive, jump, tapRound } = setup();
		const held = holdAnchors();
		void tapRound(2);
		await giveUp();
		const again = tapRound(2);
		expect(jump.waiting).toBe('round:2');
		expect(jump.error).toBe('');
		held[1].answer(found(20));
		await again;
		expect(arrive).toHaveBeenCalledExactlyOnceWith(20);
	});

	// An older server is asked twice, and the two requests share one wait.
	it('is given up on the window an older server is asked for, too', async () => {
		const { ctx, arrive, jump, tapPlan } = setup();
		const held = holdAnchors();
		let answerWindow = () => {};
		vi.mocked(listGamePosts).mockImplementation(() => new Promise((ok) => (answerWindow = () => ok(around(9)))));
		const tap = tapPlan(1);
		await vi.advanceTimersByTimeAsync(GIVE_UP_AFTER_MS / 2);
		held[0].answer({ post_id: 9 } as ReturnType<typeof found>);
		await vi.advanceTimersByTimeAsync(GIVE_UP_AFTER_MS / 2);
		expect(jump.waiting).toBeNull();
		expect(jump.error).toBe(OFFLINE_MESSAGE);
		expect(vi.mocked(listGamePosts).mock.calls[0][1]?.signal?.aborted).toBe(true);
		answerWindow();
		await tap;
		expect(arrive).not.toHaveBeenCalled();
		expect(ctx.mode).toBe('live');
	});

	it('is not cut short by the wait of an earlier tap, and leaves none behind once landed', async () => {
		const { jump, tapPlan, tapRound } = setup();
		const held = holdAnchors();
		void tapPlan(1);
		await vi.advanceTimersByTimeAsync(GIVE_UP_AFTER_MS / 2);
		const newer = tapRound(2);
		await vi.advanceTimersByTimeAsync(GIVE_UP_AFTER_MS / 2);
		expect(jump.waiting).toBe('round:2');
		held[1].answer(found(20));
		await newer;
		await giveUp();
		expect(jump.error).toBe('');
	});
});

// The window a jump brought with it was read before whatever arrived while it was out.
describe("the window in a jump's own answer", () => {
	it('is drawn with an edit and a delete that arrived while it was out', async () => {
		const { ctx, tapPlan } = setup();
		const loaded = { ...post(7), body: 'first words' };
		ctx.posts = [loaded, post(500)];
		const held = holdAnchors();
		const tap = tapPlan(1);
		replacePost(ctx, { ...loaded, body: 'edited', edited_at: '2026-12-05T10:00:00Z' });
		// Not in the window on screen, so only the chat's memory of deletes holds it.
		replacePost(ctx, { ...post(8), body: '', deleted_at: '2026-12-05T10:00:00Z' });
		held[0].answer({ ...found(9), posts: [loaded, { ...post(8), body: 'said, then deleted' }, post(9)] });
		await tap;
		expect(ctx.mode).toBe('history');
		expect(ctx.posts.map((p) => p.body)).toEqual(['edited', '', undefined]);
	});
});

// "Return to now" and a jump each replace the window, so the player's later tap
// wins whichever of the two answers first.
describe('a jump and "Return to now"', () => {
	const PAST = 9;
	const NOW = 600;

	/** A history window with both requests held: `answer.jump()` and `answer.back()`. */
	function held() {
		const table = setup();
		table.ctx.mode = 'history';
		const answer = { jump: () => {}, back: () => {}, failBack: () => {} };
		vi.mocked(getPostAnchor).mockResolvedValue({ post_id: PAST });
		vi.mocked(listGamePosts).mockImplementation(
			(_, opts) =>
				new Promise((ok, no) => {
					if (opts?.aroundID) answer.jump = () => ok(around(PAST));
					else {
						answer.back = () => ok({ ...around(NOW), has_more_after: false });
						answer.failBack = () => no(offline());
					}
				}),
		);
		const requests = (n: number) => vi.waitFor(() => expect(listGamePosts).toHaveBeenCalledTimes(n));
		const ids = () => table.ctx.posts.map((p) => p.id);
		return { ...table, answer, requests, ids };
	}

	it.each(['the jump answers first', 'the return answers first'])(
		'jumps when the jump was tapped second and %s',
		async (order) => {
			const { ctx, arrive, tapPlan, answer, requests, ids } = held();
			const back = returnToNow(ctx);
			const jumped = tapPlan(1);
			await requests(2);
			if (order === 'the jump answers first') {
				answer.jump();
				await jumped;
				answer.back();
			} else {
				answer.back();
				await back;
				answer.jump();
			}
			await Promise.all([back, jumped]);
			expect(ids()).toEqual([PAST]);
			expect(ctx.mode).toBe('history');
			expect(arrive).toHaveBeenCalledExactlyOnceWith(PAST);
		},
	);

	it.each(['the return answers first', 'the jump answers first'])(
		'returns when "Return to now" was tapped second and %s',
		async (order) => {
			const { ctx, arrive, tapPlan, answer, requests, ids } = held();
			const jumped = tapPlan(1);
			await requests(1);
			const back = returnToNow(ctx);
			if (order === 'the return answers first') {
				answer.back();
				await back;
				answer.jump();
			} else {
				answer.jump();
				await jumped;
				answer.back();
			}
			await Promise.all([back, jumped]);
			expect(ids()).toEqual([NOW]);
			expect(ctx.mode).toBe('live');
			expect(arrive).not.toHaveBeenCalled();
		},
	);

	// A jump to a post already loaded makes no request, and still has to win.
	it('stays on a post already loaded when it is tapped while a return is out', async () => {
		const { ctx, arrive, tapPlan, answer, ids } = held();
		ctx.posts = [{ id: 40, system_code: 'plan.prepared', plan_id: 1 } as ChatPost];
		const back = returnToNow(ctx);
		await tapPlan(1);
		answer.back();
		await back;
		expect(ids()).toEqual([40]);
		expect(arrive).toHaveBeenCalledExactlyOnceWith(40);
	});

	// The chip's "Loading…" lasts as long as this promise, so a return nobody is
	// waiting on must not hold it (or the next tap) until it answers.
	it('lets go of a return as soon as a jump overtakes it, and says whether it landed', async () => {
		const { ctx, tapPlan, answer, requests } = held();
		let landed: unknown = 'still out';
		void returnToNow(ctx).then((l) => (landed = l));
		void tapPlan(1);
		await requests(2);
		expect(landed).toBe(false);

		const again = returnToNow(ctx);
		answer.back();
		await expect(again).resolves.toBe(true);
	});

	it('does not fail a return that a jump has overtaken', async () => {
		const { ctx, tapPlan, answer, requests } = held();
		const back = returnToNow(ctx);
		const jumped = tapPlan(1);
		await requests(2);
		answer.failBack();
		await expect(back).resolves.toBe(false);
		answer.jump();
		await jumped;
	});
});
