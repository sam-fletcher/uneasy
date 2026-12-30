// The difficulty ballot is hidden: `roll.vote_cast` says who voted, never how, not even to
// the voter. A page learns its own value from the request the server accepted
// (noteMyVote), or from a read of the roll, and the event must not wipe it. The two arrive
// on separate connections, so either may land first.
import type { VoteView } from '#lib/api/types.js';

function withVote(votes: VoteView[], entry: VoteView): VoteView[] {
	return [...votes.filter((v) => v.player_id !== entry.player_id), entry];
}

/** A `roll.vote_cast`: the player has voted. A value the page already holds stays. */
export function applyVoteCast(votes: VoteView[], rollID: number, playerID: number): VoteView[] {
	const known = votes.find((v) => v.player_id === playerID);
	return withVote(votes, { ...known, roll_id: rollID, player_id: playerID, voted: true });
}

/** The server accepted the vote this page sent. A value already there (the revealed
 *  ballot's) stays: it is the server's. */
export function noteMyVote(votes: VoteView[], rollID: number, playerID: number, vote: 1 | -1): VoteView[] {
	if (votes.some((v) => v.player_id === playerID && v.vote != null)) return votes;
	return withVote(votes, { roll_id: rollID, player_id: playerID, voted: true, vote });
}
