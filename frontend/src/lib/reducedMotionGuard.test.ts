import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'svelte/compiler';
import { losingResets } from './reducedMotionCascade';

/*
 * Every animation and transition has a reduced-motion guard in the same file
 * (docs/style/motion.md). A file that animates and has none fails here:
 *
 *   - CSS motion (@keyframes, animation, transition) wants an
 *     `@media (prefers-reduced-motion: …)` block;
 *   - motion set in the markup (a Svelte `transition:`, `in:`, `out:` or
 *     `animate:` directive, an inline `style` or `style:` with a transition or
 *     animation) wants `prefersReducedMotion` from lib/reducedMotion.ts: a
 *     media query can't stop a directive, or outrank an inline style.
 *
 * It also asks that each CSS reset wins: no rule in the same stylesheet may beat
 * it by `!important`, specificity or order (reducedMotionCascade.ts says which
 * rules it can compare, and what it can't see).
 *
 * It doesn't ask that the guard covers each moving rule. It doesn't see motion
 * started from script (`element.animate`), or a `style` whose whole text is
 * built elsewhere.
 */

const SRC = join(__dirname, '..'); // frontend/src
const FILES = readdirSync(SRC, { recursive: true, encoding: 'utf8' }).filter((f) => /\.(svelte|css)$/.test(f));

/** Just the fields of svelte's tree that this reads. */
interface Node {
	type: string;
	name?: string;
	property?: string;
	value?: unknown;
	prelude?: unknown;
	start: number;
	end: number;
}

const MOTION_PROPERTY = /^(-\w+-)?(animation|transition)(-|$)/;
/** A transition or animation written inside a style attribute's text. */
const INLINE_MOTION = /(?<![\w-])(-\w+-)?(animation|transition)(-[a-z]+)?\s*:(?!\s*none\b)/;

function walk(node: unknown, visit: (n: Node) => void): void {
	if (!node || typeof node !== 'object') return;
	if ('type' in node) visit(node as Node);
	for (const child of Object.values(node)) walk(child, visit);
}

