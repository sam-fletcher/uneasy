import { describe, expect, it } from 'vitest';
import type { VoteView } from '#lib/api/types.js';
import { applyVoteCast, noteMyVote } from './rollVotes';

const ME = 7;
const ROLL = 3;
const mine = (votes: VoteView[]) => votes.find((v) => v.player_id === ME)?.vote;

describe('the voter knows their own vote', () => {
	it('keeps it when the answer lands before the event', () => {
		const votes = applyVoteCast(noteMyVote([], ROLL, ME, 1), ROLL, ME);
		expect(mine(votes)).toBe(1);
		expect(votes).toHaveLength(1);
	});

	it('learns it when the event lands before the answer', () => {
		const votes = noteMyVote(applyVoteCast([], ROLL, ME), ROLL, ME, 1);
		expect(mine(votes)).toBe(1);
		expect(votes).toHaveLength(1);
	});

	it('guesses nothing on a page that did not send it', () => {
		const votes = applyVoteCast([], ROLL, ME);
		expect(votes).toHaveLength(1);
		expect(mine(votes)).toBeUndefined();
	});

	it('leaves the revealed ballot alone, whether the answer or a late event follows it', () => {
		const revealed: VoteView[] = [{ roll_id: ROLL, player_id: ME, voted: true, vote: -1 }];
		expect(mine(noteMyVote(revealed, ROLL, ME, 1))).toBe(-1);
		expect(mine(applyVoteCast(revealed, ROLL, ME))).toBe(-1);
	});
});
