import { describe, expect, it, vi } from 'vitest';
import { render } from 'svelte/server';
import type { Asset, ChatPost, Player, Scene, ScenePeerView } from '#lib/api/index.js';
import ChatPanel from './ChatPanel.svelte';
import MentionMenu from './chat/MentionMenu.svelte';
import type { MentionLayer, MentionOption } from '#lib/chat/chatMentions.js';
import MentionedText from './chat/MentionedText.svelte';

vi.mock('#lib/api/index.js', async (importOriginal) => ({
	...(await importOriginal<typeof import('#lib/api/index.js')>()),
	updateReadMarker: vi.fn(async () => ({ last_read_post_id: 0 })),
}));

/*
 * Pings and a peer's Says / Does, as the feed and the @ list draw them (server
 * render: structure and text, not layout; the 375px screenshots are the look).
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
const players = [player(1, 'Ash'), player(2, 'Wren'), player(3, 'otto')];
const bram = {
	id: 20,
	game_id: 1,
	owner_id: 3,
	asset_type: 'peer',
	name: 'Lord Bram',
	is_main_character: false,
	is_destroyed: false,
	marginalia: [],
} as unknown as Asset;
const assets = [bram];
const scene = { id: 1, game_id: 1, kind: 'turn', focus_player_id: 1, plan_id: null } as unknown as Scene;
const peers: ScenePeerView[] = [{ peer_asset_id: 20, controller_player_id: 3 }];

let nextID = 1;
const post = (over: Partial<ChatPost>): ChatPost => ({
	id: nextID++,
	game_id: 1,
	row_number: null,
	plan_id: null,
	scene_id: 1,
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

// Svelte's server render leaves comment markers between blocks; they say nothing here.
const bare = (html: string) => html.replace(/<!--[\s\S]*?-->/g, '');

function renderFeed(posts: ChatPost[], currentPlayerID: number) {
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
				currentPlayerID,
				chatWindow: 1,
				typingLabel: '',
				plans: [],
				assets,
				activeScene: scene,
				activeScenePeers: peers,
			},
		}).body,
	);
}

describe('mention tokens in a rendered body', () => {
	const r = (body: string) => bare(render(MentionedText, { props: { body, players, assets } }).body);

	it("draws a player's token as @name in their colour", () => {
		const html = r('hello <@p:2>!');
		expect(html).toContain('@Wren');
		expect(html).toContain('player-name');
		expect(html).not.toContain('&lt;@p:2&gt;');
	});

	it("draws a peer's token as an italic @Peer in its owner's colour, from the current name", () => {
		const html = r('<@a:20> stirs');
		expect(html).toContain('<em class="asset-name">@Lord Bram</em>');
		expect(html).toMatch(/mention-peer[^>]*style="color:\s*#/i);
	});

	it('draws a named asset as its name alone: no "@", no "#", no owner’s colour', () => {
		const html = r('by #<@a:20>, not #<@a:99>');
		expect(html).toContain('<em class="asset-name">Lord Bram</em>');
		expect(html).not.toMatch(/mention-peer|@|#|&lt;/);
		expect(html).toMatch(/mention-unknown[^>]*>unknown</);
	});

	it('draws an id nobody here knows as faint @unknown', () => {
		expect(r('<@p:99>')).toContain('mention-unknown');
		expect(r('<@a:99>')).toContain('@unknown');
	});

	it('leaves any other <@…> text literal, escaped', () => {
		const html = r('<@x:1> and <@p:>');
		expect(html).toContain('&lt;@x:1>');
		expect(html).toContain('&lt;@p:>');
	});

	it('never turns hostile text into markup', () => {
		const html = r('<@p:1><script>alert(1)</script><img src=x onerror=y>');
		expect(html).not.toContain('<script');
		expect(html).not.toContain('<img');
		expect(html).toContain('&lt;script>');
	});
});

describe('a post that mentions you', () => {
	const pinged = post({ author_id: 1, body: 'over to you, <@p:2>', mentioned_player_ids: [2] });

	it('is marked for the pinged player: raised ground, red dot, "mentions you"', () => {
		const html = renderFeed([pinged], 2);
		expect(html).toContain('mentions-me');
		expect(html).toContain('mentions you');
		expect(html).toContain('mention-dot');
	});

	it('is not marked for anyone else, nor for the author', () => {
		expect(renderFeed([pinged], 3)).not.toContain('mentions you');
		expect(renderFeed([pinged], 1)).not.toContain('mentions you');
	});

	it('stays marked after it is read: the mark is not the unread state', () => {
		// lastReadPostID is past every post in renderFeed.
		expect(renderFeed([pinged], 2)).toContain('mentions you');
	});

	it('shows the token as the name, not as text', () => {
		const html = renderFeed([pinged], 2);
		expect(html).toContain('@Wren');
		expect(html).not.toContain('&lt;@p:2&gt;');
	});
});

describe("a peer's post says or does", () => {
	const says = post({ author_id: 3, speaking_as_asset_id: 20, voice: 'says', body: 'Well met.' });
	const does = post({ author_id: 3, speaking_as_asset_id: 20, voice: 'does', body: 'bows low.' });
	const plain = post({ author_id: 3, speaking_as_asset_id: 20, voice: null, body: 'Well met.' });

	it('Says: the name above and the words in curly quotes', () => {
		const html = renderFeed([says], 2);
		expect(html).toContain('msg-byline');
		expect(html).toContain('Lord Bram');
		expect(html).toContain('“');
		expect(html).toContain('Well met.');
		expect(html).toContain('”');
	});

	it('Says adds no quotes when the words have their own', () => {
		const own = post({ author_id: 3, speaking_as_asset_id: 20, voice: 'says', body: '"Well met."' });
		const html = renderFeed([own], 2);
		expect(html).not.toContain('“');
		expect(html).toContain('"Well met."');
	});

	it('Does: one paragraph, the italic name running into the words, no byline', () => {
		const html = renderFeed([does], 2);
		expect(html).toContain('msg-does');
		expect(html).toMatch(/msg-does[^>]*>.*<em class="asset-name">Lord Bram<\/em><\/span> bows low\./s);
		expect(html).not.toContain('msg-byline');
		expect(html).not.toContain('“');
	});

	it('no voice renders as a plain in-character post, as before', () => {
		const html = renderFeed([plain], 2);
		expect(html).toContain('in-character');
		expect(html).not.toContain('msg-does');
		expect(html).not.toContain('“');
		expect(html).toContain('Well met.');
	});

	it('a voice on table-talk is ignored', () => {
		const talk = post({ author_id: 3, voice: 'says', body: 'brb' });
		expect(renderFeed([talk], 2)).not.toContain('“');
	});

	it('keeps the (player) tag on a borrowed peer', () => {
		const borrowed = post({ author_id: 2, speaking_as_asset_id: 20, voice: 'says', body: 'Hm.' });
		expect(renderFeed([borrowed], 1)).toContain('(Wren)');
		const borrowedDoes = post({ author_id: 2, speaking_as_asset_id: 20, voice: 'does', body: 'frowns.' });
		expect(renderFeed([borrowedDoes], 1)).toContain('(Wren)');
	});

	it('a Does can ping too: the mark takes its own line', () => {
		const html = renderFeed([post({ ...does, mentioned_player_ids: [2] })], 2);
		expect(html).toContain('mentions you');
		expect(html).toContain('mention-line');
	});
});

describe('the list over the box', () => {
	const row = (over: Partial<MentionOption>): MentionOption => ({
		kind: 'peer',
		id: 20,
		name: 'Lord Bram',
		ownerID: 3,
		disabled: false,
		...over,
	});
	const menu = (layer: Partial<MentionLayer>) => {
		const groups = layer.groups ?? [];
		return bare(
			render(MentionMenu, {
				props: {
					id: 'm',
					query: '',
					activeIndex: 0,
					players,
					onPick: () => {},
					onTab: () => {},
					layer: {
						tab: 'ping',
						tabs: { ping: 'Ping a peer', name: 'Name an asset' },
						heading: 'Peers in this scene',
						empty: null,
						options: groups.flatMap((g) => g.options),
						...layer,
						groups,
					},
				},
			}).body,
		);
	};

	it('has two tabs outside the listbox and the tab order, and no heading', () => {
		const html = menu({});
		expect(html.indexOf('role="tablist"')).toBeLessThan(html.indexOf('role="listbox"'));
		expect(html).toContain('Ping a peer');
		expect(html).toContain('Name an asset');
		expect((html.match(/tabindex="-1"/g) ?? []).length).toBe(2);
		// The ping tab is the open one.
		expect(html.match(/role="tab"[^>]*aria-selected="(true|false)"/g)?.map((t) => t.endsWith('"true"'))).toEqual([
			true,
			false,
		]);
		expect(html).not.toContain('Peers in this scene');
	});

	it('before any asset exists keeps its heading and has no tabs', () => {
		const html = menu({ tabs: null });
		expect(html).not.toContain('role="tab"');
		expect(html).toContain('Peers in this scene');
	});

	it('shows a peer in italics and greys out one nobody speaks for, saying why', () => {
		const html = menu({
			groups: [{ heading: null, options: [row({}), row({ id: 21, name: 'Lady Wren', disabled: true })] }],
		});
		expect((html.match(/role="option"/g) ?? []).length).toBe(2);
		expect(html).toContain('aria-selected="true"');
		expect(html).toContain('<em class="asset-name">Lord Bram</em>');
		expect(html).toContain('aria-disabled="true"');
		expect(html).toContain('unclaimed: nobody speaks for them');
	});

	it('groups assets under headings that are never options, and marks a destroyed one', () => {
		const html = menu({
			tab: 'name',
			groups: [
				{ heading: 'Yours', options: [row({ kind: 'named', assetType: 'holding', name: 'The Mill' })] },
				{
					heading: 'otto’s',
					options: [row({ id: 2, kind: 'named', assetType: 'artifact', name: 'Barn', destroyed: true })],
				},
			],
		});
		expect((html.match(/role="group"/g) ?? []).length).toBe(2);
		expect((html.match(/role="option"/g) ?? []).length).toBe(2);
		expect(html).toContain('aria-labelledby="m-group-1"');
		expect(html).toMatch(/>destroyed<\/span>/);
		expect(html).toContain('<em class="asset-name">The Mill</em>');
		expect(html).toContain('aria-label="Name an asset"');
	});

	it('says when the open tab has nothing', () => {
		const html = menu({ empty: 'No player by that name' });
		expect(html).toContain('No player by that name');
		expect(html).not.toContain('role="option"');
	});
});

/*
 * A run of messages from one speaker (DECISIONS "Chat and the action log",
 * 2026-12-07): a later message drops its byline, and what the byline carried
 * moves onto the message itself.
 */