/** What moves in a file with no guard for it, or null. `moves` says whether anything moves. */
function read(path: string, source: string) {
	const ast = parse(path.endsWith('.css') ? `<style>${source}</style>` : source, { modern: true });
	let css = false;
	let cssGuard = false;
	let markup = false;
	walk(ast, (n) => {
		if (n.type === 'Atrule') {
			if (/keyframes$/.test(n.name!)) css = true;
			if (n.name === 'media' && String(n.prelude).includes('prefers-reduced-motion')) {
				cssGuard = true;
			}
		}
		if (n.type === 'Declaration' && MOTION_PROPERTY.test(n.property!) && !/^none\b/.test(String(n.value))) {
			css = true;
		}
		if (n.type === 'TransitionDirective' || n.type === 'AnimateDirective') markup = true;
		const written = () => source.slice(n.start, n.end);
		if (n.type === 'Attribute' && n.name === 'style' && INLINE_MOTION.test(written())) {
			markup = true;
		}
		if (n.type === 'StyleDirective' && MOTION_PROPERTY.test(n.name!)) {
			if (!/=\s*["']?none\b/.test(written())) markup = true;
		}
	});
	const scriptGuard = /import\s*\{[^}]*\bprefersReducedMotion\b/.test(source);
	return {
		moves: css || markup,
		unguarded: [
			...(css && !cssGuard ? ['CSS motion with no prefers-reduced-motion block'] : []),
			...(markup && !scriptGuard ? ['motion in the markup that never asks reducedMotion.ts'] : []),
		],
	};
}

describe('every animation has a reduced-motion guard', () => {
	const files = FILES.map((f) => ({ f, ...read(f, readFileSync(join(SRC, f), 'utf8')) }));

	it('has files to look at, and finds motion in some of them', () => {
		expect(files.length).toBeGreaterThan(0);
		expect(files.filter((x) => x.moves).length).toBeGreaterThan(0);
	});

	it('finds none without', () => {
		expect(files.flatMap((x) => x.unguarded.map((why) => `${x.f}: ${why}`))).toEqual([]);
	});

	// The reader itself, on made-up input, so an edit to it can't quietly stop it finding.
	it('knows motion, and a guard, from a mention of either', () => {
		const bad = (source: string, path = 'a.svelte') => read(path, source).unguarded.length;
		expect(bad('<style>.a { transition: color 1s; }</style>')).toBe(1);
		expect(bad('<style>.a { animation-name: x; }</style>')).toBe(1);
		expect(bad('@keyframes x { to { top: 0 } }', 'a.css')).toBe(1);
		expect(bad('<style>/* prefers-reduced-motion */ .a { transition: top 1s; }</style>')).toBe(1);
		expect(bad('<div transition:fade></div><style>@media (prefers-reduced-motion: reduce) {}</style>')).toBe(1);

		expect(bad('<style>.a { transition: none; }</style>')).toBe(0);
		expect(
			bad('.a { transition: top 1s } @media (prefers-reduced-motion: reduce) { .a { transition: none } }', 'a.css'),
		).toBe(0);
		expect(
			bad("<script>import { prefersReducedMotion } from '#lib/reducedMotion.js';</script><div in:fade></div>"),
		).toBe(0);
		expect(bad('<!-- <div transition:fade></div> --><p>transition: all 1s</p>')).toBe(0);
		expect(bad('<div style="color: red; transition: top 1s"></div>')).toBe(1);
		expect(bad('<div style="animation: spin 1s"></div>')).toBe(1);
		expect(bad('<div style={`transition-duration: ${ms}ms`}></div>')).toBe(1);
		expect(bad('<div style:animation={spin}></div>')).toBe(1);
		expect(bad('<div style:transition="top 1s"></div>')).toBe(1);
		expect(bad('<div style="transition: none; --transition: 1s"></div>')).toBe(0);
		expect(bad('<div style:transition="none" style:color="red"></div>')).toBe(0);
	});
});

describe('every reduced-motion reset wins', () => {
	const files = FILES.map((f) => ({ f, ...losingResets(f, readFileSync(join(SRC, f), 'utf8')) }));

	it('has resets to look at', () => {
		expect(files.reduce((n, x) => n + x.resets, 0)).toBeGreaterThan(0);
	});

	it('finds none losing', () => {
		const losses = files.flatMap((x) => x.losses.map((why) => `${x.f}: ${why}`));
		const hint = 'A fade meant to stay under reduced motion: repeat it in the reduced-motion block, don’t delete it.';
		expect(losses, hint).toEqual([]);
	});

	const REDUCE = '@media (prefers-reduced-motion: reduce)';
	const svelte = (css: string) => losingResets('a.svelte', `<style>${css}</style>`).losses;

	// RetinueSheet as it once was: the desktop dialog kept its pop-in under reduced motion.
	it('catches a reset outranked by a longer selector, and is quiet once it is named', () => {
		const sheet = (reset: string) => `
			.sheet { animation: slide-up 200ms ease-out; }
			@media (min-width: 744px) { .scope:not(.hosted) .sheet { animation: pop-in 180ms ease-out; } }
			${REDUCE} { ${reset} { animation: none; } }`;
		expect(svelte(sheet('.backdrop, .sheet'))).toEqual([
			'line 4 `.backdrop, .sheet { animation: none }` loses to ' +
				'line 3 `.scope:not(.hosted) .sheet { animation: pop-in 180ms ease-out }`',
		]);
		expect(svelte(sheet('.sheet, .scope:not(.hosted) .sheet'))).toEqual([]);
	});

	const moves = 'animation: spin 1s';
	const reset = (selector: string, value = 'animation: none') => `${REDUCE} { ${selector} { ${value}; } }`;

	it.each([
		['a later rule of equal weight', `${reset('.a')} .a { ${moves} }`],
		['a state', `.a.open { ${moves} } ${reset('.a')}`],
		['a pseudo-class', `.a:hover { transition: top 1s } ${reset('.a', 'transition: none')}`],
		['one of a list of selectors', `.x .b { ${moves} } ${reset('.a, .b')}`],
		['an id', `#i.a { ${moves} } ${reset('.a')}`],
		['the shorthand over a longhand reset', `.x .a { ${moves} } ${reset('.a', 'animation-name: none')}`],
		['longhands over a shorthand reset', `.x .a { animation-name: spin; animation-duration: 1s } ${reset('.a')}`],
		['a shorthand with its time beside it', `.x .a { animation: spin; animation-duration: 1s } ${reset('.a')}`],
		['the same longhand', `.x .a { ${moves} } ${reset('.a', 'animation-iteration-count: 1')}`],
		[
			'a longer replacement',
			`.x .a { animation-duration: 2s } .a { ${moves} } ${reset('.a', 'animation: fade 120ms')}`,
		],
		['!important', `.a { ${moves} !important } ${reset('.a')}`],
		['a media query', `@media (min-width: 1px) { .x .a { ${moves} } } ${reset('.a')}`],
		['a query around the block', `@media (hover: hover) { .x .a { ${moves} } ${reset('.a')} }`],
		[
			'a query in the block',
			`@media (hover: hover) { .x .a { ${moves} } } ${REDUCE} { @media (hover: hover) { .a { animation: none } } }`,
		],
		[
			'a joined query',
			`@media (hover: hover) { .x .a { ${moves} } } ${REDUCE} and (hover: hover) { .a { animation: none } }`,
		],
		['a global reset under a scoped rule', `.a { ${moves} } ${reset(':global(.a)')}`],
		['a global block', `.a { ${moves} } ${REDUCE} { :global { .a { animation: none } } }`],
		[':where', `.a { ${moves} } ${reset(':where(.a)')}`],
		[':is in the reset', `.x .a { ${moves} } ${reset(':is(.a, .b)')}`],
		[':is in the rule', `:is(.x .y, .a.open) { ${moves} } :is(#i.a, .a.open.b) { ${moves} } ${reset('.a')}`],
		['a nested rule', `.a { &.open { ${moves} } } ${reset('.a')}`],
		['a nested block', `.a { ${moves}; ${REDUCE} { animation: none } } .x .a { ${moves} }`],
		['a pseudo-element', `.x .a::before { ${moves} } ${reset('.a:before')}`],
		['a universal reset', `.a { ${moves} } ${reset('*')}`],
		['a state and an ancestor between them', `${reset('.a.open')} .scope .a { ${moves} }`],
		['a child', `.x > .a { ${moves} } ${reset('.a')}`],
	])('catches a loss to %s', (_, css) => {
		expect(svelte(css)).not.toEqual([]);
	});

	it.each([
		['a heavier reset for the state', `.a { ${moves} } .a.open { ${moves} } ${reset('.a, .a.open')}`],
		['!important on the reset', `.x .a { ${moves} } ${reset('.a', 'animation: none !important')}`],
		['a stagger', `.a { ${moves} } .a:nth-child(2) { animation-delay: 1s } ${reset('.a')}`],
		['a duration with no name to run', `.x .a { animation-duration: 2s } ${reset('.a')}`],
		['a duration with no property to move', `.x .a { transition-duration: 2s } ${reset('.a', 'transition: none')}`],
		['a winner that stops too', `.x .a { transition: none } ${reset('.a', 'transition: opacity 120ms')}`],
		['a delay alone', `.x .a { transition: color 0s 1s } ${reset('.a', 'transition: none')}`],
		['the replacement said twice', `.x .a { animation: fade 120ms } ${reset('.a', 'animation: fade 120ms')}`],
		['no-preference', `${reset('.a')} @media (prefers-reduced-motion: no-preference) { .x .a { ${moves} } }`],
		['a rule nothing resets', `.b { ${moves} } ${reset('.a')}`],
		['another ancestor', `.y .a { ${moves} } ${reset('.x .a')}`],
		['the other side of :not', `.s:not(.h) .a { ${moves} } ${reset('.s.h .a')}`],
		['two classes it can’t tie to one element', `.a.open { ${moves} } ${reset('.b')}`],
		['a pseudo-element of the element', `.a::before { ${moves} } ${reset('.a')}`],
		['a child that need not be one', `.x .a { ${moves} } ${reset('.x > .a')}`],
		['another colour', `.x .a { color: red } ${reset('.a')}`],
		[
			'a rule and a reset under different widths',
			`@media (min-width: 744px) { .x .a { ${moves} } } ${REDUCE} and (min-width: 600px) { .a { animation: none } }`,
		],
	])('is quiet about %s', (_, css) => {
		expect(svelte(css)).toEqual([]);
	});

	it('counts no scoping class in a .css file, and says nothing about nothing', () => {
		expect(losingResets('a.css', `.a { ${moves} } ${reset(':where(.a)')}`).losses).not.toEqual([]);
		expect(losingResets('a.css', `.a { ${moves} } ${reset('.a')}`).losses).toEqual([]);
		expect(losingResets('a.css', '')).toEqual({ resets: 0, losses: [] });
		expect(losingResets('a.svelte', '<p>hi</p>')).toEqual({ resets: 0, losses: [] });
	});
});
