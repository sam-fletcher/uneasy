import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { render } from 'svelte/server';
import ChoiceStatus from './phases/prologue/ChoiceStatus.svelte';
import SetAsidePlacer from './phases/prologue/SetAsidePlacer.svelte';
import TrackBoard from './phases/prologue/TrackBoard.svelte';
import TileSlot from './phases/prologue/TileSlot.svelte';
import StandingsRecap from './shared/StandingsRecap.svelte';
import { declarations, styleOf } from './shared/cssTestKit';
import type { Asset, Law, Player, Ranking, Rumor } from '#lib/api/index.js';

/*
 * The Prologue's screens, drawn to the Round 8 boards (the private decisions file,
 * "Screens outside a plan"). What a player sees is checked by what the components
 * emit, rendered through svelte/server (no DOM); the rules that live only in a
 * stylesheet are checked in the stylesheet, read with comments stripped. The
 * specs in tests/e2e/prologue_screens.spec.ts read the live screens.
 */

const read = (...rel: string[]) => readFileSync(join(__dirname, ...rel), 'utf8');
const html = (component: unknown, props: Record<string, unknown> = {}) =>
	render(component as never, { props } as never).body;
const text = (body: string) =>
	body
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/<[^>]+>/g, ' ')
		.replace(/\s+/g, ' ')
		.trim();

function player(id: number, name: string): Player {
	return {
		id,
		game_id: 1,
		account_id: id,
		display_name: name,
		joined_at: '2026-11-28T00:00:00Z',
		is_facilitator: id === 1,
		token_color: null,
		seat_order: id,
	} as Player;
}
const alice = player(1, 'alice');
const bob = player(2, 'bob');
const carol = player(3, 'carol');
const players = [alice, bob, carol];

const ranking = (id: number, category: Ranking['category'], rank: number, player_id: number | null): Ranking => ({
	id,
	game_id: 1,
	player_id,
	category,
	rank,
});
// Three players: the dummies hold ranks 1 and 5, in every track.
const settled: Ranking[] = (['power', 'knowledge', 'esteem'] as const).flatMap((c, i) => [
	ranking(i * 10 + 1, c, 1, null),
	ranking(i * 10 + 2, c, 2, 1),
	ranking(i * 10 + 3, c, 3, 2),
	ranking(i * 10 + 4, c, 4, 3),
	ranking(i * 10 + 5, c, 5, null),
]);

const asset = (id: number, owner: number, type: Asset['asset_type']): Asset =>
	({ id, owner_id: owner, creator_id: owner, asset_type: type, name: `a${id}`, is_destroyed: false }) as Asset;

