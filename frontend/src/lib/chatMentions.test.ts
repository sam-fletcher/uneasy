import { describe, expect, it } from 'vitest';
import type { Asset, ChatPost, Player, Scene, ScenePeerView } from '#lib/api/index.js';
import {
	applyPickedMentions,
	assetGroups,
	asVoice,
	closeUpAfterPick,
	composeAffix,
	dismissalFor,
	filterMentionOptions,
	findMentionTrigger,
	hasOwnQuotes,
	insertPick,
	isSettled,
	mentionLayer,
	mentionList,
	mentionsPlayer,
	movePicks,
	parseMentionSegments,
	pickedMention,
	pickList,
	recentlyNamed,
	savedEdit,
	saysFrame,
	scenePeerAssets,
	shiftPicks,
	shownAssetGroups,
	trimmedWords,
	type MentionOption,
	type PickedMention,
} from './chatMentions';
import { sceneSpeakerOf } from './controlledPeers';

const player = (id: number, name: string): Player =>
	({ id, display_name: name, token_color: null, seat_order: id }) as Player;
const peer = (id: number, owner: number, name: string, over: Partial<Asset> = {}): Asset =>
	({ id, owner_id: owner, name, asset_type: 'peer', is_main_character: false, is_destroyed: false, ...over }) as Asset;

const players = [player(1, 'Ash'), player(2, 'Wren'), player(3, 'otto')];
const scene = { id: 9, kind: 'turn', focus_player_id: 1 } as Scene;

describe('parseMentionSegments', () => {
	it('splits text and tokens in order', () => {
		expect(parseMentionSegments('Hello <@p:2>, meet <@a:14>!')).toEqual([
			{ kind: 'text', text: 'Hello ' },
			{ kind: 'player', id: 2 },
			{ kind: 'text', text: ', meet ' },
			{ kind: 'peer', id: 14 },
			{ kind: 'text', text: '!' },
		]);
	});

	it('leaves any other <@…> text literal, like the server', () => {
		for (const body of ['<@x:1>', '<@p:>', '<@p:1', '<@p: 1>', '<@P:1>', '<@a:1x>', '@p:1']) {
			expect(parseMentionSegments(body)).toEqual([{ kind: 'text', text: body }]);
		}
	});

	it('keeps hostile text as text: nothing here ever builds markup', () => {
		const segs = parseMentionSegments('<@p:1><script>alert(1)</script><@a:2>');
		expect(segs).toEqual([
			{ kind: 'player', id: 1 },
			{ kind: 'text', text: '<script>alert(1)</script>' },
			{ kind: 'peer', id: 2 },
		]);
	});

	it('keeps an empty body and an all-token body sane', () => {
		expect(parseMentionSegments('')).toEqual([]);
		expect(parseMentionSegments('<@p:1><@p:2>')).toHaveLength(2);
	});
});

describe('mentionsPlayer', () => {
	it('reads the server list, for this player only', () => {
		expect(mentionsPlayer({ mentioned_player_ids: [2, 3] }, 2)).toBe(true);
		expect(mentionsPlayer({ mentioned_player_ids: [2, 3] }, 1)).toBe(false);
		expect(mentionsPlayer({}, 1)).toBe(false);
		expect(mentionsPlayer({ mentioned_player_ids: [1] }, null)).toBe(false);
	});
});

describe('who can speak for a peer (handler/scenes.go sceneSpeakerOf)', () => {
	const rows: ScenePeerView[] = [
		{ peer_asset_id: 20, controller_player_id: 2 },
		{ peer_asset_id: 21, controller_player_id: null },
	];
	it("is the scene peer's controller", () => {
		expect(sceneSpeakerOf(scene, rows, peer(20, 3, 'Lord Bram'))).toBe(2);
	});
	it('is nobody for an unclaimed peer, its owner included', () => {
		expect(sceneSpeakerOf(scene, rows, peer(21, 3, 'Lady Wren'))).toBeNull();
	});
	it("is the owner for the turn-scene focus player's main character, which has no row", () => {
		expect(sceneSpeakerOf(scene, rows, peer(30, 1, 'Ash MC', { is_main_character: true }))).toBe(1);
	});
	it("does not give a plan-scene's missing row the main-character shortcut", () => {
		const planScene = { ...scene, kind: 'plan' } as Scene;
		expect(sceneSpeakerOf(planScene, rows, peer(30, 1, 'Ash MC', { is_main_character: true }))).toBeNull();
	});
	it("is nobody for another player's main character without a row, or outside a scene", () => {
		expect(sceneSpeakerOf(scene, rows, peer(31, 2, 'Wren MC', { is_main_character: true }))).toBeNull();
		expect(sceneSpeakerOf(null, rows, peer(20, 3, 'Lord Bram'))).toBeNull();
	});
});

