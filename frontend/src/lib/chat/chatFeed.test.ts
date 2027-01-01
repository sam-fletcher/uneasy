import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { ChatPost, PostWindow } from '#lib/api/index.js';
import { ApiError } from '#lib/api/client.js';
import { SEVERITY } from './severity.js';
import {
	isUnreadPost,
	countUnread,
	hasUnreadMention,
	buildFeedItems,
	withoutHeld,
	systemCodeFamily,
	markForCode,
	toneForCode,
	assetTypeForLogPost,
	joinedPlayerID,
	planOutcomeOf,
	parseSceneStartedData,
	sceneRecordLine,
	mergeAppend,
	mergePrepend,
	isNearBottom,
	loadInitialWindow,
	fetchOlderPage,
	appendLivePost,
	reconnectResync,
	enterHistoryMode,
	returnToNow,
	chooseWindow,
	resolveAnchor,
	reportReadMarker,
	replacePost,
	rewindMarkerTo,
	holdOwnPost,
	postsToDraw,
	isNewerCopy,
	deleteOwnPost,
	stopCatchUp,
	filledIn,
	type ChatFeedContext,
	type FeedItem,
} from './chatFeed';

vi.mock('#lib/api/index.js', () => ({
	listGamePosts: vi.fn(),
	getPostAnchor: vi.fn(),
	updateReadMarker: vi.fn(),
	rewindReadMarker: vi.fn(),
	deletePlayerPost: vi.fn(),
}));

import { listGamePosts, getPostAnchor, updateReadMarker, rewindReadMarker, deletePlayerPost } from '#lib/api/index.js';

function makePost(over: Partial<ChatPost> = {}): ChatPost {
	return {
		id: 1,
		game_id: 1,
		row_number: null,
		plan_id: null,
		scene_id: null,
		author_id: null,
		body: 'x',
		created_at: '2026-07-01T10:00:00.000Z',
		severity: 0,
		system_code: null,
		system_data: null,
		speaking_as_asset_id: null,
		...over,
	};
}

// Every context made, so that a catch-up that failed does not try again into a later test.
const made: ChatFeedContext[] = [];
afterEach(() => made.splice(0).forEach(stopCatchUp));

/** A context whose window a list has answered up to its newest post, unless `syncedTo` says otherwise. */
function makeCtx(over: Partial<ChatFeedContext> = {}): ChatFeedContext {
	const ctx: ChatFeedContext = {
		gameID: 1,
		posts: [],
		mode: 'live',
		hasMoreBefore: false,
		hasMoreAfter: false,
		lastReadPostID: 0,
		initialReadMarker: 0,
		loadingOlder: false,
		syncedAt: null,
		syncedTo: over.posts?.at(-1)?.id ?? null,
		ownPosts: [],
		...over,
	};
	made.push(ctx);
	return ctx;
}

beforeEach(() => {
	vi.mocked(listGamePosts).mockReset();
	vi.mocked(getPostAnchor).mockReset();
	vi.mocked(updateReadMarker).mockReset();
});

describe('isUnreadPost / countUnread', () => {
	it('counts a player message from someone else as unread', () => {
		const post = makePost({ id: 5, author_id: 2 });
		expect(isUnreadPost(post, 4, 1)).toBe(true);
	});

	it("never counts the viewer's own post as unread", () => {
		const post = makePost({ id: 5, author_id: 1 });
		expect(isUnreadPost(post, 4, 1)).toBe(false);
	});

	it('excludes posts at or before the marker', () => {
		expect(isUnreadPost(makePost({ id: 4, author_id: 2 }), 4, 1)).toBe(false);
		expect(isUnreadPost(makePost({ id: 3, author_id: 2 }), 4, 1)).toBe(false);
	});

	it('hides Trace-tier system posts (below Default) from the unread rule', () => {
		const trace = makePost({ id: 5, author_id: null, severity: SEVERITY.TRACE });
		expect(isUnreadPost(trace, 4, 1)).toBe(false);
	});

	it('counts Default-and-up system posts as unread', () => {
		const boundary = makePost({ id: 5, author_id: null, severity: SEVERITY.DEFAULT });
		expect(isUnreadPost(boundary, 4, 1)).toBe(true);
	});

	it('countUnread sums the rule across the window', () => {
		const posts = [
			makePost({ id: 5, author_id: 2 }),
			makePost({ id: 6, author_id: 1 }), // own post — excluded
			makePost({ id: 7, author_id: null, severity: SEVERITY.TRACE }), // trace — excluded
			makePost({ id: 8, author_id: null, severity: SEVERITY.IMPORTANT }),
		];
		expect(countUnread(posts, 4, 1)).toBe(2);
	});
});

describe('hasUnreadMention', () => {
	const pinged = (id: number, ids: number[], over: Partial<ChatPost> = {}) =>
		makePost({ id, author_id: 2, mentioned_player_ids: ids, ...over });

	it('is true while an unread post pings the viewer', () => {
		expect(hasUnreadMention([pinged(5, [1])], 4, 1)).toBe(true);
	});

	it('is false once the marker passes the post: reading clears the red dot', () => {
		expect(hasUnreadMention([pinged(5, [1])], 5, 1)).toBe(false);
	});

	it('is false for a post that pings someone else, or nobody', () => {
		expect(hasUnreadMention([pinged(5, [3])], 4, 1)).toBe(false);
		expect(hasUnreadMention([pinged(5, [])], 4, 1)).toBe(false);
		expect(hasUnreadMention([makePost({ id: 5, author_id: 2 })], 4, 1)).toBe(false);
	});

	it("is false for the viewer's own post, and with no viewer", () => {
		expect(hasUnreadMention([pinged(5, [1], { author_id: 1 })], 4, 1)).toBe(false);
		expect(hasUnreadMention([pinged(5, [1])], 4, null)).toBe(false);
	});

	it('counts a system post with no author that pings the viewer, as an old scene start does', () => {
		// Scene starts no longer ping (DECISIONS, "Who the scene waits on"), but posts made before
		// then keep their mentions. A system post at IMPORTANT severity passes isUnreadPost.
		const start = makePost({
			id: 5,
			author_id: null,
			severity: SEVERITY.IMPORTANT,
			system_code: 'scene.started',
			mentioned_player_ids: [1],
		});
		expect(hasUnreadMention([start], 4, 1)).toBe(true);
		expect(hasUnreadMention([start], 4, 3)).toBe(false); // not named: blue dot at most
		expect(hasUnreadMention([start], 5, 1)).toBe(false); // read past it: the red clears
	});

	it('finds one ping among many unread posts', () => {
		const posts = [pinged(5, []), pinged(6, [1]), pinged(7, [])];
		expect(hasUnreadMention(posts, 4, 1)).toBe(true);
		expect(hasUnreadMention(posts, 6, 1)).toBe(false);
	});
});

describe('buildFeedItems', () => {
	it('inserts a day divider once per calendar day', () => {
		const posts = [
			makePost({ id: 1, created_at: '2026-07-01T09:00:00.000Z' }),
			makePost({ id: 2, created_at: '2026-07-01T10:00:00.000Z' }),
			makePost({ id: 3, created_at: '2026-07-02T09:00:00.000Z' }),
		];
		const items = buildFeedItems(posts, { unreadAfterID: 999, currentPlayerID: 1 });
		const dividers = items.filter((i) => i.kind === 'day-divider');
		expect(dividers).toHaveLength(2);
		expect(items.map((i) => i.kind)).toEqual(['day-divider', 'post', 'post', 'day-divider', 'post']);
	});

	it('places the unread divider right before the first unread post', () => {
		const posts = [
			makePost({ id: 1, author_id: 2 }),
			makePost({ id: 2, author_id: 2 }),
			makePost({ id: 3, author_id: 2 }),
		];
		const items = buildFeedItems(posts, { unreadAfterID: 1, currentPlayerID: 1 });
		const idx = items.findIndex((i) => i.kind === 'unread-divider');
		expect(idx).toBeGreaterThan(-1);
		const next = items[idx + 1];
		expect(next.kind).toBe('post');
		expect(next.kind === 'post' && next.post.id).toBe(2);
		// Exactly one divider even though two posts qualify as unread.
		expect(items.filter((i) => i.kind === 'unread-divider')).toHaveLength(1);
	});

	it('omits the unread divider entirely when nothing is unread', () => {
		const posts = [makePost({ id: 1, author_id: 1 }), makePost({ id: 2, author_id: 1 })];
		const items = buildFeedItems(posts, { unreadAfterID: 0, currentPlayerID: 1 });
		expect(items.some((i) => i.kind === 'unread-divider')).toBe(false);
	});

	it('labels today and yesterday relative to the supplied `now`', () => {
		const now = new Date('2026-07-03T12:00:00.000Z');
		const posts = [
			makePost({ id: 1, created_at: '2026-07-02T09:00:00.000Z' }),
			makePost({ id: 2, created_at: '2026-07-03T09:00:00.000Z' }),
		];
		const items = buildFeedItems(posts, { unreadAfterID: 999, currentPlayerID: 1, now });
		const labels = items.filter((i) => i.kind === 'day-divider').map((i) => i.kind === 'day-divider' && i.label);
		expect(labels).toEqual(['Yesterday', 'Today']);
	});

	it('marks a system post as continuing a run only when the previous item was also a system post', () => {
		const posts = [
			makePost({ id: 1, author_id: null, system_code: 'asset.created' }),
			makePost({ id: 2, author_id: null, system_code: 'marginalia.added' }),
			makePost({ id: 3, author_id: 1 }), // player message breaks the run
			makePost({ id: 4, author_id: null, system_code: 'asset.renamed' }),
		];
		const items = buildFeedItems(posts, { unreadAfterID: 999, currentPlayerID: 1 });
		const postItems = items.filter((i) => i.kind === 'post');
		expect(postItems.map((i) => i.kind === 'post' && i.continuesRun)).toEqual([false, true, false, false]);
	});

	it('does not carry a run across a day divider', () => {
		const posts = [
			makePost({ id: 1, author_id: null, system_code: 'asset.created', created_at: '2026-07-01T09:00:00.000Z' }),
			makePost({ id: 2, author_id: null, system_code: 'asset.renamed', created_at: '2026-07-02T09:00:00.000Z' }),
		];
		const items = buildFeedItems(posts, { unreadAfterID: 999, currentPlayerID: 1 });
		const postItems = items.filter((i) => i.kind === 'post');
		expect(postItems.map((i) => i.kind === 'post' && i.continuesRun)).toEqual([false, false]);
	});

	it('does not carry a run across the unread divider', () => {
		const posts = [
			makePost({ id: 1, author_id: null, system_code: 'asset.created', severity: SEVERITY.DEFAULT }),
			makePost({ id: 2, author_id: null, system_code: 'marginalia.added', severity: SEVERITY.DEFAULT }),
		];
		const items = buildFeedItems(posts, { unreadAfterID: 1, currentPlayerID: 1 });
		const postItems = items.filter((i) => i.kind === 'post');
		expect(postItems.map((i) => i.kind === 'post' && i.continuesRun)).toEqual([false, false]);
	});

	it('collapses a consecutive run of ranking.* posts into one ranking-group item', () => {
		const posts = [
			makePost({ id: 1, author_id: null, system_code: 'ranking.updated' }),
			makePost({ id: 2, author_id: null, system_code: 'ranking.category' }),
			makePost({ id: 3, author_id: null, system_code: 'ranking.plan' }),
			makePost({ id: 4, author_id: null, system_code: 'ranking.standing' }),
		];
		const items = buildFeedItems(posts, { unreadAfterID: 999, currentPlayerID: 1 });
		expect(items.map((i) => i.kind)).toEqual(['day-divider', 'ranking-group']);
		const group = items.find((i) => i.kind === 'ranking-group');
		expect(group?.kind === 'ranking-group' && group.posts.map((p) => p.id)).toEqual([1, 2, 3, 4]);
	});

	it('splits ranking groups when a non-ranking post interrupts the burst', () => {
		const posts = [
			makePost({ id: 1, author_id: null, system_code: 'ranking.updated' }),
			makePost({ id: 2, author_id: null, system_code: 'ranking.category' }),
			makePost({ id: 3, author_id: 1 }), // an in-between player message
			makePost({ id: 4, author_id: null, system_code: 'ranking.plan' }),
		];
		const items = buildFeedItems(posts, { unreadAfterID: 999, currentPlayerID: 1 });
		expect(items.map((i) => i.kind)).toEqual(['day-divider', 'ranking-group', 'post', 'ranking-group']);
	});

	it('treats a lone ranking.* post as a one-post ranking-group', () => {
		const posts = [makePost({ id: 1, author_id: null, system_code: 'ranking.updated' })];
		const items = buildFeedItems(posts, { unreadAfterID: 999, currentPlayerID: 1 });
		expect(items.map((i) => i.kind)).toEqual(['day-divider', 'ranking-group']);
	});

	it('a ranking-group counts as a system post for run-continuation on both sides', () => {
		const posts = [
			makePost({ id: 1, author_id: null, system_code: 'asset.created' }),
			makePost({ id: 2, author_id: null, system_code: 'ranking.updated' }),
			makePost({ id: 3, author_id: null, system_code: 'ranking.category' }),
			makePost({ id: 4, author_id: null, system_code: 'asset.renamed' }),
		];
		const items = buildFeedItems(posts, { unreadAfterID: 999, currentPlayerID: 1 });
		expect(items.map((i) => i.kind)).toEqual(['day-divider', 'post', 'ranking-group', 'post']);
		const [, post1, group, post4] = items;
		expect(post1.kind === 'post' && post1.continuesRun).toBe(false);
		expect(group.kind === 'ranking-group' && group.continuesRun).toBe(true);
		expect(post4.kind === 'post' && post4.continuesRun).toBe(true);
	});
});

