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
// and is a new move. A draft's step is saved beside it, so a tap after a reload is still no second move;
// but the sends from before are forgotten, so a refusal then leaves the words in place.
//
// A move with one of it needs none of this: its form goes with the step.
//
// A move can also be slow and not lost: the table shows it before its answer comes, the form empties, and
// the player starts the next. So a send's `landed` is run once, by whichever of the count and the answer
// (`taken`) comes first, and takes away only what still reads as it was sent.
import { untrack } from 'svelte';
import { isRefusal } from '#lib/plans/stepError.js';
import type { SavedText } from '#lib/savedText.svelte.js';

interface Send {
	/** Its words and picks. */
	what: string;
	step: number;
	/** Takes off the form what was sent and is still there; null once run. */
	landed: (() => void) | null;
	answered: boolean;
	/** An earlier copy of it went without an answer, so it may have landed whatever becomes of this one. */
	again: boolean;
	/** The server turned its step down: the next send of the same takes the count as it is. */
	spent: boolean;
}

export interface SendOptions {
	/** What goes as the step, when it isn't the done-count: a question's answered count, or the seat a
	 *  liaison's face names. */
	step?: number;
	/** The box whose words are in the move: its step is saved beside them. */
	draft?: SavedText;
	/** The server compares what is sent with what it recorded, and answers a repeat that landed. So its
	 *  refusal means no copy landed. */
	compared?: boolean;
}

/** One send, for the request that made it: its answer counts for this send, whatever was sent since. */
export interface SentMove {
	/** What goes as the step. */
	readonly step: number;
	/** The server took it: runs `landed`, unless the count already has. `done` is the count the answer
	 *  gave, where it gives one. */
	taken(done?: number): void;
	/** It failed. One the server turned down did not land, and its step is used up. With no answer it
	 *  may have. */
	failed(err: unknown): void;
}

export class UnansweredMove {
	/** The done-count when the list was last empty, and the latest the page has. */
	#from = 0;
	#done = 0;
	/** The highest count an answer has given: the page's own may not have been read again yet. */
	#told = 0;
	/** The sends whose landing the count may not show yet, oldest first. */
	#sends: Send[] = [];
	#latest: { send: Send; move: SentMove } | null = null;

	/** Call as the move is sent, with `what` goes in it and the done-count the page has. `landed` takes off
	 *  the form what was sent, leaving alone whatever the player has changed since. */
	send(done: number, what: unknown, landed: () => void, opts: SendOptions = {}): SentMove {
		const { step = done, draft, compared = false } = opts;
		this.seen(done);
		const key = JSON.stringify(what);
		let send = this.#sends.find((s) => s.what === key && s.landed && !s.answered && !s.spent);
		if (send) {
			// The same again with no answer yet: the same send, on the step it was first sent on.
			send.landed = landed;
			send.again = true;
		} else {
			const first = draft?.sentStep(key) ?? Math.max(step, this.#told);
			if (this.#sends.length === 0) this.#from = done;
			send = { what: key, step: first, landed, answered: false, again: false, spent: false };
			this.#sends.push(send);
		}
		const forgetStep = draft?.holdSentStep(key, send.step);
		const move: SentMove = {
			step: send.step,
			taken: (told) => {
				const run = send.landed;
				// Not one of these: it was another plan's, and its count says nothing here.
				if (this.#sends.includes(send)) {
					this.#spend(send.what);
					this.#took(send, told);
				}
				send.landed = null;
				run?.();
			},
			failed: (err) => {
				if (send.answered || !isRefusal(err)) return;
				forgetStep?.();
				if (send.again && !compared) {
					// The server can't tell whether an earlier copy is what passed the step: the count will.
					send.spent = true;
				} else {
					this.#sends = this.#sends.filter((s) => s !== send);
				}
				this.#settle();
			},
		};
		this.#latest = { send, move };
		return move;
	}

	/** `send`, for a form that answers for its latest send and clears itself on success
	 *  (SimultaneousRevealInput). Returns the step to send. */
	sent(done: number, what: unknown, landed: () => void, opts: SendOptions = {}): number {
		return this.send(done, what, landed, opts).step;
	}

	/** The server answered that it took the latest send, and the form does its own clearing. */
	answered(done?: number): void {
		if (this.#latest) this.#took(this.#latest.send, done);
	}

	/** The latest send failed. */
	failed(err: unknown): void {
		this.#latest?.move.failed(err);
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

	#took(send: Send, done?: number): void {
		send.answered = true;
		if (done != null) this.#told = Math.max(this.#told, done);
		this.#settle();
	}

	/** Every send of one thing has had its form cleared. */
	#spend(what: string): void {
		for (const s of this.#sends) if (s.what === what) s.landed = null;
	}

	#settle(): void {
		const rise = this.#done - this.#from;
		// Latest first: of several sends of one thing, only the latest one's `landed` is run.
		for (const send of [...this.#sends].reverse()) {
			if (send.answered || !send.landed) continue;
			const others = this.#sends.filter((s) => s.answered || s.what !== send.what).length;
			if (rise <= others) continue;
			send.landed();
			this.#spend(send.what);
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
