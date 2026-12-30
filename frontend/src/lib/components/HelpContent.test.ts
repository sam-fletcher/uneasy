import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import HelpContent from './HelpContent.svelte';
import {
	EXAMPLE_AGAINST,
	EXAMPLE_ASSET,
	EXAMPLE_DIFFICULTY,
	EXAMPLE_FOR,
	EXAMPLE_PLAYERS,
	EXAMPLE_ROLL,
} from './helpExamples';
import { rankStop } from '#lib/plans/difficulty.js';
import { playerColor } from '#lib/players/playerColor.js';
import { pieceIn } from './plans/pieceTestKit';
import { declarations, styleOf } from './shared/cssTestKit';
import { text as htmlText } from '#lib/testing/html.js';
import { LAWS_AND_RUMORS_WORDS } from '#lib/record/lawsRumorsWords.js';

/*
 * Help (round 19, 2026-12-03/04). It explains the game, not the app, and its examples are
 * the app's own components fed made-up data (helpExamples.ts). Rendered through
 * svelte/server, one tab at a time through the `tab` prop; the live look is the PR's screenshots.
 */

type Tab = 'goal' | 'record' | 'plans' | 'rankings' | 'dice' | 'assets';
const TABS: Tab[] = ['goal', 'record', 'rankings', 'plans', 'assets', 'dice'];
const help = (tab: Tab) => render(HelpContent as never, { props: { onFeedback: () => {}, tab } } as never).body;
/** Rendered text, with Svelte's hydration comments and the whitespace folded away. */
const text = (body: string) => htmlText(body).replace(/ ([.,:'’])/g, '$1');
const SOURCE = readFileSync(join(__dirname, 'HelpContent.svelte'), 'utf8');

describe('Help: the whole panel', () => {
	it('never says "status" in any tab\'s rendered text (the source may use the word: .status-word)', () => {
		for (const tab of TABS) expect(text(help(tab)).toLowerCase(), tab).not.toContain('status');
	});

	it('ends every tab with the feedback row inside the scrolling body, its button the main one', () => {
		for (const tab of TABS) {
			const body = help(tab);
			const bodyEnd = body.indexOf('class="feedback ');
			expect(bodyEnd, tab).toBeGreaterThan(body.indexOf('class="body '));
			const row = body.slice(body.lastIndexOf('<', bodyEnd));
			expect(text(row), tab).toBe('Something confusing or broken? Send feedback');
			expect(row, tab).toMatch(/class="action-btn primary[ "][^>]*>Send feedback/);
			// Nothing is pinned any more.
			expect(body, tab).not.toContain('help-footer');
		}
	});

	it('lays the six topics out as two rows of three at every width: no container query turns .tabs into a flex row', () => {
		const css = declarations(styleOf(SOURCE));
		// The tab row is a 3-column grid, and nothing re-lays it out by container width.
		expect(css.find((d) => d.selector === '.tabs' && d.prop === 'display')?.value).toBe('grid');
		expect(css.find((d) => d.selector === '.tabs' && d.prop === 'grid-template-columns')?.value).toBe('repeat(3, 1fr)');
		expect(styleOf(SOURCE)).not.toContain('@container');
		expect(css.some((d) => d.selector === '.tabs' && d.prop === 'flex-wrap')).toBe(false);
	});

	it('draws the Mar word and the asset types with the shared .status-word, not local copies', () => {
		expect(SOURCE).toContain("import '#lib/components/shared/statusText.css';");
		expect(SOURCE).not.toMatch(/\.roll-word|\.type-name/);
		expect(help('dice')).toMatch(/class="status-word danger"[^>]*>Mar</);
		expect(help('assets').match(/class="status-word"[^>]*>(Holding|Peer|Artifact|Resource)</g)).toHaveLength(4);
	});

	it('keeps the height rule, and gives 24px between the tabs and the first line', () => {
		const css = declarations(styleOf(SOURCE));
		const at = (sel: string, prop: string) => css.find((d) => d.selector === sel && d.prop === prop)?.value;
		expect(at('.help', 'height')).toBe('calc(85dvh - 130px)');
		expect(at('.tabs', 'margin-bottom')).toBe('var(--space-5)');
	});
});

describe('Help: Goal', () => {
	it('has the two paragraphs, "Play at any pace:", the two boxes, and nothing after them', () => {
		const t = text(help('goal'));
		expect(t).toContain('Play at any pace:');
		expect(t.indexOf('Play at any pace:')).toBeLessThan(t.indexOf('In real time'));
		for (const gone of ['Either pace works', 'chat', 'Notifications']) expect(t).not.toContain(gone);
		// The last thing before the feedback row is the second box.
		expect(t).toMatch(/Take your turn, close the tab, come back tomorrow\. Something confusing/);
	});
});

describe('Help: Public Record', () => {
	const body = help('record');
	it("draws the record's own ranking marks at rows 4|5, 8|9 and 12|13, and the Shake-Up's mark", () => {
		expect(body.match(/class="rec-rank[ "]/g)).toHaveLength(3);
		// The rows come in order, with a divider after exactly rows 4, 8 and 12.
		const order = [...body.matchAll(/class="rec-num[^"]*">(\d+)<|class="rec-rank[ "]/g)].map((m) => m[1] ?? 'R');
		expect(order.join(' ')).toBe('1 2 3 4 R 5 6 7 8 R 9 10 11 12 R 13');
		expect(body).toContain('rec-burst');
	});
	it('draws the Prologue as a row above row 1, with its own caption, as the Shake-Up has below', () => {
		expect(body).toContain('rec-prologue');
		expect(body.indexOf('rec-prologue')).toBeLessThan(body.indexOf('rec-num'));
		// The sunrise mark, as the record draws it.
		expect(body).toContain('M6 19.5a6 6 0 0 1 12 0');
		expect(text(body)).toContain('The Prologue');
		expect(body).toMatch(/aria-label="The Public Record: the Prologue, then the 13 rows/);
	});
	it('draws the Prologue’s line as the Shake-Up’s: 2px dashed deep gold', () => {
		const css = declarations(styleOf(SOURCE));
		const line = css.find((d) => d.prop === 'border-top' && d.selector.includes('.rec-prologue .rec-line'));
		expect(line?.value).toBe('2px dashed var(--color-accent)');
		expect(line?.selector).toContain('.rec-shake .rec-line');
	});
	it('lets the Prologue’s caption above the list beat the caption rule below it', () => {
		const css = declarations(styleOf(SOURCE));
		const margin = css.find((d) => d.selector === '.rec-cap.rec-cap-top' && d.prop === 'margin');
		expect(margin?.value).toBe('0 0 var(--space-1)');
	});
	it("says the owner's words about laws and rumors, once, and no longer in the first paragraph", () => {
		const t = text(body);
		expect(t).toContain(LAWS_AND_RUMORS_WORDS);
		expect(t.split(LAWS_AND_RUMORS_WORDS)).toHaveLength(2);
		expect(t).not.toContain('your laws and rumors will be added alongside it');
		expect(t).not.toContain('after the Prologue');
	});
	it("says the owner's three sentences", () => {
		const t = text(body);
		expect(t).toContain("This is the Public Record, the game's timeline. It will fill up with events as you play.");
		expect(t).toContain(
			'We step down it row by row, setting a scene on each and preparing plans that resolve on later rows.',
		);
		expect(t).toContain("Rankings change at each and in the Shake-Up, the game's last act.");
		// The podium stands in the sentence, drawn by LogMark: the mark between rows says the same.
		expect(body).toMatch(/class="podium-inline[ "]/);
	});
	it('narrows the figure to 100px', () => {
		const css = declarations(styleOf(SOURCE));
		expect(css.find((d) => d.selector === '.diagram-record' && d.prop === 'width')?.value).toBe('100px');
	});
});

describe('Help: Rankings', () => {
	const body = help('rankings');
	it('keeps the first paragraph, rewrites the second, and drops the figures and the rank-change paragraph', () => {
		const t = text(body);
		expect(t).toContain('After the prologue, everyone is ranked against each other in Power, Knowledge, and Esteem.');
		expect(t).toContain(
			'The relevant rank sets the difficulty for dice rolls for plans (both when attempting them and when defending against them).',
		);
		expect(t).not.toContain('ranks will change');
		expect(t).not.toContain('podium');
		expect(body).not.toContain('ex-chip');
		expect(body).not.toContain('rank-strip');
	});
	it("lists the three tracks after the first line, each as code, name, then meaning, in the owner's words", () => {
		const rows = [...body.matchAll(/<li class="type-row [^"]*">([\s\S]*?)<\/li>/g)].map((m) => text(m[1]));
		expect(rows).toEqual([
			'POW Power The court obeys you.',
			'KNO Knowledge Nothing is hidden from you.',
			'EST Esteem The realm admires you.',
		]);
		// The code is the tiles' own .track-code, and the stylesheet is imported.
		expect(body.match(/class="track-code"/g)).toHaveLength(3);
		expect(SOURCE).toContain("import '#lib/components/shared/trackCode.css';");
		// The list sits after the first paragraph and before the second.
		const t = text(body);
		expect(t.indexOf('After the prologue')).toBeLessThan(t.indexOf('POW Power'));
		expect(t.indexOf('POW Power')).toBeLessThan(t.indexOf('The relevant rank sets'));
	});
	it("draws the app's own difficulty piece: You, Knowledge rank 2, difficulty 2 from the easy end", () => {
		expect(pieceIn(body)).toMatchObject({
			value: 2,
			base: 2,
			from: 'easy',
			stop: 2,
			track: 'knowledge',
			rank: 2,
			pushes: [],
		});
		expect(t(body)).toContain('Your Knowledge rank is 2, so a Knowledge plan you attempt has difficulty 2.');
		expect(t(body)).not.toContain('Your Power');
		// Not rank 3, where attempting and defending would both give 3.
		expect(EXAMPLE_DIFFICULTY.rank?.rank).not.toBe(3);
		expect(EXAMPLE_DIFFICULTY.rank?.category).toBe('knowledge');
	});
	it('is the worked example the game gives: a rank-2 attempt counts from the easy end', () => {
		expect(rankStop({ rank: 2, from: 'easy' })).toBe(2);
		expect(EXAMPLE_DIFFICULTY.value).toBe(2);
	});
	function t(b: string) {
		return text(b);
	}
});

describe('Help: Plans', () => {
	it("says the owner's three sentences and has no 48px floor on a plan cell", () => {
		const t = text(help('plans'));
		expect(t).toContain(
			'Twelve plans, in three categories. Each blends roleplaying with a dice roll, and resolves a few rows after you prepare it.',
		);
		expect(t).toContain(
			'The higher your rank in a category, the easier its plans are to attempt, and to defend against.',
		);
		expect(t).toContain(
			'Each plan you prepare gains you a rank in its category when the ranks update, but a player who prepares a plan listed higher can still climb past you.',
		);
		const css = declarations(styleOf(SOURCE));
		expect(css.find((d) => d.selector === '.plan-item' && d.prop === 'min-height')).toBeUndefined();
		expect(css.find((d) => d.selector === '.plan-grid' && d.prop === 'grid-template-rows')?.value).toBe('auto');
	});
});

describe('Help: Assets', () => {
	const body = help('assets');
	it("lists the four types, one line each, in the owner's words", () => {
		const rows = [...body.matchAll(/<li class="type-row [^"]*">([\s\S]*?)<\/li>/g)].map((m) => text(m[1]));
		expect(rows).toEqual([
			'Holding Land and buildings.',
			'Peer The people of the court.',
			'Artifact Trinkets, relics, other objects.',
			'Resource Materials, traditions, logistics.',
		]);
	});
	it('draws ONE shut asset card: a peer, main character, leveraged, one known secret, two hidden, three notes', () => {
		expect(body.match(/class="card[ "]/g)).toHaveLength(1);
		const card = body.slice(body.indexOf('class="ex-card '), body.indexOf('class="legend '));
		expect(card).toContain('aria-expanded="false"');
		expect(card).toContain('aria-label="Main character"');
		expect(card).toContain('aria-label="Leveraged"');
		expect(card).toContain('aria-label="1 secrets you can read"');
		expect(card).toContain('aria-label="2 secrets hidden from you"');
		expect(text(card)).toContain(`${EXAMPLE_ASSET.name}`);
		expect(card).toMatch(/note-mark[\s\S]*?<\/span>3\s*(?:<!--[^>]*-->\s*)*<\/span>/);
		// It is a picture: a tap must not open it under the reader's thumb.
		expect(card).toMatch(/class="ex-card [^>]*\sinert/);
		// The second example asset is gone.
		expect(text(body)).not.toContain('Old Corvin');
	});
	it("has a legend in the card's own order, then the crown and the tear", () => {
		const legend = body.slice(body.indexOf('class="legend '));
		const marks = [...legend.matchAll(/class="leg-mark ([a-z-]+) svelte|class="leg-mark svelte/g)].map(
			(m) => m[1] ?? 'crown',
		);
		expect(marks).toEqual(['leg-star', 'leg-die', 'leg-eye', 'leg-eye', 'leg-count', 'crown', 'leg-tear']);
	});
	it("opens on the retinue, in the owner's words, and no longer on the old sentence", () => {
		const t = text(body);
		expect(t).toContain(
			"In most roleplaying games you play one character. Here you also play everything around them: the people who serve them, and the places and things they hold. Each is an asset, and together they're your retinue. Access every player's retinue from their name: You There are four types of asset:",
		);
		expect(t).not.toContain('Everything your character controls is an asset');
	});
	// A playtester never found their retinue (owner, 2026-12-12): the sentence ends on a picture of the chip.
	it('points at the player row with a picture of the You chip, which is not a control', () => {
		const chip = body.match(/<span [^>]*chip-picture[^>]*>/)?.[0] ?? '';
		expect(chip).toContain('role="img"');
		expect(chip).toContain('aria-label="the You chip"');
		const para = body.slice(body.indexOf('your retinue.'), body.indexOf('There are four types'));
		expect(para).toContain('chip-picture');
		expect(para).not.toMatch(/<button/);
	});
	it('keeps the two marginalia paragraphs', () => {
		const t = text(body);
		expect(t).toContain('Each asset has up to four marginalia');
		expect(t).toContain('Adding and removing marginalia fundamentally changes the asset in the fiction.');
	});
});

describe('Help: Dice', () => {
	const body = help('dice');
	const t = text(body);
	it('says the two paragraphs, with no difficulty piece', () => {
		expect(t).toContain(
			'Some plans will require rolling dice — two to start, plus one for each asset you leverage. Other players can leverage their own assets to aid or interfere.',
		);
		expect(t).toContain(
			'The difficulty is how many distinct faces you need to succeed (a Make). Fewer is a failure (a Mar).',
		);
		expect(body).not.toContain('class="piece');
	});
	it('draws DieTiles under For and Against, and no pip drawing', () => {
		expect(body.match(/class="die-tile[ "]/g)).toHaveLength(5);
		const faces = (g: string) => [...g.matchAll(/class="face [^"]*">(\d)</g)].map((m) => Number(m[1]));
		const [forPool, against] = body.split('Against');
		expect(faces(forPool)).toEqual([4, 1, 6]);
		expect(faces(against)).toEqual([4, 5]);
		// The cancelled die is the first of yours; Bob's 4 and 5 are both plain.
		expect(forPool.match(/class="die-tile [^"]*cancelled/g)).toHaveLength(1);
		expect(forPool.indexOf('cancelled')).toBeLessThan(forPool.indexOf('>1<'));
		expect(against).not.toContain('cancelled');
		expect(against).not.toContain('duplicate');
		// A die is DieTile and nothing else: no hand-drawn SVG die, no pip circles among the dice
		// (the die mark on the roll's own line is the dice icon, which is where pips belong).
		expect(body.slice(0, body.indexOf('class="roll-line'))).not.toContain('<circle');
		expect(body).not.toMatch(/viewBox="0 0 36 36"/);
		expect(SOURCE).not.toMatch(/pips\(|dieFill|w-aid|w-int|chip-green|chip-red/);
	});
	it("puts the words before the dice, each name in its player's colour, 'You' in purple", () => {
		expect(t).toContain(
			"Alice aided You with one die. Bob interfered with two: Bob's 4 cancels your 4, and Bob's 5 matches nothing. That leaves a 1 and a 6: two distinct faces, one short of difficulty 3.",
		);
		expect(t.indexOf('Alice aided')).toBeLessThan(t.indexOf('For'));
		const [you, alice, bob] = EXAMPLE_PLAYERS.map((p) => playerColor(p));
		expect(you.toLowerCase()).toBe('#c5aefe'); // seat 1, Lavender: the purple
		expect(body).toContain(`${alice}`);
		expect(body).toContain(`${bob}`);
		expect(body).toContain(`${you}`);
		// Three distinct colours, so each name reads as its own player.
		expect(new Set([you, alice, bob]).size).toBe(3);
	});
	it('is the worked example the game gives: dice leave two distinct faces (1 and 6) against 3, a Mar', () => {
		const survivors = EXAMPLE_FOR.filter((d) => !d.cancelled).map((d) => d.face);
		expect(survivors).toEqual([1, 6]);
		expect(new Set(survivors).size).toBe(EXAMPLE_ROLL.distinct);
		expect(EXAMPLE_ROLL.distinct).toBeLessThan(EXAMPLE_ROLL.difficulty);
		// The cancelled die is struck by an interfering die of the same face.
		const struck = EXAMPLE_FOR.find((d) => d.cancelled)!;
		expect(EXAMPLE_AGAINST.some((d) => d.face === struck.face)).toBe(true);
		expect(t).toContain('Rolled Mar · 2 distinct faces, difficulty 3');
	});
});
