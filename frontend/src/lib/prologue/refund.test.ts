import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import type { CommittedHeart, PlayerCardRow, PrologueClaim, PrologueSlotAnyRow } from '#lib/api/index.js';
import {
	computeTrackRanking,
	computeFinalSlots,
	computeBrightHearts,
	openRanksForCount,
	placeableAnyCount,
	rankKey,
	rankStandings,
	standingsForTrack,
	resolvedTracksAt,
	tieLadder,
	trackResolved,
	type RankingFacts,
	type TrackStanding,
} from './refund';

// A card is a name, never a rank: the fixtures say only whose it is, which suit, whether it
// was made or taken, and which claim brought it.
let nextID = 1;
function card(
	player_id: number,
	suit: 'C' | 'D' | 'S' | 'H',
	opts: { take?: boolean; claim?: number } = {},
): PlayerCardRow {
	return {
		id: nextID++,
		game_id: 1,
		player_id,
		card_suit: suit,
		card_value: String(nextID),
		moved_by_take: opts.take ?? false,
		moved_choice_id: opts.claim ?? null,
	};
}
function claimRow(id: number, player_id: number, turn_number = 1): PrologueClaim {
	return { id, sheet_type: 'titles', tile_id: `t${id}`, player_id, turn_number };
}
function asset(
	owner_id: number,
	asset_type: 'peer' | 'holding' | 'resource' | 'artifact',
	opts: { card?: boolean; main?: boolean } = {},
): RankingFacts['assets'][number] {
	return {
		owner_id,
		asset_type,
		linked_card_suit: opts.card ? 'C' : null,
		is_main_character: opts.main ?? false,
		is_destroyed: false,
	};
}
function facts(playerIDs: number[], cards: PlayerCardRow[] = [], claims: PrologueClaim[] = []): RankingFacts {
	return { playerIDs, cards, claims, assets: [], slotAnys: [] };
}
function heart(player_id: number, track: 'power' | 'knowledge' | 'esteem', card_id = player_id * 1000): CommittedHeart {
	return { player_id, track, card_id, slot: false };
}
function slotRank(
	player_id: number,
	track: 'power' | 'knowledge' | 'esteem',
	card_id = player_id * 1000,
): CommittedHeart {
	return { player_id, track, card_id, slot: true };
}

describe('openRanksForCount', () => {
	it('uses all five slots for a full table', () => {
		expect(openRanksForCount(5)).toEqual([1, 2, 3, 4, 5]);
	});
	it('inserts dummies at the documented positions', () => {
		expect(openRanksForCount(4)).toEqual([1, 2, 4, 5]);
		expect(openRanksForCount(3)).toEqual([2, 3, 4]);
		expect(openRanksForCount(2)).toEqual([2, 4]);
	});
});

// The ladder's cases are shared with the Go test (game/prologue_ranking_ladder_test.go),
// which reads the same file, so the server's ranking and this mirror cannot drift apart.
describe('rankStandings (the case table shared with the server)', () => {
	const cases: {
		name: string;
		standings: {
			player_id: number;
			natural: number;
			anys: number;
			takes: number;
			tile_assets: number;
			total_assets: number;
			round: number;
			claim: number;
		}[];
		ranks: number[];
	}[] = JSON.parse(
		readFileSync(new URL('../../../../game/testdata/ranking_ladder_cases.json', import.meta.url), 'utf8'),
	);
	const standing = (s: (typeof cases)[number]['standings'][number]): TrackStanding => ({
		playerID: s.player_id,
		natural: s.natural,
		anys: s.anys,
		takes: s.takes,
		tileAssets: s.tile_assets,
		totalAssets: s.total_assets,
		latest: { round: s.round, claim: s.claim },
	});

	it('has cases', () => {
		expect(cases.length).toBeGreaterThan(10);
	});
	for (const c of cases) {
		it(c.name, () => {
			const standings = c.standings.map(standing);
			expect(rankStandings(standings)).toEqual(c.ranks);
			// Never depends on the order the standings arrive in.
			expect(rankStandings([...standings].reverse())).toEqual(c.ranks);
		});
	}

	it('has the five rungs in the owner’s order: ANY ranks lose, takes lose, tile assets win, fewer assets win, the earlier finish wins', () => {
		const base = (): TrackStanding => ({
			playerID: 1,
			natural: 2,
			anys: 0,
			takes: 0,
			tileAssets: 1,
			totalAssets: 4,
			latest: { round: 2, claim: 10 },
		});
		const worse = (edit: Partial<TrackStanding>): TrackStanding => ({ ...base(), playerID: 2, ...edit });
		const probes: [TrackStanding, TrackStanding][] = [
			[base(), worse({ anys: 1 })],
			[base(), worse({ takes: 1 })],
			[base(), worse({ tileAssets: 0 })],
			[base(), worse({ totalAssets: 5 })],
			[base(), worse({ latest: { round: 2, claim: 11 } })],
		];
		expect(tieLadder).toHaveLength(probes.length);
		probes.forEach(([a, b], i) => {
			expect(tieLadder[i](a, b)).toBeLessThan(0);
			tieLadder.forEach((rung, j) => {
				if (j !== i) expect(rung(a, b)).toBe(0);
			});
		});
	});
});

