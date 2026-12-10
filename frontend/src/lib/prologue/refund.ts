// refund.ts — TypeScript port of game/prologue_refund.go and the tie ladder
// (game/prologue_ranking_ladder.go).
//
// Computes the per-track ranking and bright/grey state of placed ANY ranks
// client-side so the UI can update instantly as placements change. The server
// runs the same algorithm at resolution to lock in bright ranks and refund
// grey ones; the two implementations must stay in agreement. The ladder's case
// table is shared: game/testdata/ranking_ladder_cases.json is read by the Go
// test and by refund.test.ts.
//
// A card is a name, never a rank, so a track is ranked by how many ranks a
// player has on it: the cards of the track's suit they hold, plus the ANY ranks
// they placed (a heart card, or a rank that came with no asset). Ties run down
// the ladder; nothing on screen names a rung.

import type {
	PrologueTrack,
	CommittedHeart,
	PlayerCardRow,
	PrologueClaim,
	PrologueSlotAnyRow,
} from '#lib/api/index.js';

const SUIT_FOR_TRACK: Record<PrologueTrack, 'C' | 'D' | 'S'> = {
	power: 'C',
	knowledge: 'D',
	esteem: 'S',
};

/** What the ranking reads besides the placed ANY ranks: who is playing, the cards each holds,
 *  and every claim (a card's `moved_choice_id` points at one). Mirrors game.TrackFacts. */
export interface RankingFacts {
	playerIDs: number[];
	cards: PlayerCardRow[];
	claims: PrologueClaim[];
}

/** A rank's identity across both kinds: a heart's card id, or the negated id of a no-asset
 *  rank, so the two id spaces never collide. Mirrors game.AnyRankKey. */
export function rankKey(h: { card_id: number; slot: boolean }): number {
	return h.slot ? -h.card_id : h.card_id;
}

/** A claim's place in the Prologue's order: its round, then its time (the claim row id grows
 *  with time). The zero key is earliest of all: a card with no claim recorded reads as that. */
export interface ClaimKey {
	round: number;
	claim: number;
}

const NO_CLAIM: ClaimKey = { round: 0, claim: 0 };

export function compareClaims(a: ClaimKey, b: ClaimKey): number {
	return a.round - b.round || a.claim - b.claim;
}

/** Everything the ladder reads about one player on one track. Mirrors game.TrackStanding. */
export interface TrackStanding {
	playerID: number;
	/** Cards of the track's suit held. */
	natural: number;
	/** ANY ranks placed on the track: hearts and no-asset ranks alike. */
	anys: number;
	/** How many of the natural cards they made rather than took. */
	makes: number;
	/** The earliest claim behind a natural card, or their first claim of all if they hold none. */
	earliest: ClaimKey;
}

const count = (s: TrackStanding) => s.natural + s.anys;

/**
 * The tie ladder, in the owner's order of 2026-12-10. Each rung compares two standings with
 * the same count and returns <0 if a ranks higher. Mirrors game.tieLadder: reorder both
 * together.
 */
export const tieLadder: ((a: TrackStanding, b: TrackStanding) => number)[] = [
	// 1. ANYs lose ties: fewer placed ANY ranks ranks higher.
	(a, b) => a.anys - b.anys,
	// 2. Makes beat takes: more of the track's cards made rather than taken ranks higher.
	(a, b) => b.makes - a.makes,
	// 3. The earliest claim decides, last.
	(a, b) => compareClaims(a.earliest, b.earliest),
];

/** Orders players for one track: most ranks first, then the ladder, then player id so the
 *  result never wobbles. Mirrors game.RankStandings. */
export function rankStandings(standings: TrackStanding[]): number[] {
	return [...standings]
		.sort((a, b) => {
			if (count(a) !== count(b)) return count(b) - count(a);
			for (const rung of tieLadder) {
				const c = rung(a, b);
				if (c !== 0) return c;
			}
			return a.playerID - b.playerID;
		})
		.map((s) => s.playerID);
}

/** Each player's standing on `track` with the placed ANY ranks. Mirrors game.StandingsForTrack. */
export function standingsForTrack(
	track: PrologueTrack,
	facts: RankingFacts,
	committed: CommittedHeart[],
): TrackStanding[] {
	const suit = SUIT_FOR_TRACK[track];
	const keyOf = new Map<number, ClaimKey>();
	const first = new Map<number, ClaimKey>();
	for (const c of facts.claims) {
		const k = { round: c.turn_number, claim: c.id };
		keyOf.set(c.id, k);
		const cur = first.get(c.player_id);
		if (!cur || compareClaims(k, cur) < 0) first.set(c.player_id, k);
	}
	const byPlayer = new Map<number, TrackStanding>();
	for (const pid of facts.playerIDs) {
		byPlayer.set(pid, { playerID: pid, natural: 0, anys: 0, makes: 0, earliest: first.get(pid) ?? NO_CLAIM });
	}
	const held = new Set<number>(); // players with a card of the suit: their earliest is a card's
	for (const c of facts.cards) {
		const s = byPlayer.get(c.player_id);
		if (!s || c.card_suit !== suit) continue;
		s.natural++;
		if (!c.moved_by_take) s.makes++;
		const k = (c.moved_choice_id != null ? keyOf.get(c.moved_choice_id) : undefined) ?? NO_CLAIM;
		if (!held.has(c.player_id) || compareClaims(k, s.earliest) < 0) {
			s.earliest = k;
			held.add(c.player_id);
		}
	}
	for (const h of committed) {
		if (h.track !== track) continue;
		const s = byPlayer.get(h.player_id);
		if (s) s.anys++;
	}
	return facts.playerIDs.map((pid) => byPlayer.get(pid)!);
}

