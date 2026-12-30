import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import SceneDetailsPanel from './SceneDetailsPanel.svelte';
import { declarations, styleOf } from './shared/cssTestKit';
import { text } from '#lib/testing/html.js';

/*
 * The scene details panel, rendered through svelte/server (no jsdom). Pinned:
 *   - the scene reads as a sentence of cards: the time, AT and the place, WITH and
 *     those present, then who sets the scene and the situation (DECISIONS,
 *     "Setting a scene"); a scene with no situation draws no setter line, and
 *     its old prompt is not drawn here;
 *   - every card says who plays it, or "Not claimed in chat yet" ("Nobody is playing
 *     them" once everyone without a character has sat out), and there is no Take over:
 *     a peer is claimed in chat;
 *   - what each viewer is offered below the situation, and which button is filled
 *     (DECISIONS, "Who the scene waits on");
 *   - nothing is boxed but the cards and the buttons.
 */

const SOURCE = readFileSync(join(__dirname, 'SceneDetailsPanel.svelte'), 'utf8');

// A destroyed peer stays in the scene's peer list and in the live asset list
// (flagged); it must not render as a live card.
const peerAsset = (id: number, name: string, is_destroyed: boolean, owner_id = 1) =>
	({
		id,
		name,
		owner_id,
		asset_type: 'peer',
		is_main_character: false,
		is_destroyed,
		is_leveraged: false,
		marginalia: [],
	}) as never;
const scenePeer = (peer_asset_id: number, controller_player_id: number | null = null) =>
	({ peer_asset_id, controller_player_id }) as never;

const players = [
	{ id: 1, display_name: 'ravi', seat_order: 1, token_color: null },
	{ id: 2, display_name: 'sol', seat_order: 2, token_color: null },
] as never;

const baseScene = { id: 1, focus_player_id: 2, location_holding_id: null, time_elapsed: 'hours' };

function draw(over: Record<string, unknown> = {}): string {
	return render(SceneDetailsPanel, {
		props: {
			gameID: 1,
			scene: baseScene as never,
			peers: [],
			assets: [],
			players,
			currentPlayerID: 1,
			isFocusPlayer: false,
			onSceneEnded: () => {},
			...over,
		},
	}).body;
}

/** The tags of one kind, whole. */
const tags = (html: string, tag: string) => html.match(new RegExp(`<${tag}\\b[^>]*>`, 'g')) ?? [];
/** The words on screen: no comments, no tags. */
const words = (html: string) => text(html, { trim: false });

describe('SceneDetailsPanel', () => {
	it('lists a live peer but not a destroyed one', () => {
		const body = draw({
			peers: [scenePeer(10), scenePeer(11)],
			assets: [peerAsset(10, 'Livia Liveone', false), peerAsset(11, 'Dead Duncan', true)],
		});
		expect(body).toContain('Livia Liveone');
		expect(body).not.toContain('Dead Duncan');
	});
});

