// Which step of the Shake-Up's spending turn the screen is drawn from, so that what the player did on
// one step (a half-made pick, an answer the server took, a refusal) is never carried into the next.
//
// The screen is redrawn from reads it makes itself, and a move's answer, its broadcast and the read that
// follows land in any order. So nothing is "cleared when the answer comes": each thing is filed under
// the step it was made on, taken before the await, and counts only while that step is still on screen.
// A refusal's line is filed with lib/plans/stepError.ts, as the plan panels file theirs.

export interface StepState {
	/** The act, as the snapshot names it. */
	act: string | null;
	spendID: number | null;
	/** Whose turn it is to choose, and the tokens they hold: only read while no spend is open. */
	actorID: number | null;
	actorTokens: number;
}

/** An open spend is a step of its own. Otherwise the step is one turn to choose: announcing costs a
 *  token, so the same player's next turn in the same act has a different count. */
export function stepKey(s: StepState): string {
	return s.spendID != null ? `spend:${s.spendID}` : `choice:${s.act}:${s.actorID}:${s.actorTokens}`;
}

/** Something that belongs to the step it was made on. */
export interface OfStep<T> {
	step: string;
	value: T;
}

/** `held`'s value while its step is still the one on screen, else null. */
export function onStep<T>(held: OfStep<T> | null, step: string): T | null {
	return held?.step === step ? held.value : null;
}

/** Which body the open step draws, as ShakeUpView's `{#if}` chain does: the card settles the next one in
 *  when this changes right after the viewer's own move (shared/StepCell.svelte). '' is none. */
export function shakeUpBody(step: number | null, spendOpen: boolean, reacting: boolean, screenTurn: boolean) {
	if (step === 1) return 'roll';
	if (step !== 2) return '';
	if (spendOpen) return reacting ? 'react' : 'pay';
	return screenTurn ? 'announce' : 'wait';
}
