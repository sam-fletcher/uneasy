import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ChatPost, PostWindow } from '#lib/api/index.js';
import { ApiError, OFFLINE_MESSAGE } from '#lib/api/client.js';
import { returnToNow, type ChatFeedContext } from './chatFeed';
import { RecordJump } from './recordJump.svelte.js';

vi.mock('#lib/api/index.js', () => ({
	listGamePosts: vi.fn(),
	getPostAnchor: vi.fn(),
	getStageAnchor: vi.fn(),
	updateReadMarker: vi.fn(),
	rewindReadMarker: vi.fn(),
}));

import { listGamePosts, getPostAnchor, getStageAnchor } from '#lib/api/index.js';

const post = (id: number) => ({ id, system_code: null }) as ChatPost;
const around = (id: number): PostWindow => ({
	posts: [post(id)],
	has_more_before: true,
	has_more_after: true,
	last_read_post_id: 0,
});
const offline = () => new ApiError(OFFLINE_MESSAGE, 0);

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
	return { ctx, arrive, jump: new RecordJump(ctx, arrive) };
}

const plan = (planID: number) => ({ code: 'plan.prepared', planID }) as const;

beforeEach(() => {
	vi.mocked(getPostAnchor).mockReset();
	vi.mocked(getStageAnchor).mockReset();
	vi.mocked(listGamePosts).mockReset();
});

describe('a jump from the Public Record', () => {
	it.each(['finding the post', 'fetching around it'])('says so when %s fails, and stays put', async (step) => {
		const { ctx, arrive, jump } = setup();
		if (step === 'finding the post') vi.mocked(getPostAnchor).mockRejectedValue(offline());
		else vi.mocked(getPostAnchor).mockResolvedValue({ post_id: 9 });
		vi.mocked(listGamePosts).mockRejectedValue(offline());

		await jump.to(plan(1));

		expect(jump.error).toBe(OFFLINE_MESSAGE);
		expect(arrive).not.toHaveBeenCalled();
		expect(ctx.mode).toBe('live');
		expect(ctx.posts.map((p) => p.id)).toEqual([500]);
	});

	it('clears the message when tapped again and it gets through', async () => {
		const { arrive, jump } = setup();
		vi.mocked(getPostAnchor).mockRejectedValueOnce(offline()).mockResolvedValue({ post_id: 9 });
		vi.mocked(listGamePosts).mockResolvedValue(around(9));
		await jump.to(plan(1));
		await jump.to(plan(1));
		expect(jump.error).toBe('');
		expect(arrive).toHaveBeenCalledExactlyOnceWith(9);
	});

	it('says nothing, and goes nowhere, when no post anchors it', async () => {
		const { arrive, jump } = setup();
		vi.mocked(getPostAnchor).mockRejectedValue(new ApiError('no matching post', 404));
		await jump.to(plan(1));
		expect(jump.error).toBe('');
		expect(arrive).not.toHaveBeenCalled();
	});

	// Two taps while the first is out: the later tap is where the player meant to go.
	it.each([
		['the newer answers first', [1, 0]],
		['the older answers first', [0, 1]],
	])('lands on the newer of two taps when %s', async (_, order) => {
		const { ctx, arrive, jump } = setup();
		const windows: ((w: PostWindow) => void)[] = [];
		vi.mocked(getPostAnchor).mockResolvedValueOnce({ post_id: 9 }).mockResolvedValueOnce({ post_id: 20 });
		vi.mocked(listGamePosts).mockImplementation(() => new Promise((ok) => windows.push(ok)));

		const taps = [jump.to(plan(1))];
		await vi.waitFor(() => expect(windows).toHaveLength(1));
		taps.push(jump.to(plan(2)));
		await vi.waitFor(() => expect(windows).toHaveLength(2));
		for (const i of order) windows[i](around([9, 20][i]));
		await Promise.all(taps);

		expect(arrive).toHaveBeenCalledExactlyOnceWith(20);
		expect(ctx.posts.map((p) => p.id)).toEqual([20]);
	});

	it('words a throw that is a bug of ours, not a request failing', async () => {
		const { jump } = setup();
		vi.mocked(getPostAnchor).mockRejectedValue(new TypeError("Cannot read properties of null (reading 'post_id')"));
		await jump.to(plan(1));
		expect(jump.error).toBe('Could not open that in the chat.');
	});

	it('asks for no window for a tap a newer one has overtaken', async () => {
		const { jump } = setup();
		let answer: (found: { post_id: number }) => void = () => {};
		vi.mocked(getPostAnchor)
			.mockImplementationOnce(() => new Promise((ok) => (answer = ok)))
			.mockResolvedValueOnce({ post_id: 20 });
		vi.mocked(listGamePosts).mockResolvedValue(around(20));

		const older = jump.to(plan(1));
		await jump.to(plan(2));
		answer({ post_id: 9 });
		await older;

		expect(listGamePosts).toHaveBeenCalledExactlyOnceWith(1, { aroundID: 20 });
	});

	it('does not report an older tap failing after a newer one has landed', async () => {
		const { jump } = setup();
		let fail: (e: unknown) => void = () => {};
		vi.mocked(getPostAnchor)
			.mockImplementationOnce(() => new Promise((_, no) => (fail = no)))
			.mockResolvedValueOnce({ post_id: 20 });
		vi.mocked(listGamePosts).mockResolvedValue(around(20));

		const older = jump.to(plan(1));
		await jump.to(plan(2));
		fail(offline());
		await older;

		expect(jump.error).toBe('');
	});
});