describe('computeTrackRanking', () => {
	it('ranks by how many ranks a player has on the track, not by which cards', () => {
		const cards = [card(1, 'C'), card(1, 'C'), card(2, 'C')];
		expect(computeTrackRanking('power', facts([1, 2], cards), [])).toEqual([1, 2]);
	});

	it('puts players with nothing on the track in the ranking, tied at zero', () => {
		const cards = [card(1, 'C', { claim: 4 })];
		const claims = [claimRow(4, 1), claimRow(5, 3), claimRow(6, 2)];
		// p1 holds the only club; p3 claimed before p2, so p3 sits above p2.
		expect(computeTrackRanking('power', facts([1, 2, 3], cards, claims), [])).toEqual([1, 3, 2]);
	});

	it('counts a placed heart and a placed no-asset rank as the same: one rank on that track', () => {
		const f = facts([1, 2], [card(1, 'C'), card(2, 'C')]);
		expect(computeTrackRanking('power', f, [heart(1, 'power')])).toEqual([1, 2]);
		expect(computeTrackRanking('power', f, [slotRank(1, 'power')])).toEqual([1, 2]);
	});

	it('loses a tie to the player with fewer ANYs, and to the one with fewer takes', () => {
		// p1 and p2 both reach two ranks, p2 with a placed ANY.
		const f = facts([1, 2], [card(1, 'C'), card(1, 'C'), card(2, 'C')]);
		expect(computeTrackRanking('power', f, [heart(2, 'power')])).toEqual([1, 2]);
		// Level on ANYs: p2 made its card, p1 took (more takes lose).
		const g = facts([1, 2], [card(1, 'C', { take: true }), card(2, 'C')]);
		expect(computeTrackRanking('power', g, [])).toEqual([2, 1]);
	});

	it('breaks the last tie on who finished first: the latest claim behind a rank, round first, then time', () => {
		const claims = [claimRow(7, 1, 2), claimRow(9, 2, 1)];
		const cards = [card(1, 'C', { claim: 7 }), card(2, 'C', { claim: 9 })];
		// p2 claimed in round 1, p1 in round 2, though 7 < 9 in id.
		expect(computeTrackRanking('power', facts([1, 2], cards, claims), [])).toEqual([2, 1]);
	});

	it('reads a card with no recorded claim as the earliest finish', () => {
		const cards = [card(1, 'C', { claim: 3 }), card(2, 'C')];
		expect(computeTrackRanking('power', facts([1, 2], cards, [claimRow(3, 1)]), [])).toEqual([2, 1]);
	});

	it('parts a tie on tile assets of the track’s type, never card assets, then on fewer total assets', () => {
		const f = facts([1, 2], [card(1, 'C'), card(2, 'C')]);
		const withTile = { ...f, assets: [asset(1, 'holding'), asset(1, 'peer'), asset(2, 'holding', { card: true })] };
		expect(computeTrackRanking('power', withTile, [])).toEqual([1, 2]);
		// A resource is a tile asset on Knowledge, not Power; no tile asset of the type, so fewer assets win.
		const noTile = { ...f, assets: [asset(1, 'peer'), asset(2, 'resource'), asset(2, 'peer')] };
		expect(computeTrackRanking('power', noTile, [])).toEqual([1, 2]);
		const knowledge = facts([1, 2], [card(1, 'D'), card(2, 'D')]);
		const tileResource = { ...knowledge, assets: [asset(2, 'resource'), asset(1, 'holding'), asset(1, 'peer')] };
		expect(computeTrackRanking('knowledge', tileResource, [])).toEqual([2, 1]);
	});

	it('leaves the main character and destroyed assets out of the totals', () => {
		const f = facts([1, 2], [card(1, 'C'), card(2, 'C')]);
		const assets = [
			asset(1, 'peer', { main: true }),
			asset(1, 'peer', { main: true }),
			{ ...asset(1, 'peer'), is_destroyed: true },
			asset(2, 'peer'),
		];
		// Both have claim 0 and no tile assets; p1's three extras do not count, so p1 (0) beats p2 (1).
		expect(computeTrackRanking('power', { ...f, assets }, [])).toEqual([1, 2]);
	});

	it('finds the claim behind a placed no-asset rank by its tile, and a placed heart by its card', () => {
		const claims = [claimRow(4, 1, 1), claimRow(8, 2, 2)];
		const heartCard = card(1, 'H', { claim: 4 });
		const f = {
			...facts([1, 2, 3], [heartCard, card(2, 'C', { claim: 8 }), card(3, 'C', { claim: 4 })], claims),
			slotAnys: [{ id: 6, sheet_type: 'titles' as const, tile_id: 't8' }],
		};
		// p1: a placed heart (claim 4, round 1). p2: a club (claim 8) and a no-asset rank at tile t8.
		// p3: a club (claim 4). Counts: p1 1, p2 2, p3 1. p1 and p3 tie on ranks: p1 has an ANY, so p3 wins.
		const placed = [{ player_id: 1, track: 'power' as const, card_id: heartCard.id, slot: false }];
		const standings = standingsForTrack('power', f, [
			...placed,
			{ player_id: 2, track: 'power', card_id: 6, slot: true },
		]);
		expect(standings.find((s) => s.playerID === 1)!.latest).toEqual({ round: 1, claim: 4 });
		expect(standings.find((s) => s.playerID === 2)!.latest).toEqual({ round: 2, claim: 8 });
		expect(rankStandings(standings)).toEqual([2, 3, 1]);
	});

	it('ignores ranks placed on other tracks', () => {
		const f = facts([1, 2]);
		const claims = [claimRow(1, 2), claimRow(2, 1)];
		const placed = [heart(1, 'power'), slotRank(2, 'knowledge')];
		expect(computeTrackRanking('esteem', { ...f, claims }, placed)).toEqual([2, 1]);
	});
});

