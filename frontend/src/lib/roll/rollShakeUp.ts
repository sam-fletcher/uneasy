// rollShakeUp.ts — what the roll's sheet says for a Shake-Up roll (DECISIONS "The roll's sheet"):
// no plan, no difficulty and no MAKE or MAR, only the tokens the dice gave and what comes next.
// Names are slots (lib/slotText.ts). Pure.
//
// The sheet rises by itself for its roller alone (owner, 2026-12-28); anyone else opens it from its
// line in the chat, so every sentence here reads from any seat.

import type { DiceRoll, ShakeUpNext } from '#lib/api/index.js';
import { BACK_TO_TABLE, type CurrentStep, type NextButton } from './rollNext.js';
import { playerSlot, possessiveSlot } from '#lib/slotText.js';
import { capitalise } from '#lib/table/stepHeading.js';

const act = (roll: DiceRoll) => capitalise(roll.shake_up_category ?? '');

/** "The roll · Esteem" to its roller; to anyone else it says whose, as a festivity's does, since
 *  several players roll in one act. */
export function shakeUpTitle(roll: DiceRoll, viewerID: number | null): string {
	const whose = roll.actor_id === viewerID ? 'The roll' : `${possessiveSlot(playerSlot(roll.actor_id))} roll`;
	return `${whose} · ${act(roll)}`;
}

/** The answer, in two lines: "3 tokens", "for Esteem". A token for each different face. */
export function shakeUpVerdict(roll: DiceRoll, tokens: number): { tokens: string; forAct: string } {
	return { tokens: `${tokens} token${tokens === 1 ? '' : 's'}`, forAct: `for ${act(roll)}` };
}

export function shakeUpNextSentence(next: ShakeUpNext, viewerID: number | null): string {
	const mine = next.player_id === viewerID;
	if (next.spending) return `Next, the spending starts, with ${mine ? 'you' : playerSlot(next.player_id)}.`;
	return mine ? 'Next, you roll.' : `Next, ${playerSlot(next.player_id)} rolls.`;
}

/** The button at the sheet's foot: the spending step's heading when the spending this roll led to is
 *  open and starts with the viewer, else "Back to the table". */
export function shakeUpButton({
	roll,
	next,
	viewerID,
	step,
}: {
	roll: DiceRoll;
	/** Null until the server has said. */
	next: ShakeUpNext | null;
	viewerID: number | null;
	step: CurrentStep | null;
}): NextButton {
	const spending = next?.spending === true && next.player_id === viewerID;
	if (!spending || !step?.yours || !step.label || step.spendingIn !== roll.shake_up_category) {
		return { label: BACK_TO_TABLE, toStep: false };
	}
	return { label: step.label, toStep: true };
}
