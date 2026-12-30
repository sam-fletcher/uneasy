import { describe, it, expect, vi, beforeEach } from 'vitest';
import { castRollAnswer, handleWSMessage, syncActiveRoll, type WSContext } from './ws-handlers';
import { EventTypes } from '#lib/sync/ws.js';
import { getRoll, type DiceRoll, type DiceRollDie } from '#lib/api/index.js';

// The answer to a plan's cast carries the roll as it was cast. The socket announces the same roll and
// the events after it; the two don't keep order, so each test lands them in one chosen order by hand.

vi.mock('#lib/api/index.js', async (importOriginal) => ({
	...(await importOriginal<typeof import('#lib/api/index.js')>()),
	getRoll: vi.fn(),
	listBankedDice: vi.fn().mockResolvedValue({ dice: [] }),
}));
const getRollMock = vi.mocked(getRoll);
beforeEach(() => {
	getRollMock.mockReset();
	getRollMock.mockRejectedValue(new Error('unstubbed'));
});

type RollDetail = Awaited<ReturnType<typeof getRoll>>;
const flush = () => new Promise((r) => setTimeout(r, 0));
const makeRoll = (over: Partial<DiceRoll> = {}): DiceRoll =>
	({
		id: 9,
		game_id: 1,
		plan_id: 4,
		row_number: 3,
		is_shake_up: false,
		actor_id: 7,
		difficulty: 3,
		adjusted_difficulty: null,
		result: null,
		outcome: null,
		stage: 'vote',
		created_at: '',
		resolved_at: null,
		shake_up_category: null,
		...over,
	}) as DiceRoll;
const die = (id: number) => ({ id, roll_id: 9, player_id: 8, is_interference: true }) as DiceRollDie;
const detail = (roll: DiceRoll, over: Partial<RollDetail> = {}): RollDetail => ({
	roll,
	dice: [],
	votes: [],
	participants: [],
	...over,
});
const participants = [
	{ roll_id: 9, player_id: 7, intent: null, is_ready: false },
	{ roll_id: 9, player_id: 8, intent: 'interfere', is_ready: true },
] as RollDetail['participants'];

function makeCtx(): WSContext {
	return {
		assets: [],
		bankedDice: [],
		plans: [],
		recordRows: [],
		gameID: 1,
		loadGameState: () => {},
		rollPosted: () => {},
		rollWaiting: () => {},
	} as unknown as WSContext;
}
const created = (roll: DiceRoll) => ({ type: EventTypes.RollCreated, payload: { roll } });

