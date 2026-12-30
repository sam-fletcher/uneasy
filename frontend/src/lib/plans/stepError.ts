// stepError.ts — a plan's open step when its move does not work: what the page reads again, and the
// error line and when it is out of date. The Shake-Up's view files its line here too, under the step
// names of lib/shakeUp/shakeUpStep.ts.
import { ApiError } from '#lib/api/index.js';
import { askForTable, mayBeBehind } from '#lib/api/tableBehind.js';
import { HAND_OFF_MAX_MS } from '#lib/sync/handOff.js';
import { TABLE_RESYNCED } from '#lib/sync/ws.js';

/** The server turned the move down. A refusal saves nothing, so the server sends nothing:
 *  a page that missed the move that caused it is still on the old step, and must reread. */
export function isRefusal(err: unknown): boolean {
	return err instanceof ApiError && err.status >= 400 && err.status < 500;
}

/** Asks for the table, and resolves when it is on the page. The wait ends in any case: a load on a bad
 *  connection, or a closed socket's reconnect, can be far off. */
function tableRead(): Promise<void> {
	return new Promise((resolve) => {
		const done = () => {
			clearTimeout(timer);
			window.removeEventListener(`uneasy:${TABLE_RESYNCED}`, done);
			resolve();
		};
		const timer = setTimeout(done, HAND_OFF_MAX_MS);
		window.addEventListener(`uneasy:${TABLE_RESYNCED}`, done);
		askForTable();
	});
}

/** A panel's own read after a failed move (a duel's state, a reveal), waited for no longer than the
 *  table is, so a bad connection can't hold the button for good. */
export function waitAWhile(read: unknown): Promise<void> {
	return new Promise((resolve) => {
		const done = () => {
			clearTimeout(timer);
			resolve();
		};
		const timer = setTimeout(done, HAND_OFF_MAX_MS);
		void Promise.resolve(read).then(done, done);
	});
}

/**
 * What a form calls when its move fails, before it frees its button. If the page may be behind
 * (#lib/api/tableBehind) it loads the table, so the heading, the Waiting On bar and the form move on
 * together. Any other refusal leaves the step in front, so only the lists its choices are drawn from can
 * be old: `rereadLists` reads those.
 *
 * Await it with the form still busy: until the table is in, the old form would take another tap for a
 * move that is gone.
 */
export async function afterFailedMove(err: unknown, rereadLists: () => void): Promise<void> {
	if (mayBeBehind(err)) await tableRead();
	else if (isRefusal(err)) rereadLists();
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

/** The line once the page has been seen on `openStep`: one sent from another step is over, so it can't
 *  come back if the page returns to that step (a consent asked and lapsed, terms opened and closed). An
 *  answer still on its way is filed under no step, and is never drawn. */
export function spentError(line: StepError, openStep: string): StepError {
	return line.step === '' || line.step === openStep ? line : noError;
}

/** What to draw while `openStep` is the step on screen. */
export function shownError(line: StepError, openStep: string): string {
	return line.step === openStep ? line.text : '';
}