describe('buildFeedItems — a speaker\'s run (DECISIONS "Chat and the action log", 2026-12-07)', () => {
	const opts = { unreadAfterID: 999, currentPlayerID: 1 };
	const at = (minutes: number) => new Date(Date.UTC(2026, 6, 1, 10, 0) + minutes * 60_000).toISOString();
	// A player message from bob (player 2), speaking as himself unless told otherwise.
	const msg = (id: number, minutes: number, over: Partial<ChatPost> = {}) =>
		makePost({ id, author_id: 2, created_at: at(minutes), body: `m${id}`, ...over });
	const sysPost = (id: number, minutes: number, over: Partial<ChatPost> = {}) =>
		makePost({ id, author_id: null, created_at: at(minutes), system_code: 'asset.created', ...over });

	// continuesSpeaker of every player message by id (log lines left out), wherever it sits (inside a scene or plan span too).
	function speakerFlags(items: FeedItem[]): Record<number, boolean> {
		const out: Record<number, boolean> = {};
		const walk = (list: FeedItem[]) => {
			for (const item of list) {
				if (item.kind === 'post' && item.post.author_id != null) out[item.post.id] = item.continuesSpeaker;
				else if (item.kind === 'scene-group' || item.kind === 'plan-group') walk(item.items);
			}
		};
		walk(items);
		return out;
	}
	const flagsOf = (posts: ChatPost[]) => speakerFlags(buildFeedItems(posts, opts));

	it('a second message from the same speaker continues the run; the first does not', () => {
		expect(flagsOf([msg(1, 0), msg(2, 1)])).toEqual({ 1: false, 2: true });
	});

	it('a run is as long as the speaker keeps going, each message measured from the one before', () => {
		// 20 minutes from the first, but 10 from the second: still one run.
		expect(flagsOf([msg(1, 0), msg(2, 10), msg(3, 20)])).toEqual({ 1: false, 2: true, 3: true });
	});

	it('a different account starts a new run', () => {
		expect(flagsOf([msg(1, 0), makePost({ id: 2, author_id: 3, created_at: at(1), body: 'm2' })])).toEqual({
			1: false,
			2: false,
		});
	});

	it('the same account speaking as a different persona starts a new run, both ways', () => {
		expect(flagsOf([msg(1, 0), msg(2, 1, { speaking_as_asset_id: 9 })])).toEqual({ 1: false, 2: false });
		expect(flagsOf([msg(1, 0, { speaking_as_asset_id: 9 }), msg(2, 1)])).toEqual({ 1: false, 2: false });
	});

	it('the same peer spoken for by two players is two speakers', () => {
		const borrowed = [msg(1, 0, { speaking_as_asset_id: 9 }), msg(2, 1, { author_id: 3, speaking_as_asset_id: 9 })];
		expect(flagsOf(borrowed)).toEqual({ 1: false, 2: false });
	});

	it('a log line between two messages breaks the run', () => {
		expect(flagsOf([msg(1, 0), sysPost(2, 0.5), msg(3, 1)])).toEqual({ 1: false, 3: false });
	});

	it('a ranking group between two messages breaks the run', () => {
		const ranking = sysPost(2, 0.5, { system_code: 'ranking.updated' });
		expect(flagsOf([msg(1, 0), ranking, msg(3, 1)])).toEqual({ 1: false, 3: false });
	});

	it('a day divider breaks the run', () => {
		// Local midnight, so the two posts fall on different days in any timezone.
		const late = new Date(2026, 6, 1, 23, 55).toISOString();
		const early = new Date(2026, 6, 2, 0, 5).toISOString();
		const posts = [msg(1, 0, { created_at: late }), msg(2, 0, { created_at: early })];
		expect(flagsOf(posts)).toEqual({ 1: false, 2: false });
	});

	it('the "New messages" divider breaks the run', () => {
		// Post 1 is read, so the divider falls before post 2, the first unread one.
		const items = buildFeedItems([msg(1, 0), msg(2, 1)], { unreadAfterID: 1, currentPlayerID: 1 });
		const idx = items.findIndex((i) => i.kind === 'unread-divider');
		expect(idx).toBeGreaterThan(-1);
		expect(speakerFlags(items)).toEqual({ 1: false, 2: false });
	});

	it('the first message inside a scene does not continue a run from before it', () => {
		const sceneStarted = makePost({
			id: 2,
			author_id: null,
			system_code: 'scene.started',
			scene_id: 7,
			created_at: at(1),
		});
		const inside = msg(3, 2, { scene_id: 7 });
		expect(flagsOf([msg(1, 0), sceneStarted, inside])).toEqual({ 1: false, 3: false });
	});

	it('a later message inside a scene continues a run from the same speaker', () => {
		const sceneStarted = makePost({
			id: 1,
			author_id: null,
			system_code: 'scene.started',
			scene_id: 7,
			created_at: at(0),
		});
		const first = msg(2, 1, { scene_id: 7 });
		const second = msg(3, 2, { scene_id: 7 });
		expect(flagsOf([sceneStarted, first, second])).toEqual({ 2: false, 3: true });
	});

	it('the first message inside a plan span does not continue a run from before it', () => {
		const resolving = makePost({
			id: 2,
			author_id: null,
			system_code: 'plan.resolving',
			plan_id: 4,
			created_at: at(1),
		});
		const inside = msg(3, 2, { plan_id: 4 });
		expect(flagsOf([msg(1, 0), resolving, inside])).toEqual({ 1: false, 3: false });
	});

	it('a later message inside a plan span continues a run from the same speaker', () => {
		const resolving = makePost({
			id: 1,
			author_id: null,
			system_code: 'plan.resolving',
			plan_id: 4,
			created_at: at(0),
		});
		const first = msg(2, 1, { plan_id: 4 });
		const second = msg(3, 2, { plan_id: 4 });
		expect(flagsOf([resolving, first, second])).toEqual({ 2: false, 3: true });
	});

	it('exactly 15 minutes after the previous message continues the run; 15 minutes and a second does not', () => {
		expect(flagsOf([msg(1, 0), msg(2, 15)])).toEqual({ 1: false, 2: true });
		const oneSecondLater = new Date(Date.parse(at(15)) + 1000).toISOString();
		expect(flagsOf([msg(1, 0), msg(2, 0, { created_at: oneSecondLater })])).toEqual({ 1: false, 2: false });
	});

	it('a Does continues the run, and a Says after a Does from the same peer continues it too', () => {
		const does = msg(1, 0, { speaking_as_asset_id: 9, voice: 'does' });
		const says = msg(2, 1, { speaking_as_asset_id: 9, voice: 'says' });
		expect(flagsOf([does, says])).toEqual({ 1: false, 2: true });
	});

	it('a Says followed by a Does from the same peer continues the run as well', () => {
		const says = msg(1, 0, { speaking_as_asset_id: 9, voice: 'says' });
		const does = msg(2, 1, { speaking_as_asset_id: 9, voice: 'does' });
		expect(flagsOf([says, does])).toEqual({ 1: false, 2: true });
	});

	it('the first message after a plan span closes does not continue a run from inside it', () => {
		const resolving = makePost({
			id: 1,
			author_id: null,
			system_code: 'plan.resolving',
			plan_id: 4,
			created_at: at(0),
		});
		const inside = msg(2, 1, { plan_id: 4 });
		const outcome = makePost({
			id: 3,
			author_id: null,
			system_code: 'plan.resolved.make',
			plan_id: 4,
			created_at: at(2),
		});
		const after = msg(4, 3);
		expect(flagsOf([resolving, inside, outcome, after])).toEqual({ 2: false, 4: false });
	});

	it('a message that arrives after the rest changes nothing already in the feed', () => {
		const before = flagsOf([msg(1, 0), msg(2, 1)]);
		const after = flagsOf([msg(1, 0), msg(2, 1), makePost({ id: 3, author_id: 3, created_at: at(2) })]);
		expect(after[1]).toBe(before[1]);
		expect(after[2]).toBe(before[2]);
	});

	it('an edit never changes the grouping: the persona is fixed and the voice is not part of the rule', () => {
		const posts = [
			msg(1, 0, { speaking_as_asset_id: 9, voice: 'says' }),
			msg(2, 1, { speaking_as_asset_id: 9, voice: 'says' }),
		];
		const edited = [posts[0], { ...posts[1], body: 'reworded', voice: 'does' as const, edited_at: at(3) }];
		expect(flagsOf(edited)).toEqual(flagsOf(posts));
	});
});

describe('buildFeedItems — scene grouping (Phase 4b)', () => {
	function sceneStarted(over: Partial<ChatPost> = {}): ChatPost {
		return makePost({
			id: 1,
			author_id: null,
			system_code: 'scene.started',
			scene_id: 7,
			severity: SEVERITY.IMPORTANT,
			body: 'Scene: Aldric at The Mill, Days later',
			system_data: {
				scene_id: 7,
				kind: 'turn',
				focus_player_id: 3,
				location: 'The Mill',
				time_label: 'Days later',
				prompt: 'What do you do?',
				participants: ['Aldric', 'Lady Wren'],
			},
			...over,
		});
	}
	function sceneEnded(over: Partial<ChatPost> = {}): ChatPost {
		return makePost({
			author_id: null,
			system_code: 'scene.ended',
			scene_id: 7,
			severity: SEVERITY.IMPORTANT,
			body: 'Sam ends the scene',
			...over,
		});
	}

	it('wraps everything between scene.started and scene.ended in one closed group', () => {
		const posts = [
			sceneStarted({ id: 1 }),
			makePost({ id: 2, author_id: 2, scene_id: 7, body: 'hello' }),
			makePost({ id: 3, author_id: 2, scene_id: 7, speaking_as_asset_id: 9, body: 'in character' }),
			sceneEnded({ id: 4 }),
		];
		const items = buildFeedItems(posts, { unreadAfterID: 999, currentPlayerID: 1 });
		expect(items.map((i) => i.kind)).toEqual(['day-divider', 'scene-group']);
		const group = items[1];
		if (group.kind !== 'scene-group') throw new Error('expected a scene-group');
		expect(group.sceneID).toBe(7);
		expect(group.startPost?.id).toBe(1);
		expect(group.endPost?.id).toBe(4);
		expect(group.open).toBe(false);
		// The two inner posts, not the start/end boundary markers.
		expect(group.messageCount).toBe(2);
		expect(group.items.map((i) => i.kind)).toEqual(['post', 'post', 'post']);
	});

	it('renders open when the scene has not ended yet', () => {
		const posts = [sceneStarted({ id: 1 }), makePost({ id: 2, author_id: 2, scene_id: 7 })];
		const items = buildFeedItems(posts, { unreadAfterID: 999, currentPlayerID: 1 });
		const group = items.find((i) => i.kind === 'scene-group');
		expect(group?.kind === 'scene-group' && group.open).toBe(true);
		expect(group?.kind === 'scene-group' && group.endPost).toBeNull();
	});

	it('renders open when the loaded window is truncated before the scene ends', () => {
		const posts = [
			sceneStarted({ id: 1 }),
			makePost({ id: 2, author_id: 2, scene_id: 7 }),
			makePost({ id: 3, author_id: 2, scene_id: 7 }),
		];
		const items = buildFeedItems(posts, { unreadAfterID: 999, currentPlayerID: 1 });
		const group = items.find((i) => i.kind === 'scene-group');
		expect(group?.kind === 'scene-group' && group.open).toBe(true);
	});

	it('infers a headerless open group when the window starts mid-scene (front truncation)', () => {
		// An `around` fetch can land inside a scene without ever loading its
		// scene.started post — only the scene_id stamp on later posts marks it.
		const posts = [
			makePost({ id: 50, author_id: 2, scene_id: 7, body: 'already mid-scene' }),
			makePost({ id: 51, author_id: 3, scene_id: 7 }),
		];
		const items = buildFeedItems(posts, { unreadAfterID: 999, currentPlayerID: 1 });
		expect(items.map((i) => i.kind)).toEqual(['scene-group']);
		const group = items[0];
		if (group.kind !== 'scene-group') throw new Error('expected a scene-group');
		expect(group.sceneID).toBe(7);
		expect(group.startPost).toBeNull();
		expect(group.open).toBe(true);
		expect(group.items.map((i) => i.kind)).toEqual(['day-divider', 'post', 'post']);
	});

	it('closes a front-truncated group once its scene.ended is reached', () => {
		const posts = [makePost({ id: 50, author_id: 2, scene_id: 7 }), sceneEnded({ id: 51 })];
		const items = buildFeedItems(posts, { unreadAfterID: 999, currentPlayerID: 1 });
		const group = items.find((i) => i.kind === 'scene-group');
		expect(group?.kind === 'scene-group' && group.open).toBe(false);
		expect(group?.kind === 'scene-group' && group.endPost?.id).toBe(51);
	});

	it('keeps table-talk and in-character posts in one chronology inside the group', () => {
		const posts = [
			sceneStarted({ id: 1 }),
			makePost({ id: 2, author_id: 2, scene_id: 7, speaking_as_asset_id: null }), // table-talk
			makePost({ id: 3, author_id: 2, scene_id: 7, speaking_as_asset_id: 9 }), // in-character
			sceneEnded({ id: 4 }),
		];
		const items = buildFeedItems(posts, { unreadAfterID: 999, currentPlayerID: 1 });
		const group = items.find((i) => i.kind === 'scene-group');
		if (group?.kind !== 'scene-group') throw new Error('expected a scene-group');
		const innerPostIDs = group.items.filter((i) => i.kind === 'post').map((i) => i.kind === 'post' && i.post.id);
		expect(innerPostIDs).toEqual([2, 3, 4]);
	});

	it('counts unread posts inside the scene and flags the unread-divider position', () => {
		const posts = [
			sceneStarted({ id: 1 }),
			makePost({ id: 2, author_id: 2, scene_id: 7 }), // read
			makePost({ id: 3, author_id: 2, scene_id: 7 }), // unread
			makePost({ id: 4, author_id: 2, scene_id: 7 }), // unread
		];
		const items = buildFeedItems(posts, { unreadAfterID: 2, currentPlayerID: 1 });
		const group = items.find((i) => i.kind === 'scene-group');
		if (group?.kind !== 'scene-group') throw new Error('expected a scene-group');
		expect(group.unreadCount).toBe(2);
		expect(group.unreadDividerInside).toBe(true);
		expect(group.items.some((i) => i.kind === 'unread-divider')).toBe(true);
	});

	it('does not flag unreadDividerInside when the divider falls before the scene starts', () => {
		const posts = [
			makePost({ id: 1, author_id: 2 }), // unread, before the scene, outside any group
			sceneStarted({ id: 2 }),
			makePost({ id: 3, author_id: 2, scene_id: 7 }),
		];
		const items = buildFeedItems(posts, { unreadAfterID: 0, currentPlayerID: 1 });
		expect(items.some((i) => i.kind === 'unread-divider')).toBe(true);
		const group = items.find((i) => i.kind === 'scene-group');
		expect(group?.kind === 'scene-group' && group.unreadDividerInside).toBe(false);
	});

	it('excludes the boundary markers themselves from messageCount', () => {
		const posts = [sceneStarted({ id: 1 }), makePost({ id: 2, author_id: 2, scene_id: 7 }), sceneEnded({ id: 3 })];
		const items = buildFeedItems(posts, { unreadAfterID: 999, currentPlayerID: 1 });
		const group = items.find((i) => i.kind === 'scene-group');
		expect(group?.kind === 'scene-group' && group.messageCount).toBe(1);
	});

	it('leaves posts sent between scenes at the top level', () => {
		const posts = [
			sceneStarted({ id: 1 }),
			makePost({ id: 2, author_id: 2, scene_id: 7 }),
			sceneEnded({ id: 3 }),
			makePost({ id: 4, author_id: 2, scene_id: null, body: 'between scenes' }),
		];
		const items = buildFeedItems(posts, { unreadAfterID: 999, currentPlayerID: 1 });
		expect(items.map((i) => i.kind)).toEqual(['day-divider', 'scene-group', 'post']);
		const lastItem = items[2];
		expect(lastItem.kind === 'post' && lastItem.post.id).toBe(4);
	});
});

