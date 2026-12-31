import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { render } from 'svelte/server';
import PeekCard from './PeekCard.svelte';
import PeekProbe from '#lib/testing/PeekProbe.svelte';
import AssetName from '#lib/components/shared/AssetName.svelte';
import MentionedText from '#lib/components/chat/MentionedText.svelte';
import Quote from '#lib/components/shared/Quote.svelte';
import TakeNoteField from '#lib/components/phases/prologue/TakeNoteField.svelte';
import PeerTrackPick from '#lib/components/phases/prologue/PeerTrackPick.svelte';
import { PEEK_DATA_KEY, PEEK_LAYER_KEY } from '#lib/peek/assetPeek.svelte.js';
import { text } from '#lib/testing/html.js';
import type { Asset, Marginalium, Player, Secret } from '#lib/api/index.js';

/*
 * The asset peek (DECISIONS "Screen anatomy" > "Asset peeks", owner, 2026-12-11): which names
 * press, what the card shows, and the fields a name had to move out of. Rendered through
 * svelte/server (no DOM): opening, closing and placing are e2e and assetPeek.test.ts.
 */

const otto = { id: 7, display_name: 'otto', seat_order: 2, token_color: null } as Player;
const note = (id: number, words: string, torn = false): Marginalium =>
	({ id, asset_id: 1, position: id, text: words, is_torn: torn }) as Marginalium;
const asset = (over: Partial<Asset> = {}): Asset =>
	({
		id: 1,
		name: 'Ser Aldric',
		owner_id: 7,
		asset_type: 'peer',
		is_main_character: false,
		is_leveraged: false,
		is_destroyed: false,
		secret_count: 0,
		marginalia: [],
		...over,
	}) as Asset;

/** What a table page provides: without it, nothing presses. */
const table = () =>
	new Map<symbol, unknown>([
		[PEEK_DATA_KEY, { assets: () => [asset()], players: () => [otto], secrets: () => [] }],
		[PEEK_LAYER_KEY, Symbol('layer')],
	]);

const html = (component: unknown, props: Record<string, unknown> = {}, context = table()) =>
	render(component as never, { props, context } as never).body;
const presses = (body: string) => body.includes('data-asset-peek');

describe('which names press', () => {
	it('a name with an id on a table page, as a role="button" span that says whether it is open', () => {
		const out = html(AssetName, { id: 1 });
		expect(out).toMatch(/<span[^>]*role="button"[^>]*>/);
		// aria-expanded is what keeps a copy's guard from disabling it (copyGuard.ts).
		expect(out).toMatch(/aria-expanded="false"/);
		expect(out).toMatch(/tabindex="0"/);
		expect(out).not.toContain('<button');
		expect(text(out)).toBe('Ser Aldric');
	});

	it('not a name with no id, or an id the table does not hold', () => {
		expect(presses(html(AssetName, { name: 'Ser Aldric' }))).toBe(false);
		expect(presses(html(AssetName, { name: 'Ser Aldric', id: 99 }))).toBe(false);
		expect(presses(html(AssetName, { name: 'Ser Aldric', id: null }))).toBe(false);
	});

	it('not without a table: the landing page and a component alone keep plain names', () => {
		expect(presses(html(AssetName, { id: 1, name: 'Ser Aldric' }, new Map()))).toBe(false);
	});

	it('not a set piece, and not inside a control told as a prop', () => {
		expect(presses(html(AssetName, { id: 1, setPiece: true }))).toBe(false);
		expect(presses(html(AssetName, { id: 1, inControl: true }))).toBe(false);
	});

	it('not inside a chip, an option card, or a control wrapper', () => {
		for (const where of ['chip', 'option', 'in-control'] as const) {
			const out = html(PeekProbe, { where });
			expect(presses(out), where).toBe(false);
			expect(out, where).toContain('Ser Aldric');
		}
		expect(presses(html(PeekProbe, { where: 'not-control' }))).toBe(true);
	});

	it('a finished step’s line presses while it is text, and not once it is a row that opens', () => {
		expect(presses(html(PeekProbe, { where: 'finished' }))).toBe(true);
		expect(presses(html(PeekProbe, { where: 'finished-detail' }))).toBe(false);
	});

	it('a chat @mention of a peer presses; words a player typed never do', () => {
		const props = { players: [otto], assets: [asset()] };
		expect(presses(html(MentionedText, { ...props, body: 'ask <@a:1> about it' }))).toBe(true);
		expect(presses(html(MentionedText, { ...props, body: 'ask Ser Aldric or **Ser Aldric** about it' }))).toBe(false);
		expect(presses(html(Quote, { text: 'ask **Ser Aldric**' }))).toBe(false);
	});
});

