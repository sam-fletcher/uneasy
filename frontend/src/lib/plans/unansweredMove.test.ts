import { describe, expect, it, vi } from 'vitest';
import { sentUnlessEdited, UnansweredMove } from './unansweredMove.svelte';
import { SavedText } from '#lib/savedText.svelte.js';
import { ApiError } from '#lib/api/index.js';

describe('a move whose answer was lost', () => {
	const held = () => {
		const move = new UnansweredMove();
		const landed = vi.fn();
		move.sent(1, 'A', landed);
		return { move, landed };
	};
	/** A send and, with it still out, another. */
	const two = (second = 'B') => {
		const { move, landed } = held();
		const next = vi.fn();
		move.sent(1, second, next);
		return { move, landed, next };
	};
	const refused = new ApiError('not that one', 422);

	it('has landed once the done-count passes what it was at the send, however late that is', () => {
		const { move, landed } = held();
		move.seen(1);
		expect(landed).not.toHaveBeenCalled();
		move.seen(2);
		move.seen(3);
		expect(landed).toHaveBeenCalledTimes(1);
	});

	it('is left to the success path when the server answered that it took it', () => {
		const { move, landed } = held();
		move.answered();
		move.seen(2);
		expect(landed).not.toHaveBeenCalled();
	});

	it('the same thing sent twice clears on one landing', () => {
		const { move, next } = two('A');
		move.seen(2);
		expect(next).toHaveBeenCalledTimes(1);
	});

	it('two different things wait for two landings: one rise may be either of theirs', () => {
		const { move, landed, next } = two();
		move.seen(2);
		expect(landed).not.toHaveBeenCalled();
		expect(next).not.toHaveBeenCalled();
		move.seen(3);
		expect(landed).toHaveBeenCalledTimes(1);
		expect(next).toHaveBeenCalledTimes(1);
	});

	it('counts from the first of them, though a later one was sent after a landing', () => {
		const { move, landed } = two();
		move.seen(2);
		move.sent(2, 'C', vi.fn());
		move.seen(3);
		expect(landed).not.toHaveBeenCalled();
		move.seen(4);
		expect(landed).toHaveBeenCalledTimes(1);
	});

	it('does not wait for one the server turned down for what was in it', () => {
		const { move, next } = two();
		move.failed(refused);
		move.seen(2);
		expect(next).not.toHaveBeenCalled(); // its words are the refused ones

		const first = new UnansweredMove();
		first.sent(1, 'A', next);
		first.failed(refused);
		first.seen(2); // another tab's move
		expect(next).not.toHaveBeenCalled();
	});

	it('takes a rise that came before the refusal that leaves one to wait for', () => {
		const { move, landed } = two();
		move.seen(2);
		move.failed(refused);
		expect(landed).toHaveBeenCalledTimes(1);
	});

	it('still waits for a thing refused on its second send: the first may have landed', () => {
		const { move, landed } = two('A');
		move.failed(refused);
		move.seen(2);
		expect(landed).toHaveBeenCalledTimes(1);
	});

	it('two rises after A, A and C prove an A landed, and may both be As: C waits', () => {
		const { move, landed, next } = two('A');
		const last = vi.fn();
		move.sent(1, 'C', last);
		move.seen(3);
		expect(next).toHaveBeenCalledTimes(1);
		expect(landed).not.toHaveBeenCalled();
		expect(last).not.toHaveBeenCalled();
	});

	it("an answered send keeps its place until the count shows it, so its rise isn't taken for the next", () => {
		const { move } = held();
		move.answered(); // the load that will show it is still out
		const next = vi.fn();
		move.sent(1, 'B', next);
		move.seen(2);
		expect(next).not.toHaveBeenCalled();
		move.seen(3);
		expect(next).toHaveBeenCalledTimes(1);
	});

	// The next three turn on identical words, which the every-order test below cannot tell apart.
	it('counts an answered send, though the next one carries the same words', () => {
		const { move } = held();
		move.answered(); // the load that will show it is still out
		const next = vi.fn();
		move.sent(1, 'A', next);
		move.seen(2);
		expect(next).not.toHaveBeenCalled();
	});

	it("leaves an answered send's own form to the success path", () => {
		const { move, landed } = held();
		const retry = vi.fn();
		move.sent(1, 'A', retry);
		move.answered();
		move.seen(3);
		expect(retry).not.toHaveBeenCalled();
		expect(landed).toHaveBeenCalledTimes(1);
	});

	it('starts over once the count has covered every send', () => {
		const { move } = held();
		move.seen(2);
		const next = vi.fn();
		move.sent(2, 'A', next);
		move.seen(2);
		expect(next).not.toHaveBeenCalled();
		move.seen(3);
		expect(next).toHaveBeenCalledTimes(1);
	});

	it("forgets another plan's sends", () => {
		const { move, landed } = held();
		move.reset();
		move.seen(2);
		expect(landed).not.toHaveBeenCalled();
	});

	it.each([
		['no answer', new ApiError('no network', 0)],
		['a failed server', new ApiError('broke', 500)],
		['an already-done refusal', new ApiError('already done', 409)],
	])('still waits after %s', (_, err) => {
		const { move, landed } = held();
		move.failed(err);
		move.seen(2);
		expect(landed).toHaveBeenCalledTimes(1);
	});
});

