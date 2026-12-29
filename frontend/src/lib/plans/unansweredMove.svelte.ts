// unansweredMove.svelte.ts — a move a player can owe several of (a truth, a break, a host's Make), when its
// answer is lost. The server has it or not, and the page does two things about that.
//
// It clears the form once the count of moves done shows the send landed. The count rising doesn't say WHICH
// send landed, so every send stays listed, answered ones too, until the rise covers them all, and an
// unanswered one is cleared only once the rise is greater than the number of OTHER sends that could account
// for it: every answered one, and every unanswered one of something else. In doubt the words and picks stay:
// after a send that never landed, a later one that did can be left filled in.
//
// And if the form is tapped again before that (the load is late), it must not be a second move. So each send
// says its `step`: the count done when these words and picks were FIRST sent, held while no answer comes.
// The server answers a repeat of a move it has, and refuses a step it has passed (handler/move_step.go).
// Once the page shows the first landed, or the server has answered, the same again takes the count as it is
// and is a new move. A draft's step is saved beside it, so this holds through a reload.
//
// A move with one of it needs none of this: its form goes with the step.
import { untrack } from 'svelte';
import { isRefusal } from '#lib/plans/stepError.js';
import type { SavedText } from '#lib/savedText.svelte.js';

interface Send {
	/** Its words and picks. */
	what: string;
	step: number;
	/** What the success path does; null once done. */
	landed: (() => void) | null;
	answered: boolean;
	/** An earlier copy of it went without an answer, so it may have landed whatever becomes of this one. */
	again: boolean;
	/** The server turned its step down: the next send of the same takes the count as it is. */
	spent: boolean;
}

export interface SendOptions {
	/** What goes as the step, when it isn't the done-count (an answered count, a liaison's seat). Only for
	 *  a `compared` move: otherwise the step is read back as a done-count. */
	step?: number;
	/** The box whose words are in the move: its step is saved beside them. */
	draft?: SavedText;
	/** The server compares what is sent with what it recorded, and answers a repeat that landed. So its
	 *  refusal means no copy landed. */
	compared?: boolean;
}

export class UnansweredMove {
	/** The done-count when the list was last empty, and the latest the page has. */
	#from = 0;
	#done = 0;
	/** The highest count an answer has given: the page's own may not have been read again yet. */
	#told = 0;
	/** The sends whose landing the count may not show yet, oldest first. */
	#sends: Send[] = [];
	#latest: { send: Send; draft?: SavedText; compared: boolean } | null = null;

	/** Call as the move is sent, with `what` goes in it and the done-count the page has. `landed` does what
	 *  the success path does, leaving alone whatever the player has changed since. Returns the step to send. */
	sent(done: number, what: unknown, landed: () => void, opts: SendOptions = {}): number {
		const { step = done, draft, compared = false } = opts;
		this.seen(done);
		const key = JSON.stringify(what);
		let send = this.#sends.find((s) => s.what === key && s.landed && !s.answered && !s.spent);
		if (send) {
			// The same again with no answer yet: the same send, on the step it was first sent on.
			send.landed = landed;
			send.again = true;
		} else {
			const first = Math.max(step, this.#told);
			const saved = draft?.sentStep(key) ?? null;
			if (this.#sends.length === 0) this.#from = done;
			send = { what: key, step: saved ?? first, landed, answered: false, again: saved != null, spent: false };
			this.#sends.push(send);
		}
		draft?.holdSentStep(key, send.step);
		this.#latest = { send, draft, compared };
		return send.step;
	}

	/** The server answered that it took the latest send: the form does its own clearing. `done` is the count
	 *  the answer gave, where it gives one. */
	answered(done?: number): void {
		if (this.#latest) this.#latest.send.answered = true;
		if (done != null) this.#told = Math.max(this.#told, done);
		this.#settle();
	}

	/** The latest send failed. One the server turned down did not land, and its step is used up. With no
	 *  answer it may have. */
	failed(err: unknown): void {
		if (!this.#latest || this.#latest.send.answered || !isRefusal(err)) return;
		const { send, draft, compared } = this.#latest;
		draft?.forgetSentStep();
		if (send.again && !compared) {
			// The server can't tell whether an earlier copy is what passed the step: the count will.
			send.spent = true;
			this.#from = Math.min(this.#from, send.step);
		} else {
			this.#sends = this.#sends.filter((s) => s !== send);
		}
		this.#settle();
	}

	/** Forgets every send: they were another plan's. */
	reset(): void {
		this.#sends = [];
		this.#latest = null;
		this.#told = 0;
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
