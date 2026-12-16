// rollRetry.ts
// When a plan roll is open and every participant is ready, nothing is left to wait on: the last
// "ready" settles the roll in the same request. So this state is only ever seen for an instant,
// unless that request failed or the server stopped before it finished. Then the roll stays open,
// the row waits on nobody, and no button on the page sends the one request that settles it.
//
// The server already accepts a repeated ready from any participant and settles the roll then
// (`SetReady` runs `maybeAutoResolve`, handler/rolls_leverage.go), so the way out is a button that
// sends it again: "Try the roll again". Pure (no Svelte), so DiceRollPanel and rollFooter read one
// rule and the tests can pin it.

import type { DiceRoll, RollParticipant } from '#lib/api/index.js';

/** How long an open roll may sit with everyone ready before the button appears, for every participant
 *  alike. An ordinary roll settles in the request that made everyone ready, normally well under this,
 *  so the button does not flash on one; a player whose own tap failed already sees the error. */
export const RETRY_AFTER_MS = 3000;

/** The roll is open in its leverage stage with every participant ready: the state a settling that
 *  failed leaves, and the instant before an ordinary one lands. A roll with no participants is
 *  none of this (the duel's final roll has none, and is settled in the request that makes it). */
export function everyoneReady(roll: DiceRoll | null, participants: RollParticipant[]): boolean {
	if (!roll || roll.stage !== 'leverage' || participants.length === 0) return false;
	return participants.every((p) => p.is_ready);
}
