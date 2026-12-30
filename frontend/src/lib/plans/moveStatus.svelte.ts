// moveStatus.svelte.ts — a control's busy state, and the line of a lost answer, held outside its component.
// ResolvingCard rebuilds what is drawn under a watcher's copy when the copy moves to the next player, so a
// request that failed, or is still out, would otherwise leave a filled form with a live button and no word of
// it. Module state (lib/plans/festivityDraft) outlives that, and a panel leaving the page for a nested duel.
//
// Only the line of an answer that never came belongs here: the move may still be owed. A refusal speaks of the
// table as it was, and would come back over a form it is no longer true of, so it stays with its component.
//
// Busy is filed under what may have one request out; the line under what it speaks of (a plan's host Makes,
// a guest's turn or hold), so it is not drawn over another. It lasts until the next send, or until the form
// sees its move land (`clear`).
import { SvelteSet } from 'svelte/reactivity';

export class MoveStatus {
	#out = new SvelteSet<string>();
	#line = $state.raw({ move: '', text: '' });

	busy(key: string): boolean {
		return this.#out.has(key);
	}

	/** Call as the request is sent. False while one is out under `key`: don't send. */
	start(key: string): boolean {
		if (this.#out.has(key)) return false;
		this.#out.add(key);
		this.#line = { move: '', text: '' };
		return true;
	}

	/** The request is over. Frees only its own button. */
	end(key: string): void {
		this.#out.delete(key);
	}

	fail(move: string, text: string): void {
		this.#line = { move, text };
	}

	line(move: string): string {
		return this.#line.move === move ? this.#line.text : '';
	}

	/** The line is over: its move landed. */
	clear(move: string): void {
		if (this.#line.move === move) this.#line = { move: '', text: '' };
	}
}
