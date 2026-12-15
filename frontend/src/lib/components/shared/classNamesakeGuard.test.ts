import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parse } from 'svelte/compiler';

/*
 * The stylesheets in this folder are global, and Svelte's scoping hash doesn't
 * stop a global selector matching. So a component that names its own element
 * after a shared class also gets the shared rule, wherever its own CSS doesn't
 * override it. A 10px dot named `.corner-badge` came out a 16px oval.
 *
 * This fails when a component's <style> has a rule for a class that a shared
 * stylesheet styles on its own, and the component never imports that sheet.
 * The fix is to rename the class. If you meant the shared piece, import its
 * sheet, and then the rule reads as the adjustment it is.
 *
 * "On its own": a selector that is that one class, plus at most an element name
 * and states (`.chip`, `.chip:hover`). A class the sheets only style alongside
 * another (`.chip.theirs`) or under one (`.player-name > .player-shape`) can't
 * catch a stranger, so it is free to use.
 *
 * It reads only the sheets in this folder, not the other global ones
 * (planPanel.css, peekCard.css, groupHeading.css, app.css). And it can't see a
 * component that imports the sheet and ALSO uses the name for something else, or
 * one that writes the class in markup with no rule of its own.
 */

const SRC = join(__dirname, '..', '..', '..'); // frontend/src
const SHARED = 'lib/components/shared';

const all = readdirSync(SRC, { recursive: true, encoding: 'utf8' }).map((f) => f.split('\\').join('/'));
const SHEETS = all.filter((f) => f.startsWith(`${SHARED}/`) && f.endsWith('.css'));
const COMPONENTS = all.filter((f) => f.endsWith('.svelte'));
const read = (path: string) => readFileSync(join(SRC, path), 'utf8');

/** Just the fields of svelte's CSS tree that this reads. */
interface Node {
	type: string;
	name?: string;
	start: number;
	end: number;
	prelude?: Node;
	children?: Node[];
	selectors?: Node[];
}

/** Calls `visit` on every node; returning false skips what is inside it. */
function walk(node: unknown, visit: (n: Node) => boolean | void): void {
	if (!node || typeof node !== 'object') return;
	if ('type' in node && visit(node as Node) === false) return;
	for (const child of Object.values(node)) walk(child, visit);
}

/** Every style rule of a .svelte source, those inside @media included. */
function rulesOf(svelteSource: string): Node[] {
	const rules: Node[] = [];
	walk(parse(svelteSource, { modern: true }).css, (n) => {
		if (n.type === 'Rule') rules.push(n);
	});
	return rules;
}

/** The classes a stylesheet styles on their own, so that they hit any element named so. */
function bareClasses(css: string): string[] {
	return rulesOf(`<style>${css}</style>`).flatMap((rule) =>
		(rule.prelude?.children ?? []).flatMap((complex) => {
			const [compound, ...ancestry] = complex.children ?? [];
			if (ancestry.length > 0) return [];
			const classes = (compound.selectors ?? []).filter((s) => s.type === 'ClassSelector');
			return classes.length === 1 ? [classes[0].name!] : [];
		}),
	);
}

/** class name -> the shared sheets that style it on its own. */
function owners(sheets: Record<string, string>): Map<string, string[]> {
	const owned = new Map<string, string[]>();
	for (const [path, css] of Object.entries(sheets)) {
		for (const name of new Set(bareClasses(css))) {
			owned.set(name, [...(owned.get(name) ?? []), path]);
		}
	}
	return owned;
}

/** Every stylesheet a file imports, following their own @imports. */
function importsOf(path: string, source: string, seen = new Set<string>()): Set<string> {
	for (const [, spec] of source.matchAll(/(?:@import|^\s*import)\s+['"]([^'"]+\.css)['"]/gm)) {
		const target = spec.startsWith('#lib/') ? `lib/${spec.slice(5)}` : join(dirname(path), spec);
		if (seen.has(target) || !existsSync(join(SRC, target))) continue;
		seen.add(target);
		importsOf(target, read(target), seen);
	}
	return seen;
}

/** The component's rules that name a shared class whose sheet it never imports. */
function namesakes(path: string, source: string, owned: Map<string, string[]>): string[] {
	const imported = importsOf(path, source);
	const found: string[] = [];
	for (const rule of rulesOf(source)) {
		const { start, end } = rule.prelude!;
		walk(rule.prelude, (n) => {
			// :global(...) reaches into a child, and :not(...) names what the element isn't.
			if (n.type === 'PseudoClassSelector' && (n.name === 'global' || n.name === 'not')) {
				return false;
			}
			if (n.type !== 'ClassSelector') return;
			const sheets = owned.get(n.name!);
			if (sheets && !sheets.some((sheet) => imported.has(sheet))) {
				const selector = source.slice(start, end).replace(/\s+/g, ' ');
				found.push(`${path}: "${selector}" — .${n.name} belongs to ${sheets.join(', ')}`);
			}
		});
	}
	return found;
}

describe('no component names its own element after a shared class', () => {
	const owned = owners(Object.fromEntries(SHEETS.map((path) => [path, read(path)])));

	it('has sheets, classes and components to look at', () => {
		expect(SHEETS.length).toBeGreaterThan(0);
		expect(owned.size).toBeGreaterThan(0);
		expect(COMPONENTS.length).toBeGreaterThan(0);
	});

	it('finds none', () => {
		expect(COMPONENTS.flatMap((path) => namesakes(path, read(path), owned))).toEqual([]);
	});

	// The finder itself, on made-up input, so an edit to it can't quietly stop it finding.
	it('knows a namesake from an adjustment', () => {
		const dot = { [`${SHARED}/dot.css`]: '.dot { width: 1px; } .row.on, .row > .in { width: 0; }' };
		const names = owners(dot);
		expect([...names.keys()]).toEqual(['dot']);
		const find = (source: string) => namesakes('lib/A.svelte', source, names);
		expect(find('<style>.dot:hover { top: 0 }</style>')).toHaveLength(1);
		expect(find('<style>@media (hover: hover) { .x > .dot { top: 0 } }</style>')).toHaveLength(1);
		expect(find('<style>.on, .in { top: 0 } .x :global(.dot) { top: 0 }</style>')).toEqual([]);
	});

	it("counts a sheet as imported through another sheet's @import", () => {
		expect([...importsOf('lib/A.svelte', "\timport './components/plans/planPanel.css';")]).toContain(
			`${SHARED}/actionButton.css`,
		);
	});
});
