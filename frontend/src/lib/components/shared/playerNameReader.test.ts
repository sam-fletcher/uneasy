import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import PlayerName from './PlayerName.svelte';
import SlotText from './SlotText.svelte';
import { plainSlots, splitSlots } from '#lib/slotText.js';
import { PLAYERS, screenOf, textOf } from '#lib/components/plans/standInFixture.js';

// A name that knows its reader (PlayerName's `reader`, design principle 10): "you" or "your" to
// the player it names, on the screen that is drawn as them. Seats and names: standInFixture.
const players = PLAYERS as never;

const name = (id: number, screen: number | null | undefined, props: Record<string, unknown> = {}) =>
	render(PlayerName, {
		props: { players, id, reader: true, ...props },
		...(screen === undefined ? {} : { context: screenOf(screen) }),
	}).body;

describe('PlayerName, reader', () => {
	it('reads "you" or "your" to the player it names, capitalised at a sentence start', () => {
		expect(textOf(name(1, 1))).toBe('you');
		expect(textOf(name(1, 1, { possessive: true }))).toBe('your');
		expect(textOf(name(1, 1, { start: true }))).toBe('You');
		expect(textOf(name(1, 1, { possessive: true, start: true }))).toBe('Your');
	});

	it('takes the plain text colour: "you" carries no name span', () => {
		expect(name(1, 1)).not.toContain('player-name');
	});

	it("is the name, with the 's outside its colour, to anyone else", () => {
		const out = name(1, 2, { possessive: true, start: true });
		expect(textOf(out)).toBe("ravi's");
		expect(out.replace(/<!--.*?-->/g, '')).toMatch(/ravi<\/span>'s/);
	});

	it('is the name with no plan root above it to say whose screen this is', () => {
		expect(textOf(name(1, undefined))).toBe('ravi');
	});

	it("stays plain without opting in, on the named player's own screen", () => {
		expect(textOf(name(1, 1, { reader: false }))).toBe('ravi');
	});

	it("names the player in a watcher's copy of their own screen, capitals and possessives too", () => {
		const copy = (props: Record<string, unknown> = {}) =>
			render(PlayerName, { props: { players, id: 1, reader: true, ...props }, context: screenOf(1, true) }).body;
		expect(textOf(copy())).toBe('ravi');
		expect(textOf(copy({ possessive: true, start: true }))).toBe("ravi's");
		// The look a name has to anyone else: its own span, in the player's colour.
		expect(copy()).toBe(name(1, 2));
	});

	it('never calls a player it can\'t find "you"', () => {
		expect(textOf(name(99, 99))).toBe('?');
		expect(textOf(name(99, null, { possessive: true }))).toBe("?'s");
	});
});

describe('slots read the same way', () => {
	const text = "{Target's} plan: {target} must take {p2's} peer";

	it('keeps the possessive and the capital on the slot', () => {
		expect(splitSlots("{Host} and {p2's}", { host: 1 })).toEqual([
			{ playerID: 1, start: true },
			{ text: ' and ' },
			{ playerID: 2, possessive: true },
		]);
	});

	it('draws them for the reader, and the aria words match', () => {
		const drawn = render(SlotText, {
			props: { text, players, ids: { target: 1 }, reader: true },
			context: screenOf(1),
		}).body;
		const words = "Your plan: you must take sol's peer";
		expect(textOf(drawn)).toBe(words);
		expect(plainSlots(text, { players, ids: { target: 1 }, readerID: 1 })).toBe(words);
	});

	it('names both players in a copy, at a sentence start too, and the aria words match', () => {
		const drawn = render(SlotText, {
			props: { text, players, ids: { target: 1 }, reader: true },
			context: screenOf(1, true),
		}).body;
		const words = "ravi's plan: ravi must take sol's peer";
		expect(textOf(drawn)).toBe(words);
		expect(plainSlots(text, { players, ids: { target: 1 }, readerID: null })).toBe(words);
	});
});
