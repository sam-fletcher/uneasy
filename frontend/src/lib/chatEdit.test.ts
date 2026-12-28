import { describe, expect, it } from 'vitest';
import type { Asset, ChatPost, Player } from '#lib/api/index.js';
import { applyPickedMentions } from '#lib/chatMentions.js';
import {
	chatWindowOf,
	copyTextOf,
	latestOwnID,
	isChatMessage,
	messageRights,
	namesForEdit,
	DELETE_CLOSED,
	EDIT_CLOSED,
} from './chatEdit';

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

describe('which message is your newest', () => {
	it('is your newest chat message', () => {
		const posts = [post({ id: 1 }), post({ id: 2, author_id: 2 }), post({ id: 3 }), post({ id: 4, author_id: 2 })];
		expect(latestOwnID(posts, 1)).toBe(3);
		expect(latestOwnID(posts, 2)).toBe(4);
	});

	it('is nothing for someone who has not spoken, or no one', () => {
		expect(latestOwnID([post({ author_id: 2 })], 1)).toBeNull();
		expect(latestOwnID([post()], null)).toBeNull();
		expect(latestOwnID([], 1)).toBeNull();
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
		expect(latestOwnID(posts, 1)).toBe(5);
		expect(isChatMessage(chat)).toBe(true);
		expect(isChatMessage(posts[2])).toBe(false);
	});

	it("goes by id, not by the window's order", () => {
		expect(latestOwnID([post({ id: 30 }), post({ id: 10 })], 1)).toBe(30);
	});

	it('counts a deleted one, so deleting it reopens no older one', () => {
		expect(latestOwnID([post({ id: 1 }), post({ id: 2, deleted_at: '2026-12-23T10:00:00Z' })], 1)).toBe(2);
	});
});

describe("the game's window (game_chat_windows)", () => {
	it('is the row, with the lobby and Prologue as Row 1, the Shake-Up one window, and the end another', () => {
		expect(chatWindowOf('lobby', 0)).toBe(1);
		expect(chatWindowOf('prologue', 0)).toBe(1);
		expect(chatWindowOf('main_event', 1)).toBe(1);
		expect(chatWindowOf('main_event', 7)).toBe(7);
		// A phase change can reach the page before the row's new number does.
		expect(chatWindowOf('shake_up', 13)).toBe(14);
		expect(chatWindowOf('ended', 14)).toBe(15);
	});
});

describe('what is offered on a message', () => {
	const mine = post({ id: 10, chat_window: 3 });

	it('is both while the game is on its row, whether or not it is your latest', () => {
		for (const latest of [10, 11]) {
			expect(messageRights(mine, 1, 3, latest)).toEqual({ canEdit: true, canDelete: true, why: null });
		}
	});

	it('is Edit alone on your latest once the row has moved, and says why there is no Delete', () => {
		expect(messageRights(mine, 1, 4, 10)).toEqual({ canEdit: true, canDelete: false, why: DELETE_CLOSED });
	});

	it('is neither on an older one, and says why', () => {
		expect(messageRights(mine, 1, 4, 11)).toEqual({ canEdit: false, canDelete: false, why: EDIT_CLOSED });
	});

	it('says a message with no window is from before, not that a row has started', () => {
		const old = post({ id: 9, chat_window: null });
		const both = 'This message is from before older messages could be changed or deleted.';
		const deleting = 'This message is from before messages could be deleted.';
		expect(messageRights(old, 1, 1, 11)).toEqual({ canEdit: false, canDelete: false, why: both });
		expect(messageRights(old, 1, 1, 9)).toEqual({ canEdit: true, canDelete: false, why: deleting });
		// Your latest unknown (a history slice): only what is sure to be true.
		expect(messageRights(old, 1, 1, null)).toEqual({ canEdit: false, canDelete: false, why: deleting });
	});

	it('says only that it cannot be deleted where your latest is unknown (a history slice)', () => {
		expect(messageRights(mine, 1, 4, null)).toEqual({ canEdit: false, canDelete: false, why: DELETE_CLOSED });
	});

	it("is nothing, with no line, on another's message, a deleted one or a system post", () => {
		const nothing = { canEdit: false, canDelete: false, why: null };
		expect(messageRights(mine, 2, 3, 10)).toEqual(nothing);
		expect(messageRights({ ...mine, deleted_at: '2026-12-23T10:00:00Z' }, 1, 3, 10)).toEqual(nothing);
		expect(messageRights({ ...mine, plan_id: 4 }, 1, 3, 10)).toEqual(nothing);
	});
});

describe('names for the edit field', () => {
	it('shows each token as the current name and remembers what it stands for', () => {
		const { text, picks } = namesForEdit('Over to you, <@p:2>, and <@a:20>.', players, assets);
		expect(text).toBe('Over to you, @Wren, and @Lord Bram.');
		expect(picks).toEqual([
			{ text: '@Wren', token: '<@p:2>', at: 13 },
			{ text: '@Lord Bram', token: '<@a:20>', at: 24 },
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

	it('shows a named asset as "#Name", and turns it back into "#<@a:…>" on Save', () => {
		const body = 'by #<@a:20>, then <@a:20>';
		const { text, picks } = namesForEdit(body, players, assets);
		expect(text).toBe('by #Lord Bram, then @Lord Bram');
		expect(applyPickedMentions(text, picks)).toBe(body);
	});

	it('shows no code for a token nobody here knows, and Save puts it back', () => {
		const { text, picks } = namesForEdit('<@p:99>, #<@a:98> and <@x:1>', players, assets);
		expect(text).toBe('@unknown, #unknown and <@x:1>');
		expect(applyPickedMentions(text, picks)).toBe('<@p:99>, #<@a:98> and <@x:1>');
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

	it('gives a named asset its bare name, no "#" and no "@"', () => {
		expect(copy('by #<@a:20>, not #<@a:99>', null, false)).toBe('by Lord Bram, not unknown');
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
