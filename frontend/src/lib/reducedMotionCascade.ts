/*
 * Does each reduced-motion reset win? Read by reducedMotionGuard.test.ts, on one
 * stylesheet at a time.
 *
 * A reset is an `animation` or `transition` declaration (shorthand or longhand)
 * under `@media (prefers-reduced-motion: reduce)`. It loses when a declaration
 * outside such a block beats it on an element both reach: by `!important`, then
 * specificity (with Svelte's scoping class, added once to a selector that isn't
 * wholly `:global`), then order. A winner that leaves nothing moving is no loss:
 * a delay or an easing over `animation: none`, or a second `transition: none`.
 *
 * Which elements two selectors share can't be read from CSS alone. They are
 * taken to meet when one asks for everything the other does, judged three times
 * over: for the last compound, for the ancestors, and for the `@media`,
 * `@supports` and `@container` clauses around the rule. So `.sheet` meets
 * `.scope:not(.hosted) .sheet`, and `.tile` meets `.tile.open:hover`. Otherwise
 * this ERRS TO SILENCE: a loss goes unseen between `.card` and `.dealt` on one
 * element, `button` and `.chip`, or `.a .x` and `.b .x`, and between a rule from
 * `(min-width: 744px)` and a reset from `(min-width: 600px)` (clauses are
 * compared as written, so that two widths that exclude each other stay quiet).
 * It can still flag two that do meet by this rule and never share an element on
 * screen.
 *
 * Also unseen: an element that moves and that no block resets; a rule in another
 * stylesheet (app.css, a parent's `:global`) or an inline style; the `all`
 * property; and what a `var()` holds (read as moving). Rarer forms are missed
 * too: `:is(.x .a)` with a descendant inside it, `&` under a list of unequal
 * weights, `:not(.b):not(.c)` against `:not(.b, .c)`, `[data-s='o']` against
 * `[data-s]`, `animation-iteration-count: infinite` over a timed reset, and
 * `animation: spin 1s none`, whose `none` is a fill mode taken for the name.
 * Two are misread, and can be flagged wrongly as well as missed: `& + &`, and
 * cascade layers, which are ignored (an `@layer` rule is weighed as an
 * unlayered one).
 *
 * A fade meant to stay under reduced motion (docs/style/motion.md) is flagged
 * when only a rule outside the block says it: repeat it inside the block.
 */
import { parse, type AST } from 'svelte/compiler';

type Family = 'animation' | 'transition';
type Specificity = [number, number, number];

/** The longhands that stop all motion of their family by themselves, at `none` or 0s. */
const SWITCHES: Record<Family, string[]> = {
	animation: ['name', 'duration'],
	transition: ['property', 'duration'],
};
const MOTION = /^(?:-\w+-)?(animation|transition)(?:-([a-z-]+))?$/;

/** One simple selector, as far as matching and specificity care. `key` is null for what constrains nothing. */
interface Part {
	key: string | null;
	specificity: Specificity;
	scoped: boolean;
	nesting?: boolean;
}
interface Compound {
	combinator: string | null;
	parts: Part[];
}

/** An ancestor or earlier sibling, and how it joins the compound after it. */
interface Step {
	combinator: string;
	asks: Set<string>;
}
interface Target {
	subject: Set<string>;
	/** Nearest first. */
	ancestors: Step[];
	pseudoElement: string;
	/** The `@media`, `@supports` and `@container` clauses it is under. */
	conditions: Set<string>;
}
interface Declaration extends Target {
	family: Family;
	/** null for the shorthand, which sets every longhand. */
	longhand: string | null;
	value: string;
	important: boolean;
	specificity: Specificity;
	order: number;
	reduced: boolean;
	text: string;
}

const add = (a: Specificity, b: Specificity): Specificity => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const compare = (a: number[], b: number[]) => a.map((x, i) => x - b[i]).find((d) => d !== 0) ?? 0;
const sum = (compounds: Compound[]) =>
	compounds.flatMap((c) => c.parts).reduce((s, p) => add(s, p.specificity), [0, 0, 0] as Specificity);

