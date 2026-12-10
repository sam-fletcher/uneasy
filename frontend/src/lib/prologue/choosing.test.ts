import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { PrologueSheet, PrologueClaim, PrologueTrack, PlayerCardRow, Asset, Player } from '#lib/api/index.js';
import {
	cardHoldStates,
	cardHolders,
	cardWeight,
	codeForTrack,
	labelForTrack,
	slotOutcome,
	expectedOutcomes,
	ANY_CODE,
	sheetTrackProfile,
	spentByCategory,
	stealPreview,
	takenAsset,
	trackLabel,
	trackCode,
	assetTypeLabel,
	assetTypeFor,
	isLawTile,
	MAX_CARD_WEIGHT,
	SUIT_MEANINGS,
} from './choosing';
import { cardRank } from './refund';

function sheet(
	type: PrologueSheet['type'],
	names: string[],
	cards: PrologueSheet['choices'][number]['cards'] = [
		{ suit: 'H', value: 'A' },
		{ suit: 'D', value: 'K' },
	],
): PrologueSheet {
	return {
		type,
		display_name: type,
		choice_asset_type: 'Holding',
		choices: names.map((name) => ({ name, id: name.toLowerCase(), description: '', cards })),
	};
}

function claim(sheet_type: PrologueSheet['type'], tile_id: string, player_id = 1): PrologueClaim {
	return { sheet_type, tile_id: tile_id.toLowerCase(), player_id, turn_number: 1 };
}

describe('spentByCategory', () => {
	it('has nothing spent before the viewer claims anything', () => {
		const s = spentByCategory([], 1);
		expect(s.total).toBe(0);
		expect(s.bySheet.size).toBe(0);
	});

	it('ignores other players’ claims', () => {
		const claims = [claim('titles', 'A', 2), claim('titles', 'B', 3)];
		expect(spentByCategory(claims, 1).total).toBe(0);
	});

	// The misread this replaces: three panels each showing "12 open" read as a
	// checklist, one pick per category. Three pips on one sheet is a legal
	// character ("if you want three titles, take three titles").
	it('lets all three land on one category', () => {
		const claims = [claim('titles', 'A'), claim('titles', 'B'), claim('titles', 'C')];
		const s = spentByCategory(claims, 1);
		expect(s.total).toBe(3);
		expect(s.bySheet.get('titles')).toBe(3);
		expect(s.bySheet.has('hailing_from')).toBe(false);
	});

	it('splits across categories and always adds back to the total', () => {
		const claims = [claim('titles', 'A'), claim('laws_rumors', 'B'), claim('titles', 'C', 2)];
		const s = spentByCategory(claims, 1);
		expect(s.bySheet.get('titles')).toBe(1);
		expect(s.bySheet.get('laws_rumors')).toBe(1);
		expect([...s.bySheet.values()].reduce((a, b) => a + b, 0)).toBe(s.total);
	});

	// A spectator holds no choices at all, so neither home draws a pip.
	it('is empty with no viewer', () => {
		const s = spentByCategory([claim('titles', 'A')], null);
		expect(s.total).toBe(0);
		expect(s.bySheet.size).toBe(0);
	});
});

// The cases below are mirrored in game/prologue_slots_test.go (TestClaimSlotOutcome): the
// picker and the server must agree on every slot. This table has one more case than the Go one,
// a card whose moved_round is null, which Go reads as round 0 (an earlier round). If you add a
// case, add it there too.
describe('slotOutcome', () => {
	const ME = 1;
	const OTHER = 2;
	const row = (player_id: number, moved_round?: number | null): PlayerCardRow => ({
		id: 1,
		game_id: 1,
		player_id,
		card_suit: 'C',
		card_value: 'K',
		moved_round,
	});
	const cases: [string, PlayerCardRow | undefined, number, string][] = [
		['nobody holds it: make', undefined, 1, 'make'],
		['nobody holds it, in round 3: make', undefined, 3, 'make'],
		['another holds it from an earlier round: take', row(OTHER, 1), 2, 'take'],
		['another holds it from two rounds back: take', row(OTHER, 1), 3, 'take'],
		['another holds it, no round recorded (a parked game): take', row(OTHER), 2, 'take'],
		['another holds it, a null round (the column is empty): take', row(OTHER, null), 2, 'take'],
		['another holds it, made this round: ANY', row(OTHER, 2), 2, 'any'],
		['another holds it, taken this round: ANY', row(OTHER, 3), 3, 'any'],
		['I hold it from an earlier round: ANY', row(ME, 1), 2, 'any'],
		['I hold it, made this round: ANY', row(ME, 1), 1, 'any'],
		['I hold it, no round recorded: ANY', row(ME), 2, 'any'],
	];
	for (const [name, held, round, want] of cases) {
		it(name, () => expect(slotOutcome(held, ME, round)).toBe(want));
	}

	// A spectator (or a not-yet-resolved viewer) owns nothing, so every held card that has not
	// moved this round is somebody else's to take.
	it('with no viewer, a held card is a take unless it moved this round', () => {
		expect(slotOutcome(row(OTHER, 1), null, 2)).toBe('take');
		expect(slotOutcome(row(OTHER, 2), null, 2)).toBe('any');
	});
});

