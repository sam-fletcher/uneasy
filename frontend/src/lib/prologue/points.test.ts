import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import type { PlayerCardRow } from '#lib/api/index.js';
import { slotOutcome, type SheetTrackProfile, type SlotOutcome } from './choosing';
import {
	boardNumber,
	dummyRanksForCount,
	lateness,
	openRanksForCount,
	OWN_ASSET_POINTS,
	pointsFactsOf,
	rankTracks,
	sealedPeers,
	sheetOwnCode,
	sheetOwnSuit,
	slotPoints,
	TAKEN_FROM_POINTS,
	slotTrackWord,
	tieGroups,
	trackPoints,
	type PointsFacts,
} from './points';
import { tieLine } from './tieLine';

// The case table is shared with the server's copy of the points rule (a Go test reads the same
// file), so the client and the server cannot drift apart: change a case there and both suites see
// it. Each case gives the card, what the slot does, the card's row, the viewer, the round and the
// player count; a card with no holder_id is one nobody holds.
describe('slotPoints (the case table shared with the server)', () => {
	const cases: {
		name: string;
		suit: PlayerCardRow['card_suit'];
		value: string;
		outcome: SlotOutcome;
		holder_id: number | null;
		moved_round: number | null;
		viewer_id: number | null;
		round: number;
		players: number;
		want: number;
	}[] = JSON.parse(
		readFileSync(new URL('../../../../game/testdata/prologue_slot_points_cases.json', import.meta.url), 'utf8'),
	);

	const held = (c: (typeof cases)[number]): PlayerCardRow | undefined =>
		c.holder_id == null
			? undefined
			: {
					id: 1,
					game_id: 1,
					player_id: c.holder_id,
					card_suit: c.suit,
					card_value: c.value,
					moved_round: c.moved_round,
				};

	// An empty table would pass every case below, so it fails here instead.
	it('has cases', () => expect(cases.length).toBeGreaterThan(0));
	// The Go mirror decodes the same file with DisallowUnknownFields, so a case with a key it
	// doesn't know must fail here too, rather than be read on one side only.
	const KEYS = [
		'holder_id',
		'moved_round',
		'name',
		'outcome',
		'players',
		'round',
		'suit',
		'value',
		'viewer_id',
		'want',
	];
	for (const c of cases) {
		it(`${c.name}: has exactly the keys the mirror reads`, () => expect(Object.keys(c).sort()).toEqual(KEYS));
	}

	// A case's outcome must be what the slot rule says for its inputs, so the table cannot carry a
	// state the picker would never show (choosing.ts, slotOutcome).
	for (const c of cases) {
		it(`${c.name}: the outcome is the slot rule's`, () =>
			expect(slotOutcome(held(c), c.viewer_id, c.round)).toBe(c.outcome));
	}

	for (const c of cases) {
		it(c.name, () =>
			expect(
				slotPoints({
					suit: c.suit,
					value: c.value,
					outcome: c.outcome,
					held: held(c),
					viewerID: c.viewer_id,
					round: c.round,
					players: c.players,
				}),
			).toBe(c.want),
		);
	}
});

describe('slotPoints on a face the deck does not have', () => {
	// It is called from a template, so a throw would blank the Prologue over one card.
	it('gives no number, rather than throwing', () => {
		const args = {
			suit: 'C',
			value: 'Z',
			outcome: 'make' as const,
			held: undefined,
			viewerID: 1,
			round: 1,
			players: 3,
		};
		expect(slotPoints(args)).toBeNull();
		expect(slotPoints({ ...args, suit: 'H' })).toBeNull();
	});
});

describe('slotTrackWord', () => {
	it("names the card asset's own track in capitals", () => {
		expect(slotTrackWord('C', 'make')).toBe('POWER');
		expect(slotTrackWord('D', 'take')).toBe('KNOWLEDGE');
		expect(slotTrackWord('S', 'take')).toBe('ESTEEM');
	});

	it('says ANY TRACK for a peer, the track its holder will pick', () => {
		expect(slotTrackWord('H', 'make')).toBe('ANY TRACK');
		expect(slotTrackWord('H', 'take')).toBe('ANY TRACK');
	});

	it('says ALL TRACKS for a slot with no asset, whatever the suit', () => {
		expect(slotTrackWord('C', 'any')).toBe('ALL TRACKS');
		expect(slotTrackWord('H', 'any')).toBe('ALL TRACKS');
	});
});