/**
 * The rank order (highest first) for a single track given the ANY ranks currently placed on
 * it. Every player is in it: those with nothing on the track are tied at zero and placed by
 * the ladder. Mirrors `ComputeTrackRankingFromCommitments`.
 */
export function computeTrackRanking(track: PrologueTrack, facts: RankingFacts, committed: CommittedHeart[]): number[] {
	return rankStandings(standingsForTrack(track, facts, committed));
}

/**
 * Which placed ANY ranks on a track are bright (needed to keep the player's final slot) and
 * which grey (would be refunded if the track resolved now). Mirrors `ComputeBrightHearts`:
 * the greedy walks each player's ranks in the same fixed order (no-asset ranks first, then
 * id, highest first) because every rank is worth the same.
 *
 * Returns playerID → set of bright rank keys (see rankKey). Ranks placed on this track but
 * absent from the set are grey.
 */
export function computeBrightHearts(
	track: PrologueTrack,
	facts: RankingFacts,
	committed: CommittedHeart[],
): Map<number, Set<number>> {
	const baseline = computeFinalSlots(track, facts, committed);

	const perPlayer = new Map<number, CommittedHeart[]>();
	for (const h of committed) {
		if (h.track !== track) continue;
		pushTo(perPlayer, h.player_id, h);
	}
	for (const hs of perPlayer.values()) {
		hs.sort((a, b) => (a.slot !== b.slot ? (a.slot ? -1 : 1) : b.card_id - a.card_id));
	}

	const result = new Map<number, Set<number>>();
	for (const [pid, hs] of perPlayer) {
		const greyed = new Set<number>();
		for (const h of hs) {
			const trial = committed.filter((c) => rankKey(c) !== rankKey(h) && !greyed.has(rankKey(c)));
			const trialSlots = computeFinalSlots(track, facts, trial);
			if (trialSlots.get(pid) === baseline.get(pid)) greyed.add(rankKey(h));
		}
		const bright = new Set<number>();
		for (const h of hs) {
			if (!greyed.has(rankKey(h))) bright.add(rankKey(h));
		}
		result.set(pid, bright);
	}
	return result;
}

/** Each player's final rank slot (1..5) for the given placements: the ranking, in order, laid
 *  onto the slots no dummy token holds. */
export function computeFinalSlots(
	track: PrologueTrack,
	facts: RankingFacts,
	committed: CommittedHeart[],
): Map<number, number> {
	const ranked = computeTrackRanking(track, facts, committed);
	const open = openRanksForCount(facts.playerIDs.length);
	const out = new Map<number, number>();
	ranked.forEach((pid, i) => {
		if (i < open.length) out.set(pid, open[i]);
	});
	return out;
}

const TRACK_SEQUENCE: PrologueTrack[] = ['power', 'knowledge', 'esteem'];

/**
 * Whether `track` has already been finalized at ranking step `step`. Ranks
 * committed to a resolved track are spent for good; everything else is still
 * the player's to place. A step outside the declare machine (closing, or
 * no ranking step at all) reads as every track resolved.
 *
 * Mirrors `TrackResolved` in game/prologue_placeable.go.
 */
export function trackResolved(track: PrologueTrack, step: string): boolean {
	const idx = TRACK_SEQUENCE.findIndex((t) => step === `declare_${t}`);
	if (idx === -1) return true; // past all tracks (closing / done)
	return TRACK_SEQUENCE.indexOf(track) < idx;
}

/** Every track already finalized at `step`. */
export function resolvedTracksAt(step: string): Set<PrologueTrack> {
	return new Set(TRACK_SEQUENCE.filter((t) => trackResolved(t, step)));
}

/**
 * How many ANY ranks `playerID` could still put on `track` at ranking step `step`: every
 * heart card they hold and every rank they hold that came with no asset, minus the ones
 * locked into a track that has already resolved. A rank on `track` itself counts: it can be
 * retracted, so its holder still has a move to make.
 *
 * Mirrors `PlaceableAnyCount` in game/prologue_placeable.go, and the two MUST agree: the
 * server treats a player at zero as done without waiting for a tap, and this is what
 * decides whether we offer them the tap at all. A disagreement shows up as a Done button
 * the server has already stopped listening for.
 */
export function placeableAnyCount(
	playerID: number,
	track: PrologueTrack,
	step: string,
	cards: PlayerCardRow[],
	slotAnys: PrologueSlotAnyRow[],
	committed: CommittedHeart[],
): number {
	let held = 0;
	for (const c of cards) {
		if (c.player_id === playerID && c.card_suit === 'H') held++;
	}
	for (const s of slotAnys) {
		if (s.player_id === playerID) held++;
	}
	let locked = 0;
	for (const h of committed) {
		if (h.player_id !== playerID) continue;
		if (h.track !== track && trackResolved(h.track, step)) locked++;
	}
	return held - locked;
}

export function openRanksForCount(n: number): number[] {
	let dummies: number[] = [];
	switch (n) {
		case 4:
			dummies = [3];
			break;
		case 3:
			dummies = [1, 5];
			break;
		case 2:
			dummies = [1, 3, 5];
			break;
	}
	const out: number[] = [];
	for (let r = 1; r <= 5; r++) {
		if (!dummies.includes(r)) out.push(r);
	}
	return out;
}

function pushTo<K, V>(m: Map<K, V[]>, k: K, v: V) {
	const cur = m.get(k);
	if (cur) cur.push(v);
	else m.set(k, [v]);
}