describe('a run of messages from one speaker (2026-12-07)', () => {
	const T = Date.parse('2026-07-01T10:00:00.000Z');
	const at = (minutes: number) => new Date(T + minutes * 60_000).toISOString();
	// The one message's own markup: from its element's opening tag (its classes
	// included) to the next message's.
	const segment = (html: string, id: number) => {
		const idAt = html.indexOf(`data-post-id="${id}"`);
		expect(idAt).toBeGreaterThan(-1);
		const start = html.lastIndexOf('<div class="message', idAt);
		const next = html.indexOf('<div class="message', start + 1);
		return next === -1 ? html.slice(start) : html.slice(start, next);
	};

	it('a continuing Says has no byline, keeps its name for a screen reader, and keeps its time', () => {
		const first = post({
			author_id: 3,
			speaking_as_asset_id: 20,
			voice: 'says',
			body: 'Well met.',
			scene_id: null,
			created_at: at(0),
		});
		const next = post({
			author_id: 3,
			speaking_as_asset_id: 20,
			voice: 'says',
			body: 'Second line.',
			scene_id: null,
			created_at: at(1),
		});
		const html = renderFeed([first, next], 2);

		expect(segment(html, first.id)).toContain('msg-byline');
		const later = segment(html, next.id);
		expect(later).not.toContain('msg-byline');
		expect(later).toContain('continues-speaker');
		expect(later).toMatch(/class="sr-only[^"]*">Lord Bram:</);
		expect(later).toContain('“Second line.”');
		expect(later).toContain('msg-time');
	});

	it('a continuing message from a borrowed peer keeps the (player) tag in its hidden name', () => {
		const first = post({
			author_id: 2,
			speaking_as_asset_id: 20,
			voice: 'says',
			body: 'Hm.',
			scene_id: null,
			created_at: at(0),
		});
		const next = post({
			author_id: 2,
			speaking_as_asset_id: 20,
			voice: 'says',
			body: 'Still hm.',
			scene_id: null,
			created_at: at(1),
		});
		const later = segment(renderFeed([first, next], 1), next.id);
		expect(later).not.toContain('msg-byline');
		expect(later).toMatch(/class="sr-only[^"]*">Lord Bram \(Wren\):</);
	});

	it('"mentions you" takes its own line above the words, not a byline', () => {
		const first = post({
			author_id: 3,
			speaking_as_asset_id: 20,
			voice: 'says',
			body: 'Well met.',
			scene_id: null,
			created_at: at(0),
		});
		const next = post({
			author_id: 3,
			speaking_as_asset_id: 20,
			voice: 'says',
			body: 'over to you, <@p:2>',
			scene_id: null,
			created_at: at(1),
			mentioned_player_ids: [2],
		});
		const later = segment(renderFeed([first, next], 2), next.id);
		expect(later).toContain('mentions-me');
		expect(later).toContain('mentions you');
		expect(later).not.toContain('msg-author');
		// The mark is on its own line: it comes before the words, and no name sits beside it.
		expect(later.indexOf('mentions you')).toBeLessThan(later.indexOf('msg-body'));
		expect(later.indexOf('mentions you')).toBeLessThan(later.indexOf('over to you'));
	});

	it('a different speaker, or the same peer after a long pause, keeps its byline', () => {
		const first = post({
			author_id: 3,
			speaking_as_asset_id: 20,
			voice: 'says',
			body: 'Well met.',
			scene_id: null,
			created_at: at(0),
		});
		const otherAuthor = post({
			author_id: 2,
			speaking_as_asset_id: null,
			body: 'Hello.',
			scene_id: null,
			created_at: at(1),
		});
		const html = renderFeed([first, otherAuthor], 1);
		expect(segment(html, otherAuthor.id)).toContain('msg-byline');

		const late = post({
			author_id: 3,
			speaking_as_asset_id: 20,
			voice: 'says',
			body: 'Later.',
			scene_id: null,
			created_at: at(16),
		});
		expect(segment(renderFeed([first, late], 1), late.id)).toContain('msg-byline');
	});

	it('a continuing Does keeps its name inline, as the start of its sentence', () => {
		const first = post({
			author_id: 3,
			speaking_as_asset_id: 20,
			voice: 'says',
			body: 'Well met.',
			scene_id: null,
			created_at: at(0),
		});
		const does = post({
			author_id: 3,
			speaking_as_asset_id: 20,
			voice: 'does',
			body: 'bows low.',
			scene_id: null,
			created_at: at(1),
		});
		const later = segment(renderFeed([first, does], 2), does.id);
		expect(later).toContain('msg-does');
		expect(later).toContain('continues-speaker');
		expect(later).toContain('<em class="asset-name">Lord Bram</em>');
		expect(later).not.toContain('msg-byline');
	});
});