describe('the sentence', () => {
	it('reads time, AT, the place, WITH, then who sets the scene and the situation', () => {
		const html = draw({
			scene: {
				...baseScene,
				location_holding_id: 7,
				time_elapsed: 'days',
				situation: 'Rain on the mill roof.',
			} as never,
			assets: [{ ...(peerAsset(7, 'Sol Keep', false, 2) as object), asset_type: 'holding' } as never],
			peers: [scenePeer(10)],
			players,
		});
		const heads = [...html.matchAll(/<h3 class="([^"]*)">([^<]*)<\/h3>/g)].map((m) => [m[1], m[2]]);
		expect(heads.map((h) => h[1])).toEqual(['At', 'With']);
		for (const [cls] of heads) expect(cls).toContain('choices-header');
		const order = ['Days later', 'At', 'Sol Keep', 'With', 'sets', 'Rain on the mill roof.'].map((w) =>
			words(html).indexOf(w),
		);
		expect(order.every((i) => i >= 0)).toBe(true);
		expect([...order].sort((a, b) => a - b)).toEqual(order);
	});

	it('names the setter in their colour, and shows the situation as quoted text', () => {
		const html = draw({ scene: { ...baseScene, situation: 'Rain on the mill roof.' } as never });
		expect(html).toContain('quoted-text');
		expect(html).toMatch(/class="player-name"[^>]*style="--player-name-color: #8AD00B;?"/i);
		expect(words(html)).toContain('sol sets the scene');
		expect(words(html)).toContain('Rain on the mill roof.');
	});

	it('draws no setter line for a scene with no situation, and nothing at all when it has no prompt either', () => {
		for (const situation of [undefined, null, '', '   ']) {
			for (const prompt of [undefined, null, '', '  ']) {
				const html = draw({ scene: { ...baseScene, prompt, situation } as never });
				expect(html).not.toContain('quoted-text');
				expect(html).not.toContain('sets the scene');
			}
		}
	});

	it('shows the prompt an older scene was set with in the situation’s place, in the same centred style', () => {
		const html = draw({ scene: { ...baseScene, prompt: 'An old stored prompt.', situation: '' } as never });
		expect(html).toContain('quoted-text');
		expect(words(html)).toContain('The prompt');
		expect(words(html)).toContain('An old stored prompt.');
		expect(html).not.toContain('sets the scene');
	});

	it('shows the situation, not the prompt, when a scene has both', () => {
		const html = draw({ scene: { ...baseScene, prompt: 'An old stored prompt.', situation: 'Rain.' } as never });
		expect(words(html)).toContain('Rain.');
		expect(words(html)).not.toContain('An old stored prompt.');
	});

	it('draws no "Focus:" line and no second naming of the place', () => {
		const html = draw({
			scene: { ...baseScene, location_holding_id: 7, situation: 'x' } as never,
			assets: [{ ...(peerAsset(7, 'Sol Keep', false, 2) as object), asset_type: 'holding' } as never],
		});
		expect(html).not.toContain('Focus');
		expect(html.split('Sol Keep').length - 1).toBe(1);
	});

	it('names a custom place where its card would be, in the sentence', () => {
		const html = draw({ scene: { ...baseScene, location_custom: 'The Orangery' } as never });
		expect(words(html)).toContain('The Orangery');
		expect(html).toContain('custom-place');
		expect(html).not.toContain('📍');
		// Italics mean an asset, and a typed place is not one.
		expect(html).not.toContain('<em');
	});

	it('writes the time as the chip’s words ("Meanwhile" for Simultaneous), or the note as written', () => {
		expect(draw({ scene: { ...baseScene, time_elapsed: 'weeks' } as never })).toMatch(
			/<p class="when[^"]*">Weeks later<\/p>/,
		);
		expect(draw({ scene: { ...baseScene, time_elapsed: 'simultaneous' } as never })).toMatch(
			/<p class="when[^"]*">Meanwhile<\/p>/,
		);
		const note = draw({
			scene: { ...baseScene, time_elapsed: null, time_note: 'Past midnight' } as never,
		});
		expect(note).toMatch(/<p class="when[^"]*">Past midnight<\/p>/);
	});

	it('prints one of the two, never both: a note beside a chip would name a duration nobody picked', () => {
		// The server stores a chip XOR a note, but a scene from before that held
		// both ("Moments later — at night"). The chip wins and the note is not shown.
		const both = draw({
			scene: { ...baseScene, time_elapsed: 'moments', time_note: 'at night' } as never,
		});
		expect(both).toMatch(/<p class="when[^"]*">Moments later<\/p>/);
		expect(both).not.toContain('at night');
	});

	it("draws a plan-scene's missing time as nothing, not an empty slot", () => {
		const html = draw({ scene: { ...baseScene, time_elapsed: null, time_note: null } as never });
		expect(html).not.toContain('class="when');
	});
});

