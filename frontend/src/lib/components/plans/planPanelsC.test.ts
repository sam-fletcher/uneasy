import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { screenOf, textOf } from './standInFixture';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { render } from 'svelte/server';
import { screenContext } from '#lib/plans/screenPlayerContext.js';
import { namesUnwrapped } from '#lib/testing/html.js';
import BoutsPhase from './duel/BoutsPhase.svelte';
import SetupPhase from './duel/SetupPhase.svelte';
import GuestList from './festivity/GuestList.svelte';
import SocializingTurn from './festivity/SocializingTurn.svelte';
import ChallengeBanner from './festivity/ChallengeBanner.svelte';
import HostFestivityPanel from './HostFestivityPanel.svelte';
import HostPendingMar from './festivity/HostPendingMar.svelte';
import HostChoosing from './festivity/HostChoosing.svelte';
import { hostMarDraft, hostMakeDraft } from '#lib/plans/festivityDraft.svelte.js';
import { MAR_OPTS, HOST_MAR_OPTS } from './festivity/options';
import MakeDemandsPanel from './MakeDemandsPanel.svelte';
import MakeWarPanel from './MakeWarPanel.svelte';
import { declarations, styleOf } from '#lib/components/shared/cssTestKit.js';
import type { PlanContext } from './types';
import { copyContext } from '#lib/plans/copyContext.js';

/*
 * The redesign's rulings, held for the three plans with the longest sub-flows:
 * Make Demands, Host Festivity and Propose Duel. A box marks something you can
 * touch, a notice is a mark and coloured words, selected is the bright gold
 * border with a tick, a choice wears no meaning colour, and nothing is faded.
 * Each rule is written as a check on the files or on what they render, so a
 * panel that drifts back to the old look fails here and not in a screenshot.
 */

const PLANS = join(__dirname);
const plain = (html: string) =>
	html
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/<[^>]+>/g, '')
		.replace(/\s+/g, ' ');
const read = (rel: string) => readFileSync(join(PLANS, rel), 'utf8');

/** Every .svelte file of the three plans (not their tests). */
function planFiles(): string[] {
	const out = ['MakeDemandsPanel.svelte', 'HostFestivityPanel.svelte', 'ProposeDuelPanel.svelte'];
	for (const dir of ['demand', 'festivity', 'duel']) {
		for (const f of readdirSync(join(PLANS, dir))) {
			if (f.endsWith('.svelte')) out.push(`${dir}/${f}`);
		}
	}
	return out;
}

const strip = (html: string) => html.replace(/<!--[\s\S]*?-->/g, '').replace(/\s+/g, ' ');
const cssOf = (rel: string) => declarations(styleOf(read(rel)));
const props = (css: ReturnType<typeof cssOf>, selector: string) =>
	css.filter((d) => d.selector === selector).map((d) => d.prop);

describe('the three plans are on the redesign (source rules)', () => {
	const files = planFiles();

	it('covers every file under the three folders', () => {
		expect(files.length).toBeGreaterThanOrEqual(15);
	});

	it.each(files)('%s uses the shared pieces, not the old class names', (rel) => {
		const src = read(rel);
		// A notice is <Notice>, a chip is <Chip>: the old markup names are gone.
		expect(src, 'a .res-warning paragraph').not.toMatch(/class="[^"]*\bres-warning\b/);
		expect(src, 'a .chip-btn chip').not.toMatch(/class="[^"]*\bchip-btn\b/);
		expect(src, 'a .player-chip chip').not.toMatch(/class="[^"]*\bplayer-chip\b/);
		// The file has been moved onto the scales, so it carries no marker.
		expect(src.startsWith('<!-- tokens: not migrated -->')).toBe(false);
	});

	it.each(files)('%s has no inline style and no typed glyphs', (rel) => {
		const src = read(rel).replace(/<!--[\s\S]*?-->/g, '');
		const markup = src.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<style[\s\S]*?<\/style>/g, '');
		expect(markup, 'an inline style="" attribute').not.toMatch(/\sstyle="/);
		// A tick or a cross typed as a character comes from a different font on
		// every platform; the mark is drawn (ToneMark), and the word says the rest.
		expect(markup, 'a typed ✓ or ✗').not.toMatch(/[✓✗]/);
	});

	it.each(files)('%s styles use no retiring token and fade nothing', (rel) => {
		const css = styleOf(read(rel));
		for (const retired of [
			'--color-surface-active',
			'--color-surface-sunken',
			'--color-chip-',
			'--parchment-',
			'--color-warning-ink',
			'--color-warning-bg',
			'--color-warning-border',
			'--color-text-muted',
			'--color-text-faint-warm',
			'--color-border-warm)',
			'--color-border-warm-strong',
		]) {
			expect(css, `${retired} in ${rel}`).not.toContain(retired);
		}
		expect(css, 'a faded element (opacity)').not.toMatch(/\bopacity\s*:/);
	});
});

// ── Propose Duel ─────────────────────────────────────────────────────────────

const ALICE = 1; // prepared the duel
const BOB = 2; // challenged
const CAROL = 3; // watching
const players = [
	{ id: ALICE, display_name: 'alice', seat_order: 1 },
	{ id: BOB, display_name: 'bob', seat_order: 2 },
	{ id: CAROL, display_name: 'carol', seat_order: 3 },
] as never;
const assets = [
	{ id: 11, name: 'Lady Merrow' },
	{ id: 12, name: 'Captain Vell' },
	{ id: 13, name: 'The Orangery' },
	{ id: 14, name: 'Old Ferris' },
] as never;
const duelPlan = { id: 7, plan_type: 'propose_duel', preparer_id: ALICE, target_player_id: BOB } as never;

const stake = (id: number, owner: number, asset: number, o: Record<string, unknown> = {}) => ({
	id,
	plan_id: 7,
	player_id: owner,
	asset_id: asset,
	is_resolved: false,
	is_winner: null,
	hidden_die: null,
	...o,
});
const bout = (o: Record<string, unknown>) => ({
	id: 1,
	plan_id: 7,
	bout_number: 1,
	declarer_id: ALICE,
	declarer_stake_id: 101,
	responder_id: BOB,
	responder_stake_id: null,
	declaration: 'high',
	declarer_die: null,
	responder_die: null,
	winner_id: null,
	is_match: false,
	created_at: '',
	resolved_at: null,
	...o,
});

function bouts(o: {
	viewer: number;
	prep: unknown[];
	targ: unknown[];
	list: unknown[];
	mine?: unknown[];
	current?: number;
}): string {
	return strip(
		render(BoutsPhase, {
			props: {
				plan: duelPlan,
				players,
				assets,
				currentPlayerID: o.viewer,
				duelRes: {
					duelType: 'arms',
					phase: 'bouts',
					initiativeID: ALICE,
					prepChampID: null,
					targChampID: null,
					prepChampDeclared: true,
					targChampDeclared: true,
					currentBout: o.current ?? 0,
				},
				amParticipant: o.viewer === ALICE || o.viewer === BOB,
				preparerStakes: o.prep as never,
				targetStakes: o.targ as never,
				bouts: o.list as never,
				myUnresolvedStakes: (o.mine ?? []) as never,
				onPlansChanged: () => {},
				onRefresh: () => {},
			},
		}).body,
	);
}

