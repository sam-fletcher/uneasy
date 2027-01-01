import { describe, expect, it, vi } from 'vitest';
import { createRawSnippet } from 'svelte';
import { render } from 'svelte/server';
import type { Asset, ChatPost, Plan, Player, Scene, ScenePeerView } from '#lib/api/index.js';
import type { ChatFeedContext } from '#lib/chat/chatFeed.js';
import LogEntry from './chat/LogEntry.svelte';
import ChatPanel from './ChatPanel.svelte';
import FeedDivider from './chat/FeedDivider.svelte';
import SpanHeader from './chat/SpanHeader.svelte';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { declarations, styleOf } from './shared/cssTestKit';
import { text } from '#lib/testing/html.js';

// Server rendering also runs `onDestroy`, which reports the read marker. Keep
// the real API for everything else; that one call goes nowhere.
vi.mock('#lib/api/index.js', async (importOriginal) => ({
	...(await importOriginal<typeof import('#lib/api/index.js')>()),
	updateReadMarker: vi.fn(async () => ({ last_read_post_id: 0 })),
}));

/*
 * The feed's grammar, checked by what the components emit (server render: no
 * DOM, so no layout and no click). What a test like this can pin is the
 * STRUCTURE the redesign ruled: which divider weight is which, that a plan
 * resolution is one header row with its lines behind a rule and not a card, that
 * war's lines carry the barbute, that Send is greyed out until there is text.
 * How it looks is the screenshots' job.
 */

// Times are anchored to local noon, not to "now": the feed labels a day
// "Today" or "Yesterday" by the real calendar, and "five minutes ago" is
// yesterday for anyone running this just after midnight.
const NOON = new Date();
NOON.setHours(12, 0, 0, 0);
const iso = (minutesAgo: number) => new Date(NOON.getTime() - minutesAgo * 60_000).toISOString();
const yesterday = (minutesAgo = 0) => new Date(NOON.getTime() - 24 * 3_600_000 - minutesAgo * 60_000).toISOString();

let nextID = 1;
function post(over: Partial<ChatPost>): ChatPost {
	return {
		id: nextID++,
		game_id: 1,
		row_number: null,
		plan_id: null,
		scene_id: null,
		author_id: null,
		body: 'x',
		created_at: iso(5),
		severity: 0,
		system_code: null,
		system_data: null,
		speaking_as_asset_id: null,
		...over,
	};
}

const player = (id: number, name: string, seat: number): Player =>
	({
		id,
		game_id: 1,
		account_id: id,
		display_name: name,
		joined_at: iso(1000),
		is_facilitator: id === 1,
		token_color: null,
		seat_order: seat,
	}) as Player;

const players = [player(1, 'Ash', 1), player(2, 'Wren', 2), player(3, 'otto', 3)];

const plan = (id: number, planType: Plan['plan_type'], preparerID: number): Plan =>
	({ id, game_id: 1, plan_type: planType, preparer_id: preparerID }) as Plan;

function feedOf(posts: ChatPost[], over: Partial<ChatFeedContext> = {}): ChatFeedContext {
	return {
		gameID: 1,
		posts,
		mode: 'live',
		hasMoreBefore: false,
		hasMoreAfter: false,
		lastReadPostID: 0,
		initialReadMarker: 0,
		loadingOlder: false,
		syncedAt: null,
		syncedTo: null,
		ownPosts: [],
		...over,
	};
}

function renderChat(
	posts: ChatPost[],
	over: { feed?: Partial<ChatFeedContext>; plans?: Plan[]; assets?: Asset[] } = {},
) {
	return render(ChatPanel, {
		props: {
			gameID: 1,
			feed: feedOf(posts, over.feed),
			players,
			currentPlayerID: 1,
			chatWindow: 1,
			typingLabel: '',
			plans: over.plans ?? [],
			assets: over.assets ?? [],
		},
	}).body;
}

/** A plan resolution that ran without a scene: resolving, a line inside, a close. */
function planSpan(planID: number, close: ChatPost | null, extra: ChatPost[] = []): ChatPost[] {
	return [
		post({ plan_id: planID, system_code: 'plan.resolving', severity: 75, body: 'Seek Answers is resolving.' }),
		post({ plan_id: planID, author_id: 2, body: 'The harbour ledgers are in the north wing.' }),
		...extra,
		...(close ? [close] : []),
	];
}

describe('the three divider weights', () => {
	const text = (s: string) => createRawSnippet(() => ({ render: () => `<span>${s}</span>` }));

	it('draws each weight as its own kind, in one family', () => {
		for (const kind of ['day', 'unread', 'row'] as const) {
			const body = render(FeedDivider, { props: { kind, children: text('x') } }).body;
			expect(body).toContain('role="separator"');
			expect(body).toContain(`data-kind="${kind}"`);
			expect(body).toContain('feed-divider');
		}
	});

	it('passes attributes through, so the unread divider can be found to scroll to', () => {
		const body = render(FeedDivider, {
			props: {
				kind: 'unread',
				children: text('4 new'),
				'data-feed-unread-divider': '',
				'aria-label': '4 new messages',
			},
		}).body;
		expect(body).toContain('data-feed-unread-divider');
		expect(body).toContain('aria-label="4 new messages"');
	});

	it('shows all three in the feed: the day, "N new", and a row boundary', () => {
		const posts = [
			post({ author_id: 2, body: 'old news', created_at: yesterday(10) }),
			post({ author_id: 2, body: 'newer news', created_at: iso(30) }),
			post({ author_id: 3, body: 'newest news', created_at: iso(20) }),
			post({ system_code: 'row.advanced', severity: 100, body: 'Row 6 begins.', row_number: 6, created_at: iso(10) }),
		];
		// Read up to the first message: the other three are new (two messages and a
		// row line, which is a system post at boundary severity, so it counts).
		const body = renderChat(posts, { feed: { initialReadMarker: posts[0].id } });
		expect(body).toContain('data-kind="day"');
		expect(body).toContain('Yesterday');
		expect(body).toMatch(/data-kind="unread"[^>]*aria-label="3 new messages"[\s\S]*?<!---->3 new<!---->/);
		expect(body).toContain('data-feed-unread-divider');
		expect(body).toContain('data-kind="row"');
		expect(body).toContain('Row 6 begins.');
		// The old filled number pill is gone.
		expect(body).not.toContain('row-boundary-pill');
	});

	it('says "1 new" for a single new message and reads it out in full', () => {
		const posts = [
			post({ author_id: 2, body: 'seen', created_at: iso(30) }),
			post({ author_id: 2, body: 'fresh', created_at: iso(20) }),
		];
		const body = renderChat(posts, { feed: { initialReadMarker: posts[0].id } });
		expect(body).toContain('aria-label="1 new message"');
		expect(body).toMatch(/<!---->1 new<!---->/);
	});
});

