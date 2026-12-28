import { apiFetch } from './client';
import type { DiceRoll, DiceRollDie, RollIntent, RollParticipant, ShakeUpNext, VoteView } from './types';

export interface ActiveRollPayload {
	roll: DiceRoll | null;
	dice: DiceRollDie[];
	votes: VoteView[];
	participants: RollParticipant[];
	/** The roll whose dice this player is still owed (the roll's sheet), or null when none is. Absent
	 *  when the server couldn't say, so the page keeps what it holds. */
	waiting?: RollPayload | null;
}

/** A roll with its dice, votes and participants. */
export interface RollPayload {
	roll: DiceRoll;
	dice: DiceRollDie[];
	votes: VoteView[];
	participants: RollParticipant[];
	/** Only for a resolved Shake-Up roll. */
	shake_up_next?: ShakeUpNext;
}

/** Get the active (unresolved) dice roll for a game, if any. */
export function getActiveRollForGame(gameID: string | number): Promise<ActiveRollPayload> {
	return apiFetch(`/tables/${gameID}/rolls/active`);
}

/** Get full roll state — roll, dice, redacted votes, participants. */
export function getRoll(rollID: number): Promise<RollPayload> {
	return apiFetch(`/rolls/${rollID}`);
}

/** Leverage one of your assets to add a die to the active roll. */
export function leverageRoll(rollID: number, assetID: number): Promise<{ die: DiceRollDie }> {
	return apiFetch(`/rolls/${rollID}/leverage`, {
		method: 'POST',
		body: JSON.stringify({ asset_id: assetID }),
	});
}

/** Actor opens a difficulty vote (decide_vote → voting). */
export function callVote(rollID: number): Promise<{ roll_id: number }> {
	return apiFetch(`/rolls/${rollID}/call-vote`, { method: 'POST' });
}

/** Actor skips the difficulty vote (decide_vote → leverage). */
export function skipVote(rollID: number): Promise<{ roll_id: number }> {
	return apiFetch(`/rolls/${rollID}/skip-vote`, { method: 'POST' });
}

/** Submit a difficulty vote: +1 (harder) or -1 (easier). Hidden ballot. */
export function voteOnRoll(
	rollID: number,
	vote: 1 | -1,
): Promise<{
	vote: number;
	adjusted_difficulty?: number;
}> {
	return apiFetch(`/rolls/${rollID}/vote`, {
		method: 'POST',
		body: JSON.stringify({ vote }),
	});
}

/** Non-actor sets their intent. Locks once they commit any die. */
export function setRollIntent(rollID: number, intent: RollIntent): Promise<{ intent: RollIntent }> {
	return apiFetch(`/rolls/${rollID}/intent`, {
		method: 'POST',
		body: JSON.stringify({ intent }),
	});
}

/** Toggle ready. Setting ready=true when last unready triggers auto-resolve. */
export function setRollReady(rollID: number, isReady: boolean): Promise<{ is_ready: boolean }> {
	return apiFetch(`/rolls/${rollID}/ready`, {
		method: 'POST',
		body: JSON.stringify({ is_ready: isReady }),
	});
}

/** Which of the table's resolved rolls this player has seen, and which not. A roll resolved after the
 *  answer was made is in neither. */
export function getRollsSeen(gameID: string | number): Promise<{ unseen_roll_ids: number[]; seen_roll_ids: number[] }> {
	return apiFetch(`/tables/${gameID}/seen/rolls`);
}

/** The player has seen this roll's dice. */
export function markRollSeen(gameID: string | number, rollID: number): Promise<void> {
	return apiFetch(`/tables/${gameID}/seen/rolls/${rollID}`, { method: 'PUT' });
}
