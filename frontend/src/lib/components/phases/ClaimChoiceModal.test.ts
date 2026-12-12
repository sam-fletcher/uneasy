import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { declarations, styleOf } from '../shared/cssTestKit';

/*
 * A take step is a finished step from the start (ruled 2026-12-01): it wears
 * the done tick, drawn by the same rule a done disclosure step uses, and it
 * stays a plain row. The modal renders its claim steps only in the browser (the
 * cards are seeded in $effect), so these checks read what the component emits
 * and what its stylesheet declares, the way disclosure.test.ts does.
 */

const SRC = readFileSync(join(__dirname, 'ClaimChoiceModal.svelte'), 'utf8');
const CSS = declarations(styleOf(SRC));

/** The take row's markup, from its opening tag to its closing one. */
function takeRow(): string {
	const start = SRC.indexOf('<section class="step take');
	expect(start).toBeGreaterThan(-1);
	return SRC.slice(start, SRC.indexOf('</section>', start));
}

describe('a take step wears the done tick', () => {
	it('the take row is a done step, and its marker is the tick', () => {
		const row = takeRow();
		expect(row).toMatch(/^<section class="step take done">/);
		expect(row).toMatch(/<span class="step-marker">✓<\/span>/);
	});

	it('the tick comes before the track code, so the title lines up with the card rows', () => {
		const row = takeRow();
		expect(row.indexOf('step-marker')).toBeLessThan(row.indexOf('track-code'));
	});

	it("the marker is painted by the done step's rule alone: no second copy", () => {
		const fills = CSS.filter((d) => d.prop === 'background' && d.selector.includes('step-marker'));
		expect(fills.map((d) => d.selector)).toEqual(['.step.done .step-marker']);
		expect(CSS.filter((d) => d.selector.includes('step.take') && d.selector.includes('step-marker'))).toEqual([]);
	});

	it('the take title keeps the main text colour', () => {
		const title = CSS.find((d) => d.selector === '.step.take .step-title' && d.prop === 'color');
		expect(title?.value).toBe('var(--color-text)');
	});

	it('the take row is a plain row: no caret, no button, nothing to open', () => {
		const row = takeRow();
		expect(row).not.toMatch(/<button/);
		expect(row).not.toMatch(/aria-expanded/);
		expect(row).not.toMatch(/tap-row/);
		expect(row).not.toMatch(/RowMark/);
	});
});

/*
 * A shut claim step keeps its body mounted and hides it, rather than unmounting
 * it. The suggestion picker's reroll position and the asset step's fetched pools
 * live in the body, so an `{#if isOpen}` around it reset both on every close
 * (the owner reported it). These guards pin the shape that keeps them.
 */
describe('a shut claim step keeps its body mounted', () => {
	const bodyTag = (): string => {
		const start = SRC.indexOf('<div class="step-body disclosure-body"');
		expect(start).toBeGreaterThan(-1);
		return SRC.slice(start, SRC.indexOf('>', start) + 1);
	};

	it('the body is always rendered and hidden when its step is shut', () => {
		expect(bodyTag()).toContain('hidden={!isOpen}');
	});

	it('the body is not wrapped in an if block, so closing it does not unmount it', () => {
		const start = SRC.indexOf('<div class="step-body disclosure-body"');
		const before = SRC.slice(0, start);
		// The nearest block tag opened before the body must not be `{#if isOpen}`.
		const lastIf = before.lastIndexOf('{#if isOpen}');
		const lastEach = before.lastIndexOf('{#each steps');
		expect(lastIf).toBeLessThan(lastEach);
	});

	it('the aria-controls target always exists, so it always names the body', () => {
		expect(SRC).toMatch(/aria-controls=\{`step-body-\$\{idx\}`\}/);
		expect(SRC).not.toMatch(/aria-controls=\{isOpen/);
	});
});

/*
 * What keeps the sheet from following the table is how the component's effects track. A unit test
 * cannot run an effect (it compiles for the server, where effects are no-ops), so the shape that
 * matters is pinned in the source, as the guards above do for the markup: the seed effect reads the
 * `choice` prop and calls the sheet untracked, the suggestions load once on mount and is not an
 * effect (the only other effect saves what is typed), and the sheet's snapshot reads the live props
 * inside `untrack`.
 */
describe('the sheet does not re-run when the table moves', () => {
	const MODULE = readFileSync(join(__dirname, '..', '..', 'prologue', 'claimSheet.svelte.ts'), 'utf8');

	it('the seed effect tracks the choice id only, and calls the sheet untracked', () => {
		expect(SRC).toMatch(
			/\$effect\(\(\) => \{\s*const id = choice\.id;\s*untrack\(\(\) => claim\.seedFor\(id\)\);\s*\}\);/,
		);
	});

	it('the suggestions load once, on mount, and is not an effect', () => {
		expect(SRC).toMatch(/onMount\(\(\) => \{\s*void claim\.loadSuggestions\(\);/);
		expect(SRC.match(/\$effect\(/g)).toHaveLength(2);
		// The second saves what is typed, after the seed: the other order would save a blank form.
		expect(SRC.indexOf('$effect(() => claim.save());')).toBeGreaterThan(SRC.indexOf('claim.seedFor(id)'));
	});

	it('the snapshot reads the live hands, assets and round inside untrack', () => {
		const snap = MODULE.slice(MODULE.indexOf('#snapshot(): Shown {'));
		const body = snap.slice(0, snap.indexOf('\n\t}\n'));
		expect(body).toContain('return untrack(() => {');
		expect(body.indexOf('untrack(')).toBeLessThan(body.indexOf('this.#inputs'));
	});
});
