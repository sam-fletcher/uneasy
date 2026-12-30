import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UnansweredMove } from './unansweredMove.svelte';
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
		const { move, next } = two('A');
		move.failed(refused);
		move.seen(2);
		expect(next).toHaveBeenCalledTimes(1);
	});

	it('two copies of one thing carry one step, so two rises after A, A and C are an A and a C', () => {
		const { move, next } = two('A');
		const last = vi.fn();
		move.sent(1, 'C', last);
		move.seen(3);
		expect(next).toHaveBeenCalledTimes(1);
		expect(last).toHaveBeenCalledTimes(1);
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

	it("leaves an answered retry's form to the success path, the first copy's with it", () => {
		const { move, landed } = held();
		const retry = vi.fn();
		move.sent(1, 'A', retry);
		move.answered(2);
		move.seen(3);
		expect(retry).not.toHaveBeenCalled();
		expect(landed).not.toHaveBeenCalled();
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
	])('still waits after %s', (_, err) => {
		const { move, landed } = held();
		move.failed(err);
		move.seen(2);
		expect(landed).toHaveBeenCalledTimes(1);
	});
});

// The server's half: handler/move_step.go.
describe('the step a move goes with', () => {
	const noAnswer = new ApiError('no network', 0);
	const stale = new ApiError('that choice is already recorded', 409);
	const none = () => {};

	it('is the done-count, held while the same move has no answer', () => {
		const move = new UnansweredMove();
		expect(move.sent(1, 'A', none)).toBe(1);
		move.failed(noAnswer);
		// The count has risen, but with B out too it may be B's.
		move.sent(1, 'B', none);
		move.failed(noAnswer);
		expect(move.sent(2, 'A', none)).toBe(1);
	});

	it('is a new one once the page shows the first landed', () => {
		const move = new UnansweredMove();
		move.sent(1, 'A', none);
		move.failed(noAnswer);
		move.seen(2);
		expect(move.sent(2, 'A', none)).toBe(2);
	});

	it('is a new one once the server has answered, though the page has not read the count', () => {
		const move = new UnansweredMove();
		move.sent(1, 'A', none);
		move.answered(2);
		expect(move.sent(1, 'A', none)).toBe(2);
	});

	it.each([
		['compared', true],
		['not compared', false],
	])('is a new one after a refusal, when %s', (_, compared) => {
		const move = new UnansweredMove();
		move.sent(1, 'A', none, { compared });
		move.failed(noAnswer);
		move.sent(1, 'A', none, { compared });
		move.failed(stale);
		expect(move.sent(2, 'A', none, { compared })).toBe(2);
	});

	describe('through a reload', () => {
		const box = () => new SavedText(() => 'uneasy:text:1:2:plan:3:truth');
		const typed = (words = 'The wells are salted.') => {
			const draft = box();
			draft.value = words;
			return draft;
		};
		const send = (draft: SavedText, done: number, picked = 'A', landed = none) =>
			new UnansweredMove().sent(done, [picked, draft.value], landed, { draft });

		beforeEach(() => {
			const map = new Map<string, string>();
			vi.stubGlobal('window', {
				localStorage: {
					getItem: (k: string) => map.get(k) ?? null,
					setItem: (k: string, v: string) => map.set(k, v),
					removeItem: (k: string) => map.delete(k),
				},
			});
		});
		afterEach(() => vi.unstubAllGlobals());

		it('is the one the draft was first sent on', () => {
			send(typed(), 0);
			expect(send(box(), 1)).toBe(0);
		});

		it('is a new one for other words, or other picks under the same ones', () => {
			send(typed(), 0);
			expect(send(box(), 1, 'B')).toBe(1);
			expect(send(typed('The bridge is down.'), 2)).toBe(2);
		});

		it('is a new one once a send was turned down', () => {
			const move = new UnansweredMove();
			const draft = typed();
			move.sent(0, ['A', draft.value], none, { draft });
			move.failed(stale);
			expect(send(box(), 1)).toBe(1);
		});

		// A landed and lost, the words changed to B and lost too, then a reload: A's rise isn't B's.
		it.each([
			['once', 0],
			['again after no answer', 1],
		])('keeps words that never arrived when tapped %s after a reload and refused', (_, unanswered) => {
			send(typed(), 0);
			send(typed('The bridge is down.'), 0, 'B');
			const move = new UnansweredMove();
			const landed = vi.fn();
			const draft = box();
			const tap = () => move.sent(1, ['B', draft.value], landed, { draft });
			for (let i = 0; i < unanswered; i++) {
				expect(tap()).toBe(0);
				move.failed(noAnswer);
			}
			expect(tap()).toBe(0);
			move.failed(stale);
			expect(landed).not.toHaveBeenCalled();
			expect(tap()).toBe(1); // the next tap is a move of its own
		});
	});
});

