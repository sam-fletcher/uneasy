import { describe, expect, it } from 'vitest';
import type { Asset, ChatPost, Player } from '#lib/api/index.js';
import { applyPickedMentions } from '#lib/chatMentions.js';
import { copyTextOf, editablePostID, isChatMessage, namesForEdit } from './chatEdit';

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
const bram = { id: 20, owner_id: 3, name: 'Lord Bram' } as unknown as Asset;
const assets = [bram];

let nextID = 1;
const post = (over: Partial<ChatPost> = {}): ChatPost => ({
	id: nextID++,
	game_id: 1,
	row_number: null,
	plan_id: null,
	scene_id: null,
	author_id: 1,
	body: 'x',
	created_at: '2026-12-05T09:40:00Z',
	severity: 0,
	system_code: null,
	system_data: null,
	speaking_as_asset_id: null,
	voice: null,
	mentioned_player_ids: [],
	...over,
});

describe('which message can be edited', () => {
	it('is your newest chat message', () => {
		const posts = [post({ id: 1 }), post({ id: 2, author_id: 2 }), post({ id: 3 }), post({ id: 4, author_id: 2 })];
		expect(editablePostID(posts, 1)).toBe(3);
		expect(editablePostID(posts, 2)).toBe(4);
	});

	it('is nothing for someone who has not spoken, or no one', () => {
		expect(editablePostID([post({ author_id: 2 })], 1)).toBeNull();
		expect(editablePostID([post()], null)).toBeNull();
		expect(editablePostID([], 1)).toBeNull();
	});

	it('ignores system posts, plan narration and row lines, which the server would refuse', () => {
		const chat = post({ id: 5 });
		const posts = [
			chat,
			post({ id: 6, system_code: 'scene.started', author_id: null }),
			post({ id: 7, plan_id: 9 }),
			post({ id: 8, row_number: 3 }),
			// A system post wearing an author (a log line posted as a player) is still not a message.
			post({ id: 9, system_code: 'plan.prepared' }),
		];
		expect(editablePostID(posts, 1)).toBe(5);
		expect(isChatMessage(chat)).toBe(true);
		expect(isChatMessage(posts[2])).toBe(false);
	});

	it("goes by id, not by the window's order", () => {
		expect(editablePostID([post({ id: 30 }), post({ id: 10 })], 1)).toBe(30);
	});
});

describe('names for the edit field', () => {
	it('shows each token as the current name and remembers what it stands for', () => {
		const { text, picks } = namesForEdit('Over to you, <@p:2>, and <@a:20>.', players, assets);
		expect(text).toBe('Over to you, @Wren, and @Lord Bram.');
		expect(picks).toEqual([
			{ text: '@Wren', token: '<@p:2>' },
			{ text: '@Lord Bram', token: '<@a:20>' },
		]);
	});

	it('turns back into the same body on Save when nothing was touched', () => {
		const body = '<@p:2> and <@p:2> again, then <@a:20>';
		const { text, picks } = namesForEdit(body, players, assets);
		expect(applyPickedMentions(text, picks)).toBe(body);
	});

	it('leaves a name the player edited as plain text: it pings nobody', () => {
		const { text, picks } = namesForEdit('hi <@p:2>', players, assets);
		const edited = text.replace('@Wren', '@Wrenn');
		expect(applyPickedMentions(edited, picks)).toBe('hi @Wrenn');
	});

	it('drops a ping the player deleted, and keeps the other', () => {
		const { picks } = namesForEdit('<@p:2> <@a:20>', players, assets);
		expect(applyPickedMentions('@Lord Bram only', picks)).toBe('<@a:20> only');
	});

	it('keeps a token nobody here knows, so Save puts back what was there', () => {
		const { text, picks } = namesForEdit('<@p:99> and <@x:1>', players, assets);
		expect(text).toBe('<@p:99> and <@x:1>');
		expect(picks).toEqual([]);
		expect(applyPickedMentions(text, picks)).toBe('<@p:99> and <@x:1>');
	});

	it('uses the name as it is now, not as it was when the post was written', () => {
		const renamed = [player(1, 'Ash'), player(2, 'Wren the Wise')];
		expect(namesForEdit('<@p:2>', renamed, assets).text).toBe('@Wren the Wise');
	});

	it('a body with no tokens is unchanged', () => {
		expect(namesForEdit('plain words', players, assets)).toEqual({ text: 'plain words', picks: [] });
	});
});

describe('copy text, as shown', () => {
	const copy = (body: string, voice: ChatPost['voice'], inCharacter = true) =>
		copyTextOf({ body, voice }, inCharacter, 'Lord Bram', players, assets);

	it('turns tokens into names', () => {
		expect(copy('hello <@p:2>', null, false)).toBe('hello @Wren');
		expect(copy('<@a:20> stirs', null)).toBe('@Lord Bram stirs');
		expect(copy('<@p:99>', null, false)).toBe('@unknown');
	});

	it('gives a Says its curly quotes, and none when it has its own', () => {
		expect(copy('Fetch the wine.', 'says')).toBe('“Fetch the wine.”');
		expect(copy('"Fetch the wine."', 'says')).toBe('"Fetch the wine."');
	});

	it('gives a Does the peer’s name first, as the feed’s paragraph does', () => {
		expect(copy('bows low.', 'does')).toBe('Lord Bram bows low.');
	});

	it('ignores a voice on table-talk', () => {
		expect(copy('just talk', 'says', false)).toBe('just talk');
	});
});