describe('buildFeedItems — plan-resolution spans (hierarchy-plan S3)', () => {
	function planResolving(over: Partial<ChatPost> = {}): ChatPost {
		return makePost({
			id: 10,
			author_id: null,
			system_code: 'plan.resolving',
			plan_id: 4,
			row_number: 3,
			severity: SEVERITY.IMPORTANT,
			body: 'Seek Answers is resolving.',
			...over,
		});
	}
	function planResolved(over: Partial<ChatPost> = {}): ChatPost {
		return makePost({
			author_id: null,
			system_code: 'plan.resolved.make',
			plan_id: 4,
			row_number: 3,
			severity: SEVERITY.IMPORTANT,
			body: 'Seek Answers succeeded.',
			...over,
		});
	}
	function planSceneStarted(over: Partial<ChatPost> = {}): ChatPost {
		return makePost({
			author_id: null,
			system_code: 'scene.started',
			plan_id: 4,
			scene_id: 12,
			severity: SEVERITY.IMPORTANT,
			body: 'Host Festivity — the scene opens.',
			system_data: {
				scene_id: 12,
				kind: 'plan',
				focus_player_id: 3,
				plan_id: 4,
				participants: ['Aldric', 'Lady Wren'],
			},
			...over,
		});
	}
	function planSceneEnded(over: Partial<ChatPost> = {}): ChatPost {
		return makePost({
			author_id: null,
			system_code: 'scene.ended',
			plan_id: 4,
			scene_id: 12,
			severity: SEVERITY.IMPORTANT,
			body: 'Host Festivity — the scene ends.',
			...over,
		});
	}

	// ── Plain span (the eight plan types with no PlanSceneStager) ────────────

	it('opens at plan.resolving, absorbs the resolution, and closes at the terminal post', () => {
		const posts = [
			planResolving({ id: 10 }),
			makePost({ id: 11, author_id: null, system_code: 'roll.resolved', plan_id: 4, severity: SEVERITY.IMPORTANT }),
			makePost({ id: 12, author_id: null, system_code: 'plan.seek_answers', plan_id: 4, severity: SEVERITY.DEFAULT }),
			planResolved({ id: 13 }),
		];
		const items = buildFeedItems(posts, { unreadAfterID: 999, currentPlayerID: 1 });
		expect(items.map((i) => i.kind)).toEqual(['day-divider', 'plan-group']);
		const group = items[1];
		if (group.kind !== 'plan-group') throw new Error('expected a plan-group');
		expect(group.planID).toBe(4);
		expect(group.resolvingPost.id).toBe(10);
		expect(group.outcomePost?.id).toBe(13);
		expect(group.outcome).toBe('make');
		expect(group.open).toBe(false);
		// The boundary posts are the card's header/footer, not body lines.
		expect(group.items.map((i) => (i.kind === 'post' ? i.post.id : i.kind))).toEqual([11, 12]);
		expect(group.messageCount).toBe(2);
	});

	it('keeps plan.declared out of the span too, like the preparation line', () => {
		// A declaration waits in its delay vote, possibly for days: its line must not
		// open or close a resolution span either.
		const posts = [
			makePost({ id: 1, author_id: null, system_code: 'plan.declared', plan_id: 4, severity: SEVERITY.IMPORTANT }),
			planResolving({ id: 10 }),
			planResolved({ id: 11 }),
		];
		const items = buildFeedItems(posts, { unreadAfterID: 999, currentPlayerID: 1 });
		expect(items.map((i) => i.kind)).toEqual(['day-divider', 'post', 'plan-group']);
		const declared = items[1];
		expect(declared.kind === 'post' && declared.post.id).toBe(1);
	});

	it('keeps plan.prepared out of the span entirely, at its own position', () => {
		// Preparation can precede resolution by many rows — the whole reason the
		// span opens at plan.resolving instead (chronology invariant).
		const posts = [
			makePost({ id: 1, author_id: null, system_code: 'plan.prepared', plan_id: 4, severity: SEVERITY.IMPORTANT }),
			makePost({ id: 2, author_id: null, system_code: 'row.advanced', severity: SEVERITY.BOUNDARY }),
			planResolving({ id: 10 }),
			planResolved({ id: 11 }),
		];
		const items = buildFeedItems(posts, { unreadAfterID: 999, currentPlayerID: 1 });
		expect(items.map((i) => i.kind)).toEqual(['day-divider', 'post', 'post', 'plan-group']);
		const prepared = items[1];
		expect(prepared.kind === 'post' && prepared.post.id).toBe(1);
	});

	it('absorbs bystander posts from other players in order', () => {
		// Asset/marginalia edits are never row-state gated, so they can land
		// mid-resolution — same category of content a scene already absorbs.
		const posts = [
			planResolving({ id: 10 }),
			makePost({ id: 11, author_id: null, system_code: 'asset.renamed', severity: SEVERITY.TRACE }),
			makePost({ id: 12, author_id: 5, body: 'nice roll' }),
			planResolved({ id: 13, system_code: 'plan.resolved.mar', body: 'Seek Answers marred.' }),
		];
		const items = buildFeedItems(posts, { unreadAfterID: 999, currentPlayerID: 1 });
		const group = items.find((i) => i.kind === 'plan-group');
		if (group?.kind !== 'plan-group') throw new Error('expected a plan-group');
		expect(group.items.map((i) => (i.kind === 'post' ? i.post.id : i.kind))).toEqual([11, 12]);
		expect(group.outcome).toBe('mar');
	});

	it('stays open while the plan is still resolving', () => {
		const posts = [planResolving({ id: 10 }), makePost({ id: 11, author_id: 5, body: 'watching' })];
		const items = buildFeedItems(posts, { unreadAfterID: 999, currentPlayerID: 1 });
		const group = items.find((i) => i.kind === 'plan-group');
		if (group?.kind !== 'plan-group') throw new Error('expected a plan-group');
		expect(group.open).toBe(true);
		expect(group.outcomePost).toBeNull();
	});

	it('returns to the top level after the span closes', () => {
		const posts = [
			planResolving({ id: 10 }),
			planResolved({ id: 11 }),
			makePost({ id: 12, author_id: 5, body: 'after the plan' }),
		];
		const items = buildFeedItems(posts, { unreadAfterID: 999, currentPlayerID: 1 });
		expect(items.map((i) => i.kind)).toEqual(['day-divider', 'plan-group', 'post']);
		const after = items[2];
		expect(after.kind === 'post' && after.post.id).toBe(12);
	});

	it('resolves one plan per span, back to back', () => {
		// Plan resolution is exclusive table-wide (model/row_state.go serializes
		// the table on one step at a time), so spans never overlap — they queue.
		const posts = [
			planResolving({ id: 10, plan_id: 4 }),
			planResolved({ id: 11, plan_id: 4 }),
			planResolving({ id: 12, plan_id: 5, body: 'Spread Rumors is resolving.' }),
			planResolved({ id: 13, plan_id: 5, system_code: 'plan.cancelled', body: 'Spread Rumors cancelled.' }),
		];
		const items = buildFeedItems(posts, { unreadAfterID: 999, currentPlayerID: 1 });
		expect(items.map((i) => i.kind)).toEqual(['day-divider', 'plan-group', 'plan-group']);
		const [, first, second] = items;
		if (first.kind !== 'plan-group' || second.kind !== 'plan-group') throw new Error('expected two plan-groups');
		expect([first.planID, second.planID]).toEqual([4, 5]);
		expect(second.outcome).toBe('cancelled');
	});

	it('renders a terminal post with no open span as an ordinary log line', () => {
		// A pending plan cancelled before it ever resolved (e.g. by Make
		// Demands), or a window truncated past its plan.resolving.
		const posts = [
			makePost({
				id: 10,
				author_id: null,
				system_code: 'plan.cancelled',
				plan_id: 4,
				severity: SEVERITY.DEFAULT,
				body: 'Seek Answers cancelled.',
			}),
		];
		const items = buildFeedItems(posts, { unreadAfterID: 999, currentPlayerID: 1 });
		expect(items.map((i) => i.kind)).toEqual(['day-divider', 'post']);
	});

	it('counts unread posts inside the span and flags the unread-divider position', () => {
		const posts = [
			planResolving({ id: 10 }),
			makePost({ id: 11, author_id: 5 }), // read
			makePost({ id: 12, author_id: 5 }), // unread
			planResolved({ id: 13 }),
		];
		const items = buildFeedItems(posts, { unreadAfterID: 11, currentPlayerID: 1 });
		const group = items.find((i) => i.kind === 'plan-group');
		if (group?.kind !== 'plan-group') throw new Error('expected a plan-group');
		expect(group.unreadCount).toBe(1);
		expect(group.unreadDividerInside).toBe(true);
		expect(group.items.some((i) => i.kind === 'unread-divider')).toBe(true);
	});

	// ── Folded span (the four PlanSceneStager types) ────────────────────────

	it('folds into the scene container when the plan stages a scene', () => {
		const posts = [
			planResolving({ id: 10, body: 'Host Festivity is resolving.' }),
			planSceneStarted({ id: 11 }),
			makePost({ id: 12, author_id: 5, scene_id: 12, speaking_as_asset_id: 9, body: 'in character' }),
			planResolved({ id: 13, body: 'The festivity drew to a close.' }),
			planSceneEnded({ id: 14 }),
		];
		const items = buildFeedItems(posts, { unreadAfterID: 999, currentPlayerID: 1 });
		// One container, not a plan card wrapping a scene card.
		expect(items.map((i) => i.kind)).toEqual(['day-divider', 'scene-group']);
		const group = items[1];
		if (group.kind !== 'scene-group') throw new Error('expected a scene-group');
		expect(group.sceneID).toBe(12);
		expect(group.planID).toBe(4);
		expect(group.resolvingPost?.id).toBe(10);
		expect(group.startPost?.id).toBe(11);
		expect(group.outcomePost?.id).toBe(13);
		expect(group.outcome).toBe('make');
		expect(group.endPost?.id).toBe(14);
		expect(group.open).toBe(false);
		// The terminal post is the container's footer, not a body line; the
		// scene.ended marker still renders inline as it always has.
		expect(group.items.map((i) => (i.kind === 'post' ? i.post.id : i.kind))).toEqual([12, 14]);
		expect(group.messageCount).toBe(1);
	});

	it('keeps the folded container open until scene.ended, not the terminal post', () => {
		const posts = [
			planResolving({ id: 10 }),
			planSceneStarted({ id: 11 }),
			planResolved({ id: 12 }),
			makePost({ id: 13, author_id: 5, scene_id: 12, body: 'a last word' }),
		];
		const items = buildFeedItems(posts, { unreadAfterID: 999, currentPlayerID: 1 });
		const group = items.find((i) => i.kind === 'scene-group');
		if (group?.kind !== 'scene-group') throw new Error('expected a scene-group');
		expect(group.open).toBe(true);
		expect(group.outcomePost?.id).toBe(12);
		// Still absorbing positionally after the outcome landed.
		expect(group.items.map((i) => (i.kind === 'post' ? i.post.id : i.kind))).toEqual([13]);
	});

	it('returns to the top level after a folded span closes', () => {
		const posts = [
			planResolving({ id: 10 }),
			planSceneStarted({ id: 11 }),
			planResolved({ id: 12 }),
			planSceneEnded({ id: 13 }),
			makePost({ id: 14, author_id: 5, body: 'after the festivity' }),
		];
		const items = buildFeedItems(posts, { unreadAfterID: 999, currentPlayerID: 1 });
		expect(items.map((i) => i.kind)).toEqual(['day-divider', 'scene-group', 'post']);
	});

	it('hoists anything absorbed before the scene opened back out of the fold', () => {
		// kickoffPlanResolution emits plan.resolving and opens the scene back to
		// back, but a bystander edit can still interleave — it must keep its real
		// position ahead of the container, not slide inside it.
		const posts = [
			planResolving({ id: 10 }),
			makePost({ id: 11, author_id: null, system_code: 'asset.updated', severity: SEVERITY.DEFAULT }),
			planSceneStarted({ id: 12 }),
			planResolved({ id: 13 }),
			planSceneEnded({ id: 14 }),
		];
		const items = buildFeedItems(posts, { unreadAfterID: 999, currentPlayerID: 1 });
		expect(items.map((i) => i.kind)).toEqual(['day-divider', 'post', 'scene-group']);
		const hoisted = items[1];
		expect(hoisted.kind === 'post' && hoisted.post.id).toBe(11);
		const group = items[2];
		expect(group.kind === 'scene-group' && group.resolvingPost?.id).toBe(10);
	});

	it('leaves an ordinary turn-scene unfolded', () => {
		const posts = [
			makePost({
				id: 10,
				author_id: null,
				system_code: 'scene.started',
				scene_id: 12,
				severity: SEVERITY.IMPORTANT,
				body: 'Scene: Aldric at The Mill',
			}),
			makePost({ id: 11, author_id: 5, scene_id: 12, body: 'hello' }),
		];
		const items = buildFeedItems(posts, { unreadAfterID: 999, currentPlayerID: 1 });
		const group = items.find((i) => i.kind === 'scene-group');
		if (group?.kind !== 'scene-group') throw new Error('expected a scene-group');
		expect(group.planID).toBeNull();
		expect(group.resolvingPost).toBeNull();
		expect(group.outcomePost).toBeNull();
	});

	it('does not fold a scene belonging to a different plan', () => {
		// Defensive: scenes are exclusive, so this shouldn't arise — but a
		// mismatched plan_id must never quietly reparent the span.
		const posts = [planResolving({ id: 10, plan_id: 4 }), planSceneStarted({ id: 11, plan_id: 9, scene_id: 12 })];
		const items = buildFeedItems(posts, { unreadAfterID: 999, currentPlayerID: 1 });
		expect(items.map((i) => i.kind)).toEqual(['day-divider', 'plan-group']);
		const group = items[1];
		if (group.kind !== 'plan-group') throw new Error('expected a plan-group');
		const inner = group.items.find((i) => i.kind === 'scene-group');
		expect(inner?.kind === 'scene-group' && inner.resolvingPost).toBeNull();
	});
});

describe('planOutcomeOf', () => {
	it('maps every terminal code EmitPlanResolved can write', () => {
		expect(planOutcomeOf('plan.resolved.make')).toBe('make');
		expect(planOutcomeOf('plan.resolved.mar')).toBe('mar');
		expect(planOutcomeOf('plan.cancelled')).toBe('cancelled');
		expect(planOutcomeOf('plan.resolved')).toBe('other');
	});

	it('returns null for anything that does not close a span', () => {
		expect(planOutcomeOf('plan.resolving')).toBeNull();
		expect(planOutcomeOf('plan.prepared')).toBeNull();
		expect(planOutcomeOf('plan.declared')).toBeNull();
		expect(planOutcomeOf(null)).toBeNull();
	});
});