/* A name inside a raw control can't find out for itself (no closest() without a DOM), so the
 * file that writes the control must say it: `inControl` on the name, or `<InControl>` (or
 * provideNameInControl, for a component that is all one control) around what goes in it. Three
 * things can put a pressable name inside one: an `AssetName` with an id, a `SlotText` or
 * `MentionedText` with the table's assets, and a `{@render}` of a snippet that may hold either. */
describe('what goes inside a raw control says it is in one', () => {
	const SRC = join(__dirname, '..', '..', '..');
	const walk = (dir: string): string[] =>
		readdirSync(dir).flatMap((n) => {
			const full = join(dir, n);
			return statSync(full).isDirectory() ? walk(full) : n.endsWith('.svelte') ? [full] : [];
		});

	const offenders = (markup: string): string[] => {
		if (/\bprovideNameInControl\(/.test(markup)) return [];
		const src = markup.replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style)\b[\s\S]*?<\/\1>/g, '');
		const TAGS =
			/<(\/?)(button|label|summary|a|InControl)\b|<(?:AssetName|SlotText|MentionedText)\b[\s\S]*?\/>|\{@render\s[^}]*\}/g;
		const bad: string[] = [];
		let control = 0;
		let told = 0;
		for (const [match, closing, tag] of src.matchAll(TAGS)) {
			if (tag === 'InControl') told += closing ? -1 : 1;
			else if (tag) control += closing ? -1 : 1;
			else if (control > 0 && told === 0) {
				const name = match.startsWith('<AssetName');
				const presses = match.startsWith('{@render')
					? true
					: name
						? /\{assets\}|\bid=|assets=/.test(match) && !/\binControl\b/.test(match)
						: /\{assets\}|assets=/.test(match);
				if (presses) bad.push(match.replace(/\s+/g, ' '));
			}
		}
		return bad;
	};

	it('the scan sees one', () => {
		expect(offenders('<button>take <AssetName {assets} id={1} /></button>')).toHaveLength(1);
		expect(offenders('<button><AssetName id={1} inControl /></button>')).toHaveLength(0);
		expect(offenders('<label><AssetName name="x" /></label>')).toHaveLength(0);
		expect(offenders('<button></button><p><AssetName id={1} /></p>')).toHaveLength(0);
		expect(offenders('<label><SlotText {text} {assets} /></label>')).toHaveLength(1);
		expect(offenders('<button>{@render title()}</button>')).toHaveLength(1);
		expect(offenders('<button><InControl>{@render title()}</InControl></button>')).toHaveLength(0);
		expect(offenders('<div>{@render title()}</div>')).toHaveLength(0);
	});

	it('has none in the app', () => {
		const found = walk(SRC).flatMap((f) =>
			offenders(readFileSync(f, 'utf8')).map((o) => `${f.slice(SRC.length + 1)}: ${o}`),
		);
		expect(found).toEqual([]);
	});
});