describe('the @ list per persona', () => {
	const assets = [
		peer(10, 1, 'Ash MC', { is_main_character: true }),
		peer(20, 3, 'Lord Bram'),
		peer(21, 3, 'Lady Wren'),
		peer(22, 2, 'Fallen Knight', { is_destroyed: true }),
		peer(23, 2, 'Not Here'),
	];
	const rows: ScenePeerView[] = [
		{ peer_asset_id: 20, controller_player_id: 2 },
		{ peer_asset_id: 21, controller_player_id: null },
		{ peer_asset_id: 22, controller_player_id: 2 },
	];
	const base = { currentPlayerID: 2, players, assets, scene, scenePeers: rows };

	it("as a peer: the scene's other peers, never the one you speak as", () => {
		const list = mentionList({ ...base, speakingAsAssetID: 20 });
		expect(list.heading).toBe('Peers in this scene');
		expect(list.options.map((o) => o.name)).toEqual(['Lady Wren', 'Ash MC']);
	});

	it('as a peer: includes the focus main character that has no row, and skips destroyed and absent peers', () => {
		const names = mentionList({ ...base, speakingAsAssetID: 20 }).options.map((o) => o.name);
		expect(names).toContain('Ash MC');
		expect(names).not.toContain('Fallen Knight');
		expect(names).not.toContain('Not Here');
	});

	it('as a peer: a peer nobody speaks for is listed but disabled', () => {
		const opts = mentionList({ ...base, speakingAsAssetID: 20 }).options;
		expect(opts.find((o) => o.name === 'Lady Wren')?.disabled).toBe(true);
		expect(opts.find((o) => o.name === 'Ash MC')?.disabled).toBe(false);
	});

	it('as yourself: everyone else at the table, not you', () => {
		const list = mentionList({ ...base, speakingAsAssetID: null });
		expect(list.heading).toBe('Players at this table');
		expect(list.options.map((o) => [o.kind, o.name])).toEqual([
			['player', 'Ash'],
			['player', 'otto'],
		]);
		expect(list.options.every((o) => !o.disabled)).toBe(true);
	});

	it('follows the persona: the same scene gives each persona its own list', () => {
		const asPeer = mentionList({ ...base, speakingAsAssetID: 20 }).options;
		const asSelf = mentionList({ ...base, speakingAsAssetID: null }).options;
		expect(asPeer.some((o) => o.kind === 'player')).toBe(false);
		expect(asSelf.some((o) => o.kind === 'peer')).toBe(false);
	});

	it('has no peers outside a scene', () => {
		expect(scenePeerAssets(null, rows, assets)).toEqual([]);
	});
});