describe('parseSceneStartedData', () => {
	it('parses a well-formed payload', () => {
		const data = parseSceneStartedData({
			scene_id: 7,
			kind: 'turn',
			focus_player_id: 3,
			location: 'The Mill',
			time_label: 'Days later',
			situation: '  Rain on the mill roof. ',
			prompt: 'What do you do?',
			participants: ['Aldric', 'Lady Wren'],
		});
		expect(data).toEqual({
			scene_id: 7,
			kind: 'turn',
			focus_player_id: 3,
			location: 'The Mill',
			location_is_asset: false,
			time_label: 'Days later',
			situation: 'Rain on the mill roof.',
			prompt: 'What do you do?',
			participants: ['Aldric', 'Lady Wren'],
			participantIDs: [null, null],
		});
	});

	it('pairs each participant with the asset behind the name, where the post says', () => {
		const data = parseSceneStartedData({
			scene_id: 7,
			participants: ['bob', 'Lady Wren'],
			participant_ids: [0, 12],
		});
		expect(data?.participants).toEqual(['bob', 'Lady Wren']);
		expect(data?.participantIDs).toEqual([null, 12]);
	});

	it('reads "Simultaneous" as "Meanwhile", the words a scene opens with in Play too', () => {
		expect(parseSceneStartedData({ scene_id: 7, time_label: 'Simultaneous' })?.time_label).toBe('Meanwhile');
		expect(parseSceneStartedData({ scene_id: 7, time_label: 'Hours later' })?.time_label).toBe('Hours later');
	});

	it('knows a holding from a place the setter typed by the holding id the post carries', () => {
		expect(parseSceneStartedData({ scene_id: 7, location_holding_id: 5 })?.location_is_asset).toBe(true);
		expect(parseSceneStartedData({ scene_id: 7, location_holding_id: null })?.location_is_asset).toBe(false);
		expect(parseSceneStartedData({ scene_id: 7 })?.location_is_asset).toBe(false);
	});

	it('returns null for missing or malformed data', () => {
		expect(parseSceneStartedData(null)).toBeNull();
		expect(parseSceneStartedData({})).toBeNull();
		expect(parseSceneStartedData('nonsense')).toBeNull();
	});

	it('defaults kind, and empty strings/array, when fields are absent', () => {
		const data = parseSceneStartedData({ scene_id: 5 });
		expect(data).toEqual({
			scene_id: 5,
			kind: 'turn',
			focus_player_id: 0,
			location: '',
			location_is_asset: false,
			time_label: '',
			situation: '',
			prompt: '',
			participants: [],
			participantIDs: [],
		});
	});
});

describe('sceneRecordLine', () => {
	it('reads the line a scene was ended with, trimmed', () => {
		expect(sceneRecordLine({ system_data: { record_line: '  Ott refuses the crown. ' } })).toBe(
			'Ott refuses the crown.',
		);
	});

	it('is empty for a scene that ended before the line existed, a plan scene, or no end post', () => {
		expect(sceneRecordLine({ system_data: { row_number: 3, scene_id: 4 } })).toBe('');
		expect(sceneRecordLine({ system_data: null })).toBe('');
		expect(sceneRecordLine({ system_data: { record_line: 7 } })).toBe('');
		expect(sceneRecordLine(null)).toBe('');
		expect(sceneRecordLine(undefined)).toBe('');
	});
});

describe('systemCodeFamily', () => {
	it('extracts the prefix before the first dot', () => {
		expect(systemCodeFamily('plan.prepared')).toBe('plan');
		expect(systemCodeFamily('plan.declared')).toBe('plan');
		expect(systemCodeFamily('ranking.updated')).toBe('ranking');
	});

	it('returns null for null/no-dot codes', () => {
		expect(systemCodeFamily(null)).toBeNull();
	});
});

describe('markForCode', () => {
	// The routing table nothing else guards (adr/LOG_MARKS_PLAN.md S3 item 1):
	// unlike colour literals, which the app.css guard test catches, the mark map
	// had no unit coverage at all. `markForCode` is `systemCodeFamily` plus the
	// overrides, so these assertions are what keep a family from silently losing
	// its mark (rule 1: every family has one) or a bookkeeping verb from wrongly
	// taking the torn sheet.

	// One representative real code per family in "The set" table. The torn sheet is
	// only reachable through its override, so the routing test below covers it.
	const familyForCode: Record<string, string> = {
		'plan.prepared': 'plan',
		'plan.declared': 'plan',
		'demand.resolved': 'demand',
		'asset.created': 'asset',
		'marginalia.added': 'marginalia',
		'roll.resolved': 'roll',
		'law.enacted': 'law',
		'scene.started': 'scene',
		// A claim in chat wears the scene's mark (the quotation marks), not a shield.
		'scene.peer_claimed': 'scene',
		'ranking.updated': 'ranking',
		'shake_up.category': 'shake_up',
		'prologue.closing_entered': 'prologue',
		'rumor.created': 'rumor',
		'secret.written': 'secret',
	};

	it('resolves a mark for every family in the set', () => {
		for (const [code, family] of Object.entries(familyForCode)) {
			expect(markForCode(code)).toBe(family);
		}
	});

	it('routes a track-ranked prologue post to the podium, not the sun', () => {
		// The post states a track's opening standing, so it reads as a ranking;
		// only the phase boundary keeps the prologue's sun.
		expect(markForCode('prologue.track_ranked')).toBe('ranking');
		expect(markForCode('prologue.closing_entered')).toBe('prologue');
	});

	it('routes the round-end reveal line to the podium too', () => {
		expect(markForCode('prologue.round_ended')).toBe('ranking');
	});

	it("gives a join line the joiner's own shape, not a family mark", () => {
		// The panel draws PlayerShape for it (owner, 2026-12-24), for the player the post names;
		// LogMark has no lobby or player family.
		expect(markForCode('lobby.joined')).toBe('player');
	});

	it("gives a claim's ANY line the no-asset dash, not a family mark", () => {
		// The panel draws NoAssetGlyph for it (a slot that brings no asset), as an asset line
		// draws its asset's type icon; LogMark has no such family.
		expect(markForCode('prologue.slot_any')).toBe('no_asset');
	});

	it('gives a delayed newcomer’s two lines the peer icon', () => {
		for (const system_code of ['arrival.scheduled', 'arrival.arrived']) {
			expect(markForCode(system_code)).toBe('asset');
			expect(assetTypeForLogPost({ system_code, system_data: null }, [])).toBe('peer');
		}
	});

	it("gives a war's own lines the barbute, and every other plan line the flag", () => {
		// `plan.make_war` is what mwLog posts for the cost of battle, a seizure, a
		// peace term. The family alone would give them the flag; war has its own
		// mark so its lines can be picked out of the feed. The posts every plan
		// shares (prepared, resolving, resolved) stay on the flag: a war's header
		// takes the barbute from its plan type instead.
		expect(markForCode('plan.make_war')).toBe('war');
		// A demand's own lines; a stand-in's step is posted under its plan's code and keeps the flag.
		expect(markForCode('plan.make_demands')).toBe('demand');
		expect(markForCode('plan.exchange_courtiers')).toBe('plan');
		expect(markForCode('plan.prepared')).toBe('plan');
		expect(markForCode('plan.declared')).toBe('plan');
		expect(markForCode('plan.resolving')).toBe('plan');
		expect(markForCode('plan.resolved.make')).toBe('plan');
		expect(markForCode('plan.seek_answers')).toBe('plan');
	});

	it('gives a torn note the torn sheet, and a taken, destroyed or leveraged asset the asset mark', () => {
		expect(markForCode('marginalia.torn')).toBe('tear');
		expect(markForCode('asset.taken')).toBe('asset');
		expect(markForCode('asset.destroyed')).toBe('asset');
		expect(markForCode('asset.leveraged')).toBe('asset');
		expect(markForCode('marginalia.added')).toBe('marginalia');
		expect(markForCode('marginalia.edited')).toBe('marginalia');
		expect(markForCode('asset.created')).toBe('asset');
		expect(markForCode('asset.renamed')).toBe('asset');
	});

	it('returns null for a player message (no system_code)', () => {
		expect(markForCode(null)).toBeNull();
	});

	it('gives a refresh the die, and a forced leverage the asset mark, never the other way round', () => {
		// A refresh is the leveraged die coming back, so it takes the die. A forced leverage is
		// `asset.leveraged` (it yields no die), so it wears the asset's type.
		expect(markForCode('asset.refreshed')).toBe('roll');
		expect(markForCode('asset.leveraged')).toBe('asset');
	});
});

describe('toneForCode', () => {
	// Owner, 2026-12-31: blue taken, orange leveraged, red destroyed, red torn sheet.
	it('colours the four lines that cost a player something', () => {
		expect(toneForCode('asset.taken')).toBe('taken');
		expect(toneForCode('asset.destroyed')).toBe('broken');
		expect(toneForCode('marginalia.torn')).toBe('broken');
		expect(toneForCode('asset.leveraged')).toBe('leveraged');
	});

	it("colours no other line: a refresh is not orange, and a plan's own take or break is not coloured", () => {
		for (const code of [
			'asset.refreshed',
			'asset.created',
			'marginalia.added',
			'plan.make_war',
			'plan.spread_rumors',
		]) {
			expect(toneForCode(code)).toBeNull();
		}
		expect(toneForCode(null)).toBeNull();
	});
});

describe('joinedPlayerID', () => {
	const line = (system_code: string, system_data: unknown) => ({ system_code, system_data });

	it('reads who joined from a join line, and no other line', () => {
		expect(joinedPlayerID(line('lobby.joined', { player_id: 7 }))).toBe(7);
		// Other lines carry a player_id too: it is not theirs to wear as a shape.
		expect(joinedPlayerID(line('prologue.slot_any', { player_id: 7 }))).toBeNull();
	});

	it('gives nothing for a join line that names no usable player', () => {
		expect(joinedPlayerID(line('lobby.joined', null))).toBeNull();
		expect(joinedPlayerID(line('lobby.joined', {}))).toBeNull();
		expect(joinedPlayerID(line('lobby.joined', { player_id: '7' }))).toBeNull();
	});
});

describe('assetTypeForLogPost', () => {
	// The asset family's lines wear the asset's own type icon (owner ruling 2026-12-08).
	// Created and renamed name their asset in system_data.asset_id; a main character is
	// always a peer, so it needs no lookup. The list is the client's, which keeps
	// destroyed assets too.
	const assets = [
		{ id: 4, asset_type: 'holding' as const },
		{ id: 9, asset_type: 'artifact' as const },
	];
	const line = (system_code: string, system_data: unknown = null) => ({ system_code, system_data });

	it('gives a new asset the type of the asset it made', () => {
		expect(assetTypeForLogPost(line('asset.created', { asset_id: 4 }), assets)).toBe('holding');
		expect(assetTypeForLogPost(line('asset.created', { asset_id: 9 }), assets)).toBe('artifact');
	});

	it('gives a rename the type of the asset it renamed', () => {
		expect(assetTypeForLogPost(line('asset.renamed', { asset_id: 9 }), assets)).toBe('artifact');
	});

	it('gives a new main character the peer icon, with no lookup at all', () => {
		// A main character is always a peer, so the line does not need the list: an empty
		// one still gives the peer.
		expect(assetTypeForLogPost(line('asset.main_character', { asset_id: 4 }), [])).toBe('peer');
		expect(assetTypeForLogPost(line('asset.main_character'), [])).toBe('peer');
	});

	it('gives nothing for an asset the list does not hold, so the slot stays empty', () => {
		expect(assetTypeForLogPost(line('asset.created', { asset_id: 99 }), assets)).toBeNull();
	});

	it('gives nothing for a created or renamed line that names no usable asset', () => {
		expect(assetTypeForLogPost(line('asset.created'), assets)).toBeNull();
		expect(assetTypeForLogPost(line('asset.created', {}), assets)).toBeNull();
		expect(assetTypeForLogPost(line('asset.renamed', { asset_id: '4' }), assets)).toBeNull();
	});

	it("says a taken, destroyed or leveraged asset's type", () => {
		for (const code of ['asset.taken', 'asset.destroyed', 'asset.leveraged']) {
			expect(assetTypeForLogPost(line(code, { asset_id: 4 }), assets)).toBe('holding');
		}
	});

	it('gives nothing to the lines that are not a type', () => {
		// A refresh takes the die, never the type.
		expect(assetTypeForLogPost(line('asset.refreshed', { asset_id: 4 }), assets)).toBeNull();
		expect(assetTypeForLogPost(line('plan.prepared', { asset_id: 4 }), assets)).toBeNull();
	});
});

describe('mergeAppend / mergePrepend', () => {
	it('appends only posts not already present, preserving order', () => {
		const existing = [makePost({ id: 1 }), makePost({ id: 2 })];
		const incoming = [makePost({ id: 2 }), makePost({ id: 3 })];
		const merged = mergeAppend(existing, incoming);
		expect(merged.map((p) => p.id)).toEqual([1, 2, 3]);
	});

	it('puts an older post that arrives after a newer one in its place', () => {
		// A live post (4) landed while a catch-up read was out; the read then brings 2, 3 and 4.
		const existing = [makePost({ id: 1 }), makePost({ id: 4 })];
		const merged = mergeAppend(existing, [makePost({ id: 2 }), makePost({ id: 3 }), makePost({ id: 4 })]);
		expect(merged.map((p) => p.id)).toEqual([1, 2, 3, 4]);
	});

	it('prepends only posts not already present, preserving order', () => {
		const existing = [makePost({ id: 3 }), makePost({ id: 4 })];
		const older = [makePost({ id: 1 }), makePost({ id: 2 }), makePost({ id: 3 })];
		const merged = mergePrepend(existing, older);
		expect(merged.map((p) => p.id)).toEqual([1, 2, 3, 4]);
	});

	it('returns the same reference when there is nothing new (no needless rerender)', () => {
		const existing = [makePost({ id: 1 })];
		expect(mergeAppend(existing, [makePost({ id: 1 })])).toBe(existing);
		expect(mergePrepend(existing, [makePost({ id: 1 })])).toBe(existing);
	});
});

describe('isNearBottom', () => {
	it('is true within the threshold', () => {
		expect(isNearBottom(850, 1000, 100, 150)).toBe(true); // gap = 50
	});
	it('is false beyond the threshold', () => {
		expect(isNearBottom(700, 1000, 100, 150)).toBe(false); // gap = 200
	});
});

describe('loadInitialWindow', () => {
	it('populates the window and snapshots the read marker', async () => {
		vi.mocked(listGamePosts).mockResolvedValue({
			posts: [makePost({ id: 10 })],
			has_more_before: true,
			has_more_after: false,
			last_read_post_id: 8,
		});
		const ctx = makeCtx({ mode: 'history' });
		await loadInitialWindow(ctx);
		expect(ctx.posts.map((p) => p.id)).toEqual([10]);
		expect(ctx.hasMoreBefore).toBe(true);
		expect(ctx.lastReadPostID).toBe(8);
		expect(ctx.initialReadMarker).toBe(8);
		expect(ctx.mode).toBe('live');
		expect(listGamePosts).toHaveBeenCalledWith(1);
	});
});

describe('fetchOlderPage', () => {
	it('does nothing when there is no more before', async () => {
		const ctx = makeCtx({ posts: [makePost({ id: 5 })], hasMoreBefore: false });
		await expect(fetchOlderPage(ctx)).resolves.toBe(false);
		expect(listGamePosts).not.toHaveBeenCalled();
	});

	it('does nothing while already loading', async () => {
		const ctx = makeCtx({ posts: [makePost({ id: 5 })], hasMoreBefore: true, loadingOlder: true });
		await expect(fetchOlderPage(ctx)).resolves.toBe(false);
		expect(listGamePosts).not.toHaveBeenCalled();
	});

	it('prepends the older page and updates the cursor', async () => {
		vi.mocked(listGamePosts).mockResolvedValue({
			posts: [makePost({ id: 3 }), makePost({ id: 4 })],
			has_more_before: false,
			has_more_after: false,
			last_read_post_id: 0,
		});
		const ctx = makeCtx({ posts: [makePost({ id: 5 })], hasMoreBefore: true });
		// True is what tells the panel to hold the reader's place.
		await expect(fetchOlderPage(ctx)).resolves.toBe(true);
		expect(ctx.posts.map((p) => p.id)).toEqual([3, 4, 5]);
		expect(ctx.hasMoreBefore).toBe(false);
		expect(ctx.loadingOlder).toBe(false);
		expect(listGamePosts).toHaveBeenCalledWith(1, { beforeID: 5, limit: 50 });
	});
});

