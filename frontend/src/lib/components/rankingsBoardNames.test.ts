import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { render } from 'svelte/server';
import { parse } from 'svelte/compiler';
import TrackBoard from './phases/prologue/TrackBoard.svelte';
import { marksOf } from '#lib/record/projectedRankings.js';
import type { Player, PrologueScore, Ranking } from '#lib/api/index.js';

/*
 * A name on a piece of the rankings board is in its player's colour
 * (docs/decisions/screen-anatomy/inside-a-step.md, owner, 2026-12-14). It was
 * plain for weeks because the piece was classed `.chip`, whose names take the
 * chip's colour. tests/e2e/rankings_board_names.spec.ts reads the colour a
 * browser paints, but e2e runs nightly; this holds the two ways it can go plain
 * on every pull request:
 *
 *   - a rule in inlineText.css or TrackBoard recolours a name under the board's
 *     classes;
 *   - a piece picks up another class, and with it some other sheet's rules.
 */

const player = (id: number, name: string) =>
	({ id, game_id: 1, account_id: id, display_name: name, seat_order: id }) as Player;
const players = [player(1, 'alice'), player(2, 'bob'), player(3, 'carol')];
const TRACKS = ['power', 'knowledge', 'esteem'] as const;

// Three players: the dummies hold ranks 1 and 5.
const rankings: Ranking[] = TRACKS.flatMap((category, i) =>
	[null, 1, 2, 3, null].map((player_id, rank) => ({
		id: i * 10 + rank + 1,
		game_id: 1,
		player_id,
		category,
		rank: rank + 1,
	})),
);
const scores = TRACKS.flatMap((track) =>
	players.map((p) => ({ player_id: p.id, track, points: 100 + p.id })),
) as PrologueScore[];
const live = {
	ranked: { power: [1, 2, 3], knowledge: [2, 3, 1], esteem: [3, 1, 2] },
	points: new Map(players.map((p) => [p.id, { power: 1, knowledge: 2, esteem: 3 }])),
	sealed: [{ player_id: 1, card_id: 1, track: 'power', points: 100 }],
};

/** Everything that changes what a piece holds or how it is classed. */
const STATES: Record<string, Record<string, unknown>> = {
	'the plain ladder': {},
	'the closing, with points': { scores },
	'the live Prologue, with a sealed peer': { live },
	'Now, with room for arrows': { marks: new Map() },
	'After, with arrows': {
		marks: marksOf([{ player_id: 3, category: 'power', mark: 'up', shift: 1 }]),
	},
	'headings that open': { plansPeek: true },
};
const RENDERED = Object.entries(STATES).map(
	([state, extra]) =>
		[
			state,
			render(TrackBoard as never, { props: { players, rankings, currentPlayerID: 1, ...extra } } as never)
				.body as string,
		] as const,
);
const classesOf = (attribute: string) => attribute.split(/\s+/).filter((c) => c && !c.startsWith('svelte-'));
const BOARD_CLASSES = new Set(
	RENDERED.flatMap(([, out]) => [...out.matchAll(/ class="([^"]*)"/g)].flatMap((m) => classesOf(m[1]))),
);

/** Just the fields of svelte's CSS tree that this reads. */
interface Node {
	type: string;
	name?: string;
	property?: string;
	value?: string;
	prelude?: { children: { children: Node[] }[] };
	block?: { children: Node[] };
}

function walk(node: unknown, visit: (n: Node) => boolean | void): void {
	if (!node || typeof node !== 'object') return;
	if ('type' in node && visit(node as Node) === false) return;
	for (const child of Object.values(node)) walk(child, visit);
}

/** The classes a piece of selector asks for, `:global(…)` included and `:not(…)` left out. */
function classesIn(node: unknown): string[] {
	const names: string[] = [];
	walk(node, (n) => {
		if (n.type === 'PseudoClassSelector' && n.name === 'not') return false;
		if (n.type === 'ClassSelector') names.push(n.name!);
	});
	return names;
}

/** Each `color` a stylesheet gives a player's name, with the classes its selector asks for. */
function nameColours(css: string) {
	const found: { selector: string; classes: string[]; value: string }[] = [];
	walk(parse(css.includes('<style>') ? css : `<style>${css}</style>`, { modern: true }).css, (n) => {
		if (n.type !== 'Rule') return;
		const colour = n.block!.children.find((d) => d.property === 'color' || d.property === '-webkit-text-fill-color');
		if (!colour) return;
		for (const complex of n.prelude!.children) {
			const subject = classesIn(complex.children.at(-1));
			if (!subject.includes('player-name') && !subject.includes('player-name-text')) continue;
			const classes = classesIn(complex);
			found.push({ selector: classes.map((c) => `.${c}`).join(' '), classes, value: colour.value! });
		}
	});
	return found;
}

/** The ones that reach a name on the board and give it something other than its player's colour. */
const recolouring = (css: string) =>
	nameColours(css).filter(
		(r) => r.classes.every((c) => BOARD_CLASSES.has(c)) && !r.value.startsWith('var(--player-name-color'),
	);

const read = (file: string) => readFileSync(join(__dirname, file), 'utf8');
/** A .svelte file's style block alone, so that its script isn't parsed twice over. */
const styleBlock = (file: string) => read(file).match(/<style>[\s\S]*<\/style>/)![0];

describe("the rankings board keeps names in their players' colours", () => {
	it('has a board with names on it, and the rule that colours them', () => {
		for (const [state, out] of RENDERED) expect(out, state).toContain('class="player-name labelled"');
		expect(nameColours(read('shared/inlineText.css')).map((r) => r.value)).toContain(
			'var(--player-name-color, var(--player-unknown))',
		);
	});

	it.each(['shared/inlineText.css', 'phases/prologue/TrackBoard.svelte'])('%s recolours none of them', (file) => {
		const css = file.endsWith('.svelte') ? styleBlock(file) : read(file);
		expect(recolouring(css)).toEqual([]);
	});

	it.each(RENDERED)('%s: a piece has no class but its own', (_state, out) => {
		const pieces = [...out.matchAll(/<div class="([^"]*\brank-piece\b[^"]*)"/g)];
		expect(pieces).toHaveLength(9);
		const extra = pieces.flatMap((m) => classesOf(m[1])).filter((c) => c !== 'rank-piece' && c !== 'marked');
		expect(extra).toEqual([]);
	});

	// The reader itself, on made-up input, so an edit to it can't quietly stop it finding.
	it('knows a rule that reaches the board from one that does not', () => {
		expect(recolouring('.rank-piece .player-name { color: inherit }')).toHaveLength(1);
		expect(recolouring('@media (min-width: 1px) { .column .player-name-text { color: red } }')).toHaveLength(1);
		expect(recolouring('<style>.chip-name :global(.player-name) { color: red }</style>')).toHaveLength(1);
		expect(recolouring('.war-band .player-name, .player-name.unknown { color: inherit }')).toEqual([]);
		expect(recolouring('.rank-piece .player-name { font-size: 1px }')).toEqual([]);
	});
});