describe('cardHoldStates', () => {
	const cards: PlayerCardRow[] = [
		{ id: 1, game_id: 1, player_id: 1, card_suit: 'H', card_value: 'A', moved_round: 1 },
		{ id: 2, game_id: 1, player_id: 2, card_suit: 'S', card_value: 'Q', moved_round: 1 },
		{ id: 3, game_id: 1, player_id: 1, card_suit: 'D', card_value: 'K', moved_round: 2 },
	];

	it('is empty with no cards', () => {
		expect(cardHoldStates([], 1, 1).size).toBe(0);
	});

	it("marks the viewer's own cards ANY and another's take, once the round has moved on", () => {
		const states = cardHoldStates(cards, 1, 2);
		expect(states.get('H::A')).toBe('any');
		expect(states.get('D::K')).toBe('any');
		expect(states.get('S::Q')).toBe('take');
	});

	it('flips with the viewer', () => {
		const states = cardHoldStates(cards, 2, 2);
		expect(states.get('S::Q')).toBe('any');
		expect(states.get('H::A')).toBe('take');
	});

	it('turns a card made this round into an ANY for everyone, and back into a take next round', () => {
		expect(cardHoldStates(cards, 2, 2).get('D::K')).toBe('any'); // moved in round 2
		expect(cardHoldStates(cards, 2, 3).get('D::K')).toBe('take');
	});

	it('omits unheld cards entirely, so callers default them to make', () => {
		expect(cardHoldStates(cards, 1, 1).has('C::2')).toBe(false);
	});
});

describe('expectedOutcomes', () => {
	const cards: PlayerCardRow[] = [{ id: 1, game_id: 1, player_id: 2, card_suit: 'S', card_value: 'Q', moved_round: 1 }];
	const choice = {
		cards: [
			{ suit: 'S', value: 'Q' },
			{ suit: 'C', value: 'K' },
		],
	} as PrologueSheet['choices'][number];

	it('lists one outcome per card of the tile, in the tile order', () => {
		expect(expectedOutcomes(choice, cards, 1, 2)).toEqual([
			{ suit: 'S', value: 'Q', outcome: 'take' },
			{ suit: 'C', value: 'K', outcome: 'make' },
		]);
	});

	it('is what the cards say for the same viewer and round', () => {
		const states = cardHoldStates(cards, 1, 2);
		for (const o of expectedOutcomes(choice, cards, 1, 2)) {
			expect(o.outcome).toBe(states.get(`${o.suit}::${o.value}`) ?? 'make');
		}
	});
});

describe('ANY_CODE', () => {
	// A heart's own slot reads the same word, but it is a different thing (a Peer is made), and the
	// two are separate constants so that changing one never changes the other.
	it('is the word ANY', () => {
		expect(ANY_CODE).toBe('ANY');
	});
});

