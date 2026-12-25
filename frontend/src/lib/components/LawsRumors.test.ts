import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import LawsRumors from './LawsRumors.svelte';
import { declarations, styleOf } from './shared/cssTestKit';
import type { Asset, Law, Plan, Player, Rumor, Treaty, Truth } from '#lib/api/index.js';
import { text } from '#lib/testing/html.js';
import { withDemand } from './plans/standInFixture';
import { LAW_WORDS, LAWS_AND_RUMORS_WORDS, RUMOR_WORDS } from '#lib/lawsRumorsWords.js';

/*
 * The Laws and Rumors lists, rendered through svelte/server (no jsdom). Pinned:
 *   - the "new" dot starts exactly the entries above the marker it was opened with;
 *   - a hidden source reads "Unknown", faint and italic, with no shape, while every
 *     known name carries its player's shape;
 *   - only the writer gets the Edit button;
 *   - the entries are plain text between lines, not cards.
 * What a render can't show, the dot's staying while the page moves the marker,
 * belongs to the e2e spec (public_record.spec.ts).
 */

const SOURCE = readFileSync(join(__dirname, 'LawsRumors.svelte'), 'utf8');

function player(id: number, name: string, seat: number): Player {
	return {
		id,
		game_id: 1,
		account_id: id,
		display_name: name,
		joined_at: '2026-08-16T00:00:00Z',
		is_facilitator: false,
		token_color: null,
		seat_order: seat,
	};
}
const ash = player(1, 'Ash', 1); // diamond
const wren = player(2, 'Wren', 2); // triangle
const otto = player(3, 'otto', 3); // square
const players = [ash, wren, otto];
const playerNames = new Map(players.map((p) => [p.id, p.display_name]));

const law = (id: number, rev: number, over: Partial<Law> = {}): Law => ({
	id,
	game_id: 1,
	text: `Law number ${id}`,
	addendum: null,
	origin_plan_id: null,
	signatory_id: 3,
	created_at: '',
	is_active: true,
	display_order: id,
	rev,
	...over,
});
const rumor = (id: number, rev: number, over: Partial<Rumor> = {}): Rumor => ({
	id,
	game_id: 1,
	text: `Rumor number ${id}`,
	target_asset_id: null,
	origin_plan_id: null,
	source_player_id: 2,
	is_active: true,
	created_at: '',
	display_order: id,
	rev,
	...over,
});
const plan = (id: number, preparer_id: number, over: Partial<Plan> = {}): Plan =>
	({ id, preparer_id, plan_type: 'propose_decree', ...over }) as Plan;
const asset = (id: number, owner_id: number, name: string): Asset =>
	({ id, owner_id, name, is_destroyed: false }) as Asset;

function draw(over: Record<string, unknown> = {}) {
	const { body } = render(LawsRumors, {
		props: {
			kind: 'laws',
			laws: [],
			rumors: [],
			plans: [],
			players,
			playerNames,
			currentPlayerID: 1,
			...over,
		},
	});
	return body;
}