describe('every order of up to four sends and the loads between them', () => {
	// What becomes of a send. 'late' arrives after everything else; 'dropped' never does. Both, like 'lost',
	// look the same to the page: no answer. 'refused' is one the server turns down for what is in it.
	const OUTCOMES = ['answered', 'lost', 'late', 'dropped', 'refused'] as const;
	type Outcome = (typeof OUTCOMES)[number];
	const noAnswer = new ApiError('no network', 0);
	const refused = new ApiError('not that one', 422);
	// The server's three ways with a second copy (handler/move_step.go): a step, and the same words at it are
	// answered as taken; a step, and any passed one is refused; no step, the thing it names being spent.
	type Server = 'compared' | 'counted' | 'once';

	/** Every way the sends can repeat one another's words: 'A', 'AA' 'AB', 'AAA' 'AAB' 'ABA' … */
	const wordings = (n: number): string[] =>
		n === 0 ? [''] : wordings(n - 1).flatMap((w) => [...new Set(w + 'ABCD'[new Set(w).size])].map((c) => w + c));
	const outcomes = (n: number): Outcome[][] =>
		n === 0 ? [[]] : outcomes(n - 1).flatMap((o) => OUTCOMES.map((one) => [...o, one]));

	/** Plays one order. A load may arrive while each send is out, the server done with it, and after its
	 *  answer or failure (bits of `loads`), and one always comes at the end. */
	function play(server: Server, words: string, ends: Outcome[], loads: number) {
		const move = new UnansweredMove();
		const kept: string[] = [];
		let page = 0;
		const cleared = new Set<string>();
		/** Words the player has been told are in: by an answer, a cleared form, or a refusal of a copy. */
		const told = new Set<string>();
		const acknowledged = new Set<string>();
		let wrong = false;
		let doubled = false;
		const load = () => {
			page = kept.length;
			move.seen(page);
		};
		/** The server has this copy's move already: it says so rather than look at what is in it. */
		const has = (w: string, step: number) => (server === 'once' ? kept.includes(w) : step !== kept.length);
		/** Whether the server answers a copy as taken. */
		const arrive = (w: string, step: number, knew: boolean) => {
			if (has(w, step)) {
				if (server === 'compared' && kept[step] === w) return true;
				if (kept.includes(w)) told.add(w);
				return false;
			}
			doubled ||= kept.includes(w) && !knew;
			kept.push(w);
			return true;
		};
		let late: { w: string; arrives: () => void }[] = [];
		ends.forEach((end, i) => {
			const w = words[i]!;
			const knew = told.has(w);
			const landed = () => {
				cleared.add(w);
				told.add(w);
				wrong ||= !kept.includes(w);
			};
			const step = move.sent(page, w, landed, { compared: server === 'compared' });
			// One the server would turn down for what is in it, it answers as above if it has the move.
			const arrives = end === 'answered' || end === 'lost' || (end === 'refused' && has(w, step));
			const took = arrives && arrive(w, step, knew);
			if (end === 'late') late.push({ w, arrives: () => arrive(w, step, knew) });
			// What is turned down is turned down for a copy still on its way too.
			if (end === 'refused' && !took) late = late.filter((copy) => copy.w !== w);
			if (loads & (1 << (2 * i))) load();
			if ((end === 'answered' || end === 'refused') && took) {
				acknowledged.add(w);
				told.add(w);
				move.answered(server === 'once' ? undefined : kept.length);
			} else {
				move.failed(end === 'refused' || end === 'answered' ? refused : noAnswer);
			}
			if (loads & (1 << (2 * i + 1))) load();
		});
		late.forEach((copy) => copy.arrives());
		load();
		return { wrong, doubled, kept, cleared, acknowledged };
	}

	it.each<Server>(['compared', 'counted', 'once'])(
		'a %s move never lands twice unawares, and only what landed is cleared',
		(server) => {
			let orders = 0;
			const failures = new Set<string>();
			for (let n = 1; n <= 4; n++) {
				for (const words of wordings(n)) {
					for (const ends of outcomes(n)) {
						// The words of the sends that went without an answer and may have arrived.
						const unanswered = new Set(ends.flatMap((end, i) => (end === 'lost' || end === 'late' ? [words[i]!] : [])));
						const dropped = ends.some((end, i) => end === 'dropped' && !unanswered.has(words[i]!));
						const only = unanswered.size === 1 && !dropped ? [...unanswered][0]! : null;
						for (let loads = 0; loads < 1 << (2 * n); loads++) {
							orders++;
							const { wrong, doubled, kept, cleared, acknowledged } = play(server, words, ends, loads);
							const order = `${words} ${ends.join()}`;
							if (wrong) failures.add(`cleared words that did not land: ${order}`);
							if (doubled) failures.add(`landed twice unawares: ${order}`);
							if (only != null && kept.includes(only) && !acknowledged.has(only) && !cleared.has(only)) {
								failures.add(`kept a single lost send that landed: ${order}`);
							}
						}
					}
				}
			}
			expect(orders).toBeGreaterThan(2_000_000);
			expect([...failures].slice(0, 8)).toEqual([]);
			// Over two million orders take 2 to 4 s on CI, too near the usual 5 s limit on a slow machine.
		},
		30_000,
	);
});