describe("a plan's resolution", () => {
	const closeMake = () =>
		post({ plan_id: 7, system_code: 'plan.resolved.make', severity: 75, body: 'Seek Answers succeeded. Next: otto.' });
	const plans = [plan(7, 'seek_answers', 3)];

	it('is a header row that folds, not a card', () => {
		const body = renderChat(planSpan(7, closeMake()), { plans });
		// The header is the one control: a tappable row with a caret and aria-expanded.
		expect(body).toMatch(/<button[^>]*class="[^"]*\bplan-header\b[^"]*"/);
		expect(body).toContain('aria-expanded');
		expect(body).toContain('data-plan-id="7"');
		expect(body).toContain('tap-row');
		expect(body).toContain('data-kind="caret"');
		// The old card's pieces are gone: its count line, its outcome box and label.
		expect(body).not.toContain('scene-count');
		expect(body).not.toContain('plan-outcome-label');
		expect(body).not.toMatch(/\d+ entries/);
	});

	it("names the plan, shows the preparer's shape, and says Make in its status word", () => {
		const body = renderChat(planSpan(7, closeMake()), { plans });
		expect(body).toContain('Seek Answers');
		// otto is seat 3: the Rose square, named for a screen reader.
		expect(body).toMatch(/data-shape="square"[^>]*>|aria-label="otto"/);
		expect(body).toContain('aria-label="otto"');
		expect(body).toMatch(/class="[^"]*\bstatus-word\b[^"]*\bsuccess\b[^"]*"[^>]*>Make</);
	});

	it('says Resolving while it is open, and a Mar in red when it marred', () => {
		const open = renderChat(planSpan(7, null), { plans });
		expect(open).toMatch(/status-word[^>]*>Resolving</);
		expect(open).not.toMatch(/status-word[^>]*\b(success|danger)\b/);
		const mar = renderChat(
			planSpan(7, post({ plan_id: 7, system_code: 'plan.resolved.mar', severity: 75, body: 'Seek Answers marred.' })),
			{ plans },
		);
		expect(mar).toMatch(/status-word[^"]*\bdanger\b[^>]*>Mar</);
	});

	it('puts its lines behind a rule, and keeps the outcome line when folded', () => {
		const posts = planSpan(7, closeMake());
		// Nothing unread, so a resolved span starts folded.
		const folded = renderChat(posts, { plans, feed: { initialReadMarker: 999 } });
		expect(folded).toContain('aria-expanded="false"');
		expect(folded).not.toContain('The harbour ledgers are in the north wing.');
		// The sentence behind the status word stays: a shut span still says what comes next.
		expect(folded).toContain('Seek Answers succeeded. Next: otto.');
		expect(folded).toMatch(/class="span-body\b/);

		// Read up to the resolving post: the unread divider lands inside the span,
		// which is what opens a resolved span.
		const open = renderChat(posts, { plans, feed: { initialReadMarker: posts[0].id } });
		expect(open).toContain('aria-expanded="true"');
		expect(open).toContain('The harbour ledgers are in the north wing.');
		expect(open).toContain('Seek Answers succeeded. Next: otto.');
	});

	it('is a disclosure: the closing line moves to the foot of an open span, and the header names its body', () => {
		const posts = planSpan(7, closeMake());
		const folded = renderChat(posts, { plans, feed: { initialReadMarker: 999 } });
		expect(folded).toMatch(/class="plan-group span disclosure[ "]/);
		expect(folded).not.toMatch(/class="plan-group[^"]*\bhas-body\b/);
		// aria-controls may only name an element that exists.
		expect(folded).not.toContain('aria-controls');

		const open = renderChat(posts, { plans, feed: { initialReadMarker: posts[0].id } });
		expect(open).toMatch(/class="plan-group span disclosure[^"]*\bhas-body\b/);
		expect(open).toContain('aria-controls="span-body-plan-7"');
		expect(open).toContain('id="span-body-plan-7"');
	});

	it('does not say the status word twice: the outcome line is the sentence behind it', () => {
		const body = renderChat(planSpan(7, closeMake()), { plans });
		expect(body).not.toMatch(/class="plan-outcome[^>]*>\s*<span[^>]*>Make</);
	});

	it('shows a blue dot on a folded span that holds something unread, and none on an open one', () => {
		const posts = planSpan(7, closeMake());
		// Everything is unread and the divider sits above the span, not inside it:
		// the span is resolved, so it starts folded, and says there is news inside.
		const folded = renderChat(posts, { plans });
		expect(folded).toContain('aria-expanded="false"');
		expect(folded).toContain('new in this span');
		// With the divider inside the span it opens, so the dot has nothing to say.
		const open = renderChat(posts, { plans, feed: { initialReadMarker: posts[0].id } });
		expect(open).toContain('aria-expanded="true"');
		expect(open).not.toContain('new in this span');
		// And a span that was read has no dot either.
		const read = renderChat(posts, { plans, feed: { initialReadMarker: 999 } });
		expect(read).not.toContain('new in this span');
	});

	it('wears the barbute in war red for Make War, and the flag for another plan', () => {
		const war = [
			post({ plan_id: 9, system_code: 'plan.resolving', severity: 75, body: 'Make War is resolving.' }),
			post({ plan_id: 9, system_code: 'plan.make_war', severity: 50, body: 'otto paid the cost of battle.' }),
		];
		const withWar = renderChat(war, { plans: [plan(9, 'make_war', 3)] });
		expect(withWar).toContain('barbute-mark');
		expect(withWar).toContain('data-tone="war"');
		const flagOnly = renderChat(planSpan(7, closeMake()), { plans });
		expect(flagOnly).not.toContain('barbute-mark');
	});

	it('shows no Make for Make War when it ends: the book gives war none', () => {
		const war = [
			post({ plan_id: 9, system_code: 'plan.resolving', severity: 75, body: 'Make War is resolving.' }),
			post({ plan_id: 9, system_code: 'plan.resolved.make', severity: 75, body: 'Make War succeeded.' }),
		];
		const body = renderChat(war, { plans: [plan(9, 'make_war', 3)] });
		expect(body).toContain('Make War succeeded.');
		expect(body).not.toMatch(/status-word[^>]*>Make</);
	});

	it('still names the plan from the post when the plan list has not loaded', () => {
		const body = renderChat(planSpan(7, null));
		expect(body).toContain('Seek Answers');
		expect(body).not.toContain('is resolving');
	});
});

describe("war's lines", () => {
	it('carry the barbute, and nothing else in the feed does', () => {
		const lines = [
			post({ system_code: 'plan.make_war', severity: 50, body: 'otto paid the cost of battle: leveraged two assets.' }),
			post({ system_code: 'asset.created', severity: 50, body: 'Ash created a thing.' }),
		];
		const body = renderChat(lines);
		// Exactly one: the war line's. The asset line wears its type icon, not a barbute.
		expect(body.match(/barbute-mark/g)?.length).toBe(1);
		expect(body).toContain('data-code="plan.make_war"');
	});
});

describe("a demand's lines", () => {
	// The demand's hand is red wherever it appears, as war's helmet is: it brings its own colour
	// (DemandHandMark), so the gold an important line gives its other marks never reaches it.
	it('wear the hand in a Make Demands span: its header and its own lines, not its prepared line', () => {
		const demand = [
			post({ plan_id: 9, system_code: 'plan.prepared', severity: 75, body: 'otto prepared Make Demands.' }),
			post({ plan_id: 9, system_code: 'plan.resolving', severity: 75, body: 'Make Demands is resolving.' }),
			post({ plan_id: 9, system_code: 'plan.make_demands', severity: 75, body: 'otto drafted keep assets.' }),
		];
		// A stand-in's step belongs to the plan it was taken on, and wears that plan's flag.
		const standIn = post({
			plan_id: 7,
			system_code: 'plan.exchange_courtiers',
			severity: 50,
			body: "At otto's demand, ash broke a note.",
		});
		const body = renderChat([...demand, standIn], { plans: [plan(9, 'make_demands', 3)] });
		expect(body.match(/class="demand-hand/g)?.length).toBe(2);
		expect(body).toMatch(/<button[^>]*\bplan-header\b[\s\S]*?demand-hand[\s\S]*?Make Demands/);
		const markOf = (code: string) =>
			body.match(new RegExp(`data-code="${code.replace('.', '\\.')}"[\\s\\S]*?<span class="log-body`))?.[0] ?? '';
		expect(markOf('plan.make_demands')).toContain('demand-hand');
		expect(markOf('plan.exchange_courtiers')).not.toContain('demand-hand');
		expect(markOf('plan.prepared')).not.toContain('demand-hand');
	});

	it.each([
		['the leverage it spends', "Holding the reins of ash's plan, otto forced The Mill into the roll against them."],
		['the re-aim', "otto re-aimed ash's Seek Answers under their demand."],
	])("wear the hand inside the target plan's span: %s", (_, body) => {
		// Posted under plan.make_demands on the TARGET plan (mdLogLeverage, mdLogRetarget): a
		// demand's own power being used, so it keeps the hand under the target's flag header.
		const lines = [post({ plan_id: 7, system_code: 'plan.make_demands', severity: 75, body })];
		const html = renderChat(planSpan(7, null, lines), { plans: [plan(7, 'seek_answers', 3)] });
		expect(html.match(/class="demand-hand/g)?.length).toBe(1);
		expect(html).not.toMatch(/<button[^>]*\bplan-header\b(?:(?!<\/button>)[\s\S])*demand-hand/);
	});

	it('wear the hand, on a plain line and on an important one', () => {
		const lines = [
			post({ system_code: 'demand.resolved', severity: 50, body: 'plain demand line' }),
			post({ system_code: 'demand.resolved', severity: 75, body: 'important demand line' }),
			post({ system_code: 'asset.created', severity: 50, body: 'Ash created a thing.' }),
		];
		const body = renderChat(lines);
		expect(body.match(/class="demand-hand/g)?.length).toBe(2);
		// The important line's own mark slot holds the hand, which is not painted by the slot's colour.
		const important = body.match(/class="log[^"]*\bimportant\b[^>]*>[\s\S]*?important demand line/)?.[0] ?? '';
		expect(important).toContain('demand-hand');
	});
});

describe("an asset line's mark", () => {
	// The asset family wears the asset's own type icon; a refresh wears the die. A taking,
	// destruction, leverage or torn note colours its mark (owner, 2026-12-31). The crest is gone
	// from every line.
	const assets = [
		{ id: 4, asset_type: 'holding', name: 'The Mill' } as Asset,
		{ id: 9, asset_type: 'artifact', name: 'The Key' } as Asset,
	];
	// The row's mark slot: from the line's own data-code to the words that follow it.
	const markOf = (body: string, code: string) =>
		body.match(new RegExp(`data-code="${code.replace('.', '\\.')}"[\\s\\S]*?<span class="log-body`))?.[0] ?? '';
	const CREST = 'M12 3l8 3v6.5c0 5-4.6 7.8-8 9.2';

	it('wears the type icon of the asset a new asset line names', () => {
		const body = renderChat(
			[
				post({
					system_code: 'asset.created',
					system_data: { asset_id: 4 },
					severity: 50,
					body: 'alice created The Mill.',
				}),
			],
			{ assets },
		);
		expect(markOf(body, 'asset.created')).toContain('aria-label="Holding"');
	});

	it('wears the type icon of the asset a rename names, when edits are shown', () => {
		// A rename is a trace line, and "Hide edits" (on by default) hides trace lines, so
		// this test shows them: the switch's stored value is what ChatPanel reads at mount.
		vi.stubGlobal('localStorage', { getItem: () => 'false', setItem: () => {} });
		try {
			const body = renderChat(
				[
					post({
						system_code: 'asset.renamed',
						system_data: { asset_id: 9 },
						severity: 25,
						body: 'alice renamed The Key.',
					}),
				],
				{ assets },
			);
			expect(markOf(body, 'asset.renamed')).toContain('aria-label="Artifact"');
		} finally {
			vi.unstubAllGlobals();
		}
	});

	it('wears the peer icon on a new main character, whatever the list holds', () => {
		const body = renderChat(
			[
				post({
					system_code: 'asset.main_character',
					system_data: { asset_id: 4 },
					severity: 50,
					body: 'alice named Ser Ott.',
				}),
			],
			{ assets: [] },
		);
		expect(markOf(body, 'asset.main_character')).toContain('aria-label="Peer"');
	});

	it('wears the die on a refresh, faint and never the crest', () => {
		const body = renderChat([
			post({
				system_code: 'asset.refreshed',
				system_data: { asset_ids: [4] },
				severity: 50,
				body: 'alice refreshed The Mill.',
			}),
		]);
		const mark = markOf(body, 'asset.refreshed');
		expect(mark).toContain('<rect'); // the die's face
		expect(mark).not.toContain('type-icon');
	});

	// Each of the four lines, on a plain line and on an important one: what it draws, and in which
	// colour (the slot's data-tone, which the stylesheet turns into the token).
	const COLOURED = [
		['asset.taken', 'taken', 'aria-label="Holding"'],
		['asset.destroyed', 'broken', 'aria-label="Holding"'],
		['asset.leveraged', 'leveraged', 'aria-label="Holding"'],
		['marginalia.torn', 'broken', 'M10 2.5H4.5v15H10'],
	] as const;
	for (const severity of [50, 75]) {
		it(`colours each of the four marks, at severity ${severity}`, () => {
			for (const [code, tone, drawing] of COLOURED) {
				const body = renderChat([post({ system_code: code, system_data: { asset_id: 4 }, severity, body: 'x.' })], {
					assets,
				});
				const mark = markOf(body, code);
				expect(mark).toContain(`data-tone="${tone}"`);
				expect(mark).toContain(drawing);
				expect(body).toMatch(severity === 75 ? /class="log[^"]*\bimportant\b/ : /class="log(?![^"]*important)[^"]*"/);
			}
		});
	}

	it('leaves a refresh uncoloured', () => {
		const body = renderChat([
			post({ system_code: 'asset.refreshed', system_data: { asset_ids: [4] }, severity: 50, body: 'x.' }),
		]);
		expect(markOf(body, 'asset.refreshed')).not.toContain('data-tone');
	});

	it('leaves the slot empty for an asset the list does not hold, and never draws the crest', () => {
		const body = renderChat(
			[
				post({
					system_code: 'asset.created',
					system_data: { asset_id: 99 },
					severity: 50,
					body: 'alice created a thing.',
				}),
			],
			{ assets },
		);
		const mark = markOf(body, 'asset.created');
		expect(mark).not.toContain('type-icon');
		expect(mark).not.toContain('<path');
		expect(body).not.toContain(CREST);
	});
});

describe('the composer', () => {
	it('greys Send out until there is text, with the house button', () => {
		const body = renderChat([post({ author_id: 2, body: 'hi' })]);
		expect(body).toMatch(/<button[^>]*class="[^"]*\baction-btn\b[^"]*\bprimary\b[^"]*\bsend\b[^"]*"[^>]*disabled/);
	});

	it('opens no keyboard on its own: nothing autofocuses', () => {
		const body = renderChat([post({ author_id: 2, body: 'hi' })]);
		expect(body).not.toContain('autofocus');
	});

	it('has no "Speaking as" control when there is only yourself to speak as', () => {
		expect(renderChat([post({ author_id: 2, body: 'hi' })])).not.toContain('Speaking as');
	});

	it('is one line tall, with the @ inside its box and Send named for screen readers', () => {
		const body = renderChat([post({ author_id: 2, body: 'hi' })]);
		expect(body).toMatch(/<textarea[^>]*rows="1"/);
		expect(body).toContain('aria-label="Ping someone or name an asset"');
		expect(body).toMatch(/<button[^>]*aria-label="Send"/);
		expect(body).not.toMatch(/>…</);
	});

	it('never disables the box, so a send cannot close the keyboard', () => {
		const body = renderChat([post({ author_id: 2, body: 'hi' })]);
		expect(body).not.toMatch(/<textarea[^>]*\bdisabled\b/);
	});
});

describe('speaking in a scene', () => {
	// A live scene that alice (player 1) is the focus of. Her main character speaks
	// in it, Lady Wren (owned by bob) speaks in it, and one line is table-talk.
	const liveScene = {
		id: 7,
		game_id: 1,
		row_number: 1,
		focus_player_id: 1,
		location_holding_id: null,
		location_custom: 'The Mill',
		time_elapsed: 'days',
		time_note: null,
		prompt: '',
		resolved_plan_id: null,
		started_at: iso(30),
		ended_at: null,
		kind: 'turn',
		plan_id: null,
	} as Scene;
	const mainCharacter = {
		id: 10,
		game_id: 1,
		owner_id: 1,
		creator_id: 1,
		asset_type: 'peer',
		name: "alice's main character",
		is_main_character: true,
		is_destroyed: false,
	} as Asset;
	const wren = {
		id: 11,
		game_id: 1,
		owner_id: 2,
		creator_id: 2,
		asset_type: 'peer',
		name: 'Lady Wren',
		is_main_character: false,
		is_destroyed: false,
	} as Asset;
	const sceneFeed = (): ChatPost[] => [
		post({
			scene_id: 7,
			system_code: 'scene.started',
			severity: 75,
			body: "Scene: alice's main character at The Mill",
		}),
		post({ scene_id: 7, author_id: 1, speaking_as_asset_id: 10, body: 'The wind picks up.' }),
		post({ scene_id: 7, author_id: 2, speaking_as_asset_id: 11, body: 'Mind the step.' }),
		post({ scene_id: 7, author_id: 2, body: 'nice weather huh' }),
	];
	function renderScene(posts: ChatPost[], peers: ScenePeerView[] = []) {
		return render(ChatPanel, {
			props: {
				gameID: 1,
				feed: feedOf(posts),
				players,
				currentPlayerID: 1,
				chatWindow: 1,
				typingLabel: '',
				plans: [],
				activeScene: liveScene,
				activeScenePeers: peers,
				assets: [mainCharacter, wren],
			},
		}).body;
	}

	// The stylesheets are read, not the DOM: server render has no computed style. The panel and the
	// parts it was split into hold the feed's and the picker's rules between them.
	const read = (file: string) => readFileSync(join(__dirname, file), 'utf8');
	const css = [
		...[
			'ChatPanel.svelte',
			'chat/ChatHeader.svelte',
			'chat/ChatMessage.svelte',
			'chat/LogEntry.svelte',
			'chat/FeedSpan.svelte',
			'chat/MessageEdit.svelte',
			'chat/SpeakerPicker.svelte',
			'chat/Composer.svelte',
		].map((file) => styleOf(read(file))),
		read('chat/timeChip.css'),
	].join('\n');
	const decl = (selector: string, prop: string) =>
		declarations(css).find((d) => d.selector === selector && d.prop === prop)?.value;

	// The tone alone paints nothing, and browser specs don't run on a PR: this reads the rules.
	it.each([
		['taken', 'var(--color-highlight)'],
		['broken', 'var(--color-danger)'],
		['leveraged', 'var(--color-leveraged)'],
	])("paints a log mark toned '%s' %s", (tone, colour) => {
		expect(decl(`.log .log-mark[data-tone='${tone}']`, 'color')).toBe(colour);
	});

	it("a peer's byline is its name in <AssetName> (italic), in the owner's full colour, with no muted cast", () => {
		const body = renderScene(sceneFeed());
		expect(body).toMatch(/class="message[^"]*\bin-character\b/);
		expect(body).toMatch(/<em class="asset-name"[^>]*>Lady Wren<\/em>/);
		expect(decl('.message.in-character .msg-author', 'color')).toBe('var(--player-color, var(--color-accent))');
		expect(decl('.message.in-character .msg-author', 'font-style')).toBeUndefined();
		expect(decl('.message.in-character .msg-author', 'font-variant')).toBeUndefined();
		expect(decl('.message.in-character .msg-author', 'letter-spacing')).toBeUndefined();
	});

	it('quiets table-talk inside a scene: a smaller tinted name, and words in secondary text', () => {
		const body = renderScene(sceneFeed());
		expect(body).toMatch(/class="message[^"]*\btable-talk\b/);
		expect(decl('.message.table-talk .msg-author', 'font-size')).toBe('var(--text-label)');
		expect(decl('.message.table-talk .msg-author', 'color')).toBe(
			'color-mix(in srgb, var(--player-color, var(--color-accent)) 35%, var(--color-text-faint))',
		);
		expect(decl('.message.table-talk .msg-body', 'font-size')).toBe('var(--text-small)');
		expect(decl('.message.table-talk .msg-body', 'color')).toBe('var(--color-text-secondary)');
	});

	it('leaves table-talk alone outside a scene: full colour and full size', () => {
		const body = renderChat([post({ author_id: 2, body: 'nice weather huh' })]);
		expect(body).not.toMatch(/class="[^"]*\btable-talk\b/);
		expect(body).not.toMatch(/class="[^"]*\bin-character\b/);
	});

	it('offers a player who plays nobody a "Speaking as" control when a peer is waiting to be claimed', () => {
		// otto (3) is not the focus player and plays no one: with nothing unclaimed he has only himself
		// to speak as, so no control; with Lady Wren unclaimed the control appears, to claim her from.
		const asOtto = (peers: ScenePeerView[]) =>
			render(ChatPanel, {
				props: {
					gameID: 1,
					feed: feedOf(sceneFeed()),
					players,
					currentPlayerID: 3,
					chatWindow: 1,
					typingLabel: '',
					plans: [],
					activeScene: liveScene,
					activeScenePeers: peers,
					assets: [mainCharacter, wren],
				},
			}).body;
		expect(asOtto([])).not.toContain('Speaking as');
		expect(asOtto([{ peer_asset_id: 11, controller_player_id: 2 }])).not.toContain('Speaking as');
		expect(asOtto([{ peer_asset_id: 11, controller_player_id: null }])).toContain('aria-label="Speaking as otto"');
	});

	it('labels the picker "Speaking as" for its name, with no visible label', () => {
		const body = renderScene(sceneFeed(), [{ peer_asset_id: 11, controller_player_id: 1 }]);
		// "Speaking as" lives in the accessible name only (the box starts on alice's first character).
		expect(body).toContain('aria-label="Speaking as alice\'s main character"');
		expect(body).not.toContain('persona-label');
		expect(body).not.toMatch(/>Speaking as</);
	});

	it('leaves the italics to <AssetName>, and the 55% cast is gone from the picker and the bylines', () => {
		expect(declarations(css).some((d) => d.prop === 'font-style')).toBe(false);
		expect(css).not.toContain('55%');
	});
});