describe('sheetTrackProfile', () => {
	it('reports the tracks a sheet feeds, in track order', () => {
		const s = sheet(
			'titles',
			['A', 'B'],
			[
				{ suit: 'D', value: 'K' },
				{ suit: 'C', value: 'A' },
			],
		);
		expect(sheetTrackProfile(s).tracks).toEqual(['C', 'D']);
	});

	// The headline fact this helper exists for: every real sheet has a hole.
	it('reports the ranked suit no box on the sheet supplies', () => {
		const s = sheet(
			'titles',
			['A'],
			[
				{ suit: 'C', value: 'K' },
				{ suit: 'D', value: 'K' },
			],
		);
		expect(sheetTrackProfile(s).missing).toEqual(['S']);
	});

	it('flags a wild heart separately from the ranked tracks', () => {
		const withHeart = sheet(
			'laws_rumors',
			['A'],
			[
				{ suit: 'H', value: 'A' },
				{ suit: 'S', value: '2' },
			],
		);
		expect(sheetTrackProfile(withHeart).wild).toBe(true);
		expect(sheetTrackProfile(withHeart).tracks).toEqual(['S']);

		const noHeart = sheet(
			'titles',
			['A'],
			[
				{ suit: 'C', value: 'K' },
				{ suit: 'D', value: 'K' },
			],
		);
		expect(sheetTrackProfile(noHeart).wild).toBe(false);
	});

	it('unions across every box on the sheet, not just the first', () => {
		const s: PrologueSheet = {
			type: 'hailing_from',
			display_name: 'Hailing From',
			choice_asset_type: 'Holding',
			choices: [
				{
					name: 'A',
					id: 'a',
					description: '',
					cards: [
						{ suit: 'S', value: '2' },
						{ suit: 'S', value: '3' },
					],
				},
				{
					name: 'B',
					id: 'b',
					description: '',
					cards: [
						{ suit: 'D', value: '4' },
						{ suit: 'H', value: '5' },
					],
				},
			],
		};
		const p = sheetTrackProfile(s);
		expect(p.tracks).toEqual(['D', 'S']);
		expect(p.missing).toEqual(['C']);
		expect(p.wild).toBe(true);
	});
});

describe('suit meaning labels', () => {
	it('maps ranked suits to their track', () => {
		expect(trackLabel('C')).toBe('Power');
		expect(trackLabel('D')).toBe('Knowledge');
		expect(trackLabel('S')).toBe('Esteem');
	});

	// Hearts are declared as a suit during the hearts step; on their own they
	// rank nothing, so there is no track to name.
	it('gives the wild heart no track', () => {
		expect(trackLabel('H')).toBe('');
	});

	it('maps suits to the asset type they make, lowercased for running text', () => {
		expect(assetTypeLabel('C')).toBe('holding');
		expect(assetTypeLabel('D')).toBe('resource');
		expect(assetTypeLabel('S')).toBe('artifact');
		expect(assetTypeLabel('H')).toBe('peer');
		expect(assetTypeLabel('?')).toBe('asset');
	});

	// The codes replace the suits on screen (Round 2, decision 1), so every
	// suit needs one — including the heart, which gets a word inside the same
	// pattern rather than a glyph outside it.
	it('maps every suit to a three-letter track code', () => {
		expect(trackCode('C')).toBe('POW');
		expect(trackCode('D')).toBe('KNO');
		expect(trackCode('S')).toBe('EST');
		expect(trackCode('H')).toBe('ANY');
		expect(trackCode('?')).toBe('');
	});

	it('starts each ranked code with the first letters of its own track', () => {
		for (const suit of ['C', 'D', 'S']) {
			expect(trackLabel(suit).toUpperCase().startsWith(trackCode(suit))).toBe(true);
		}
	});

	// The declare step addresses the same table by track rather than by suit —
	// it holds a step name, not a card. The two lookups have to land on the
	// same row or a locked ANY card would name a different track than the
	// board column it was spent on.
	it('maps every track to the same code its suit gets', () => {
		expect(codeForTrack('power')).toBe(trackCode('C'));
		expect(codeForTrack('knowledge')).toBe(trackCode('D'));
		expect(codeForTrack('esteem')).toBe(trackCode('S'));
	});

	it('maps every track to its title-case name', () => {
		expect(labelForTrack('power')).toBe('Power');
		expect(labelForTrack('knowledge')).toBe('Knowledge');
		expect(labelForTrack('esteem')).toBe('Esteem');
	});

	// The lookup lowercases SUIT_MEANINGS' title-case `track` to match the
	// API's lowercase PrologueTrack. Guard the join itself: retitle a row and
	// both helpers would silently return '' rather than failing loudly.
	it('resolves every ranked row from its own track name', () => {
		for (const m of SUIT_MEANINGS) {
			if (!m.track) continue;
			const track = m.track.toLowerCase() as PrologueTrack;
			expect(codeForTrack(track)).toBe(m.code);
			expect(labelForTrack(track)).toBe(m.track);
		}
	});

	it('maps suits to the icon/API asset-type union', () => {
		expect(assetTypeFor('C')).toBe('holding');
		expect(assetTypeFor('D')).toBe('resource');
		expect(assetTypeFor('S')).toBe('artifact');
		expect(assetTypeFor('H')).toBe('peer');
	});

	// assetTypeFor casts SUIT_MEANINGS' prose label into the union rather than
	// keeping a second table that could drift from it. This is what makes the
	// cast honest: rename a row's assetType to something AssetTypeIcon can't
	// draw and the guard fails here, not silently as a resource icon on screen.
	it('keeps every prose asset type inside the union the icon can draw', () => {
		const union = ['peer', 'holding', 'artifact', 'resource'];
		for (const m of SUIT_MEANINGS) {
			expect(union).toContain(m.assetType.toLowerCase());
			expect(assetTypeFor(m.suit)).toBe(m.assetType.toLowerCase());
		}
	});
});

