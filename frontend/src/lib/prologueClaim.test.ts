// A Prologue claim in the chat: which posts group into one row, and what it says. The posts here
// are shaped as the server writes them (handler/system_posts.go), taken from a seeded game.

import { describe, it, expect } from 'vitest';
import type { ChatPost } from '#lib/api/index.js';
import { buildFeedItems, rowPostID, type ClaimGroupItem, type FeedItem } from './chatFeed';
import {
	claimCounts,
	claimLineWords,
	claimNoteWords,
	claimRowLabel,
	orphanClaimLines,
	readClaim,
} from './prologueClaim';

const AT = '2026-12-27T11:37:45.189843-05:00';
const LATER = '2026-12-27T15:16:15.189843-05:00';
const q = (words: string) => `\u2063“${words}”\u2064`;
const player = (id: number, name: string) => `@@${id}|${name}@@`;
const bob = player(2, 'bob');

function post(id: number, code: string | null, body: string, data: unknown, over: Partial<ChatPost> = {}): ChatPost {
	return {
		id,
		game_id: 1,
		row_number: null,
		plan_id: null,
		scene_id: null,
		author_id: null,
		body,
		created_at: AT,
		severity: 50,
		system_code: code,
		system_data: data,
		speaking_as_asset_id: null,
		...over,
	};
}

// ── The lines, as the server writes them ─────────────────────────────────────
const claimed = (id: number, tile: string, tileID: string, type: string, asset: number, name: string, note: string) =>
	post(id, 'asset.created', `${bob} claimed ${tile} and created the ${type} **${name}** with marginalia: ${q(note)}`, {
		tile_id: tileID,
		asset_id: asset,
		creator_id: 2,
	});
const created = (id: number, asset: number, name: string) =>
	post(id, 'asset.created', `${bob} created the peer **${name}**`, { asset_id: asset, creator_id: 2 });
const took = (id: number, asset: number, name: string, from = player(3, 'carol')) =>
	post(id, 'asset.taken', `${bob} took **${name}** from ${from}`, {
		asset_id: asset,
		new_owner_id: 2,
		old_owner_id: 3,
	});
const noted = (id: number, asset: number, name: string, note: string) =>
	post(id, 'marginalia.added', `${bob} added marginalia ${q(note)} to **${name}**`, { asset_id: asset });
const law = (id: number, text: string) => post(id, 'law.enacted', `${bob} enacted a law: ${q(text)}`, { law_id: 1 });
const rumor = (id: number, text: string) =>
	post(id, 'rumor.created', `${bob} spread a rumor: ${q(text)}`, { rumor_id: 1 });
const noAsset = (id: number, data: unknown = { points: 16, tile_id: 'capital' }) =>
	post(id, 'prologue.slot_any', `${bob} gained no other asset, and 16 on every track`, data);
const roundEnded = (id: number) =>
	post(id, 'prologue.round_ended', `**Sir Oswin Vale** serves ${bob} in Power.`, { round: 1 }, { severity: 75 });
const roundStarted = (id: number) => post(id, 'prologue.round_started', 'Round 2', { round: 2 }, { severity: 100 });

// bob's claim of The General: a note on his main character, the tile's asset, two takes.
const general = () => [
	claimed(10, 'The General', 'general', 'artifact', 30, 'The broken standard', 'Carried home'),
	noted(11, 5, 'Master Finch', 'Won the war and lost the peace'),
	took(12, 17, 'The rose garden'),
	noted(13, 17, 'The rose garden', 'My soldiers are quartered there'),
	took(14, 18, 'The customs house', player(5, 'erin')),
	noted(15, 18, 'The customs house', 'Requisitioned'),
];

const feed = (posts: ChatPost[], unreadAfterID = 1000) =>
	buildFeedItems(posts, { unreadAfterID, currentPlayerID: 1 }).filter((i) => i.kind !== 'day-divider');
const claimRows = (items: FeedItem[]) => items.filter((i): i is ClaimGroupItem => i.kind === 'claim-group');
const ids = (i: FeedItem) =>
	i.kind === 'claim-group' ? i.posts.map((p) => p.id) : i.kind === 'post' ? [i.post.id] : [];
const shape = (items: FeedItem[]) => items.map((i) => `${i.kind}:${ids(i).join()}`);
/** Each opened line as "from: words", with its notes' words. */
const lines = (posts: ChatPost[]) =>
	readClaim(posts).lines.map((l) => {
		if (l.kind === 'other') return `other:${l.post.id}`;
		const words = l.body.replace(/[\u2063\u2064]/g, '"');
		if (l.kind === 'words') return `${l.family}: ${words}`;
		if (l.kind === 'no-asset') return `none: ${words}`;
		return [`${l.from}: ${words}`, ...l.notes.map((n) => n.body.replace(/[\u2063\u2064]/g, '"'))].join(' | ');
	});

