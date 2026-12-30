import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import StepHeading from './StepHeading.svelte';
import type { Player } from '#lib/api/index.js';
import { whileYouWaitHeading } from '#lib/table/stepHeading.js';
import { text } from '#lib/testing/html.js';
import { readHeading } from '#lib/table/stepHeadingTestKit.js';

const alice = { id: 1, display_name: 'alice', seat_order: 1, token_color: null } as Player;

describe('StepHeading', () => {
	it('draws a who-line over the step when someone is owed', () => {
		const out = render(StepHeading, {
			props: {
				heading: {
					label: 'Spend a token',
					yours: false,
					watching: true,
					copyOf: 1,
					who: [{ player: alice }],
					more: false,
				},
			},
		}).body;
		expect(out).toContain('who-line');
		expect(text(out)).toBe('Waiting on alice . Spend a token');
	});

	it('draws the alone case (the end) as the step only: no who-line, no screen-reader full stop', () => {
		const out = render(StepHeading, {
			props: {
				heading: {
					label: 'Final standings',
					yours: false,
					watching: false,
					copyOf: null,
					who: [],
					more: false,
					alone: true,
				},
			},
		}).body;
		expect(out).not.toContain('who-line');
		expect(out).not.toContain('sr-only');
		expect(text(out)).toBe('Final standings');
	});

	it('draws a viewer\'s own optional move as "While you wait" over the move\'s step, never "Your move"', () => {
		const out = render(StepHeading, { props: { heading: whileYouWaitHeading('the festivity') } }).body;
		expect(out).toMatch(/<span class="who-you[^"]*">While you wait<\/span>/);
		expect(out).toContain('who-line');
		expect(text(out)).toBe('While you wait . The festivity');
		expect(out).not.toContain('Your move');
		expect(out).not.toContain('Waiting on');
	});

	// A wrapped who-line once began with the comma after a name: the comma was its own
	// span after the name's box, so the browser could break before it. Each name now
	// shares its span with the comma (or "and") that follows, which is nowrap.
	it('keeps each comma and "and" inside the name\'s own nowrap span', () => {
		const bob = { id: 2, display_name: 'bob', seat_order: 2, token_color: null } as Player;
		const carol = { id: 3, display_name: 'carol', seat_order: 3, token_color: null } as Player;
		const heading = {
			label: 'The roll',
			yours: false,
			watching: true,
			copyOf: 1,
			who: [{ player: alice }, { player: bob }, { player: carol }],
			more: false,
		};
		const out = render(StepHeading, { props: { heading } }).body;
		expect(readHeading(heading)).toBe('Waiting on alice, bob and carol. The roll');
		// The class carries Svelte's scope hash, so split on the prefix.
		const items = out.split(/<span class="who-item[^"]*">/).slice(1);
		expect(items).toHaveLength(3);
		// alice's comma and bob's "and" sit before the close of their own item, not after it.
		const alicesClose = items[0].lastIndexOf('</span>');
		const bobsClose = items[1].lastIndexOf('</span>');
		expect(items[0].search(/<span class="who-faint[^"]*">,<\/span>/)).toBeGreaterThan(-1);
		expect(items[0].search(/<span class="who-faint[^"]*">,<\/span>/)).toBeLessThan(alicesClose);
		expect(items[1].search(/<span class="who-faint[^"]*">and<\/span>/)).toBeGreaterThan(-1);
		expect(items[1].search(/<span class="who-faint[^"]*">and<\/span>/)).toBeLessThan(bobsClose);
	});

	it('names one other and then "and others" on the "Your move" line', () => {
		const bob = { id: 2, display_name: 'bob', seat_order: 2, token_color: null } as Player;
		const heading = {
			label: 'The ending vote',
			yours: true,
			watching: false,
			copyOf: null,
			who: [{ player: bob }],
			more: true,
		};
		expect(readHeading(heading)).toBe('Your move · also bob and others. The ending vote');
	});

	it('draws nothing for no heading', () => {
		expect(text(render(StepHeading, { props: { heading: null } }).body)).toBe('');
	});

	describe("the demand's red words", () => {
		const ravi = { id: 3, display_name: 'ravi', seat_order: 3, token_color: null } as Player;
		const kit = { id: 4, display_name: 'kit', seat_order: 4, token_color: null } as Player;
		const draw = (over: object) =>
			render(StepHeading, {
				props: {
					heading: {
						label: 'Aid or interfere',
						yours: false,
						watching: true,
						copyOf: 1,
						who: [],
						more: false,
						...over,
					},
				},
			}).body;

		it('follows the stand-in\'s name as one piece, before the comma and "and others"', () => {
			const out = draw({
				who: [{ player: alice, demandedFrom: ravi }, { player: kit }],
				more: true,
			});
			expect(text(out)).toBe('Waiting on alice demanded from ravi , kit and others . Aid or interfere');
			// the hand and the words are one nowrap piece, so a wrapped line moves all of it
			expect(out).toMatch(/<span class="who-demanded[^"]*">[\s\S]*demanded from[\s\S]*ravi[\s\S]*<\/span>/);
			expect(out).toContain('demand-hand');
		});

		it("keeps a space between the hand, the words and the name (Svelte trims a space at an element's edge)", () => {
			const out = draw({ who: [{ player: alice, demandedFrom: ravi }] });
			const words = out
				.replace(/<!--[\s\S]*?-->/g, '')
				.replace(/<[^>]+>/g, '')
				.replace(/\s+/g, ' ');
			expect(words).toContain('demanded from ravi');
		});

		it('says "demanded from you" on the preparer\'s own screen', () => {
			const out = draw({ who: [{ player: alice, demandedFrom: 'you' }] });
			expect(text(out)).toContain('Waiting on alice demanded from you');
		});

		it('follows "Your move", with "also" naming the other', () => {
			const out = draw({ yours: true, watching: false, yoursDemandedFrom: ravi, who: [{ player: kit }] });
			expect(text(out)).toBe('Your move demanded from ravi · also kit . Aid or interfere');
		});

		const label = (out: string) => /<h2[^>]*aria-label="([^"]*)"/.exec(out)?.[1];

		it.each([
			[{ who: [{ player: alice, demandedFrom: ravi }] }, 'Waiting on alice demanded from ravi. Aid or interfere'],
			[
				{ who: [{ player: alice, demandedFrom: ravi }, { player: kit }], more: true },
				'Waiting on alice demanded from ravi, kit and others. Aid or interfere',
			],
			[
				{ who: [{ player: alice, demandedFrom: 'you' }, { player: kit }] },
				'Waiting on alice demanded from you and kit. Aid or interfere',
			],
			[
				{ yours: true, watching: false, yoursDemandedFrom: ravi, who: [{ player: kit }] },
				'Your move demanded from ravi also kit. Aid or interfere',
			],
		])('with the hand a button, the heading is named by its words alone', (over, name) => {
			const out = draw({ ...over, demand: { planID: 9, demander: kit } });
			expect(out).toContain('aria-label="About kit');
			expect(label(out)).toBe(name);
		});

		it('leaves a heading with no button to name itself', () => {
			expect(label(draw({ who: [{ player: alice }] }))).toBeUndefined();
		});

		it('draws nothing of it for an ordinary name', () => {
			const out = draw({ who: [{ player: alice }] });
			expect(out).not.toContain('demanded from');
			expect(out).not.toContain('demand-hand');
		});

		describe('its hand', () => {
			// The hand opens the demand's card: "About <Make Demands winner>'s demand", the winner and not the
			// keeper or the preparer. With no demand to open, the hand is the plain mark it was.
			const demand = { planID: 9, demander: alice };

			it('is a button named for the Make Demands winner, on every name it leads', () => {
				const out = draw({ who: [{ player: alice, demandedFrom: ravi }, { player: kit }], more: true, demand });
				expect(out.match(/<button[^>]*aria-label="About alice's demand"/g)).toHaveLength(1);
				expect(out).toContain('data-reads');
				expect(text(out)).toBe('Waiting on alice demanded from ravi , kit and others . Aid or interfere');
			});

			it('leads "Your move" too', () => {
				const out = draw({ yours: true, watching: false, yoursDemandedFrom: ravi, who: [{ player: kit }], demand });
				expect(out).toContain(`aria-label="About alice's demand"`);
				expect(text(out)).toBe('Your move demanded from ravi · also kit . Aid or interfere');
			});

			it('keeps the words as one nowrap piece, with the button inside it', () => {
				const out = draw({ who: [{ player: alice, demandedFrom: ravi }], demand });
				expect(out).toMatch(
					/<span class="who-demanded[^"]*">\s*(?:<!--[^>]*-->\s*)*<button[\s\S]*demanded from[\s\S]*ravi/,
				);
			});

			it('is the plain mark with no demand to open, so no button', () => {
				const out = draw({ who: [{ player: alice, demandedFrom: ravi }] });
				expect(out).toContain('demand-hand');
				expect(out).not.toContain('<button');
			});
		});
	});
});
