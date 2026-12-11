import { describe, expect, it } from 'vitest';
import { RoundStore } from './roundStore.svelte';
import type { PlayerCardRow } from '#lib/api/index.js';
import { mergeRevealedTracks, takeClaimReply, takeSheetsRead } from './sheetsRead';

const at = (claims_made: number, claimant_ids: number[], round = 1) => ({ round, claimant_ids, claims_made });
/** A sheets read: the round state plus a claim list of its own length (the server lists them apart from counting). */
const read = (claims_made: number, claimant_ids: number[], round = 1, listed = claims_made) => ({
	...at(claims_made, claimant_ids, round),
	claims: Array.from({ length: listed }, (_, i) => ({ id: i })),
});

describe('takeSheetsRead', () => {
	// `/state` and a turn event move the round store without bringing claims or hands, so the view's
	// sheets read, issued a moment before, can come back older than the store. It is still the only
	// thing that fills the view's claims and hands (empty on first mount), so it must be taken.
	it('fills the claims when `/state` has already moved the store past the read', () => {
		const rounds = new RoundStore();
		rounds.apply(at(5, [2], 2)); // the table's /state, landed first
		const viewHolds = 0; // first mount: no claims yet
		expect(takeSheetsRead(rounds, viewHolds, read(4, [1, 2], 2))).toBe(true);
		// the store keeps its own newer state
		expect(rounds.state).toEqual(at(5, [2], 2));
	});

	it('drops a read older than the claims the view already holds', () => {
		const rounds = new RoundStore();
		rounds.apply(at(5, [2], 2));
		// a claim event applied in place made the view hold five claims; a slower read of four is stale
		expect(takeSheetsRead(rounds, 5, read(4, [1, 2], 2))).toBe(false);
		expect(rounds.state).toEqual(at(5, [2], 2));
	});

	it('takes a read of the same moment, and a newer one', () => {
		const rounds = new RoundStore();
		expect(takeSheetsRead(rounds, 4, read(4, [1], 2))).toBe(true);
		expect(takeSheetsRead(rounds, 4, read(6, [], 0))).toBe(true);
		expect(rounds.state).toEqual(at(6, [], 0));
	});

	// The server lists the claims, then counts them. A claim landing between the two gives a list of
	// four beside a count of five. The view already holds the fifth from its socket event, and the
	// four-claim list must not replace it just because the count says five.
	it('drops a list shorter than the claims held, whatever its count says', () => {
		const rounds = new RoundStore();
		expect(takeSheetsRead(rounds, 5, read(5, [1], 2, 4))).toBe(false);
	});

	it('takes a list longer than its count, as the claims it lists are real', () => {
		const rounds = new RoundStore();
		expect(takeSheetsRead(rounds, 4, read(4, [1], 2, 5))).toBe(true);
	});

	it('hands the read to the store even when the claims are dropped', () => {
		const rounds = new RoundStore();
		expect(takeSheetsRead(rounds, 9, read(6, [1], 2))).toBe(false);
		expect(rounds.state).toEqual(at(6, [1], 2)); // the store had nothing newer
	});
});

describe('takeClaimReply', () => {
	// The claimer's own reply moves the title without the socket's echo.
	it("moves the round store on the claimer's own reply", () => {
		const rounds = new RoundStore();
		rounds.apply(at(2, [3], 1));
		takeClaimReply(rounds, { player_id: 3, tile_id: 'x', ...at(3, [1, 2, 3], 2) });
		expect(rounds.state).toEqual(at(3, [1, 2, 3], 2));
		expect(rounds.titleRound).toBe(2);
	});

	it('changes nothing for a reply from a server that sends no round state', () => {
		const rounds = new RoundStore();
		rounds.apply(at(2, [3], 1));
		const held = rounds.state;
		takeClaimReply(rounds, { player_id: 3, tile_id: 'x', current_player_id: 2 });
		expect(rounds.state).toBe(held);
	});
});

describe('mergeRevealedTracks', () => {
	const heart = (over: Partial<PlayerCardRow> = {}): PlayerCardRow => ({
		id: 1,
		game_id: 1,
		player_id: 1,
		card_suit: 'H',
		card_value: 'K',
		moved_round: 1,
		moved_choice_id: 10,
		peer_track: null,
		...over,
	});

	// The race: round 1's last claim ends the round, the refetch it causes is issued, and round 2's first
	// claim event lands while the reads are in flight. The read is then older than the claims the view
	// holds, so the whole of it is dropped, and the tracks the round's end revealed with it.
	it('gives a held peer the track an older read revealed', () => {
		const held = [heart()];
		const merged = mergeRevealedTracks(held, [heart({ peer_track: 'esteem' })]);
		expect(merged[0].peer_track).toBe('esteem');
		expect(held[0].peer_track).toBeNull(); // not mutated
	});

	it('is the same array when nothing is revealed', () => {
		const held = [heart()];
		expect(mergeRevealedTracks(held, [heart()])).toBe(held);
		expect(mergeRevealedTracks(held, [])).toBe(held);
	});

	it('never overwrites a track the view already holds', () => {
		const held = [heart({ peer_track: 'power' })];
		expect(mergeRevealedTracks(held, [heart({ peer_track: 'esteem' })])).toBe(held);
	});

	it("does not give the old holder's track to a card a take has moved on", () => {
		// The read has alice holding it by claim 10; the view knows bob took it by claim 12.
		const held = [heart({ player_id: 2, moved_choice_id: 12 })];
		expect(mergeRevealedTracks(held, [heart({ player_id: 1, peer_track: 'esteem' })])).toBe(held);
		// Same holder, a different claim (the card moved away and back): not the same fact either.
		expect(mergeRevealedTracks(held, [heart({ player_id: 2, moved_choice_id: 11, peer_track: 'esteem' })])).toBe(held);
	});

	it('needs the same holder as well as the same claim', () => {
		const held = [heart({ player_id: 2 })];
		expect(mergeRevealedTracks(held, [heart({ player_id: 1, peer_track: 'esteem' })])).toBe(held);
	});

	it('leaves a card the read does not have alone', () => {
		const held = [heart({ card_value: 'Q' })];
		expect(mergeRevealedTracks(held, [heart({ peer_track: 'esteem' })])).toBe(held);
	});
});