describe("a scene's title card", () => {
	// A scene in the feed: the time over the place, the situation as the scene's first words, "With …",
	// then the posts; once it has ended and been read it folds to the line it was ended with
	// (DECISIONS, "Setting a scene"). Read from the render, as the chat shows it.
	const started = (data: Record<string, unknown>) =>
		post({
			scene_id: 7,
			system_code: 'scene.started',
			severity: 75,
			body: "Scene: alice's main character at The Mill, Days later",
			system_data: {
				scene_id: 7,
				kind: 'turn',
				focus_player_id: 1,
				location: 'The Mill',
				location_holding_id: 5,
				time_label: 'Days later',
				participants: ["alice's main character", 'Lady Wren'],
				...data,
			},
		});
	const ended = (data: Record<string, unknown> = {}) =>
		post({
			scene_id: 7,
			system_code: 'scene.ended',
			severity: 75,
			body: 'alice ends the scene',
			system_data: { row_number: 1, scene_id: 7, ...data },
		});
	const talk = () => post({ scene_id: 7, author_id: 2, body: 'Mind the step.' });
	const words = (html: string) => text(html, { trim: false });

	it('puts the time over the place in the header, then the situation, then who is with them', () => {
		const body = renderChat([started({ situation: 'Rain on the mill roof.' }), talk()]);
		expect(body).toMatch(/class="span-eyebrow[^"]*"[^>]*>Days later</);
		expect(body).toMatch(/class="span-place[^"]*"[^>]*>(?:<!--[\s\S]*?-->)*<em class="asset-name"[^>]*>The Mill</);
		const text = words(body);
		expect(text.indexOf('Days later')).toBeLessThan(text.indexOf('The Mill'));
		expect(text.indexOf('The Mill')).toBeLessThan(text.indexOf('Rain on the mill roof.'));
		expect(text.indexOf('Rain on the mill roof.')).toBeLessThan(text.indexOf('With'));
		expect(text.indexOf('With')).toBeLessThan(text.indexOf('Mind the step.'));
		expect(text).toContain("With alice's main character and Lady Wren");
	});

	it('says "Meanwhile" for a Simultaneous scene, as Play does, never "Simultaneous"', () => {
		const body = renderChat([started({ time_label: 'Simultaneous' }), talk()]);
		expect(body).toMatch(/class="span-eyebrow[^"]*"[^>]*>Meanwhile</);
		expect(body).not.toMatch(/class="span-eyebrow[^"]*"[^>]*>Simultaneous</);
	});

	it('draws a place the setter typed plain, and a holding as an asset: italics mean an asset', () => {
		const typed = renderChat([started({ location: 'The Orangery', location_holding_id: null }), talk()]);
		expect(typed).toMatch(/class="span-place[^"]*"[^>]*>(?:<!--[^>]*>)*The Orangery</);
		expect(typed).not.toMatch(/class="span-place[^"]*"[^>]*>(?:<!--[^>]*>)*<em/);
		// A scene from before the post said which it was keeps drawing the place plain.
		const old = renderChat([started({ location_holding_id: undefined }), talk()]);
		expect(old).not.toMatch(/class="span-place[^"]*"[^>]*>(?:<!--[^>]*>)*<em/);
	});

	it('draws the situation once: it is the opening of the scene, not a line of its own', () => {
		const body = renderChat([started({ situation: 'Rain on the mill roof.' }), talk()]);
		expect(body.split('Rain on the mill roof.').length - 1).toBe(1);
		expect(body).toMatch(/class="scene-opening[ "]/);
		expect(body).not.toContain('scene-prompt');
	});

	it('keeps the prompt of a scene that began before the situation existed, where it was drawn', () => {
		const body = renderChat([started({ prompt: 'Set a scene of your character learning something new.' }), talk()]);
		expect(body).toMatch(/class="scene-prompt[ "]/);
		expect(body).toContain('Set a scene of your character learning something new.');
		expect(body).not.toContain('scene-opening');
		// The same title card: time over place, and who is with them.
		expect(body).toMatch(/class="span-eyebrow[^"]*"[^>]*>Days later</);
		expect(words(body)).toContain('With');
	});

	it('draws a scene with neither as the title card and the cast, with no opening', () => {
		const body = renderChat([started({}), talk()]);
		expect(body).not.toContain('scene-opening');
		expect(body).not.toContain('scene-prompt');
		expect(body).toMatch(/class="span-eyebrow[^"]*"[^>]*>Days later</);
	});

	it('folds a finished scene to the line it was ended with, under its title card', () => {
		const posts = [started({ situation: 'Rain on the mill roof.' }), talk(), ended({ record_line: 'Ott goes home.' })];
		const body = renderChat(posts, { feed: { initialReadMarker: 999 } });
		expect(body).toMatch(/class="scene-summary[^"]*"[^>]*>Ott goes home\.</);
		// Folded: nothing of the scene's own words is drawn, only the header and its line.
		expect(body).toContain('aria-expanded="false"');
		expect(body).not.toContain('Rain on the mill roof.');
		expect(body).not.toContain('Mind the step.');
	});

	it('says how many messages the folded scene holds, beside its line (and nothing for none)', () => {
		const two = renderChat([started({}), talk(), talk(), ended({ record_line: 'Ott goes home.' })], {
			feed: { initialReadMarker: 999 },
		});
		expect(words(two)).toMatch(/Ott goes home\. · 2 messages/);
		const one = renderChat([started({}), talk(), ended({ record_line: 'Ott goes home.' })], {
			feed: { initialReadMarker: 999 },
		});
		expect(words(one)).toMatch(/Ott goes home\. · 1 message(?!s)/);
		const none = renderChat([started({}), ended({ record_line: 'Ott goes home.' })], {
			feed: { initialReadMarker: 999 },
		});
		expect(words(none)).not.toContain('message');
	});

	it('folds a scene that ended with no line as it always has: the cast under the header', () => {
		const posts = [started({ situation: 'Rain on the mill roof.' }), talk(), ended()];
		const body = renderChat(posts, { feed: { initialReadMarker: 999 } });
		expect(body).not.toContain('scene-summary');
		expect(body).toContain('aria-expanded="false"');
		expect(words(body)).toContain("With alice's main character and Lady Wren");
	});

	it('draws a line from the player as text, never as markup', () => {
		const posts = [started({}), ended({ record_line: '<b>Ott</b> goes home.' })];
		const body = renderChat(posts, { feed: { initialReadMarker: 999 } });
		expect(body).toContain('&lt;b>Ott&lt;/b> goes home.');
		expect(body).not.toContain('<b>Ott</b>');
	});

	it('wears the scene mark on a claim, like the rest of the scene', () => {
		const claim = post({
			scene_id: 7,
			system_code: 'scene.peer_claimed',
			severity: 50,
			body: '@@2|Wren@@ now plays **Lady Wren**',
		});
		const body = renderChat([started({}), claim]);
		expect(body).toContain('data-code="scene.peer_claimed"');
		expect(body).toMatch(/data-code="scene\.peer_claimed"[\s\S]*?<svg/);
	});
});

