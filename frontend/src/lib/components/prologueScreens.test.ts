import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { render } from 'svelte/server';
import ChoiceStatus from './phases/prologue/ChoiceStatus.svelte';
import PrologueHelp from './phases/prologue/PrologueHelp.svelte';
import StandingStrip from './phases/prologue/StandingStrip.svelte';
import TrackBoard from './phases/prologue/TrackBoard.svelte';
import TileSlot from './phases/prologue/TileSlot.svelte';
import StandingsRecap from './shared/StandingsRecap.svelte';
import { declarations, styleOf } from './shared/cssTestKit';
import { POINTS_VALUES } from '#lib/prologue/pointsValues.js';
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

	it('a slot with no asset is the no-asset dash then the word ALL: no asset icon, no strike, no take, no shape', () => {
		// A club (POW, a holding) with no asset this round: it makes no asset, so the asset icon's
		// place holds the dash, which says "no asset" (owner, 2026-12-10), and it scores on every
		// track, so the code is ALL.
		const out = html(TileSlot, { suit: 'C', state: 'any', holder });
		expect(text(out)).toContain('ALL');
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
		// The Peer icon, not the dash: that is what tells it from a slot ANY.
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

// The board draws every player's number on every track, from the display base (display only), with the
// viewer's own in deep gold; a sealed peer is a grey lock and "+N" on its holder's own box and a line under
// the board for everyone else; and a tie gets one line (DECISIONS, "Points replace ANY: the screens").
// Every number it shows is read from the values file (BASE, KING, QUEEN, JACK), never written here.
const BASE = POINTS_VALUES.boardBase;
const [KING, QUEEN, JACK] = [POINTS_VALUES.peerFace.K, POINTS_VALUES.peerFace.Q, POINTS_VALUES.peerFace.J];
describe('the board: a number per player per track', () => {
	const live = (over: Record<string, unknown> = {}) => ({
		// alice 12 / -5 / 0, bob -3 / 20 / 0, carol 0 / 0 / 0, most points first.
		ranked: { power: [1, 3, 2], knowledge: [2, 3, 1], esteem: [1, 2, 3] },
		points: new Map([
			[1, { power: 12, knowledge: -5, esteem: 0 }],
			[2, { power: -3, knowledge: 20, esteem: 0 }],
			[3, { power: 0, knowledge: 0, esteem: 0 }],
		]),
		sealed: [] as unknown[],
		claimed: [] as number[],
		...over,
	});
	const props = (l = live()) => ({ players, rankings: [], live: l, currentPlayerID: 1 });
	const column = (out: string, name: string) => {
		const from = out.indexOf(`aria-label="${name}"`);
		return out.slice(from, out.indexOf('</section>', from));
	};

	it('shows each number from the display base, so nobody reads a minus sign', () => {
		const out = html(TrackBoard, props());
		const power = column(out, 'Power');
		expect([...power.matchAll(/data-points="(-?\d+)"[^>]*>(\d+)</g)].map((m) => [m[1], m[2]])).toEqual([
			['12', String(BASE + 12)],
			['0', String(BASE)],
			['-3', String(BASE - 3)],
		]);
		expect(text(out)).not.toMatch(/-\d/);
	});

	it("the viewer's own number is the one marked: deep gold, the colour of their square in Your standing", () => {
		const out = html(TrackBoard, props());
		expect(out.match(/class="chip-num[^"]* own/g)).toHaveLength(3);
		const css = declarations(styleOf(read('phases', 'prologue', 'TrackBoard.svelte')));
		const rule = (sel: string, prop: string) => css.find((d) => d.selector === sel && d.prop === prop)?.value;
		expect(rule('.chip-num', 'font-size')).toBe('var(--text-small)'); // 14px
		expect(rule('.chip-num', 'color')).toBe('var(--color-text-secondary)');
		expect(rule('.chip-num.own', 'color')).toBe('var(--color-text-gold)');
	});

	it('orders each track by its points, and the dummies hold the ranks nobody can', () => {
		const out = html(TrackBoard, props());
		const power = column(out, 'Power');
		expect(power.indexOf('alice')).toBeLessThan(power.indexOf('carol'));
		expect(power.indexOf('carol')).toBeLessThan(power.indexOf('bob'));
		expect(power).toContain('rank 1, unclaimed');
		expect(power).toContain('rank 5, unclaimed');
	});

	it('draws no arrow of its own', () => {
		expect(html(TrackBoard, props())).not.toMatch(/move-mark|↑|↓/);
	});

	it("the viewer's own sealed peer is a grey lock and +N after the number, on the box of the track they picked", () => {
		const sealed = [
			{ player_id: 1, card_id: 8, points: KING, track: 'esteem' },
			{ player_id: 1, card_id: 9, points: JACK, track: 'esteem' },
		];
		const out = html(TrackBoard, props(live({ sealed })));
		// Summed on the one track, never on another box, and never as a line under the board.
		expect(column(out, 'Esteem')).toContain(`+${KING + JACK}`);
		expect(column(out, 'Power')).not.toMatch(/sealed-own/);
		expect(out).not.toContain('class="note sealed');
		// The number itself does not include it yet.
		expect(column(out, 'Esteem')).toContain(`data-points="0">${BASE}<`);
	});

	it('a copy drawn as bob still shows alice, who is looking, where her own pick went, and no one else', () => {
		const sealed = [
			{ player_id: 1, card_id: 8, points: KING, track: 'esteem' },
			{ player_id: 3, card_id: 9, points: QUEEN, track: null },
		];
		const copy = html(TrackBoard, { ...props(live({ sealed })), currentPlayerID: 2, viewerID: 1 });
		expect(column(copy, 'Esteem')).toContain(`+${KING}`); // alice's own box
		expect(copy.match(/sealed-own/g)).toHaveLength(1);
		// carol's is a line, and alice's pick is not repeated as one.
		const lines = [...copy.matchAll(/<li class="note sealed[^>]*>([\s\S]*?)<\/li>/g)].map((m) => text(m[1]));
		expect(lines).toEqual([`carol +${QUEEN} ANY when the round ends`]);
		// Drawn as bob with bob looking: alice's pick is only a line, as it is to anyone else.
		const bobs = html(TrackBoard, { ...props(live({ sealed })), currentPlayerID: 2 });
		expect(bobs).not.toContain('sealed-own');
		expect(bobs.match(/<li class="note sealed/g)).toHaveLength(2);
	});

	it("another player's sealed peer is one short line under the board, never on a box", () => {
		const sealed = [{ player_id: 3, card_id: 8, points: KING, track: null }];
		const out = html(TrackBoard, props(live({ sealed })));
		expect(out).not.toMatch(/sealed-own/);
		const lines = [...out.matchAll(/<li class="note sealed[^>]*>([\s\S]*?)<\/li>/g)].map((m) => text(m[1]));
		expect(lines).toEqual([`carol +${KING} ANY when the round ends`]);
		expect(out).toMatch(/<li class="note sealed[^>]*>\s*<svg/); // the lock leads the line
	});

	it('names the track of a viewer’s own peer on a line when this screen does not know it (a copy)', () => {
		const sealed = [{ player_id: 1, card_id: 8, points: KING, track: null }];
		const out = html(TrackBoard, props(live({ sealed })));
		expect([...out.matchAll(/<li class="note sealed[^>]*>([\s\S]*?)<\/li>/g)].map((m) => text(m[1]))).toEqual([
			`alice +${KING} ANY when the round ends`,
		]);
	});

	it("a sealed peer's line names its holder with their shape, as everywhere a player is named", () => {
		const sealed = [{ player_id: 3, card_id: 8, points: KING, track: null }];
		const line = html(TrackBoard, props(live({ sealed }))).match(/<li class="note sealed[^>]*>([\s\S]*?)<\/li>/)![1];
		expect(line).toContain('data-shape="square"'); // carol's own shape, as in her pieces
		expect(line).toContain('carol');
	});

	it('leaves out a sealed peer worth nothing: a round-3 take at two players says no "+0"', () => {
		const sealed = [
			{ player_id: 3, card_id: 8, points: 0, track: null },
			{ player_id: 1, card_id: 9, points: 0, track: 'power' },
		];
		const out = html(TrackBoard, props(live({ sealed })));
		expect(out).not.toContain('class="note sealed');
		expect(out).not.toContain('sealed-own');
	});

	it('says nothing about ties before anyone has claimed: everyone is level at the base', () => {
		const flat = live({
			ranked: { power: [1, 2, 3], knowledge: [1, 2, 3], esteem: [1, 2, 3] },
			points: new Map([1, 2, 3].map((id) => [id, { power: 0, knowledge: 0, esteem: 0 }])),
		});
		expect(html(TrackBoard, props(flat))).not.toContain('are level');
	});

	it('says who is level, live, between players who have claimed: the earlier last claim ranks higher', () => {
		// alice and bob are level on Esteem at the base and have claimed; carol has not, so she is no part of it.
		const out = html(TrackBoard, props(live({ claimed: [1, 2] })));
		expect(text(out)).toContain(
			`alice and bob are level on Esteem at ${BASE}: alice finished claiming first, so ranks higher.`,
		);
		expect(text(out)).not.toContain('carol are level');
		expect(out.match(/class="note tie/g)).toHaveLength(1);
		// Once carol has claimed too, the three are one group.
		// The names are tags, so the line is read with the tags removed and no space put in their place:
		// "alice, bob" must not come out as "alice , bob".
		const three = html(TrackBoard, props(live({ claimed: [1, 2, 3] }))).match(
			/<li class="note tie[^>]*>([\s\S]*?)<\/li>/,
		)![1];
		expect(
			three
				.replace(/<!--[\s\S]*?-->/g, '')
				.replace(/<[^>]+>/g, '')
				.replace(/\s+/g, ' ')
				.trim(),
		).toBe(`alice, bob and carol are level on Esteem at ${BASE}: they rank in the order they finished claiming.`);
	});

	it('draws the names in the tie line in their colour, with no shape, and the words around them plain', () => {
		const out = html(TrackBoard, props(live({ claimed: [1, 2, 3] })));
		const line = out.match(/<li class="note tie[^>]*>([\s\S]*?)<\/li>/)![1];
		const names = [...line.matchAll(/<span class="player-name[^"]*"[^>]*--player-name-color:[^>]*>/g)];
		expect(names).toHaveLength(3); // alice, bob and carol: each a coloured name
		expect(line).not.toContain('labelled'); // running text: no shape before the name
		expect(line).not.toContain('<svg');
	});

	it('draws two ties on one track, one line each', () => {
		const dave = player(4, 'dave');
		const four = [alice, bob, carol, dave];
		const board = {
			ranked: { power: [1, 2, 3, 4], knowledge: [1, 2, 3, 4], esteem: [1, 2, 3, 4] },
			points: new Map(
				[1, 2, 3, 4].map((id) => {
					const v = id <= 2 ? 11 : 3;
					return [id, { power: v, knowledge: v, esteem: v }] as const;
				}),
			),
			sealed: [],
			claimed: [1, 2, 3, 4],
		};
		const out = html(TrackBoard, { players: four, rankings: [], live: board, currentPlayerID: 1 });
		const lines = [...out.matchAll(/<li class="note tie[^>]*>([\s\S]*?)<\/li>/g)].map((m) => text(m[1]));
		expect(lines.filter((l) => l.includes('level on Power'))).toEqual([
			`alice and bob are level on Power at ${BASE + 11}: alice finished claiming first, so ranks higher.`,
			`carol and dave are level on Power at ${BASE + 3}: carol finished claiming first, so ranks higher.`,
		]);
	});

	it('the closing’s board shows the kept scores and the same tie line; the plain ladder shows no numbers', () => {
		const scores = (
			[
				[1, 'power', 76],
				[2, 'power', 76],
				[3, 'power', 0],
				[1, 'knowledge', 0],
				[2, 'knowledge', 0],
				[3, 'knowledge', 0],
				[1, 'esteem', 0],
				[2, 'esteem', 0],
				[3, 'esteem', 0],
			] as const
		).map(([player_id, track, points]) => ({ player_id, track, points }));
		const closing = html(TrackBoard, { players, rankings: settled, currentPlayerID: 1, scores });
		expect(column(closing, 'Power')).toContain(`data-points="76">${BASE + 76}<`);
		expect(text(closing)).toContain(`alice and bob are level on Power at ${BASE + 76}`);
		const plain = html(TrackBoard, { players, rankings: settled, currentPlayerID: 1 });
		expect(plain).not.toMatch(/chip-num|are level/);
	});
});

describe('your standing: the blue dot, and no ANY', () => {
	const live = {
		ranked: { power: [1, 2, 3], knowledge: [1, 2, 3], esteem: [1, 2, 3] },
		points: new Map([
			[1, { power: 0, knowledge: 0, esteem: 0 }],
			[2, { power: 0, knowledge: 0, esteem: 0 }],
			[3, { power: 0, knowledge: 0, esteem: 0 }],
		]),
		sealed: [],
		claimed: [],
	};
	const props = { players, rankings: [], live, round: 1, peerRounds: [] as number[], currentPlayerID: 1 };

	it('shows the three tracks with the viewer’s square, and no count of anything to spend', () => {
		const out = html(StandingStrip, props);
		expect(text(out)).toMatch(/Your standing.*POW.*KNO.*EST/);
		expect(text(out)).not.toMatch(/\bANY\b|to spend/);
		expect(out.match(/class="mslot[^"]* you"/g)).toHaveLength(3);
	});

	it('wears no dot before a round has ended', () => {
		expect(html(StandingStrip, props)).not.toContain('corner-mark');
	});

	it('the open row is the board and nothing about spending', () => {
		const out = html(StandingStrip, { ...props, initialOpen: true });
		expect(out).toContain('standing-board');
		expect(text(out)).not.toMatch(/to spend|spend it/);
	});
});

describe('the help', () => {
	it('says what a claim gives (make, take or no asset), and keeps its two scoring lines', () => {
		const t = text(html(PrologueHelp));
		expect(t).toContain('Make, take or no asset.');
		expect(t).toContain('Besides its own asset, each tile is linked to two more');
		expect(t).toContain('if another player has held it since an earlier round');
		expect(t).toContain('Each track has its own score, and the highest score on a track ranks first.');
		expect(t).toContain(
			`A linked asset taken from you takes its score with it, but you score ${POINTS_VALUES.takenFrom} on every track for it.`,
		);
		expect(t).not.toMatch(/\bcosts?\b/);
		// True for every linked (card) asset, one the player took included: room is kept through round 3.
		expect(t).toContain('though a linked asset keeps room for the marginalia a take may write.');
		// The screens say "marginalia", never "note" (owner ruling).
		expect(t).not.toMatch(/\bnotes?\b/i);
		// Closing's two hard gates.
		expect(t).toContain('your main character needs a name and every asset at least one marginalia.');
	});

	it('explains no number a screen shows, and leaves lateness, ties and a peer’s track to the screens', () => {
		const t = text(html(PrologueHelp));
		// The one number it names is the values file's takenFrom; no other two-digit number (the faces, the
		// slot values, the lateness) is in it: the tiles and the board show those.
		expect(t.replace(String(POINTS_VALUES.takenFrom), '')).not.toMatch(/\d{2}\b/);
		expect(t).not.toMatch(/late|tie|level|break|any track|serves|pick/i);
		expect(t).not.toMatch(/\bspend|wild|set-aside|weight|ladder/i);
		expect(t).not.toMatch(/\bANY\b/);
		expect(t).not.toMatch(/\bcards?\b/i);
	});

	it('names the one number it does, from the values file rather than from its own text', () => {
		expect(text(html(PrologueHelp))).toContain(`you score ${POINTS_VALUES.takenFrom} on every track for it.`);
		const tweaked = { ...POINTS_VALUES, takenFrom: POINTS_VALUES.takenFrom + 3 };
		expect(text(html(PrologueHelp, { values: tweaked }))).toContain(
			`you score ${tweaked.takenFrom} on every track for it.`,
		);
	});

	it('draws every track code in the tiles’ code styling, never plain capitals', () => {
		const out = html(PrologueHelp);
		const codes = (out.match(/\b(POW|KNO|EST)\b/g) ?? []).length;
		const styled = (out.match(/class="track-code[^"]*"[^>]*>(POW|KNO|EST)</g) ?? []).length;
		expect(codes).toBeGreaterThan(0);
		expect(styled).toBe(codes);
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
	const files = ['PrologueView.svelte', 'prologue/ClosingStage.svelte', 'prologue/ChoiceStatus.svelte'];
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
	});

	it('the closing colours no checklist title: only a done tick and the state words take a colour', () => {
		const closing = read('phases', 'prologue', 'ClosingStage.svelte').replace(/<!--[\s\S]*?-->/g, '');
		expect(closing).not.toMatch(/\btone="(?:blocker|risk|warn|primary)"/);
		// The state words keep theirs.
		expect(closing).toContain("tone: 'risk'");
	});

	it('the step labels are the headings the table page draws', () => {
		const view = read('phases', 'PrologueView.svelte');
		for (const label of ["'choose a tile'", "'get ready for the Main Event'"]) {
			expect(view).toContain(label);
		}
	});
});