describe("a category's own asset (the +7 in its header)", () => {
	const profile = (missing: SheetTrackProfile['missing']): SheetTrackProfile => ({
		tracks: (['C', 'D', 'S'] as const).filter((s) => !missing.includes(s)),
		missing,
		wild: true,
	});

	it('is 7', () => expect(OWN_ASSET_POINTS).toBe(7));

	it('feeds the one track the category leaves out', () => {
		expect(sheetOwnSuit(profile(['S']))).toBe('S');
		expect(sheetOwnCode(profile(['S']))).toBe('EST');
		expect(sheetOwnCode(profile(['C']))).toBe('POW');
		expect(sheetOwnCode(profile(['D']))).toBe('KNO');
	});

	it('is none when the profile does not leave exactly one track out', () => {
		expect(sheetOwnSuit(profile([]))).toBeNull();
		expect(sheetOwnSuit(profile(['C', 'D']))).toBeNull();
		expect(sheetOwnCode(profile([]))).toBe('');
	});
});

// ── The totals and the order, over the table the server's copy reads too ─────

describe('trackPoints and rankTracks (the totals table shared with the server)', () => {
	const cases: (PointsFacts & {
		name: string;
		round_end?: boolean;
		want_points: { player_id: number; power: number; knowledge: number; esteem: number }[];
		want_rank: Record<string, number[]>;
	})[] = JSON.parse(
		readFileSync(new URL('../../../../game/testdata/prologue_points_cases.json', import.meta.url), 'utf8'),
	);

	// An empty table would pass every case below, so it fails here instead.
	it('has cases', () => expect(cases.length).toBeGreaterThan(0));
	// The Go mirror decodes the same file with DisallowUnknownFields: a key one side doesn't read must
	// fail here too. `round_end` is the one optional key.
	const KEYS = [
		'assets',
		'cards',
		'claims',
		'name',
		'no_asset_slots',
		'open_round',
		'players',
		'takes',
		'want_points',
		'want_rank',
	];
	for (const c of cases) {
		it(`${c.name}: has exactly the keys the mirror reads`, () =>
			expect(
				Object.keys(c)
					.filter((k) => k !== 'round_end')
					.sort(),
			).toEqual(KEYS));
	}

	// The owner's reason for replacing the cost per asset (RULINGS, 2026-12-11): at a round's end the new
	// numbers are the old ones plus 5 for each of a player's three assets per claim, the same for
	// everyone, so every standing is unchanged. The old rule is rebuilt from the same facts: a no-asset
	// slot scored 5 less (11 and 3), no take scored, and every asset held cost 5 on every track.
	for (const c of cases.filter((k) => k.round_end)) {
		it(`${c.name}: the new numbers are the old rule's plus 15 per claim, for everyone`, () => {
			const now = trackPoints(c);
			const old = trackPoints({
				...c,
				takes: [],
				no_asset_slots: c.no_asset_slots.map((s) => ({ ...s, points: s.points - 5 })),
			});
			const claimsOf = (id: number) => c.claims.filter((k) => k.player_id === id).length;
			for (const id of c.players) {
				expect(claimsOf(id), 'a round’s end: every player has made the same number of claims').toBe(
					claimsOf(c.players[0]),
				);
				const held = c.assets.filter((a) => a.owner_id === id).length;
				const none = c.no_asset_slots.filter((s) => s.player_id === id).length;
				const takenFrom = c.takes.filter((t) => t.from_player_id === id).length;
				expect(held, `player ${id} holds three assets per claim less the ones lost`).toBe(
					3 * claimsOf(id) - none - takenFrom,
				);
				for (const t of ['power', 'knowledge', 'esteem'] as const) {
					expect(now.get(id)?.[t], `player ${id} on ${t}`).toBe(
						(old.get(id)?.[t] ?? NaN) - 5 * held + 15 * claimsOf(id),
					);
				}
			}
		});
	}

	for (const c of cases) {
		it(`${c.name}: the points`, () => {
			const got = trackPoints(c);
			expect(c.want_points).toHaveLength(c.players.length);
			for (const w of c.want_points) {
				expect(got.get(w.player_id), `player ${w.player_id}`).toEqual({
					power: w.power,
					knowledge: w.knowledge,
					esteem: w.esteem,
				});
			}
		});
		it(`${c.name}: the order`, () => expect(rankTracks(c)).toEqual(c.want_rank));
	}
});

describe('lateness', () => {
	it.each([
		[2, [0, 10]],
		[3, [0, 5, 10]],
		[4, [0, 3, 6, 10]],
		[5, [0, 2, 5, 7, 10]],
	])('at %i players a claim made after k others pays %j, rounded down, the last one the full 10', (n, want) => {
		expect(Array.from({ length: n }, (_, k) => lateness(k, n))).toEqual(want);
	});
});