describe('the header', () => {
	it('holds the Hide edits switch and the Tones row, with no heading on a phone', () => {
		const body = renderChat([post({ author_id: 2, body: 'hi' })]);
		// The row is a › tap-row wearing the bare count: no "set", no chip.
		expect(body).toMatch(
			/class="tap-row tones-row[^"]*"[\s\S]*?tones-word[^"]*"><span class="tones-label[^"]*">Tones<[\s\S]*?tones-count[^"]*">0</,
		);
		expect(body).not.toContain('Tones · ');
		expect(body).toContain('role="switch"');
		expect(body).toContain('Hide edits');
		expect(body).not.toContain('Hide bookkeeping');
		// The switch is the left half, Tones the right.
		expect(body.indexOf('hide-edits-toggle')).toBeGreaterThan(-1);
		expect(body.indexOf('hide-edits-toggle')).toBeLessThan(body.indexOf('tap-row tones-row'));
		expect(body).not.toContain('pane-name');
	});

	// The Tones row wears the blue dot when a tone changed since the player had the
	// sheet open (ruled 2026-12-04). It sits on the label and says "changed", never
	// who or what.
	it('puts the new dot on the Tones label only while a tone is unseen', () => {
		const props = (tonesNew: boolean) => ({
			gameID: 1,
			feed: feedOf([post({ author_id: 2, body: 'hi' })]),
			players,
			currentPlayerID: 1,
			chatWindow: 1,
			typingLabel: '',
			tonesNew,
		});
		const lit = render(ChatPanel, { props: props(true) }).body;
		expect(lit).toMatch(
			/tones-label[^"]*">Tones(?:<!--[^>]*-->)*<span class="corner-mark[^"]*" data-tone="new" role="img" aria-label="Tones changed"><\/span>(?:<!--[^>]*-->)*<\/span>/,
		);
		const dark = render(ChatPanel, { props: props(false) }).body;
		expect(dark).not.toContain('corner-mark');
	});

	it('starts with the column name in columns', () => {
		const body = render(ChatPanel, {
			props: {
				gameID: 1,
				feed: feedOf([post({ author_id: 2, body: 'hi' })]),
				players,
				currentPlayerID: 1,
				chatWindow: 1,
				typingLabel: '',
				showName: true,
			},
		}).body;
		expect(body).toContain('pane-name');
		expect(body).toContain('Chat');
	});
});

