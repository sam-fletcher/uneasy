import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import ReactControls from './ReactControls.svelte';
import { splitMove } from '#lib/shakeUpReact.js';

// The stepper's two words, as the owner ruled them (2026-12-03): they name what the ends of the
// line do where the round starts, in every round. The stepper itself stops only at the player's own
// token limit, never at an end of the cost, so a counteract that can't fire stays allowed.

const words = (html: string) =>
	html
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/<br\s*\/?>/g, ' ')
		.replace(/<[^>]+>/g, ' ')
		.replace(/\s+/g, ' ')
		.trim();
const sides = (start: number, cantAfford: number, pool = 3) => {
	const html = render(ReactControls, {
		props: {
			move: 0,
			pool,
			start,
			cantAfford,
			parts: splitMove(0, start, cantAfford),
			onStep: () => {},
			onPick: () => {},
			onUndo: () => {},
		},
	}).body;
	const word = (side: string) =>
		words(html.match(new RegExp(`<span class="word ${side}[^>]*>([\\s\\S]*?)</span>`))![1]);
	return { left: word('left'), right: word('right'), html };
};

describe("the stepper's words", () => {
	it.each([
		['at extra 0', 0, 3, 'Counteract any raises', 'Raise'],
		["anywhere between 0 and CAN'T AFFORD", 1, 3, 'Lower', 'Raise'],
		["at CAN'T AFFORD", 3, 3, 'Lower', 'Counteract any lowers'],
		["in round 2, which starts at CAN'T AFFORD", 2, 2, 'Lower', 'Counteract any lowers'],
		['in round 2, which starts back at 0', 0, 2, 'Counteract any raises', 'Raise'],
	])('reads %s', (_n, start, cant, left, right) => {
		const s = sides(start, cant);
		expect([s.left, s.right]).toEqual([left, right]);
	});

	it("stops only at the player's own token limit, never at an end of the cost", () => {
		// a round at CAN'T AFFORD with 2 tokens: + is still pressable, as a counteract against lowers
		const open = render(ReactControls, {
			props: {
				move: 0,
				pool: 2,
				start: 3,
				cantAfford: 3,
				parts: splitMove(0, 3, 3),
				onStep: () => {},
				onPick: () => {},
				onUndo: () => {},
			},
		}).body;
		expect(open).not.toMatch(/Increase the move by 1"[^>]*disabled/);
		const atLimit = render(ReactControls, {
			props: {
				move: 2,
				pool: 2,
				start: 3,
				cantAfford: 3,
				parts: splitMove(2, 3, 3),
				onStep: () => {},
				onPick: () => {},
				onUndo: () => {},
			},
		}).body;
		expect(atLimit).toMatch(/Increase the move by 1"[^>]*disabled/);
	});
});
