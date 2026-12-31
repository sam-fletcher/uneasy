// A small kit for tests that have to check a stylesheet's RULES, in a suite
// with no DOM (so no getComputedStyle). Two jobs:
//
//   1. Read CSS without being fooled by comments: `stripComments`, `styleOf`,
//      `declarations`. A test that greps raw source fails when a comment
//      merely mentions a property, and passes when a comment hides nothing.
//
//   2. Answer "which rule wins?": `winning` runs the cascade (specificity,
//      then source order) for an element described by its classes, pseudo
//      states and attributes. It exists because the bug it catches is a
//      cascade bug: a hover rule out-ranking `.selected` so the selected
//      chip's border turned grey on hover. A grep can't see that.
//
// It understands only what the shared recipes use: compound selectors (no
// combinators), classes, attributes, pseudo-classes and :not(). It is not a
// CSS engine, and it throws on a selector it can't read rather than guess.

import { parse } from 'svelte/compiler';

/** Remove /* … *\/ and <!-- … --> comments, keeping newlines so line numbers hold. */
export function stripComments(source: string): string {
	return source
		.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
		.replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, ' '));
}

/** An element or component as Svelte's own parser reads it. */
export interface Tag {
	name: string;
	/** Its opening tag, as written. */
	open: string;
	/** What is written between the opening and closing tags. */
	inner: string;
	/** Its `class=` attributes, whole, as written. */
	classes: string[];
}

interface Node {
	type?: string;
	name?: unknown;
	start: number;
	end: number;
	attributes?: Node[];
}

const parsed = new Map<string, Tag[]>();

/** Every tag in some Svelte source or markup, in the order written. Read with the parser, not a
 *  pattern: a `>`, a quote or a brace inside an expression can't cut a tag short and drop it from
 *  a check. Throws on markup that doesn't parse, so made-up input has to close its tags. */
export function tagsOf(source: string): Tag[] {
	const known = parsed.get(source);
	if (known) return known;
	// Markup whose script was cut out still holds TypeScript in its expressions.
	const lead = source.includes('<script') ? '' : '<script lang="ts"></script>';
	const text = lead + source;
	const tags: Tag[] = [];
	const visit = (node: unknown): void => {
		if (!node || typeof node !== 'object') return;
		const n = node as Node;
		if (typeof n.name === 'string' && Array.isArray(n.attributes)) {
			const afterAttrs = n.attributes.at(-1)?.end ?? n.start + 1 + n.name.length;
			const openEnd = text.indexOf('>', afterAttrs) + 1;
			const close = text.lastIndexOf('</', n.end - 1);
			tags.push({
				name: n.name,
				open: text.slice(n.start, openEnd),
				inner: close >= openEnd ? text.slice(openEnd, close) : '',
				classes: n.attributes
					.filter((a) => a.type === 'Attribute' && a.name === 'class')
					.map((a) => text.slice(a.start, a.end)),
			});
		}
		Object.values(node).forEach(visit);
	};
	visit(parse(text, { modern: true }).fragment);
	parsed.set(source, tags);
	return tags;
}

/** Every `class=` attribute in some Svelte source, quoted or `{…}`, whole: a check that reads one
 *  sees each name in it, whether it is a plain word, an array entry or an object key. */
export function classAttrs(source: string): string[] {
	return tagsOf(source).flatMap((tag) => tag.classes);
}

const word = (name: string) => new RegExp(`(?<![\\w-])${name}(?![\\w-])`);

/** Does this tag's `class=` name `name`? */
export function hasClass(tag: Tag, name: string): boolean {
	return tag.classes.some((attr) => word(name).test(attr));
}

/** Does any `class=` attribute in some Svelte source name `name`? */
export function usesClass(source: string, name: string): boolean {
	return tagsOf(source).some((tag) => hasClass(tag, name));
}

/** The CSS of a .svelte file: its <style> blocks, comments removed. */
export function styleOf(svelteSource: string): string {
	const blocks = [...stripComments(svelteSource).matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)];
	return blocks.map((m) => m[1]).join('\n');
}

export interface Declaration {
	selector: string;
	prop: string;
	value: string;
}

export interface Rule {
	selector: string;
	body: string;
	order: number;
}

/** Flat rules (no nesting; @keyframes and @media bodies are skipped). */
export function parseRules(css: string): Rule[] {
	const flat = stripComments(css);
	const rules: Rule[] = [];
	let order = 0;
	for (const m of flat.matchAll(/([^{}@]+)\{([^{}]*)\}/g)) {
		const selector = m[1].trim();
		if (!selector || /^\d+%|^from\b|^to\b/.test(selector)) continue;
		rules.push({ selector, body: m[2], order: order++ });
	}
	return rules;
}

