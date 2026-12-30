// The preparation step's eligibility answers (GET /plan-eligibility: the focus
// player's, whoever asks): how they are fetched, and what makes them stale.
// They arrive with the step (the row state's `plan_eligibility`), and the panel
// asks only when a row state came without them: the server could not read them.
// PlanPanel owns the reactive state and what triggers each fetch; this holds the
// rules, as plain code, so they can be tested without a DOM.
//
// WHEN THE ANSWERS ARE THROWN AWAY, AND WHEN THEY ARE ONLY REFETCHED.
//   a new STEP (another row, another focus player): `reset()`. The old answers
//     belonged to the last step, so they are cleared.
//   the same step with changed inputs (`eligibilityInputsKey` below: a plan was
//     added or fell through, the ending was settled): `load()` again. The old
//     answers stay on screen until the new ones land, so the rows don't flicker.
//     This matters because the panel stays mounted through a delay reveal: a Make
//     War that falls through its vote must bring ATTEMPTED and fresh rank marks.
//   the page read the table again (a phone that was away): `reread()`. Nothing is
//     cleared, so an open row and the picks in its form stay.
//   the same step, and a row state without the answers after one with them: the
//     ones it brought stay (`keep()`), and `ask()` is as quiet as a reread while
//     nothing they were computed from has changed.
//
// A slow answer never lands after a newer request or a new step (sequence
// number: the "slow fetch rolls the panel back" bug shape). A failure is reported
// and not retried by itself; the panel offers a button that calls `load()`, and
// the next `reread()` tries too. The one failure not reported is a `reread()` over
// answers that nothing has changed: they stay, and the rows with them.

import type { Plan, PlanEligibilityResponse, PlanToken } from '#lib/api/index.js';

export class EligibilityLoader {
	private seq = 0;
	/** Answers for this step are on screen. */
	private held = false;
	/** A `load()` that no answer has met yet: what is on screen may be out of date. */
	private owed = false;
	/** The row state's answers, and what they were computed from (`eligibilityInputsKey`). */
	private kept: { data: PlanEligibilityResponse; inputs: string } | null = null;
	/** Those of a step since left: a resync can name the new step while the old row state is still here. */
	private left: PlanEligibilityResponse | null = null;

	constructor(
		private readonly fetchAnswers: () => Promise<PlanEligibilityResponse>,
		private readonly onData: (data: PlanEligibilityResponse | null) => void,
		private readonly onError: (message: string) => void,
	) {}

	/** A new step: forget the last one's answers and any request still in flight. */
	reset(): void {
		this.seq++;
		this.held = false;
		this.owed = false;
		this.left = this.kept?.data ?? this.left;
		this.kept = null;
		this.onData(null);
		this.onError('');
	}

	/** The row state brought the answers. They are held, so a later one without them leaves the rows. */
	keep(data: PlanEligibilityResponse, inputs: string): void {
		if (data === this.left) return;
		this.seq++;
		this.held = true;
		this.owed = false;
		this.kept = { data, inputs };
		this.onError('');
		this.onData(data);
	}

	/** The panel has to ask for itself: quietly if the row state's answers are still for these inputs. */
	ask(inputs: string): Promise<void> {
		return inputs === this.kept?.inputs ? this.reread() : this.load();
	}

	/** Fetch. Keeps whatever is on screen until the answer lands. */
	async load(): Promise<void> {
		this.owed = true;
		this.onError('');
		await this.read(false);
	}

	/** Fetch after the page has reloaded the table, or to check answers that are held. A failure leaves the screen as it is, unless a
	 *  change is still unanswered or there is nothing to leave. */
	async reread(): Promise<void> {
		await this.read(true);
	}

	private async read(quiet: boolean): Promise<void> {
		const mine = ++this.seq;
		try {
			const res = await this.fetchAnswers();
			if (mine !== this.seq) return;
			this.held = true;
			this.owed = false;
			this.onError('');
			this.onData(res);
		} catch (e) {
			// A resync's reread over answers that no change is waiting on fails in silence, and is not asked
			// again until the next resync: the rows are usable as they are, the server judges a prepare for
			// itself, and a changed plan or token still loads out loud.
			if (mine !== this.seq || (quiet && this.held && !this.owed)) return;
			this.onError(e instanceof Error ? e.message : 'Could not load eligibility.');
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