describe('filterMentionOptions', () => {
	const opt = (name: string): MentionOption => ({ kind: 'peer', id: 1, name, ownerID: 1, disabled: false });
	const options = [opt('Lady Wren'), opt('Lord Bram'), opt('Wrenfield')];
	it('matches any word of a name, case-insensitively', () => {
		expect(filterMentionOptions(options, 'wren').map((o) => o.name)).toEqual(['Lady Wren', 'Wrenfield']);
		expect(filterMentionOptions(options, 'LO').map((o) => o.name)).toEqual(['Lord Bram']);
		expect(filterMentionOptions(options, 'bram').map((o) => o.name)).toEqual(['Lord Bram']);
	});
	it('matches across words once a space is typed', () => {
		expect(filterMentionOptions(options, 'lady w').map((o) => o.name)).toEqual(['Lady Wren']);
		expect(filterMentionOptions(options, 'lady z')).toEqual([]);
	});
	it('does not match the middle of a word', () => {
		expect(filterMentionOptions(options, 'ren')).toEqual([]);
	});
	it('starts a word after a hyphen, a bracket or an opening quote, not after an apostrophe', () => {
		const odd = [opt('Ash-Crown'), opt('The Monarch (seeded)'), opt('Tam ‘Crow’ Fen'), opt("O'Brien")];
		const found = (q: string) => filterMentionOptions(odd, q).map((o) => o.name);
		expect(found('crown')).toEqual(['Ash-Crown']);
		expect(found('seeded')).toEqual(['The Monarch (seeded)']);
		expect(found('crow')).toEqual(['Ash-Crown', 'Tam ‘Crow’ Fen']);
		expect(found('brien')).toEqual([]);
	});
	it('shows everyone for a bare @', () => {
		expect(filterMentionOptions(options, '')).toHaveLength(3);
	});
});

describe('findMentionTrigger', () => {
	it('opens on an @ at the start or after whitespace', () => {
		expect(findMentionTrigger('@', 1)).toEqual({ start: 0, query: '', symbol: '@' });
		expect(findMentionTrigger('hi @wr', 6)).toEqual({ start: 3, query: 'wr', symbol: '@' });
		expect(findMentionTrigger('hi\n@wr', 6)).toEqual({ start: 3, query: 'wr', symbol: '@' });
	});
	it('stays closed for an @ inside a word, a line break between, or a space right after it', () => {
		expect(findMentionTrigger('mail me@home', 12)).toBeNull();
		expect(findMentionTrigger('@wr\nnext', 8)).toBeNull();
		expect(findMentionTrigger('at @ five', 5)).toBeNull();
		expect(findMentionTrigger('no at sign', 10)).toBeNull();
	});
	it('reads only up to the caret', () => {
		expect(findMentionTrigger('@Wren is here', 3)).toEqual({ start: 0, query: 'Wr', symbol: '@' });
	});
});

describe('picked names become tokens on send', () => {
	const wren = pickedMention({ kind: 'player', id: 2, name: 'Wren', ownerID: 2, disabled: false });
	const lady = pickedMention({ kind: 'peer', id: 21, name: 'Lady Wren', ownerID: 3, disabled: false });

	it('builds the plain text and the token', () => {
		expect(wren).toEqual({ text: '@Wren', token: '<@p:2>' });
		expect(lady).toEqual({ text: '@Lady Wren', token: '<@a:21>' });
	});

	it('inserts the plain name and a space in place of the @query', () => {
		const out = insertPick('hi @wr there', { start: 3 }, 6, wren, 5000);
		expect(out).toEqual({ text: 'hi @Wren  there', caret: 9 });
	});

	it('refuses an insert past the limit', () => {
		expect(insertPick('@w', { start: 0 }, 2, wren, 5)).toBeNull();
	});

	it('turns each name still present, verbatim, into its token', () => {
		expect(applyPickedMentions('Well met, @Lady Wren, and @Wren!', [lady, wren])).toBe(
			'Well met, <@a:21>, and <@p:2>!',
		);
	});

	it('leaves a name the player edited as plain text, pinging nobody', () => {
		expect(applyPickedMentions('Well met, @Lady Wrenn.', [lady])).toBe('Well met, @Lady Wrenn.');
		expect(applyPickedMentions('Well met, @Lad Wren.', [lady])).toBe('Well met, @Lad Wren.');
	});

	it('matches a whole name only', () => {
		expect(applyPickedMentions('@Wrenfield and x@Wren', [wren])).toBe('@Wrenfield and x@Wren');
		expect(applyPickedMentions('(@Wren)', [wren])).toBe('(<@p:2>)');
	});

	it('prefers the longer name when one picked name starts another', () => {
		const lad = pickedMention({ kind: 'peer', id: 5, name: 'Lady', ownerID: 3, disabled: false });
		expect(applyPickedMentions('@Lady Wren and @Lady', [lad, lady])).toBe('<@a:21> and <@a:5>');
	});

	it('hands two same-named picks their occurrences in the order picked', () => {
		const peerWren = pickedMention({ kind: 'peer', id: 40, name: 'Wren', ownerID: 3, disabled: false });
		expect(applyPickedMentions('@Wren then @Wren', [wren, peerWren])).toBe('<@p:2> then <@a:40>');
	});

	it('treats regex characters in a name as text', () => {
		const odd = pickedMention({ kind: 'peer', id: 6, name: 'Mr. (X)+', ownerID: 3, disabled: false });
		expect(applyPickedMentions('hello @Mr. (X)+!', [odd])).toBe('hello <@a:6>!');
	});

	it('does nothing without picks', () => {
		expect(applyPickedMentions('plain @Wren', [])).toBe('plain @Wren');
	});
});

