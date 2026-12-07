import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import SceneDetailsPanel from './SceneDetailsPanel.svelte';
import { declarations, styleOf } from './shared/cssTestKit';

/*
 * The scene details panel, rendered through svelte/server (no jsdom). Pinned:
 *   - the scene reads as a sentence of cards: the time, AT and the place, WITH and
 *     those present, then who sets the scene and the situation (DECISIONS,
 *     "Setting a scene"); a scene with no situation draws no setter line, and
 *     its old prompt is not drawn here;
 *   - every card says who plays it, or "Not claimed in chat yet", and there is no
 *     Take over: a peer is claimed in chat;
 *   - the focus player ends the scene with a line for the Public Record, and End
 *     Scene is the one main button, greyed out until there is one;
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
const words = (html: string) =>
	html
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/<[^>]+>/g, ' ')
		.replace(/\s+/g, ' ');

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

describe('ending the scene', () => {
	it('is the focus player’s: End Scene as the one main button, greyed out until there is a line', () => {
		const html = draw({ isFocusPlayer: true, currentPlayerID: 2 });
		const main = tags(html, 'button').filter((b) => b.includes('action-btn'));
		expect(main).toHaveLength(1);
		expect(main[0]).toContain('action-btn primary');
		expect(main[0]).toContain('disabled');
		expect(html).toContain('End Scene');
	});

	it('asks for a line under For the Public Record, in a field capped at 75 characters', () => {
		const html = draw({ isFocusPlayer: true, currentPlayerID: 2 });
		expect(html).toMatch(/<h3 class="choices-header[^"]*">For the Public Record<\/h3>/);
		const field = tags(html, 'textarea')[0];
		expect(field).toContain('aria-label="What happened, in a line?"');
		expect(field).toContain('placeholder="What happened, in a line?"');
		expect(field).toContain('maxlength="75"');
		expect(field).toContain('rows="1"');
	});

	// Ending is a different act from setting the scene up, so it is a section of its own: its
	// heading is the plan sheet's track heading, centred between two hairlines (planPanel.css).
	it('heads the ending like a track on the plan sheet: the name centred between two hairlines', () => {
		for (const html of [draw({ isFocusPlayer: true, currentPlayerID: 2 }), draw({ copy: true })]) {
			expect(html).toMatch(
				/<span class="track-name">\s*<span class="rule"><\/span>\s*<h3 class="choices-header[^"]*">For the Public Record<\/h3>\s*<span class="rule"><\/span>\s*<\/span>/,
			);
		}
		// Reuses planPanel.css's recipe, not a copy of it: the panel imports it and styles no `.track-name`.
		expect(SOURCE).toContain("import '#lib/components/plans/planPanel.css'");
		expect(declarations(styleOf(SOURCE)).filter((d) => /track-name|\.rule/.test(d.selector))).toEqual([]);
	});

	it('sets the ending off with the section gap, not the sub-step gap', () => {
		const d = declarations(styleOf(SOURCE));
		expect(d).toContainEqual({ selector: '.ending', prop: 'margin-top', value: 'var(--space-2)' });
	});

	it('is not offered to a player who is neither the focus player nor watching their screen', () => {
		const html = draw();
		expect(html).not.toContain('End Scene');
		expect(html).not.toContain('For the Public Record');
		expect(html).not.toContain('<textarea');
		expect(html).not.toContain('action-btn primary');
	});

	// "Every player sees one screen" (DECISIONS, "Several players acting"): a watcher's copy
	// has the same pieces in the same words, with the field empty and End Scene greyed out.
	it('is drawn on a watcher’s copy too: the same field and button, the field empty and both disabled', () => {
		const mine = draw({ isFocusPlayer: true, currentPlayerID: 2 });
		const copy = draw({ copy: true });
		expect(words(copy)).toBe(words(mine));
		expect(words(copy)).toContain('For the Public Record');
		expect(words(copy)).toContain('End Scene');
		const field = tags(copy, 'textarea')[0];
		expect(field).toContain('disabled');
		expect(field).not.toContain('value=');
		const main = tags(copy, 'button').filter((b) => b.includes('action-btn primary'));
		expect(main).toHaveLength(1);
		expect(main[0]).toContain('disabled');
	});

	it('has a field a thumb can hit, and measures it with its borders so no line is clipped', () => {
		const css = styleOf(SOURCE);
		expect(declarations(css)).toContainEqual({ selector: 'textarea', prop: 'min-height', value: 'var(--size-tap)' });
		// border-box: scrollHeight leaves the borders out, so they are added back.
		expect(SOURCE).toMatch(/scrollHeight \+ \w+\.offsetHeight - \w+\.clientHeight/);
	});
});

describe('the stylesheet', () => {
	const css = styleOf(SOURCE);
	const decls = declarations(css);
	const props = (selector: string) => decls.filter((d) => d.selector === selector).map((d) => d.prop);

	it('boxes nothing of its own: no fill, border, shadow or corner on a group, a heading or a line', () => {
		for (const sel of ['.scene-details', '.group', '.sentence', '.when', '.custom-place', '.peer-list', '.end-bar']) {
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

	it('takes the step sub-heading for AT, WITH and the record heading, not a heading restyled here', () => {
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

	it('writes no colour literal', () => {
		expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
		expect(css).not.toMatch(/\brgba?\(/);
	});
});