describe('the claim group in the feed', () => {
	it('is one item, its lines inside, from the line that names the tile', () => {
		expect(shape(feed(general()))).toEqual(['claim-group:10,11,12,13,14,15']);
	});

	it('leaves a claim from before the tile was recorded as its lines', () => {
		const old = [
			post(10, 'asset.created', `${bob} created the artifact **The broken standard**`, { asset_id: 30 }),
			noted(11, 5, 'Master Finch', 'Won the war'),
		];
		expect(shape(feed(old))).toEqual(['post:10', 'post:11']);
	});

	it('draws a window that starts mid-claim as lines, then folds them once the first line loads', () => {
		const posts = general();
		expect(shape(feed(posts.slice(2)))).toEqual(['post:12', 'post:13', 'post:14', 'post:15']);
		expect([...orphanClaimLines(posts.slice(2))]).toEqual([12, 13, 14, 15]);
		expect([...orphanClaimLines(posts)]).toEqual([]);
		expect(shape(feed(posts))).toEqual(['claim-group:10,11,12,13,14,15']);
	});

	it('counts a slot with no asset among a claim’s lines at the start of a window', () => {
		const posts = [...general(), noAsset(16)];
		expect([...orphanClaimLines(posts.slice(4))]).toEqual([14, 15, 16]);
	});

	it('draws a claim that ends a window which stops short as lines, until a post shows it whole', () => {
		const slice = (posts: ChatPost[]) =>
			shape(
				buildFeedItems(posts, { unreadAfterID: 1000, currentPlayerID: 1, moreAfter: true }).filter(
					(i) => i.kind !== 'day-divider',
				),
			);
		expect(slice(general().slice(0, 3))).toEqual(['post:10', 'post:11', 'post:12']);
		expect(slice([...general(), roundStarted(20)])).toEqual(['claim-group:10,11,12,13,14,15', 'post:20']);
		expect(shape(feed(general().slice(0, 3)))).toEqual(['claim-group:10,11,12']);
	});

	it('starts a new claim at a new tile, even at the same instant, and says the rows touch', () => {
		const posts = [
			claimed(10, 'Popular Law', 'popular_law', 'resource', 30, 'A petition', 'Two names are dead'),
			law(11, 'No tax on bread'),
			noAsset(12),
			claimed(13, 'Underground', 'underground', 'holding', 31, 'The cistern', 'Every word'),
		];
		const items = feed(posts);
		expect(shape(items)).toEqual(['claim-group:10,11,12', 'claim-group:13']);
		expect(claimRows(items).map((r) => r.afterClaim)).toEqual([false, true]);
	});

	it('leaves the round lines of the claim that ends a round outside', () => {
		const posts = [...general(), roundEnded(16), roundStarted(17)];
		expect(shape(feed(posts))).toEqual(['claim-group:10,11,12,13,14,15', 'post:16', 'post:17']);
	});

	it('never takes an unsent message in, at the same time as it may be', () => {
		const unsent = post(-1, null, 'Of course you did.', null, { author_id: 1 });
		expect(shape(feed([...general(), unsent]))).toEqual(['claim-group:10,11,12,13,14,15', 'post:-1']);
	});

	it('stops at a line written at another time', () => {
		const late = noted(16, 30, 'The broken standard', 'Added later');
		late.created_at = LATER;
		expect(shape(feed([...general(), late]))).toEqual(['claim-group:10,11,12,13,14,15', 'post:16']);
	});

	// The posts arrive one at a time over the socket, in order: the row is there from the first, and
	// no line of it is ever loose while the rest are on their way. Its counts grow to the final ones.
	it('is one row from the first line, as a claim arrives line by line', () => {
		const posts = general();
		const seen = posts.map((_, i) => {
			const items = feed(posts.slice(0, i + 1));
			expect(shape(items)).toEqual([`claim-group:${posts.slice(0, i + 1).map((p) => p.id)}`]);
			return claimCounts(readClaim(claimRows(items)[0].posts));
		});
		expect(seen).toEqual([
			'1 made',
			'1 made',
			'1 made, 1 taken',
			'1 made, 1 taken',
			'1 made, 2 taken',
			'1 made, 2 taken',
		]);
	});

	it('puts the unread divider above a claim, never inside it', () => {
		const next = claimed(16, 'Underground', 'underground', 'holding', 31, 'The cistern', 'Every word');
		next.created_at = LATER;
		const items = feed([...general(), next], 12);
		expect(shape(items)).toEqual(['unread-divider:', 'claim-group:10,11,12,13,14,15', 'claim-group:16']);
	});

	it('knows which row stands for a post inside a claim', () => {
		const items = feed([...general(), roundStarted(16)]);
		expect(rowPostID(items, 14)).toBe(10);
		expect(rowPostID(items, 10)).toBe(10);
		expect(rowPostID(items, 16)).toBe(16);
		expect(rowPostID(items, 99)).toBe(99);
	});
});