describe('who plays each card', () => {
	const unclaimed = {
		peers: [scenePeer(10)],
		assets: [peerAsset(10, 'Livia Liveone', false)],
	};

	it('says who plays a peer: you, someone else, or "Not claimed in chat yet"', () => {
		const mixed = draw({
			peers: [scenePeer(10), scenePeer(11, 1), scenePeer(12, 2)],
			assets: [peerAsset(10, 'Ten', false), peerAsset(11, 'Eleven', false), peerAsset(12, 'Twelve', false)],
		});
		expect(mixed).toContain('Not claimed in chat yet');
		expect(mixed).not.toContain('Unclaimed');
		// "sol" is a <PlayerName>, its own span, so read the words with the tags gone.
		const text = words(mixed);
		expect(text).toContain('Played by you');
		expect(text).toContain('Played by sol');
		expect(mixed).toMatch(/Played by [\s\S]*?<span class="player-name"[^>]*>(?:<!--[\s\S]*?-->)*sol/);
	});

	it('says "Nobody is playing them" instead once everyone who could has sat out', () => {
		const peers = { peers: [scenePeer(10)], assets: [peerAsset(10, 'Livia Liveone', false)] };
		const sat = draw({ ...peers, turn: { cast: [], nothing_to_add: [], sitting_out: [1], nobody_playing: true } });
		expect(sat).toContain('Nobody is playing them');
		expect(sat).not.toContain('Not claimed in chat yet');
	});

	it('has no Take over, for anyone: a peer is claimed by speaking as them in chat', () => {
		expect(draw(unclaimed)).not.toContain('Take over');
		expect(draw({ ...unclaimed, isFocusPlayer: true, currentPlayerID: 2 })).not.toContain('Take over');
		expect(tags(draw(unclaimed), 'button').filter((b) => b.includes('action-btn'))).toEqual([]);
	});

	it('keeps the old words when the roster has no one to name: "someone" for a controller it cannot find', () => {
		const html = draw({
			peers: [scenePeer(10, 99)],
			assets: [peerAsset(10, 'Ten', false)],
		});
		expect(words(html)).toContain('Played by someone');
		expect(words(html)).not.toContain('Played by ?');
	});
});

/** A turn scene owned by player 2 (sol); player 1 (ravi) is the other. */
const turnOf = (over: Record<string, unknown> = {}) => ({
	cast: [],
	character_free: false,
	nothing_to_add: [],
	sitting_out: [],
	everyone_done: false,
	nobody_playing: false,
	...over,
});
const owner = { isFocusPlayer: true, currentPlayerID: 2 };
/** The buttons in order, as [words, kind]. */
const buttons = (html: string) =>
	[...html.matchAll(/<button\b([^>]*class="action-btn[^"]*"[^>]*)>([\s\S]*?)<\/button>/g)].map(([, attrs, inner]) => [
		words(inner).trim(),
		/\bprimary\b/.test(attrs) ? 'filled' : /\bactive\b/.test(attrs) ? 'ticked' : 'outline',
	]);

describe('what each viewer is offered', () => {
	const mine = turnOf({ cast: [1] });

	it('a player in the scene: the reply filled only on their move, and "Nothing to add"', () => {
		const waited = draw({ turn: mine, actingIDs: [1] });
		expect(buttons(waited)).toEqual([
			['Reply in chat', 'filled'],
			['Nothing to add', 'outline'],
		]);
		expect(words(waited)).toContain('sol decides when the scene ends.');
		expect(waited).not.toContain('End the scene');
		expect(waited).not.toContain('<textarea');
		expect(buttons(draw({ turn: mine, actingIDs: [2] }))[0]).toEqual(['Reply in chat', 'outline']);
	});

	it('once they have pressed: the ticked button, offering the undo', () => {
		const html = draw({ turn: turnOf({ cast: [1], nothing_to_add: [1] }), actingIDs: [2] });
		expect(buttons(html)[1]).toEqual(['Nothing to add ✓ (tap to undo)', 'ticked']);
		expect(html).toMatch(/aria-pressed="true"/);
	});

	it('a player with no character while one is free: claim or sit out, and no word on ending', () => {
		const turn = turnOf({ character_free: true });
		const html = draw({ turn, actingIDs: [1] });
		expect(buttons(html)).toEqual([
			['Claim a character', 'filled'],
			['Sit this one out', 'outline'],
		]);
		expect(words(html)).not.toContain('decides when');
		const out = draw({ turn: { ...turn, sitting_out: [1] }, actingIDs: [2] });
		expect(buttons(out)).toEqual([
			['Claim a character', 'outline'],
			['Sit this one out ✓ (tap to undo)', 'ticked'],
		]);
	});

	it('a player in the scene while a character is free keeps their own two buttons', () => {
		expect(buttons(draw({ turn: turnOf({ cast: [1], character_free: true }), actingIDs: [1] }))[1][0]).toBe(
			'Nothing to add',
		);
	});

	it('anyone else who is not the owner and gets no copy: nothing', () => {
		const html = draw({ turn: turnOf() });
		expect(tags(html, 'button').filter((b) => b.includes('action-btn'))).toEqual([]);
		expect(html).not.toContain('<textarea');
	});
});