/** A selector's text in one spelling, for comparing what `:not(…)` and the like ask. */
function spell(node: AST.CSS.SimpleSelector): string {
	switch (node.type) {
		case 'ClassSelector':
			return `.${node.name}`;
		case 'IdSelector':
			return `#${node.name}`;
		case 'AttributeSelector':
			return `[${node.name}${node.matcher ?? ''}${node.value ?? ''}${node.flags ?? ''}]`;
		case 'PseudoClassSelector':
			return `:${node.name}${node.args ? `(${spellList(node.args)})` : ''}`;
		case 'PseudoElementSelector':
			return `::${node.name}`;
		case 'Nth':
		case 'Percentage':
			return node.value;
		default:
			return node.name;
	}
}
const spellList = (list: AST.CSS.SelectorList) =>
	list.children
		.map((c) => c.children.map((r) => `${r.combinator?.name ?? ''}${r.selectors.map(spell).join('')}`).join(''))
		.join(',');

/** The compounds of one selector, left to right: several readings when `:is` or `:where` offers a choice. */
function expand(selector: AST.CSS.ComplexSelector, global: boolean): Compound[][] {
	let readings: Compound[][] = [[]];
	for (const relative of selector.children) {
		readings = readings.map((r) => [...r, { combinator: relative.combinator?.name ?? null, parts: [] }]);
		for (const node of relative.selectors) {
			const push = (part: Part) => {
				for (const r of readings) r[r.length - 1].parts.push(part);
			};
			const name = node.type === 'PseudoClassSelector' ? node.name : '';
			const args = node.type === 'PseudoClassSelector' ? node.args : null;
			if (name === 'global') {
				// Bare `:global` unscopes the rest of the selector.
				if (!args) global = true;
				else {
					readings = readings.flatMap((r) =>
						expand(args.children[0], true).map(([first, ...rest]) => {
							const last = r[r.length - 1];
							return [...r.slice(0, -1), { ...last, parts: [...last.parts, ...first.parts] }, ...rest];
						}),
					);
				}
			} else if ((name === 'is' || name === 'where') && args?.children.every((c) => c.children.length === 1)) {
				const choices = args.children.flatMap((c) => expand(c, global));
				const most = name === 'where' ? [0, 0, 0] : choices.map(sum).sort(compare).at(-1)!;
				readings = readings.flatMap((r) =>
					choices.map(([choice]) => {
						const last = r[r.length - 1];
						const parts = choice.parts.map((p) => ({ ...p, specificity: [0, 0, 0] as Specificity }));
						parts.push({ key: null, specificity: most as Specificity, scoped: !global });
						return [...r.slice(0, -1), { ...last, parts: [...last.parts, ...parts] }];
					}),
				);
			} else if (node.type === 'NestingSelector') {
				push({ key: null, specificity: [0, 0, 0], scoped: false, nesting: true });
			} else {
				const universal = node.type === 'TypeSelector' && node.name === '*';
				let specificity: Specificity = [0, 1, 0];
				if (node.type === 'IdSelector') specificity = [1, 0, 0];
				if (node.type === 'TypeSelector' || node.type === 'PseudoElementSelector') specificity = [0, 0, 1];
				if (universal || name === 'where') specificity = [0, 0, 0];
				if (args && ['is', 'not', 'has'].includes(name)) {
					specificity = args.children
						.flatMap((c) => expand(c, true).map(sum))
						.sort(compare)
						.at(-1)!;
				}
				let key = universal ? null : spell(node);
				// The old one-colon spelling of a pseudo-element.
				if (/^:(before|after|first-line|first-letter)$/.test(key ?? '')) {
					key = `:${key}`;
					specificity = [0, 0, 1];
				}
				push({ key, specificity, scoped: !global });
			}
		}
	}
	return readings;
}

/** CSS nesting: the child's `&` is the parent, or the parent goes in front of it. */
function nest(parent: Compound[], child: Compound[]): Compound[] {
	const at = child.findIndex((c) => c.parts.some((p) => p.nesting));
	if (at < 0) return [...parent, { ...child[0], combinator: child[0].combinator ?? ' ' }, ...child.slice(1)];
	const joined = [{ ...parent[0], combinator: child[at].combinator }, ...parent.slice(1)];
	const last = joined[joined.length - 1];
	joined[joined.length - 1] = { ...last, parts: [...last.parts, ...child[at].parts.filter((p) => !p.nesting)] };
	return [...child.slice(0, at), ...joined, ...child.slice(at + 1)];
}

