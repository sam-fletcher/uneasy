import { describe, expect, it } from 'vitest';
import type { Asset, ChatPost, Player } from '#lib/api/index.js';
import {
	applyPickedMentions,
	movePicks,
	shiftPicks,
	standsAt,
	trimmedWords,
	type PickedMention,
} from '#lib/chatMentions.js';
import {
	chatWindowOf,
	copyTextOf,
	editBaseOf,
	editChanged,
	editPicks,
	editWire,
	latestOwnID,
	isChatMessage,
	messageRights,
	namesForEdit,
	DELETE_CLOSED,
	EDIT_CLOSED,
	type EditBase,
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

describe('an edit is changed when what it sends differs', () => {
	// Opened on `stored`, then the field as the player leaves it.
	const opened = (stored: string, ps: Player[] = players, as: Asset[] = assets) => {
		const { text, picks } = namesForEdit(stored, ps, as);
		return { base: editBaseOf(stored, text, picks), text, picks };
	};

	it('is unchanged when opened and saved untouched, for every kind of name', () => {
		const renamedBram = { id: 20, owner_id: 3, name: 'Lord Bram the Bold' } as unknown as Asset;
		const bodies = [
			'plain words',
			'<@p:2> and <@a:20>, #<@a:20>',
			// A plain "@Wren" beside a pinged one: the send rule would ping it, so it must not count as changed.
			'<@p:2> and @Wren',
			// A player who has left, a destroyed asset, and a token nobody here knows.
			'<@p:99>, #<@a:98> and <@x:1>',
			// A name changed since the post was written.
			'<@p:2> then #<@a:20>',
		];
		for (const stored of bodies) {
			const renamed = stored.includes('<@a:20>') ? [renamedBram] : assets;
			const { base, text, picks } = opened(stored, players, renamed);
			expect(editChanged({ body: text, picks }, base), stored).toBe(false);
		}
		// Wren has left the table: her name is drawn as unknown, and Save puts the token back.
		const left = opened('<@p:2> bows.', [player(1, 'Ash')]);
		expect(editChanged({ body: left.text, picks: left.picks }, left.base)).toBe(false);
	});

	it('is unchanged when only blanks at either end are typed', () => {
		const { base, picks } = opened('<@p:2> hi');
		expect(editChanged({ body: '  @Wren hi  ', picks: shiftPicks(picks, 2) }, base)).toBe(false);
		expect(editChanged({ body: '@Wren hi\n', picks }, base)).toBe(false);
	});

	it('is changed when a name is picked from the list over plain words of the same text', () => {
		// "#The Mill" typed by hand goes as plain text; the player picks The Mill while editing.
		const mill = [{ id: 30, owner_id: 3, name: 'The Mill' } as unknown as Asset];
		const { base } = opened('#The Mill', players, mill);
		const picked = { body: '#The Mill ', picks: [{ text: '#The Mill', token: '#<@a:30>', at: 0 }] };
		expect(editChanged(picked, base)).toBe(true);
		expect(applyPickedMentions('#The Mill', picked.picks)).toBe('#<@a:30>');
	});

	it('is changed when a ping is picked over a plain "@name"', () => {
		const { base } = opened('hi @Wren');
		const picked = { body: 'hi @Wren', picks: [{ text: '@Wren', token: '<@p:2>', at: 3 }] };
		expect(editChanged(picked, base)).toBe(true);
	});

	it('is changed when the other of two assets with one name is picked', () => {
		const twins = [
			{ id: 21, owner_id: 3, name: 'The Mill' },
			{ id: 22, owner_id: 3, name: 'The Mill' },
		] as unknown as Asset[];
		const { base, text, picks } = opened('#<@a:21>', players, twins);
		expect(text).toBe('#The Mill');
		expect(editChanged({ body: text, picks }, base)).toBe(false);
		const repicked = [{ text: '#The Mill', token: '#<@a:22>', at: 0 }];
		expect(editChanged({ body: '#The Mill', picks: repicked }, base)).toBe(true);
	});

	it('is changed when the words change', () => {
		const { base, picks } = opened('<@p:2> hi');
		expect(editChanged({ body: '@Wren hello', picks }, base)).toBe(true);
	});

	it('is unchanged when a retyped letter brings the same words back and the pick was dropped', () => {
		// The field drops a pick whose text was broken; the words read as they opened.
		const { base } = opened('<@p:2> hi');
		expect(editChanged({ body: '@Wren hi', picks: [] }, base)).toBe(false);
		expect(editPicks({ body: '@Wren hi', picks: [] }, base).picks).toEqual(base.picks);
	});

	it('is changed while a retyped letter has not brought the name back', () => {
		const { base } = opened('<@p:2> hi');
		expect(editChanged({ body: '@Wrn hi', picks: [] }, base)).toBe(true);
	});

	it('keeps a lost name and applies a re-made pick on the other, when the words read as opened', () => {
		const { base } = opened('<@p:2> and <@a:20>');
		const bram = base.picks[1];
		const sent = editPicks(
			{ body: '@Wren and @Lord Bram', picks: [{ text: '@Lord Bram', token: '<@a:21>', at: bram.at }] },
			base,
		);
		expect(applyPickedMentions(sent.words, sent.picks)).toBe('<@p:2> and <@a:21>');
		expect(
			editChanged(
				{ body: '@Wren and @Lord Bram', picks: [{ text: '@Lord Bram', token: '<@a:21>', at: bram.at }] },
				base,
			),
		).toBe(true);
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

// ── An edit, row by row: what the field holds after each change, and what Save sends ──

const millSmall = { id: 30, owner_id: 3, name: 'The Mill' } as unknown as Asset;
const millTwin = { id: 32, owner_id: 3, name: 'The Mill' } as unknown as Asset;
const bramTwin = { id: 21, owner_id: 3, name: 'Lord Bram' } as unknown as Asset;
const millhouse = { id: 124, owner_id: 3, name: 'The Millhouse' } as unknown as Asset;
const ravensmoor = { id: 10, owner_id: 3, name: 'The Mill at Ravensmoor' } as unknown as Asset;
const wrenna = player(4, 'Wrenna');
const tablePlayers = [...players, wrenna];
const tableAssets = [...assets, millSmall, millTwin, bramTwin, millhouse, ravensmoor];

type Typed = { text: string; picks: PickedMention[] };
/** A change the player makes in the field, as ComposerField makes it: the real
 *  movePicks, then keepPicks' filter (a pick stays while its own text is in the box). */
type Step = { after: string; caret: number } | { pick: PickedMention; start: number; end: number };

function runSteps(start: Typed, steps: Step[]): Typed {
	let { text, picks } = start;
	for (const st of steps) {
		if ('pick' in st) {
			// A name picked from the list replaces what was typed there, with a space after it.
			// As ComposerField's pickMention does, a pick already at that place goes.
			const after = text.slice(0, st.start) + st.pick.text + ' ' + text.slice(st.end);
			const caret = st.start + st.pick.text.length + 1;
			const moved = movePicks(text, after, caret, picks).filter((p) => p.at !== st.start && after.includes(p.text));
			picks = [...moved, { text: st.pick.text, token: st.pick.token, at: st.start }];
			text = after;
		} else {
			picks = movePicks(text, st.after, st.caret, picks).filter((p) => st.after.includes(p.text));
			text = st.after;
		}
	}
	return { text, picks };
}

type Row = {
	name: string;
	stored: string;
	opening: string;
	/** The draft's picks, saved before places were kept: no `at`. */
	draft?: true;
	steps: Step[];
	/** Whether the edit changes what is stored, and the body Save puts on the post. */
	changed: boolean;
	saved: string;
};

const wren = (text: string, caret: number): Step => ({ after: text, caret });
/** Typing `typed` at `caret`, one character a step, as the field sees it. */
function typedOut(text: string, caret: number, typed: string): Step[] {
	let cur = text;
	let at = caret;
	const out: Step[] = [];
	for (const c of typed) {
		cur = cur.slice(0, at) + c + cur.slice(at);
		at++;
		out.push({ after: cur, caret: at });
	}
	return out;
}
/** Deleting `n` characters back from `caret`, one a step (Backspace). */
function backOut(text: string, caret: number, n: number): Step[] {
	let cur = text;
	let at = caret;
	const out: Step[] = [];
	for (let i = 0; i < n; i++) {
		cur = cur.slice(0, at - 1) + cur.slice(at);
		at--;
		out.push({ after: cur, caret: at });
	}
	return out;
}
const milled = { text: '#The Mill', token: '#<@a:30>' };
const milledTwin = { text: '#The Mill', token: '#<@a:32>' };

/** An opening pick, as its place and token: what an unchanged edit must still hold. */
const pickKey = (p: PickedMention) => `${p.at}:${p.token}`;

const rows: Row[] = [
	{
		name: 'untouched',
		stored: '<@p:2> and <@a:20>',
		opening: '@Wren and @Lord Bram',
		steps: [],
		changed: false,
		saved: '<@p:2> and <@a:20>',
	},
	{
		name: 'blanks at either end',
		stored: '<@p:2> and <@a:20>',
		opening: '@Wren and @Lord Bram',
		steps: [
			wren(' @Wren and @Lord Bram', 1),
			wren('  @Wren and @Lord Bram', 2),
			wren('  @Wren and @Lord Bram ', 23),
			wren('  @Wren and @Lord Bram  ', 24),
		],
		changed: false,
		saved: '<@p:2> and <@a:20>',
	},
	{
		name: 'one letter deleted and retyped',
		stored: '<@p:2> and <@a:20>',
		opening: '@Wren and @Lord Bram',
		steps: [wren('@Wen and @Lord Bram', 2), wren('@Wren and @Lord Bram', 3)],
		changed: false,
		saved: '<@p:2> and <@a:20>',
	},
	{
		name: 'one letter replaced, then replaced back',
		stored: '<@p:2> and <@a:20>',
		opening: '@Wren and @Lord Bram',
		steps: [
			wren('@Wen and @Lord Bram', 2),
			wren('@Wxen and @Lord Bram', 3),
			wren('@Wen and @Lord Bram', 2),
			wren('@Wren and @Lord Bram', 3),
		],
		changed: false,
		saved: '<@p:2> and <@a:20>',
	},
	{
		name: 'one letter selected and retyped (one edit, the same text)',
		stored: '<@p:2> and <@a:20>',
		opening: '@Wren and @Lord Bram',
		steps: [wren('@Wren and @Lord Bram', 3)],
		changed: false,
		saved: '<@p:2> and <@a:20>',
	},
	{
		name: 'same name twice, the first retyped',
		stored: '<@p:2> and <@p:2>',
		opening: '@Wren and @Wren',
		steps: [wren('@Wen and @Wren', 2), wren('@Wren and @Wren', 3)],
		changed: false,
		saved: '<@p:2> and <@p:2>',
	},
	{
		name: 'same name twice, the second one plain',
		stored: '<@p:2> and @Wren',
		opening: '@Wren and @Wren',
		steps: [wren('@Wen and @Wren', 2), wren('@Wren and @Wren', 3)],
		changed: false,
		saved: '<@p:2> and @Wren',
	},
	{
		name: 'one name containing another: the longer retyped',
		stored: '<@p:2> and <@p:4>',
		opening: '@Wren and @Wrenna',
		steps: [wren('@Wren and @Wrenn', 16), wren('@Wren and @Wrenna', 17)],
		changed: false,
		saved: '<@p:2> and <@p:4>',
	},
	{
		name: 'one name containing another: the shorter retyped',
		stored: '<@p:2> and <@p:4>',
		opening: '@Wren and @Wrenna',
		steps: [wren('@Wrn and @Wrenna', 3), wren('@Wren and @Wrenna', 4)],
		changed: false,
		saved: '<@p:2> and <@p:4>',
	},
	{
		name: 'a draft whose picks have no place, retyped',
		stored: '<@p:2> and <@a:20>',
		opening: '@Wren and @Lord Bram',
		draft: true,
		steps: [wren('@Wen and @Lord Bram', 2), wren('@Wren and @Lord Bram', 3)],
		changed: false,
		saved: '<@p:2> and <@a:20>',
	},
	{
		name: 'a plain name then picked',
		stored: '#The Mill',
		opening: '#The Mill',
		steps: [{ pick: milled, start: 0, end: 9 }],
		changed: true,
		saved: '#<@a:30>',
	},
	{
		name: 'a picked name with one letter selected and retyped: still saves the pick',
		stored: '#The Mill',
		opening: '#The Mill',
		steps: [{ pick: milled, start: 0, end: 9 }, wren('#The Mill ', 8)],
		changed: true,
		saved: '#<@a:30>',
	},
	{
		name: 'the other of two same-named assets picked',
		stored: '#<@a:30>',
		opening: '#The Mill',
		steps: [wren('#', 1), wren('#The Mi', 7), { pick: milledTwin, start: 0, end: 7 }],
		changed: true,
		saved: '#<@a:32>',
	},
	{
		name: 'two names, one lost to a retyped letter and one re-pointed',
		stored: '<@p:2> and <@a:20>',
		opening: '@Wren and @Lord Bram',
		steps: [
			wren('@Wen and @Lord Bram', 2),
			wren('@Wren and @Lord Bram', 3),
			wren('@Wren and @', 11),
			{ pick: { text: '@Lord Bram', token: '<@a:21>' }, start: 10, end: 11 },
		],
		changed: true,
		saved: '<@p:2> and <@a:21>',
	},
	{
		name: 'two same-named assets swapped',
		stored: '#<@a:30> and #<@a:32>',
		opening: '#The Mill and #The Mill',
		steps: [
			wren('and #The Mill', 0),
			{ pick: milledTwin, start: 0, end: 0 },
			wren('#The Mill and ', 14),
			{ pick: milled, start: 14, end: 14 },
		],
		changed: true,
		saved: '#<@a:32> and #<@a:30>',
	},
	{
		name: 'a linked name re-pointed to another of the same name, one letter selected and retyped inside it',
		stored: '#<@a:30>',
		opening: '#The Mill',
		steps: [wren('#', 1), wren('#The Mi', 7), { pick: milledTwin, start: 0, end: 7 }, wren('#The Mill ', 8)],
		changed: true,
		saved: '#<@a:32>',
	},
	{
		name: 'the same name twice, the second re-pointed to the other, a letter of it deleted and typed back',
		stored: '#<@a:30> and #<@a:30>',
		opening: '#The Mill and #The Mill',
		steps: [
			wren('#The Mill and ', 14),
			{ pick: milledTwin, start: 14, end: 14 },
			wren('#The Mill and #The Mi ', 22),
			wren('#The Mill and #The Mill ', 23),
		],
		changed: false,
		saved: '#<@a:30> and #<@a:30>',
	},
	{
		name: 'two same-named things, the second re-pointed to the first, a letter of it deleted and typed back',
		stored: '#<@a:30> and #<@a:32>',
		opening: '#The Mill and #The Mill',
		steps: [
			wren('#The Mill and ', 14),
			{ pick: milled, start: 14, end: 14 },
			wren('#The Mill and #The Mi ', 22),
			wren('#The Mill and #The Mill ', 23),
		],
		changed: false,
		saved: '#<@a:30> and #<@a:32>',
	},
	{
		name: 'words changed elsewhere as well (as main saves them)',
		stored: '<@p:2> and <@a:20>',
		opening: '@Wren and @Lord Bram',
		steps: [wren('hi @Wren and @Lord Bram', 3), wren('hi @Wren and @Lord Bram!', 24)],
		changed: true,
		saved: 'hi <@p:2> and <@a:20>!',
	},
	{
		name: 'words changed and a name re-pointed in the same edit: both are sent',
		stored: '#<@a:30>',
		opening: '#The Mill',
		steps: [wren('#The Mill!', 9), { pick: milledTwin, start: 0, end: 9 }],
		changed: true,
		saved: '#<@a:32> !',
	},
	{
		name: 'a link to The Millhouse, The Mill picked by mistake, the space taken back and "house" typed: the link stays',
		stored: '#<@a:124>',
		opening: '#The Millhouse',
		steps: [
			{ after: '#The Mill', caret: 9 },
			{ pick: milled, start: 0, end: 9 },
			{ after: '#The Mill', caret: 9 },
			{ after: '#The Millh', caret: 10 },
			{ after: '#The Millho', caret: 11 },
			{ after: '#The Millhou', caret: 12 },
			{ after: '#The Millhous', caret: 13 },
			{ after: '#The Millhouse', caret: 14 },
		],
		changed: false,
		saved: '#<@a:124>',
	},
	{
		name: 'plain "hi @Wrens", Wren picked, the space taken back and the "s" typed again: nothing is picked',
		stored: 'hi @Wrens',
		opening: 'hi @Wrens',
		steps: [
			wren('hi @Wre', 7),
			{ pick: { text: '@Wren', token: '<@p:2>' }, start: 3, end: 7 },
			wren('hi @Wren', 8),
			wren('hi @Wrens', 9),
		],
		changed: false,
		saved: 'hi @Wrens',
	},
	{
		name: 'two same-named assets: the first\'s letter deleted and typed back, then " ok" typed: both links are sent',
		stored: '#<@a:30> and #<@a:32>',
		opening: '#The Mill and #The Mill',
		steps: [
			{ after: '#The Mil and #The Mill', caret: 8 },
			{ after: '#The Mill and #The Mill', caret: 9 },
			{ after: '#The Mill and #The Mill ', caret: 24 },
			{ after: '#The Mill and #The Mill o', caret: 25 },
			{ after: '#The Mill and #The Mill ok', caret: 26 },
		],
		changed: true,
		saved: '#<@a:30> and #<@a:32> ok',
	},
	{
		name: 'a draft whose picks have no place, words changed: the plain name is sent as main sends it',
		stored: 'hi <@p:2>',
		opening: 'hi @Wren',
		draft: true,
		steps: [wren('hi @Wren ', 9), wren('hi @Wren o', 10), wren('hi @Wren ok', 11)],
		changed: true,
		saved: 'hi <@p:2> ok',
	},
	{
		name: 'a link to Wren followed by "s" (a plain word), untouched: unchanged',
		stored: 'hi <@p:2>s',
		opening: 'hi @Wrens',
		steps: [],
		changed: false,
		saved: 'hi <@p:2>s',
	},
	{
		name: 'a link to The Mill at Ravensmoor, retyped as "#The Mi", The Mill picked, "at Ravensmoor" typed: the pick counts',
		stored: '#<@a:10>',
		opening: '#The Mill at Ravensmoor',
		steps: [
			...typedOut('', 0, '#The Mi'),
			{ pick: milled, start: 0, end: 7 },
			...typedOut('#The Mill ', 10, 'at Ravensmoor'),
		],
		changed: true,
		saved: '#<@a:30> at Ravensmoor',
	},
	{
		name: 'a re-point alone, the plain "@Wren" beside it: the plain name is sent as a ping, as main sends it for changed words',
		stored: '<@p:2> and @Wren and #<@a:30>',
		opening: '@Wren and @Wren and #The Mill',
		steps: [{ pick: milledTwin, start: 20, end: 29 }],
		changed: true,
		saved: '<@p:2> and <@p:2> and #<@a:32>',
	},
	{
		name: "a link to The Mill cut and retyped at the other end, the other Mill sharing its name: both links are sent (main sends nothing; the reader's like-names case)",
		stored: '#<@a:30> and #<@a:32>',
		opening: '#The Mill and #The Mill',
		steps: [
			...backOut('#The Mill and #The Mill', 23, 14),
			{ after: '#The Mill', caret: 0 },
			...typedOut('#The Mill', 0, '#The Mill and '),
		],
		changed: true,
		saved: '#<@a:30> and #<@a:30>',
	},
];

describe('an edit, row by row: what the field holds and what Save sends', () => {
	for (const row of rows) {
		it(row.name, () => {
			const { text, picks } = namesForEdit(row.stored, tablePlayers, tableAssets);
			expect(text).toBe(row.opening);
			const base = editBaseOf(row.stored, text, picks);
			const start: Typed = { text, picks: row.draft ? picks.map(({ at: _at, ...p }) => p) : picks };
			const end = runSteps(start, row.steps);
			const value = { body: end.text, picks: end.picks };
			expect(editChanged(value, base)).toBe(row.changed);
			if (row.changed) expect(editWire(value, base)).toBe(row.saved);
			// Unchanged: Save sends the stored body, so what is checked is the picks the edit holds.
			else expect(editPicks(value, base).picks.map(pickKey)).toEqual(base.picks.map(pickKey));
		});
	}
});

// ── A generated sweep: random sequences of the real steps, from a fixed seed ──

/** A small seeded generator (mulberry32), so every run makes the same sequences. */
function seeded(seed: number): () => number {
	let a = seed >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

// The sweep's assets: the rows' table without the Ravensmoor asset, so the sweep's sequences stay the same.
const sweepAssets = [...assets, millSmall, millTwin, bramTwin, millhouse];
const sweepOptions: PickedMention[] = [
	...tablePlayers.map((p) => ({ text: `@${p.display_name}`, token: `<@p:${p.id}>` })),
	...sweepAssets.flatMap((a) => [
		{ text: `@${a.name}`, token: `<@a:${a.id}>` },
		{ text: `#${a.name}`, token: `#<@a:${a.id}>` },
	]),
];
/** Bodies as a player may have sent them: links, pings, one name twice, one name beginning another, a plain duplicate. */
const sweepStored = [
	'<@p:2> and <@a:20>',
	'#<@a:124>',
	'#<@a:30> and #<@a:32>',
	'<@p:2> and <@p:4>',
	'<@p:2> and @Wren',
	'hi <@p:2> and <@p:2>',
	'<@p:3> and #<@a:30>',
	'#<@a:30> and #<@a:124>',
	'hi <@p:2>s',
];
const sweepChars = [...'Millhouse Wren bob#@!s'];
const sweepFragments = [
	'#The Mill',
	'#The Millhouse',
	'#The Mi',
	'@bob',
	'@bobs',
	'hi @Wren',
	'@Wren',
	'#Lord Bram',
	'hi ',
	' ',
];
const sweepWords = ['house', 's', 'na', 'ouse', 'The ', '!', ' @Wren', '#The Mill', 'bob'];

/** Random steps as the field makes them, with a caret that moves as typing does: typing goes in at it, a backspace takes the
 *  letter before it, a pick replaces the symbol up to it, and the caret now and then jumps (a click, the arrows). */
function sweepSteps(opened: string, rand: () => number): Step[] {
	const pickIndex = (n: number) => Math.floor(rand() * n);
	const steps: Step[] = [];
	let cur = opened;
	let caret = cur.length;
	const insert = (at: number, str: string) => {
		cur = cur.slice(0, at) + str + cur.slice(at);
	};
	const count = 1 + pickIndex(10);
	for (let i = 0; i < count; i++) {
		const roll = rand();
		if (roll < 0.2) {
			insert(caret, sweepChars[pickIndex(sweepChars.length)]);
			caret++;
			steps.push({ after: cur, caret });
		} else if (roll < 0.35) {
			// A word, typed one letter at a time.
			for (const ch of sweepWords[pickIndex(sweepWords.length)]) {
				insert(caret, ch);
				caret++;
				steps.push({ after: cur, caret });
			}
		} else if (roll < 0.5) {
			if (caret === 0) continue;
			cur = cur.slice(0, caret - 1) + cur.slice(caret);
			caret--;
			steps.push({ after: cur, caret });
		} else if (roll < 0.6) {
			// A selection typed over with one letter: often the same letter, which changes no words.
			if (cur.length === 0) continue;
			const s = pickIndex(cur.length);
			const same = rand() < 0.5;
			const len = same ? 1 : 1 + pickIndex(Math.min(3, cur.length - s));
			const typed = same ? cur[s] : sweepChars[pickIndex(sweepChars.length)];
			cur = cur.slice(0, s) + typed + cur.slice(s + len);
			caret = s + 1;
			steps.push({ after: cur, caret });
		} else if (roll < 0.7) {
			// Select all and type a whole fragment over it.
			cur = sweepFragments[pickIndex(sweepFragments.length)];
			caret = cur.length;
			steps.push({ after: cur, caret });
		} else if (roll < 0.75) {
			caret = pickIndex(cur.length + 1);
		} else if (roll < 0.8) {
			// A mistaken pick, corrected: the whole text typed, a name picked from the list at its symbol,
			// the space taken back, and a word typed on. What is typed back may or may not give the name as it was.
			cur = sweepFragments[pickIndex(sweepFragments.length)];
			caret = cur.length;
			steps.push({ after: cur, caret });
			const symbols = [...cur].flatMap((c, k) => (c === '#' || c === '@' ? [k] : []));
			if (symbols.length === 0) continue;
			const start = symbols[pickIndex(symbols.length)];
			const pick = sweepOptions[pickIndex(sweepOptions.length)];
			steps.push({ pick, start, end: caret });
			cur = cur.slice(0, start) + pick.text + ' ' + cur.slice(caret);
			caret = start + pick.text.length + 1;
			cur = cur.slice(0, caret - 1) + cur.slice(caret);
			caret--;
			steps.push({ after: cur, caret });
			for (const ch of sweepWords[pickIndex(sweepWords.length)]) {
				insert(caret, ch);
				caret++;
				steps.push({ after: cur, caret });
			}
		} else {
			// A pick from the list: the symbol before the caret, up to the caret, replaced by the name and a space.
			const symbols = [...cur.slice(0, caret)].flatMap((c, k) => (c === '#' || c === '@' ? [k] : []));
			if (symbols.length === 0) continue;
			const start = symbols[pickIndex(symbols.length)];
			const pick = sweepOptions[pickIndex(sweepOptions.length)];
			steps.push({ pick, start, end: caret });
			cur = cur.slice(0, start) + pick.text + ' ' + cur.slice(caret);
			caret = start + pick.text.length + 1;
		}
	}
	return steps;
}

/** What must hold of the field after a step: properties 1, 2, 2b, 3 and 6, named in the body. */
function sweepChecks(end: Typed, base: EditBase, picked: boolean): string[] {
	const why: string[] = [];
	const value = { body: end.text, picks: end.picks };
	const changed = editChanged(value, base);
	const wire = editWire(value, base);
	// 1. Marked changed: what Save sends differs from what is stored.
	if (changed && wire === base.stored) why.push('marked changed, but Save sends the stored body');
	// 2. Words as opened, nothing picked from the list: unchanged.
	if (!picked && end.text === base.words && changed) why.push('words as opened, nothing picked, marked changed');
	// 2b. Words as opened, and no standing pick that is new: unchanged (the converse of 3).
	const shown = trimmedWords(end.text, end.picks);
	const newStanding = shown.picks.filter(
		(p) => standsAt(shown.words, p) && !base.picks.some((b) => b.at === p.at && b.token === p.token),
	);
	if (shown.words === base.words && newStanding.length === 0 && changed) {
		why.push('words as opened, no new standing pick, marked changed');
	}
	// 6. Words changed from the opening: what is sent is what main sends, applyPickedMentions over the field's picks.
	if (shown.words !== base.words && wire !== applyPickedMentions(shown.words, shown.picks)) {
		why.push(`words changed, but Save sends ${wire}, not ${applyPickedMentions(shown.words, shown.picks)}`);
	}
	// 3. Marked unchanged: no standing pick points anywhere but where the stored body does.
	if (!changed) {
		for (const p of shown.picks) {
			if (standsAt(shown.words, p) && !base.picks.some((b) => b.at === p.at && b.token === p.token)) {
				why.push(`marked unchanged, but ${p.text} stands at ${p.at}, where the stored body has no such name`);
			}
		}
	}
	return why;
}

describe('an edit, generated: the rules hold for random sequences of the real steps', () => {
	it('holds over 4000 sequences from a fixed seed', () => {
		const rand = seeded(20261229);
		const failures: { stored: string; steps: Step[]; why: string[] }[] = [];
		for (let n = 0; n < 4000; n++) {
			const stored = sweepStored[Math.floor(rand() * sweepStored.length)];
			const opened = namesForEdit(stored, tablePlayers, sweepAssets);
			const base = editBaseOf(stored, opened.text, opened.picks);
			// A draft: its picks have lost their places.
			const draft = rand() < 0.25;
			const startPicks = draft ? opened.picks.map(({ at: _at, ...p }) => p) : opened.picks;
			const steps = sweepSteps(opened.text, rand);
			let end: Typed = { text: opened.text, picks: startPicks };
			let picked = false;
			const why: string[] = [];
			steps.forEach((step, k) => {
				if ('pick' in step) picked = true;
				const next = runSteps(end, [step]);
				// 0. A change that leaves the text as it was leaves the picks as they were (a letter typed over itself).
				if (!('pick' in step) && step.after === end.text && JSON.stringify(next.picks) !== JSON.stringify(end.picks)) {
					why.push(`after step ${k + 1}: a change that left the text as it was moved the picks`);
				}
				end = next;
				// The other properties, after every step: what the field holds now.
				for (const w of sweepChecks(end, base, picked)) why.push(`after step ${k + 1}: ${w}`);
			});
			if (why.length > 0) failures.push({ stored, steps, why });
		}
		expect({ count: failures.length, first: failures.slice(0, 5) }).toEqual({ count: 0, first: [] });
	});
});
