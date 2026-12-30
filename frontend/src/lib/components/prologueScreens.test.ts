import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { render } from 'svelte/server';
import ChoiceStatus from './phases/prologue/ChoiceStatus.svelte';
import PrologueHelp from './phases/prologue/PrologueHelp.svelte';
import RankingsRow from './phases/prologue/RankingsRow.svelte';
import TrackBoard from './phases/prologue/TrackBoard.svelte';
import TileSlot from './phases/prologue/TileSlot.svelte';
import StandingsRecap from './shared/StandingsRecap.svelte';
import { declarations, styleOf } from './shared/cssTestKit';
import { POINTS_VALUES } from '#lib/prologue/pointsValues.js';
import { playerColor } from '#lib/players/playerColor.js';
import type { Asset, Law, Player, Ranking, Rumor } from '#lib/api/index.js';

/*
 * The Prologue's screens, drawn to the Round 8 boards (the decisions file,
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

	it("the board is drawn for whoever is looking: their own pick on their box, everyone else's a line", () => {
		const sealed = [
			{ player_id: 1, card_id: 8, points: KING, track: 'esteem' },
			{ player_id: 3, card_id: 9, points: QUEEN, track: null },
		];
		// alice looking (the Rankings sheet always takes the real viewer, never a copied player).
		const alices = html(TrackBoard, props(live({ sealed })));
		expect(column(alices, 'Esteem')).toContain(`+${KING}`); // alice's own box
		expect(alices.match(/sealed-own/g)).toHaveLength(1);
		// carol's is a line, and alice's pick is not repeated as one.
		const lines = [...alices.matchAll(/<li class="note sealed[^>]*>([\s\S]*?)<\/li>/g)].map((m) => text(m[1]));
		expect(lines).toEqual([`carol +${QUEEN} ANY when the round ends`]);
		// bob looking: alice's pick is only a line, as it is to anyone else.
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

	it('draws no tie line while the rounds run, in any round: not before a claim, not between level players', () => {
		// Everyone level at the base, as before anyone has claimed.
		const flat = live({
			ranked: { power: [1, 2, 3], knowledge: [1, 2, 3], esteem: [1, 2, 3] },
			points: new Map([1, 2, 3].map((id) => [id, { power: 0, knowledge: 0, esteem: 0 }])),
		});
		expect(html(TrackBoard, props(flat))).not.toMatch(/level|Ties go|note tie/);
		// alice and bob level on Esteem at the base (carol too), after claims: the default board has the tie.
		const out = html(TrackBoard, props());
		expect(out).not.toMatch(/level|Ties go|note tie/);
		// Four players and two ties on one track: still nothing.
		const dave = player(4, 'dave');
		const board = {
			ranked: { power: [1, 2, 3, 4], knowledge: [1, 2, 3, 4], esteem: [1, 2, 3, 4] },
			points: new Map(
				[1, 2, 3, 4].map((id) => {
					const v = id <= 2 ? 11 : 3;
					return [id, { power: v, knowledge: v, esteem: v }] as const;
				}),
			),
			sealed: [],
		};
		expect(
			html(TrackBoard, { players: [alice, bob, carol, dave], rankings: [], live: board, currentPlayerID: 1 }),
		).not.toMatch(/level|Ties go|note tie/);
	});

	it('still draws the sealed-peer lines under the live board when no tie line is drawn', () => {
		const sealed = [{ player_id: 3, card_id: 7, points: 7, track: null }];
		const out = html(TrackBoard, props(live({ sealed })));
		expect(out).toContain('class="note sealed');
		expect(out).not.toContain('note tie');
	});

	it('the closing’s board shows the kept scores and one generic tie line; the plain ladder shows no numbers', () => {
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
		// Several players are level on several tracks here, and the board still says it once, in general words.
		expect(text(closing)).toContain('Ties go to whoever finished claiming first.');
		expect(closing.match(/class="note tie/g)).toHaveLength(1);
		expect(text(closing)).not.toMatch(/are level/);
		const plain = html(TrackBoard, { players, rankings: settled, currentPlayerID: 1 });
		expect(plain).not.toMatch(/chip-num|Ties go|note tie/);
	});

	it('the closing’s board draws no tie line when nobody is level', () => {
		const distinct = { power: [90, 40, 10], knowledge: [90, 40, 10], esteem: [90, 40, 10] };
		const scores = (['power', 'knowledge', 'esteem'] as const).flatMap((track) =>
			[1, 2, 3].map((player_id, i) => ({ player_id, track, points: distinct[track][i] })),
		);
		const closing = html(TrackBoard, { players, rankings: settled, currentPlayerID: 1, scores });
		expect(column(closing, 'Power')).toContain(`data-points="90">`);
		expect(closing).not.toMatch(/Ties go|note tie/);
	});
});

describe('the Rankings row: a link to the title bar’s sheet', () => {
	it('is the podium, "Rankings", the tracks in full, and the arrow of a row that opens elsewhere', () => {
		const out = html(RankingsRow, {});
		expect(text(out)).toBe('Rankings Power · Knowledge · Esteem');
		expect(out).toMatch(/<button[^>]*class="[^"]*tap-row/);
		expect(out).toContain('data-kind="arrow"');
		// A watcher's copy is inert except what only reads (copyGuard): the row must still open the sheet there.
		expect(out).toContain('data-reads');
		expect(out).not.toContain('data-kind="caret"'); // it opens elsewhere, so no caret
	});

	it('has no strip of pips, no board, no dot and no "Your standing": it reads the same in a copy', () => {
		const out = html(RankingsRow, {});
		expect(out).not.toMatch(/mslot|micro|standing-board|corner-mark|aria-expanded/);
		expect(text(out)).not.toMatch(/Your standing|POW|KNO|EST\b|\bANY\b|to spend/);
		// It takes no player at all, so there is no copied player for it to draw as.
		expect(html(RankingsRow, { currentPlayerID: 2 })).toBe(out);
	});
});

describe('the help', () => {
	// The owner's wording of 2026-12-12 (DECISIONS "Points replace ANY: the screens").
	it('reads as four gold lead-ins, then an aside on writing', () => {
		const out = html(PrologueHelp);
		const leads = [...out.matchAll(/<p[^>]*>\s*<strong[^>]*>([^<]+)<\/strong>/g)].map((m) => m[1]);
		expect(leads).toEqual([
			'Three rounds:',
			'Three assets:',
			'Three possibilities:',
			'Three ranks:',
			'Write as you go:',
		]);
	});

	it('says what claiming a shared asset can do, and keeps the scoring line', () => {
		const t = text(html(PrologueHelp));
		expect(t).toContain('Each tile gives you its own asset, which no other tile can take');
		expect(t).toContain('Make it, if nobody has claimed it before.');
		expect(t).toContain('Take it, if another player has held it since an earlier round.');
		expect(t).toMatch(/No asset ?, if it's yours already or new this round\./);
		// What you claim, not what you own: a slot with no asset scores too (owner, 2026-12-12).
		expect(t).toContain('Each ranking track is scored on its own, based on what you claim over the three rounds.');
		expect(t).toContain('A shared asset taken from you takes its score with it');
		// Shared, never linked (owner, 2026-12-11).
		expect(t).not.toMatch(/\blinked\b/i);
		expect(t).not.toMatch(/\bcosts?\b/);
		// The screens say "marginalia", never "note" (owner ruling).
		expect(t).not.toMatch(/\bnotes?\b/i);
		// The gaps are filled in Closing, which is still the Prologue ("Prologue · Closing").
		expect(t).toContain("You'll have time after the rounds to fill any gaps.");
		expect(t).not.toMatch(/after the Prologue/i);
	});

	it('explains no number a screen shows, and leaves lateness and ties to the screens', () => {
		const t = text(html(PrologueHelp));
		// The one number it names is the values file's takenFrom; no other two-digit number (the faces, the
		// slot values, the lateness) is in it: the tiles and the board show those.
		expect(t.replace(String(POINTS_VALUES.takenFrom), '')).not.toMatch(/\d{2}\b/);
		// Word starts, so "possibilities" is no tie.
		expect(t).not.toMatch(/\blate|\bti(e|ed|es)\b|level|break|any track|serves/i);
		expect(t).not.toMatch(/\bspend|wild|set-aside|weight|ladder/i);
		expect(t).not.toMatch(/\bcards?\b/i);
	});

	it('names the one number it does, from the values file rather than from its own text', () => {
		expect(text(html(PrologueHelp))).toContain(`compensates you with ${POINTS_VALUES.takenFrom} on every track.`);
		const tweaked = { ...POINTS_VALUES, takenFrom: POINTS_VALUES.takenFrom + 3 };
		expect(text(html(PrologueHelp, { values: tweaked }))).toContain(
			`compensates you with ${tweaked.takenFrom} on every track.`,
		);
	});

	// A playtester never found their retinue (owner, 2026-12-12): the help ends on a picture of the viewer's chip.
	it("ends by pointing at the viewer's own chip, and says nothing of it with no viewer", () => {
		const out = html(PrologueHelp, { you: carol });
		expect(text(out)).toContain("Access every player's retinue from their name: You");
		const chip = out.match(/<span [^>]*chip-picture[^>]*>/)?.[0] ?? '';
		expect(chip).toContain('role="img"');
		// The viewer's own colour, as on their chip in the row.
		expect(out).toContain(playerColor(carol));
		expect(text(html(PrologueHelp))).not.toContain('Access every');
	});

	it('gives the peer a legend row: its track is whichever of the three its holder picks', () => {
		const t = text(html(PrologueHelp));
		expect(t).toMatch(/Peer\s*ANY\s*of the three, your choice/);
	});

	it('draws every code (POW, KNO, EST, ANY) in the tiles’ code styling, never plain capitals', () => {
		const out = html(PrologueHelp);
		const codes = (out.match(/\b(POW|KNO|EST|ANY)\b/g) ?? []).length;
		const styled = (out.match(/class="track-code[^"]*"[^>]*>(POW|KNO|EST|ANY)</g) ?? []).length;
		expect(codes).toBe(4);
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
		// Svelte leaves comments between the numeral and the piece, so both patterns step over them.
		const pieceAt = (rank: number) => new RegExp(`rank ${rank}</span>(?:\\s|<!--.*?-->)*<div class="rank-piece`);
		expect(out).toMatch(pieceAt(2));
		expect(out).not.toMatch(pieceAt(1));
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

	it('Laws and Rumors sit between the board and the player rows', () => {
		const out = html(StandingsRecap, {
			...props,
			onOpenRetinue: () => {},
			onOpenLaws: () => {},
			onOpenRumors: () => {},
		});
		const board = out.indexOf('rank 1, unclaimed');
		const record = out.indexOf('record-pair');
		const firstPlayer = out.indexOf('View your retinue');
		expect(board).toBeGreaterThan(-1);
		expect(record).toBeGreaterThan(board);
		expect(firstPlayer).toBeGreaterThan(record);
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
