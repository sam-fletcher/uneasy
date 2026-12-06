// The preparation step's eligibility answers (GET /plan-eligibility: the focus
// player's, whoever asks): how they are fetched, and what makes them stale.
// PlanPanel owns the reactive state and the two effects; this holds the rules, as
// plain code, so they can be tested without a DOM.
//
// WHEN THE ANSWERS ARE THROWN AWAY, AND WHEN THEY ARE ONLY REFETCHED.
//   a new STEP (another row, another focus player): `reset()`. The old answers
//     belonged to the last step, so they are cleared.
//   the same step with changed inputs (`eligibilityInputsKey` below: a plan was
//     added or fell through, the ending was settled): `load()` again. The old
//     answers stay on screen until the new ones land, so the rows don't flicker.
//     This matters because the panel stays mounted through a delay reveal: a Make
//     War that falls through its vote must bring ATTEMPTED and fresh rank marks.
//
// A slow answer never lands after a newer request or a new step (sequence
// number: the "slow fetch rolls the panel back" bug shape). A failure is reported
// and not retried by itself; the panel offers a button that calls `load()`.

import type { Plan, PlanEligibilityResponse, PlanToken } from '#lib/api/index.js';

export class EligibilityLoader {
	private seq = 0;

	constructor(
		private readonly fetchAnswers: () => Promise<PlanEligibilityResponse>,
		private readonly onData: (data: PlanEligibilityResponse | null) => void,
		private readonly onError: (message: string) => void,
	) {}

	/** A new step: forget the last one's answers and any request still in flight. */
	reset(): void {
		this.seq++;
		this.onData(null);
		this.onError('');
	}

	/** Fetch. Keeps whatever is on screen until the answer lands. */
	async load(): Promise<void> {
		const mine = ++this.seq;
		this.onError('');
		try {
			const res = await this.fetchAnswers();
			if (mine === this.seq) this.onData(res);
		} catch (e) {
			if (mine === this.seq) this.onError(e instanceof Error ? e.message : 'Could not load eligibility.');
		}
	}
}

/**
 * What the answers were computed from, other than the row and the focus player:
 * the plans (and their status: a plan that falls through is cancelled), the plan
 * tokens, whether the preparation step is on screen, and the ending mode. When
 * this changes within a step the answers are fetched again.
 */
export function eligibilityInputsKey(input: {
	plans: Pick<Plan, 'id' | 'status'>[];
	planTokens: Pick<PlanToken, 'plan_type' | 'player_id'>[];
	suppressPrep: boolean;
	endingMode: string | null;
}): string {
	return [
		input.plans.map((p) => `${p.id}:${p.status}`).join(','),
		input.planTokens.map((t) => `${t.plan_type}:${t.player_id}`).join(','),
		input.suppressPrep ? 'hidden' : 'shown',
		input.endingMode ?? '',
	].join('|');
}