describe('Says and Does in the box', () => {
	it('Says frames the words in grey curly quotes, a grey “…” while empty', () => {
		expect(composeAffix('says', 'Lord Bram', '')).toEqual({ prefix: '“', suffix: '”', empty: '…' });
		expect(composeAffix('says', 'Lord Bram', '   ')).toEqual({ prefix: '“', suffix: '”', empty: '…' });
		expect(composeAffix('says', 'Lord Bram', 'Well met')).toEqual({ prefix: '“', suffix: '”', empty: '' });
	});

	it('hides the grey quotes once the words carry their own', () => {
		for (const t of ['"Well met"', '“Well met”', '"Well met”', '  “Well met”  ']) {
			expect(composeAffix('says', 'Lord Bram', t)).toEqual({ prefix: '', suffix: '', empty: '' });
		}
	});

	it('keeps the grey quotes while only one end is quoted', () => {
		for (const t of ['"Well met', 'Well met"', '"']) {
			expect(composeAffix('says', 'Lord Bram', t)?.prefix).toBe('“');
		}
	});

	it("Does starts with the peer's name in grey, then “…” while empty", () => {
		expect(composeAffix('does', 'Lord Bram', '')).toEqual({ prefix: 'Lord Bram ', suffix: '', empty: '…' });
		expect(composeAffix('does', 'Lord Bram', 'bows')).toEqual({ prefix: 'Lord Bram ', suffix: '', empty: '…' });
	});

	it('has no frame as yourself', () => {
		expect(composeAffix(null, null, 'hi')).toBeNull();
		expect(composeAffix('says', null, 'hi')).toBeNull();
	});
});

describe('Says in the feed', () => {
	it('adds curly quotes unless the body has its own', () => {
		expect(saysFrame('Well met')).toEqual({ open: '“', close: '”' });
		expect(saysFrame('"Well met"')).toEqual({ open: '', close: '' });
		expect(saysFrame('“Well met”')).toEqual({ open: '', close: '' });
	});
	it('hasOwnQuotes needs two ends', () => {
		expect(hasOwnQuotes('"')).toBe(false);
		expect(hasOwnQuotes('""')).toBe(true);
	});
});

describe('asVoice', () => {
	it('reads the server value and nothing else', () => {
		expect(asVoice('says')).toBe('says');
		expect(asVoice('does')).toBe('does');
		expect(asVoice(null)).toBeNull();
		expect(asVoice(undefined)).toBeNull();
		expect(asVoice('shouts')).toBeNull();
	});
});

describe('dismissalFor', () => {
	it('keeps an Escape while the same "@" is still being typed at', () => {
		expect(dismissalFor(0, { start: 0, query: '', symbol: '@' })).toBe(0);
		expect(dismissalFor(0, { start: 0, query: 'bo', symbol: '@' })).toBe(0);
	});

	it('forgets it when the "@" is gone (a send clears the box)', () => {
		expect(dismissalFor(0, null)).toBeNull();
	});

	it('forgets it when the caret is at a different "@"', () => {
		expect(dismissalFor(0, { start: 9, query: '', symbol: '@' })).toBeNull();
	});

	it('has nothing to forget when nothing was dismissed', () => {
		expect(dismissalFor(null, { start: 0, query: '', symbol: '@' })).toBeNull();
		expect(dismissalFor(null, null)).toBeNull();
	});
});