describe('every order of up to four sends and the loads between them', () => {
	// What becomes of a send. 'late' landed, but not until after everything else; 'dropped' never reached the
	// server. Both, like 'lost', look the same to the page: no answer.
	const OUTCOMES = ['answered', 'lost', 'late', 'dropped', 'refused'] as const;
	type Outcome = (typeof OUTCOMES)[number];
	const noAnswer = new ApiError('no network', 0);
	const refused = new ApiError('not that one', 422);

	/** Every way the sends can repeat one another's words: 'A', 'AA' 'AB', 'AAA' 'AAB' 'ABA' … */
	const wordings = (n: number): string[] =>
		n === 0 ? [''] : wordings(n - 1).flatMap((w) => [...new Set(w + 'ABCD'[new Set(w).size])].map((c) => w + c));
	const outcomes = (n: number): Outcome[][] =>
		n === 0 ? [[]] : outcomes(n - 1).flatMap((o) => OUTCOMES.map((one) => [...o, one]));

	/** Plays one order. A load may arrive while each send is out, the server done with it, and after its
	 *  answer or failure (bits of `loads`), and one always comes at the end. */
	function play(words: string, ends: Outcome[], loads: number) {
		const move = new UnansweredMove();
		let server = 0;
		let page = 0;
		const landed = new Set<string>();
		const cleared = new Set<string>();
		let wrong = false;
		const load = () => {
			page = server;
			move.seen(page);
		};
		const land = (w: string) => {
			server++;
			landed.add(w);
		};
		ends.forEach((end, i) => {
			const w = words[i]!;
			move.sent(page, w, () => {
				cleared.add(w);
				wrong ||= !landed.has(w);
			});
			if (end === 'answered' || end === 'lost') land(w);
			if (loads & (1 << (2 * i))) load();
			if (end === 'answered') move.answered();
			else move.failed(end === 'refused' ? refused : noAnswer);
			if (loads & (1 << (2 * i + 1))) load();
		});
		ends.forEach((end, i) => end === 'late' && land(words[i]!));
		load();
		return { wrong, cleared };
	}

	it('never clears words that did not land, and always clears a single lost send that did', () => {
		let orders = 0;
		const failures = new Set<string>();
		for (let n = 1; n <= 4; n++) {
			for (const words of wordings(n)) {
				for (const ends of outcomes(n)) {
					const unanswered = ends.flatMap((end, i) => (end === 'answered' || end === 'refused' ? [] : [i]));
					const single = unanswered.length === 1 && ends[unanswered[0]!] !== 'dropped' ? unanswered[0]! : null;
					for (let loads = 0; loads < 1 << (2 * n); loads++) {
						orders++;
						const { wrong, cleared } = play(words, ends, loads);
						if (wrong) failures.add(`cleared words that did not land: ${words} ${ends.join()}`);
						if (single != null && !cleared.has(words[single]!)) {
							failures.add(`kept a single lost send that landed: ${words} ${ends.join()}`);
						}
					}
				}
			}
		}
		expect(orders).toBeGreaterThan(2_000_000);
		expect([...failures].slice(0, 8)).toEqual([]);
		// Over two million orders take 2 to 4 s on CI, too near the usual 5 s limit on a slow machine.
	}, 30_000);
});

describe("a lost send's draft", () => {
	it('is dropped if it still reads as sent', () => {
		const text = new SavedText(() => null);
		text.value = 'The wells are salted.';
		const drop = sentUnlessEdited(text);
		expect(drop()).toBe(true);
		expect(text.value).toBe('');
	});

	it('is kept once the player has changed the words', () => {
		const text = new SavedText(() => null);
		text.value = 'The wells are salted.';
		const drop = sentUnlessEdited(text);
		text.value = 'The bridge is down.';
		expect(drop()).toBe(false);
		expect(text.value).toBe('The bridge is down.');
	});
});