describe('the scene owner', () => {
	const states = [
		{
			when: 'not their move',
			turn: turnOf({ cast: [1] }),
			actingIDs: [1],
			reply: 'outline',
			end: 'outline',
		},
		{
			when: 'their move, someone still to answer',
			turn: turnOf({ cast: [1] }),
			actingIDs: [2],
			reply: 'filled',
			end: 'outline',
		},
		{
			when: 'everyone else finished',
			turn: turnOf({ cast: [1], nothing_to_add: [1], everyone_done: true }),
			actingIDs: [2],
			reply: 'outline',
			end: 'filled',
		},
	];
	for (const s of states) {
		it(`${s.when}: reply ${s.reply}, End Scene ${s.end}`, () => {
			const html = draw({ ...owner, turn: s.turn, actingIDs: s.actingIDs });
			expect(buttons(html)).toEqual([
				['Reply in chat', s.reply],
				['End Scene', s.end],
			]);
			expect(words(html)).toContain('When you’re satisfied');
			expect(words(html)).toContain('End the scene');
			expect(words(html)).toContain('A summary for the Public Record');
		});
	}

	// The press is said on its card, as it happens (see the next describe); the line under "End the
	// scene" is gone, so once everyone has pressed nothing is said twice.
	it('names no one under "End the scene", once everyone has pressed', () => {
		const done = turnOf({ cast: [1], nothing_to_add: [1], everyone_done: true });
		const html = draw({
			...owner,
			peers: [scenePeer(10, 1)],
			assets: [peerAsset(10, 'Livia Liveone', false)],
			turn: done,
			actingIDs: [2],
		});
		expect(words(html)).not.toContain('nothing to add.');
		expect(words(html)).not.toContain('has nothing to add');
		expect(words(html)).not.toContain('have nothing to add');
		expect(buttons(html)[1]).toEqual(['End Scene', 'filled']);
		const two = turnOf({ cast: [1, 2], nothing_to_add: [1, 2], everyone_done: true });
		expect(words(draw({ ...owner, turn: two }))).not.toContain('nothing to add.');
	});

	it('keeps the ending while something else holds the row, with no reply and nothing filled', () => {
		expect(buttons(draw({ ...owner, turn: null }))).toEqual([['End Scene', 'outline']]);
	});

	it('asks for the summary in a field capped at 75 characters, End Scene greyed out until there is one', () => {
		const html = draw({ ...owner, turn: turnOf() });
		const field = tags(html, 'textarea')[0];
		expect(field).toContain('id="scene-summary"');
		expect(html).toContain('for="scene-summary"');
		expect(field).toContain('maxlength="75"');
		expect(field).toContain('rows="1"');
		expect(tags(html, 'button').find((b) => b.includes('end-btn'))).toContain('disabled');
	});

	// The watcher's copy is always the owner's screen: the same pieces and words, filled as the
	// owner's are, the field empty.
	it('is what a watcher sees, faded and still', () => {
		const turn = turnOf({ cast: [1] });
		const theirs = draw({ ...owner, turn, actingIDs: [1] });
		const copy = draw({ copy: true, currentPlayerID: 3, turn, actingIDs: [1] });
		expect(
			words(copy).replace('Played by sol', 'Played by you').replace('When sol is satisfied', 'When you’re satisfied'),
		).toBe(words(theirs));
		expect(buttons(copy)).toEqual(buttons(theirs));
		// Only End Scene is natively disabled, as on the owner's own screen: copyGuard makes the reply
		// inert without greying it.
		expect(tags(copy, 'button').find((b) => b.includes('end-btn'))).toContain('disabled');
		expect(tags(copy, 'button').find((b) => b.includes('reply-own'))).not.toContain('disabled');
		expect(tags(copy, 'textarea')[0]).toContain('disabled');
	});

	// "Played by" is a fact (design principle 10): a copy never says "you", even of the watcher's own peer.
	it('names whoever plays a peer in a copy, the watcher included', () => {
		const theirs = { peers: [scenePeer(10, 2)], assets: [peerAsset(10, 'Ten', false)], currentPlayerID: 2 };
		expect(words(draw(theirs))).toContain('Played by you');
		const copy = words(draw({ ...theirs, copy: true }));
		expect(copy).toContain('Played by sol');
		expect(copy).not.toContain('Played by you');
	});

	// The line above "End the scene" speaks to whoever reads it (decisions: "Several players acting").
	it('heads the ending "When you’re satisfied" for the owner, in the bright gold that means you', () => {
		const html = draw({ ...owner, turn: turnOf() });
		expect(words(html)).toContain('When you’re satisfied');
		expect(html).toMatch(/<span class="who-line[^"]*">(?:<!--[\s\S]*?-->|\s)*<span class="who-you[^"]*">/);
	});

	it('names the owner to a watcher, on a line that doesn’t fade with the copy', () => {
		const html = draw({ copy: true, currentPlayerID: 1, turn: turnOf() });
		const line = html.match(/<span class="who-line[^"]*" data-own[^>]*>[\s\S]*?<\/h2>/)?.[0] ?? '';
		expect(words(line)).toContain('When sol is satisfied');
		expect(line).toContain('class="player-name labelled"');
		expect(line).not.toContain('who-you');
		expect(words(html)).not.toContain('When you');
	});

	it('says "someone" to a watcher when the roster can’t find the owner', () => {
		const html = draw({ copy: true, currentPlayerID: 1, turn: turnOf(), players: [] });
		expect(words(html)).toContain('When someone is satisfied');
	});

	it('has a field a thumb can hit, and measures it with its borders so no line is clipped', () => {
		const css = styleOf(SOURCE);
		expect(declarations(css)).toContainEqual({ selector: 'textarea', prop: 'min-height', value: 'var(--size-tap)' });
		// border-box: scrollHeight leaves the borders out, so they are added back.
		expect(SOURCE).toMatch(/scrollHeight \+ \w+\.offsetHeight - \w+\.clientHeight/);
	});
});

