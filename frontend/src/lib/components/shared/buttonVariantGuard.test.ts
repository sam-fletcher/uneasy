import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { classAttrs, hasClass, stripComments, tagsOf } from './cssTestKit';

/*
 * Every square button is one of six looks (docs/style/components/recipes.md "Buttons"): main
 * (`.primary`), secondary (`.secondary`), greyed out (`:disabled`, or the
 * `.submitted` lock), done (`.done-btn.active`, always on top of one of the
 * first two), and quiet (`.quiet`). `.action-btn` on its own draws NOTHING of the six: the browser
 * paints its own light-grey button. Spread Rumors' take step "Back" shipped that
 * way, and nobody noticed because it still worked.
 *
 * This fails when a .svelte file has an element with the `.action-btn` class and
 * no way to become a variant. A variant can arrive as:
 *   - a word in the class attribute (`class="action-btn secondary"`);
 *   - a key in a class object (`class={['action-btn', { primary: …, secondary: … }]}`),
 *     which is how the landing page's submit chooses its own;
 *   - a word inside a class expression (`class="action-btn {x ? 'secondary' : 'primary'}"`).
 * All three put the word in the tag's text, so the test looks for it there. It
 * reads markup, so a class built in a script (`class={klass}`) can't be seen;
 * no button in the app does that today.
 */

const SRC = join(__dirname, '..', '..', '..'); // frontend/src
const rel = (f: string) =>
	f
		.slice(SRC.length + 1)
		.split('\\')
		.join('/');

function walk(dir: string, out: string[] = []): string[] {
	for (const name of readdirSync(dir)) {
		const full = join(dir, name);
		if (statSync(full).isDirectory()) walk(full, out);
		else if (name.endsWith('.svelte')) out.push(full);
	}
	return out;
}

/** The markup of a .svelte file: no script, no style, no comments. */
function markupOf(source: string): string {
	return stripComments(source)
		.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
		.replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '');
}

const VARIANT = /(?<![\w-])(?:primary|secondary|submitted|quiet)(?![\w-])/;

/** Every element in some markup with the `.action-btn` class and no variant, as its tag text. */
export function bareActionButtons(markup: string): string[] {
	return tagsOf(markup)
		.filter((tag) => hasClass(tag, 'action-btn') && !VARIANT.test(tag.open))
		.map((tag) => tag.open);
}

const FILES = walk(SRC);

describe('every .action-btn is one of the looks', () => {
	it('no .svelte file draws a bare .action-btn', () => {
		const offenders: string[] = [];
		for (const file of FILES) {
			const markup = markupOf(readFileSync(file, 'utf8'));
			for (const tag of bareActionButtons(markup)) offenders.push(`${rel(file)}: ${tag.replace(/\s+/g, ' ')}`);
		}
		expect(
			offenders,
			"a bare .action-btn draws as the browser's own button: add .primary (the step's next move), .secondary (anything else you can press) or .quiet (an action the app advises against)",
		).toEqual([]);
	});

	// The guard has to bite, and has to leave alone the ways the app chooses a variant.
	describe('the matcher', () => {
		it('finds the Back button as Spread Rumors drew it, over several lines and an inline handler', () => {
			const back = `<button class="action-btn" onclick={() => { picks.takeStep = 'options'; }}>
				Back
			</button>`;
			expect(bareActionButtons(back)).toHaveLength(1);
		});

		it('finds a bare one among buttons that have a variant', () => {
			const html = `<button class="action-btn primary" disabled={a}>Go</button>
				<button class="action-btn">Back</button>`;
			expect(bareActionButtons(html)).toHaveLength(1);
		});

		it('lets a variant arrive as a word, a key in a class object or a class expression', () => {
			expect(bareActionButtons('<button class="action-btn secondary lr-edit">Edit</button>')).toEqual([]);
			expect(bareActionButtons('<button class="action-btn submitted" disabled>Submitted</button>')).toEqual([]);
			expect(bareActionButtons('<button class="action-btn quiet">Turn off both on this device</button>')).toEqual([]);
			// the landing page's submit
			expect(
				bareActionButtons(`<button
					class={[
						'action-btn',
						{ primary: !(mode === 'login' && passkeyLogin), secondary: mode === 'login' && passkeyLogin },
					]}
					type="submit"
				>Sign in</button>`),
			).toEqual([]);
			expect(
				bareActionButtons(
					`<button class="action-btn {scene.canBreakFirst ? 'secondary' : 'primary'}" onclick={go}>Go</button>`,
				),
			).toEqual([]);
		});

		it('finds a bare one whose base word sits in an array, after an object included', () => {
			expect(bareActionButtons("<button class={['action-btn', { gone: answered }]}>Back</button>")).toHaveLength(1);
			expect(bareActionButtons("<button class={[{ gone: answered }, 'action-btn']}>Back</button>")).toHaveLength(1);
		});

		it('reads past a `>`, a brace in a quote and braces three deep', () => {
			const tags = [
				"<button class={['action-btn', { late: n > 0 }]}>Back</button>",
				"<button onclick={() => go('}')} class='action-btn'>Back</button>",
				'<button class={{ [`${a ? `${b}` : c}`]: n > 0, "action-btn": true }}>Back</button>',
			];
			for (const tag of tags) expect(bareActionButtons(tag), tag).toHaveLength(1);
		});

		it('ignores another class that only contains the word, and elements without the class', () => {
			expect(bareActionButtons('<div class="my-action-btn">x</div><button class="chip">y</button>')).toEqual([]);
		});
	});

	it('sees the buttons it is meant to guard', () => {
		let variants = 0;
		for (const file of FILES) {
			const attrs = classAttrs(markupOf(readFileSync(file, 'utf8')));
			variants += attrs.filter((attr) => /(?<![\w-])action-btn(?![\w-])/.test(attr)).length;
		}
		// A regression in the file walk or the markup strip would pass the offenders test with nothing to look at.
		expect(variants).toBeGreaterThan(40);
	});
});