describe('a span header with a long banner', () => {
	// A scene's banner is a whole phrase ("Scene: alice's main character at The Mill,
	// Days later"). Squeezed in a 375px row, the status once shrank to nothing and
	// "Live" was cut to "Liv". No layout in a render test, so this reads the
	// stylesheet: the title is the one thing that shrinks, the status never does.
	const css = styleOf(readFileSync(join(__dirname, 'chat/SpanHeader.svelte'), 'utf8'));
	const decl = (selector: string, prop: string) =>
		declarations(css).find((d) => d.selector === selector && d.prop === prop)?.value;

	it('lets the title shrink and wrap', () => {
		expect(decl('.span-title', 'min-width')).toBe('0');
		expect(decl('.span-title', 'overflow-wrap')).toBe('anywhere');
	});

	it('never lets the status shrink below its own words', () => {
		expect(decl('.span-status', 'flex')).toBe('1 0 auto');
		expect(decl('.span-status', 'min-width')).toBeUndefined();
	});

	it('shows Live in a scene header, and a caret only when it can fold', () => {
		const live = render(SpanHeader, {
			props: {
				family: 'scene',
				title: 'Scene at The Mill',
				status: { word: 'Live', tone: 'neutral' },
				expanded: true,
				locked: true,
			},
		}).body;
		expect(live).toContain('>Live<');
		expect(live).toContain('disabled');
		expect(live).not.toContain('row-mark');
		const open = render(SpanHeader, { props: { family: 'scene', title: 'Scene at The Mill', expanded: false } }).body;
		expect(open).toContain('row-mark');
		expect(open).not.toContain('disabled');
	});
});