// A round or act pip: the server picks the post, so the window is looked in only after it answers.
describe('a jump from a pip', () => {
	it('stays in the live window when the post it names is already loaded', async () => {
		const { ctx, arrive, jump } = setup();
		vi.mocked(getStageAnchor).mockResolvedValue({ post_id: 500 });
		await jump.to({ prologueRound: 2 });
		expect(getStageAnchor).toHaveBeenCalledExactlyOnceWith(1, { prologueRound: 2 });
		expect(listGamePosts).not.toHaveBeenCalled();
		expect(ctx.mode).toBe('live');
		expect(arrive).toHaveBeenCalledExactlyOnceWith(500);
	});

	it('says nothing, and goes nowhere, when there is nothing to land on', async () => {
		const { arrive, jump } = setup();
		vi.mocked(getStageAnchor).mockRejectedValue(new ApiError('no matching post', 404));
		await jump.to({ shakeUpAct: 'esteem' });
		expect(jump.error).toBe('');
		expect(arrive).not.toHaveBeenCalled();
	});

	// The first press is out, a second is made, and only the second says anything.
	it.each(['answers', 'fails'])('takes the last pip pressed when the first %s late', async (end) => {
		const { arrive, jump } = setup();
		let answer: (found: { post_id: number }) => void = () => {};
		let fail: (e: unknown) => void = () => {};
		vi.mocked(getStageAnchor)
			.mockImplementationOnce(
				() =>
					new Promise((ok, no) => {
						answer = ok;
						fail = no;
					}),
			)
			.mockResolvedValueOnce({ post_id: 20 });
		vi.mocked(listGamePosts).mockResolvedValue(around(20));

		const older = jump.to({ prologueRound: 1 });
		await jump.to({ prologueRound: 2 });
		if (end === 'answers') answer({ post_id: 9 });
		else fail(offline());
		await older;

		expect(arrive).toHaveBeenCalledExactlyOnceWith(20);
		expect(jump.error).toBe('');
		expect(listGamePosts).toHaveBeenCalledExactlyOnceWith(1, { aroundID: 20 });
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
			const { ctx, arrive, jump, answer, requests, ids } = held();
			const back = returnToNow(ctx);
			const jumped = jump.to(plan(1));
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
			const { ctx, arrive, jump, answer, requests, ids } = held();
			const jumped = jump.to(plan(1));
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
		const { ctx, arrive, jump, answer, ids } = held();
		ctx.posts = [{ id: 40, system_code: 'plan.prepared', plan_id: 1 } as ChatPost];
		const back = returnToNow(ctx);
		await jump.to(plan(1));
		answer.back();
		await back;
		expect(ids()).toEqual([40]);
		expect(arrive).toHaveBeenCalledExactlyOnceWith(40);
	});

	// The chip's "Loading…" lasts as long as this promise, so a return nobody is
	// waiting on must not hold it (or the next tap) until it answers.
	it('lets go of a return as soon as a jump overtakes it, and says whether it landed', async () => {
		const { ctx, jump, answer, requests } = held();
		let landed: unknown = 'still out';
		void returnToNow(ctx).then((l) => (landed = l));
		void jump.to(plan(1));
		await requests(2);
		expect(landed).toBe(false);

		const again = returnToNow(ctx);
		answer.back();
		await expect(again).resolves.toBe(true);
	});

	it('does not fail a return that a jump has overtaken', async () => {
		const { ctx, jump, answer, requests } = held();
		const back = returnToNow(ctx);
		const jumped = jump.to(plan(1));
		await requests(2);
		answer.failBack();
		await expect(back).resolves.toBe(false);
		answer.jump();
		await jumped;
	});
});