describe('what a claim says', () => {
	const tile = (tileID: string, type: string, ...rest: ChatPost[]) => [
		claimed(10, 'Some Tile', tileID, type, 30, 'The thing', 'A note'),
		...rest,
	];

	it.each([
		['a title', tile('general', 'artifact', noted(11, 5, 'Master Finch', 'Title note')), 'marginalia', '1 made'],
		['Hailing From', tile('capital', 'holding', created(11, 31, 'Mother Ysolde')), 'place', '2 made'],
		['a law', tile('popular_law', 'resource', law(11, 'No tax')), 'law', '1 made'],
		[
			'a rumor',
			tile('true_rumor', 'resource', rumor(11, 'Poisoned'), took(12, 17, 'The map')),
			'rumor',
			'1 made, 1 taken',
		],
		['a law before its words arrive', tile('popular_law', 'resource'), null, '1 made'],
		['two takes', general(), 'marginalia', '1 made, 2 taken'],
		[
			'a take and a make',
			tile('capital', 'holding', took(11, 17, 'The map'), created(12, 31, 'Tam')),
			'place',
			'2 made, 1 taken',
		],
		['no asset from either card', tile('capital', 'holding', noAsset(11)), 'place', '1 made'],
	])('%s: its glyph and counts', (_name, posts, glyph, counts) => {
		const claim = readClaim(posts);
		expect(claim.glyph).toBe(glyph);
		expect(claimCounts(claim)).toBe(counts);
	});

	it('names the claimer and the tile for a screen reader', () => {
		const claim = readClaim(general());
		expect(claim.playerID).toBe(2);
		expect(claimRowLabel(claim)).toBe('bob claimed The General: 1 made, 2 taken');
	});

	it('orders a title claim: the note, the tile’s asset, the takes, each with its note', () => {
		expect(lines(general())).toEqual([
			'title: **Master Finch** | "Won the war and lost the peace"',
			'tile: **The broken standard** | "Carried home"',
			'taken: Took **The rose garden** from @@3|carol@@ | "My soldiers are quartered there"',
			'taken: Took **The customs house** from @@5|erin@@ | "Requisitioned"',
		]);
	});

	it('orders a law claim: the law, the tile’s asset, made before taken, then no other asset', () => {
		const posts = tile(
			'popular_law',
			'resource',
			law(11, 'No tax on bread'),
			took(12, 17, 'The map'),
			noted(13, 17, 'The map', 'Stolen'),
			created(14, 31, 'Mother Ysolde'),
			noted(15, 31, 'Mother Ysolde', 'Hears confessions'),
			noAsset(16),
		);
		expect(lines(posts)).toEqual([
			'law: "No tax on bread"',
			'tile: **The thing** | "A note"',
			'made: **Mother Ysolde** | "Hears confessions"',
			'taken: Took **The map** from @@3|carol@@ | "Stolen"',
			'none: No other asset, 16 on every track',
		]);
	});

	it('keeps an asset name with ** of its own whole', () => {
		const posts = [
			claimed(10, 'The General', 'general', 'artifact', 30, 'The **Old** Keep', 'Carried home'),
			noted(11, 5, 'Master ** Finch', 'Won the war'),
			took(12, 17, '**The** map'),
		];
		expect(lines(posts)).toEqual([
			'title: **Master ** Finch** | "Won the war"',
			'tile: **The **Old** Keep** | "Carried home"',
			'taken: Took ****The** map** from @@3|carol@@',
		]);
	});

	it('says for a screen reader what each line and note is, as the sentences did', () => {
		const said = (posts: ChatPost[]) =>
			readClaim(posts).lines.map((l) => {
				if (l.kind === 'other') return 'other';
				const words = claimLineWords(l, l.kind === 'asset' ? 'holding' : null);
				return l.kind === 'asset' && l.notes.length > 0 ? `${words} / ${claimNoteWords(l)}` : words;
			});
		expect(said(general())).toEqual([
			'Main character: / Note, from the tile:',
			'Holding, from the tile: / Note:',
			'Holding: / Note:',
			'Holding: / Note:',
		]);
		const law_ = tile('popular_law', 'resource', law(11, 'No tax'), noAsset(12));
		expect(said(law_)).toEqual(['Law:', 'Holding, from the tile: / Note:', '']);
		expect(said(tile('true_rumor', 'resource', rumor(11, 'Poison')))[0]).toBe('Rumor:');
		expect(claimLineWords(readClaim(law_).lines[1] as never, null)).toBe('Asset, from the tile:');
	});

	it('keeps the line’s own words where a no-asset line records no points', () => {
		const old = post(11, 'prologue.slot_any', `${bob} gained ANY, with no asset`, { tile_id: 'capital' });
		expect(lines(tile('capital', 'holding', old))[1]).toBe(`none: ${bob} gained ANY, with no asset`);
	});

	it('keeps a line it can’t read, so nothing is lost', () => {
		const odd = post(11, 'asset.taken', `${bob} seized the lot`, { asset_id: 17 });
		expect(lines(tile('capital', 'holding', odd))).toEqual(['tile: **The thing** | "A note"', 'other:11']);
	});

	it('reads a note with a name’s marks typed into it as words', () => {
		const posts = tile('general', 'artifact', noted(11, 5, 'Master Finch', 'from **the north**'));
		expect(lines(posts)[0]).toBe('title: **Master Finch** | "from **the north**"');
	});
});