// "· nothing to add" on the card whose player has pressed it (DECISIONS, "Who has nothing to add").
describe('nothing to add, on the cards', () => {
	const ravi = { peers: [scenePeer(10, 1)], assets: [peerAsset(10, 'Livia Liveone', false)] };
	const pressed = turnOf({ cast: [1], nothing_to_add: [1] });

	it('shows on the card while the scene still waits on someone else: each press as it happens', () => {
		const html = draw({ ...owner, ...ravi, turn: pressed, actingIDs: [2] });
		expect(words(html)).toContain('Played by ravi · nothing to add');
	});

	it('is not shown for a player who merely spoke last, nor drawn at all with a null turn', () => {
		expect(words(draw({ ...owner, ...ravi, turn: turnOf({ cast: [1] }), actingIDs: [2] }))).not.toContain(
			'nothing to add',
		);
		expect(words(draw({ ...owner, ...ravi, turn: null }))).not.toContain('nothing to add');
	});

	it('is on your own card as "you", and on a watcher’s copy with the name, never "you"', () => {
		const mine = { currentPlayerID: 1, ...ravi, turn: pressed, actingIDs: [2] };
		expect(words(draw(mine))).toContain('Played by you · nothing to add');
		// A watcher who is ravi himself still reads his own card's name, not "you": a copy is never "you".
		const copy = words(draw({ ...mine, copy: true }));
		expect(copy).toContain('Played by ravi · nothing to add');
		expect(copy).not.toContain('Played by you');
	});

	it('is on both cards of a player with two characters', () => {
		const html = draw({
			...owner,
			peers: [scenePeer(10, 1), scenePeer(11, 1)],
			assets: [peerAsset(10, 'Ten', false), peerAsset(11, 'Eleven', false)],
			turn: pressed,
			actingIDs: [2],
		});
		expect(words(html).split('· nothing to add').length - 1).toBe(2);
	});

	it('is not on the card of a player who sat out', () => {
		const html = draw({
			...owner,
			...ravi,
			turn: turnOf({ character_free: true, sitting_out: [1] }),
			actingIDs: [2],
		});
		expect(words(html)).not.toContain('nothing to add');
		expect(words(html)).not.toContain('sat out');
	});
});