describe('pointsFactsOf', () => {
	const card = (over: Partial<PlayerCardRow>): PlayerCardRow => ({
		id: 1,
		game_id: 1,
		player_id: 1,
		card_suit: 'H',
		card_value: 'K',
		...over,
	});
	const base = {
		players: [{ id: 1 }, { id: 2 }],
		slotAnys: [],
		takes: [],
		assets: [],
		claims: [],
	};

	it('reads round 0 (the choosing is over) as closed, so every peer counts', () => {
		const f = pointsFactsOf({ ...base, cards: [card({ peer_track: 'esteem', moved_round: 3 })], round: 0 });
		expect(trackPoints(f).get(1)?.esteem).toBe(94);
		const open = pointsFactsOf({ ...base, cards: [card({ peer_track: 'esteem', moved_round: 3 })], round: 3 });
		expect(trackPoints(open).get(1)?.esteem).toBe(0);
	});

	it('leaves out the main character and a destroyed asset from the tile assets it counts', () => {
		const a = (over: object) => ({
			owner_id: 1,
			asset_type: 'holding',
			is_main_character: false,
			is_destroyed: false,
			linked_card_suit: null,
			...over,
		});
		const f = pointsFactsOf({
			...base,
			cards: [],
			round: 1,
			assets: [a({}), a({ is_main_character: true }), a({ is_destroyed: true })] as never,
		});
		// One holding: its own +7 on Power, and holding it costs nothing.
		expect(trackPoints(f).get(1)).toEqual({ power: 7, knowledge: 0, esteem: 0 });
	});

	it('takes the order claims were made from their ids, whatever order they arrive in', () => {
		const claim = (id: number, player_id: number) =>
			({ id, player_id, turn_number: 1, sheet_type: 'titles', tile_id: 't' }) as never;
		const f = pointsFactsOf({ ...base, cards: [], round: 1, claims: [claim(9, 2), claim(4, 1)] });
		expect(f.claims.map((c) => c.player_id)).toEqual([1, 2]);
	});

	it('scores 5 on every track to the player each take was from, one per take', () => {
		const f = pointsFactsOf({
			...base,
			cards: [],
			round: 1,
			takes: [
				{ id: 1, game_id: 1, from_player_id: 2, taker_id: 1 },
				{ id: 2, game_id: 1, from_player_id: 1, taker_id: 2 },
				{ id: 3, game_id: 1, from_player_id: 2, taker_id: 1 },
			],
		});
		expect(TAKEN_FROM_POINTS).toBe(5);
		expect(trackPoints(f).get(1)).toEqual({ power: 5, knowledge: 5, esteem: 5 });
		expect(trackPoints(f).get(2)).toEqual({ power: 10, knowledge: 10, esteem: 10 });
	});

	it('scores a no-asset slot recorded before scores were kept as nothing, as the server does', () => {
		const f = pointsFactsOf({
			...base,
			cards: [],
			round: 1,
			slotAnys: [{ id: 1, player_id: 1, claim_id: 1, rank: 2, track: null, points: null } as never],
		});
		expect(trackPoints(f).get(1)).toEqual({ power: 0, knowledge: 0, esteem: 0 });
	});
});

describe('sealedPeers', () => {
	const heart = (over: Partial<PlayerCardRow>): PlayerCardRow => ({
		id: 1,
		game_id: 1,
		player_id: 1,
		card_suit: 'H',
		card_value: 'K',
		moved_round: 2,
		...over,
	});

	it('lists only the hearts gained in the open round, with the face they will score', () => {
		const got = sealedPeers(
			[
				heart({ id: 1 }),
				heart({ id: 2, moved_round: 1 }),
				heart({ id: 3, card_suit: 'C' }),
				heart({ id: 4, card_value: 'J' }),
			],
			2,
			3,
		);
		expect(got.map((p) => [p.card_id, p.points])).toEqual([
			[1, 94],
			[4, 92],
		]);
	});

	it("keeps another player's track unknown, and a held one", () => {
		const got = sealedPeers([heart({ id: 1, peer_track: 'power' }), heart({ id: 2, player_id: 2 })], 2, 3);
		expect(got.map((p) => p.track)).toEqual(['power', null]);
	});

	it('a round-3 take at two players will score nothing, and at three still its face', () => {
		const take = heart({ moved_round: 3, moved_by_take: true });
		expect(sealedPeers([take], 3, 2)[0].points).toBe(0);
		expect(sealedPeers([take], 3, 3)[0].points).toBe(94);
	});

	it('has nothing to seal once the choosing is over', () => {
		expect(sealedPeers([heart({ moved_round: 3 })], 0, 3)).toEqual([]);
	});
});

