// stepLine.svelte.ts — an error line held under the step it was sent from (#lib/plans/stepError), for a
// component to hand down as `bind:error={line.text}`. A child clears it as it sends, which files it; an
// answer that arrives after the page has moved on, even after the child has gone, is not drawn.
import { untrack } from 'svelte';
import { noError, shownError, writeError, type StepError } from './stepError';

export class StepLine {
	#line = $state.raw<StepError>(noError);
	readonly #openStep: () => string;

	constructor(openStep: () => string) {
		this.#openStep = openStep;
	}

	get text(): string {
		return shownError(this.#line, this.#openStep());
	}

	// Untracked: a child may clear its line from an effect, which must not then re-run on the line.
	set text(text: string) {
		untrack(() => (this.#line = writeError(this.#line, text, this.#openStep())));
	}
}