describe('a move that is taken, however slowly the answer comes', () => {
	/** A truth typed and sent. */
	const sent = () => {
		const move = new UnansweredMove();
		const text = new SavedText(() => null);
		text.value = 'The wells are salted.';
		const truth = move.send(0, text.value, text.sendingUnlessEdited());
		return { move, text, truth };
	};

	it('clears at the update, and the late answer leaves what is typed next, the same words too', () => {
		const { move, text, truth } = sent();
		move.seen(1);
		expect(text.value).toBe('');
		text.value = 'The wells are salted.';
		truth.taken(1);
		expect(text.value).toBe('The wells are salted.');
	});

	it('clears at the answer when that comes first, and the update leaves what is typed next', () => {
		const { move, text, truth } = sent();
		truth.taken(1);
		expect(text.value).toBe('');
		text.value = 'The wells are salted.';
		move.seen(1);
		expect(text.value).toBe('The wells are salted.');
	});

	it('leaves words typed while neither had come', () => {
		const { move, text, truth } = sent();
		text.value = 'The bridge is down.';
		move.seen(1);
		truth.taken(1);
		expect(text.value).toBe('The bridge is down.');
	});

	it('counts an answer for its own send, not the latest', () => {
		const move = new UnansweredMove();
		const [first, second] = [vi.fn(), vi.fn()];
		const a = move.send(0, 'A', first);
		move.send(0, 'B', second);
		a.taken(1);
		expect(first).toHaveBeenCalledTimes(1);
		expect(second).not.toHaveBeenCalled();
		move.seen(2); // B's answer was lost: the count shows it
		expect(second).toHaveBeenCalledTimes(1);
	});

	it('takes a double tap for one send, whichever answers', () => {
		const move = new UnansweredMove();
		const [first, again] = [vi.fn(), vi.fn()];
		const a = move.send(0, 'A', first);
		const b = move.send(0, 'A', again);
		a.taken(1);
		b.taken(1);
		expect(first).not.toHaveBeenCalled();
		expect(again).toHaveBeenCalledTimes(1);
	});

	it("clears for another plan's late answer, and takes no step from it", () => {
		const move = new UnansweredMove();
		const landed = vi.fn();
		const old = move.send(0, 'A', landed);
		move.reset();
		old.taken(3);
		expect(landed).toHaveBeenCalledTimes(1);
		expect(move.send(0, 'B', vi.fn()).step).toBe(0);
	});
});
