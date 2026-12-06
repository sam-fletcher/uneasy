import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import CostLine from './CostLine.svelte';
import TokenPips from './TokenPips.svelte';
import { linesIn, pipRowsIn } from './lineTestKit';
import { splitMove, roundLine, pastLine, payLine, lineSentence } from '#lib/shakeUpReact.js';
import type { Player } from '#lib/api/index.js';

// The cost line and the pip rows (round 21), read through the data-* attributes they state their drawing
// in: the numbers under the line, which one is large, which one is ringed, the arrows, the spender's
// pips and where CAN'T AFFORD stands. What the pixels look like is the browser's (e2e and screenshots).

const colourOf = () => '#c5aefe';
const draw = (model: ReturnType<typeof roundLine>, label = 'a line') =>
	render(CostLine, { props: { model, label, colourOf, spenderColour: '#ff55a0', ownColour: '#c5aefe' } }).body;

const drawGrey = (model: ReturnType<typeof roundLine>) =>
	render(CostLine, {
		props: { model, label: 'a line', colourOf, spenderColour: '#ff55a0', ownColour: '#c5aefe', grey: true },
	}).body;

describe('CostLine', () => {
	it("draws the spender's pips in her colour, and grey on a copy (the colour is inline, so the grey is passed in)", () => {
		const model = roundLine({ start: 0, cantAfford: 3, reach: 3, parts: splitMove(0, 0, 3), playerID: null });
		const live = draw(model);
		expect(live).toContain('--pip: #ff55a0');
		const copy = drawGrey(model);
		expect(copy).not.toContain('#ff55a0');
		expect(copy.match(/--pip: var\(--color-text-faint\)/g)).toHaveLength(3); // two full pips and the CAN'T AFFORD ring
	});

	it('numbers every stop from the left end to the right, the large figure on the cost and the old stop ringed', () => {
		const html = draw(roundLine({ start: 1, cantAfford: 3, reach: 2, parts: splitMove(-2, 1, 3), playerID: null }));
		const [l] = linesIn(html);
		expect(l.stops).toEqual([-1, 0, 1, 2, 3]);
		expect(l).toMatchObject({
			kind: 'round',
			centre: 1,
			reach: 2,
			land: 0,
			ring: 1,
			moves: ['solid:1..0', 'dashed:0..-1'],
			pips: [1, 2],
			cantAfford: 3,
		});
		// the large figure and the ring are the difficulty piece's own (PieceNumber): one of each
		expect(html.match(/class="num is-value/g)).toHaveLength(1);
		expect(html.match(/class="num is-base/g)).toHaveLength(1);
	});

	it("draws CAN'T AFFORD on two lines over an empty pip, and no pip where she can't be reached", () => {
		const html = draw(roundLine({ start: 0, cantAfford: 3, reach: 3, parts: splitMove(0, 0, 3), playerID: null }));
		expect(html).toContain('<span>CAN’T</span><span>AFFORD</span>');
		expect(html.match(/class="line-pip empty/g)).toHaveLength(1);
		expect(html.match(/class="line-pip full/g)).toHaveLength(2);
		const out = draw(roundLine({ start: 1, cantAfford: 3, reach: 1, parts: splitMove(0, 1, 3), playerID: null }));
		expect(out).not.toContain('CAN’T');
	});

	it('draws a finished round with no pips, the end the large white figure and the start ringed', () => {
		const model = pastLine(
			{
				round: 1,
				start_extra: 0,
				end_extra: 1,
				picks: [{ player_id: 2, move: 2, raise: 2, lower: 0, counter: 0, counter_against: '', spent: 2, kept: 0 }],
			},
			3,
		);
		const html = draw(model);
		const [l] = linesIn(html);
		expect(l).toMatchObject({ kind: 'past', centre: 0, land: 1, ring: 0, pips: [] });
		expect(html).toContain('is-white');
		// finished rounds are drawn smaller than the live line (board past5)
		expect(html.match(/class="num [^"]*is-small/g)).toHaveLength(html.match(/class="num[ "]/g)!.length);
	});

	it("draws the spender's pay line evenly from 0, the pip over what she pays and the cost white", () => {
		const html = draw(payLine({ extra: 1, pool: 2 }));
		expect(linesIn(html)[0]).toMatchObject({ kind: 'pay', lo: 0, hi: 2, land: 1, pips: [1], stops: [0, 1, 2] });
		expect(html).toContain('is-white');
		expect(html).not.toContain('is-base');
	});

	it('carries the one-sentence text equivalent', () => {
		const label = lineSentence({ extra: 1, spender: 'carol', spenderPool: 2, start: 1, parts: splitMove(-2, 1, 3) });
		expect(
			linesIn(
				draw(roundLine({ start: 1, cantAfford: 3, reach: 2, parts: splitMove(-2, 1, 3), playerID: null }), label),
			)[0].label,
		).toBe(label);
	});
});

describe('TokenPips', () => {
	const p = (id: number, name: string) =>
		({ id, display_name: name, seat_order: id, token_color: null }) as unknown as Player;
	it('draws each player\'s row in order, saying whose it is, with "You" on the screen player\'s', () => {
		const html = render(TokenPips, {
			props: {
				rows: [
					{ player: p(1, 'alice'), kinds: ['full', 'hold', 'going', 'spent'], waiting: true },
					{ player: p(2, 'bob'), kinds: ['unknown', 'unknown'], waiting: false },
					{ player: p(3, 'carol'), kinds: [], waiting: false },
				],
				screenPlayerID: 1,
			},
		}).body;
		expect(pipRowsIn(html)).toEqual([
			{ player: 1, kinds: ['full', 'hold', 'going', 'spent'] },
			{ player: 2, kinds: ['unknown', 'unknown'] },
			{ player: 3, kinds: [] },
		]);
		expect(html).toContain('You');
		// words for a screen reader: the tokens still held, and that the game waits on them
		// (Prettier puts the words on separate lines; the browser reads them as one run.)
		const said = html.replace(/\s+/g, ' ');
		expect(said).toContain('3 tokens, the game is waiting on you');
		expect(said).toContain('2 tokens');
	});
});