describe("castRollAnswer: the cast's own answer against the socket's word on the roll", () => {
	it('socket first: the answer arriving last leaves the roll as the socket brought it', async () => {
		const ctx = makeCtx();
		getRollMock.mockResolvedValue(detail(makeRoll({ stage: 'leverage' }), { dice: [die(1)], participants }));
		handleWSMessage(ctx, created(makeRoll()));
		await flush();
		castRollAnswer(ctx, makeRoll()); // as cast: the vote stage, nobody on it
		expect(ctx.activeRoll?.stage).toBe('leverage');
		expect(ctx.activeRollDice).toHaveLength(1);
		expect(ctx.activeRollParticipants).toHaveLength(2);
		expect(getRollMock).toHaveBeenCalledTimes(1);
	});

	it('an answer for a roll since cleared or resolved does not bring it back', async () => {
		const ctx = makeCtx();
		getRollMock.mockResolvedValue(detail(makeRoll(), { participants }));
		handleWSMessage(ctx, created(makeRoll()));
		await flush();
		// the plan finished and its roll went with it
		ctx.activeRoll = null;
		ctx.activeRollDice = [];
		ctx.activeRollParticipants = [];
		castRollAnswer(ctx, makeRoll());
		await flush();
		expect(ctx.activeRoll).toBeNull();
		expect(getRollMock).toHaveBeenCalledTimes(1);
	});

	it('an answer for an older roll does not replace a newer roll on screen', async () => {
		const ctx = makeCtx();
		getRollMock.mockImplementation(async (id: number) => detail(makeRoll({ id }), { participants }));
		handleWSMessage(ctx, created(makeRoll({ id: 9 })));
		handleWSMessage(ctx, created(makeRoll({ id: 10 })));
		await flush();
		expect(ctx.activeRoll?.id).toBe(10);
		castRollAnswer(ctx, makeRoll({ id: 9 }));
		await flush();
		expect(ctx.activeRoll?.id).toBe(10);
	});

	// roll.created, then the answer, then the fetch: the order on a normal connection. The caster must
	// not keep the step before until the fetch lands.
	function holdFetch(then: RollDetail) {
		let land!: () => void;
		getRollMock.mockImplementationOnce(() => new Promise((res) => (land = () => res(then))));
		return () => land();
	}

	it('roll.created, then the answer, then the fetch: on screen when the answer lands, and the fetch overwrites it', async () => {
		const ctx = makeCtx();
		const landFetch = holdFetch(detail(makeRoll({ stage: 'leverage' }), { dice: [die(1)], participants }));
		handleWSMessage(ctx, created(makeRoll()));
		expect(ctx.activeRoll).toBeUndefined(); // the fetch is out, nothing yet
		castRollAnswer(ctx, makeRoll());
		expect(ctx.activeRoll?.id).toBe(9); // no wait for the fetch
		expect(ctx.activeRoll?.unread).toBe(true); // and nothing says who is on it yet
		expect(getRollMock).toHaveBeenCalledTimes(1); // the answer asks for nothing more
		landFetch();
		await flush();
		expect(ctx.activeRoll?.stage).toBe('leverage');
		expect(ctx.activeRoll?.unread).toBeUndefined();
		expect(ctx.activeRollParticipants).toHaveLength(2);
	});

	it('roll.created, the answer, then roll.resolved: the roll stays resolved, and a second answer cannot undo it', async () => {
		const ctx = makeCtx();
		const landFetch = holdFetch(detail(makeRoll(), { participants }));
		getRollMock.mockResolvedValue(
			detail(makeRoll({ outcome: 'make', result: 5, stage: 'resolved' }), { dice: [die(1)], participants }),
		);
		handleWSMessage(ctx, created(makeRoll()));
		castRollAnswer(ctx, makeRoll());
		handleWSMessage(ctx, {
			type: EventTypes.RollResolved,
			payload: { roll: makeRoll({ outcome: 'make', result: 5, stage: 'resolved' }), dice: [die(1)] },
		});
		landFetch(); // the fetch read before the resolution: stale, dropped
		await flush();
		castRollAnswer(ctx, makeRoll());
		expect(ctx.activeRoll?.outcome).toBe('make');
		expect(ctx.activeRollDice.map((d) => d.id)).toEqual([1]);
	});

	it('roll.created, the fetch landed, the roll cleared, then the answer: it stays cleared', async () => {
		const ctx = makeCtx();
		getRollMock.mockResolvedValue(detail(makeRoll(), { participants }));
		handleWSMessage(ctx, created(makeRoll()));
		await flush();
		ctx.activeRoll = null;
		castRollAnswer(ctx, makeRoll());
		expect(ctx.activeRoll).toBeNull();
	});

	it('roll.created, the fetch dropped by the plan finishing, then the answer: nothing comes back', async () => {
		const ctx = makeCtx();
		holdFetch(detail(makeRoll(), { participants }));
		handleWSMessage(ctx, created(makeRoll({ plan_id: 4 })));
		handleWSMessage(ctx, { type: EventTypes.PlanResolved, payload: { plan_id: 4, result: 'make' } });
		castRollAnswer(ctx, makeRoll({ plan_id: 4 }));
		expect(ctx.activeRoll ?? null).toBeNull();
	});

	it('a roll a page resync brought, then cleared: a late answer does not bring it back', async () => {
		const ctx = makeCtx();
		await syncActiveRoll(ctx, Promise.resolve({ roll: makeRoll(), dice: [], votes: [], participants } as never));
		expect(ctx.activeRoll?.id).toBe(9);
		ctx.activeRoll = null;
		castRollAnswer(ctx, makeRoll());
		expect(ctx.activeRoll).toBeNull();
		expect(getRollMock).not.toHaveBeenCalled();
	});

	it('a roll already on screen is left alone, whatever announced it', () => {
		const ctx = makeCtx();
		ctx.activeRoll = makeRoll({ stage: 'leverage' });
		ctx.activeRollParticipants = participants;
		castRollAnswer(ctx, makeRoll());
		expect(ctx.activeRoll?.stage).toBe('leverage');
		expect(ctx.activeRollParticipants).toHaveLength(2);
		expect(getRollMock).not.toHaveBeenCalled();
	});

	it('an answer that came first is remembered: after the roll is cleared, a second answer for it brings nothing back', async () => {
		const ctx = makeCtx();
		getRollMock.mockResolvedValue(detail(makeRoll(), { participants }));
		castRollAnswer(ctx, makeRoll());
		await flush();
		ctx.activeRoll = null;
		castRollAnswer(ctx, makeRoll());
		expect(ctx.activeRoll).toBeNull();
	});

	it('answer first (the socket is late): on screen at once, as cast, then filled by a fetch', async () => {
		const ctx = makeCtx();
		getRollMock.mockResolvedValue(detail(makeRoll(), { participants }));
		castRollAnswer(ctx, makeRoll());
		// the first paint does not wait on the fetch or on the socket
		expect(ctx.activeRoll?.id).toBe(9);
		expect(ctx.activeRollParticipants).toEqual([]);
		await flush();
		expect(ctx.activeRollParticipants).toHaveLength(2);
	});

	it("answer first, the socket never speaks: the page still gets the roll's participants", async () => {
		const ctx = makeCtx();
		getRollMock.mockResolvedValue(detail(makeRoll(), { dice: [die(1)], participants }));
		castRollAnswer(ctx, makeRoll());
		await flush();
		expect(ctx.activeRollDice).toHaveLength(1);
		expect(ctx.activeRollParticipants).toHaveLength(2);
	});

	it('answer first, then the late roll.created and the events after it: nothing is lost', async () => {
		const ctx = makeCtx();
		getRollMock.mockResolvedValueOnce(detail(makeRoll({ stage: 'leverage' }), { participants }));
		castRollAnswer(ctx, makeRoll());
		await flush();
		// the server reads the roll after the die was added, as it does for any fetch the die's event supersedes
		getRollMock.mockResolvedValue(detail(makeRoll({ stage: 'leverage' }), { dice: [die(5)], participants }));
		handleWSMessage(ctx, created(makeRoll()));
		handleWSMessage(ctx, {
			type: EventTypes.RollLeverageAdded,
			payload: { roll_id: 9, die: die(5) },
		});
		await flush();
		expect(ctx.activeRoll?.stage).toBe('leverage');
		expect(ctx.activeRollDice.map((d) => d.id)).toEqual([5]);
		expect(ctx.activeRollParticipants).toHaveLength(2);
	});

	it('two answers for one cast (a double tap that went through twice) put the roll on screen once', async () => {
		const ctx = makeCtx();
		getRollMock.mockResolvedValue(detail(makeRoll(), { participants }));
		castRollAnswer(ctx, makeRoll());
		castRollAnswer(ctx, makeRoll());
		await flush();
		expect(getRollMock).toHaveBeenCalledTimes(1);
		expect(ctx.activeRollParticipants).toHaveLength(2);
	});

	it('two players casting at once: each answer is judged by its own roll', async () => {
		// bob's roll 10 was announced and fetched; alice's answer for roll 9 arrives with 9 unannounced
		// (the socket is late for it). The server holds one active roll per row, so 9 is the newer one.
		const ctx = makeCtx();
		getRollMock.mockImplementation(async (id: number) => detail(makeRoll({ id }), { participants }));
		handleWSMessage(ctx, created(makeRoll({ id: 10 })));
		await flush();
		castRollAnswer(ctx, makeRoll({ id: 9 }));
		expect(ctx.activeRoll?.id).toBe(9);
		await flush();
		expect(ctx.activeRoll?.id).toBe(9);
	});
});
