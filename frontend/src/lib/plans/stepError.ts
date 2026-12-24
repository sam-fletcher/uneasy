// stepError.ts — the error line of a plan's open step, and when it is out of date. The Shake-Up's
// view files its line here too, under the step names of lib/shakeUpStep.ts.
import { ApiError } from '#lib/api/index.js';

/** The server turned the move down. A refusal saves nothing, so the server sends nothing:
 *  a page that missed the move that caused it is still on the old step, and must reread. */
export function isRefusal(err: unknown): boolean {
	return err instanceof ApiError && err.status >= 400 && err.status < 500;
}

/** The line, and the step it speaks of. */
export interface StepError {
	step: string;
	text: string;
}

export const noError: StepError = { step: '', text: '' };

/**
 * A step writes its line twice a move: '' as it sends, then the answer's message. The
 * message speaks of the step that sent it, and the page may have moved on by the time it
 * arrives (another tab's move reaches the page before this one is refused). So every step
 * must clear the line as it sends: a message written without that is filed under the last
 * sender's step, and is not drawn if the open step is another.
 */
export function writeError(line: StepError, text: string, openStep: string): StepError {
	return { step: text === '' ? openStep : line.step, text };
}

/** What to draw while `openStep` is the step on screen. */
export function shownError(line: StepError, openStep: string): string {
	return line.step === openStep ? line.text : '';
}