describe('the card', () => {
	const secret = (id: number, words: string) => ({ id, asset_id: 1, text: words }) as Secret;
	const card = (a: Asset, props: Record<string, unknown> = {}) => html(PeekCard, { asset: a, owner: otto, ...props });

	it('draws the retinue card’s title line: owner, type, name, then the marks', () => {
		const out = card(asset({ is_main_character: true, is_leveraged: true, secret_count: 3 }), { hidden: 2 });
		const order = ['data-shape="triangle"', 'aria-label="Peer"', 'Ser Aldric', 'Main character', 'Leveraged'];
		const at = order.map((mark) => out.indexOf(mark));
		expect(at.every((i) => i >= 0)).toBe(true);
		expect([...at].sort((a, b) => a - b)).toEqual(at);
		expect(out).toContain('aria-label="otto"');
		expect(out).toContain('aria-label="2 secrets hidden from you"');
	});

	it('runs the notes on as numbered senses, a torn one struck and said', () => {
		const out = card(asset({ marginalia: [note(1, 'Fears deep water.'), note(2, 'Owes a life.', true)] }));
		expect(text(out)).toContain('1 Fears deep water.');
		expect(text(out)).toContain('2 torn: Owes a life.');
		expect(out.match(/class="note(?=[^"]* torn[ "])/g)).toHaveLength(1);
	});

	it('has no heading, count, help mark, checkbox or open eye on the title line', () => {
		const out = card(asset({ marginalia: [note(1, 'x')], secret_count: 1 }), { secrets: [secret(1, 'the seal')] });
		expect(out).not.toMatch(/Marginalia|role="checkbox"|help-mark|\?<\/button/);
		expect(out.split('data-peek-body')[0]).not.toContain('secrets you can read');
	});

	it('lists each readable secret on its own line behind an eye', () => {
		const out = card(asset(), { secrets: [secret(1, 'the first'), secret(2, 'the second')] });
		expect(out.match(/<li/g)).toHaveLength(2);
		expect(out.match(/aria-label="Secret you can read"/g)).toHaveLength(2);
		expect(text(out)).toContain('the second');
	});

	it('keeps a destroyed asset’s grey title and Destroyed, with no leveraged die', () => {
		const out = card(asset({ is_destroyed: true, is_leveraged: true }));
		expect(out).toMatch(/class="peek-card[^"]*destroyed/);
		expect(text(out)).toContain('Destroyed');
		expect(out).not.toContain('aria-label="Leveraged"');
	});

	it('says so when there is nothing to show under the title', () => {
		expect(text(card(asset()))).toContain('No marginalia recorded.');
	});

	it('nothing in it opens another peek', () => {
		const out = card(asset({ marginalia: [note(1, 'Owes <@a:1> money, **Ser Aldric**.')] }));
		expect(presses(out)).toBe(false);
	});

	it('takes keyboard scrolling only when it is capped', () => {
		expect(card(asset())).not.toMatch(/data-peek-body[^>]*tabindex/);
		expect(card(asset(), { maxHeight: 200 })).toMatch(/data-peek-body="?[^>]*tabindex="0"/);
	});
});

/* The take step's question and hint left the box's <label> so a press on a name in them opens
 * its peek without focusing the box. The box keeps its accessible name and description. */
describe('the fields the names moved out of', () => {
	const take = {
		tile: { frame: 'being', tile: 'the Claimant' },
		asset: { id: 1, name: 'Ser Aldric', noteRoom: true },
		holder: otto,
		note: '',
	};

	it('the take step’s box is named by the question and described by the hint, outside any label', () => {
		const out = html(TakeNoteField, take);
		expect(out).not.toContain('<label');
		const id = (suffix: string) => out.match(new RegExp(`id="([^"]+-${suffix})"`))![1]!;
		expect(out).toMatch(new RegExp(`<textarea[^>]*aria-labelledby="${id('question')}"`));
		expect(out).toMatch(new RegExp(`<textarea[^>]*aria-describedby="${id('hint')}"`));
		expect(text(out.slice(out.indexOf(`id="${id('question')}"`) - 40, out.indexOf('<textarea')))).toContain(
			'Why does being the Claimant let you take Ser Aldric',
		);
		expect(text(out.slice(out.indexOf(`id="${id('hint')}"`) - 40))).toContain('Adds 1 marginalia to Ser Aldric');
		// Both names press.
		expect(out.match(/data-asset-peek/g)).toHaveLength(2);
	});

	it('with no asset to name, it is described by nothing', () => {
		expect(html(TakeNoteField, { ...take, asset: null })).not.toContain('aria-describedby');
	});

	it('a made peer’s box is named and described the same way', () => {
		const out = html(PeerTrackPick, {
			name: 'Brother Aldric',
			made: true,
			round: 2,
			track: 'esteem',
			note: '',
			onPick: () => {},
		});
		expect(out).not.toContain('<label');
		const id = (suffix: string) => out.match(new RegExp(`id="([^"]+-${suffix})"`))![1]!;
		expect(out).toMatch(new RegExp(`<textarea[^>]*aria-labelledby="${id('question')}"`));
		expect(out).toMatch(new RegExp(`<textarea[^>]*aria-describedby="${id('hint')}"`));
	});
});