describe('appendLivePost', () => {
	it('appends in live mode', () => {
		const ctx = makeCtx({ posts: [makePost({ id: 1 })], mode: 'live' });
		appendLivePost(ctx, makePost({ id: 2 }));
		expect(ctx.posts.map((p) => p.id)).toEqual([1, 2]);
	});

	it('dedups a post already in the window', () => {
		const ctx = makeCtx({ posts: [makePost({ id: 1 })], mode: 'live' });
		appendLivePost(ctx, makePost({ id: 1 }));
		expect(ctx.posts.map((p) => p.id)).toEqual([1]);
	});

	it('is a no-op in history mode — the window stays a fixed historical slice', () => {
		const ctx = makeCtx({ posts: [makePost({ id: 1 })], mode: 'history' });
		appendLivePost(ctx, makePost({ id: 99 }));
		expect(ctx.posts.map((p) => p.id)).toEqual([1]);
	});
});

describe('reconnectResync', () => {
	it('falls back to the initial window when nothing is loaded yet', async () => {
		vi.mocked(listGamePosts).mockResolvedValue({
			posts: [makePost({ id: 1 })],
			has_more_before: false,
			has_more_after: false,
			last_read_post_id: 0,
		});
		const ctx = makeCtx();
		await reconnectResync(ctx);
		expect(listGamePosts).toHaveBeenCalledWith(1);
		expect(ctx.posts.map((p) => p.id)).toEqual([1]);
	});

	it('fetches only what is newer than the last loaded post in live mode', async () => {
		vi.mocked(listGamePosts).mockResolvedValue({
			posts: [makePost({ id: 6 })],
			has_more_before: false,
			has_more_after: false,
			last_read_post_id: 5,
		});
		const ctx = makeCtx({ posts: [makePost({ id: 5 })], lastReadPostID: 2 });
		await reconnectResync(ctx);
		expect(listGamePosts).toHaveBeenCalledWith(1, { afterID: 5, editedSince: '1970-01-01T00:00:00Z', editedFrom: 0 });
		expect(ctx.posts.map((p) => p.id)).toEqual([5, 6]);
		expect(ctx.lastReadPostID).toBe(5); // took the max
	});

	it('in history mode changes what it holds, appends nothing and keeps the sync time', async () => {
		vi.mocked(listGamePosts).mockResolvedValue({
			posts: [makePost({ id: 6 })],
			edited_posts: [makePost({ id: 5, body: 'reworded', edited_at: '2026-12-23T10:00:00Z' })],
			has_more_before: false,
			has_more_after: true,
			last_read_post_id: 9,
			server_time: '2026-12-23T11:00:00Z',
		});
		const ctx = makeCtx({ mode: 'history', posts: [makePost({ id: 5 })], syncedAt: '2026-12-23T09:00:00Z' });
		await reconnectResync(ctx);
		expect(ctx.posts.map((p) => [p.id, p.body])).toEqual([[5, 'reworded']]);
		expect(ctx.syncedAt).toBe('2026-12-23T09:00:00Z');
		expect(ctx.mode).toBe('history');
	});

	it('reads a history slice again when the changes are cut short, and stays in history', async () => {
		vi.mocked(listGamePosts)
			.mockResolvedValueOnce({
				posts: [],
				edited_posts: [],
				edited_has_more: true,
				has_more_before: false,
				has_more_after: false,
				last_read_post_id: 0,
			})
			.mockResolvedValueOnce({
				posts: [makePost({ id: 5, body: 'fresh', edited_at: '2026-12-23T10:00:00Z' })],
				has_more_before: true,
				has_more_after: true,
				last_read_post_id: 0,
			});
		const ctx = makeCtx({ mode: 'history', posts: [makePost({ id: 5 })] });
		await reconnectResync(ctx);
		expect(listGamePosts).toHaveBeenNthCalledWith(2, 1, { aroundID: 5, limit: 200 });
		expect(ctx.mode).toBe('history');
		expect(ctx.posts.map((p) => p.body)).toEqual(['fresh']);
		expect(ctx.hasMoreAfter).toBe(true);
	});

	it('re-windows instead of merging when the catch-up was truncated', async () => {
		// First call: the after-fetch, truncated at the server's cap.
		// Second call: the initial-window fallback.
		vi.mocked(listGamePosts)
			.mockResolvedValueOnce({
				posts: [makePost({ id: 6 }), makePost({ id: 7 })],
				has_more_before: false,
				has_more_after: true,
				last_read_post_id: 5,
			})
			.mockResolvedValueOnce({
				posts: [makePost({ id: 900 }), makePost({ id: 901 })],
				has_more_before: true,
				has_more_after: false,
				last_read_post_id: 5,
			});
		const ctx = makeCtx({ posts: [makePost({ id: 5 })], lastReadPostID: 2 });
		await reconnectResync(ctx);
		expect(listGamePosts).toHaveBeenNthCalledWith(1, 1, {
			afterID: 5,
			editedSince: '1970-01-01T00:00:00Z',
			editedFrom: 0,
		});
		expect(listGamePosts).toHaveBeenNthCalledWith(2, 1);
		// Window replaced wholesale — no hole between 7 and 900.
		expect(ctx.posts.map((p) => p.id)).toEqual([900, 901]);
		expect(ctx.hasMoreBefore).toBe(true);
		expect(ctx.mode).toBe('live');
	});
});

describe('reconnectResync: edits made while offline', () => {
	const T0 = '2026-12-06T10:00:00.000000Z';
	const T1 = '2026-12-06T10:05:00.000000Z';
	const T2 = '2026-12-06T10:09:00.000000Z';
	const reply = (over: Partial<Awaited<ReturnType<typeof listGamePosts>>> = {}) => ({
		posts: [],
		has_more_before: false,
		has_more_after: false,
		last_read_post_id: 0,
		...over,
	});

	it('asks for edits since the last sync, over everything up to the window', async () => {
		vi.mocked(listGamePosts).mockResolvedValue(reply({ server_time: T1 }));
		const ctx = makeCtx({ posts: [makePost({ id: 3 }), makePost({ id: 9 })], syncedAt: T0 });
		await reconnectResync(ctx);
		expect(listGamePosts).toHaveBeenCalledWith(1, { afterID: 9, editedSince: T0, editedFrom: 0 });
		expect(ctx.syncedAt).toBe(T1);
	});

	it('shows the new words of a post that was edited while offline, and leaves the others', async () => {
		vi.mocked(listGamePosts).mockResolvedValue(
			reply({
				server_time: T1,
				edited_posts: [makePost({ id: 4, body: 'new words', edited_at: T0 })],
			}),
		);
		const untouched = makePost({ id: 3, body: 'same' });
		const ctx = makeCtx({ posts: [untouched, makePost({ id: 4, body: 'old words' })], syncedAt: T0 });
		await reconnectResync(ctx);
		expect(ctx.posts.map((p) => p.body)).toEqual(['same', 'new words']);
		expect(ctx.posts[0]).toBe(untouched);
		expect(ctx.posts[1].edited_at).toBe(T0);
	});

	it('does not overwrite an edit that arrived live while the request was out', async () => {
		const ctx = makeCtx({ posts: [makePost({ id: 4, body: 'old' })], syncedAt: T0 });
		vi.mocked(listGamePosts).mockImplementation(async () => {
			// The live event lands while the answer (read before it) is in flight.
			replacePost(ctx, makePost({ id: 4, body: 'second edit', edited_at: T2 }));
			return reply({ server_time: T1, edited_posts: [makePost({ id: 4, body: 'first edit', edited_at: T1 })] });
		});
		await reconnectResync(ctx);
		expect(ctx.posts[0].body).toBe('second edit');
		expect(ctx.posts[0].edited_at).toBe(T2);
	});

	it('takes the response when it is the later edit, and ignores one for a post it does not hold', async () => {
		vi.mocked(listGamePosts).mockResolvedValue(
			reply({
				edited_posts: [
					makePost({ id: 4, body: 'later', edited_at: T2 }),
					makePost({ id: 1, body: 'not mine', edited_at: T2 }),
				],
			}),
		);
		const ctx = makeCtx({ posts: [makePost({ id: 4, body: 'earlier', edited_at: T1 })] });
		await reconnectResync(ctx);
		expect(ctx.posts.map((p) => [p.id, p.body])).toEqual([[4, 'later']]);
	});

	it('re-windows when the server says there were too many edits to send', async () => {
		vi.mocked(listGamePosts)
			.mockResolvedValueOnce(reply({ server_time: T1, edited_has_more: true }))
			.mockResolvedValueOnce(reply({ server_time: T2, posts: [makePost({ id: 50, body: 'fresh' })] }));
		const ctx = makeCtx({ posts: [makePost({ id: 4 })], syncedAt: T0 });
		await reconnectResync(ctx);
		expect(ctx.posts.map((p) => p.id)).toEqual([50]);
		expect(ctx.syncedAt).toBe(T2);
	});

	it('keeps its last sync time when an older server sends none, and works unchanged', async () => {
		vi.mocked(listGamePosts).mockResolvedValue(reply({ posts: [makePost({ id: 6 })] }));
		const ctx = makeCtx({ posts: [makePost({ id: 5 })], syncedAt: T0 });
		await reconnectResync(ctx);
		expect(ctx.syncedAt).toBe(T0);
		expect(ctx.posts.map((p) => p.id)).toEqual([5, 6]);
	});

	it('the first load records the server clock, and keeps a live edit newer than its copy', async () => {
		const ctx = makeCtx({ posts: [makePost({ id: 4, body: 'live', edited_at: T2 })] });
		vi.mocked(listGamePosts).mockResolvedValue(
			reply({ server_time: T1, posts: [makePost({ id: 4, body: 'read earlier', edited_at: T1 })] }),
		);
		await loadInitialWindow(ctx);
		expect(ctx.syncedAt).toBe(T1);
		expect(ctx.posts[0].body).toBe('live');
	});
});

describe('enterHistoryMode / returnToNow', () => {
	it('replaces the window with an around-fetch and switches to history mode', async () => {
		vi.mocked(listGamePosts).mockResolvedValue({
			posts: [makePost({ id: 40 }), makePost({ id: 41 })],
			has_more_before: true,
			has_more_after: true,
			last_read_post_id: 100,
		});
		const ctx = makeCtx({ mode: 'live', posts: [makePost({ id: 500 })] });
		await enterHistoryMode(ctx, 41);
		expect(listGamePosts).toHaveBeenCalledWith(1, { aroundID: 41, signal: expect.any(AbortSignal) });
		expect(ctx.mode).toBe('history');
		expect(ctx.posts.map((p) => p.id)).toEqual([40, 41]);
		expect(ctx.hasMoreAfter).toBe(true);
	});

	it('leaves the window alone when a later tap has superseded this one by the time it answers', async () => {
		vi.mocked(listGamePosts).mockResolvedValue({
			posts: [makePost({ id: 41 })],
			has_more_before: true,
			has_more_after: true,
			last_read_post_id: 100,
		});
		const ctx = makeCtx({ mode: 'live', posts: [makePost({ id: 500 })] });
		const choice = chooseWindow(ctx);
		chooseWindow(ctx);
		await enterHistoryMode(ctx, 41, choice);
		expect(ctx.mode).toBe('live');
		expect(ctx.posts.map((p) => p.id)).toEqual([500]);
	});

	it('a failed return or jump leaves the window and mode as they were', async () => {
		vi.mocked(listGamePosts).mockRejectedValue(new ApiError('offline', 0));
		const ctx = makeCtx({ mode: 'history', posts: [makePost({ id: 40 })], hasMoreBefore: true, hasMoreAfter: true });
		const before = { ...ctx };
		await expect(returnToNow(ctx)).rejects.toThrow('offline');
		await expect(enterHistoryMode(ctx, 7)).rejects.toThrow('offline');
		expect(ctx).toEqual(before);
	});

	it('returnToNow refetches the initial window and re-enters live mode', async () => {
		vi.mocked(listGamePosts).mockResolvedValue({
			posts: [makePost({ id: 500 })],
			has_more_before: true,
			has_more_after: false,
			last_read_post_id: 100,
		});
		const ctx = makeCtx({ mode: 'history', posts: [makePost({ id: 40 })] });
		await returnToNow(ctx);
		expect(ctx.mode).toBe('live');
		expect(ctx.posts.map((p) => p.id)).toEqual([500]);
	});
});

// A jump, "Return to now" and a long catch-up all replace the window. Each test
// below answers the request for the OLD window last.
const page = (ids: number[], over: Partial<Awaited<ReturnType<typeof listGamePosts>>> = {}) => ({
	posts: ids.map((id) => makePost({ id })),
	has_more_before: false,
	has_more_after: false,
	last_read_post_id: 0,
	...over,
});
/** Keeps every request out until the test answers it, in the order they were made. */
function heldRequests() {
	const out: { answer: (w: ReturnType<typeof page>) => void; fail: (e: unknown) => void }[] = [];
	vi.mocked(listGamePosts).mockImplementation(() => new Promise((answer, fail) => out.push({ answer, fail })));
	return out;
}
const ids = (ctx: ChatFeedContext) => ctx.posts.map((p) => p.id);
const offline = () => new ApiError('offline', 0);
/** "Return to now" answered with `window`, and the catch-up it then makes finding nothing new. */
async function landReturn(ctx: ChatFeedContext, out: ReturnType<typeof heldRequests>, window: ReturnType<typeof page>) {
	const back = returnToNow(ctx);
	out[out.length - 1].answer(window);
	await back;
	out[out.length - 1].answer(page([]));
}