function target(compounds: Compound[], conditions: Set<string>): Target {
	const keys = (c: Compound) => c.parts.flatMap((p) => (p.key ? [p.key] : []));
	const subject = keys(compounds[compounds.length - 1]);
	const ancestors = compounds
		.slice(0, -1)
		.map((c, i) => ({ combinator: compounds[i + 1].combinator ?? ' ', asks: new Set(keys(c)) }))
		.reverse();
	return {
		subject: new Set(subject.filter((k) => !k.startsWith('::'))),
		pseudoElement: subject.find((k) => k.startsWith('::')) ?? '',
		ancestors,
		conditions,
	};
}

const subset = (a: Set<string>, b: Set<string>) => [...a].every((x) => b.has(x));

/** Is everything `a` asks of the ancestors also asked by `b`? */
function within(a: Step[], b: Step[], i = 0, j = 0): boolean {
	if (i === a.length) return true;
	const { combinator, asks } = a[i];
	const here = (k: number) => subset(asks, b[k].asks) && within(a, b, i + 1, k + 1);
	if (combinator === '>' || combinator === '+') return b[j]?.combinator === combinator && here(j);
	for (let k = j; k < b.length; k++) {
		const sibling = b[k].combinator === '~' || b[k].combinator === '+';
		if (combinator === '~') {
			if (!sibling) return false;
			if (here(k)) return true;
		} else if (!sibling && here(k)) return true;
	}
	return false;
}

/** Does `rule` apply to every element `element` describes? */
const covers = (rule: Target, element: Target) =>
	rule.pseudoElement === element.pseudoElement &&
	subset(rule.subject, element.subject) &&
	subset(rule.conditions, element.conditions) &&
	within(rule.ancestors, element.ancestors);

/** The elements two rules both reach, where one asks for all the other does; else null. */
function meet(a: Target, b: Target): Target | null {
	if (a.pseudoElement !== b.pseudoElement) return null;
	const wider = <T>(x: T, y: T, holds: (p: T, q: T) => boolean) => (holds(x, y) ? y : holds(y, x) ? x : null);
	const subject = wider(a.subject, b.subject, subset);
	const ancestors = wider(a.ancestors, b.ancestors, within);
	const conditions = wider(a.conditions, b.conditions, subset);
	if (!subject || !ancestors || !conditions) return null;
	return { pseudoElement: a.pseudoElement, subject, ancestors, conditions };
}

/** Comma-separated items, leaving the commas inside brackets. */
const items = (value: string) => value.split(/,(?![^(]*\))/).map((v) => v.trim());
const ZERO = /^0*\.?0+(ms|s)?$/;

/** Does this declaration leave that switch off, so that nothing of its family moves? */
function off(d: Declaration, longhand: string): boolean {
	const value = d.value.toLowerCase();
	if (/^(initial|unset|revert|revert-layer)$/.test(value)) return true;
	return items(value).every((item) => {
		const none = /(^|\s)none(\s|$)/.test(item);
		if (longhand !== 'duration') return none;
		if (d.longhand) return ZERO.test(item);
		const time = item.match(/(?<![\w.-])\d*\.?\d+m?s\b/);
		return !item.includes('var(') && (!time || ZERO.test(time[0]));
	});
}

const rank = (d: Declaration) => [Number(d.important), ...d.specificity, d.order];
const sets = (longhand: string) => (d: Declaration) => d.longhand === null || d.longhand === longhand;
const strongest = (ds: Declaration[]) => ds.sort((a, b) => compare(rank(a), rank(b))).at(-1);