describe('cardWeight', () => {
	it('lands the prologue deck on 1–4 with no gaps', () => {
		expect(cardWeight('J')).toBe(1);
		expect(cardWeight('Q')).toBe(2);
		expect(cardWeight('K')).toBe(3);
		expect(cardWeight('A')).toBe(4);
	});

	// The number exists to explain a tie-break, so it must agree with the
	// ordering that actually breaks ties (refund.ts's cardRank, mirroring
	// game/prologue_refund.go). Heavier card ⇒ heavier weight, always.
	it('orders the same way the tie-break does', () => {
		const deck = ['J', 'Q', 'K', 'A'];
		for (const a of deck) {
			for (const b of deck) {
				expect(cardWeight(a) > cardWeight(b)).toBe(cardRank(a) > cardRank(b));
			}
		}
	});

	// Card.Value is documented as accepting "A","2"–"10","J","Q","K" in
	// general even though the prologue sheets only ever use the four faces.
	// Degrade to the bottom segment; never throw, and never draw a meter with
	// zero or five segments lit.
	it('degrades rather than throwing on values the prologue never deals', () => {
		for (const v of ['10', '2', '7', '', 'joker', 'K ']) {
			expect(cardWeight(v)).toBeGreaterThanOrEqual(1);
			expect(cardWeight(v)).toBeLessThanOrEqual(MAX_CARD_WEIGHT);
		}
	});

	/*
	 * The guard the plan asks for (Round 2, §2b): every value in the *real*
	 * sheet data has to land inside 1–MAX_CARD_WEIGHT, distinctly. The data
	 * is Go constants (there is no TS copy — the sheets arrive over the API),
	 * so the test reads the source of truth directly. If a "10" or a "2" ever
	 * enters a card pair, the meter silently stops distinguishing it from a
	 * jack, and this fails first.
	 */
	it('covers every value in the real sheet data', () => {
		const goSrc = join(__dirname, '..', '..', '..', '..', 'game', 'prologue_sheets.go');
		const src = readFileSync(goSrc, 'utf8');
		const values = [...src.matchAll(/\{Suit[A-Za-z]+,\s*"([^"]+)"\}/g)].map((m) => m[1]);

		// 36 boxes × 2 cards. A regex that matched nothing would otherwise
		// make this whole test a no-op.
		expect(values.length).toBe(72);

		const seen = new Set(values);
		for (const v of seen) {
			expect(cardRank(v), `unknown card value ${v}`).toBeGreaterThan(10);
			expect(cardWeight(v)).toBeGreaterThanOrEqual(1);
			expect(cardWeight(v)).toBeLessThanOrEqual(MAX_CARD_WEIGHT);
		}
		expect(new Set([...seen].map(cardWeight)).size).toBe(seen.size);
	});
});

describe('cardHolders', () => {
	const cards: PlayerCardRow[] = [
		{ id: 1, game_id: 1, player_id: 1, card_suit: 'H', card_value: 'A' },
		{ id: 2, game_id: 1, player_id: 2, card_suit: 'S', card_value: 'Q' },
	];

	it('keys holders the same way cardHoldStates keys states', () => {
		const holders = cardHolders(cards);
		const states = cardHoldStates(cards, 1, 1);
		expect([...holders.keys()].sort()).toEqual([...states.keys()].sort());
		expect(holders.get('S::Q')).toBe(2);
	});

	// Absent, not null: an unheld card has no corner dot at all, because
	// claiming it makes a new asset rather than taking one.
	it('omits cards nobody holds', () => {
		expect(cardHolders(cards).has('C::K')).toBe(false);
		expect(cardHolders([]).size).toBe(0);
	});
});

describe('stealPreview', () => {
	function player(id: number, name: string): Player {
		return {
			id,
			game_id: 1,
			account_id: id,
			display_name: name,
			joined_at: '2026-01-01T00:00:00Z',
			is_facilitator: false,
			token_color: null,
			seat_order: null,
		};
	}

	function asset(overrides: Partial<Asset> = {}): Asset {
		return {
			id: 1,
			name: 'Blood of Kings',
			linked_card_suit: null,
			linked_card_value: null,
			is_destroyed: false,
			...overrides,
		} as Asset;
	}

	const players = [player(1, 'alice'), player(2, 'carol')];

	it('returns null for a fresh card nobody holds', () => {
		const cards: PlayerCardRow[] = [];
		expect(stealPreview('H', 'K', cards, [], players)).toBeNull();
	});

	it('resolves the owner and the linked asset for a held card', () => {
		const cards: PlayerCardRow[] = [{ id: 1, game_id: 1, player_id: 2, card_suit: 'H', card_value: 'K' }];
		const assets = [asset({ linked_card_suit: 'H', linked_card_value: 'K' })];
		expect(stealPreview('H', 'K', cards, assets, players)).toEqual({
			ownerID: 2,
			ownerName: 'carol',
			assetName: 'Blood of Kings',
		});
	});

	it('falls back to owner-only wording when the linked asset is destroyed', () => {
		const cards: PlayerCardRow[] = [{ id: 1, game_id: 1, player_id: 2, card_suit: 'H', card_value: 'K' }];
		const assets = [asset({ linked_card_suit: 'H', linked_card_value: 'K', is_destroyed: true })];
		expect(stealPreview('H', 'K', cards, assets, players)).toEqual({
			ownerID: 2,
			ownerName: 'carol',
			assetName: null,
		});
	});

	// Card pairs repeat across tiles, so a card the viewer already holds shows
	// up on tiles that are still open. Callers key off ownerID to avoid
	// offering a take from yourself.
	it('reports the viewer as the owner for a card they already hold', () => {
		const cards: PlayerCardRow[] = [{ id: 1, game_id: 1, player_id: 1, card_suit: 'H', card_value: 'K' }];
		const assets = [asset({ linked_card_suit: 'H', linked_card_value: 'K' })];
		expect(stealPreview('H', 'K', cards, assets, players)).toEqual({
			ownerID: 1,
			ownerName: 'alice',
			assetName: 'Blood of Kings',
		});
	});

	it('falls back to owner-only wording when no matching asset exists at all', () => {
		const cards: PlayerCardRow[] = [{ id: 1, game_id: 1, player_id: 2, card_suit: 'H', card_value: 'K' }];
		expect(stealPreview('H', 'K', cards, [], players)).toEqual({
			ownerID: 2,
			ownerName: 'carol',
			assetName: null,
		});
	});
});

describe('isLawTile', () => {
	// The server's sheet says which Laws & Rumors tiles write a law. Neither the
	// name nor the id is read: a tile can be renamed to anything.
	it('is a law only when the tile says so', () => {
		expect(isLawTile({ kind: 'law' })).toBe(true);
		expect(isLawTile({ kind: 'rumor' })).toBe(false);
		expect(isLawTile({})).toBe(false);
	});

	it('does not read the name or id', () => {
		const lawNamedRumor = { name: 'Old Rumor', id: 'old_rumor', kind: 'law' as const };
		const rumorNamedLaw = { name: 'Ancient Law', id: 'ancient_law', kind: 'rumor' as const };
		expect(isLawTile(lawNamedRumor)).toBe(true);
		expect(isLawTile(rumorNamedLaw)).toBe(false);
	});
});

describe('takenAsset', () => {
	const linked = (n: number, overrides: Partial<Asset> = {}) =>
		({
			id: 7,
			name: 'Ironhold',
			linked_card_suit: 'H',
			linked_card_value: 'K',
			is_destroyed: false,
			marginalia: Array.from({ length: n }, (_, i) => ({ position: i + 1 })),
			...overrides,
		}) as unknown as Asset;

	it('names the asset a take of the card takes, with room for a note below four', () => {
		expect(takenAsset('H', 'K', [linked(0)])).toEqual({ id: 7, name: 'Ironhold', noteRoom: true });
		expect(takenAsset('H', 'K', [linked(3)])?.noteRoom).toBe(true);
	});

	it('has no room once the asset holds four', () => {
		expect(takenAsset('H', 'K', [linked(4)])?.noteRoom).toBe(false);
	});

	it('is null when no live asset is linked to the card', () => {
		expect(takenAsset('H', 'K', [])).toBeNull();
		expect(takenAsset('H', 'K', [linked(1, { is_destroyed: true })])).toBeNull();
		expect(takenAsset('D', 'K', [linked(1)])).toBeNull();
	});
});
