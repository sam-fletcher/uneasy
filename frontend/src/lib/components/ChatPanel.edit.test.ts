import { describe, expect, it, vi } from 'vitest';
import { render } from 'svelte/server';
import type { Asset, ChatPost, Player } from '#lib/api/index.js';
import ChatPanel from './ChatPanel.svelte';

vi.mock('#lib/api/index.js', async (importOriginal) => ({
	...(await importOriginal<typeof import('#lib/api/index.js')>()),
	updateReadMarker: vi.fn(async () => ({ last_read_post_id: 0 })),
}));

/*
 * What the feed draws for an edited message and for the way into a message's
 * sheet (server render: structure and text; the 375px screenshots are the look).
 */

const player = (id: number, name: string): Player =>
	({
		id,
		game_id: 1,
		account_id: id,
		display_name: name,
		is_facilitator: id === 1,
		token_color: null,
		seat_order: id,
	}) as Player;
const players = [player(1, 'Ash'), player(2, 'Wren')];
const bram = {
	id: 20,
	game_id: 1,
	owner_id: 2,
	asset_type: 'peer',
	name: 'Lord Bram',
	is_main_character: false,
	is_destroyed: false,
	marginalia: [],
} as unknown as Asset;

let nextID = 1;
const post = (over: Partial<ChatPost>): ChatPost => ({
	id: nextID++,
	game_id: 1,
	row_number: null,
	plan_id: null,
	scene_id: null,
	author_id: 1,
	body: 'x',
	created_at: new Date().toISOString(),
	severity: 0,
	system_code: null,
	system_data: null,
	speaking_as_asset_id: null,
	voice: null,
	mentioned_player_ids: [],
	...over,
});
const bare = (html: string) => html.replace(/<!--[\s\S]*?-->/g, '');

function renderFeed(posts: ChatPost[]) {
	return bare(
		render(ChatPanel, {
			props: {
				gameID: 1,
				feed: {
					gameID: 1,
					posts,
					mode: 'live',
					hasMoreBefore: false,
					hasMoreAfter: false,
					lastReadPostID: 999,
					initialReadMarker: 999,
					loadingOlder: false,
					syncedAt: null,
					syncedTo: null,
					ownPosts: [],
				},
				players,
				currentPlayerID: 1,
				chatWindow: 1,
				typingLabel: '',
				plans: [],
				assets: [bram],
			},
		}).body,
	);
}

describe('"(edited)"', () => {
	it('follows the words of a post with edited_at, for any author', () => {
		const html = renderFeed([
			post({ body: 'mine, mended', edited_at: '2026-12-05T10:00:00Z' }),
			post({ body: 'theirs, mended', author_id: 2, edited_at: '2026-12-05T10:01:00Z' }),
		]);
		expect(html.match(/\(edited\)/g)).toHaveLength(2);
		expect(html).toMatch(/mine, mended[\s\S]*?\(edited\)/);
	});

	it('is absent from a post that was never edited, or whose edited_at is null', () => {
		const html = renderFeed([post({ body: 'plain' }), post({ body: 'also plain', edited_at: null })]);
		expect(html).not.toContain('(edited)');
	});

	it("comes after a Says' closing quote and in a Does paragraph", () => {
		const says = renderFeed([
			post({ body: 'Well met', speaking_as_asset_id: 20, voice: 'says', edited_at: '2026-12-05T10:00:00Z' }),
		]);
		expect(says).toMatch(/“[\s\S]*Well met[\s\S]*”[\s\S]*\(edited\)/);
		const does = renderFeed([
			post({ body: 'bows low.', speaking_as_asset_id: 20, voice: 'does', edited_at: '2026-12-05T10:00:00Z' }),
		]);
		expect(does).toMatch(/msg-does[\s\S]*bows low\.[\s\S]*\(edited\)/);
	});
});

describe("the way into a message's sheet", () => {
	it('is a labelled "⋯" button on every player message, yours and not', () => {
		const html = renderFeed([post({ body: 'a' }), post({ body: 'b', author_id: 2 })]);
		expect(html.match(/aria-label="Message actions"/g)).toHaveLength(2);
	});

	it('is not on a system line', () => {
		const html = renderFeed([
			post({ body: 'The scene began', author_id: null, system_code: 'scene.started', severity: 75 }),
		]);
		expect(html).not.toContain('Message actions');
	});
});

describe('a deleted message', () => {
	const gone = { body: '', deleted_at: '2026-12-23T10:00:00Z', edited_at: '2026-12-23T10:00:00Z' };

	it("is one line with its author's name, the same for them and for everyone else", () => {
		const html = renderFeed([post({ ...gone, author_id: 2 }), post({ ...gone, author_id: 1 })]);
		const text = html.replace(/<!--[\s\S]*?-->|<[^>]*>/g, '');
		expect(text).toContain('Wren deleted a message');
		expect(text).toContain('Ash deleted a message');
		// A name keeps its colour in faint text (docs/style/inline-text.md).
		expect(html.match(/class="player-name[^"]*"/g)).toHaveLength(2);
	});

	it('has no byline, no "(edited)", no time and no way into a sheet', () => {
		const html = renderFeed([post({ ...gone, author_id: 2 })]);
		expect(html).not.toContain('(edited)');
		expect(html).not.toContain('msg-byline');
		expect(html).not.toContain('msg-time');
		expect(html).not.toContain('Message actions');
	});
});