describe('choosing: the status line and the pips', () => {
	const props = { unspent: 1 };

	it('on your move it is the one instruction, and nothing about whose turn it is', () => {
		const t = text(html(ChoiceStatus, { ...props, isMyTurn: true }));
		expect(t).toBe('Claim one tile from any category.');
		expect(t).not.toMatch(/your turn|is choosing/i);
	});

	// The round is the title bar's ("Prologue · Round 2") and the count of tiles chosen is shown
	// nowhere (owner, 2026-12-09).
	it('names no round and no count of tiles chosen, in any state', () => {
		for (const st of [{ isMyTurn: true }, { isMyTurn: false }]) {
			const t = text(html(ChoiceStatus, { ...props, ...st }));
			expect(t).not.toMatch(/round|\d+ of \d+|tiles chosen/i);
		}
	});

	it('says nothing while no one is owed, and keeps the pips where they were', () => {
		const out = html(ChoiceStatus, { ...props, isMyTurn: false });
		expect(text(out)).toBe('');
		expect(out.match(/choice-pip/g)).toHaveLength(3);
	});

	it('draws nothing at all when no one’s screen is drawn (no pips to show)', () => {
		expect(html(ChoiceStatus, { unspent: null, isMyTurn: false }).replace(/<!--.*?-->/g, '')).toBe('');
	});

	it('the three choices are pips: held ones solid, spent ones hollow, none of them round', () => {
		const out = html(ChoiceStatus, { ...props, isMyTurn: true });
		expect(out.match(/class="[^"]*choice-pip[^"]*"/g)).toHaveLength(3);
		expect(out.match(/choice-pip[^"]*spent/g)).toHaveLength(2);
		expect(out).toContain('1 of 3 choices left');
		const css = declarations(read('shared', 'choicePip.css'));
		const pip = (sel: string, prop: string) => css.find((d) => d.selector === sel && d.prop === prop)?.value;
		expect(pip('.choice-pip', 'width')).toBe('12px');
		expect(pip('.choice-pip', 'height')).toBe('8px');
		// A filled circle is a status dot and nothing else.
		for (const d of css) expect(`${d.prop}: ${d.value}`).not.toMatch(/radius-dot|50%/);
	});

	it('has one height in every state, so the list and tiles never jump', () => {
		const css = declarations(styleOf(read('phases', 'prologue', 'ChoiceStatus.svelte')));
		const rule = (sel: string, prop: string) => css.find((d) => d.selector === sel && d.prop === prop)?.value;
		// One line of the line's own type (line-height 1.5): 1.5 × 14px, the instruction's line, with
		// the pips centred on it. A minimum, so a line that does wrap grows the box instead of being cut.
		expect(rule('.choice-status', 'min-height')).toBe('calc(var(--text-small) * 1.5)');
		expect(rule('.choice-status', 'align-items')).toBe('center');
		expect(rule('.status-line', 'line-height')).toBe('1.5');
		expect(rule('.status-line', 'line-clamp')).toBeUndefined();
		// Whatever the state, the markup is the same box with the same pips.
		const states = [{ isMyTurn: true }, { isMyTurn: false }];
		for (const st of states) {
			const out = html(ChoiceStatus, { ...props, ...st });
			expect(out.match(/class="[^"]*choice-status[^"]*"/g)).toHaveLength(1);
			expect(out.match(/choice-pip/g)).toHaveLength(3);
		}
	});

	it("has no confirmation line: your claim goes straight to the next player's copy", () => {
		for (const st of [{ isMyTurn: true }, { isMyTurn: false }]) {
			expect(text(html(ChoiceStatus, { ...props, ...st }))).not.toMatch(/Claimed|made \d+ assets?|took /);
		}
	});
});

describe('a tile slot', () => {
	const holder = { display_name: 'bob', token_color: null, seat_order: 2 };

	it("a take is the take blue with the holder's shape after it, labelled with their name", () => {
		const out = html(TileSlot, { suit: 'D', state: 'take', holder });
		expect(out).toMatch(/class="track-code[^"]*take/);
		expect(text(out)).toContain('KNO');
		// The shape, so a take doesn't rest on colour alone, and it names the holder.
		expect(out).toContain('data-shape="triangle"');
		expect(out).toContain('aria-label="held by bob"');
		expect(out.indexOf('track-code')).toBeLessThan(out.indexOf('data-shape'));
	});

	it('an ANY slot is the dashed square then the word ANY: no asset icon, no strike, no take, no shape', () => {
		// A club (POW, a holding) that is an ANY this round: it makes no asset and feeds no track, so
		// the asset icon's place holds the dashed square, which says "no asset" (owner, 2026-12-09).
		const out = html(TileSlot, { suit: 'C', state: 'any', holder });
		expect(text(out)).toContain('ANY');
		expect(text(out)).not.toContain('POW');
		expect(out).toContain('no-asset-glyph');
		expect(out).toContain('aria-label="no asset"');
		expect(out.indexOf('no-asset-glyph')).toBeLessThan(out.indexOf('track-code'));
		expect(out).not.toContain('type-icon');
		expect(out).not.toMatch(/inert|take|data-shape/);
	});

	it('a heart that makes (the track not chosen yet) also reads ANY, but wears its asset icon', () => {
		const out = html(TileSlot, { suit: 'H', state: 'make', holder });
		expect(text(out)).toContain('ANY');
		expect(out).toContain('type-icon');
		// The Peer icon, not the dashed square: that is what tells it from a slot ANY.
		expect(out).not.toContain('no-asset-glyph');
	});

	it('a make slot is the plain code: no box, no blue, no shape', () => {
		const out = html(TileSlot, { suit: 'C', state: 'make', holder });
		expect(text(out)).toContain('POW');
		expect(out).not.toMatch(/take|inert|data-shape/);
	});
});

describe('track codes are plain small capitals', () => {
	const css = declarations(read('shared', 'trackCode.css'));
	it('a code has no box and no fill, and a take is the take blue', () => {
		const code = css.filter((d) => d.selector === '.track-code');
		expect(code.map((d) => d.prop)).not.toEqual(expect.arrayContaining(['border']));
		for (const d of code) expect(d.prop).not.toMatch(/^(border|background|padding)/);
		expect(css.find((d) => d.selector === '.track-code.take' && d.prop === 'color')?.value).toBe(
			'var(--color-highlight)',
		);
		// ANY is no longer a dashed box.
		expect(css.some((d) => /dashed/.test(d.value))).toBe(false);
	});
});

describe('ordering the unranked players', () => {
	const order = [bob.id, carol.id];
	const props = {
		players,
		setAsideOrdering: order,
		trackName: 'Power',
		topTrackPlayerID: alice.id,
		onReorder: () => {},
		onConfirm: () => {},
	};

	it("on the top player's move: names and arrows, one sentence, and the button 'Confirm order'", () => {
		const out = html(SetAsidePlacer, { ...props, isMyTurn: true });
		const t = text(out);
		expect(t).toContain('bob and carol put no cards on Power. You top the track, so you choose their order.');
		expect(t).toContain('Confirm order');
		// Each arrow names whom it moves.
		expect(out).toContain('aria-label="Move bob up"');
		expect(out).toContain('aria-label="Move carol down"');
		// The list holds names and arrows only: no rank labels, no box title, no "set-aside".
		expect(t).not.toMatch(/Rank \d|set-aside|placement/i);
	});

	it('a watcher is told who decides, by name, and gets no controls', () => {
		const out = html(SetAsidePlacer, { ...props, isMyTurn: false });
		const t = text(out);
		expect(t).toContain('alice tops the track, so alice chooses their order.');
		expect(t).not.toContain('You top the track');
		expect(out).not.toMatch(/aria-label="Move /);
		expect(t).not.toContain('Confirm order');
	});

	it('the three-name case reads as a list', () => {
		// Tags removed without a space, so a comma stays against the name before it.
		const out = html(SetAsidePlacer, { ...props, setAsideOrdering: [alice.id, bob.id, carol.id], isMyTurn: false });
		const t = out
			.replace(/<!--[\s\S]*?-->/g, '')
			.replace(/<[^>]+>/g, '')
			.replace(/\s+/g, ' ');
		expect(t).toContain('alice, bob and carol put no cards on Power.');
	});
});

describe('the board shows the order being chosen', () => {
	// Power has its top player and the dummies written; bob and carol are being ordered.
	const partial: Ranking[] = [ranking(1, 'power', 1, null), ranking(2, 'power', 2, 1), ranking(3, 'power', 5, null)];
	const board = (placing: { track: 'power'; order: number[]; ranks: number[] } | null) =>
		html(TrackBoard, {
			players,
			rankings: partial,
			cards: [],
			committed: [],
			doneFlags: [],
			activeTrack: 'power',
			currentPlayerID: 1,
			placing,
		});

	it('the unranked players are in dashed outlines at the ranks the order gives them', () => {
		const out = board({ track: 'power', order: [3, 2], ranks: [3, 4] });
		expect(out.match(/class="chip[^"]*tentative/g)).toHaveLength(2);
		// carol first, so carol is at rank 3 in the Power column.
		const power = out.slice(out.indexOf('Power, in progress now'), out.indexOf('Knowledge'));
		expect(power.indexOf('carol')).toBeLessThan(power.indexOf('bob'));
	});

	it('swapping the order swaps them on the board', () => {
		const out = board({ track: 'power', order: [2, 3], ranks: [3, 4] });
		const power = out.slice(out.indexOf('Power, in progress now'), out.indexOf('Knowledge'));
		expect(power.indexOf('bob')).toBeLessThan(power.indexOf('carol'));
	});

	it('and each says "none": they put no cards on the track, which is why they are being ordered', () => {
		const out = board({ track: 'power', order: [3, 2], ranks: [3, 4] });
		const power = out.slice(out.indexOf('Power, in progress now'), out.indexOf('Knowledge'));
		expect(power.match(/none-word/g)).toHaveLength(2);
	});

	it('with no placer the board is just the persisted track', () => {
		expect(board(null)).not.toContain('tentative');
	});

	it('dashed is the outline and nothing fills it', () => {
		const css = declarations(styleOf(read('phases', 'prologue', 'TrackBoard.svelte')));
		const rule = (p: string) => css.find((d) => d.selector === '.chip.tentative' && d.prop === p)?.value;
		expect(rule('border-style')).toBe('dashed');
		expect(rule('background')).toBe('transparent');
	});
});

describe('the standings recap (shared with the end screen)', () => {
	const laws = [{}, {}] as unknown as Law[];
	const rumors = [{}] as unknown as Rumor[];
	const assets = [asset(1, 1, 'peer'), asset(2, 1, 'artifact'), asset(3, 2, 'peer'), asset(4, 3, 'holding')];
	const props = { players, rankings: settled, assets, laws, rumors, currentPlayerID: 1 };

	it('is a board, a row per player and Laws and Rumors, from data alone', () => {
		const out = html(StandingsRecap, {
			...props,
			onOpenRetinue: () => {},
			onOpenLaws: () => {},
			onOpenRumors: () => {},
		});
		const t = text(out);
		// The viewer is "You"; the others by name, each a row that opens their retinue.
		expect(t).toContain('You');
		expect(out.match(/View [^"]*retinue/g)).toHaveLength(3);
		expect(out).toContain('View your retinue');
		expect(out).toContain("View bob's retinue");
		expect(t).toMatch(/Laws 2/);
		expect(t).toMatch(/Rumors 1/);
	});

	it('counts assets by type for each player, and dims a zero', () => {
		const out = html(StandingsRecap, { ...props, onOpenRetinue: () => {} });
		// alice: one peer, one artifact, no resource, no holding.
		expect(out).toContain('View your retinue — Peers 1, Artifacts 1, Resources 0, Holdings 0');
		expect(out.match(/tally-count[^"]*zero/g)).toHaveLength(2 + 3 + 3);
	});

	it('the dummies are not renumbered: ranks 1 and 5 stay empty', () => {
		const out = html(StandingsRecap, props);
		expect(out).toContain('rank 1, unclaimed');
		expect(out).toContain('rank 5, unclaimed');
		// Three real players at 2, 3 and 4: nobody is printed a 1.
		expect(out).not.toMatch(/rank 1<\/span>\s*<div class="chip/);
	});

	it('a row with nothing to open is a plain line: no button, no ›', () => {
		const open = html(StandingsRecap, {
			...props,
			onOpenRetinue: () => {},
			onOpenLaws: () => {},
			onOpenRumors: () => {},
		});
		expect(open.match(/<button/g)).toHaveLength(5);
		expect(open.match(/data-kind="arrow"/g)).toHaveLength(5);
		const plain = html(StandingsRecap, props);
		expect(plain).not.toContain('<button');
		expect(plain).not.toContain('data-kind="arrow"');
		// Each callback is its own: Laws can open while Rumors and the players stay plain.
		const some = html(StandingsRecap, { ...props, onOpenLaws: () => {} });
		expect(some.match(/<button/g)).toHaveLength(1);
		expect(some.match(/data-kind="arrow"/g)).toHaveLength(1);
	});

	it('Laws and Rumors are two › rows of one line, with their log marks and no "new" dot', () => {
		const out = html(StandingsRecap, { ...props, onOpenLaws: () => {}, onOpenRumors: () => {} });
		expect(out).toContain('record-pair');
		expect(out.match(/record-row/g)).toHaveLength(2);
		expect(out).not.toMatch(/new-dot|aria-label="new"/);
		const css = declarations(styleOf(read('shared', 'StandingsRecap.svelte')));
		expect(css.find((d) => d.selector === '.record-pair' && d.prop === 'display')?.value).toBe('flex');
		expect(css.find((d) => d.selector === '.record-row' && d.prop === 'flex')?.value).toBe('1');
	});
});

describe('one heading per screen, and the screen is ordered by its decision', () => {
	const files = [
		'PrologueView.svelte',
		'prologue/ClosingStage.svelte',
		'prologue/HandStrip.svelte',
		'prologue/SetAsidePlacer.svelte',
		'prologue/ChoiceStatus.svelte',
	];
	it('the Prologue screens draw no heading element of their own', () => {
		for (const f of files) {
			const markup = read('phases', f)
				.replace(/<script[\s\S]*?<\/script>/g, '')
				.replace(/<style[\s\S]*?<\/style>/g, '')
				.replace(/<!--[\s\S]*?-->/g, '');
			expect(markup, f).not.toMatch(/<h[1-6][\s>]/);
		}
	});

	it("the closing's recap sits below 'I'm ready', and the rules above the choices", () => {
		const closing = read('phases', 'prologue', 'ClosingStage.svelte').replace(/<!--[\s\S]*?-->/g, '');
		const markup = closing.slice(closing.indexOf('<div class="closing-stage">'), closing.indexOf('<style>'));
		expect(markup.indexOf("I'm ready")).toBeGreaterThan(0);
		expect(markup.indexOf('The stage is set')).toBeGreaterThan(markup.indexOf("I'm ready"));
		expect(markup).not.toMatch(/Ready roster|The Stage is Set\./);

		const view = read('phases', 'PrologueView.svelte').replace(/<!--[\s\S]*?-->/g, '');
		const declare = view.slice(
			view.indexOf("{:else if mode === 'declare'}"),
			view.indexOf("{:else if mode === 'place'}"),
		);
		expect(declare.indexOf('How the rankings work')).toBeGreaterThan(0);
		expect(declare.indexOf('How the rankings work')).toBeLessThan(declare.indexOf('<HandStrip'));
	});

	it('the closing colours no checklist title: only a done tick and the state words take a colour', () => {
		const closing = read('phases', 'prologue', 'ClosingStage.svelte').replace(/<!--[\s\S]*?-->/g, '');
		expect(closing).not.toMatch(/\btone="(?:blocker|risk|warn|primary)"/);
		// The state words keep theirs.
		expect(closing).toContain("tone: 'risk'");
	});

	it('a failed ordering says "Couldn\'t save the order." and never the server\'s own words', () => {
		const view = read('phases', 'PrologueView.svelte');
		const submit = view.slice(
			view.indexOf('async function submitSetAsides'),
			view.indexOf('// ── Phase classification'),
		);
		expect(submit).toContain('actionError = "Couldn\'t save the order."');
		expect(submit).not.toMatch(/e\.message|e instanceof Error/);
	});

	it('the step labels are the headings the table page draws', () => {
		const view = read('phases', 'PrologueView.svelte');
		for (const label of [
			"'choose a tile'",
			'`spend ANY cards on ${',
			'`order the unranked players on ${',
			"'get ready for the Main Event'",
		]) {
			expect(view).toContain(label);
		}
	});
});