describe('picks and edits read back from the device', () => {
	const pick = { text: '@Lady Wren', token: '<@a:4>' };

	it('takes a list of picks, and an edit holding one', () => {
		expect(pickList([pick])).toEqual([pick]);
		expect(savedEdit({ body: 'hi', picks: [pick] })).toEqual({ body: 'hi', picks: [pick] });
	});

	it.each([null, {}, 'x', [null], [{ text: '@Lady Wren' }]])('turns %j down', (stored) => {
		expect(pickList(stored)).toBeNull();
		expect(savedEdit(stored)).toBeNull();
		expect(savedEdit({ body: 'hi', picks: stored })).toBeNull();
	});
});

describe('a "#" token names an asset', () => {
	it('is read with its "#", which is never drawn; a "#" before a player is just text', () => {
		expect(parseMentionSegments('#<@a:4> ##<@a:5> #<@p:2>')).toEqual([
			{ kind: 'named', id: 4 },
			{ kind: 'text', text: ' #' },
			{ kind: 'named', id: 5 },
			{ kind: 'text', text: ' #' },
			{ kind: 'player', id: 2 },
		]);
	});

	it('opens a trigger like "@", and not in the middle of a word', () => {
		expect(findMentionTrigger('see #Mil', 8)).toEqual({ start: 4, query: 'Mil', symbol: '#' });
		expect(findMentionTrigger('C# is', 5)).toBeNull();
		expect(findMentionTrigger('@a #b', 5)).toEqual({ start: 3, query: 'b', symbol: '#' });
	});

	it('is what "Named lately" is read from: player posts, newest first, each once', () => {
		const post = (id: number, body: string, over: Partial<ChatPost> = {}) =>
			({ id, body, author_id: 1, ...over }) as ChatPost;
		const posts = [
			post(1, '#<@a:1> then #<@a:2>'),
			post(3, '#<@a:3>, <@a:9>'),
			post(2, '#<@a:1>'),
			post(4, '#<@a:4>', { deleted_at: '2026-12-27T00:00:00Z' }),
			post(5, '#<@a:5>', { author_id: null }),
		];
		expect(recentlyNamed(posts)).toEqual([3, 1, 2]);
	});
});

describe('the assets "#" lists', () => {
	const assets = [
		peer(30, 3, 'Otto Old', { asset_type: 'holding' }),
		peer(10, 1, 'Ash Home', { asset_type: 'holding' }),
		peer(20, 2, 'Wren Ring', { asset_type: 'artifact' }),
		peer(21, 2, 'Wren MC', { is_main_character: true }),
		peer(11, 1, 'The Miller’s Silence'),
		peer(31, 3, 'Burned Barn', { is_destroyed: true }),
		peer(32, 3, 'Café Róse'),
	];
	const at = { ...scene, location_holding_id: 10 } as Scene;
	const groups = (recentIDs: number[] = [], sc: Scene | null = at) =>
		assetGroups({ assets, players, currentPlayerID: 2, scene: sc, recentIDs });
	const shown = (q: string, recent: number[] = []) => shownAssetGroups(groups(recent), q);
	const names = (gs: ReturnType<typeof shown>) => gs.map((g) => [g.heading, g.options.map((o) => o.name)]);

	it('puts the scene, the last three named, yours, then each player’s, each asset once', () => {
		expect(names(shown('', [30, 10, 31, 20, 11, 32]))).toEqual([
			['This scene', ['Ash Home']],
			// The place is already listed, and a destroyed one takes none of the three.
			['Named lately', ['Otto Old', 'Wren Ring']],
			['Yours', ['Wren MC']],
			['Ash’s', ['The Miller’s Silence']],
			['otto’s', ['Café Róse']],
		]);
	});

	it('has no "This scene" for a typed place or a plan’s scene', () => {
		expect(groups([], { ...at, location_holding_id: null })[0].heading).toBe('Yours');
	});

	it('shows a destroyed asset only once part of its name is typed, last', () => {
		expect(shown('').flatMap((g) => g.options.map((o) => o.name))).not.toContain('Burned Barn');
		expect(names(shown('b'))).toEqual([[null, ['Burned Barn']]]);
		const barnAndMiller = shownAssetGroups(
			[{ heading: 'x', options: [...groups()[2].options, ...shown('barn')[0].options] }],
			'',
		);
		expect(barnAndMiller[0].options.map((o) => o.name)).not.toContain('Burned Barn');
	});

	it('finds a name whichever way its apostrophes and accents are typed', () => {
		for (const q of ["miller's", 'MILLER’S', 'miller‘s']) {
			expect(
				shown(q)[0].options.map((o) => o.name),
				q,
			).toEqual(['The Miller’s Silence']);
		}
		expect(shown('rose')[0].options.map((o) => o.name)).toEqual(['Café Róse']);
		expect(shown('cafe ro')[0].options.map((o) => o.name)).toEqual(['Café Róse']);
	});
});