// The die tile's face is its own element; a die nobody may read draws the mark and no number.
const FACE = /class="face[^"]*">(\d)</g;
const faces = (html: string) => [...html.matchAll(FACE)].map((m) => m[1]);

describe("the duel's bouts", () => {
	// Bob is to answer alice's open call. He can read his own dice, never hers.
	const openCall = {
		viewer: BOB,
		prep: [stake(101, ALICE, 11), stake(103, ALICE, 13)],
		targ: [stake(102, BOB, 12, { hidden_die: 3 }), stake(104, BOB, 14, { hidden_die: 5 })],
		list: [bout({})],
		mine: [stake(102, BOB, 12, { hidden_die: 3 }), stake(104, BOB, 14, { hidden_die: 5 })],
	};
	// Bout 1 played (alice's 6 beat bob's 2); bout 2 not begun.
	const played = bout({
		resolved_at: 'x',
		responder_stake_id: 102,
		declarer_die: 6,
		responder_die: 2,
		winner_id: ALICE,
	});
	const afterBout1 = (viewer: number, extra: Record<string, unknown> = {}) => ({
		viewer,
		current: 1,
		prep: [stake(101, ALICE, 11, { is_resolved: true, is_winner: true }), stake(103, ALICE, 13)],
		targ: [stake(102, BOB, 12, { is_resolved: true, is_winner: false }), stake(104, BOB, 14)],
		list: [played],
		...extra,
	});
	// Bout 1 tied (4 and 4).
	const tied = bout({ resolved_at: 'x', responder_stake_id: 102, declarer_die: 4, responder_die: 4, is_match: true });
	const afterTie = (viewer: number, extra: Record<string, unknown> = {}) => ({
		viewer,
		current: 1,
		prep: [stake(101, ALICE, 11, { is_resolved: true }), stake(103, ALICE, 13)],
		targ: [stake(102, BOB, 12, { is_resolved: true }), stake(104, BOB, 14)],
		list: [tied],
		...extra,
	});
	const tiles = (html: string) => (html.match(/class="die-tile/g) ?? []).length;

	it("shows a player their own dice and nobody else's, in the DOM", () => {
		const html = bouts(openCall);
		// Bob's own two faces are on the page; alice's stakes carry no number at all.
		expect(faces(html).sort()).toEqual(['3', '5']);
		expect(html).toContain('aria-label="alice\'s hidden die under The Orangery"');
		// Her opening stake shows its call in place of a face, to bob as to everyone.
		expect(html).toContain('aria-label="alice\'s die under Lady Merrow, opened the bout calling higher"');
	});

	it("never draws the other side's die, the opener's included, even if the server leaked it", () => {
		// The server masks them; the page must not depend on that. Alice's two stakes arrive
		// carrying their values (101 is her open call, 103 is not): bob still reads only his own.
		const leaked = {
			...openCall,
			prep: [stake(101, ALICE, 11, { hidden_die: 6 }), stake(103, ALICE, 13, { hidden_die: 2 })],
		};
		const html = bouts(leaked);
		expect(faces(html).sort()).toEqual(['3', '5']);
		expect(html).not.toContain('die 6');
		expect(html).not.toContain('die 2');
		// A bystander is handed all four and reads none.
		const carol = bouts({
			...leaked,
			viewer: CAROL,
			mine: [],
			targ: [stake(102, BOB, 12, { hidden_die: 3 }), stake(104, BOB, 14, { hidden_die: 5 })],
		});
		expect(faces(carol)).toEqual([]);
		// And the declarer's own open stake shows the call, not its face, to herself as well.
		const own = bouts({
			viewer: ALICE,
			prep: [stake(101, ALICE, 11, { hidden_die: 6 }), stake(103, ALICE, 13, { hidden_die: 2 })],
			targ: [stake(102, BOB, 12), stake(104, BOB, 14)],
			list: [bout({})],
			mine: [],
		});
		expect(faces(own)).toEqual(['2']);
	});

	it('names a tappable stake once: the die inside the button adds the die, not the asset again', () => {
		const html = bouts(openCall);
		const button = html.match(/<button[^>]*stake-line pick[^>]*>[\s\S]*?<\/button>/)![0];
		expect(plain(button)).toContain('Captain Vell');
		expect(button).toContain('aria-label="die 3"');
		expect(button).not.toMatch(/aria-label="[^"]*Captain Vell/);
	});

	it('shows a bystander no die value at all', () => {
		const html = bouts({ ...openCall, viewer: CAROL, mine: [], targ: [stake(102, BOB, 12), stake(104, BOB, 14)] });
		expect(faces(html)).toEqual([]);
		// And no stake is pressable for someone who is not a duellist.
		expect(html).not.toContain('stake-line pick');
	});

	it('lets the player whose turn it is pick one of their own stakes, and only those', () => {
		const html = bouts(openCall);
		const picks = html.match(/<button[^>]*stake-line pick[^>]*>/g) ?? [];
		expect(picks).toHaveLength(2);
		// A pick is a control: the option card, pressed or not. Alice's stakes are plain cells.
		for (const p of picks) {
			expect(p).toContain('option-card');
			expect(p).toContain('aria-pressed="false"');
		}
		expect(html).toContain('Lady Merrow');
		expect(html).not.toMatch(/<button[^>]*>[^<]*Lady Merrow/);
	});

	it('puts the preparer on the left and the opponent on the right, for every viewer', () => {
		for (const viewer of [ALICE, BOB, CAROL]) {
			const html = bouts({ ...afterBout1(viewer), mine: [] });
			const left = html.indexOf('>alice<');
			const right = html.indexOf('>bob<');
			expect(left, `alice named first for viewer ${viewer}`).toBeGreaterThan(-1);
			expect(left).toBeLessThan(right);
			// The right-hand cells are the opponent's: their die comes first.
			expect(html).toMatch(
				/stake-line resolved[^"]*\bright\b[^>]*><span class="cell-name[^"]*"><em class="asset-name">Captain Vell/,
			);
		}
	});

	it('says who answers, to everyone but the one who must', () => {
		// Alice declared; she waits for bob.
		const html = bouts({
			...openCall,
			viewer: ALICE,
			prep: [stake(101, ALICE, 11, { hidden_die: 4 }), stake(103, ALICE, 13, { hidden_die: 2 })],
			targ: [stake(102, BOB, 12), stake(104, BOB, 14)],
			mine: [stake(101, ALICE, 11, { hidden_die: 4 }), stake(103, ALICE, 13, { hidden_die: 2 })],
		});
		expect(html).not.toContain('stake-line pick');
		expect(html).not.toContain('<button');
		expect(plain(html)).toContain('alice calls higher with Lady Merrow. bob answers.');
		// A bystander reads the same sentence.
		expect(
			plain(bouts({ ...openCall, viewer: CAROL, mine: [], targ: [stake(102, BOB, 12), stake(104, BOB, 14)] })),
		).toContain('alice calls higher with Lady Merrow. bob answers.');
	});

	it('gives the responder the call as one sentence above the button, and no info notice', () => {
		const html = bouts(openCall);
		expect(html).not.toContain('data-tone="info"');
		expect(html).not.toContain('called higher');
		expect(plain(html)).toContain('alice calls higher with Lady Merrow.');
		expect(plain(html)).not.toContain('bob answers');
		expect(plain(html)).not.toContain('must answer');
		// The sentence comes after the grid and before the button.
		const sentence = html.indexOf(' calls ');
		expect(sentence).toBeGreaterThan(html.lastIndexOf('stake-line'));
		expect(sentence).toBeLessThan(html.indexOf('Respond'));
		// The call is an arrow mark, never a typed glyph.
		expect(html).toContain('data-call="high"');
		expect(plain(html)).not.toMatch(/[↑↓]/);
	});

	it('names no old pieces: no tray, no won pile, no field label', () => {
		const html = plain(bouts({ ...afterTie(ALICE, { mine: [], current: 1 }), viewer: CAROL }));
		for (const gone of ['Set aside', 'Dice won for', 'none yet', 'no tied dice', 'Your die against']) {
			expect(html, gone).not.toContain(gone);
		}
	});

	it("marks a bout's result under each die, in a word and in the same colour", () => {
		const html = bouts(afterBout1(CAROL, { mine: [] }));
		expect(html).toMatch(
			/data-status="won" role="img" aria-label="alice's die under Lady Merrow, won, opened the bout calling higher"/,
		);
		expect(html).toMatch(/data-status="lost" role="img" aria-label="bob's die under Captain Vell, lost"/);
		expect(html).toMatch(/class="die-word[^"]*" data-status="won">(<svg[^>]*data-call="high"[\s\S]*?<\/svg>)?won</);
		expect(html).toMatch(/class="die-word[^"]*" data-status="lost">lost</);
		// The played dice are shown, 6 and 2; the stakes still in play are not.
		expect(faces(html).sort()).toEqual(['2', '6']);
	});

	it('marks the die that opened the bout with its call, before its word', () => {
		// Bob opened bout 1 calling lower, and his 1 beat alice's 4: the arrow explains why.
		const lower = bout({
			declarer_id: BOB,
			declarer_stake_id: 102,
			responder_id: ALICE,
			responder_stake_id: 101,
			declaration: 'low',
			declarer_die: 1,
			responder_die: 4,
			winner_id: BOB,
			resolved_at: 'x',
		});
		const html = bouts({ ...afterBout1(CAROL, { mine: [] }), list: [lower] });
		expect(html).toMatch(/data-status="won">\s*<svg[^>]*data-call="low"/);
		expect(html.match(/data-call="low"/g)).toHaveLength(1);
		// Alice, the preparer, is still the left column: her lost die is first.
		expect(html.indexOf("alice's die under Lady Merrow, lost")).toBeLessThan(
			html.indexOf("bob's die under Captain Vell, won"),
		);
	});

	it('draws a tie grey and TIED on both dice, with nothing in a tray', () => {
		const html = bouts(afterTie(CAROL, { mine: [] }));
		expect((html.match(/data-status="tied"/g) ?? []).length).toBe(4); // two tiles, two words
		expect(html).toContain("alice's die under Lady Merrow, tied, opened the bout calling higher");
		expect(html).toContain("bob's die under Captain Vell, tied");
		expect(faces(html)).toEqual(['4', '4']);
	});

	it('draws every die once, whatever its state', () => {
		// Four stakes, four dice: before, during, after a win and after a tie.
		expect(tiles(bouts(openCall))).toBe(4);
		expect(tiles(bouts(afterBout1(CAROL, { mine: [] })))).toBe(4);
		expect(tiles(bouts(afterTie(CAROL, { mine: [] })))).toBe(4);
	});

	it('says the score in words under each name, counting tied dice a later bout claimed', () => {
		expect(plain(bouts(openCall))).toContain('no dice won');
		const html = plain(bouts(afterBout1(CAROL, { mine: [] })));
		expect(html).toContain('2 dice won');
		expect(html).toContain('no dice won');
		// A tie then a win: the winner's four counts the two tied dice, though they stay TIED.
		const tie = bout({
			id: 1,
			resolved_at: 'x',
			responder_stake_id: 102,
			declarer_die: 4,
			responder_die: 4,
			is_match: true,
		});
		const win = bout({
			id: 2,
			bout_number: 2,
			declarer_id: BOB,
			declarer_stake_id: 104,
			responder_id: ALICE,
			responder_stake_id: 103,
			declaration: 'high',
			declarer_die: 6,
			responder_die: 1,
			winner_id: BOB,
			resolved_at: 'x',
		});
		const claimed = bouts({
			viewer: CAROL,
			current: 2,
			prep: [stake(101, ALICE, 11, { is_resolved: true }), stake(103, ALICE, 13, { is_resolved: true })],
			targ: [stake(102, BOB, 12, { is_resolved: true }), stake(104, BOB, 14, { is_resolved: true })],
			list: [tie, win],
		});
		expect(plain(claimed)).toContain('no dice won');
		expect(plain(claimed)).toContain('4 dice won');
		expect((claimed.match(/data-status="tied"/g) ?? []).length).toBe(4);
	});

	it("tells the opener what to do, and that a tie's dice wait for the next winner", () => {
		const mine = [stake(101, ALICE, 11, { hidden_die: 4 }), stake(103, ALICE, 13, { hidden_die: 2 })];
		const opening = bouts({
			...afterTie(ALICE),
			mine,
			current: 1,
			prep: [stake(101, ALICE, 11, { is_resolved: true }), stake(103, ALICE, 13, { hidden_die: 2 })],
			targ: [stake(102, BOB, 12, { is_resolved: true }), stake(104, BOB, 14)],
		});
		// (alice has initiative in this fixture)
		const text = plain(opening);
		expect(text).toContain(
			'Open with one of your assets, and call whether its die is higher or lower than the one it faces.',
		);
		expect(text).toContain('The winner also takes the two tied dice.');
		// With nothing tied, no such sentence; and the old field label is gone.
		const fresh = plain(
			bouts({
				viewer: ALICE,
				prep: [stake(101, ALICE, 11, { hidden_die: 4 }), stake(103, ALICE, 13, { hidden_die: 2 })],
				targ: [stake(102, BOB, 12), stake(104, BOB, 14)],
				list: [],
				mine,
			}),
		);
		expect(fresh).toContain('Open with one of your assets');
		expect(fresh).not.toContain('tied dice');
		expect(fresh).not.toContain('Your die against your opponent');
		// Higher / Lower, then Declare.
		expect(fresh).toMatch(/Higher.*Lower.*Declare/);
	});

	it('warns on the last bout that a tie loses its dice, in secondary text', () => {
		const html = bouts({
			...openCall,
			current: 1,
			prep: [stake(101, ALICE, 11)],
			targ: [stake(102, BOB, 12, { hidden_die: 3 })],
			mine: [stake(102, BOB, 12, { hidden_die: 3 })],
		});
		expect(html).toMatch(/<p class="choices-note">This is the last bout\. If it ties, its dice are lost\.<\/p>/);
		// And not on an earlier one.
		expect(plain(bouts(openCall))).not.toContain('last bout');
		expect(plain(bouts({ ...openCall, current: 1 }))).not.toContain('last bout');
	});

	it('leaves a blank cell, not a stretched one, when one side has fewer stakes left', () => {
		// Alice staked three, bob two: after one bout she has two rows left and he has one.
		const html = bouts({
			viewer: CAROL,
			current: 1,
			prep: [
				stake(101, ALICE, 11, { is_resolved: true, is_winner: true }),
				stake(103, ALICE, 13),
				stake(105, ALICE, 12),
			],
			targ: [stake(102, BOB, 12, { is_resolved: true, is_winner: false }), stake(104, BOB, 14)],
			list: [played],
		});
		expect((html.match(/class="blank/g) ?? []).length).toBe(1);
		expect(tiles(html)).toBe(5);
		expect(html).toContain('Bout 2 of 2');
	});

	it('draws one grid, with no box on a cell and no fill', () => {
		const css = cssOf('duel/BoutsPhase.svelte');
		const grid = css.filter((d) => d.selector === '.bout-grid');
		expect(grid.find((d) => d.prop === 'display')?.value).toBe('grid');
		expect(grid.find((d) => d.prop === 'grid-template-columns')?.value).toBe('minmax(0, 1fr) 1.5rem minmax(0, 1fr)');
		for (const forbidden of ['background', 'box-shadow']) {
			expect(props(css, '.cell'), `.cell ${forbidden}`).not.toContain(forbidden);
		}
		// A name clamps at two lines.
		const name = css.filter((d) => d.selector.startsWith('.cell-name'));
		expect(name.find((d) => d.prop === '-webkit-line-clamp')?.value).toBe('2');
		// The deep gold is the VS and nothing else here; a stake is told apart by its name and state.
		// (As text, so a watcher's copy can grey it: --color-text-gold, app.css.)
		expect(styleOf(read('duel/BoutsPhase.svelte')).match(/--color-text-gold/g)).toHaveLength(1);
	});
});

describe("the duel's setup: who duels", () => {
	const peer = (id: number, name: string, owner: number, main = false) => ({
		id,
		name,
		owner_id: owner,
		asset_type: 'peer',
		is_main_character: main,
		is_destroyed: false,
		marginalia: [],
	});
	const merrow = peer(11, 'Lady Merrow', ALICE, true);
	const vell = peer(12, 'Captain Vell', BOB, true);
	const spare = peer(15, 'Sir Aldous', ALICE);
	const duelRes = {
		duelType: 'arms',
		phase: 'setup',
		initiativeID: null,
		prepChampID: null,
		targChampID: null,
		prepChampDeclared: false,
		targChampDeclared: false,
		currentBout: 0,
	};
	const setup = (viewer: number, assetList: unknown[]) =>
		strip(
			render(SetupPhase, {
				context: screenContext(viewer),
				props: {
					plan: duelPlan,
					duelRes,
					players,
					assets: assetList as never,
					currentPlayerID: viewer,
					amParticipant: viewer !== CAROL,
					amPreparer: viewer === ALICE,
					amTarget: viewer === BOB,
					myEsteemRank: 5, // rank 5 → status 1 → a cap of 2
					myStakes: [],
					onPlansChanged: () => {},
					onRefresh: () => {},
				},
			}).body,
		);

	it("marks the duellists' names as assets, as every other line that names one does", () => {
		const body = setup(ALICE, [merrow, vell, spare]);
		expect(body).toContain('<em class="asset-name">Lady Merrow</em> fights for themselves');
		// Who faces whom is the panel's set piece, so this step carries no "Facing" or "vs" line of
		// its own, and a bystander (who has no choice to make here) has no group at all.
		expect(body).not.toContain('Facing');
		expect(setup(CAROL, [merrow, vell])).not.toContain(' vs ');
		expect(setup(CAROL, [merrow, vell])).not.toContain('Who fights for you');
	});

	it('offers "Send someone else" when there is someone else to send', () => {
		const body = setup(ALICE, [merrow, vell, spare]);
		expect(body).toContain('Send someone else');
		expect(body).not.toContain('no other peer');
	});

	it('says why there is no choice, rather than dropping it: a main character with no other peer', () => {
		const body = setup(ALICE, [merrow, vell]);
		expect(body).not.toContain('Send someone else');
		expect(body).toContain('You have no other peer to send in your stead.');
		// The main character is still shown as duelling for them.
		expect(body).toContain('<em class="asset-name">Lady Merrow</em> fights for themselves');
	});

	it('never says a player fights in person: the duellist is always a peer', () => {
		// A player with no peer at all (a main character lost mid-resolution) is told so
		// plainly: not that they fight themselves, not handed an empty picker, and not
		// told twice.
		const body = setup(ALICE, [vell]);
		expect(body).toContain('You have no peer to put forward in this duel.');
		expect(body).not.toContain('fights for themselves');
		expect(body).not.toContain('alice fights');
		expect(body).not.toContain('you fight in person');
		expect(body).not.toContain('Send someone else');
		expect(body).not.toContain('No eligible assets');
		expect(body).not.toContain('no other peer');
	});
});

// ── Host Festivity ───────────────────────────────────────────────────────────

const fest = (o: Record<string, unknown> = {}) => ({
	guests: [ALICE, BOB, CAROL],
	outcomes: {},
	guestMakes: {},
	guestMars: {},
	hostMakesTaken: [],
	guestRollIDs: {},
	guestIOUs: [],
	hostMarInsists: [],
	unchosenHostMars: [],
	acceptDuels: [],
	pendingDuelPlanID: null,
	pendingChallenge: null,
	centeredAssetIDs: [],
	centeredDrafts: [],
	...o,
});
const festPlan = { id: 5, game_id: 1, plan_type: 'host_festivity', preparer_id: ALICE } as never;
// The difficulty piece reads the host's esteem rank (4, so difficulty 2) from the screen's context.
const festCtx = () =>
	({
		gameID: 1,
		currentRow: 14,
		endingMode: null,
		plans: [],
		assets: [],
		players,
		rankings: [{ category: 'esteem', player_id: ALICE, rank: 4 }],
		currentPlayerID: BOB,
		rollOutcome: null,
		activeRoll: null,
	}) as never;

describe('the festivity guest list', () => {
	const html = (f: unknown, viewer = BOB) =>
		strip(
			render(GuestList, {
				context: screenContext(viewer),
				props: { plan: festPlan, fest: f as never, players },
			}).body,
		);

	it("has one row per guest, each with the player's shape and name", () => {
		const body = html(fest());
		expect(body.match(/<li[ >]/g)).toHaveLength(3);
		for (const name of ['alice', 'bob', 'carol']) expect(body).toContain(`>${name}</span>`);
		// A shape in front of each name (the key a colour-blind player reads).
		expect(body.match(/class="player-shape/g)).toHaveLength(3);
		expect(body).toContain('(you)');
		expect(body).toContain('(host)');
	});

	it('colours a verdict only where it is a result, beside its words', () => {
		const body = html(
			fest({
				outcomes: { [BOB]: 'make', [CAROL]: 'mar' },
				guestMakes: { [BOB]: 'spread_rumor' },
				guestMars: { [CAROL]: 'break_self' },
			}),
		);
		expect(body).toMatch(/outcome-make[^>]*>Made a good impression</);
		expect(body).toMatch(/outcome-mar[^>]*>Slipped up</);
		// A guest who has not played yet reads in plain words.
		const pending = html(fest());
		expect(pending).toContain('Yet to make their mark');
		expect(pending).not.toContain('outcome-make');
		expect(pending).not.toContain('outcome-mar');
	});

	it('puts nothing in italics: that is for the names of assets', () => {
		expect(styleOf(read('festivity/GuestList.svelte'))).not.toContain('italic');
	});
});

describe("a guest's turn at the festivity", () => {
	const turn = (o: {
		myRollID: number | null;
		outcome: 'make' | 'mar' | null;
		blocked?: boolean;
		marOwedBy?: number;
	}) =>
		strip(
			render(SocializingTurn, {
				props: {
					plan: festPlan,
					fest: fest() as never,
					players,
					assets: [],
					currentPlayerID: BOB,
					myRollID: o.myRollID,
					myEffectiveOutcome: o.outcome,
					ctx: festCtx(),
					blockedByOtherRoll: o.blocked ?? false,
					activeRollerID: null,
					hostMarOwedBy: o.marOwedBy ?? null,
					onPlansChanged: () => {},
				},
			}).body,
		);

	// What happens to the guest is a fact about them, so a watcher's copy of their turn names them; what
	// they are told to do keeps its words (design principle 10).
	it('names the guest in a watcher’s copy of their Mar options, and says "you" to the guest', () => {
		const mars = (copy: boolean) =>
			textOf(
				namesUnwrapped(
					render(SocializingTurn, {
						context: screenContext(BOB, copy),
						props: {
							plan: festPlan,
							fest: fest() as never,
							players,
							assets: [],
							currentPlayerID: BOB,
							myRollID: 3,
							myEffectiveOutcome: 'mar',
							ctx: festCtx(),
							blockedByOtherRoll: false,
							activeRollerID: null,
							hostMarOwedBy: null,
							onPlansChanged: () => {},
						},
					}).body,
				),
			).replace(/\s+/g, ' ');
		expect(mars(false)).toContain('A rumor spreads about you');
		expect(mars(false)).toContain('You must accept all duels');
		expect(mars(true)).toContain('A rumor spreads about bob');
		expect(mars(true)).toContain('bob must accept all duels');
		expect(mars(true)).toContain('Break yourself');
		expect(mars(true)).not.toContain('about you');
	});

	it('offers Roll as the main button and Opt out as a secondary one beside it', () => {
		const body = turn({ myRollID: null, outcome: null });
		expect(body).toMatch(/class="action-btn primary[^"]*"[^>]*>Roll</);
		// Not a bare .action-btn, which draws as the browser's own white button.
		expect(body).toMatch(/class="action-btn secondary[^"]*"[^>]*>Opt out</);
	});

	// The number is on the piece above the button (RULINGS, Host Festivity), not on the button. The
	// piece shows until the guest's own dice land, which is when the roll stage replaces this turn.
	it('draws the difficulty piece above Roll before the guest rolls, and not after', () => {
		const body = turn({ myRollID: null, outcome: null });
		const piece = body.indexOf('aria-label="Difficulty 2.');
		expect(piece).toBeGreaterThan(-1);
		expect(piece).toBeLessThan(body.indexOf('>Roll<'));
		expect(turn({ myRollID: 3, outcome: 'make' })).not.toContain('aria-label="Difficulty');
	});

	// An insisted mar pauses the event until the host chooses it (RULINGS, Host Festivity),
	// and the server refuses a roll or opt-out meanwhile: so the buttons are shut and the
	// line says whose choice it waits on.
	it('shuts Roll and Opt out while an insisted mar waits on the host, and says why', () => {
		const body = turn({ myRollID: null, outcome: null, marOwedBy: ALICE });
		expect(body).toMatch(/insisted on a mar/);
		expect(body).toMatch(/<button[^>]*disabled[^>]*>Roll</);
		expect(body).toMatch(/<button[^>]*disabled[^>]*>Opt out</);
	});

	it('names the result with its word and gives each option as a house chip', () => {
		const body = turn({ myRollID: 3, outcome: 'make' });
		expect(body).toMatch(/outcome-make[^>]*>Make</);
		expect(body).not.toMatch(/[✓✗]/);
		// A choice among a few things is a chip, a toggle with aria-pressed.
		const chips = body.match(/<button[^>]*class="chip[^"]*"[^>]*aria-pressed="false"/g) ?? [];
		expect(chips.length).toBeGreaterThanOrEqual(4);
		expect(body).toContain('Spread a new rumor');
	});

	it('gives a mar its own word', () => {
		expect(turn({ myRollID: 3, outcome: 'mar' })).toMatch(/outcome-mar[^>]*>Mar</);
	});
});

describe("the host's extra Makes", () => {
	// The panel subscribes to the table's live events, which touches `window` as it
	// is torn down; a render on the server has none, so give it an inert one.
	beforeAll(() => vi.stubGlobal('window', { addEventListener() {}, removeEventListener() {} }));
	afterAll(() => vi.unstubAllGlobals());

	// alice hosts; bob opted out, so she has earned two Makes (one for hosting, one
	// for bob), and carol has rolled but not yet chosen.
	function host(o: { challenge?: boolean; viewer?: number } = {}): string {
		const plan = {
			id: 5,
			game_id: 1,
			plan_type: 'host_festivity',
			status: 'resolving',
			preparer_id: ALICE,
			resolution_data: JSON.stringify({
				festivity: {
					outcomes: { [ALICE]: 'host', [BOB]: 'opt_out' },
					guest_roll_ids: { [CAROL]: 31 },
					pending_challenge: o.challenge ? { challenger_id: CAROL, target_id: BOB } : null,
				},
			}),
		};
		const ctx = {
			gameID: 1,
			currentRow: 5,
			endingMode: null,
			plans: [plan] as never,
			assets: [],
			players,
			rankings: [],
			currentPlayerID: o.viewer ?? ALICE,
			focusPlayerID: null,
			isFocusPlayer: false,
			rollActive: false,
			rollOutcome: null,
			activeRoll: null,
			onRollCreated: () => {},
			onPlansChanged: () => {},
			onPlanPrepared: () => {},
			readOnly: false,
			prepDraft: null,
			emitPrepDraft: () => {},
		} as unknown as PlanContext;
		return strip(
			render(HostFestivityPanel, {
				context: screenOf(ctx.currentPlayerID, ctx.copy),
				props: { ctx, plan: plan as never, mode: 'resolve' },
			}).body,
		);
	}

	it('offers the Make picker when nothing is in the way', () => {
		const body = strip(
			render(HostFestivityPanel, {
				props: {
					ctx: {
						gameID: 1,
						currentRow: 5,
						endingMode: null,
						assets: [],
						players,
						rankings: [],
						plans: [],
						currentPlayerID: ALICE,
						focusPlayerID: null,
						isFocusPlayer: false,
						rollActive: false,
						rollOutcome: null,
						activeRoll: null,
						onRollCreated: () => {},
						onPlansChanged: () => {},
						onPlanPrepared: () => {},
						readOnly: false,
						prepDraft: null,
						emitPrepDraft: () => {},
					} as unknown as PlanContext,
					plan: {
						id: 5,
						game_id: 1,
						plan_type: 'host_festivity',
						status: 'resolving',
						preparer_id: ALICE,
						resolution_data: JSON.stringify({ festivity: { outcomes: { [ALICE]: 'host', [BOB]: 'opt_out' } } }),
					} as never,
					mode: 'resolve',
				},
			}).body,
		);
		expect(body).toContain('Take a Make');
		expect(body).toContain('Take this Make (2 left)');
	});

	it('holds the picker back while a guest is mid-roll: the server refuses it then', () => {
		const body = host();
		expect(body).not.toContain('Take a Make');
		expect(body).not.toContain('Take this Make');
		// The host still sees what they have earned, and why they must wait.
		expect(body).toContain('Your extra Makes');
		expect(plain(body)).toContain('Waiting for carol to finish their roll');
	});

	it('holds it back while a duel challenge waits for its target', () => {
		const body = host({ challenge: true });
		expect(body).not.toContain('Take a Make');
		expect(body).not.toContain('Take this Make');
	});
});

describe("the host's pending Mar", () => {
	// As the Make picker above: the panel subscribes to the table's live events,
	// which a server render has no window for.
	beforeAll(() => vi.stubGlobal('window', { addEventListener() {}, removeEventListener() {} }));
	afterAll(() => vi.unstubAllGlobals());

	// bob made and insisted, so the host owes a Mar choice. She has spent her one
	// make, so the Make picker is off the page and the card is the only control.
	// carol's roll is open unless `roller` is null.
	function pendingMar(roller: number | null = CAROL): string {
		const outcomes = roller === ALICE ? { [BOB]: 'make' } : { [ALICE]: 'host', [BOB]: 'make' };
		const plan = {
			id: 5,
			game_id: 1,
			plan_type: 'host_festivity',
			status: 'resolving',
			preparer_id: ALICE,
			resolution_data: JSON.stringify({
				festivity: {
					outcomes,
					host_makes_taken: ['spread_rumor'],
					guest_roll_ids: roller == null ? {} : { [roller]: 31 },
					unchosen_host_mars: [BOB],
				},
			}),
		};
		const ctx = {
			gameID: 1,
			currentRow: 5,
			endingMode: null,
			plans: [plan] as never,
			assets: [],
			players,
			rankings: [],
			currentPlayerID: ALICE,
			focusPlayerID: null,
			isFocusPlayer: false,
			rollActive: false,
			rollOutcome: null,
			activeRoll: null,
			onRollCreated: () => {},
			onPlansChanged: () => {},
			onPlanPrepared: () => {},
			readOnly: false,
			prepDraft: null,
			emitPrepDraft: () => {},
		} as unknown as PlanContext;
		return strip(
			render(HostFestivityPanel, {
				context: screenOf(ctx.currentPlayerID, ctx.copy),
				props: { ctx, plan: plan as never, mode: 'resolve' },
			}).body,
		);
	}

	it('holds the picker back while a guest is mid-roll: the mar stays named, and the card waits as the Make picker does', () => {
		const body = pendingMar();
		expect(plain(body)).toContain('bob insists you take a Mar');
		expect(plain(body)).toContain('Waiting for carol to finish their roll');
		expect(body).not.toContain('Pick one from the Mar list');
		expect(body).not.toContain('You must accept all duels');
		expect(body).not.toContain('Take this Mar');
	});

	it('offers the Mar picker when nothing is in the way', () => {
		const body = pendingMar(null);
		expect(body).toContain('Pick one from the Mar list');
		expect(body).toContain('You must accept all duels');
		expect(body).not.toContain('to finish their roll');
	});

	it('does not hold back a roller over their own roll', () => {
		// The server exempts the roller from its own open roll (hfRefuseActiveRoll).
		// The real case is a Make Demands stand-in who both rolls and settles the mar,
		// but the stand-in is set by an effect that a server render never runs. So
		// this names the host as the roller: the same comparison, viewer and roller equal.
		const body = pendingMar(ALICE);
		expect(body).toContain('Pick one from the Mar list');
		expect(body).not.toContain('to finish their roll');
	});
});

describe("the host's Mar card and Make picker, read by a Make Demands stand-in", () => {
	// A perform-steps winner answers the host's steps, and the mar lands on the HOST.
	// The panel learns who the stand-in is from an effect a server render never runs,
	// so these render the two cards directly with `amHost` set either way.
	const hostPlan = { id: 5, game_id: 1, plan_type: 'host_festivity', preparer_id: ALICE } as never;
	const marCard = (amHost: boolean, picked: string | null) => {
		hostMarDraft.begin(5, BOB, null);
		hostMarDraft.sending()();
		hostMarDraft.picked = picked;
		return plain(
			strip(
				render(HostPendingMar, {
					context: screenOf(amHost ? ALICE : BOB),
					props: {
						plan: hostPlan,
						players,
						assets: [],
						unchosenHostMars: [BOB],
						breakRefusal: null,
						blockedByOtherRoll: false,
						activeRollerID: null,
						onPlansChanged: () => {},
					},
				}).body,
			),
		);
	};

	it('names the host in the header and the choice copy, never "you"', () => {
		for (const picked of [null, 'rumor_about_you', 'accept_duels', 'break_self']) {
			const body = marCard(false, picked);
			expect(body).toContain("alice's Mar");
			expect(body).toContain('bob insists alice take a Mar');
			expect(body).toContain('Pick one from the Mar list');
			expect(body).not.toMatch(/\byou(r|rself)?\b/i);
		}
		expect(marCard(false, 'rumor_about_you')).toContain('The rumor about alice');
		expect(marCard(false, 'accept_duels')).toContain('alice must accept any duel challenge');
	});

	it("draws the host's name with PlayerName in the template text, not by hand", () => {
		const html = (amHost: boolean, picked: string | null) => {
			hostMarDraft.begin(5, BOB, null);
			hostMarDraft.sending()();
			hostMarDraft.picked = picked;
			return strip(
				render(HostPendingMar, {
					context: screenOf(amHost ? ALICE : BOB),
					props: {
						plan: hostPlan,
						players,
						assets: [],
						unchosenHostMars: [BOB],
						breakRefusal: null,
						blockedByOtherRoll: false,
						activeRollerID: null,
						onPlansChanged: () => {},
					},
				}).body,
			);
		};
		// PlayerName draws <span class="player-name" style="--player-name-color: …">alice</span>;
		// the possessive 's stays outside it.
		const NAME = '<span class="player-name"[^>]*>alice</span>';
		const drawn = (body: string, before: string, after = '') => new RegExp(before + NAME + after).test(body);

		const standIn = html(false, 'accept_duels');
		expect(drawn(standIn, 'choices-header[^>]*>', "'s Mar")).toBe(true); // heading
		expect(drawn(standIn, 'insists ', ' take a Mar')).toBe(true); // sentence
		expect(drawn(standIn, '', ' must accept any duel challenge')).toBe(true); // note
		expect(drawn(html(false, 'rumor_about_you'), 'The rumor about ')).toBe(true); // label
		// No bare "alice" is left in those lines.
		expect(standIn).not.toMatch(/insists alice|>alice must accept any duel|>alice's Mar/);

		// The host's own card has no name for itself: "you" is a plain word.
		expect(html(true, 'accept_duels')).not.toMatch(/<span class="player-name"[^>]*>alice</);
	});

	it("keeps the stand-in's Mar list in step with the host's: same keys, same order", () => {
		expect(HOST_MAR_OPTS.map((o) => o.key)).toEqual(MAR_OPTS.map((o) => o.key));
	});

	it("draws the host's name in the stand-in's option cards, lock reason and empty messages with PlayerName", () => {
		const html = (picked: string | null) => {
			hostMarDraft.begin(5, BOB, null);
			hostMarDraft.sending()();
			hostMarDraft.picked = picked;
			return strip(
				render(HostPendingMar, {
					context: screenOf(BOB),
					props: {
						plan: hostPlan,
						players,
						assets: [],
						unchosenHostMars: [BOB],
						breakRefusal: null,
						blockedByOtherRoll: false,
						activeRollerID: null,
						onPlansChanged: () => {},
					},
				}).body,
			);
		};
		const NAME = '<span class="player-name"[^>]*>alice</span>';
		// The cards: title and description are strings in options.ts, drawn through <SlotText>.
		const card = html(null);
		expect(card).toMatch(new RegExp('option-title[^>]*>A rumor spreads about ' + NAME));
		expect(card).toMatch(new RegExp(NAME + ' must accept all duels'));
		expect(card).toMatch(new RegExp('Create a rumor targeting ' + NAME + "'s main character"));
		// The host has no peers here, so the disagreement card is locked, and says whose peers are missing.
		expect(card).toMatch(new RegExp('option-desc[^>]*>(?:<!--[\\s\\S]*?-->)*' + NAME + "'s retinue has no peers"));
		// The empty pickers' messages are snippets.
		expect(html('disagreement')).toMatch(new RegExp(NAME + "'s retinue has no peers to set in the center"));
		expect(html('break_self')).not.toMatch(/\{host\}/);
		// A slot token never reaches the screen.
		expect(card).not.toContain('{host}');
	});

	it('words the Mar list itself about the host', () => {
		const body = marCard(false, null);
		expect(body).toContain('A rumor spreads about alice');
		expect(body).toContain('alice must accept all duels');
		expect(body).toContain("Break alice's main character");
	});

	it("leaves the host's own wording alone", () => {
		const body = marCard(true, 'rumor_about_you');
		expect(body).toContain('Your Mar');
		expect(body).toContain('bob insists you take a Mar');
		expect(body).toContain('Pick one from the Mar list');
		expect(body).toContain('A rumor spreads about you');
		expect(body).toContain('The rumor about you');
	});

	it('names the host over the Make picker too', () => {
		hostMakeDraft.begin(5, null);
		const picker = (viewerIsHost: boolean) =>
			strip(
				render(HostChoosing, {
					context: screenOf(viewerIsHost ? ALICE : BOB),
					props: {
						plan: hostPlan,
						plans: [],
						fest: {
							guests: [ALICE, BOB, CAROL],
							outcomes: { [ALICE]: 'host', [BOB]: 'opt_out' },
							guestMakes: {},
							guestMars: {},
							hostMakesTaken: [],
							guestRollIDs: {},
							guestIOUs: [],
							hostMarInsists: [],
							unchosenHostMars: [],
							acceptDuels: [],
							pendingDuelPlanID: null,
							pendingChallenge: null,
							centeredAssetIDs: [],
							centeredDrafts: [],
						},
						players,
						assets: [],
						blockedByOtherRoll: false,
						activeRollerID: null,
						onPlansChanged: () => {},
					},
				}).body,
			);
		expect(plain(picker(false))).toContain("alice's extra Makes");
		expect(plain(picker(false))).not.toContain('Your extra Makes');
		// The name is drawn by PlayerName, in the host's colour; the 's stays outside it.
		expect(picker(false)).toMatch(/choices-header[^>]*><span class="player-name"[^>]*>alice<\/span>'s extra Makes/);
		expect(plain(picker(true))).toContain('Your extra Makes');
	});
});

describe('a duel challenge that cannot be declined', () => {
	const banner = (mustAccept: boolean, viewer = BOB) =>
		strip(
			render(ChallengeBanner, {
				context: screenContext(viewer),
				props: {
					planID: 5,
					challenge: { challenger_id: ALICE, target_id: BOB },
					players,
					currentPlayerID: viewer,
					mustAccept,
					onPlansChanged: () => {},
				},
			}).body,
		);

	it('says in the panel, not only in a tooltip, why Decline is greyed out', () => {
		const body = banner(true);
		expect(body).toContain('You must accept any duel challenge during this event');
		// The explanation is on the page; a touch screen has no hover to show a title.
		expect(body).not.toMatch(/title="/);
		// And it is in words, not the stored key.
		expect(body).not.toContain('accept_duels');
	});

	it('is silent when the target is free to decline', () => {
		expect(banner(false)).not.toContain('You must accept');
	});

	it('is not said to the challenger or a bystander, who cannot decline anyway', () => {
		expect(banner(true, ALICE)).not.toContain('You must accept');
		expect(banner(true, CAROL)).not.toContain('You must accept');
	});
});

// ── Make Demands ─────────────────────────────────────────────────────────────

describe('the Make Demands draft', () => {
	function draft(viewer: number, targetType = 'seek_answers', copyOf?: number): string {
		const target = { id: 9, plan_type: targetType, status: 'pending', preparer_id: ALICE, row_number: 5 };
		const demand = {
			id: 12,
			plan_type: 'make_demands',
			status: 'resolving',
			preparer_id: BOB,
			targeted_plan_id: 9,
			preparation_notes: 'Hand it over.',
			resolution_data: JSON.stringify({
				make_demands: { draft_choices: [{ option: 'control_leverage', player_id: ALICE }] },
			}),
		};
		const ctx = {
			gameID: 1,
			currentRow: 5,
			endingMode: null,
			plans: [target, demand] as never,
			assets: [],
			players,
			rankings: [
				{ category: 'power', player_id: ALICE, rank: 1 },
				{ category: 'power', player_id: BOB, rank: 2 },
			] as never,
			currentPlayerID: viewer,
			focusPlayerID: null,
			isFocusPlayer: false,
			rollActive: false,
			rollOutcome: 'make',
			activeRoll: null,
			onRollCreated: () => {},
			onPlansChanged: () => {},
			onPlanPrepared: () => {},
			readOnly: false,
			prepDraft: null,
			emitPrepDraft: () => {},
		} as PlanContext;
		return strip(
			render(MakeDemandsPanel, {
				props: { ctx: copyContext(ctx, copyOf ?? null), plan: demand as never, mode: 'resolve' },
			}).body,
		);
	}

	it('has no finished line inside the draft: finished steps sit above the heading, never under it', () => {
		for (const viewer of [ALICE, BOB]) {
			const body = draft(viewer);
			const section = body.slice(body.indexOf('The draft'));
			expect(section, 'the draft is drawn').toContain('of 4 picked');
			expect(section).not.toContain('done-step');
			expect(section).not.toContain('done-steps');
			// What the draft has settled is on the cards, not in a line of its own.
			expect(plain(section)).not.toContain('alice picked');
		}
	});

	const card = (body: string, title: string) =>
		body.match(
			new RegExp(`<button[^>]*option-card[^>]*>(?:(?!<\\/button>).)*${title}(?:(?!<\\/button>).)*<\\/button>`),
		)?.[0] ?? '';

	it('gives an option card a title and what it does against THIS target on separate lines', () => {
		const body = draft(BOB);
		expect(body).toMatch(/option-title[^>]*>Perform steps<\/span>/);
		// Said for this plan and its preparer, as the "What can happen" before the dice says it.
		expect(body).toMatch(/option-desc/);
		expect(plain(body)).toContain('Pick the make or mar options for alice once alice has rolled.');
		expect(body).not.toContain('Submit the target plan');
		// Control leverage is taken by alice: it stays on the board, greyed and not tappable, saying who took it.
		expect(body).toMatch(/option-title[^>]*>Control leverage</);
		expect(card(body, 'Control leverage')).toMatch(/<button[^>]*\sdisabled[\s>=]/);
		expect(plain(card(body, 'Control leverage'))).toContain('Taken by alice');
	});

	it('says what each live card does for the plan the demand is aimed at, whichever it is', () => {
		const duel = draft(BOB, 'propose_duel');
		expect(card(duel, 'Keep or change target')).toContain('Keep or change who is challenged.');
		expect(plain(card(duel, 'Keep assets'))).toContain('Take the staked assets the preparer takes, in place of alice.');
		expect(plain(card(duel, 'Perform steps'))).toContain('alice still stakes and plays the bouts');
		expect(card(duel, 'Perform steps')).not.toContain('Pick the make or mar options');
		const rumors = draft(BOB, 'spread_rumors');
		expect(card(rumors, 'Keep or change target')).toContain('Keep or change which asset the rumor is about.');
		expect(plain(card(rumors, 'Keep assets'))).toContain('Take any asset the rumor takes, in place of alice.');
	});

	it('shows a card that would do nothing as locked, saying so in the same words as the "What can happen"', () => {
		const body = draft(BOB);
		const keepAssets = card(body, 'Keep assets');
		expect(keepAssets).toContain('aria-disabled="true"');
		expect(keepAssets).toContain('No effect here: Seek Answers gives its preparer no assets to keep.');
		// Once, not twice: the reason is the card's description, not a second line under it.
		expect(keepAssets.match(/gives its preparer no assets to keep/g)).toHaveLength(1);
		// A live card is not locked.
		const perform =
			body.match(/<button[^>]*option-card[^>]*>(?:(?!<\/button>).)*Perform steps(?:(?!<\/button>).)*<\/button>/)?.[0] ??
			'';
		expect(perform).toContain('aria-disabled="false"');
	});

	// Round 16: a copy is the next picker's own screen (alice, here, with control leverage taken
	// by her and bob up), drawn from the viewer's own payload. No board of the watcher's own.
	it("shows the player who is not up the next picker's own screen, and no line about who is (the heading says it)", () => {
		const own = draft(BOB);
		const copy = draft(CAROL, 'seek_answers', BOB);
		expect(copy).toBe(own);
		expect(copy).not.toContain('Waiting for bob to pick');
		expect(copy).not.toContain('Your turn to pick');
		expect(copy).toMatch(/<button[^>]*>Pick option/);
		// Control leverage is taken by alice: the copy keeps it on the board, saying who took it.
		expect(plain(copy)).toContain('Taken by alice');
	});
});

describe('the demand overlay', () => {
	// The overlay is a frame and the two forms it holds; the rules are about what it
	// draws, so its source is all four.
	const OVERLAY = ['demand/TargetPlanDemandOverlay.svelte', 'demand/RetargetForm.svelte', 'demand/LeverageForm.svelte'];
	const overlaySource = OVERLAY.map(read).join('\n');
	const overlayStyle = OVERLAY.map((f) => styleOf(read(f))).join('\n');
	const css = declarations(overlayStyle);
	// .demand-form's rule is in the shared sheet, with .plan-form (one definition), so read it there.
	const sheet = declarations(read('planPanel.css'));
	const declared = (sel: string) => [
		...props(css, sel),
		...sheet
			.filter((d) =>
				d.selector
					.split(',')
					.map((x) => x.trim())
					.includes(sel),
			)
			.map((d) => d.prop),
	];

	it('is a group on the page: no box, no fill, no ink of its own', () => {
		for (const sel of ['.demand-form']) {
			for (const forbidden of ['background', 'border', 'border-top', 'padding', 'color', 'box-shadow']) {
				expect(declared(sel), `${sel} ${forbidden}`).not.toContain(forbidden);
			}
		}
		// It was the app's one light panel; nothing on it is inked for a light ground.
		expect(overlayStyle).not.toContain('--color-bg');
	});

	it('draws its buttons in the shared step row, the stacking one, and its groups in the shared gap', () => {
		const src = overlaySource;
		expect(src).toContain('class="step-actions stacking"');
		expect(src).toContain('class="step-groups"');
		// It keeps no copy of either: both recipes are shared (actionButton.css, planPanel.css).
		const own = css.map((d) => d.selector).join(' ');
		expect(own).not.toMatch(/demand-actions|demand-banner(?!-header)/);
	});
});

// ── Make War ─────────────────────────────────────────────────────────────────

describe("Make War's casus belli", () => {
	// The panel subscribes to the war's live events, which a server render has no window for.
	beforeAll(() => vi.stubGlobal('window', { addEventListener() {}, removeEventListener() {} }));
	afterAll(() => vi.unstubAllGlobals());
	const war = (viewer: number, notes: string) => {
		const plan = {
			id: 21,
			plan_type: 'make_war',
			status: 'resolving',
			preparer_id: ALICE,
			row_number: 5,
			preparation_notes: notes,
			resolution_data: JSON.stringify({ make_war: { war_id: 3 } }),
		};
		const ctx = {
			gameID: 1,
			currentRow: 5,
			endingMode: null,
			plans: [plan] as never,
			assets: [],
			players,
			rankings: [] as never,
			currentPlayerID: viewer,
			focusPlayerID: null,
			isFocusPlayer: false,
			rollActive: false,
			rollOutcome: null,
			activeRoll: null,
			onRollCreated: () => {},
			onPlansChanged: () => {},
			onPlanPrepared: () => {},
			readOnly: false,
			prepDraft: null,
			emitPrepDraft: () => {},
		} as PlanContext;
		return strip(
			render(MakeWarPanel, {
				context: screenOf(ctx.currentPlayerID, ctx.copy),
				props: { ctx, plan: plan as never, mode: 'resolve' },
			}).body,
		);
	};
	const NOTE = 'The border has been insulted once too often.';

	it('is the centred quote the war is about, labelled with the declarer, and not a finished line', () => {
		for (const viewer of [ALICE, BOB, CAROL]) {
			const body = war(viewer, NOTE);
			// The recipe the decree and the rumor use: QuotedText, label above the words.
			expect(body).toContain('class="quoted-text');
			expect(body).toMatch(/choices-header[^>]*>.*alice.*'s casus belli/);
			expect(plain(body)).toContain(`“${NOTE}”`);
			// A finished line would sit above the step heading, which the page draws over this panel.
			expect(body).not.toContain('done-step');
		}
	});

	it('draws nothing when the declarer wrote nothing', () => {
		expect(war(BOB, '')).not.toContain('quoted-text');
	});

	it("keeps a very long note inside the quote's own width, wrapped in the middle of a word if it must", () => {
		const long = 'The border has been insulted once too often, and the harbour tolls were the last straw. '
			.repeat(6)
			.trim();
		const body = war(BOB, long);
		expect(plain(body)).toContain(long);
		const css = declarations(styleOf(readFileSync(join(__dirname, 'shared/QuotedText.svelte'), 'utf8')));
		const bodyRule = css.filter((d) => d.selector === '.quoted-body');
		expect(bodyRule.find((d) => d.prop === 'max-width')?.value).toBe('320px');
		expect(bodyRule.find((d) => d.prop === 'overflow-wrap')?.value).toBe('anywhere');
	});
});
