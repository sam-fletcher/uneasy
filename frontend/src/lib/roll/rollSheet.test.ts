import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DiceRoll, DiceRollDie, PlanType } from '#lib/api/index.js';
import { CHAT_WAIT_MS, CLOCK_HOLD_MAX_MS, createRollSheet, type HeldRoll, type SeenState } from './rollSheet.svelte.js';

const roll = (id: number, over: Partial<DiceRoll> = {}) =>
	({
		id,
		plan_id: 9,
		result: 3,
		is_shake_up: false,
		actor_id: 1,
		resolved_at: new Date(Date.UTC(2026, 11, 27, 12, id)).toISOString(),
		...over,
	}) as DiceRoll;
const dice = (rollID: number) => [{ id: rollID * 10, roll_id: rollID }] as DiceRollDie[];
const held = (id: number, over: Partial<DiceRoll> = {}): HeldRoll => ({ roll: roll(id, over), dice: dice(id) });

/** A sheet at a table with the player looking at Play, on a phone's Play tab. */
function table() {
	const at = { watching: true, playShown: true, sheetOverPlay: false, typing: false, viewer: 1 };
	const marked: number[] = [];
	const revealed: number[] = [];
	const states = new Map<number, SeenState>();
	const plans = new Map<number, PlanType>([
		[9, 'seek_answers'],
		[8, 'propose_duel'],
	]);
	const clocks = { held: 0 };
	const closed = new Set<number>();
	const seen = {
		state: (id: number) => states.get(id) ?? ('asking' as SeenState),
		reveal: (id: number) => void revealed.push(id),
		mark: vi.fn((id: number) => void marked.push(id)),
	};
	const closeOtherSheets = vi.fn();
	const answers = new Map<number, HeldRoll | Error>();
	const sheet = createRollSheet({
		seen,
		viewerID: () => at.viewer,
		closed,
		planType: (id) => plans.get(id),
		watching: () => at.watching,
		playShown: () => at.playShown,
		sheetOverPlay: () => at.sheetOverPlay,
		typingOnPlay: () => at.typing,
		fetchRoll: async (id) => {
			const answer = answers.get(id) ?? held(id);
			if (answer instanceof Error) throw answer;
			return answer;
		},
		closeOtherSheets,
		holdClocks: () => {
			clocks.held++;
			return () => void clocks.held--;
		},
	});
	/** A roll arriving as the page's writers assign it: the roll, then its dice. */
	const land = (id: number, over: Partial<DiceRoll> = {}) => {
		sheet.resolved(roll(id, over));
		sheet.dice(id, dice(id));
	};
	/** The sheet entering the document, as it does when `show` turns true. */
	const mount = () => {
		if (sheet.show) sheet.onScreen(sheet.state!.id, true);
	};
	return { sheet, at, seen, marked, revealed, states, clocks, closed, closeOtherSheets, answers, land, mount };
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe('a roll that lands', () => {
	it('falls by itself for a player looking at Play, and Play is covered once its sheet is up', () => {
		const t = table();
		t.land(1);
		expect(t.sheet.state).toMatchObject({ id: 1, live: true, down: false });
		expect(t.sheet.show).toBe(true);
		t.mount();
		expect(t.sheet.covered).toBe(true);
		expect(t.clocks.held).toBe(1);

		t.sheet.down(1);
		expect(t.sheet.covered).toBe(false);
		expect(t.revealed).toEqual([1]);
		expect(t.marked).toEqual([]);
		expect(t.clocks.held).toBe(0);
		expect(t.sheet.show).toBe(true);

		t.sheet.close();
		expect(t.sheet.state).toBeNull();
		expect(t.marked).toEqual([1]);
	});

	it.each([
		['away', { watching: false }],
		['on another tab', { playShown: false }],
		['with another sheet over Play', { sheetOverPlay: true }],
		['typing on Play', { typing: true }],
	])('waits behind its button for a player who is %s', (_, where) => {
		const t = table();
		Object.assign(t.at, where);
		t.land(1);
		expect(t.sheet.state).toMatchObject({ id: 1, live: false });
		expect(t.clocks.held).toBe(0);
	});

	it('is not taken while unresolved, a duel’s, unread, of an unknown plan, or seen', () => {
		const t = table();
		t.states.set(6, 'seen').set(7, 'revealed');
		t.closed.add(5);
		t.land(1, { result: null });
		t.land(2, { plan_id: 8 });
		t.land(4, { unread: true });
		t.land(5);
		t.land(6);
		t.land(7);
		t.land(11, { plan_id: 404 });
		expect(t.sheet.state).toBeNull();
	});

	it('is never drawn over: only a sheet in front of Play, or Play being away, covers it', () => {
		const t = table();
		t.at.sheetOverPlay = true;
		t.land(1);
		expect(t.sheet.show).toBe(false);
		expect(t.sheet.covered).toBe(true);
		t.at.sheetOverPlay = false;
		t.at.playShown = false;
		expect(t.sheet.covered).toBe(true);

		// Typing on Play: nothing is in front of it, so it is left alone.
		t.at.playShown = true;
		t.at.typing = true;
		expect(t.sheet.show).toBe(false);
		expect(t.sheet.covered).toBe(false);
		t.at.typing = false;
		expect(t.sheet.show).toBe(true);
	});

	it('covers nothing if its sheet never reaches the document', () => {
		const t = table();
		t.land(1);
		expect(t.sheet.show).toBe(true);
		expect(t.sheet.covered).toBe(false);
	});

	it('stays up once on screen, through a tab, a layout or another sheet', () => {
		const t = table();
		t.land(1);
		t.mount();
		Object.assign(t.at, { playShown: false, sheetOverPlay: true, typing: true });
		expect(t.sheet.show).toBe(true);
		expect(t.sheet.covered).toBe(true);
	});

	it('uncovers Play when its sheet leaves the document', () => {
		const t = table();
		t.land(1);
		t.mount();
		t.sheet.onScreen(1, false);
		expect(t.sheet.covered).toBe(false);
	});

	it('lets go of the clocks by itself if the dice never come down', () => {
		const t = table();
		t.land(1);
		vi.advanceTimersByTime(CLOCK_HOLD_MAX_MS);
		expect(t.clocks.held).toBe(0);
	});
});

describe('two rolls', () => {
	it('never swaps the one on screen, and opens the newest after it, behind a button', () => {
		const t = table();
		t.land(1);
		t.mount();
		t.land(3);
		t.land(2);
		expect(t.sheet.state?.id).toBe(1);
		t.sheet.down(1);
		// The first's dice are down; the second's result is still to be kept back.
		expect(t.sheet.covered).toBe(true);

		t.sheet.close();
		t.sheet.onScreen(1, false);
		expect(t.sheet.state).toMatchObject({ id: 3, live: false, down: false });
		t.mount();
		expect(t.sheet.covered).toBe(true);
		t.sheet.close();
		expect(t.sheet.state).toBeNull();
		expect(t.marked).toEqual([1, 3]);
	});

	it('keeps Play covered when the old sheet leaves after the new one has arrived', () => {
		const t = table();
		t.land(1);
		t.mount();
		t.land(2);
		t.sheet.close();
		t.mount();
		t.sheet.onScreen(1, false);
		expect(t.sheet.covered).toBe(true);
	});

	it('replaces one not yet on screen with a newer one, and not with an older one', () => {
		const t = table();
		t.at.playShown = false;
		t.land(2);
		t.land(1);
		expect(t.sheet.state?.id).toBe(2);
		t.land(3);
		expect(t.sheet.state?.id).toBe(3);
	});
});

describe('what the server says is waiting', () => {
	it('holds it behind its button after a catch-up, and keeps it out of the chips’ hold', () => {
		const t = table();
		t.at.watching = false;
		t.sheet.waiting(held(4));
		expect(t.sheet.state).toMatchObject({ id: 4, live: false, dice: dice(4) });
		expect(t.clocks.held).toBe(0);
	});

	it('drops a roll not yet on screen on "nothing", and leaves one that is', () => {
		const t = table();
		t.at.playShown = false;
		t.land(1);
		t.sheet.waiting(null);
		expect(t.sheet.state).toBeNull();

		t.at.playShown = true;
		t.land(2);
		t.mount();
		t.sheet.waiting(null);
		expect(t.sheet.state?.id).toBe(2);
	});

	it('changes nothing when the server did not say', () => {
		const t = table();
		t.land(1);
		t.sheet.waiting(undefined);
		expect(t.sheet.state?.id).toBe(1);
	});

	it('takes the server’s over one held and not shown', () => {
		const t = table();
		t.at.playShown = false;
		t.land(5);
		t.sheet.waiting(held(4));
		expect(t.sheet.state?.id).toBe(4);
	});

	it('does not bring back a roll closed on this visit, whose mark is still on its way', () => {
		const t = table();
		t.land(1);
		t.mount();
		t.sheet.close();
		t.sheet.waiting(held(1));
		t.sheet.restore(held(1));
		t.land(1);
		expect(t.sheet.state).toBeNull();
	});
});

describe('a roll seen on another device', () => {
	const waiting = () => {
		const t = table();
		t.sheet.waiting(held(1));
		t.mount();
		return t;
	};

	it('stops waiting, though its button was on screen, and marks nothing', () => {
		const t = waiting();
		t.states.set(1, 'seen');
		t.sheet.forgetSeen();
		expect(t.sheet.state).toBeNull();
		expect(t.sheet.covered).toBe(false);
		expect(t.marked).toEqual([]);
	});

	it('stays once its dice have started here, or if the player asked for it', () => {
		const started = waiting();
		started.sheet.started(1);
		started.states.set(1, 'seen');
		started.sheet.forgetSeen();
		expect(started.sheet.state?.id).toBe(1);

		const asked = table();
		asked.at.playShown = false;
		asked.sheet.waiting(held(1));
		asked.sheet.open(1);
		asked.states.set(1, 'seen');
		asked.sheet.forgetSeen();
		expect(asked.sheet.state?.id).toBe(1);
	});

	it('stays if the player asked for it from its line while its button was up', () => {
		const t = table();
		t.at.watching = false;
		t.land(1);
		t.mount();
		t.sheet.open(1);
		t.states.set(1, 'seen');
		t.sheet.forgetSeen();
		expect(t.sheet.state).toMatchObject({ id: 1, asked: true });
	});

	it('takes the one queued behind an open sheet with it', () => {
		const t = waiting();
		t.sheet.started(1);
		t.land(2);
		t.states.set(2, 'seen');
		t.sheet.forgetSeen();
		t.sheet.down(1);
		expect(t.sheet.covered).toBe(false);
		t.sheet.close();
		expect(t.sheet.state).toBeNull();
	});
});

describe('the chat’s hold', () => {
	/** A roll's line arrives: post 100, of the plan's roll 1. */
	const line = (t: ReturnType<typeof table>) => t.sheet.linePosted(1, 9, 100);

	it('starts with the line, before the roll is known, for a player looking at Play', () => {
		const t = table();
		line(t);
		expect(t.sheet.chatAfter).toBe(100);
	});

	it('does not start for one looking elsewhere, a seen roll, or a duel', () => {
		for (const set of [
			(t: ReturnType<typeof table>) => (t.at.playShown = false),
			(t: ReturnType<typeof table>) => (t.at.watching = false),
			(t: ReturnType<typeof table>) => (t.at.sheetOverPlay = true),
			(t: ReturnType<typeof table>) => (t.at.typing = true),
			(t: ReturnType<typeof table>) => void t.states.set(1, 'seen'),
		]) {
			const t = table();
			set(t);
			line(t);
			expect(t.sheet.chatAfter).toBeNull();
		}
		const duel = table();
		duel.sheet.linePosted(1, 8, 100);
		expect(duel.sheet.chatAfter).toBeNull();
	});

	const falling = () => {
		const t = table();
		line(t);
		t.land(1);
		t.mount();
		return t;
	};

	it('lasts while the dice fall, and ends when they are down', () => {
		const t = falling();
		expect(t.sheet.chatAfter).toBe(100);
		t.sheet.down(1);
		expect(t.sheet.chatAfter).toBeNull();
	});

	it('ends however the sheet goes', () => {
		for (const go of [
			(t: ReturnType<typeof table>) => t.sheet.close(),
			(t: ReturnType<typeof table>) => t.sheet.fail(),
			(t: ReturnType<typeof table>) => t.sheet.drop(),
			(t: ReturnType<typeof table>) => t.sheet.open(2),
			(t: ReturnType<typeof table>) => t.sheet.releaseChat(),
			() => vi.advanceTimersByTime(CLOCK_HOLD_MAX_MS),
		]) {
			const t = falling();
			go(t);
			expect(t.sheet.chatAfter).toBeNull();
		}
	});

	it('waits a moment for its dice, and for as long as they may fall once they are taken up', () => {
		// Nothing takes it: the plan closed as it rolled, or the result never came.
		const untaken = table();
		line(untaken);
		vi.advanceTimersByTime(CHAT_WAIT_MS - 1);
		expect(untaken.sheet.chatAfter).toBe(100);
		vi.advanceTimersByTime(1);
		expect(untaken.sheet.chatAfter).toBeNull();

		const waiting = table();
		line(waiting);
		waiting.at.watching = false;
		waiting.land(1);
		vi.advanceTimersByTime(CHAT_WAIT_MS);
		expect(waiting.sheet.chatAfter).toBeNull();

		const taken = table();
		line(taken);
		taken.land(1);
		vi.advanceTimersByTime(CLOCK_HOLD_MAX_MS - 1);
		expect(taken.sheet.chatAfter).toBe(100);
		vi.advanceTimersByTime(1);
		expect(taken.sheet.chatAfter).toBeNull();
	});

	it('is the first roll’s alone: a second, queued, neither takes it over nor keeps it', () => {
		const t = falling();
		t.land(2);
		t.sheet.linePosted(2, 9, 200);
		expect(t.sheet.chatAfter).toBe(100);
		t.sheet.down(1);
		expect(t.sheet.chatAfter).toBeNull();
	});
});

describe('the chat’s hold, when its roll gives way', () => {
	const line = (t: ReturnType<typeof table>) => t.sheet.linePosted(1, 9, 100);

	it('ends when a roll not yet shown is dropped or replaced', () => {
		const dropped = table();
		line(dropped);
		dropped.land(1);
		dropped.sheet.waiting(null);
		expect(dropped.sheet.chatAfter).toBeNull();

		const replaced = table();
		line(replaced);
		replaced.land(1);
		replaced.land(2);
		expect(replaced.sheet.state).toMatchObject({ id: 2 });
		expect(replaced.sheet.chatAfter).toBeNull();
	});
});

describe('open, from the line in the chat', () => {
	it('takes over a held roll that isn’t showing, wherever the player is', () => {
		const t = table();
		t.at.playShown = false;
		t.land(1);
		expect(t.sheet.show).toBe(false);
		t.sheet.open(1);
		expect(t.sheet.show).toBe(true);
		expect(t.closeOtherSheets).toHaveBeenCalledOnce();
		t.sheet.open(1);
		expect(t.closeOtherSheets).toHaveBeenCalledOnce();

		t.mount();
		t.sheet.close();
		// Closing it clears every hold on that roll.
		expect(t.sheet.state).toBeNull();
		expect(t.sheet.covered).toBe(false);
	});

	it('opens a seen roll with its dice down, once it has been read', async () => {
		const t = table();
		t.states.set(1, 'seen');
		t.sheet.open(1);
		expect(t.sheet.state).toMatchObject({ id: 1, asked: true, down: true, dice: null });
		await vi.advanceTimersByTimeAsync(0);
		expect(t.sheet.state?.dice).toEqual(dice(1));
		expect(t.sheet.covered).toBe(false);
	});

	it('opens an unseen one behind its button, and a closed one again', async () => {
		const t = table();
		t.sheet.open(1);
		await vi.advanceTimersByTimeAsync(0);
		expect(t.sheet.state).toMatchObject({ down: false, live: false });
		t.sheet.close();
		t.sheet.open(1);
		expect(t.sheet.state).toMatchObject({ id: 1, down: true });
	});

	it('says when the roll can’t be read, and closing that marks nothing', async () => {
		const t = table();
		t.answers.set(1, new Error('gone'));
		t.sheet.open(1);
		await vi.advanceTimersByTimeAsync(0);
		expect(t.sheet.state?.failed).toBe(true);
		t.sheet.close();
		expect(t.marked).toEqual([]);
		expect(t.sheet.state).toBeNull();
	});

	it('marks a roll it swaps out after it fell', async () => {
		const t = table();
		t.land(2);
		t.mount();
		t.sheet.down(2);
		t.sheet.open(1);
		expect(t.marked).toEqual([2]);
		await vi.advanceTimersByTimeAsync(0);
		t.sheet.close();
		expect(t.sheet.state).toBeNull();
	});

	it('brings back one it swaps out unfallen only if that one is newer', async () => {
		const t = table();
		t.land(2);
		t.mount();
		t.sheet.open(1);
		expect(t.marked).toEqual([]);
		await vi.advanceTimersByTimeAsync(0);
		t.sheet.close();
		expect(t.sheet.state).toMatchObject({ id: 2, live: false });

		t.mount();
		t.sheet.open(5);
		await vi.advanceTimersByTimeAsync(0);
		t.sheet.close();
		expect(t.sheet.state).toBeNull();
		expect(t.marked).not.toContain(2);
	});

	it('takes the queued roll when it is the one asked for', () => {
		const t = table();
		t.land(1);
		t.mount();
		t.sheet.down(1);
		t.land(2);
		t.sheet.open(2);
		expect(t.sheet.state).toMatchObject({ id: 2, dice: dice(2), asked: true });
		t.sheet.close();
		expect(t.sheet.state).toBeNull();
	});
});

describe('a Shake-Up roll', () => {
	const shakeUp = { plan_id: null, is_shake_up: true } as const;
	const next = { player_id: 2, spending: false };
	/** The server's answer for the roll, saying what followed it. */
	const answered = (t: ReturnType<typeof table>, id: number, actor = 1) =>
		t.answers.set(id, { ...held(id, { ...shakeUp, actor_id: actor }), shake_up_next: next });

	it('falls by itself for its roller as it lands, and then asks what followed', async () => {
		const t = table();
		answered(t, 1);
		t.land(1, shakeUp);
		expect(t.sheet.state).toMatchObject({ id: 1, live: true, down: false, next: null });
		expect(t.sheet.show).toBe(true);
		await vi.advanceTimersByTimeAsync(0);
		expect(t.sheet.state).toMatchObject({ id: 1, next, dice: dice(1) });
	});

	it('leaves the sheet without what followed if that can’t be read', async () => {
		const t = table();
		t.answers.set(1, new Error('offline'));
		t.land(1, shakeUp);
		await vi.advanceTimersByTimeAsync(0);
		expect(t.sheet.state).toMatchObject({ id: 1, live: true, next: null, failed: false });
	});

	it('is nobody else’s', () => {
		const t = table();
		t.at.viewer = 2;
		t.land(1, shakeUp);
		expect(t.sheet.state).toBeNull();
	});

	it('is not held for a roller who isn’t looking, so none waits for them later', () => {
		for (const where of [{ watching: false }, { playShown: false }, { sheetOverPlay: true }, { typing: true }]) {
			const t = table();
			Object.assign(t.at, where);
			t.land(1, shakeUp);
			expect(t.sheet.state).toBeNull();
		}
	});

	it('is not kept for a table painted from the cache', () => {
		const t = table();
		t.land(1, shakeUp);
		expect(t.sheet.held()).toBeNull();
	});

	it('stays through the Shake-Up, where a plan’s roll is dropped', () => {
		const t = table();
		t.land(1, shakeUp);
		t.sheet.drop();
		expect(t.sheet.state).toMatchObject({ id: 1 });
	});

	it('holds the chat behind its roller’s line, and behind nobody else’s', () => {
		const other = table();
		other.sheet.linePosted(1, null, 100, 2);
		expect(other.sheet.chatAfter).toBeNull();
		const mine = table();
		mine.land(1, shakeUp);
		mine.sheet.linePosted(1, null, 100, 1);
		expect(mine.sheet.chatAfter).toBe(100);
	});

	it('opens from its line with the dice down for anyone but the roller, seen list or not', async () => {
		const t = table();
		t.at.viewer = 2;
		answered(t, 1);
		t.sheet.open(1);
		await vi.advanceTimersByTimeAsync(0);
		expect(t.sheet.state).toMatchObject({ down: true, next });
		const own = table();
		answered(own, 1);
		own.sheet.open(1);
		await vi.advanceTimersByTimeAsync(0);
		expect(own.sheet.state).toMatchObject({ down: false, live: false, next });
	});

	it('is never queued when it lands under a sheet', async () => {
		const t = table();
		answered(t, 1, 2);
		t.sheet.open(1);
		await vi.advanceTimersByTimeAsync(0);
		t.land(2, shakeUp);
		t.sheet.close();
		expect(t.sheet.state).toBeNull();
	});

	it('is never queued when another line’s sheet takes its place', async () => {
		const t = table();
		answered(t, 1, 2);
		t.land(2, shakeUp);
		t.sheet.open(1);
		await vi.advanceTimersByTimeAsync(0);
		t.sheet.close();
		expect(t.sheet.state).toBeNull();
	});
});

describe('never in the way', () => {
	it('takes the sheet down even if marking throws', () => {
		const t = table();
		t.land(1);
		t.mount();
		t.seen.mark.mockImplementation(() => {
			throw new Error('offline');
		});
		expect(() => t.sheet.close()).toThrow('offline');
		expect(t.sheet.state).toBeNull();
		expect(t.clocks.held).toBe(0);
	});

	it('lets everything go when the sheet throws', () => {
		const t = table();
		t.land(1);
		t.mount();
		t.land(2);
		t.sheet.fail();
		expect(t.sheet.state).toBeNull();
		expect(t.sheet.covered).toBe(false);
		expect(t.clocks.held).toBe(0);
	});

	it('lets go of what waits when the table leaves the Main Event, but not of a sheet asked for', async () => {
		const t = table();
		t.land(1);
		t.mount();
		t.land(2);
		t.sheet.drop();
		expect(t.sheet.state).toBeNull();
		expect(t.sheet.covered).toBe(false);

		t.sheet.open(1);
		await vi.advanceTimersByTimeAsync(0);
		t.sheet.drop();
		expect(t.sheet.state?.id).toBe(1);
	});

	it('paints a cached table covered, with the roll it was holding', () => {
		const first = table();
		first.at.playShown = false;
		first.land(1);
		const second = table();
		second.at.playShown = false;
		second.sheet.restore(first.sheet.held());
		expect(second.sheet.state).toMatchObject({ id: 1, live: false });
		expect(second.sheet.covered).toBe(true);
	});
});