describe('computeFinalSlots', () => {
	it('assigns slot numbers from the open-ranks sequence', () => {
		// 3-player table → open ranks [2, 3, 4].
		const cards = [card(1, 'C'), card(1, 'C'), card(2, 'C')];
		const slots = computeFinalSlots('power', facts([1, 2, 3], cards), []);
		expect(slots.get(1)).toBe(2);
		expect(slots.get(2)).toBe(3);
		expect(slots.get(3)).toBe(4);
	});
});

describe('computeBrightHearts', () => {
	it('marks a decisive rank as bright', () => {
		// p1 has only a placed heart; it lifts them above p3, who has nothing. p2 holds a club.
		const f = facts([1, 2, 3], [card(2, 'C')], [claimRow(1, 3), claimRow(2, 1)]);
		const placed = [heart(1, 'power', 11)];
		const bright = computeBrightHearts('power', f, placed).get(1)!;
		expect([...bright]).toEqual([11]);
	});

	it('marks a redundant rank as grey: it does not change the slot', () => {
		// p1 holds two clubs against p2's one; a placed ANY changes nothing for p1.
		const f = facts([1, 2], [card(1, 'C'), card(1, 'C'), card(2, 'C')]);
		expect(computeBrightHearts('power', f, [heart(1, 'power')]).get(1)!.size).toBe(0);
	});

	it('treats a no-asset rank like a heart, and keeps the two id spaces apart', () => {
		// A heart with card id 5 and a no-asset rank with row id 5 are different ranks.
		const f = facts([1, 2], [card(2, 'C')]);
		const placed = [heart(1, 'power', 5), slotRank(1, 'power', 5)];
		expect(rankKey(placed[0])).not.toBe(rankKey(placed[1]));
		// Either one alone would tie p2 at one rank apiece and lose the tie (ANYs lose), so both
		// are needed to keep p1 above p2.
		const bright = computeBrightHearts('power', f, placed).get(1)!;
		expect(bright.size).toBe(2);
	});
});