// The poster's own post is drawn from a copy beside the list (ADR-010, lib/chat/chatFeed `holdOwnPost`).
describe('the poster’s own post, beside the list', () => {
	const words = (body: string) => post({ author_id: 1, body });

	it('is drawn in a chat that has no posts yet, in place of "No messages yet"', () => {
		const html = renderChat([], { feed: { ownPosts: [words('mine, the first of all')] } });
		expect(html).toContain('mine, the first of all');
		expect(html).not.toContain('No messages yet');
	});

	it('is drawn once, after the posts the list holds', () => {
		const first = words('already in the list');
		const copy = words('only a copy');
		const html = renderChat([first], { feed: { ownPosts: [copy] } });
		expect(html.split('only a copy')).toHaveLength(2);
		expect(html.indexOf('already in the list')).toBeLessThan(html.indexOf('only a copy'));
	});

	it('has no "⋯" while it is only a copy, and has it once the list holds it', () => {
		const copy = words('a copy');
		expect(renderChat([], { feed: { ownPosts: [copy] } })).not.toContain('Message actions');
		const html = renderChat([copy]);
		expect(html).toContain('Message actions');
	});

	it('is not drawn twice when the list holds it too', () => {
		const same = words('in both');
		const html = renderChat([same], { feed: { ownPosts: [same] } });
		expect(html.split('in both')).toHaveLength(2);
	});

	it('is drawn above the message box, not in the feed, while the reader is in history', () => {
		const html = renderChat([words('an old one')], { feed: { mode: 'history', ownPosts: [words('a copy')] } });
		const box = html.indexOf('class="above-box');
		expect(box).toBeGreaterThan(-1);
		expect(html.indexOf('a copy')).toBeGreaterThan(box);
		expect(html.split('a copy')).toHaveLength(2);
	});
});

