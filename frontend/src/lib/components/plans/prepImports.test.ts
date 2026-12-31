import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

/*
 * The preparation forms are part of the table page (plans/registry.ts), so whatever a form imports,
 * however many files deep, is on every table load. A form may draw the shared widgets and the pieces
 * named below. Any other component it reaches is most likely part of a plan's resolution, which
 * loads on demand; if a form really does draw it, add it here.
 *
 * What it can't see: a component handed in as a prop or through context, a dynamic `import()` (which
 * the build keeps apart anyway), what is under components/shared/ (all let through), and the weight
 * of plain `.ts` modules, which it walks through but never refuses.
 */

const LIB = resolve(__dirname, '../..');
const COMPONENTS = join(LIB, 'components');

/** Components a form may draw besides components/shared/ and the forms themselves. */
const MAY_DRAW = [
	'AssetCardSelectable.svelte',
	'AssetTypeIcon.svelte',
	'CrownGlyph.svelte',
	'HelpGlyph.svelte',
	'HelpMark.svelte',
	'LogMark.svelte',
	'plans/CardPicker.svelte',
	'plans/DifficultyList.svelte',
	'plans/FormField.svelte',
	'plans/PlayerChips.svelte',
	'plans/duel/DuelTermsFields.svelte',
	'plans/shared/DifficultyPiece.svelte',
	'plans/shared/MainCharacterNote.svelte',
	'plans/shared/NoRoll.svelte',
];

const forms = readdirSync(__dirname, { withFileTypes: true })
	.filter((entry) => entry.isDirectory())
	.map((entry) => join(__dirname, entry.name, 'PrepForm.svelte'))
	.filter((file) => existsSync(file));

// `import … from 'x'`, `import 'x'` and `export … from 'x'`; not `import type`, which the build drops.
const IMPORT = /^\s*(?:import|export)\s+(?!type\b)(?:[^;'"]*?\sfrom\s+)?['"]([^'"]+)['"]/gm;

/** The file an import names, or null for a package or a stylesheet. */
function fileFor(spec: string, from: string): string | null {
	if (spec.endsWith('.css') || !(spec.startsWith('.') || spec.startsWith('#lib/'))) return null;
	const path = spec.startsWith('#lib/') ? join(LIB, spec.slice('#lib/'.length)) : resolve(dirname(from), spec);
	const tries = [path, path.replace(/\.js$/, '.ts'), `${path}.ts`, join(path, 'index.ts')];
	const found = tries.find((file) => existsSync(file) && statSync(file).isFile());
	// An import the walk can't follow would end it there without a word.
	if (!found) throw new Error(`can't follow '${spec}' from ${relative(LIB, from)}`);
	return found;
}

/** Every file a form imports, however deep, with the chain of imports that reaches it. */
function reachedFrom(form: string): Map<string, string[]> {
	const chains = new Map([[form, [form]]]);
	// A Map visits what is added to it while it is being walked.
	for (const [file, chain] of chains) {
		for (const [, spec] of readFileSync(file, 'utf8').matchAll(IMPORT)) {
			const next = fileFor(spec, file);
			if (next && !chains.has(next)) chains.set(next, [...chain, next]);
		}
	}
	return chains;
}

const name = (file: string) => relative(COMPONENTS, file);
const drawn = forms.flatMap((form) =>
	[...reachedFrom(form)].filter(([file]) => file.endsWith('.svelte')).map(([file, chain]) => ({ file, chain })),
);

describe('what the preparation forms bring onto the table page', () => {
	it('walks all twelve forms', () => {
		expect(forms).toHaveLength(12);
	});

	it('is only what a form draws: no component of a plan’s resolution', () => {
		const allowed = (file: string) =>
			file.startsWith('shared/') || /^plans\/\w+\/PrepForm\.svelte$/.test(file) || MAY_DRAW.includes(file);
		const strays = drawn.filter(({ file }) => !allowed(name(file))).map(({ chain }) => chain.map(name).join(' → '));
		expect(strays).toEqual([]);
	});

	it('lists nothing a form has stopped drawing', () => {
		const reached = new Set(drawn.map(({ file }) => name(file)));
		expect(MAY_DRAW.filter((file) => !reached.has(file))).toEqual([]);
	});
});
