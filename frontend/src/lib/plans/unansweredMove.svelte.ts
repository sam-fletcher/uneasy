// unansweredMove.svelte.ts — a move a player can owe several of (a truth, a break, a host's Make), when its
// answer is lost. The server has it or not, and the page learns which only from the done-count rising, which
// doesn't say WHICH send landed. So every send stays listed, answered ones too, until the rise covers them
// all, and an unanswered one is cleared only once the rise is greater than the number of OTHER sends that
// could account for it: every answered one, and every unanswered one of something else. In doubt the words
// and picks stay: after a send that never landed, a later one that did can be left filled in.
//
// A move with one of it needs none of this: its form goes with the step.
import { untrack } from 'svelte';
import { mayBeBehind } from '#lib/api/tableBehind.js';

interface Send {
	/** Its words and picks. */
	what: string;
	/** What the success path does; null once done. */
	landed: (() => void) | null;
	answered: boolean;
}

export class UnansweredMove {
	/** The done-count when the list was last empty, and the latest the page has. */
	#from = 0;
	#done = 0;
	/** The sends whose landing the count may not show yet, oldest first. */
	#sends: Send[] = [];

	/** Call as the move is sent, with `what` goes in it and the done-count the page has. `landed` does what
	 *  the success path does, leaving alone whatever the player has changed since. */
	sent(done: number, what: unknown, landed: () => void): void {
		this.seen(done);
		if (this.#sends.length === 0) this.#from = done;
		this.#sends.push({ what: JSON.stringify(what), landed, answered: false });
	}

	/** The server answered that it took the latest send: the form does its own clearing. */
	answered(): void {
		const latest = this.#sends.at(-1);
		if (latest) latest.answered = true;
		this.#settle();
	}

	/** The latest send failed. One the server turned down for what was in it did not land, so it comes off
	 *  the list. Any other may have. */
	failed(err: unknown): void {
		if (mayBeBehind(err) || this.#sends.at(-1)?.answered !== false) return;
		this.#sends.pop();
		this.#settle();
	}

	/** Forgets every send: they were another plan's. */
	reset(): void {
		this.#sends = [];
	}

	/** The done-count as the page has it now. */
	seen(done: number): void {
		this.#done = done;
		this.#settle();
	}

	#settle(): void {
		const rise = this.#done - this.#from;
		// Latest first: of several sends of one thing, only the latest one's `landed` is run.
		for (const send of [...this.#sends].reverse()) {
			if (send.answered || !send.landed) continue;
			const others = this.#sends.filter((s) => s.answered || s.what !== send.what).length;
			if (rise <= others) continue;
			send.landed();
			for (const s of this.#sends) if (s.what === send.what) s.landed = null;
		}
		// Every send is in the count, so none is left to account for.
		if (rise >= this.#sends.length) this.#sends = [];
	}
}

/** An UnansweredMove told of `done` as it changes. Call while a component sets up. */
export function useUnansweredMove(done: () => number): UnansweredMove {
	const move = new UnansweredMove();
	$effect(() => {
		const n = done();
		untrack(() => move.seen(n));
	});
	return move;
}

/** `sending`, for a draft whose answer may be lost: what it returns drops the draft only if it still reads
 *  as it was sent, and says whether it did. */
export function sentUnlessEdited(field: { readonly value: string; sending(): () => void }): () => boolean {
	const words = field.value;
	const sent = field.sending();
	return () => {
		if (field.value !== words) return false;
		sent();
		return true;
	};
}