/** Every motion declaration in the stylesheet, once for each selector it is under. */
function declarations(path: string, source: string): Declaration[] {
	const text = path.endsWith('.css') ? `<style>${source}</style>` : source;
	const css = parse(text, { modern: true }).css;
	const out: Declaration[] = [];
	interface Context {
		selectors: { compounds: Compound[]; written: string }[];
		conditions: Set<string>;
		reduced: boolean;
		global: boolean;
	}
	const visit = (node: AST.CSS.Atrule | AST.CSS.Rule | AST.CSS.Declaration, ctx: Context) => {
		if (node.type === 'Declaration') {
			const match = node.property.match(MOTION);
			if (!match) return;
			const value = node.value.replace(/\s*!\s*important\s*$/i, '').replace(/\s+/g, ' ');
			const line = text.slice(0, node.start).split('\n').length;
			for (const { compounds, written } of ctx.selectors) {
				const scoped = !path.endsWith('.css') && compounds.some((c) => c.parts.some((p) => p.scoped));
				out.push({
					...target(compounds, ctx.conditions),
					family: match[1] as Family,
					longhand: match[2] ?? null,
					value,
					important: value !== node.value.replace(/\s+/g, ' '),
					specificity: add(sum(compounds), [0, scoped ? 1 : 0, 0]),
					order: node.start,
					reduced: ctx.reduced,
					text: `line ${line} \`${written} { ${node.property}: ${node.value.replace(/\s+/g, ' ')} }\``,
				});
			}
		} else if (node.type === 'Atrule') {
			if (/keyframes$/.test(node.name) || node.name === 'starting-style') return;
			let { reduced, conditions } = ctx;
			if (['media', 'supports', 'container'].includes(node.name)) {
				let clauses = node.prelude.includes(',') ? [node.prelude] : node.prelude.split(/\s+and\s+/i);
				if (node.name === 'media' && node.prelude.includes('prefers-reduced-motion')) {
					// Under "no preference" it never applies to someone who asked for less motion.
					if (/no-preference|\bnot\b/i.test(node.prelude)) return;
					reduced = true;
					clauses = clauses.filter((c) => !/^\(\s*prefers-reduced-motion\s*(:\s*reduce\s*)?\)$/i.test(c.trim()));
				}
				conditions = new Set([...conditions, ...clauses.map((c) => `@${node.name} ${c.trim()}`)]);
			}
			for (const child of node.block?.children ?? []) visit(child, { ...ctx, reduced, conditions });
		} else {
			const only = node.prelude.children[0].children[0].selectors;
			const globalBlock =
				only.length === 1 && only[0].type === 'PseudoClassSelector' && only[0].name === 'global' && !only[0].args;
			const written = text.slice(node.prelude.start, node.prelude.end).replace(/\s+/g, ' ');
			const own = node.prelude.children.flatMap((c) => expand(c, ctx.global));
			const selectors = globalBlock
				? ctx.selectors
				: ctx.selectors.length
					? ctx.selectors.flatMap((p) =>
							own.map((child) => ({ compounds: nest(p.compounds, child), written: `${p.written} { ${written} }` })),
						)
					: own.map((compounds) => ({ compounds, written }));
			const global = ctx.global || globalBlock;
			for (const child of node.block.children) visit(child, { ...ctx, selectors, global });
		}
	};
	const top: Context = { selectors: [], conditions: new Set(), reduced: false, global: false };
	for (const child of css?.children ?? []) visit(child, top);
	return out;
}

/** The reduced-motion resets in a stylesheet, counted, and each place one of them loses. */
export function losingResets(path: string, source: string): { resets: number; losses: string[] } {
	const all = declarations(path, source);
	const resets = all.filter((d) => d.reduced);
	const losses = new Set<string>();
	for (const reset of resets) {
		const family = all.filter((d) => d.family === reset.family);
		for (const other of family) {
			const element = meet(reset, other);
			if (!element) continue;
			const applying = family.filter((d) => covers(d, element));
			const winner = (longhand: string) => strongest(applying.filter(sets(longhand)));
			const stopped = SWITCHES[reset.family].some((longhand) => {
				const w = winner(longhand);
				return !w || off(w, longhand);
			});
			if (stopped) continue;
			const here = applying.filter((d) => d.reduced);
			for (const longhand of new Set(here.flatMap((d) => d.longhand ?? SWITCHES[d.family]))) {
				const w = winner(longhand)!;
				const mine = here.filter(sets(longhand));
				if (w.reduced || mine.some((d) => d.longhand === w.longhand && d.value === w.value)) continue;
				losses.add(`${strongest(mine)!.text} loses to ${w.text}`);
			}
		}
	}
	return { resets: resets.length, losses: [...losses] };
}
