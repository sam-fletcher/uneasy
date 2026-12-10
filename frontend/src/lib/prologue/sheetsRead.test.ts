import { describe, expect, it } from 'vitest';
import { RoundStore } from './roundStore.svelte';
import { takeClaimReply, takeSheetsRead } from './sheetsRead';

const at = (claims_made: number, claimant_ids: number[], round = 1) => ({ round, claimant_ids, claims_made });

describe('takeSheetsRead', () => {
	// `/state` and a turn event move the round store without bringing claims or hands, so the view's
	// sheets read, issued a moment before, can come back older than the store. It is still the only
	// thing that fills the view's claims and hands (empty on first mount), so it must be taken.
	it('fills the claims when `/state` has already moved the store past the read', () => {
		const rounds = new RoundStore();
		rounds.apply(at(5, [2], 2)); // the table's /state, landed first
		const viewHolds = 0; // first mount: no claims yet
		expect(takeSheetsRead(rounds, viewHolds, at(4, [1, 2], 2))).toBe(true);
		// the store keeps its own newer state
		expect(rounds.state).toEqual(at(5, [2], 2));
	});

	it('drops a read older than the claims the view already holds', () => {
		const rounds = new RoundStore();
		rounds.apply(at(5, [2], 2));
		// a claim event applied in place made the view hold five claims; a slower read of four is stale
		expect(takeSheetsRead(rounds, 5, at(4, [1, 2], 2))).toBe(false);
		expect(rounds.state).toEqual(at(5, [2], 2));
	});

	it('takes a read of the same moment, and a newer one', () => {
		const rounds = new RoundStore();
		expect(takeSheetsRead(rounds, 4, at(4, [1], 2))).toBe(true);
		expect(takeSheetsRead(rounds, 4, at(6, [], 0))).toBe(true);
		expect(rounds.state).toEqual(at(6, [], 0));
	});

	it('hands the read to the store even when the claims are dropped', () => {
		const rounds = new RoundStore();
		expect(takeSheetsRead(rounds, 9, at(6, [1], 2))).toBe(false);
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