describe('trackResolved', () => {
	it('locks only the tracks before the live one', () => {
		expect(trackResolved('power', 'declare_power')).toBe(false);
		expect(trackResolved('power', 'declare_knowledge')).toBe(true);
		expect(trackResolved('knowledge', 'declare_knowledge')).toBe(false);
		expect(trackResolved('knowledge', 'declare_esteem')).toBe(true);
		expect(trackResolved('esteem', 'declare_esteem')).toBe(false);
	});

	it('treats a step past the ranking machine as everything locked', () => {
		expect(trackResolved('esteem', 'closing')).toBe(true);
		expect(resolvedTracksAt('declare_esteem')).toEqual(new Set(['power', 'knowledge']));
		expect(resolvedTracksAt('declare_power').size).toBe(0);
	});

	it('reads the removed set-aside steps as resolved, as the server does for a stale value', () => {
		expect(trackResolved('power', 'place_set_asides_power')).toBe(true);
	});
});

function slotRow(
	player_id: number,
	id: number,
	committed_track: PrologueSlotAnyRow['committed_track'] = null,
): PrologueSlotAnyRow {
	return {
		id,
		game_id: 1,
		player_id,
		round: 1,
		sheet_type: 'titles',
		tile_id: 't',
		card_suit: 'C',
		card_value: '2',
		committed_track,
	};
}

// The server runs the same rule (game/prologue_placeable.go) to decide whether it still
// needs this player's Done tap, so these cases are the contract between the two: a
// disagreement means a button nothing is listening for.
describe('placeableAnyCount', () => {
	it('counts hearts and no-asset ranks, ignoring suited cards', () => {
		const cards = [card(1, 'H'), card(1, 'H'), card(1, 'C')];
		expect(placeableAnyCount(1, 'power', 'declare_power', cards, [slotRow(1, 7)], [])).toBe(3);
	});

	it('is zero for a player who never held one', () => {
		const cards = [card(1, 'C'), card(1, 'S')];
		expect(placeableAnyCount(1, 'power', 'declare_power', cards, [], [])).toBe(0);
	});

	it('discounts ranks locked into a resolved track, of either kind', () => {
		const cards = [card(1, 'H')];
		const slots = [slotRow(1, 7)];
		const spent = [heart(1, 'power', cards[0].id), slotRank(1, 'power', 7)];
		expect(placeableAnyCount(1, 'knowledge', 'declare_knowledge', cards, slots, [spent[0]])).toBe(1);
		expect(placeableAnyCount(1, 'knowledge', 'declare_knowledge', cards, slots, spent)).toBe(0);
	});

	it('still counts a rank sitting on the live track: it can be retracted', () => {
		const slots = [slotRow(1, 7)];
		expect(placeableAnyCount(1, 'esteem', 'declare_esteem', [], slots, [slotRank(1, 'esteem', 7)])).toBe(1);
	});

	it('ignores other players entirely', () => {
		const cards = [card(1, 'H'), card(2, 'H')];
		const spent = [heart(2, 'power', cards[1].id)];
		expect(placeableAnyCount(1, 'knowledge', 'declare_knowledge', cards, [], spent)).toBe(1);
		expect(placeableAnyCount(2, 'knowledge', 'declare_knowledge', cards, [], spent)).toBe(0);
	});
});
