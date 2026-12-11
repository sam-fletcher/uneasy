import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { render } from 'svelte/server';
import ChoiceStatus from './phases/prologue/ChoiceStatus.svelte';
import HandStrip from './phases/prologue/HandStrip.svelte';
import PrologueHelp from './phases/prologue/PrologueHelp.svelte';
import StandingStrip from './phases/prologue/StandingStrip.svelte';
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

// A card is a name, never a rank: a track is ranked by how many ranks a player has on it, ties
// are broken automatically, and the board says none of that in words (DECISIONS, "Simultaneous
// Prologue rounds"; the owner, 2026-12-10).
describe('the board: a mark per rank, no weights', () => {
	const card = (id: number, player_id: number, suit: 'C' | 'D' | 'S' | 'H') =>
		({ id, game_id: 1, player_id, card_suit: suit, card_value: String(id) }) as never;
	// alice holds two clubs, bob one; carol nothing. bob has placed a heart on Power.
	const props = {
		players,
		rankings: [],
		cards: [card(1, 1, 'C'), card(2, 1, 'C'), card(3, 2, 'C'), card(4, 2, 'H')],
		claims: [],
		assets: [],
		slotAnys: [
			{
				id: 7,
				game_id: 1,
				player_id: 3,
				round: 1,
				sheet_type: 'titles',
				tile_id: 'x',
				card_suit: 'C',
				card_value: '2',
				committed_track: null,
			},
		],
		committed: [{ player_id: 2, track: 'power', card_id: 4, slot: false }],
		doneFlags: [],
		activeTrack: 'power',
		currentPlayerID: 1,
	};
	const power = (out: string) => out.slice(out.indexOf('Power, in progress now'), out.indexOf('Knowledge'));

	it('draws one solid mark per card of the suit, and ANY that counts as one count after its code', () => {
		const col = power(html(TrackBoard, props));
		expect(col.match(/class="mark svelte-\w+"/g)).toHaveLength(3); // alice 2, bob 1
		expect(col).not.toMatch(/class="mark wild/);
		// bob's one heart only ties alice, so it changes nothing: it is not counted, it would come back.
		expect(col).not.toContain('any-chip');
		expect(col).toContain('aria-label="1 ANY would come back"');
		// Two hearts take him past her: one more than needed, so one counts and one comes back.
		const two = html(TrackBoard, {
			...props,
			cards: [...props.cards, card(8, 2, 'H')],
			committed: [
				{ player_id: 2, track: 'power', card_id: 4, slot: false },
				{ player_id: 2, track: 'power', card_id: 8, slot: false },
			],
		});
		const c2 = power(two);
		expect(c2.match(/class="any-chip/g)).toHaveLength(1);
		expect(c2).toMatch(/aria-label="ANY [12]"/);
	});

	it('has no weight bars anywhere', () => {
		const out = html(TrackBoard, props);
		expect(out).not.toMatch(/class="[^"]*\bweight\b|weight \d of \d/);
	});

	it('says "none" for a player with nothing on the track, who still holds a slot', () => {
		const col = power(html(TrackBoard, props));
		expect(col.match(/none-word/g)).toHaveLength(1);
		expect(col).toContain('carol');
	});

	it("lists everyone's unspent ANY as numbers, never as weights or pieces", () => {
		const out = html(TrackBoard, { ...props, committed: [] });
		expect(text(out)).toMatch(/Unplaced.*bob 1.*carol 1/);
		expect(out).toContain('aria-label="bob: 1 unspent ANY"');
		expect(out).toContain('aria-label="carol: 1 unspent ANY"');
		expect(out).not.toMatch(/class="mark wild/);
	});
});

describe('your standing: the ANY count', () => {
	const card = (id: number, player_id: number, suit: 'C' | 'D' | 'S' | 'H') =>
		({ id, game_id: 1, player_id, card_suit: suit, card_value: String(id) }) as never;
	const slot = (id: number, player_id: number) =>
		({
			id,
			game_id: 1,
			player_id,
			round: 1,
			sheet_type: 'titles',
			tile_id: 'x',
			card_suit: 'C',
			card_value: '2',
			committed_track: null,
		}) as never;
	// alice holds a heart and a no-asset rank; bob holds only a heart.
	const props = {
		players,
		cards: [card(1, 1, 'H'), card(2, 2, 'H')],
		claims: [],
		assets: [],
		slotAnys: [slot(7, 1)],
		rankings: [],
		committed: [],
		doneFlags: [],
		currentPlayerID: 1,
	};

	it("the collapsed row puts the viewer's ANY on the same line as the three tracks", () => {
		const out = html(StandingStrip, props);
		const row = out.slice(out.indexOf('standing-row'), out.indexOf('</button>'));
		// The count after its code, in the same row as POW, KNO and EST: hearts and no-asset ANY together.
		expect(text(row)).toMatch(/POW.*KNO.*EST.*ANY 2/);
		expect(text(html(StandingStrip, { ...props, currentPlayerID: 2 }))).toMatch(/EST ANY 1/);
		expect(text(row)).not.toContain('×');
	});

	it('counts only the ANY still to spend, and drops the count and the sentence at zero', () => {
		// alice has placed her heart on Power: one ANY left (the no-asset one).
		const placedHeart = { player_id: 1, track: 'power', card_id: 1, slot: false };
		const one = html(StandingStrip, { ...props, committed: [placedHeart], initialOpen: true });
		expect(text(one)).toMatch(/EST ANY 1\b/);
		expect(text(one)).toMatch(/You have 1 ANY to spend\./);
		// Both placed (the heart by its card id, the no-asset one by its own row id): nothing left to count.
		const placedAll = [placedHeart, { player_id: 1, track: 'power', card_id: 7, slot: true }];
		const none = html(StandingStrip, { ...props, committed: placedAll, initialOpen: true });
		expect(text(none)).not.toMatch(/ANY \d/);
		expect(text(none)).not.toContain('spend it on');
	});

	it('says nothing of the sort for a player with none', () => {
		expect(text(html(StandingStrip, { ...props, currentPlayerID: 3 }))).not.toMatch(/ANY \d/);
	});

	it('the open row is one count and one sentence, with no kinds told apart', () => {
		const out = html(StandingStrip, { ...props, initialOpen: true });
		expect(text(out)).toMatch(
			/You have 2 ANY to spend\. Each counts toward whichever track you spend it on, once the claims are over\./,
		);
		// A heart and a no-asset ANY are alike here: no Peer icon, no dash.
		expect(out).not.toContain('aria-label="Peer"');
		expect(out).not.toContain('no-asset-glyph');
	});
});

describe('the hand: ANY as one count to spend', () => {
	const heart = { id: 4, game_id: 1, player_id: 1, card_suit: 'H', card_value: 'K' } as never;
	const slotRank = {
		id: 9,
		game_id: 1,
		player_id: 1,
		round: 1,
		sheet_type: 'titles',
		tile_id: 'x',
		card_suit: 'C',
		card_value: '2',
		committed_track: null,
	} as never;
	const props = {
		myCards: [heart],
		mySlotAnys: [slotRank],
		committed: [] as unknown[],
		activeTrack: 'power',
		brightSet: new Set<number>(),
		resolvedTracks: new Set<string>(),
		onCommit: () => {},
		onRetract: () => {},
	};
	const placed = (card_id: number, slot: boolean) => ({ player_id: 1, track: 'power', card_id, slot });

	it('is a −/+ control and a count, not a piece per ANY: the heart and the no-asset one are alike', () => {
		const out = html(HandStrip, props);
		expect(out).toContain('aria-label="More ANY on Power"');
		expect(out).toContain('aria-label="Fewer ANY on Power"');
		expect(text(out)).toContain('2 ANY left');
		expect(out).not.toMatch(/wild-card|aria-label="Peer"|no-asset-glyph/);
		expect(text(out)).toContain("ANY you don't end up needing come back to you.");
	});

	it('the + is off when everything free is placed, and the − is off when nothing is', () => {
		const none = html(HandStrip, props);
		expect(none).toMatch(/aria-label="Fewer ANY on Power"[^>]*disabled|disabled[^>]*aria-label="Fewer ANY on Power"/);
		const all = html(HandStrip, { ...props, committed: [placed(4, false), placed(9, true)] });
		expect(all).toMatch(/aria-label="More ANY on Power"[^>]*disabled|disabled[^>]*aria-label="More ANY on Power"/);
		expect(text(all)).toContain('0 ANY left');
	});

	it('a no-asset ANY alone is still a hand to spend from', () => {
		const out = html(HandStrip, { ...props, myCards: [] });
		expect(text(out)).toContain('1 ANY left');
		expect(text(out)).not.toContain('Nothing to spend');
	});

	it('says how many would come back, as a count', () => {
		// Both placed, neither doing work: they come back at resolution.
		const out = html(HandStrip, { ...props, committed: [placed(4, false), placed(9, true)] });
		expect(text(out)).toContain('2 would come back');
		// One of them counts: one would come back.
		const some = html(HandStrip, { ...props, committed: [placed(4, false), placed(9, true)], brightSet: new Set([4]) });
		expect(text(some)).toContain('1 would come back');
		expect(text(html(HandStrip, props))).not.toContain('would come back');
	});

	it('lists what is spent on earlier tracks as code and count, and offers no control when all is spent', () => {
		const out = html(HandStrip, {
			...props,
			committed: [placed(4, false), placed(9, true)],
			activeTrack: 'knowledge',
			resolvedTracks: new Set(['power']),
		});
		expect(text(out)).toContain('Everything you could spend is locked into an earlier track');
		expect(text(out)).toContain('Already spent: POW 2');
		expect(out).not.toContain('aria-label="More ANY');
	});
});

describe('the ranking step says what to do, and says "spend"', () => {
	it('the choosing help says what a claim gives, and that ANY is spent when the rounds end', () => {
		const t = text(html(PrologueHelp, { variant: 'choosing' }));
		expect(t).toContain('Besides its own asset, each tile is linked to two more');
		expect(t).toContain('if another player has held it since an earlier round');
		expect(t).toContain("Your tile's own asset counts toward none, and no tile can take it.");
		expect(t).toContain('You spend your ANY on whichever you like as each comes up.');
		// A heart's peer is a linked asset: taking it takes its ANY. Only ANY with no asset is safe.
		expect(t).toContain("a peer's ANY included; ANY that came with no asset can't be taken.");
		// True for card assets too, which keep room for a take's note during the rounds.
		expect(t).toContain("though an asset that can still be taken keeps room for the taker's note.");
		// Closing's two hard gates.
		expect(t).toContain('your main character needs a name and every asset at least one marginalia.');
	});

	it('the ranking help says only ANY doing work is gone, the rest comes back, and why to hold some back', () => {
		const t = text(html(PrologueHelp, { variant: 'ranking' }));
		expect(t).toContain('Power is settled first, then Knowledge, then Esteem.');
		expect(t).toContain('ANY that does work on one ranking is gone for the next, and the rest comes back to you.');
		expect(t).toContain('you might keep some back if a later ranking matters more to you.');
	});
});

/*
 * The rule for the game's codes (owner, 2026-12-10). POW, KNO, EST and ANY are symbols: in prose they
 * are the styled code (the .track-code span), never plain capitals, and a code takes no "an" and no
 * plural "s": never "ANYs", "ANY's" or "an ANY". A count goes after the code in a label ("ANY 4") and
 * before it in a sentence ("2 ANY"), with no "×". What a player holds and spends is the code itself,
 * so it is never called a rank or a card; "rank" is only a position on a track. This renders the
 * Prologue's copy, text and accessible labels, and fails on the old words.
 */
describe('the Prologue never calls ANY a rank, a card, "an ANY" or "ANYs"', () => {
	const heart = { id: 4, game_id: 1, player_id: 1, card_suit: 'H', card_value: 'K' } as never;
	const slotRank = {
		id: 9,
		game_id: 1,
		player_id: 1,
		round: 1,
		sheet_type: 'titles',
		tile_id: 'x',
		card_suit: 'C',
		card_value: '2',
		committed_track: null,
	} as never;
	const players = [player(1, 'alice'), player(2, 'bob')];
	const handProps = {
		myCards: [heart],
		mySlotAnys: [slotRank],
		committed: [],
		activeTrack: 'power',
		brightSet: new Set<number>(),
		resolvedTracks: new Set<string>(),
		onCommit: () => {},
		onRetract: () => {},
	};
	const standingProps = {
		players,
		cards: [heart, { id: 5, game_id: 1, player_id: 2, card_suit: 'H', card_value: 'Q' } as never],
		claims: [],
		assets: [],
		slotAnys: [slotRank],
		rankings: [],
		committed: [],
		doneFlags: [],
		currentPlayerID: 1,
		initialOpen: true,
	};
	const BANNED = /\ban ANY\b|\bANYs\b|\bANY's\b|\bANY ranks?\b|\bANY cards?\b|rank on ANY|wild|ANY\s*×|×\s*\d/i;

	const screens: Record<string, string> = {
		'the hand': html(HandStrip, handProps),
		'the hand, one placed': html(HandStrip, {
			...handProps,
			committed: [{ player_id: 1, track: 'power', card_id: 4, slot: false }],
		}),
		'the hand, with nothing to spend': html(HandStrip, { ...handProps, myCards: [], mySlotAnys: [] }),
		'the hand, all spent': html(HandStrip, {
			...handProps,
			committed: [
				{ player_id: 1, track: 'power', card_id: 4, slot: false },
				{ player_id: 1, track: 'power', card_id: 9, slot: true },
			],
			activeTrack: 'knowledge',
			resolvedTracks: new Set(['power']),
		}),
		'Your standing, open': html(StandingStrip, standingProps),
		'the help while choosing': html(PrologueHelp, { variant: 'choosing' }),
		'the help on a declare step': html(PrologueHelp, { variant: 'ranking' }),
	};

	for (const [name, out] of Object.entries(screens)) {
		it(`${name}: the words, and the labels read aloud`, () => {
			expect(text(out)).not.toMatch(BANNED);
			expect([...out.matchAll(/aria-label="([^"]*)"/g)].map((m) => m[1]).join(' | ')).not.toMatch(BANNED);
		});
	}

	it('the labels the table draws for ANY say ANY, not a rank or a card', () => {
		const view = read('phases', 'PrologueView.svelte');
		expect(view).toContain('`spend ANY on ${');
		expect(view).not.toMatch(/spend ANY (cards|ranks)/);
	});

	it('the codes in running prose are the styled code, not plain capitals', () => {
		const help = html(PrologueHelp, { variant: 'ranking' });
		expect(help).toMatch(/plus the <span class="track-code[^"]*">ANY<\/span>(<!---->)? they spend on it/);
		const standing = html(StandingStrip, standingProps);
		expect(standing).toMatch(/<span class="track-code[^"]*" aria-hidden="true">ANY<\/span>\s*<span[^>]*>2<\/span>/);
		expect(standing).toMatch(/You have 2 <span class="track-code[^"]*">ANY<\/span> to spend\./);
	});
});

// The owner's wording rules of 2026-12-10 (DECISIONS "Simultaneous Prologue rounds"), read off
// the rendered text, never the source: the unit has no noun, so it is never a rank or a card;
// never "wild"; ANY never takes "an" or a plural; and the tie ladder is not explained.
describe('the help keeps the Prologue wording rules, and says only that ties are broken automatically', () => {
	for (const variant of ['choosing', 'ranking'] as const) {
		it(`the ${variant} body`, () => {
			const out = html(PrologueHelp, { variant });
			const t = text(out);
			expect(t).toContain('Ties are broken automatically.');
			expect(t).not.toMatch(/weight|heav|tie-break|wild|set-aside|order the unranked/i);
			expect(t).not.toMatch(/\branks?\b|\bcards?\b|\ban ANY\b|\bANYs\b|\bANY (rank|card)/i);
			// Every ANY, POW, KNO and EST is a game symbol in the tiles' code styling, never plain capitals.
			const codes = (out.match(/\b(ANY|POW|KNO|EST)\b/g) ?? []).length;
			const styled = (out.match(/class="track-code[^"]*"[^>]*>(ANY|POW|KNO|EST)</g) ?? []).length;
			expect(codes).toBeGreaterThan(0);
			expect(styled).toBe(codes);
		});
	}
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
			view.indexOf("{:else if mode === 'closing'}"),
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

	it('the step labels are the headings the table page draws', () => {
		const view = read('phases', 'PrologueView.svelte');
		for (const label of ["'choose a tile'", '`spend ANY on ${', "'get ready for the Main Event'"]) {
			expect(view).toContain(label);
		}
	});
});