describe('tieGroups and tieLine', () => {
	const pts: Record<string, number> = { '1:power': 76, '2:power': 76, '3:power': 0 };
	const pointsOf = (id: number, t: string) => pts[`${id}:${t}`] ?? 0;
	const names: Record<number, string> = { 1: 'alice', 2: 'bob', 3: 'carol', 4: 'dave' };
	const nameOf = (id: number) => names[id];

	it('groups neighbours with the same points, in the order they rank', () => {
		const groups = tieGroups({ power: [1, 2, 3], knowledge: [], esteem: [] }, pointsOf);
		expect(groups).toEqual([{ track: 'power', players: [1, 2], points: 76 }]);
	});

	it('finds no group when nobody is level', () => {
		expect(tieGroups({ power: [1, 3], knowledge: [], esteem: [] }, pointsOf)).toEqual([]);
	});

	it('says who finished claiming first for two players', () => {
		expect(tieLine({ track: 'power', players: [1, 2], points: 76 }, nameOf, 'Power')).toBe(
			'alice and bob are level on Power at 176: alice finished claiming first, so ranks higher.',
		);
	});

	it('lists three or more and says they rank in the order they finished', () => {
		expect(tieLine({ track: 'power', players: [1, 2, 4], points: 0 }, nameOf, 'Power')).toBe(
			'alice, bob and dave are level on Power at 100: they rank in the order they finished claiming.',
		);
	});

	it('draws the board number on the display base of 100', () => {
		expect(boardNumber(-8)).toBe(92);
		expect(boardNumber(76)).toBe(176);
	});
});

describe('the table page refetches the revealed tracks when a round ends', () => {
	// A component test can only render, so the wiring is pinned in the source: the cards read is the
	// only place another player's revealed track arrives, and the server broadcasts nothing for it.
	const SRC = readFileSync(new URL('../components/phases/PrologueView.svelte', import.meta.url), 'utf8');
	it('has an effect that reloads when roundState.round changes', () => {
		expect(SRC).toMatch(/\$effect\(\(\) => \{[^}]*roundState\.round[\s\S]{0,400}reload\(\)/);
	});
});

describe('dummyRanksForCount and openRanksForCount (the table shared with the server)', () => {
	const cases: { players: number; dummies: number[]; open: number[] }[] = JSON.parse(
		readFileSync(new URL('../../../../game/testdata/prologue_dummy_ranks_cases.json', import.meta.url), 'utf8'),
	);
	it('has cases', () => expect(cases.length).toBeGreaterThan(0));
	for (const c of cases) {
		it(`${c.players} players`, () => {
			expect(Object.keys(c).sort()).toEqual(['dummies', 'open', 'players']);
			expect(dummyRanksForCount(c.players)).toEqual(c.dummies);
			expect(openRanksForCount(c.players)).toEqual(c.open);
		});
	}
});

describe('a card the deck lacks', () => {
	// The live board is derived inside the view, so one odd row must not throw and take the screen down.
	it('scores nothing, as on the server, instead of throwing', () => {
		const f: PointsFacts = {
			players: [1],
			cards: [
				{ player_id: 1, suit: 'C', value: '7', peer_track: '', moved_round: 1, moved_by_take: false },
				{ player_id: 1, suit: 'H', value: '7', peer_track: 'power', moved_round: 1, moved_by_take: false },
			],
			no_asset_slots: [],
			takes: [],
			assets: [],
			claims: [],
			open_round: 4,
		};
		expect(trackPoints(f).get(1)).toEqual({ power: 0, knowledge: 0, esteem: 0 });
		expect(() => rankTracks(f)).not.toThrow();
	});

	it('is left out of the sealed peers', () => {
		const odd = { id: 1, game_id: 1, player_id: 1, card_suit: 'H', card_value: '7', moved_round: 2 } as PlayerCardRow;
		expect(sealedPeers([odd], 2, 3)).toEqual([]);
	});
});

describe('two ties on one track', () => {
	it('gives one group each, in the order they rank', () => {
		const pts: Record<number, number> = { 1: 16, 2: 16, 3: 8, 4: 8 };
		const groups = tieGroups({ power: [1, 2, 3, 4], knowledge: [], esteem: [] }, (id) => pts[id]);
		expect(groups).toEqual([
			{ track: 'power', players: [1, 2], points: 16 },
			{ track: 'power', players: [3, 4], points: 8 },
		]);
	});
});

describe('the board draws what points.ts decides', () => {
	const read = (...p: string[]) => readFileSync(new URL(`../components/${p.join('/')}`, import.meta.url), 'utf8');
	it('keys a tie line by track and players, since a track can have two (a duplicate key crashes the board)', () => {
		expect(read('phases', 'prologue', 'TrackBoard.svelte')).toMatch(
			/\{#each ties as g \(`\$\{g\.track\}:\$\{g\.players\.join\(','\)\}`\)\}/,
		);
	});
	it('keeps a dot dark when the row is open as the round ends', () => {
		expect(read('phases', 'prologue', 'StandingStrip.svelte')).toMatch(/!untrack\(\(\) => boardOpen\)/);
	});
	it('merges a rejected read’s revealed tracks into the held cards', () => {
		expect(read('phases', 'PrologueView.svelte')).toMatch(
			/\} else \{[^}]*cards = mergeRevealedTracks\(cards, c\.cards\)/,
		);
	});
});