describe('a late answer for a window that has been replaced', () => {
	/** A live window of posts 500 and 501, with older ones to page to. */
	const live = () => makeCtx({ posts: [makePost({ id: 500 }), makePost({ id: 501 })], hasMoreBefore: true });
	/** The two ways a player replaces it. */
	const replacements = [
		['a jump', (ctx: ChatFeedContext) => enterHistoryMode(ctx, 41), [40, 41]],
		['Return to now', (ctx: ChatFeedContext) => returnToNow(ctx), [900, 901]],
	] as const;

	describe.each(replacements)('after %s', (_, replace, shown) => {
		async function swapWindow(ctx: ChatFeedContext, out: ReturnType<typeof heldRequests>) {
			const asked = out.length;
			const done = replace(ctx);
			out[asked].answer(page([...shown], { has_more_before: true }));
			await done;
			// "Return to now" then catches the window up: nothing new.
			if (out.length > asked + 1) out[asked + 1].answer(page([]));
		}

		it('drops an older page asked for before it', async () => {
			const out = heldRequests();
			const ctx = live();
			const older = fetchOlderPage(ctx);
			await swapWindow(ctx, out);
			out[0].answer(page([498, 499]));
			await expect(older).resolves.toBe(false);
			expect(ids(ctx)).toEqual(shown);
			expect(ctx.hasMoreBefore).toBe(true);
		});

		it('reports nothing when that older page fails', async () => {
			const out = heldRequests();
			const ctx = live();
			const older = fetchOlderPage(ctx);
			await swapWindow(ctx, out);
			out[0].fail(offline());
			await expect(older).resolves.toBe(false);
		});

		it('lets the new window load its own older page at once, and keeps it loading', async () => {
			const out = heldRequests();
			const ctx = live();
			const older = fetchOlderPage(ctx);
			await swapWindow(ctx, out);
			expect(ctx.loadingOlder).toBe(false);
			const next = fetchOlderPage(ctx);
			expect(ctx.loadingOlder).toBe(true);
			// The old request answering leaves the new one's flag alone.
			out[0].answer(page([498, 499]));
			await older;
			expect(ctx.loadingOlder).toBe(true);
			out[out.length - 1].answer(page([30]));
			await next;
			expect(ids(ctx)).toEqual([30, ...shown]);
			expect(ctx.loadingOlder).toBe(false);
		});
	});

	it('a catch-up asked for before a jump adds nothing to the history window', async () => {
		const out = heldRequests();
		const ctx = live();
		const resync = reconnectResync(ctx);
		const jump = enterHistoryMode(ctx, 41);
		out[1].answer(page([40, 41]));
		await jump;
		out[0].answer(page([502], { server_time: '2026-12-06T10:00:00.000000Z' }));
		await resync;
		expect(ids(ctx)).toEqual([40, 41]);
		expect(ctx.syncedAt).toBeNull();
		expect(out).toHaveLength(2);

		// What arrived while the connection was down turns up on the way back.
		const back = returnToNow(ctx);
		out[2].answer(page([500, 501, 502]));
		await back;
		expect(ids(ctx)).toEqual([500, 501, 502]);
	});

	it.each([{ has_more_after: true }, { edited_has_more: true }])(
		'a truncated catch-up (%o) asked for before a jump does not reload over it',
		async (truncated) => {
			const out = heldRequests();
			const ctx = live();
			const resync = reconnectResync(ctx);
			const jump = enterHistoryMode(ctx, 41);
			out[1].answer(page([40, 41]));
			await jump;
			out[0].answer(page([502], truncated));
			await resync;
			expect(out).toHaveLength(2);
			expect(ctx.mode).toBe('history');
			expect(ids(ctx)).toEqual([40, 41]);
		},
	);

	it('the reload a truncated catch-up asked for does not land over a later jump', async () => {
		const out = heldRequests();
		const ctx = live();
		const resync = reconnectResync(ctx);
		out[0].answer(page([502], { has_more_after: true }));
		await vi.waitFor(() => expect(out).toHaveLength(2));
		const jump = enterHistoryMode(ctx, 41);
		out[2].answer(page([40, 41]));
		await jump;
		out[1].answer(page([900, 901]));
		await resync;
		expect(ctx.mode).toBe('history');
		expect(ids(ctx)).toEqual([40, 41]);
	});

	it('a first load does not land over a jump made while it was out', async () => {
		const out = heldRequests();
		const ctx = makeCtx();
		const first = reconnectResync(ctx);
		const jump = enterHistoryMode(ctx, 41);
		out[1].answer(page([40, 41]));
		await jump;
		out[0].answer(page([900, 901]));
		await first;
		expect(ctx.mode).toBe('history');
		expect(ids(ctx)).toEqual([40, 41]);
	});

	// The new window may have been read before the posts this catch-up was for, so
	// dropping the answer alone would leave them out until the next post hid the hole.
	it('a catch-up that outlives its live window asks again for the one that replaced it', async () => {
		const out = heldRequests();
		const ctx = live();
		const resync = reconnectResync(ctx);
		const jump = enterHistoryMode(ctx, 41);
		out[1].answer(page([40, 41]));
		await jump;
		await landReturn(ctx, out, page([500, 501]));
		out[0].answer(page([502]));
		await vi.waitFor(() => expect(out).toHaveLength(5));
		expect(listGamePosts).toHaveBeenLastCalledWith(1, expect.objectContaining({ afterID: 501 }));
		out[4].answer(page([502]));
		await resync;
		expect(ids(ctx)).toEqual([500, 501, 502]);
	});

	// A tap that has not landed has replaced nothing: until a window is shown (and
	// if the tap fails, for good) the request for the old one is still the player's.
	describe('while a jump is still out', () => {
		it('an older page lands, and the flag clears', async () => {
			const out = heldRequests();
			const ctx = live();
			const older = fetchOlderPage(ctx);
			const jump = enterHistoryMode(ctx, 41);
			out[0].answer(page([498, 499]));
			await expect(older).resolves.toBe(true);
			expect(ids(ctx)).toEqual([498, 499, 500, 501]);
			expect(ctx.loadingOlder).toBe(false);
			out[1].answer(page([40, 41]));
			await jump;
			expect(ids(ctx)).toEqual([40, 41]);
		});

		it('a catch-up lands', async () => {
			const out = heldRequests();
			const ctx = live();
			const resync = reconnectResync(ctx);
			const jump = enterHistoryMode(ctx, 41);
			out[0].answer(page([502], { server_time: '2026-12-06T10:00:00.000000Z' }));
			await resync;
			expect(ids(ctx)).toEqual([500, 501, 502]);
			expect(ctx.syncedAt).toBe('2026-12-06T10:00:00.000000Z');
			expect(out).toHaveLength(2);
			out[1].answer(page([40, 41]));
			await jump;
		});

		it('an older page lands when the jump fails, and the flag clears', async () => {
			const out = heldRequests();
			const ctx = live();
			const older = fetchOlderPage(ctx);
			const jump = enterHistoryMode(ctx, 41);
			out[1].fail(offline());
			await expect(jump).rejects.toThrow('offline');
			out[0].answer(page([498, 499]));
			await expect(older).resolves.toBe(true);
			expect(ids(ctx)).toEqual([498, 499, 500, 501]);
			expect(ctx.loadingOlder).toBe(false);
			expect(ctx.mode).toBe('live');
		});
	});

	// Each reload was dropped for a window that replaced it, and each asks again.
	it('a first load dropped for a jump asks again, so a return that replaced it is caught up', async () => {
		const out = heldRequests();
		const ctx = makeCtx();
		const first = reconnectResync(ctx);
		const jump = enterHistoryMode(ctx, 41);
		out[1].answer(page([40, 41]));
		await jump;
		await landReturn(ctx, out, page([500, 501]));
		out[0].answer(page([900]));
		await vi.waitFor(() => expect(out).toHaveLength(5));
		expect(listGamePosts).toHaveBeenLastCalledWith(1, expect.objectContaining({ afterID: 501 }));
		out[4].answer(page([502]));
		await first;
		expect(ids(ctx)).toEqual([500, 501, 502]);
	});

	it('a truncated reload dropped for a return asks again', async () => {
		const out = heldRequests();
		const ctx = live();
		const resync = reconnectResync(ctx);
		out[0].answer(page([502], { has_more_after: true }));
		await vi.waitFor(() => expect(out).toHaveLength(2));
		const jump = enterHistoryMode(ctx, 41);
		out[2].answer(page([40, 41]));
		await jump;
		await landReturn(ctx, out, page([700, 701]));
		out[1].answer(page([900, 901]));
		await vi.waitFor(() => expect(out).toHaveLength(6));
		expect(listGamePosts).toHaveBeenLastCalledWith(1, expect.objectContaining({ afterID: 701 }));
		out[5].answer(page([702]));
		await resync;
		expect(ids(ctx)).toEqual([700, 701, 702]);
	});

	// An edit that arrived live while a window was out is newer than the copy the
	// server read before it, in a jumped-to slice as in the live window.
	it('a jump keeps an edit that arrived while it was out', async () => {
		const T1 = '2026-12-06T10:05:00.000000Z';
		const T2 = '2026-12-06T10:09:00.000000Z';
		const out = heldRequests();
		const ctx = makeCtx({ posts: [makePost({ id: 41, body: 'old' })] });
		const jump = enterHistoryMode(ctx, 41);
		replacePost(ctx, makePost({ id: 41, body: 'second edit', edited_at: T2 }));
		out[0].answer({
			...page([40]),
			posts: [makePost({ id: 40 }), makePost({ id: 41, body: 'first edit', edited_at: T1 })],
		});
		await jump;
		expect(ctx.posts.map((p) => p.body)).toEqual(['x', 'second edit']);
	});
});

// The live window holds every post up to `syncedTo`, the newest a list answered with, and may lack some
// between there and the newest post held. Each case is one way a post can arrive or be missed around it.
describe('catching a window up: no post is left out', () => {
	/** The posts the server has, answered as the posts route answers. */
	function serve(table: number[]) {
		vi.mocked(listGamePosts).mockImplementation(async (_, opts) => {
			const after = opts?.afterID;
			const sent = after == null ? table.slice(-100) : table.filter((id) => id > after).slice(0, 500);
			const last = sent.at(-1);
			return page(sent, { has_more_after: last != null && last < table[table.length - 1] });
		});
	}
	const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
	const asked = () => vi.mocked(listGamePosts).mock.calls.map((c) => c[1]?.afterID);
	const live = (id: number) => makePost({ id });

	afterEach(() => vi.useRealTimers());

	it('asks after the newest post a list answered, not a later one that came live', async () => {
		serve([5, 6, 7]);
		const ctx = makeCtx({ posts: [live(5)] });
		appendLivePost(ctx, live(7)); // 6 was never delivered
		await reconnectResync(ctx);
		expect(asked()).toEqual([5]);
		expect(ids(ctx)).toEqual([5, 6, 7]);
		expect(ctx.syncedTo).toBe(7);
	});

	it('loads the whole window when no list has answered it, live posts and all', async () => {
		serve([5, 6, 7]);
		const ctx = makeCtx({ posts: [live(7)], syncedTo: null }); // the first read failed, then 7 arrived
		await reconnectResync(ctx);
		expect(asked()).toEqual([undefined]);
		expect(ids(ctx)).toEqual([5, 6, 7]);
		expect(ctx.syncedTo).toBe(7);
	});

	it('asks after 0 for a window answered with nothing', async () => {
		serve([1, 2]);
		const ctx = makeCtx({ posts: [live(2)], syncedTo: 0 });
		await reconnectResync(ctx);
		expect(asked()).toEqual([0]);
		expect(ids(ctx)).toEqual([1, 2]);
	});

	it('tries a failed catch-up again after 2, 8 and 30 seconds, then leaves it', async () => {
		vi.useFakeTimers();
		vi.mocked(listGamePosts).mockRejectedValue(offline());
		const ctx = makeCtx({ posts: [live(5)] });
		await expect(reconnectResync(ctx)).rejects.toThrow('offline');
		for (const [ms, tries] of [
			[1999, 1],
			[1, 2],
			[8000, 3],
			[30_000, 4],
			[600_000, 4],
		]) {
			await vi.advanceTimersByTimeAsync(ms);
			expect(listGamePosts).toHaveBeenCalledTimes(tries);
		}
	});

	it('the retry fetches what was missed, and nothing is tried after it', async () => {
		vi.useFakeTimers();
		serve([5, 6, 7]);
		vi.mocked(listGamePosts).mockRejectedValueOnce(offline());
		const ctx = makeCtx({ posts: [live(5)] });
		await expect(reconnectResync(ctx)).rejects.toThrow('offline');
		appendLivePost(ctx, live(7));
		await vi.advanceTimersByTimeAsync(2000);
		expect(ids(ctx)).toEqual([5, 6, 7]);
		await vi.advanceTimersByTimeAsync(600_000);
		expect(listGamePosts).toHaveBeenCalledTimes(2);
	});

	it('drops the retry waiting when a reconnect asks first', async () => {
		vi.useFakeTimers();
		serve([5, 6]);
		vi.mocked(listGamePosts).mockRejectedValueOnce(offline());
		const ctx = makeCtx({ posts: [live(5)] });
		await expect(reconnectResync(ctx)).rejects.toThrow('offline');
		await reconnectResync(ctx);
		await vi.advanceTimersByTimeAsync(600_000);
		expect(listGamePosts).toHaveBeenCalledTimes(2);
	});

	it('tries nothing again once the table is left, a read still out included', async () => {
		vi.useFakeTimers();
		const out = heldRequests();
		const ctx = makeCtx({ posts: [live(5)] });
		const resync = reconnectResync(ctx);
		stopCatchUp(ctx);
		out[0].fail(offline());
		await expect(resync).rejects.toThrow('offline');
		await vi.advanceTimersByTimeAsync(600_000);
		expect(out).toHaveLength(1);
	});

	it('drops a retry that is waiting when the table is left', async () => {
		vi.useFakeTimers();
		vi.mocked(listGamePosts).mockRejectedValue(offline());
		const ctx = makeCtx({ posts: [live(5)] });
		await expect(reconnectResync(ctx)).rejects.toThrow('offline');
		stopCatchUp(ctx);
		await vi.advanceTimersByTimeAsync(600_000);
		expect(listGamePosts).toHaveBeenCalledTimes(1);
	});

	describe('two catch-ups out at once', () => {
		it('both ask after the same post, and the second answer adds no second copy', async () => {
			const out = heldRequests();
			const ctx = makeCtx({ posts: [live(5)] });
			const older = reconnectResync(ctx);
			const newer = reconnectResync(ctx);
			expect(asked()).toEqual([5, 5]);
			out[1].answer(page([6, 7]));
			await newer;
			out[0].answer(page([6]));
			await older;
			expect(ids(ctx)).toEqual([5, 6, 7]);
			expect(ctx.syncedTo).toBe(7);
		});

		it('an earlier one failing after a later one landed tries nothing', async () => {
			vi.useFakeTimers();
			const out = heldRequests();
			const ctx = makeCtx({ posts: [live(5)] });
			const older = reconnectResync(ctx);
			const newer = reconnectResync(ctx);
			out[1].answer(page([6]));
			await newer;
			out[0].fail(offline());
			await expect(older).rejects.toThrow('offline');
			await vi.advanceTimersByTimeAsync(600_000);
			expect(out).toHaveLength(2);
		});

		it('an earlier one landing leaves a later one’s retry to run', async () => {
			vi.useFakeTimers();
			const out = heldRequests();
			const ctx = makeCtx({ posts: [live(5)] });
			const older = reconnectResync(ctx);
			const newer = reconnectResync(ctx);
			out[1].fail(offline());
			await expect(newer).rejects.toThrow('offline');
			out[0].answer(page([6]));
			await older;
			await vi.advanceTimersByTimeAsync(2000);
			expect(out).toHaveLength(3);
		});
	});

	describe('around "Return to now"', () => {
		const inHistory = () => makeCtx({ posts: [live(40), live(41)], mode: 'history', syncedTo: 90 });

		it('fetches a post that arrived while it was out', async () => {
			const out = heldRequests();
			const ctx = inHistory();
			const back = returnToNow(ctx);
			appendLivePost(ctx, live(501)); // ignored by the history window
			out[0].answer(page([500]));
			await back;
			expect(asked()).toEqual([undefined, 500]);
			out[1].answer(page([501]));
			await vi.waitFor(() => expect(ids(ctx)).toEqual([500, 501]));
		});

		it('keeps none of the history window it replaces', async () => {
			serve([500]);
			const ctx = makeCtx({ posts: [live(600)], mode: 'history' });
			await returnToNow(ctx);
			expect(ids(ctx)).toEqual([500]);
		});

		it('keeps a post that arrives between landing and the catch-up’s answer in order', async () => {
			const out = heldRequests();
			const ctx = inHistory();
			const back = returnToNow(ctx);
			out[0].answer(page([500]));
			await back;
			appendLivePost(ctx, live(502));
			out[1].answer(page([501, 502]));
			await vi.waitFor(() => expect(ids(ctx)).toEqual([500, 501, 502]));
		});

		it('catches up one that was already out when the connection came back', async () => {
			const out = heldRequests();
			const ctx = inHistory();
			const back = returnToNow(ctx);
			const reconnect = reconnectResync(ctx); // history: edits only, after the slice's newest
			out[1].answer(page([], { has_more_after: true }));
			await reconnect;
			out[0].answer(page([500])); // read before 501 was posted
			await back;
			expect(asked()).toEqual([undefined, 41, 500]);
			out[2].answer(page([501]));
			await vi.waitFor(() => expect(ids(ctx)).toEqual([500, 501]));
		});

		it('tapped twice, catches up once, from the answer that landed', async () => {
			const out = heldRequests();
			const ctx = inHistory();
			const first = returnToNow(ctx);
			const second = returnToNow(ctx);
			out[1].answer(page([501]));
			await expect(second).resolves.toBe(true);
			out[0].answer(page([500]));
			await expect(first).resolves.toBe(false);
			expect(asked()).toEqual([undefined, undefined, 501]);
			expect(ids(ctx)).toEqual([501]);
		});

		it('still says it returned when the catch-up fails, and tries it again', async () => {
			vi.useFakeTimers();
			serve([500, 501]);
			const ctx = inHistory();
			vi.mocked(listGamePosts)
				.mockResolvedValueOnce(page([500]))
				.mockRejectedValueOnce(offline());
			await expect(returnToNow(ctx)).resolves.toBe(true);
			await vi.advanceTimersByTimeAsync(2000);
			expect(ids(ctx)).toEqual([500, 501]);
		});
	});

	describe('a gap too long for one answer', () => {
		it('keeps a post that arrives while the window is loaded again', async () => {
			const out = heldRequests();
			const ctx = makeCtx({ posts: [live(5)] });
			const resync = reconnectResync(ctx);
			out[0].answer(page([6], { has_more_after: true }));
			await vi.waitFor(() => expect(out).toHaveLength(2));
			appendLivePost(ctx, live(902));
			out[1].answer(page([900, 901]));
			await resync;
			expect(ids(ctx)).toEqual([900, 901, 902]);
			expect(ctx.syncedTo).toBe(901); // 902 came live: the next catch-up asks after 901
		});

		it('does not take that kept post for the answer’s when settling the poster’s own copy', async () => {
			const out = heldRequests();
			const ctx = makeCtx({ posts: [live(5)], ownPosts: [live(901)] });
			const resync = reconnectResync(ctx);
			out[0].answer(page([6], { has_more_after: true }));
			await vi.waitFor(() => expect(out).toHaveLength(2));
			appendLivePost(ctx, live(902));
			out[1].answer(page([900])); // read before 901 was posted
			await resync;
			expect(ctx.ownPosts.map((p) => p.id)).toEqual([901]);
		});

		it('asks on, not reloading, while the answers are all posts that came live', async () => {
			serve(range(1, 1200));
			const ctx = makeCtx({ posts: range(1, 1200).map(live), syncedTo: 1 });
			await reconnectResync(ctx);
			expect(asked()).toEqual([1, 501, 1001]);
			expect(ctx.posts).toHaveLength(1200);
			expect(ctx.syncedTo).toBe(1200);
		});

		// Edits past the cap are lost if asked on, however the posts end.
		it('loads the window again when there are too many edits, whatever the answer ends on', async () => {
			vi.mocked(listGamePosts)
				.mockResolvedValueOnce(page([6], { edited_has_more: true }))
				.mockResolvedValueOnce(page([5, 6]));
			const ctx = makeCtx({ posts: [live(5), live(6)], syncedTo: 5 });
			await reconnectResync(ctx);
			expect(asked()).toEqual([5, undefined]);
		});

		it('loads the window again once the answers reach the gap past them', async () => {
			serve(range(1, 1700));
			const ctx = makeCtx({ posts: range(1, 600).map(live), syncedTo: 1 });
			await reconnectResync(ctx);
			expect(asked()).toEqual([1, 501, undefined]);
			expect(ids(ctx)).toEqual(range(1601, 1700));
		});
	});
});