describe('the layer over the box', () => {
	const assets = [peer(20, 3, 'Lord Bram'), peer(30, 3, 'The Mill', { asset_type: 'holding' })];
	const layer = (text: string, over: Partial<Parameters<typeof mentionLayer>[0]> = {}) => {
		const trigger = findMentionTrigger(text, text.length)!;
		return mentionLayer({
			trigger,
			speakingAsAssetID: null,
			currentPlayerID: 2,
			players,
			assets,
			scene,
			scenePeers: [],
			recentIDs: [],
			...over,
		});
	};

	it('has the two tabs, the ping one named for who you speak as', () => {
		expect(layer('@')?.tabs).toEqual({ ping: 'Ping a player', name: 'Name an asset' });
		expect(layer('@', { speakingAsAssetID: 20 })?.tabs?.ping).toBe('Ping a peer');
		expect(layer('#')?.tab).toBe('name');
	});

	it('stays up, saying so, while only the other tab has a match, and closes when neither has', () => {
		const mill = layer('@mill')!;
		expect([mill.tab, mill.options, mill.empty]).toEqual(['ping', [], 'No player by that name']);
		expect(layer('@mill', { speakingAsAssetID: 20 })?.empty).toBe('No peer here by that name');
		expect(layer('#otto')?.empty).toBe('No asset by that name');
		expect(layer('@zzz')).toBeNull();
		expect(layer('#zzz')).toBeNull();
	});

	it('opens for a bare symbol even with nobody to name', () => {
		expect(layer('@', { speakingAsAssetID: 20 })?.empty).toBe('Nobody here to ping');
	});

	it('leaves out a main character nobody has named, so the lobby has no tabs', () => {
		const unnamed = [1, 2].map((id) => peer(40 + id, id, '[Main Character]', { is_main_character: true }));
		expect(layer('@', { assets: unnamed })?.tabs).toBeNull();
		expect(layer('#', { assets: unnamed })).toBeNull();
		const oneMade = layer('#', { assets: [...unnamed, ...assets] })!;
		expect(oneMade.options.map((o) => o.name)).toEqual(['Lord Bram', 'The Mill']);
	});

	it('before any asset exists has no tabs, and "#" opens nothing', () => {
		expect(layer('@', { assets: [] })?.tabs).toBeNull();
		expect(layer('@', { assets: [] })?.options.map((o) => o.name)).toEqual(['Ash', 'otto']);
		expect(layer('#', { assets: [] })).toBeNull();
		expect(layer('@zzz', { assets: [] })).toBeNull();
	});
});

