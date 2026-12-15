import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'svelte/compiler';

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
 * It asks only that the file has a guard, not that the guard covers each moving
 * rule. It doesn't see motion started from script (`element.animate`), or a
 * `style` whose whole text is built elsewhere.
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