describe('filledIn', () => {
	const of = (...held: number[]) => held.map((id) => makePost({ id }));

	it('is true when posts appear between ones already held', () => {
		expect(filledIn(of(1, 4), of(1, 2, 3, 4))).toBe(true);
		expect(filledIn(of(1, 4), of(1, 2, 4, 5))).toBe(true);
	});

	it('is false for posts added at either end, and for another window', () => {
		expect(filledIn(of(3, 4), of(1, 2, 3, 4))).toBe(false);
		expect(filledIn(of(3, 4), of(3, 4, 5))).toBe(false);
		expect(filledIn(of(1, 4), of(2, 3, 5))).toBe(false);
		expect(filledIn(of(), of(1, 2))).toBe(false);
	});
});

describe('resolveAnchor', () => {
	it('takes the fast path when the anchor is already in the loaded window', async () => {
		const ctx = makeCtx({
			posts: [makePost({ id: 12, system_code: 'plan.prepared', plan_id: 7 })],
		});
		const result = await resolveAnchor(ctx, { code: 'plan.prepared', planID: 7 });
		expect(result).toEqual({ postID: 12, inWindow: true });
		expect(getPostAnchor).not.toHaveBeenCalled();
	});

	it('falls back to the anchor endpoint when the window misses', async () => {
		vi.mocked(getPostAnchor).mockResolvedValue({ post_id: 99 });
		const ctx = makeCtx({ posts: [] });
		const result = await resolveAnchor(ctx, { code: 'row.advanced', row: 5 });
		expect(result).toEqual({ postID: 99, inWindow: false });
		expect(getPostAnchor).toHaveBeenCalledWith(1, { code: 'row.advanced', row: 5 }, undefined);
	});

	it('returns null when nothing anchors the request', async () => {
		vi.mocked(getPostAnchor).mockRejectedValue(new ApiError('no matching post', 404));
		const ctx = makeCtx({ posts: [] });
		const result = await resolveAnchor(ctx, { code: 'row.advanced', row: 1 });
		expect(result).toBeNull();
	});

	// Only "there is no such post" is null. A lookup that failed has to reach the
	// tap that made it, or the tap does nothing without a word.
	it.each([
		['the server could not be reached', new ApiError('offline', 0)],
		['the server had a problem', new ApiError('broken', 502)],
	])('throws when %s', async (_, failure) => {
		vi.mocked(getPostAnchor).mockRejectedValue(failure);
		const ctx = makeCtx({ posts: [] });
		await expect(resolveAnchor(ctx, { code: 'row.advanced', row: 1 })).rejects.toBe(failure);
	});
});

describe('reportReadMarker', () => {
	it('reports the newest loaded post id and applies the server-clamped result', async () => {
		vi.mocked(updateReadMarker).mockResolvedValue({ last_read_post_id: 42 });
		const ctx = makeCtx({ posts: [makePost({ id: 42 })], lastReadPostID: 10 });
		await reportReadMarker(ctx);
		expect(updateReadMarker).toHaveBeenCalledWith(1, 42);
		expect(ctx.lastReadPostID).toBe(42);
	});

	it('does nothing when the newest post is not past the marker', async () => {
		const ctx = makeCtx({ posts: [makePost({ id: 10 })], lastReadPostID: 10 });
		await reportReadMarker(ctx);
		expect(updateReadMarker).not.toHaveBeenCalled();
	});

	it('does nothing in history mode, even scrolled to the bottom of it', async () => {
		const ctx = makeCtx({ mode: 'history', posts: [makePost({ id: 200 })], lastReadPostID: 10 });
		await reportReadMarker(ctx);
		expect(updateReadMarker).not.toHaveBeenCalled();
	});

	// The cap: a report is decided at one moment and sent at a later one. Between
	// the two more posts can land (a reader parked on the "6 new" divider, a tab
	// switch that flushes), and those were never on screen.
	it('reports only up to the newest post that was on screen, not the newest loaded', async () => {
		vi.mocked(updateReadMarker).mockResolvedValue({ last_read_post_id: 30 });
		const posts = [10, 20, 30, 40, 50, 60].map((id) => makePost({ id }));
		const ctx = makeCtx({ posts, lastReadPostID: 10 });
		await reportReadMarker(ctx, 30);
		expect(updateReadMarker).toHaveBeenCalledWith(1, 30);
		expect(ctx.lastReadPostID).toBe(30);
	});

	it('does nothing when what was on screen is already read', async () => {
		const ctx = makeCtx({ posts: [makePost({ id: 20 }), makePost({ id: 60 })], lastReadPostID: 20 });
		await reportReadMarker(ctx, 20);
		expect(updateReadMarker).not.toHaveBeenCalled();
	});

	it('never reports past what is loaded, even if asked to', async () => {
		vi.mocked(updateReadMarker).mockResolvedValue({ last_read_post_id: 42 });
		const ctx = makeCtx({ posts: [makePost({ id: 42 })], lastReadPostID: 10 });
		await reportReadMarker(ctx, 999);
		expect(updateReadMarker).toHaveBeenCalledWith(1, 42);
	});

	// The panel fires this with `void`, so a rejection would be an error nothing
	// catches: a dropped connection, a redeploy, a table just deleted.
	it('a failed request does not throw or move the marker, and the next report sends it again', async () => {
		vi.mocked(updateReadMarker).mockRejectedValueOnce(new Error('Failed to fetch'));
		vi.mocked(updateReadMarker).mockResolvedValue({ last_read_post_id: 42 });
		const ctx = makeCtx({ posts: [makePost({ id: 42 })], lastReadPostID: 10 });

		await expect(reportReadMarker(ctx)).resolves.toBeUndefined();
		expect(ctx.lastReadPostID).toBe(10);

		await reportReadMarker(ctx);
		expect(vi.mocked(updateReadMarker).mock.calls).toEqual([
			[1, 42],
			[1, 42],
		]);
		expect(ctx.lastReadPostID).toBe(42);
	});
});

describe('replacePost (an edited message)', () => {
	it('replaces the post with its id and keeps its place', () => {
		const ctx = makeCtx({ posts: [makePost({ id: 1 }), makePost({ id: 2, body: 'old' }), makePost({ id: 3 })] });
		replacePost(ctx, makePost({ id: 2, body: 'new', edited_at: '2026-12-05T10:00:00Z' }));
		expect(ctx.posts.map((p) => p.id)).toEqual([1, 2, 3]);
		expect(ctx.posts[1].body).toBe('new');
		expect(ctx.posts[1].edited_at).toBe('2026-12-05T10:00:00Z');
	});

	it('also works in a history window', () => {
		const ctx = makeCtx({ mode: 'history', posts: [makePost({ id: 2, body: 'old' })] });
		replacePost(ctx, makePost({ id: 2, body: 'new' }));
		expect(ctx.posts[0].body).toBe('new');
	});

	it('ignores a post this window does not hold: an edit is not an arrival', () => {
		const ctx = makeCtx({ posts: [makePost({ id: 1 })] });
		const before = ctx.posts;
		replacePost(ctx, makePost({ id: 99 }));
		expect(ctx.posts).toBe(before);
	});
});

describe('rewindMarkerTo (Unread from here)', () => {
	it('ASSIGNS the marker the route returns, going backwards, and moves the divider with it', async () => {
		vi.mocked(rewindReadMarker).mockResolvedValue({ last_read_post_id: 29 });
		const ctx = makeCtx({ posts: [makePost({ id: 30 })], lastReadPostID: 50, initialReadMarker: 10 });
		await rewindMarkerTo(ctx, 30);
		expect(rewindReadMarker).toHaveBeenCalledWith(1, 30);
		expect(ctx.lastReadPostID).toBe(29);
		expect(ctx.initialReadMarker).toBe(29);
	});

	it('leaves the divider alone when the message was already unread', async () => {
		vi.mocked(rewindReadMarker).mockResolvedValue({ last_read_post_id: 50 });
		const ctx = makeCtx({ lastReadPostID: 50, initialReadMarker: 10 });
		await rewindMarkerTo(ctx, 70);
		expect(ctx.lastReadPostID).toBe(50);
		expect(ctx.initialReadMarker).toBe(10);
	});

	it('a read report already in flight cannot carry the marker forward again', async () => {
		let release!: (v: { last_read_post_id: number }) => void;
		vi.mocked(updateReadMarker).mockReturnValue(new Promise((r) => (release = r)));
		vi.mocked(rewindReadMarker).mockResolvedValue({ last_read_post_id: 29 });
		const ctx = makeCtx({ posts: [makePost({ id: 60 })], lastReadPostID: 50, initialReadMarker: 50 });
		const report = reportReadMarker(ctx);
		await rewindMarkerTo(ctx, 30);
		release({ last_read_post_id: 60 });
		await report;
		expect(ctx.lastReadPostID).toBe(29);
	});
});