describe('a picked name is settled until it is edited', () => {
	const mill: PickedMention = { text: '#The Mill', token: '#<@a:1>', at: 4 };
	const settled = (text: string, caret = text.length) => isSettled(text, findMentionTrigger(text, caret)!, [mill]);

	it('keeps the list shut on it, the longer name it begins notwithstanding', () => {
		expect(settled('see #The Mill ')).toBe(true);
		expect(settled('see #The Mill at dawn')).toBe(true);
		expect(settled('see #The Mill', 8)).toBe(true);
		expect(settled('see #The Mill’s ')).toBe(true);
	});

	it('opens again once it is edited, and for another name typed after it', () => {
		expect(settled('see #The Mil')).toBe(false);
		expect(settled('see #The Mills')).toBe(false);
		expect(settled('see #The Mill #The Mi')).toBe(false);
		expect(isSettled('see #The Mill ', findMentionTrigger('see #The Mill ', 14)!, [{ ...mill, at: undefined }])).toBe(
			false,
		);
	});
});

describe('picks keep their own names as the words change', () => {
	const a: PickedMention = { text: '#Mill', token: '#<@a:1>', at: 6 };
	const b: PickedMention = { text: '#Mill', token: '#<@a:2>', at: 0 };

	it('moves with what goes in or out before it, and loses its place when edited', () => {
		expect(movePicks('#Mill #Mill', 'so #Mill #Mill', 3, [a, b]).map((p) => p.at)).toEqual([9, 3]);
		expect(movePicks('#Mill #Mill', '#Mill #Mil', 10, [a, b]).map((p) => p.at)).toEqual([undefined, 0]);
		// Deleting the first of two: the caret says which.
		expect(movePicks('#Mill #Mill', '#Mill', 0, [a, b]).map((p) => p.at)).toEqual([0, undefined]);
		// A "#" typed before a "#": the caret says it went in before the name.
		expect(movePicks('#Mill', '##Mill', 1, [b]).map((p) => p.at)).toEqual([1]);
	});

	it('gives two assets of one name their own token, though picked out of order', () => {
		expect(applyPickedMentions('#Mill #Mill', [a, b])).toBe('#<@a:2> #<@a:1>');
		const shifted = trimmedWords('  #Mill #Mill ', shiftPicks([a, b], 2));
		expect(applyPickedMentions(shifted.words, shifted.picks)).toBe('#<@a:2> #<@a:1>');
	});
});

describe('a "#" typed before a picked @name', () => {
	const ott: PickedMention = { text: '@Ser Ott', token: '<@a:7>', at: 1 };
	it('does not stop the ping: a space goes between', () => {
		expect(applyPickedMentions('#@Ser Ott', [ott])).toBe('# <@a:7>');
		expect(applyPickedMentions('#@Wren', [{ text: '@Wren', token: '<@p:2>' }])).toBe('#<@p:2>');
	});

	it('leaves a picked #name as it is, however it is typed', () => {
		expect(applyPickedMentions('#Ser Ott', [{ text: '#Ser Ott', token: '#<@a:7>', at: 0 }])).toBe('#<@a:7>');
	});
});

describe('punctuation right after a pick takes its space', () => {
	// "The Rose " as the pick left it, the space at 9.
	const base = '#The Rose ';
	const typed = (more: string) => closeUpAfterPick(base, 9, base + more)?.text ?? null;

	it('closes up for punctuation that closes, and an apostrophe', () => {
		for (const c of ['.', ',', ';', ':', '!', '?', '…', ')', ']', '”', "'", '’']) {
			expect(typed(c), c).toBe(`#The Rose${c}`);
		}
		expect(typed('‘')).toBe('#The Rose’');
		expect(typed('’s ')).toBe('#The Rose’s ');
		expect(closeUpAfterPick(base, 9, `${base}.`)?.caret).toBe(10);
	});

	it('keeps it for anything else, and for a space the player typed', () => {
		for (const c of ['a', '#', '@', '(', '“', '-', '—', '"', ' ', ' .']) expect(typed(c), c).toBeNull();
	});

	it('is told from the text, however it was put in', () => {
		// A double space turned into ". " by the phone replaces the space: nothing left to do.
		expect(closeUpAfterPick(base, 9, '#The Rose. ')).toBeNull();
		// Words after it are kept.
		expect(closeUpAfterPick('#Mill there', 5, '#Mill .there')?.text).toBe('#Mill.there');
		expect(closeUpAfterPick('#Mill ', 5, '#Mil')).toBeNull();
	});
});
