import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ChatPost, PostWindow } from '#lib/api/index.js';
import { ApiError, OFFLINE_MESSAGE } from '#lib/api/client.js';
import type { ChatFeedContext } from './chatFeed';
import { RecordJump } from './recordJump.svelte.js';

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

/** A live chat whose window holds none of the posts a jump looks for. */
function setup() {
	const ctx = {
		gameID: 1,
		posts: [post(500)],
		mode: 'live',
		hasMoreBefore: false,
		hasMoreAfter: false,
	} as ChatFeedContext;
	const arrive = vi.fn();
	return { ctx, arrive, jump: new RecordJump(ctx, arrive) };
}

const plan = (planID: number) => ({ code: 'plan.prepared', planID }) as const;

beforeEach(() => {
	vi.mocked(getPostAnchor).mockReset();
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