/**
 * The compound rules of a sheet, for winning(). winning() reads compound
 * selectors only and throws on anything else, so this keeps the compound parts
 * of each selector and drops a descendant, sibling, :has() or pseudo-element
 * part. A rule whose every part is dropped goes entirely. Other rules are read
 * by the source checks that sit beside each test.
 */
export function compoundOnly(css: string): string {
	return parseRules(css.replace(/@import[^;]*;/g, ''))
		.flatMap((r) => {
			const keep = r.selector
				.split(',')
				.map((s) => s.trim())
				.filter((s) => /^[^\s>+~]+$/.test(s) && !s.includes('::') && !s.includes(':has('));
			return keep.length ? [`${keep.join(',')}{${r.body}}`] : [];
		})
		.join('\n');
}

/** Every `prop: value` in every rule, with the rule's selector. */
export function declarations(css: string): Declaration[] {
	const out: Declaration[] = [];
	for (const r of parseRules(css)) {
		for (const d of r.body.split(';')) {
			const i = d.indexOf(':');
			if (i < 0) continue;
			const prop = d.slice(0, i).trim();
			if (prop) out.push({ selector: r.selector, prop, value: d.slice(i + 1).trim() });
		}
	}
	return out;
}

// ── Cascade ────────────────────────────────────────────────────────────────

export interface El {
	classes?: string[];
	/** Pseudo-classes that currently apply: 'hover', 'disabled', 'focus-visible'. */
	pseudos?: string[];
	attrs?: Record<string, string>;
}

type Spec = [number, number, number];
const TOKEN = /(\.[\w-]+|:not\((?:[^()]|\([^()]*\))*\)|:[\w-]+|\[[^\]]+\]|[a-zA-Z][\w-]*)/g;

function tokens(compound: string): string[] {
	const found = compound.match(TOKEN) ?? [];
	if (found.join('') !== compound.replace(/\s+/g, '')) {
		throw new Error(`cssTestKit can't read selector "${compound}" (compound selectors only)`);
	}
	return found;
}

function tokenMatches(tok: string, el: El): boolean {
	if (tok.startsWith('.')) return (el.classes ?? []).includes(tok.slice(1));
	if (tok.startsWith(':not(')) return !compoundMatches(tok.slice(5, -1), el);
	if (tok.startsWith(':')) return (el.pseudos ?? []).includes(tok.slice(1));
	if (tok.startsWith('[')) {
		const m = tok.match(/^\[([\w-]+)(?:=['"]?([^'"\]]*)['"]?)?\]$/);
		if (!m) throw new Error(`cssTestKit can't read attribute selector ${tok}`);
		const have = el.attrs?.[m[1]];
		return m[2] === undefined ? have !== undefined : have === m[2];
	}
	return true; // an element name: every specimen is the element the file styles
}

function compoundMatches(compound: string, el: El): boolean {
	return tokens(compound).every((t) => tokenMatches(t, el));
}

function specOf(compound: string): Spec {
	let a = 0,
		b = 0,
		c = 0;
	for (const t of tokens(compound)) {
		if (t.startsWith(':not(')) {
			const [x, y, z] = specOf(t.slice(5, -1));
			a += x;
			b += y;
			c += z;
		} else if (t.startsWith('.') || t.startsWith('[') || t.startsWith(':')) b += 1;
		else c += 1;
	}
	return [a, b, c];
}

const higher = (x: Spec, y: Spec) => x[0] - y[0] || x[1] - y[1] || x[2] - y[2];

/** The value `prop` ends up with on `el`, or null if no rule sets it. */
export function winning(css: string, prop: string, el: El): string | null {
	let best: { spec: Spec; order: number; value: string } | null = null;
	for (const rule of parseRules(css)) {
		for (const sel of rule.selector.split(',').map((s) => s.trim())) {
			if (!compoundMatches(sel, el)) continue;
			const decl = rule.body
				.split(';')
				.map((d) => d.split(/:(.*)/s))
				.find(([p]) => p && p.trim() === prop);
			if (!decl) continue;
			const spec = specOf(sel);
			if (!best || higher(spec, best.spec) > 0 || (higher(spec, best.spec) === 0 && rule.order > best.order)) {
				best = { spec, order: rule.order, value: decl[1].trim() };
			}
		}
	}
	return best ? best.value : null;
}