describe("a join line's mark", () => {
	// The joiner's own shape in their colour (owner, 2026-12-24), read from the roster as
	// it is now, so a line written long ago follows a player's look today.
	const join = (playerID: number) =>
		post({
			system_code: 'lobby.joined',
			system_data: { player_id: playerID },
			severity: 50,
			body: 'Wren joined the table',
		});
	const slotOf = (body: string) => body.match(/data-code="lobby\.joined"[\s\S]*?<span class="log-body/)?.[0] ?? '';

	it('wears the shape of the player who joined, in their colour', () => {
		const slot = slotOf(renderChat([join(2)]));
		expect(slot).toContain('data-shape="triangle"');
		expect(slot).toContain('fill="#8AD00B"');
		expect(slot).not.toContain('viewBox="0 0 24 24"'); // no LogMark beside it
	});

	it('leaves the slot empty for a player the roster lacks', () => {
		const slot = slotOf(renderChat([join(99)]));
		expect(slot).toContain('log-mark');
		expect(slot).not.toContain('<svg');
	});
});

describe('a Prologue claim', () => {
	// The claim's words are Wren's (seat 2): a law, the asset it gave and the note on it.
	const claim = () => {
		const line = (code: string, body: string, data: unknown) =>
			post({ system_code: code, system_data: data, severity: 50, body, created_at: iso(5) });
		return [
			line(
				'asset.created',
				'@@2|Wren@@ claimed Popular Law and created the resource **The petition** with marginalia: \u2063“Two names are dead”\u2064',
				{ tile_id: 'popular_law', asset_id: 4, creator_id: 2 },
			),
			line('law.enacted', '@@2|Wren@@ enacted a law: \u2063“No tax on bread”\u2064', { law_id: 1 }),
		];
	};

	it('is one shut row, with nothing of its lines drawn, that says what a screen reader needs', () => {
		const body = renderChat(claim());
		expect(body).toContain('aria-label="Wren claimed Popular Law: 1 made"');
		expect(body).toContain('aria-expanded="false"');
		expect(body).toContain('data-code="asset.created"');
		expect(body).toContain('data-kind="caret"');
		for (const inner of ['The petition', 'Two names are dead', 'No tax on bread', 'data-code="law.enacted"']) {
			expect(text(body)).not.toContain(inner);
			expect(body).not.toContain(inner);
		}
		// No blue dot, whatever is unread, and no time on the row.
		expect(body).not.toContain('new in this span');
		expect(body).not.toContain('time-chip');
	});

	// What a jump, the reader's held place and the read marker find the claim by: its lines
	// aren't drawn while it is shut.
	it('puts the first post’s id on the row', () => {
		const posts = claim();
		const row = renderChat(posts).match(/<button[^>]*claim-row[^>]*>/)![0];
		expect(row).toContain(`data-post-id="${posts[0].id}"`);
	});

	it('draws a claim that a slice of history ends on as its lines, since it may go on', () => {
		const body = renderChat(claim(), { feed: { mode: 'history', hasMoreAfter: true } });
		expect(body).not.toContain('claim-row');
		expect(text(body)).toContain('No tax on bread');
	});

	// A claim keeps its own colours (the take blue by the claim's rules, words and all): the log's
	// mark tones (owner, 2026-12-31) are the ordinary log line's alone. Drawn open, which the
	// panel does on a press.
	it('gives a take inside a claim no tone of its own', () => {
		const take = post({
			system_code: 'asset.taken',
			system_data: { asset_id: 9, new_owner_id: 2, old_owner_id: 1 },
			severity: 50,
			body: '@@2|Wren@@ took **The seal** from @@1|alice@@',
			created_at: iso(5),
		});
		const posts = [...claim(), take];
		const body = render(LogEntry, {
			props: {
				item: { kind: 'claim-group', key: 'claim', posts, afterClaim: false },
				players,
				assets: [],
				plans: [],
				currentPlayerID: 1,
				renderBody: (p: ChatPost) => p.body,
				revealedTimeID: null,
				toggleTimeReveal: () => {},
				openClaims: { has: () => true },
				toggleClaim: () => {},
			},
		}).body;
		expect(body).toMatch(/class="[^"]*claim-line[^"]*from-taken/);
		expect(body).not.toContain('data-tone');
	});
});