// The poster's own post is drawn from the answer to their Send, beside the list and never in it (ADR-010): the
// move's message can reach the page after the answer, when other moves are still in the server's outbox.
describe('the poster’s own post, beside the list', () => {
	const ids = (posts: ChatPost[]) => posts.map((p) => p.id);
	const mine = (id: number) => makePost({ id, author_id: 1 });
	const window = (posts: number[], over: Partial<Awaited<ReturnType<typeof listGamePosts>>> = {}) => ({
		posts: posts.map((id) => makePost({ id })),
		has_more_before: true,
		has_more_after: false,
		last_read_post_id: 0,
		...over,
	});

	it('the message before the answer: nothing to copy, and the post is drawn once', () => {
		const ctx = makeCtx({ posts: [makePost({ id: 5 })] });
		appendLivePost(ctx, mine(6));
		holdOwnPost(ctx, mine(6));
		expect(ctx.ownPosts).toEqual([]);
		expect(ids(postsToDraw(ctx))).toEqual([5, 6]);
	});

	it('the answer before the message: drawn last at once, never in the list, and once when the message comes', () => {
		const ctx = makeCtx({ posts: [makePost({ id: 5 })] });
		holdOwnPost(ctx, mine(6));
		expect(ids(ctx.posts), 'the list is a window of consecutive posts').toEqual([5]);
		expect(ids(postsToDraw(ctx))).toEqual([5, 6]);
		appendLivePost(ctx, mine(6));
		expect(ctx.ownPosts, 'forgotten once the list holds it').toEqual([]);
		expect(ids(postsToDraw(ctx))).toEqual([5, 6]);
	});

	it('holding the same answer twice makes one copy', () => {
		const ctx = makeCtx();
		holdOwnPost(ctx, mine(6));
		holdOwnPost(ctx, mine(6));
		expect(ids(ctx.ownPosts)).toEqual([6]);
	});

	it('another player’s post that missed the socket is not skipped: the reconnect still asks from the list’s newest', async () => {
		// Post 6 is another player's, sent while the socket was down; 7 is the poster's answer. Had 7 been put
		// in the list, the catch-up would ask after 7 and 6 would never be read.
		vi.mocked(listGamePosts).mockResolvedValue(window([6, 7], { has_more_before: false }));
		const ctx = makeCtx({ posts: [makePost({ id: 5 })] });
		holdOwnPost(ctx, mine(7));
		expect(ids(postsToDraw(ctx))).toEqual([5, 7]);
		await reconnectResync(ctx);
		expect(vi.mocked(listGamePosts).mock.calls[0][1]).toMatchObject({ afterID: 5 });
		expect(ids(ctx.posts)).toEqual([5, 6, 7]);
		expect(ctx.ownPosts, 'the list holds it now').toEqual([]);
		expect(ids(postsToDraw(ctx))).toEqual([5, 6, 7]);
	});

	it('a reconnect that does not yet reach the post leaves its copy', async () => {
		vi.mocked(listGamePosts).mockResolvedValue(window([6], { has_more_before: false }));
		const ctx = makeCtx({ posts: [makePost({ id: 5 })] });
		holdOwnPost(ctx, mine(7));
		await reconnectResync(ctx);
		expect(ids(postsToDraw(ctx))).toEqual([5, 6, 7]);
	});

	it('a post that arrives out of order does not settle a copy: the copy’s own message may be on its way', () => {
		const ctx = makeCtx({ posts: [makePost({ id: 5 })] });
		holdOwnPost(ctx, mine(7));
		appendLivePost(ctx, makePost({ id: 9 }));
		expect(ids(ctx.ownPosts)).toEqual([7]);
		expect(ids(postsToDraw(ctx)), 'drawn after the list, whose order is the server’s').toEqual([5, 9, 7]);
		appendLivePost(ctx, mine(7));
		expect(ctx.ownPosts).toEqual([]);
		expect(ids(postsToDraw(ctx))).toEqual([5, 7, 9]);
	});

	it('a second post while the first waits: both drawn in order, each forgotten by its own message', () => {
		const ctx = makeCtx({ posts: [makePost({ id: 5 })] });
		holdOwnPost(ctx, mine(8));
		holdOwnPost(ctx, mine(7));
		expect(ids(postsToDraw(ctx))).toEqual([5, 7, 8]);
		appendLivePost(ctx, mine(7));
		expect(ids(postsToDraw(ctx))).toEqual([5, 7, 8]);
		expect(ids(ctx.ownPosts)).toEqual([8]);
		appendLivePost(ctx, mine(8));
		expect(ids(postsToDraw(ctx))).toEqual([5, 7, 8]);
		expect(ctx.ownPosts).toEqual([]);
	});

	it('not drawn while the reader is in history: that window takes no live posts, and the copy would be a hole', async () => {
		vi.mocked(listGamePosts).mockResolvedValue(window([40, 41], { has_more_after: true }));
		const ctx = makeCtx({ posts: [makePost({ id: 500 })] });
		await enterHistoryMode(ctx, 41);
		holdOwnPost(ctx, mine(501)); // sent from history, or answered after the jump
		expect(ids(postsToDraw(ctx))).toEqual([40, 41]);
		expect(ids(ctx.ownPosts), 'kept for Return to now').toEqual([501]);
	});

	it('Return to now: a window ending at the post settles its copy', async () => {
		vi.mocked(listGamePosts).mockResolvedValue(window([499, 500, 501]));
		const ctx = makeCtx({ mode: 'history', posts: [makePost({ id: 40 })] });
		holdOwnPost(ctx, mine(501));
		await returnToNow(ctx);
		expect(ctx.ownPosts).toEqual([]);
		expect(ids(postsToDraw(ctx)), 'once, not twice').toEqual([499, 500, 501]);
	});

	it('Return to now: a window that starts past an old copy leaves none at the bottom', async () => {
		// Sent from history while 501 was the newest; by the time the reader returns, the newest 100 start at 700.
		vi.mocked(listGamePosts).mockResolvedValue(window([700, 701, 702]));
		const ctx = makeCtx({ mode: 'history', posts: [makePost({ id: 40 })] });
		holdOwnPost(ctx, mine(501));
		await returnToNow(ctx);
		expect(ctx.ownPosts).toEqual([]);
		expect(ids(postsToDraw(ctx))).toEqual([700, 701, 702]);
	});

	it('Return to now: a window that ends before the post keeps its copy, since the post is newer than the window', async () => {
		vi.mocked(listGamePosts).mockResolvedValue(window([498, 499, 500]));
		const ctx = makeCtx({ mode: 'history', posts: [makePost({ id: 40 })] });
		holdOwnPost(ctx, mine(501));
		await returnToNow(ctx);
		expect(ids(postsToDraw(ctx))).toEqual([498, 499, 500, 501]);
	});

	it('the first load settles a copy the same way, and an empty window leaves it', async () => {
		vi.mocked(listGamePosts).mockResolvedValue(window([10, 11]));
		const ctx = makeCtx({ mode: 'history' });
		holdOwnPost(ctx, mine(11));
		holdOwnPost(ctx, mine(12));
		await loadInitialWindow(ctx);
		expect(ids(ctx.ownPosts), 'the list holds 11 and ends before 12').toEqual([12]);
		vi.mocked(listGamePosts).mockResolvedValue(window([], { has_more_before: false }));
		const empty = makeCtx({ mode: 'history' });
		holdOwnPost(empty, mine(3));
		await loadInitialWindow(empty);
		expect(ids(empty.ownPosts)).toEqual([3]);
	});

	it('no copy of a post older than the loaded window: it would sit under newer ones until a reload', () => {
		const ctx = makeCtx({ posts: [makePost({ id: 50 }), makePost({ id: 51 })] });
		holdOwnPost(ctx, mine(7)); // a repeated Send answered with the first one's post
		expect(ctx.ownPosts).toEqual([]);
		expect(ids(postsToDraw(ctx))).toEqual([50, 51]);
		holdOwnPost(ctx, mine(52));
		expect(ids(ctx.ownPosts), 'newer than the list: kept').toEqual([52]);
	});

	it('no copy at all when the list already holds the id as the answer arrives', () => {
		const ctx = makeCtx({ posts: [makePost({ id: 5 }), mine(6)] });
		holdOwnPost(ctx, mine(6));
		expect(ctx.ownPosts).toEqual([]);
	});
});

// A deleted message never comes back, whatever order things arrive in (owner, 2026-12-23).
describe('deleted messages', () => {
	const live = (over: Partial<ChatPost> = {}) => makePost({ id: 4, body: 'the words', author_id: 1, ...over });
	const gone = (over: Partial<ChatPost> = {}) =>
		live({ body: '', deleted_at: '2026-12-23T10:00:00Z', edited_at: '2026-12-23T10:00:00Z', ...over });
	// Stamped later than the delete, as an edit whose transaction began after it can be.
	const edited = live({ body: 'reworded', edited_at: '2026-12-23T10:00:01Z' });
	const bodies = (ctx: ChatFeedContext) => ctx.posts.map((p) => p.body);
	const page = (posts: ChatPost[], over: Partial<PostWindow> = {}): PostWindow => ({
		posts,
		has_more_before: false,
		has_more_after: false,
		last_read_post_id: 0,
		...over,
	});

	it('beats a copy with a later stamp', () => {
		expect(isNewerCopy(gone(), edited)).toBe(true);
		expect(isNewerCopy(edited, gone())).toBe(false);
	});

	it('is not undone by an edit whose event arrives after it', () => {
		const ctx = makeCtx({ posts: [live()] });
		replacePost(ctx, gone());
		replacePost(ctx, edited);
		expect(bodies(ctx)).toEqual(['']);
	});

	it('is not undone by its own "created" arriving after it', () => {
		const ctx = makeCtx({ posts: [] });
		replacePost(ctx, gone());
		appendLivePost(ctx, live());
		expect(bodies(ctx)).toEqual(['']);
	});

	it('is not brought back by an older page read before the delete', async () => {
		vi.mocked(listGamePosts).mockResolvedValue(page([live()]));
		const ctx = makeCtx({ posts: [makePost({ id: 9 })], hasMoreBefore: true });
		replacePost(ctx, gone()); // the event, for a post not held
		await fetchOlderPage(ctx);
		expect(bodies(ctx)).toEqual(['', makePost({ id: 9 }).body]);
	});

	it('is not brought back by a jump read before the delete', async () => {
		vi.mocked(listGamePosts).mockResolvedValue(page([live()]));
		const ctx = makeCtx({ posts: [makePost({ id: 9 })] });
		replacePost(ctx, gone());
		await enterHistoryMode(ctx, 4);
		expect(bodies(ctx)).toEqual(['']);
	});

	it("takes the words out of the poster's own copy, held beside the list", () => {
		const ctx = makeCtx({ posts: [] });
		holdOwnPost(ctx, live());
		replacePost(ctx, gone());
		expect(ctx.ownPosts.map((p) => p.body)).toEqual(['']);
		const late = makeCtx({ posts: [] });
		replacePost(late, gone());
		holdOwnPost(late, live()); // the Send's answer, read before the delete
		expect(late.ownPosts.map((p) => p.body)).toEqual(['']);
	});

	it('is remembered from a catch-up, held or not, when the event was lost', async () => {
		vi.mocked(listGamePosts).mockResolvedValueOnce(page([], { edited_posts: [gone()] }));
		const ctx = makeCtx({ posts: [makePost({ id: 9 })], hasMoreBefore: true });
		await reconnectResync(ctx);
		vi.mocked(listGamePosts).mockResolvedValueOnce(page([live()])); // read before the delete
		await fetchOlderPage(ctx);
		expect(bodies(ctx)).toEqual(['', makePost({ id: 9 }).body]);
	});

	it('is not brought back by a "Return to now" read before the delete', async () => {
		let answer!: (w: PostWindow) => void;
		vi.mocked(listGamePosts).mockReturnValue(new Promise((done) => (answer = done)));
		const ctx = makeCtx({ posts: [makePost({ id: 1 })], mode: 'history' });
		const back = returnToNow(ctx);
		replacePost(ctx, gone()); // the event, for a post the slice doesn't hold
		answer(page([live()]));
		await back;
		expect(bodies(ctx)).toEqual(['']);
	});

	it('is not appended by a catch-up read before the delete', async () => {
		let answer!: (w: PostWindow) => void;
		vi.mocked(listGamePosts).mockReturnValue(new Promise((done) => (answer = done)));
		const ctx = makeCtx({ posts: [makePost({ id: 3 })] });
		const sync = reconnectResync(ctx);
		replacePost(ctx, gone()); // the event, for a post new to this window
		answer(page([live()]));
		await sync;
		expect(bodies(ctx)).toEqual([makePost().body, '']);
	});

	it('leaves alone a window returned to while a history slice was being read again', async () => {
		const out: ((w: PostWindow) => void)[] = [];
		vi.mocked(listGamePosts).mockImplementation(() => new Promise((done) => out.push(done)));
		const slice = [makePost({ id: 2 }), makePost({ id: 3 })];
		const ctx = makeCtx({ posts: slice, mode: 'history' });
		const sync = reconnectResync(ctx);
		out[0](page([], { edited_has_more: true }));
		await vi.waitFor(() => expect(out).toHaveLength(2));
		const back = returnToNow(ctx);
		out[2](page([makePost({ id: 9 })]));
		await back;
		out[1](page(slice, { has_more_after: true }));
		await sync;
		expect(ctx.posts.map((p) => p.id)).toEqual([9]);
		expect(ctx.hasMoreAfter).toBe(false);
	});

	it('is deleted once however often it is tapped, its own echo arriving between', async () => {
		let answer!: (v: { post: ChatPost }) => void;
		vi.mocked(deletePlayerPost).mockReturnValue(new Promise((done) => (answer = done)));
		const ctx = makeCtx({ posts: [live()] });
		const first = deleteOwnPost(ctx, 4);
		replacePost(ctx, gone()); // the socket, before the answer
		expect(await deleteOwnPost(ctx, 4)).toBe(false);
		expect(deletePlayerPost).toHaveBeenCalledTimes(1);
		answer({ post: gone() });
		expect(await first).toBe(true);
		expect(bodies(ctx)).toEqual(['']);
	});

	it('can be tapped again once a refused delete has answered', async () => {
		vi.mocked(deletePlayerPost).mockRejectedValueOnce(new Error('A new row has started'));
		const ctx = makeCtx({ posts: [live()] });
		await expect(deleteOwnPost(ctx, 4)).rejects.toThrow('A new row has started');
		vi.mocked(deletePlayerPost).mockResolvedValueOnce({ post: gone() });
		expect(await deleteOwnPost(ctx, 4)).toBe(true);
		expect(bodies(ctx)).toEqual(['']);
	});

	it('is not news', () => {
		expect(isUnreadPost(gone({ author_id: 2 }), 0, 1)).toBe(false);
		expect(isUnreadPost(live({ author_id: 2 }), 0, 1)).toBe(true);
	});

	it("ends the run before it, starts none, and isn't counted in its scene", () => {
		const said = (id: number, over: Partial<ChatPost> = {}) =>
			makePost({ id, author_id: 2, scene_id: 7, created_at: `2026-12-23T10:00:0${id}Z`, ...over });
		const items = buildFeedItems([said(1), said(2, { deleted_at: '2026-12-23T10:05:00Z' }), said(3), said(4)], {
			unreadAfterID: 0,
			currentPlayerID: 1,
		});
		const scene = items.find((i) => i.kind === 'scene-group');
		if (scene?.kind !== 'scene-group') throw new Error('no scene');
		const runs = scene.items.flatMap((i) => (i.kind === 'post' ? [[i.post.id, i.continuesSpeaker]] : []));
		expect(runs).toEqual([
			[1, false],
			[2, false],
			[3, false],
			[4, true],
		]);
		expect(scene.messageCount).toBe(3);
	});
});

describe('withoutHeld', () => {
	const posts = [
		makePost({ id: 1 }),
		makePost({ id: 2, author_id: 7 }),
		makePost({ id: 3 }),
		makePost({ id: 4, author_id: 5 }),
		makePost({ id: 5, author_id: 7 }),
	];

	it('keeps what follows the roll’s line back, the viewer’s own messages excepted', () => {
		expect(withoutHeld(posts, 1, 7).map((p) => p.id)).toEqual([1, 2, 5]);
		expect(withoutHeld(posts, 3, null).map((p) => p.id)).toEqual([1, 2, 3]);
	});

	it('is the same list when nothing is held', () => {
		expect(withoutHeld(posts, null, 7)).toBe(posts);
	});
});