describe('the stylesheet', () => {
	const css = styleOf(SOURCE);
	const decls = declarations(css);
	const props = (selector: string) => decls.filter((d) => d.selector === selector).map((d) => d.prop);

	it('boxes nothing of its own: no fill, border, shadow or corner on a group, a heading or a line', () => {
		for (const sel of [
			'.scene-details',
			'.group',
			'.sentence',
			'.when',
			'.custom-place',
			'.peer-list',
			'.moves',
			'.move-row',
			'.note',
		]) {
			const p = props(sel);
			for (const banned of [
				'background',
				'background-color',
				'border',
				'border-top',
				'border-left',
				'border-radius',
				'box-shadow',
				'opacity',
			]) {
				expect(p, `${sel} must not set ${banned}`).not.toContain(banned);
			}
		}
		expect(css).not.toContain('--color-surface-active');
		expect(css).not.toContain('--color-border-warm');
	});

	// A declaration for `selector`, whether the rule names it alone or in a list.
	const value = (selector: string, prop: string) =>
		decls.find(
			(d) =>
				d.prop === prop &&
				d.selector
					.split(',')
					.map((s) => s.trim())
					.includes(selector),
		)?.value;

	it('takes the step sub-heading for AT and WITH, not a heading restyled here', () => {
		expect(SOURCE).toContain("import '#lib/components/plans/planPanel.css'");
		expect(decls.filter((d) => /\.(label|choices-header)\b/.test(d.selector))).toEqual([]);
	});

	it('draws the time deep gold and italic, at the step heading’s size (the nearest token to the ruled 20px)', () => {
		expect(value('.when', 'font-size')).toBe('var(--text-heading)');
		expect(value('.when', 'color')).toBe('var(--color-text-gold)');
		expect(value('.when', 'font-style')).toBe('italic');
		expect(value('.when', 'text-align')).toBe('center');
	});

	it('lets the page scroll the panel, not the panel itself', () => {
		expect(props('.scene-details')).not.toContain('overflow-y');
		expect(props('.scene-details')).not.toContain('overflow');
		expect(decls).toContainEqual({ selector: '.scene-details', prop: 'flex-shrink', value: '0' });
	});

	// The card's button balances its lines and would split a long name; the note opts out of that.
	it('wraps the note under a card as text, and keeps "· nothing to add" whole', () => {
		expect(value('.played-note', 'display')).toBe('block');
		expect(value('.played-note', 'text-wrap')).toBe('wrap');
		expect(value('.nothing', 'white-space')).toBe('nowrap');
	});

	it('writes no colour literal', () => {
		expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
		expect(css).not.toMatch(/\brgba?\(/);
	});
});