const count = (html: string, cls: string) => html.match(new RegExp(`class="${cls}(?: [^"]*)?"`, 'g'))?.length ?? 0;
/** The entries (`<li class="lr-item">`) of the markup. */
const items = (html: string) => html.match(/<li class="lr-item[\s\S]*?<\/li>/g) ?? [];

const truth = (id: number, rev: number, words: string, question: string | null = null): Truth => ({
	id,
	game_id: 1,
	origin_plan_id: 9,
	question,
	text: words,
	created_at: '',
	rev,
});

/*
 * The truths (owner's ruling, 2026-12-13): after the rumors, under a "Truths" gold
 * sub-heading with its own total beside it (owner, 2026-12-15; it was a faint "N truths" line) so none
 * reads as hearsay, an answer as its question and its answer. No entry repeats the word. Their byline
 * is pinned under "who, and on which row".
 */
// The element of a group's heading: found by its own tag, so a "Truth" or "Treaty" elsewhere in the
// markup (an aria-label, an entry's words) cannot stand in for it.
const groupHeading = (html: string, word: string) =>
	html.search(new RegExp(`<h4 class="sub-heading[^"]*">${word}</h4>`));
// The group's total, in its own span right after the heading, never inside the h4 (so it takes none of
// the recipe's gold or letter-spacing).
const groupCount = (html: string, word: string) =>
	html.match(
		new RegExp(`<h4 class="sub-heading[^"]*">${word}</h4>\\s*<span class="lr-group-count[^"]*">(\\d+)</span>`),
	)?.[1];
const h4s = (html: string) => (html.match(/<h4[^>]*>[^<]*<\/h4>/g) ?? []).map((h) => text(h));

describe('truths on the Rumors tab', () => {
	const truths = [
		truth(1, 6, 'The holdfast is empty.'),
		truth(2, 8, 'Nobody. They were paid in promises.', 'Who paid the garrison last winter?'),
	];
	const drawn = (over: Record<string, unknown> = {}) =>
		draw({ kind: 'rumors', rumors: [rumor(1, 5)], truths, ...over });

	it('follow the rumors under their own heading, each its words alone without its plan', () => {
		const html = drawn();
		const [first, declared, answered] = items(html);
		expect(text(first!)).toContain('Rumor number 1');
		expect(text(declared!)).toBe('The holdfast is empty.');
		expect(text(answered!)).toBe('Who paid the garrison last winter? — Nobody. They were paid in promises.');
		const heading = groupHeading(html, 'Truths');
		expect(heading).toBeGreaterThan(html.indexOf('Rumor number 1'));
		expect(heading).toBeLessThan(html.indexOf('The holdfast is empty.'));
		// The rumors' own heading is above them, and a truth's is the group's.
		expect(text(html).indexOf('Rumors 1')).toBeLessThan(text(html).indexOf('Rumor number 1'));
	});

	it('are headed by a gold sub-heading with their own total beside it, and no "?"', () => {
		// One rumor and two truths, so neither total can pass for the other.
		const html = drawn();
		// One h4, written "Truths": the recipe (shared/subHeading.css) does the capitals and the colour.
		expect(h4s(html)).toEqual(['Truths']);
		expect(groupCount(html, 'Truths')).toBe('2');
		expect(text(html)).toContain('Truths 2');
		// The Rumors heading keeps its own total.
		expect(text(html)).toContain('Rumors 1');
		// Only the list's own heading carries the "?" (Rumors), not the group.
		expect(html.match(/Help: the Public Record/g)).toHaveLength(1);
	});

	it('wear the "new" dot above the marker the list opened with, at the end of the words', () => {
		const [, seen, fresh] = items(drawn({ seenRumors: 6 }));
		expect(seen).not.toContain('new-dot');
		expect(fresh.indexOf('new-dot')).toBeGreaterThan(fresh.indexOf('paid in promises'));
	});

	it('cannot be edited, even by the writer of the rumor above them', () => {
		const [own, declared, answered] = items(drawn({ currentPlayerID: 2 }));
		expect(own).toContain('lr-edit');
		expect(declared + answered).not.toContain('<button');
	});

	it('are listed with no rumors, and draw nothing when there are none', () => {
		// The words about rumors stay with "No rumors yet.", clear of the truths' own heading: a truth must
		// never read as hearsay.
		const t = text(draw({ kind: 'rumors', truths }));
		expect(t).toContain(`No rumors yet. ${RUMOR_WORDS} Truths`);
		expect(t.indexOf(RUMOR_WORDS)).toBeLessThan(t.indexOf('Truths'));
		expect(text(draw({ kind: 'rumors', truths: [truth(3, 1, 'x')], rumors: [rumor(1, 1)] }))).not.toContain(
			RUMOR_WORDS,
		);
		expect(text(drawn({ truths: [] }))).not.toMatch(/truth/i);
	});

	it('stay off the Laws tab', () => {
		expect(text(draw({ truths }))).not.toContain('holdfast');
	});
});

describe('the "new" dot', () => {
	const laws = [law(1, 3), law(2, 7), law(3, 9)];

	it('starts exactly the entries above the marker the list opened with', () => {
		const html = draw({ laws, seenLaws: 3 });
		const [a, b, c] = items(html);
		expect(a).not.toContain('new-dot');
		expect(b).toContain('new-dot');
		expect(c).toContain('new-dot');
	});

	it('is not drawn at all on a list that is up to date', () => {
		expect(count(draw({ laws, seenLaws: 9 }), 'new-dot')).toBe(0);
	});

	it('is not drawn before the marker has loaded, rather than lighting every entry', () => {
		expect(count(draw({ laws, seenLaws: null }), 'new-dot')).toBe(0);
		expect(count(draw({ laws }), 'new-dot')).toBe(0);
	});

	it('counts an edit as new: a revision above the marker is new, whoever it was first', () => {
		// Law 1 was seen at rev 3; an edit gives it rev 12, above a marker of 9.
		const html = draw({ laws: [law(1, 12)], seenLaws: 9 });
		expect(count(html, 'new-dot')).toBe(1);
	});

	it('takes the marker of the list on screen, never the other one', () => {
		const html = draw({ kind: 'rumors', rumors: [rumor(1, 5)], seenLaws: 0, seenRumors: 5 });
		expect(count(html, 'new-dot')).toBe(0);
		const html2 = draw({ kind: 'rumors', rumors: [rumor(1, 5)], seenLaws: 99, seenRumors: 4 });
		expect(count(html2, 'new-dot')).toBe(1);
	});

	// Owner, 2026-12-05 (board SX3-02): an inline new dot sits at the END of what
	// is new, never the start, so no entry's text moves when it lights.
	it('comes after the entry text, for a law, a rumor and a treaty', () => {
		const after = (html: string, text: string) => {
			const t = html.indexOf(text);
			const d = html.indexOf('new-dot');
			expect(t).toBeGreaterThan(-1);
			expect(d).toBeGreaterThan(t);
		};
		after(draw({ laws: [law(1, 7)], seenLaws: 0 }), 'Law number 1');
		after(draw({ kind: 'rumors', rumors: [rumor(1, 5)], seenRumors: 0 }), 'Rumor number 1');
		const treaty = { id: 1, war_id: 1, terms: 'Peace on the river', rev: 4 } as unknown as Treaty;
		after(draw({ treaties: [treaty], seenLaws: 0 }), 'Peace on the river');
	});

	it('is the shared blue dot, which says "new" to a screen reader', () => {
		const html = draw({ laws: [law(1, 7)], seenLaws: 0 });
		expect(html).toContain('role="img" aria-label="new"');
	});
});

describe('a byline', () => {
	it("carries each name's shape: the proposer and the signatory on a law", () => {
		const html = draw({
			laws: [law(1, 1, { origin_plan_id: 10, signatory_id: 3 })],
			plans: [plan(10, 2)],
		});
		const byline = html.match(/<div class="lr-bylines[\s\S]*?<\/div>/)?.[0] ?? '';
		expect(byline).toContain('Proposed by');
		expect(byline).toContain('Signed by');
		expect(byline).toContain('data-shape="triangle"'); // Wren proposed
		expect(byline).toContain('data-shape="square"'); // otto signed
		expect(byline).toContain('>Wren<');
		expect(byline).toContain('>otto<');
	});

	it('leaves out "Proposed by" for a law with no origin plan', () => {
		const html = draw({ laws: [law(1, 1, { origin_plan_id: null, signatory_id: 3 })] });
		expect(html).not.toContain('Proposed by');
		expect(html).toContain('Signed by');
	});

	it("names a rumor's known source with their shape", () => {
		const html = draw({ kind: 'rumors', rumors: [rumor(1, 1, { source_player_id: 2 })] });
		expect(html).toContain('Spread by');
		expect(html).toContain('data-shape="triangle"');
		expect(html).not.toContain('Unknown');
	});

	it('reads "Unknown" for a hidden source: the unknown-player grey, upright, with no shape', () => {
		const html = draw({ kind: 'rumors', rumors: [rumor(1, 1, { source_player_id: null })] });
		const byline = html.match(/<div class="lr-bylines[\s\S]*?<\/div>/)?.[0] ?? '';
		expect(byline).toContain('Spread by');
		expect(byline).toMatch(/class="player-name unknown"[^>]*>(<!--[^>]*-->)*Unknown</);
		expect(byline).not.toContain('data-shape');
		// A player you can't see: no colour of its own, so the sheet's fallback (the
		// unknown-player grey) paints it, upright. The panel adds no look of its own.
		expect(byline).not.toContain('--player-name-color');
		const sheet = declarations(readFileSync(join(__dirname, 'shared/inlineText.css'), 'utf8')).filter(
			(d) => d.selector === '.player-name',
		);
		expect(sheet).toContainEqual({
			selector: '.player-name',
			prop: 'color',
			value: 'var(--player-name-color, var(--player-unknown))',
		});
		expect(sheet).toContainEqual({ selector: '.player-name', prop: 'font-style', value: 'normal' });
		expect(declarations(styleOf(SOURCE)).some((d) => d.selector.includes('lr-unknown'))).toBe(false);
	});
});

/*
 * Who and on which row (owner, 2026-12-25; DECISIONS, Screen anatomy, "Who, when and editing on the
 * record"). The names come from the plan's preparer, never whoever typed, so a counter-propaganda (a
 * plan of the rival's own) names the rival on its own row.
 */
describe('who, and on which row', () => {
	const words = (html: string) => items(html).map((li) => text(li));
	const decree = plan(10, 2, { row_number: 5 });

	it('ends a law’s last byline with the row, once: the signatory’s, else the proposer’s', () => {
		const [signed, unsigned] = words(
			draw({
				laws: [
					law(1, 1, { origin_plan_id: 10, signatory_id: 3 }),
					law(2, 2, { origin_plan_id: 10, signatory_id: null }),
				],
				plans: [decree],
			}),
		);
		expect(signed).toBe('Law number 1 Proposed by Wren Signed by otto on Row 5');
		expect(unsigned).toBe('Law number 2 Proposed by Wren on Row 5');
	});

	it('says "in the Prologue" for a law or rumor with no origin plan', () => {
		expect(words(draw({ laws: [law(1, 1)] }))).toEqual(['Law number 1 Signed by otto in the Prologue']);
		expect(words(draw({ kind: 'rumors', rumors: [rumor(1, 1)] }))).toEqual([
			'Rumor number 1 Spread by Wren in the Prologue',
		]);
	});

	it('gives a rumor its row, a hidden source included', () => {
		const rumors = [rumor(1, 1, { origin_plan_id: 10 }), rumor(2, 2, { origin_plan_id: 10, source_player_id: null })];
		expect(words(draw({ kind: 'rumors', rumors, plans: [decree] }))).toEqual([
			'Rumor number 1 Spread by Wren on Row 5',
			'Rumor number 2 Spread by Unknown on Row 5',
		]);
	});

	const seek = plan(11, 2, { plan_type: 'seek_answers', row_number: 6 });
	// The rival's counter-propaganda is a plan of its own.
	const counter = plan(12, 3, { plan_type: 'spread_propaganda', row_number: 7 });
	const truths = [
		{ ...truth(1, 1, 'Learned.'), origin_plan_id: 11 },
		{ ...truth(2, 2, 'Answered.', 'Asked?'), origin_plan_id: 11 },
		{ ...truth(3, 3, 'Changed.'), origin_plan_id: 12 },
	];

	it('reads "Learned by" for Seek Answers and "Caused by" for Spread Propaganda', () => {
		expect(words(draw({ kind: 'rumors', truths, plans: [seek, counter] }))).toEqual([
			'Learned. Learned by Wren on Row 6',
			'Asked? — Answered. Learned by Wren on Row 6',
			'Changed. Caused by otto on Row 7',
		]);
	});

	it('names the preparer where a Make Demands winner stood in for them', () => {
		// The winner is player 2; the plan is Ash's (1).
		const mine = plan(11, 1, { plan_type: 'seek_answers', row_number: 6 });
		const plans = [mine, ...(withDemand(11) as Plan[])];
		expect(words(draw({ kind: 'rumors', truths: [truths[0]], plans }))).toEqual(['Learned. Learned by Ash on Row 6']);
	});

	it('shows no wrong name or row while the origin plan is not on this page', () => {
		const html = draw({
			laws: [law(1, 1, { origin_plan_id: 10, signatory_id: 3 })],
			plans: [],
		});
		expect(words(html)).toEqual(['Law number 1 Signed by otto']);
		expect(words(draw({ kind: 'rumors', rumors: [rumor(1, 1, { origin_plan_id: 10 })] }))).toEqual([
			'Rumor number 1 Spread by Wren',
		]);
		expect(words(draw({ kind: 'rumors', truths: [truths[0]] }))).toEqual(['Learned.']);
	});

	it('ends a treaty’s names with the row the war ended on, never the row it began', () => {
		const began = plan(9, 1, { plan_type: 'make_war', row_number: 2, resolution_data: warPlan().resolution_data });
		const [entry] = words(draw({ treaties: [treaty(1, 2, { ended_at_row: 6 })], plans: [began] }));
		expect(entry).toMatch(/Agreed by Ash Wren on Row 6$/);
		expect(entry).not.toContain('Row 2');
	});

	it('gives a treaty no row where the server sent none', () => {
		for (const ended_at_row of [undefined, null]) {
			const [entry] = words(draw({ treaties: [treaty(1, 2, { ended_at_row })], plans: [warPlan()] }));
			expect(entry).toMatch(/Agreed by Ash Wren$/);
			expect(entry).not.toContain('Row');
		}
	});
});

describe('a rumor\'s "About" line', () => {
	it('names the asset with the shape of the player who owns it', () => {
		const html = draw({
			kind: 'rumors',
			rumors: [rumor(1, 1, { target_asset_id: 50 })],
			assets: [asset(50, 3, 'Lady Merrow')],
		});
		const about = html.match(/<div class="lr-about[\s\S]*?<\/div>/)?.[0] ?? '';
		expect(about).toContain('About');
		expect(about).toContain('Lady Merrow');
		expect(about).toContain('data-shape="square"'); // otto owns it
		// The shape stands alone, so it speaks for a screen reader.
		expect(about).toContain('aria-label="otto’s"');
	});

	it('groups the owner\'s shape with the asset name at 4px, and keeps "About" 8px from the pair', () => {
		const html = draw({
			kind: 'rumors',
			rumors: [rumor(1, 1, { target_asset_id: 50 })],
			assets: [asset(50, 3, 'Lady Merrow')],
		});
		const about = html.match(/<div class="lr-about[\s\S]*?<\/div>/)?.[0] ?? '';
		// Order in the markup: "About", then the group, then its shape, then the asset name.
		const at = [
			about.indexOf('About'),
			about.indexOf('lr-about-who'),
			about.indexOf('data-shape'),
			about.indexOf('Lady Merrow'),
		];
		expect(
			at.every((i) => i >= 0),
			'About, group, shape and name all drawn',
		).toBe(true);
		expect(at).toEqual([...at].sort((a, b) => a - b));
		const decls = declarations(styleOf(SOURCE));
		expect(decls).toContainEqual({ selector: '.lr-about-who', prop: 'gap', value: 'var(--space-1)' });
		expect(decls).toContainEqual({ selector: '.lr-about', prop: 'gap', value: 'var(--space-2)' });
	});

	it('is left out when the rumor is about nothing, or its asset is not known', () => {
		expect(draw({ kind: 'rumors', rumors: [rumor(1, 1)], assets: [asset(50, 3, 'x')] })).not.toContain('About');
		expect(
			draw({ kind: 'rumors', rumors: [rumor(1, 1, { target_asset_id: 99 })], assets: [asset(50, 3, 'x')] }),
		).not.toContain('About');
	});
});

describe('Edit', () => {
	it('is a bordered 44px button (the house secondary) on your own law', () => {
		const html = draw({ laws: [law(1, 1, { signatory_id: 1 })], currentPlayerID: 1 });
		expect(html).toMatch(/<button class="action-btn secondary lr-edit[^"]*"[^>]*>Edit<\/button>/);
	});

	it("is on a law you proposed (its origin plan's preparer) as well as one you signed", () => {
		const html = draw({
			laws: [law(1, 1, { origin_plan_id: 10, signatory_id: 3 })],
			plans: [plan(10, 1)],
			currentPlayerID: 1,
		});
		expect(html).toContain('>Edit<');
	});

	it('is not on a law you neither proposed nor signed', () => {
		const html = draw({
			laws: [law(1, 1, { origin_plan_id: 10, signatory_id: 3 })],
			plans: [plan(10, 2)],
			currentPlayerID: 1,
		});
		expect(html).not.toContain('>Edit<');
	});

	it('is on a rumor you spread, not on one someone else did', () => {
		const mine = draw({ kind: 'rumors', rumors: [rumor(1, 1, { source_player_id: 1 })], currentPlayerID: 1 });
		const theirs = draw({ kind: 'rumors', rumors: [rumor(1, 1, { source_player_id: 2 })], currentPlayerID: 1 });
		expect(mine).toContain('>Edit<');
		expect(theirs).not.toContain('>Edit<');
	});

	it('is on a rumor whose source is hidden only for the player who prepared it', () => {
		const rumors = [rumor(1, 1, { source_player_id: null, origin_plan_id: 10 })];
		const preparer = draw({ kind: 'rumors', rumors, plans: [plan(10, 1)], currentPlayerID: 1 });
		const bystander = draw({ kind: 'rumors', rumors, plans: [plan(10, 1)], currentPlayerID: 3 });
		expect(preparer).toContain('>Edit<');
		expect(bystander).not.toContain('>Edit<');
	});

	it('is never offered to anyone when there is no current player', () => {
		const html = draw({ laws: [law(1, 1, { signatory_id: 1 })], currentPlayerID: null });
		expect(html).not.toContain('>Edit<');
	});

	it('is gone from every entry once the game has ended, and stays through the Shake-Up', () => {
		const drawn = (kind: 'laws' | 'rumors', phase: string) =>
			draw({ kind, laws: [law(1, 1, { signatory_id: 1 })], rumors: [rumor(1, 1, { source_player_id: 1 })], phase });
		for (const kind of ['laws', 'rumors'] as const) {
			expect(drawn(kind, 'shake_up'), kind).toContain('>Edit<');
			expect(drawn(kind, 'ended'), kind).not.toContain('>Edit<');
		}
	});

	it('is no longer the small "edit" text link', () => {
		const html = draw({ laws: [law(1, 1, { signatory_id: 1 })], currentPlayerID: 1 });
		expect(html).not.toContain('>edit<');
		const decls = declarations(styleOf(SOURCE));
		expect(decls.some((d) => d.selector === '.lr-edit' && d.prop === 'text-decoration')).toBe(false);
	});
});

describe('what the list says', () => {
	it('shows its own total beside its heading, and only for the list on screen', () => {
		const html = draw({ laws: [law(1, 1), law(2, 2)], rumors: [rumor(1, 1)] });
		expect(text(html)).toContain('Laws 2');
		expect(html).toContain('Law number 1');
		expect(html).not.toContain('Rumor number 1');
		expect(text(draw({ kind: 'rumors', laws: [law(1, 1)], rumors: [rumor(1, 1)] }))).toContain('Rumors 1');
		expect(text(draw({ laws: [law(1, 1)] }))).toContain('Laws 1');
		// The old faint line is gone.
		expect(text(html)).not.toContain('2 laws');
	});

	it('says so when there is nothing yet, and then what the list is for', () => {
		expect(text(draw())).toContain(`No laws yet. ${LAW_WORDS}`);
		expect(text(draw({ kind: 'rumors' }))).toContain(`No rumors yet. ${RUMOR_WORDS}`);
	});

	it('says what they are only on an empty list, in the short form for the one in question', () => {
		expect(text(draw({ laws: [law(1, 1)] }))).not.toContain(LAW_WORDS);
		expect(text(draw())).not.toContain(RUMOR_WORDS);
		expect(text(draw({ kind: 'rumors' }))).not.toContain(LAW_WORDS);
		// Help's words for both are never on a tab.
		expect(text(draw())).not.toContain(LAWS_AND_RUMORS_WORDS);
	});

	// Each tab starts with a heading and the "?" that opens Help at its Public Record tab, the same
	// three words as on Events, so the tabs start at the same height.
	it('starts each tab with a heading and a "?" that opens Help', () => {
		for (const [kind, title] of [
			['laws', 'Laws'],
			['rumors', 'Rumors'],
		] as const) {
			for (const html of [draw({ kind }), draw({ kind, laws: [law(1, 1)], rumors: [rumor(1, 1)] })]) {
				expect(html.match(/<h3[^>]*>([^<]*)</)?.[1]).toBe(title);
				expect(html).toContain('aria-label="Help: the Public Record"');
				expect(html.indexOf('<h3')).toBeLessThan(html.search(/lr-(empty|list)/));
			}
		}
	});

	it("puts a law's addendum under its text, in italics, after an ellipsis", () => {
		const html = draw({ laws: [law(1, 1, { addendum: 'unless it flies the crown’s colours' })] });
		expect(html).toMatch(/class="lr-addendum[^"]*">…unless it flies the crown’s colours</);
	});
});

// Peace terms every active participant of a war agreed to (migration 061).
const treaty = (id: number, rev: number, over: Partial<Treaty> = {}): Treaty => ({
	id,
	war_id: 5,
	origin_plan_id: 9,
	terms: `Treaty terms ${id}`,
	rev,
	resolved_at: null,
	agreed_by: [1, 2],
	...over,
});
// The plan that declared the war: Ash's war on Wren.
const warPlan = (): Plan =>
	({
		id: 9,
		plan_type: 'make_war',
		preparer_id: 1,
		resolution_data: JSON.stringify({ make_war: { enemy_player_ids: [2] } }),
	}) as Plan;

describe('Treaties', () => {
	it('is a group below the laws, and only when the table has a treaty', () => {
		const none = draw({ laws: [law(1, 1)], treaties: [], plans: [warPlan()] });
		expect(none).not.toContain('aria-label="Treaties"');

		// One law and two treaties, so neither total can pass for the other.
		const html = draw({ laws: [law(1, 1)], treaties: [treaty(1, 2), treaty(2, 3)], plans: [warPlan()] });
		expect(html).toContain('aria-label="Treaties"');
		expect(html.indexOf('aria-label="Laws"')).toBeLessThan(html.indexOf('aria-label="Treaties"'));
		expect(groupHeading(html, 'Treaties')).toBeGreaterThan(html.indexOf('aria-label="Treaties"'));
		expect(h4s(html)).toEqual(['Treaties']);
		expect(groupCount(html, 'Treaties')).toBe('2');
		expect(text(html)).toContain('Treaties 2');
		expect(html.match(/Help: the Public Record/g)).toHaveLength(1);
		// Kept apart from the laws: the law count and entries are the laws' own.
		expect(text(html)).toContain('Laws 1');
	});

	it('shows the group even when there are no laws', () => {
		const html = draw({ laws: [], treaties: [treaty(1, 2)], plans: [warPlan()] });
		expect(html).toContain('No laws yet.');
		expect(html).toContain('Treaty terms 1');
	});

	it('is not drawn on the Rumors list', () => {
		const html = draw({ kind: 'rumors', treaties: [treaty(1, 2)], plans: [warPlan()] });
		expect(html).not.toContain('Treaty terms 1');
	});

	it('has no Edit button, for anyone: everyone agreed to those words', () => {
		// Player 1 declared the war and agreed to the terms; Wren (2) agreed too.
		for (const currentPlayerID of [1, 2, 3]) {
			const html = draw({ treaties: [treaty(1, 2)], plans: [warPlan()], currentPlayerID });
			expect(html).toContain('Treaty terms 1');
			expect(html).not.toContain('>Edit<');
			expect(html).not.toContain('lr-edit');
		}
	});

	it('names the war and everyone who agreed, each with their shape', () => {
		const html = draw({ treaties: [treaty(1, 2, { agreed_by: [1, 2, 3] })], plans: [warPlan()] });
		const [entry] = items(html);
		expect(
			entry
				?.replace(/<!--[\s\S]*?-->/g, '')
				.replace(/<[^>]+>/g, '')
				.replace(/\s+/g, ' '),
		).toContain('Ash’s war on Wren');
		expect(entry).toContain('Agreed by');
		// Ash is the diamond, Wren the triangle, otto the square.
		for (const [name, shape] of [
			['Ash', 'diamond'],
			['Wren', 'triangle'],
			['otto', 'square'],
		]) {
			expect(entry).toMatch(new RegExp(`${shape}[\\s\\S]*?${name}`));
		}
	});

	it('names no war rather than guessing when the declaring plan is not here', () => {
		const html = draw({ treaties: [treaty(1, 2)], plans: [] });
		expect(html).toContain('Treaty terms 1');
		expect(html).not.toContain('Ending');
	});

	it('starts a "new" dot above the Laws marker, like a law', () => {
		const html = draw({ laws: [law(1, 1)], treaties: [treaty(1, 8)], plans: [warPlan()], seenLaws: 5 });
		const [lawEntry, treatyEntry] = items(html);
		expect(lawEntry).not.toContain('new-dot');
		expect(treatyEntry).toContain('new-dot');
		const seen = draw({ laws: [law(1, 1)], treaties: [treaty(1, 8)], plans: [warPlan()], seenLaws: 8 });
		expect(count(seen, 'new-dot')).toBe(0);
	});

	it('renders the terms as written, never parsed', () => {
		const html = draw({ treaties: [treaty(1, 2, { terms: 'A <b>bold</b> **peace**' })], plans: [warPlan()] });
		expect(html).not.toContain('<b>bold</b>');
		expect(html).toContain('**peace**');
	});
});

describe('the stylesheet', () => {
	const css = styleOf(SOURCE);
	const decls = declarations(css);

	// Boxes are for controls and these entries are only read, so the only boxed
	// thing in a list is the Edit button, which comes from the shared recipe.
	it('draws an entry as plain text between lines: no fill, no box, no tint', () => {
		const item = decls.filter((d) => /^\.lr-item\b/.test(d.selector));
		const props = item.map((d) => d.prop);
		expect(props).not.toContain('background');
		expect(props).not.toContain('background-color');
		expect(props).not.toContain('border-radius');
		expect(props).not.toContain('border-left');
		expect(item).toContainEqual({
			selector: '.lr-item',
			prop: 'border-bottom',
			value: '1px solid var(--color-border)',
		});
	});

	it('keeps each byline row at the touch floor, by token', () => {
		expect(decls).toContainEqual({ selector: '.lr-bylines', prop: 'min-height', value: 'var(--size-tap)' });
	});

	it('never takes a card colour from the author', () => {
		expect(css).not.toContain('--accent');
		expect(css).not.toContain('color-mix');
	});

	it('writes no colour literal', () => {
		expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
		expect(css).not.toMatch(/\brgba?\(/);
	});
});
