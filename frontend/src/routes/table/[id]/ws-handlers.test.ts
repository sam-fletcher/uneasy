import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
	castRollAnswer,
	handleWSMessage,
	readActiveScene,
	readPlans,
	ROLL_FETCH_TRIES,
	ROLL_RETRY_MS,
	startResync,
	stopReadRetries,
	syncActiveRoll,
	type WSContext,
} from './ws-handlers';
import { createHandOff, type StepRead } from '#lib/sync/handOff.js';
import { EventTypes, type WSMessage } from '#lib/sync/ws.js';
import { tableTitle } from '#lib/table/tableTitle.js';
import type { ToneTopic } from '#lib/api/index.js';
import { breakableAssets } from '#lib/components/plans/shared.js';
import { atRiskCountByPlayer } from '#lib/table/tableHeader.js';
import { createLatestWins } from '#lib/record/projectedRankings.js';
import { createPrologueTable } from '#lib/prologue/table.svelte.js';
import {
	getActiveRollForGame,
	getActiveScene,
	getPlan,
	listPlans,
	getRoll,
	getRankings,
	getVisibleSecrets,
	type ActiveRollPayload,
	type ProjectedRankings,
	type DiceRoll,
	type DiceRollDie,
	type Plan,
	type RecordRow,
} from '#lib/api/index.js';

// Only the reads these handlers make are stubbed; the rest of the client is never reached
// by these tests.
vi.mock('#lib/api/index.js', async (importOriginal) => ({
	...(await importOriginal<typeof import('#lib/api/index.js')>()),
	getPlan: vi.fn(),
	listPlans: vi.fn(),
	getActiveScene: vi.fn(),
	getRoll: vi.fn(),
	getActiveRollForGame: vi.fn(),
	getRankings: vi.fn(),
	getVisibleSecrets: vi.fn(),
}));
const getRankingsMock = vi.mocked(getRankings);
const getPlanMock = vi.mocked(getPlan);
const listPlansMock = vi.mocked(listPlans);
const getActiveSceneMock = vi.mocked(getActiveScene);
const getRollMock = vi.mocked(getRoll);
const getActiveRollMock = vi.mocked(getActiveRollForGame);
const getVisibleSecretsMock = vi.mocked(getVisibleSecrets);
beforeEach(() => {
	getPlanMock.mockReset();
	getPlanMock.mockRejectedValue(new Error('unstubbed'));
	listPlansMock.mockReset();
	listPlansMock.mockRejectedValue(new Error('unstubbed'));
	getActiveSceneMock.mockReset();
	getActiveSceneMock.mockRejectedValue(new Error('unstubbed'));
	getRollMock.mockReset();
	getRollMock.mockRejectedValue(new Error('unstubbed'));
	getActiveRollMock.mockReset();
	getActiveRollMock.mockRejectedValue(new Error('unstubbed'));
	getRankingsMock.mockReset();
	getRankingsMock.mockRejectedValue(new Error('unstubbed'));
	getVisibleSecretsMock.mockReset();
	getVisibleSecretsMock.mockRejectedValue(new Error('unstubbed'));
});

// Minimal Plan factory — only the fields the record-sync logic reads.
function makePlan(over: Partial<Plan> = {}): Plan {
	return {
		id: 1,
		game_id: 1,
		plan_type: 'seek_answers',
		category: 'might',
		preparer_id: 7,
		target_player_id: null,
		target_asset_id: null,
		row_number: 3,
		row_order: 0,
		prepared_at_row: 3,
		status: 'pending',
		result: null,
		resolved_at: null,
		preparation_notes: null,
		resolution_data: null,
		...over,
	} as Plan;
}

function emptyRows(): RecordRow[] {
	return [1, 2, 3, 4].map((n) => ({ row_number: n, entries: [], plans: [] }));
}

// Build a ctx with only the fields these handlers touch; the rest are unused.
function makeCtx(over: Partial<WSContext> = {}): WSContext {
	return {
		plans: [],
		recordRows: emptyRows(),
		preparePlanDraft: { foo: 'bar' },
		toneWrites: new Map(),
		refreshTone: () => {},
		// The lists a refetch reads the screen's copy of before it asks.
		secrets: [],
		bankedDice: [],
		planTokens: [],
		projectedRankings: null,
		projectedGuard: createLatestWins(),
		prologue: createPrologueTable(),
		// No gate: a read goes straight onto the page.
		landRead: (read: StepRead) => read.apply(),
		loadGameState: () => {},
		rollPosted: () => {},
		rollWaiting: () => {},
		...over,
	} as unknown as WSContext;
}

describe('a message no subject handles', () => {
	it('is ignored', () => {
		expect(() => handleWSMessage(makeCtx(), { type: 'no.such_type', payload: {} })).not.toThrow();
	});
});

describe('a war’s events', () => {
	// The handler also announces itself on window; vitest runs in node.
	beforeEach(() => {
		vi.stubGlobal('window', { dispatchEvent: vi.fn() });
	});
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	// They name a war and no plan, so the page learns what changed only by reading every plan again.
	it.each([
		EventTypes.WarPlayerJoined,
		EventTypes.WarBattleCostDue,
		EventTypes.WarBattleCostPaid,
		EventTypes.WarPlayerSurrendered,
		EventTypes.WarAssetSeized,
		EventTypes.WarPeaceProposed,
		EventTypes.WarPeaceVote,
		EventTypes.WarEnded,
	])('%s reads the plan list again', async (type) => {
		const war = makePlan({ id: 42, plan_type: 'make_war' });
		listPlansMock.mockResolvedValue({ plans: [war] } as Awaited<ReturnType<typeof listPlans>>);
		const ctx = makeCtx();

		handleWSMessage(ctx, { type, payload: { war_id: 1 } });

		await vi.waitFor(() => expect(ctx.plans).toEqual([war]));
	});
});

describe('a roll’s line arriving live', () => {
	const arrive = (over: object) => {
		const rollPosted = vi.fn();
		const ctx = makeCtx({
			rollPosted,
			plans: [makePlan({ id: 9, plan_type: 'seek_answers' }), makePlan({ id: 8, plan_type: 'propose_duel' })],
			chatFeed: { mode: 'history', gameID: 1 } as unknown as WSContext['chatFeed'],
		});
		const post = {
			id: 40,
			plan_id: 9,
			system_code: 'roll.resolved',
			system_data: { roll_id: 3, dice_for: 2, effective_difficulty: 2 },
			body: 'alice rolled 2 vs difficulty 2 → Make',
			...over,
		};
		handleWSMessage(ctx, { type: EventTypes.ScenePostCreated, payload: { post } } as unknown as WSMessage);
		return rollPosted;
	};

	it('is reported with its plan and post, so the chat can hold what follows it', () => {
		expect(arrive({})).toHaveBeenCalledExactlyOnceWith(3, 9, 40, undefined);
	});

	it('is reported for a Shake-Up roll with whose it was, there being no plan', () => {
		const shakeUp = { plan_id: null, system_code: 'shake_up.rolled', system_data: { roll_id: 3, player_id: 2 } };
		expect(arrive(shakeUp)).toHaveBeenCalledExactlyOnceWith(3, null, 40, 2);
	});

	it('is not for another post, or the roll that ends a duel', () => {
		expect(arrive({ system_code: 'plan.resolved.mar' })).not.toHaveBeenCalled();
		expect(arrive({ plan_id: 8 })).not.toHaveBeenCalled();
	});
});

describe('a delayed newcomer on the public record', () => {
	it('is listed on their row when they are delayed, and marked arrived in place', () => {
		const ctx = makeCtx();
		const arrival = { id: 7, origin_plan_id: 42, player_id: 1, row_number: 3, name: 'Sir Oswin', asset_id: null };
		const send = (type: string, a: object) => handleWSMessage(ctx, { type, payload: { arrival: a } } as WSMessage);
		send('arrival.scheduled', arrival);
		expect(ctx.recordRows.map((r) => r.arrivals ?? [])).toEqual([[], [], [arrival], []]);
		send('arrival.arrived', { ...arrival, asset_id: 5 });
		expect(ctx.recordRows[2]!.arrivals).toEqual([{ ...arrival, asset_id: 5 }]);
	});
});

describe('treaty.agreed', () => {
	const treaty = (id: number, terms: string) => ({
		id,
		war_id: 5,
		origin_plan_id: 9,
		terms,
		rev: 12,
		resolved_at: null,
		agreed_by: [1, 2],
	});

	it('adds the treaty to the Laws tab without a reload, and a replay changes nothing', () => {
		const ctx = makeCtx({ treaties: [] });
		handleWSMessage(ctx, { type: EventTypes.TreatyAgreed, payload: { treaty: treaty(3, 'White peace.') } });
		handleWSMessage(ctx, { type: EventTypes.TreatyAgreed, payload: { treaty: treaty(3, 'White peace.') } });
		expect(ctx.treaties.map((t) => t.id)).toEqual([3]);
		handleWSMessage(ctx, { type: EventTypes.TreatyAgreed, payload: { treaty: treaty(4, 'Border at the river.') } });
		expect(ctx.treaties.map((t) => t.terms)).toEqual(['White peace.', 'Border at the river.']);
	});
});

describe('truth.declared', () => {
	const truth = (id: number, text: string, question: string | null = null) => ({
		id,
		game_id: 1,
		origin_plan_id: 9,
		question,
		text,
		rev: 12 + id,
		created_at: '',
	});

	it('adds the truth to the Rumors tab without a reload, and a replay changes nothing', () => {
		const ctx = makeCtx({ truths: [] });
		handleWSMessage(ctx, { type: EventTypes.TruthDeclared, payload: { truth: truth(3, 'The hold is empty.') } });
		handleWSMessage(ctx, { type: EventTypes.TruthDeclared, payload: { truth: truth(3, 'The hold is empty.') } });
		expect(ctx.truths.map((t) => t.id)).toEqual([3]);
		handleWSMessage(ctx, { type: EventTypes.TruthDeclared, payload: { truth: truth(4, 'Nobody.', 'Who paid?') } });
		expect(ctx.truths.map((t) => t.text)).toEqual(['The hold is empty.', 'Nobody.']);
	});
});

describe('plan.prepared record sync', () => {
	it('adds the prepared plan to its record row without a reload', () => {
		const ctx = makeCtx();
		const plan = makePlan({ id: 42, row_number: 3 });

		handleWSMessage(ctx, { type: EventTypes.PlanPrepared, payload: { plan } });

		expect(ctx.plans.map((p) => p.id)).toEqual([42]);
		expect(ctx.recordRows.find((r) => r.row_number === 3)?.plans.map((p) => p.id)).toEqual([42]);
		// Other rows are untouched.
		expect(ctx.recordRows.find((r) => r.row_number === 1)?.plans).toEqual([]);
		// The highlight draft is cleared on commit.
		expect(ctx.preparePlanDraft).toBeNull();
	});

	it('skips the record patch while a variable-delay plan has no row yet', () => {
		const ctx = makeCtx();
		const plan = makePlan({ id: 42, row_number: null });

		handleWSMessage(ctx, { type: EventTypes.PlanPrepared, payload: { plan } });

		expect(ctx.plans.map((p) => p.id)).toEqual([42]);
		expect(ctx.recordRows.every((r) => r.plans.length === 0)).toBe(true);
	});

	it('re-broadcast with the assigned row moves the chip off any stale row', () => {
		const ctx = makeCtx();
		const onRow2 = makePlan({ id: 42, row_number: 2 });
		handleWSMessage(ctx, { type: EventTypes.PlanPrepared, payload: { plan: onRow2 } });
		expect(ctx.recordRows.find((r) => r.row_number === 2)?.plans.map((p) => p.id)).toEqual([42]);

		// Reveal closes and assigns the real row (4); the same plan re-broadcasts.
		const onRow4 = makePlan({ id: 42, row_number: 4 });
		handleWSMessage(ctx, { type: EventTypes.PlanPrepared, payload: { plan: onRow4 } });

		expect(ctx.recordRows.find((r) => r.row_number === 2)?.plans).toEqual([]);
		expect(ctx.recordRows.find((r) => r.row_number === 4)?.plans.map((p) => p.id)).toEqual([42]);
		// No duplicate in the flat plan list.
		expect(ctx.plans.filter((p) => p.id === 42)).toHaveLength(1);
	});

	it('orders chips by row_order, not arrival order', () => {
		const ctx = makeCtx();
		// A plan with a higher row_order arrives first (e.g. a delay-reveal war
		// landing on a busy row, or a plan re-broadcast), then one that should
		// resolve — and display — before it. Live order must match row_order so
		// the Public Record agrees with the backend resolution order.
		const second = makePlan({ id: 99, row_number: 3, row_order: 1 });
		handleWSMessage(ctx, { type: EventTypes.PlanPrepared, payload: { plan: second } });
		const first = makePlan({ id: 42, row_number: 3, row_order: 0 });
		handleWSMessage(ctx, { type: EventTypes.PlanPrepared, payload: { plan: first } });

		expect(ctx.recordRows.find((r) => r.row_number === 3)?.plans.map((p) => p.id)).toEqual([42, 99]);
	});

	it('keeps the chip status in sync on resolve', () => {
		const plan = makePlan({ id: 42, row_number: 3, status: 'pending' });
		const ctx = makeCtx({
			plans: [plan],
			recordRows: emptyRows().map((r) => (r.row_number === 3 ? { ...r, plans: [plan] } : r)),
		});

		handleWSMessage(ctx, {
			type: EventTypes.PlanResolved,
			payload: { plan_id: 42, result: 'make' },
		});

		const chip = ctx.recordRows.find((r) => r.row_number === 3)?.plans[0];
		expect(chip?.status).toBe('resolved');
		expect(chip?.result).toBe('make');
		// And the flat plan list stays in lockstep with the backend value.
		expect(ctx.plans.find((p) => p.id === 42)?.status).toBe('resolved');
	});

	it('clears the active roll when its own plan resolves', () => {
		const plan = makePlan({ id: 42, row_number: 3, status: 'resolving' });
		const ctx = makeCtx({
			plans: [plan],
			activeRoll: { id: 9, plan_id: 42, outcome: 'make' },
			activeRollDice: [{ id: 1 }],
			activeRollVotes: [{ player_id: 1 }],
			activeRollParticipants: [{ player_id: 1 }],
		} as unknown as Partial<WSContext>);

		handleWSMessage(ctx, {
			type: EventTypes.PlanResolved,
			payload: { plan_id: 42, result: 'make' },
		});

		expect(ctx.activeRoll).toBeNull();
		expect(ctx.activeRollDice).toEqual([]);
		expect(ctx.activeRollVotes).toEqual([]);
		expect(ctx.activeRollParticipants).toEqual([]);
	});

	it('leaves an active roll that belongs to a different plan', () => {
		const plan = makePlan({ id: 42, row_number: 3, status: 'resolving' });
		const otherRoll = { id: 9, plan_id: 99, outcome: null };
		const ctx = makeCtx({
			plans: [plan],
			activeRoll: otherRoll,
		} as unknown as Partial<WSContext>);

		handleWSMessage(ctx, {
			type: EventTypes.PlanResolved,
			payload: { plan_id: 42, result: 'make' },
		});

		expect(ctx.activeRoll).toBe(otherRoll);
	});
});

describe('single-plan refetch ordering', () => {
	const detail = (plan: Plan) => ({ plan }) as Awaited<ReturnType<typeof getPlan>>;
	const flush = () => new Promise((r) => setTimeout(r, 0));
	// The duel events also announce themselves on window; vitest runs in node.
	beforeEach(() => {
		vi.stubGlobal('window', { dispatchEvent: vi.fn() });
	});
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	// demand.prepared carries the whole plan ({ plan }), not { plan_id }. Reading
	// plan_id fetched /api/plans/undefined on every client for every demand
	// prepared. Both senders (an ordinary demand and the counter-demand synthesis)
	// send plan.prepared with the same plan, so the event needs no fetch at all.
	it('demand.prepared, whose payload is a plan, fetches no plan', async () => {
		const plan = makePlan({ id: 42, plan_type: 'make_demands' });
		const ctx = makeCtx();

		handleWSMessage(ctx, { type: EventTypes.DemandPrepared, payload: { plan } });
		await flush();

		expect(getPlanMock).not.toHaveBeenCalled();
	});

	it('a refetch that predates plan.resolved cannot roll the plan back', async () => {
		const resolving = makePlan({ id: 42, status: 'resolving' });
		const ctx = makeCtx({ plans: [resolving] });

		// The first fetch is read while the plan is still resolving and is slow to
		// land; whatever starts after the plan.resolved event sees it resolved.
		let landStale!: (d: Awaited<ReturnType<typeof getPlan>>) => void;
		getPlanMock.mockImplementationOnce(
			() =>
				new Promise((res) => {
					landStale = res;
				}),
		);
		getPlanMock.mockResolvedValue(detail(makePlan({ id: 42, status: 'resolved', result: 'make' })));

		handleWSMessage(ctx, { type: EventTypes.DuelBoutsComplete, payload: { plan_id: 42 } });
		handleWSMessage(ctx, { type: EventTypes.PlanResolved, payload: { plan_id: 42, result: 'make' } });
		await flush();
		landStale(detail(resolving));
		await flush();

		expect(ctx.plans.find((p) => p.id === 42)?.status).toBe('resolved');
	});

	it('the newest fetch wins when responses arrive out of order', async () => {
		const ctx = makeCtx({ plans: [makePlan({ id: 42, status: 'resolving' })] });
		const older = makePlan({ id: 42, status: 'resolving', preparation_notes: 'older' });
		const newer = makePlan({ id: 42, status: 'resolving', preparation_notes: 'newer' });

		let landOlder!: (d: Awaited<ReturnType<typeof getPlan>>) => void;
		getPlanMock.mockImplementationOnce(
			() =>
				new Promise((res) => {
					landOlder = res;
				}),
		);
		getPlanMock.mockResolvedValueOnce(detail(newer));

		handleWSMessage(ctx, { type: EventTypes.DuelBoutDeclared, payload: { plan_id: 42 } });
		handleWSMessage(ctx, { type: EventTypes.DuelBoutResolved, payload: { plan_id: 42 } });
		await flush();
		landOlder(detail(older));
		await flush();

		expect(ctx.plans.find((p) => p.id === 42)?.preparation_notes).toBe('newer');
	});

	it('plan.updated refetches that plan, whichever route saved it', async () => {
		const ctx = makeCtx({ plans: [makePlan({ id: 42, status: 'resolving' })] });
		getPlanMock.mockResolvedValue(detail(makePlan({ id: 42, status: 'resolving', preparation_notes: 'fresh' })));

		handleWSMessage(ctx, { type: EventTypes.PlanUpdated, payload: { plan_id: 42 } });
		await flush();

		expect(getPlanMock).toHaveBeenCalledWith(42);
		expect(ctx.plans.find((p) => p.id === 42)?.preparation_notes).toBe('fresh');
	});

	// A frame sends a move's own message first, which starts a read, and plan.updated after it with the row.
	it('plan.updated’s own row is on the page at once, and a read still out for the plan is dropped', async () => {
		const ctx = makeCtx({ plans: [makePlan({ id: 42, status: 'resolving' })] });
		let landOlder!: (d: Awaited<ReturnType<typeof getPlan>>) => void;
		getPlanMock.mockImplementationOnce(
			() =>
				new Promise((res) => {
					landOlder = res;
				}),
		);
		const carried = makePlan({ id: 42, status: 'resolving', preparation_notes: 'carried' });

		handleWSMessage(ctx, { type: EventTypes.DuelBoutDeclared, payload: { plan_id: 42 } });
		handleWSMessage(ctx, { type: EventTypes.PlanUpdated, payload: { plan_id: 42, plan: carried } });
		expect(ctx.plans).toEqual([carried]);
		expect(getPlanMock).toHaveBeenCalledTimes(1);
		landOlder(detail(makePlan({ id: 42, status: 'resolving', preparation_notes: 'older' })));
		await flush();

		expect(ctx.plans).toEqual([carried]);
	});

	it('a failed read that something newer has spoken for does not reload the plans', async () => {
		const ctx = makeCtx({ plans: [makePlan({ id: 42, status: 'resolving' })] });
		let fail!: (e: Error) => void;
		getPlanMock.mockImplementationOnce(
			() =>
				new Promise((_res, rej) => {
					fail = rej;
				}),
		);

		handleWSMessage(ctx, { type: EventTypes.DuelBoutDeclared, payload: { plan_id: 42 } });
		handleWSMessage(ctx, {
			type: EventTypes.PlanUpdated,
			payload: { plan_id: 42, plan: makePlan({ id: 42, status: 'resolving' }) },
		});
		fail(new Error('offline'));
		await flush();

		expect(listPlansMock).not.toHaveBeenCalled();
	});
});

// The page's reads go to the hand-off gate (lib/sync/handOff), which may hold one until the row state
// comes. Its own orders are tested there; here, that what the handlers give it cannot go backwards.
describe('reads through the hand-off gate', () => {
	const tick = () => new Promise((r) => setTimeout(r, 0));
	const list = (...plans: Plan[]) => ({ plans }) as Awaited<ReturnType<typeof listPlans>>;
	const scene = (id: number) =>
		({ scene: { id, kind: 'turn' }, peers: [] }) as unknown as Awaited<ReturnType<typeof getActiveScene>>;
	const resolving = () => makePlan({ id: 42, status: 'resolving' });
	const resolved = () => makePlan({ id: 42, status: 'resolved', result: 'make' });
	beforeEach(() => {
		vi.stubGlobal('window', { dispatchEvent: vi.fn() });
	});
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	/** A ctx whose reads and messages pass through a real gate, on a resolving plan's card. */
	function gated(over: Partial<WSContext> = {}) {
		const ctx = makeCtx({ plans: [resolving()], ...over });
		const caps: Array<() => void> = [];
		const handOff = createHandOff({
			view: () => ({
				phase: 'main_event',
				rowState: ctx.rowState ?? null,
				turnSceneID: ctx.activeScene?.id ?? null,
				plans: ctx.plans,
				viewerID: 1,
			}),
			apply: (m) => handleWSMessage(ctx, m),
			after: (_ms, fn) => {
				caps.push(fn);
				return () => {};
			},
		});
		ctx.landRead = handOff.read;
		/** Lets every wait run out, so nothing is left held to hide a stale write. */
		const runOut = () => caps.splice(0).forEach((fn) => fn());
		return { ctx, handOff, runOut };
	}
	const rowState = { type: EventTypes.RowStateChanged, payload: { row_state: { kind: 'scene_setting' } } };

	it('a list read that answers before plan.resolved keeps the card until the row state', async () => {
		const { ctx, handOff } = gated();
		listPlansMock.mockResolvedValue(list(resolved()));

		(await readPlans(ctx))();
		expect(ctx.plans[0].status).toBe('resolving');
		handOff.receive([{ type: EventTypes.PlanResolved, payload: { plan_id: 42, result: 'make' } }, rowState]);
		expect(ctx.plans[0].status).toBe('resolved');
		expect(ctx.rowState?.kind).toBe('scene_setting');
	});

	it('a single-plan refetch the same: plan.updated’s answer cannot take the card early', async () => {
		const { ctx, handOff } = gated();
		getPlanMock.mockResolvedValueOnce({ plan: resolved() } as Awaited<ReturnType<typeof getPlan>>);

		handOff.receive([{ type: EventTypes.PlanUpdated, payload: { plan_id: 42 } }]);
		await tick();
		expect(ctx.plans[0].status).toBe('resolving');
		handOff.receive([{ type: EventTypes.PlanResolved, payload: { plan_id: 42, result: 'make' } }, rowState]);
		expect(ctx.plans[0].status).toBe('resolved');
	});

	it('a list read sent before plan.resolved cannot bring the card back', async () => {
		const { ctx, handOff, runOut } = gated();
		let land!: (d: Awaited<ReturnType<typeof listPlans>>) => void;
		listPlansMock.mockImplementationOnce(() => new Promise((res) => (land = res)));

		const read = readPlans(ctx);
		handOff.receive([{ type: EventTypes.PlanResolved, payload: { plan_id: 42, result: 'make' } }, rowState]);
		land(list(resolving()));
		(await read)();
		runOut();

		expect(ctx.plans[0].status).toBe('resolved');
	});

	it('a list read keeps a plan the socket added after it was sent', async () => {
		const { ctx, handOff } = gated();
		let land!: (d: Awaited<ReturnType<typeof listPlans>>) => void;
		listPlansMock.mockImplementationOnce(() => new Promise((res) => (land = res)));

		const read = readPlans(ctx);
		handOff.receive([{ type: EventTypes.PlanPrepared, payload: { plan: makePlan({ id: 43 }) } }]);
		land(list(resolving()));
		(await read)();

		expect(ctx.plans.map((p) => p.id)).toEqual([42, 43]);
	});

	it('plan.resolving for a plan the page has not seen adds it, as a plan born resolving is never prepared here', async () => {
		const { ctx, handOff } = gated({ plans: [] });
		handOff.receive([{ type: EventTypes.PlanResolving, payload: { plan: resolving() } }]);
		expect(ctx.plans.map((p) => [p.id, p.status])).toEqual([[42, 'resolving']]);
	});

	it('a list read sent before plan.resolving cannot put the plan back to waiting', async () => {
		const pending = makePlan({ id: 42, status: 'pending' });
		const { ctx, handOff, runOut } = gated({ plans: [pending] });
		let land!: (d: Awaited<ReturnType<typeof listPlans>>) => void;
		listPlansMock.mockImplementationOnce(() => new Promise((res) => (land = res)));

		const read = readPlans(ctx);
		handOff.receive([{ type: EventTypes.PlanResolving, payload: { plan: resolving() } }]);
		land(list(pending));
		(await read)();
		runOut();

		expect(ctx.plans[0].status).toBe('resolving');
	});

	it('an older list read landing after a newer one is dropped', async () => {
		const { ctx } = gated();
		const noted = (notes: string) => makePlan({ id: 42, status: 'resolving', preparation_notes: notes });
		let land!: (d: Awaited<ReturnType<typeof listPlans>>) => void;
		listPlansMock.mockImplementationOnce(() => new Promise((res) => (land = res)));
		listPlansMock.mockResolvedValueOnce(list(noted('newer')));

		const older = readPlans(ctx);
		(await readPlans(ctx))();
		land(list(noted('older')));
		(await older)();

		expect(ctx.plans[0].preparation_notes).toBe('newer');
	});

	it('a scene read sent before scene.ended cannot bring the scene back', async () => {
		const { ctx, handOff, runOut } = gated({ plans: [], activeScene: { id: 9, kind: 'turn' } as never });
		let land!: (d: Awaited<ReturnType<typeof getActiveScene>>) => void;
		getActiveSceneMock.mockImplementationOnce(() => new Promise((res) => (land = res)));

		const read = readActiveScene(ctx);
		handOff.receive([{ type: EventTypes.SceneEnded, payload: { scene_id: 9 } }, rowState]);
		land(scene(9));
		await read;
		// Nor does it start a wait that the next message would sit behind.
		handOff.receive([{ type: EventTypes.PlanPrepared, payload: { plan: makePlan({ id: 43 }) } }]);
		expect(ctx.plans).toHaveLength(1);
		runOut();

		expect(ctx.activeScene).toBeNull();
	});

	it('a held scene read is dropped when a newer one has answered', async () => {
		const { ctx, runOut } = gated({ plans: [], activeScene: null });
		getActiveSceneMock.mockResolvedValueOnce(scene(9));
		getActiveSceneMock.mockResolvedValueOnce({ scene: null, peers: [] });

		await readActiveScene(ctx); // would draw a scene: held
		await readActiveScene(ctx); // says what is on screen: applied
		runOut();

		expect(ctx.activeScene).toBeNull();
	});

	it('a scene read sent before scene.started cannot take the new scene away', async () => {
		const { ctx, handOff, runOut } = gated({ plans: [], activeScene: null });
		let land!: (d: Awaited<ReturnType<typeof getActiveScene>>) => void;
		getActiveSceneMock.mockImplementationOnce(() => new Promise((res) => (land = res)));

		const read = readActiveScene(ctx);
		handOff.receive([{ type: EventTypes.SceneStarted, payload: { scene: { id: 9, kind: 'turn' }, peers: [] } }]);
		land({ scene: null, peers: [] });
		await read;
		runOut();

		expect(ctx.activeScene?.id).toBe(9);
	});

	it('a scene read sent before a peer was claimed cannot undo the claim', async () => {
		const peer = (controller: number | null) => ({ peer_asset_id: 5, controller_player_id: controller });
		const { ctx, handOff } = gated({
			plans: [],
			activeScene: { id: 9, kind: 'turn' } as never,
			activeScenePeers: [peer(null)] as never,
		});
		let land!: (d: Awaited<ReturnType<typeof getActiveScene>>) => void;
		getActiveSceneMock.mockImplementationOnce(() => new Promise((res) => (land = res)));

		const read = readActiveScene(ctx);
		handOff.receive([
			{
				type: EventTypes.ScenePeerClaimed,
				payload: { scene_id: 9, peer_asset_id: 5, controller_id: 2 },
			},
		]);
		land({ scene: { id: 9, kind: 'turn' }, peers: [peer(null)] } as never);
		await read;

		expect(ctx.activeScenePeers[0].controller_player_id).toBe(2);
	});

	// A second plan appearing on the screen waits like a card leaving it.
	const nested = (status: Plan['status']) => makePlan({ id: 77, status });
	const detail = (plan: Plan) => ({ plan }) as Awaited<ReturnType<typeof getPlan>>;

	it('a held single-plan read is dropped when a newer one has answered', async () => {
		const { ctx, handOff, runOut } = gated({ plans: [] });
		getPlanMock.mockResolvedValueOnce(detail(nested('resolving'))); // would draw a card: waits
		getPlanMock.mockResolvedValueOnce(detail(nested('resolved'))); // draws none: applied

		handOff.receive([{ type: EventTypes.PlanUpdated, payload: { plan_id: 77 } }]);
		await tick();
		// Straight to the handler: through the gate it would wait behind the first.
		handleWSMessage(ctx, { type: EventTypes.PlanUpdated, payload: { plan_id: 77 } });
		await tick();
		runOut();

		expect(ctx.plans.map((p) => p.status)).toEqual(['resolved']);
	});

	it('an older single-plan answer arriving late starts no wait', async () => {
		const { ctx, handOff } = gated();
		let land!: (d: Awaited<ReturnType<typeof getPlan>>) => void;
		getPlanMock.mockImplementationOnce(() => new Promise((res) => (land = res)));
		getPlanMock.mockResolvedValueOnce(detail(resolving()));

		handOff.receive([{ type: EventTypes.PlanUpdated, payload: { plan_id: 42 } }]);
		handOff.receive([{ type: EventTypes.PlanUpdated, payload: { plan_id: 42 } }]);
		await tick();
		land(detail(resolved()));
		await tick();
		handOff.receive([{ type: EventTypes.PlanPrepared, payload: { plan: makePlan({ id: 43 }) } }]);

		expect(ctx.plans.map((p) => p.id)).toEqual([42, 43]);
	});

	it('a held list read is dropped when a newer one has applied', async () => {
		const { ctx, runOut } = gated({ plans: [] });
		listPlansMock.mockResolvedValueOnce(list(nested('resolving'))); // would draw a card: waits
		listPlansMock.mockResolvedValueOnce(list(nested('resolved'))); // draws none: applied

		(await readPlans(ctx))();
		(await readPlans(ctx))();
		runOut();

		expect(ctx.plans.map((p) => p.status)).toEqual(['resolved']);
	});

	it('an older list arriving late starts no wait', async () => {
		const { ctx, handOff } = gated();
		let land!: (d: Awaited<ReturnType<typeof listPlans>>) => void;
		listPlansMock.mockImplementationOnce(() => new Promise((res) => (land = res)));
		listPlansMock.mockResolvedValueOnce(list(resolving()));

		const older = readPlans(ctx);
		(await readPlans(ctx))();
		land(list(resolved())); // would take the card
		(await older)();
		handOff.receive([{ type: EventTypes.PlanPrepared, payload: { plan: makePlan({ id: 43 }) } }]);

		expect(ctx.plans.map((p) => p.id)).toEqual([42, 43]);
	});

	it('a scene read that fails leaves the scene on screen', async () => {
		const open = { id: 9, kind: 'turn' } as never;
		const { ctx } = gated({ plans: [], activeScene: open });

		await readActiveScene(ctx);

		expect(ctx.activeScene).toBe(open);
	});

	// The page's resync writes the plans and the scene itself, so it must tell the guards: a read
	// sent before its own would otherwise be held as if it brought something new, and applied late.
	describe('a resync', () => {
		const later = <T>() => {
			let land!: (d: T) => void;
			const promise = new Promise<T>((res) => (land = res));
			return { promise, land };
		};
		const noScene = { scene: null, peers: [] };

		it('drops a list read sent before it, which would bring a finished card back', async () => {
			const { ctx, handOff, runOut } = gated();
			const stale = later<Awaited<ReturnType<typeof listPlans>>>();
			listPlansMock.mockReturnValueOnce(stale.promise);

			const read = readPlans(ctx);
			startResync(ctx, handOff.flush)([resolved()], noScene);
			stale.land(list(resolving()));
			(await read)();
			runOut();

			expect(ctx.plans[0].status).toBe('resolved');
		});

		it('drops a single-plan read sent before it', async () => {
			const { ctx, handOff, runOut } = gated();
			const stale = later<Awaited<ReturnType<typeof getPlan>>>();
			getPlanMock.mockReturnValueOnce(stale.promise);

			handOff.receive([{ type: EventTypes.PlanUpdated, payload: { plan_id: 42 } }]);
			startResync(ctx, handOff.flush)([resolved()], noScene);
			stale.land({ plan: resolving() } as Awaited<ReturnType<typeof getPlan>>);
			await tick();
			runOut();

			expect(ctx.plans[0].status).toBe('resolved');
		});

		it('drops a scene read sent before it', async () => {
			const { ctx, handOff, runOut } = gated({ plans: [], activeScene: null });
			const stale = later<Awaited<ReturnType<typeof getActiveScene>>>();
			getActiveSceneMock.mockReturnValueOnce(stale.promise);

			const read = readActiveScene(ctx);
			startResync(ctx, handOff.flush)([], noScene);
			stale.land(scene(9));
			await read;
			runOut();

			expect(ctx.activeScene).toBeNull();
		});

		it('leaves a list read sent after its own to land on top, waiting or not', async () => {
			const { ctx, handOff } = gated();
			listPlansMock.mockResolvedValueOnce(list(resolved()));

			const land = startResync(ctx, handOff.flush);
			(await readPlans(ctx))(); // would take the card: waits
			land([resolving()], noScene);

			// Applied with the resync, not left for the cap.
			expect(ctx.plans[0].status).toBe('resolved');
		});

		it('keeps a list that landed after its own reads went out', async () => {
			const { ctx, handOff } = gated();
			const noted = (notes: string) => makePlan({ id: 42, status: 'resolving', preparation_notes: notes });
			listPlansMock.mockResolvedValueOnce(list(noted('newer')));

			const land = startResync(ctx, handOff.flush);
			(await readPlans(ctx))();
			land([noted('older')], noScene);

			expect(ctx.plans[0].preparation_notes).toBe('newer');
		});

		it('keeps a single plan read after its own reads went out', async () => {
			const { ctx, handOff } = gated();
			const noted = (notes: string) => makePlan({ id: 42, status: 'resolving', preparation_notes: notes });
			getPlanMock.mockResolvedValueOnce({ plan: noted('newer') } as Awaited<ReturnType<typeof getPlan>>);

			const land = startResync(ctx, handOff.flush);
			handOff.receive([{ type: EventTypes.PlanUpdated, payload: { plan_id: 42 } }]);
			await tick();
			land([noted('older')], noScene);

			expect(ctx.plans[0].preparation_notes).toBe('newer');
		});

		it('keeps a scene that ended after its own reads went out', () => {
			const { ctx, handOff } = gated({ plans: [], activeScene: { id: 9, kind: 'turn' } as never });

			const land = startResync(ctx, handOff.flush);
			handOff.receive([{ type: EventTypes.SceneEnded, payload: { scene_id: 9 } }, rowState]);
			land([], { scene: { id: 9, kind: 'turn' } as never, peers: [] });

			expect(ctx.activeScene).toBeNull();
		});

		it('leaves the scene on screen when its own scene read failed', () => {
			const open = { id: 9, kind: 'turn' } as never;
			const { ctx, handOff } = gated({ plans: [], activeScene: open });

			startResync(ctx, handOff.flush)([], null);

			expect(ctx.activeScene).toBe(open);
		});

		describe('a scene read that failed is asked again by itself', () => {
			beforeEach(() => {
				vi.useFakeTimers();
			});
			afterEach(() => {
				vi.useRealTimers();
			});
			const page = () => gated({ plans: [], activeScene: null });
			const shown = (ctx: WSContext) => (ctx.activeScene as { id: number } | null)?.id ?? null;

			it('the resync’s own, more slowly each time, until one lands', async () => {
				const { ctx, handOff, runOut } = page();
				startResync(ctx, handOff.flush)([], null);
				getActiveSceneMock.mockRejectedValueOnce(new Error('down')).mockResolvedValueOnce(scene(9));

				await vi.advanceTimersByTimeAsync(1000);
				expect(getActiveSceneMock).toHaveBeenCalledTimes(1);
				await vi.advanceTimersByTimeAsync(1999);
				expect(getActiveSceneMock).toHaveBeenCalledTimes(1);
				await vi.advanceTimersByTimeAsync(1);
				runOut();
				expect(shown(ctx)).toBe(9);
				await vi.advanceTimersByTimeAsync(120_000);
				expect(getActiveSceneMock).toHaveBeenCalledTimes(2);
			});

			// An event's read sent after the resync's drops the resync's answer, landed in either order.
			for (const order of ['before', 'after'] as const) {
				it(`a newer read that fails ${order} the resync lands does not lose the scene`, async () => {
					const { ctx, handOff, runOut } = page();
					const land = startResync(ctx, handOff.flush);
					let fail!: (e: Error) => void;
					getActiveSceneMock.mockReturnValueOnce(new Promise((_, rej) => (fail = rej)));
					const newer = readActiveScene(ctx);
					getActiveSceneMock.mockResolvedValue(scene(9));
					if (order === 'after') land([], scene(9));
					fail(new Error('down'));
					await newer;
					if (order === 'before') land([], scene(9));

					await vi.advanceTimersByTimeAsync(1000);
					runOut();
					expect(shown(ctx)).toBe(9);
				});
			}

			it('but not one that a newer read has overtaken', async () => {
				const { ctx } = page();
				let fail!: (e: Error) => void;
				getActiveSceneMock.mockReturnValueOnce(new Promise((_, rej) => (fail = rej)));
				const older = readActiveScene(ctx);
				getActiveSceneMock.mockResolvedValueOnce(scene(9));
				await readActiveScene(ctx);
				fail(new Error('down'));
				await older;

				await vi.advanceTimersByTimeAsync(120_000);
				expect(getActiveSceneMock).toHaveBeenCalledTimes(2);
			});

			it('and not once the page is gone', async () => {
				const { ctx, handOff } = page();
				stopReadRetries(ctx);
				startResync(ctx, handOff.flush)([], null);

				await vi.advanceTimersByTimeAsync(120_000);
				expect(getActiveSceneMock).not.toHaveBeenCalled();
			});
		});

		it('asks for the table when a plan can be read neither by itself nor with the list', async () => {
			const loadGameState = vi.fn();
			const { ctx } = gated({ loadGameState });
			getPlanMock.mockRejectedValueOnce(new Error('down'));
			listPlansMock.mockRejectedValueOnce(new Error('down'));

			handleWSMessage(ctx, { type: EventTypes.PlanUpdated, payload: { plan_id: 42 } });
			await tick();
			await tick();

			expect(loadGameState).toHaveBeenCalledTimes(1);
		});
	});
});

describe('asset.destroyed', () => {
	const asset = (id: number, over: Record<string, unknown> = {}) => ({
		id,
		name: `a${id}`,
		owner_id: 1,
		marginalia: [],
		is_destroyed: false,
		destroyed_at: null,
		...over,
	});

	it('keeps the asset, flagged destroyed, so name lookups still resolve (as after a reload)', () => {
		const ctx = makeCtx({ assets: [asset(1), asset(2)] as never });
		handleWSMessage(ctx, { type: EventTypes.AssetDestroyed, payload: { asset_id: 2 } });
		expect(ctx.assets).toHaveLength(2);
		const gone = ctx.assets.find((a) => a.id === 2)!;
		expect(gone.name).toBe('a2');
		expect(gone.is_destroyed).toBe(true);
		expect(ctx.assets.find((a) => a.id === 1)!.is_destroyed).toBe(false);
	});

	it("stamps destroyed_at from the server's value, not the client clock", () => {
		const ctx = makeCtx({ assets: [asset(1)] as never });
		handleWSMessage(ctx, {
			type: EventTypes.AssetDestroyed,
			payload: { asset_id: 1, destroyed_at: '2026-01-02T03:04:05Z' },
		});
		expect(ctx.assets[0].destroyed_at).toBe('2026-01-02T03:04:05Z');
	});

	it('falls back to a client stamp when the payload has none', () => {
		const ctx = makeCtx({ assets: [asset(1)] as never });
		handleWSMessage(ctx, { type: EventTypes.AssetDestroyed, payload: { asset_id: 1 } });
		expect(ctx.assets[0].destroyed_at).toEqual(expect.any(String));
	});

	it('keeps a destroyed asset out of the break pickers and at-risk counts, and live ones in', () => {
		const marg = [
			{ id: 1, is_torn: false },
			{ id: 2, is_torn: false },
		];
		const ctx = makeCtx({
			assets: [
				asset(1, { asset_type: 'resource', marginalia: marg }),
				asset(2, { asset_type: 'resource', marginalia: marg }),
			] as never,
		});
		handleWSMessage(ctx, { type: EventTypes.AssetDestroyed, payload: { asset_id: 1 } });
		expect(ctx.assets.find((a) => a.id === 1)!.is_destroyed).toBe(true);
		expect(breakableAssets(ctx.assets).map((a) => a.id)).toEqual([2]);
		expect(atRiskCountByPlayer(ctx.assets).get(1) ?? 0).toBeLessThanOrEqual(1);
	});
});

describe('prologue.turn_advanced', () => {
	const round = (claims_made: number, round: number) => ({
		current_player_id: 1,
		turn_number: claims_made + 1,
		claims_made,
		round,
		claimant_ids: [1, 2, 3],
	});
	const titleOf = (ctx: WSContext) =>
		tableTitle({
			phase: 'prologue',
			current_row: 0,
			plan_type: null,
			prologue_round: ctx.prologue.rounds.titleRound,
			prologue_ranking_step: null,
			shake_up_category: null,
		});

	// The title bar reads the round off the table's round store ("Prologue · Round 2").
	it('moves the round store on to the round the event names', () => {
		const ctx = makeCtx();
		handleWSMessage(ctx, { type: EventTypes.PrologueTurnAdvanced, payload: round(3, 2) });
		expect(ctx.prologue.rounds.state.round).toBe(2);
	});

	// Two claims' events can arrive in either order: the older must not roll the title back.
	it('keeps the newer round when an older event arrives after it', () => {
		const ctx = makeCtx();
		handleWSMessage(ctx, { type: EventTypes.PrologueTurnAdvanced, payload: round(3, 2) });
		handleWSMessage(ctx, { type: EventTypes.PrologueTurnAdvanced, payload: round(2, 1) });
		expect(ctx.prologue.rounds.state).toMatchObject({ round: 2, claims_made: 3 });
	});

	// The claim that ends round 3 sends round 0 while the ranking step is still null, until
	// prologue.ranking_step_changed arrives: the title must not fall back to the retired name.
	it('keeps the title on the last round when the last claim sends round 0', () => {
		const ctx = makeCtx();
		handleWSMessage(ctx, { type: EventTypes.PrologueTurnAdvanced, payload: round(8, 3) });
		expect(titleOf(ctx)).toBe('Prologue · Round 3');
		handleWSMessage(ctx, { type: EventTypes.PrologueTurnAdvanced, payload: { ...round(9, 0), claimant_ids: [] } });
		expect(titleOf(ctx)).toBe('Prologue · Round 3');
	});

	it('leaves the round alone for a payload from a server that sends no round', () => {
		const ctx = makeCtx();
		handleWSMessage(ctx, { type: EventTypes.PrologueTurnAdvanced, payload: round(4, 2) });
		const held = ctx.prologue.rounds.state;
		handleWSMessage(ctx, { type: EventTypes.PrologueTurnAdvanced, payload: { current_player_id: 2, turn_number: 5 } });
		expect(ctx.prologue.rounds.state).toBe(held);
	});

	// PrologueView hears the event on the channel only after the store has it, so a subscriber
	// that reads the round sees the state the event carries.
	it('gives the round store the state before the channel subscribers hear the event', () => {
		const ctx = makeCtx();
		let seen: number | null = null;
		ctx.prologue.events.on('prologue.turn_advanced', () => {
			seen = ctx.prologue.rounds.state.round;
		});
		handleWSMessage(ctx, { type: EventTypes.PrologueTurnAdvanced, payload: round(3, 2) });
		expect(seen).toBe(2);
	});
});

describe('the other prologue events', () => {
	// Each goes to PrologueView on the table's channel, typed, rather than over window.
	it.each([
		[EventTypes.PrologueChoiceClaimed, { player_id: 1, tile_id: 'x' }],
		[EventTypes.PrologueExtraPeerCreated, { player_id: 1, tile_id: 'x', asset_id: 9 }],
		[EventTypes.PrologueClosingReadyChanged, { player_id: 1, ready: true }],
		[EventTypes.PrologueTrackRanked, { track: 'power', ranked: [1, 2] }],
	] as const)('relays %s on the channel', (type, payload) => {
		const ctx = makeCtx();
		const heard = vi.fn();
		ctx.prologue.events.on(type, heard);
		handleWSMessage(ctx, { type, payload });
		expect(heard).toHaveBeenCalledWith(payload);
	});

	it('moves the game on to the ranking step, then relays the event', () => {
		const ctx = makeCtx({ game: { prologue_ranking_step: null } as WSContext['game'] });
		// Recorded, not asserted inside the handler: the channel catches a subscriber's throw, so an
		// expect there would be a stray error rather than a failed test.
		let stepWhenHeard: unknown = 'not heard';
		ctx.prologue.events.on('prologue.ranking_step_changed', () => {
			stepWhenHeard = ctx.game?.prologue_ranking_step;
		});
		handleWSMessage(ctx, { type: EventTypes.PrologueRankingStepChanged, payload: { step: 'power' } });
		expect(stepWhenHeard).toBe('power');
	});
});

describe('marginalia.updated', () => {
	const note = (over: Record<string, unknown> = {}) => ({
		id: 5,
		asset_id: 1,
		position: 2,
		text: 'a note',
		is_torn: false,
		title: null,
		...over,
	});
	const peer = () => ({ id: 1, marginalia: [note({ id: 4, position: 1 }), note()] });
	const game = (established: boolean) => ({ throne_established: established }) as WSContext['game'];

	it('replaces the marginalia where it stands', () => {
		const ctx = makeCtx({ assets: [peer()] as never, game: game(false) });
		handleWSMessage(ctx, {
			type: EventTypes.MarginaliaUpdated,
			payload: { asset_id: 1, marginalia: note({ text: 'rewritten' }) },
		});
		expect(ctx.assets[0].marginalia.map((m) => m.text)).toEqual(['a note', 'rewritten']);
	});

	// A Shake-Up title stamped on a marginalia the peer already had arrives as an update, not an add
	// (owner, 2026-12-15): without this the monarch's crown would wait for a reload.
	it('establishes the throne when the marginalia now bears the monarch title', () => {
		const ctx = makeCtx({ assets: [peer()] as never, game: game(false) });
		handleWSMessage(ctx, {
			type: EventTypes.MarginaliaUpdated,
			payload: { asset_id: 1, marginalia: note({ text: 'The Monarch', title: 'monarch' }) },
		});
		expect(ctx.game?.throne_established).toBe(true);
	});

	// A text edit and a Shake-Up claim of one marginalia can broadcast in either order; the title,
	// once stamped, is never taken away by a later-arriving update that predates it.
	it('ignores a stale update that carries no title for a marginalia that has one, words included', () => {
		const titled = { id: 1, marginalia: [note({ id: 5, title: 'monarch', text: 'The Monarch' })] };
		const ctx = makeCtx({ assets: [titled] as never, game: game(true) });
		handleWSMessage(ctx, {
			type: EventTypes.MarginaliaUpdated,
			payload: { asset_id: 1, marginalia: note({ id: 5, text: 'edited meanwhile', title: null }) },
		});
		expect(ctx.assets[0].marginalia[0]).toMatchObject({ text: 'The Monarch', title: 'monarch' });
	});

	it('leaves the throne alone for a title outside the line, and for a plain edit', () => {
		const ctx = makeCtx({ assets: [peer()] as never, game: game(false) });
		handleWSMessage(ctx, {
			type: EventTypes.MarginaliaUpdated,
			payload: { asset_id: 1, marginalia: note({ title: 'spymaster' }) },
		});
		handleWSMessage(ctx, { type: EventTypes.MarginaliaUpdated, payload: { asset_id: 1, marginalia: note() } });
		expect(ctx.game?.throne_established).toBe(false);
	});
});

describe('asset.taken', () => {
	// The take payload is a raw asset row: an owner and a name, no marginalia or secret count.
	const row = (id: number, ownerID: number) => ({ id, name: `a${id}`, owner_id: ownerID });
	const made = (id: number, ownerID: number) => ({ ...row(id, ownerID), marginalia: [], secret_count: 0 });

	it('changes the owner of an asset it knows and keeps its marginalia', () => {
		const notes = [{ id: 5, text: 'a note', is_torn: false }];
		const ctx = makeCtx({ assets: [{ ...made(1, 2), marginalia: notes }] as never });
		handleWSMessage(ctx, { type: EventTypes.AssetTaken, payload: { asset: row(1, 3) } });
		expect(ctx.assets).toHaveLength(1);
		expect(ctx.assets[0].owner_id).toBe(3);
		expect(ctx.assets[0].marginalia).toEqual(notes);
	});

	// Two Prologue claims in one moment release their events in either order, so claim B's take of
	// the asset claim A has just made can reach a tab before A's asset.created.
	it('inserts an asset it has not seen, owned by its taker and with empty notes', () => {
		const ctx = makeCtx({ assets: [] });
		handleWSMessage(ctx, { type: EventTypes.AssetTaken, payload: { asset: row(9, 3) } });
		expect(ctx.assets).toHaveLength(1);
		expect(ctx.assets[0].owner_id).toBe(3);
		expect(ctx.assets[0].marginalia).toEqual([]);
		expect(ctx.assets[0].secret_count).toBe(0);
	});

	it("leaves the taker as owner when the maker's asset.created arrives after the take", () => {
		const ctx = makeCtx({ assets: [] });
		handleWSMessage(ctx, { type: EventTypes.AssetTaken, payload: { asset: row(9, 3) } });
		handleWSMessage(ctx, { type: EventTypes.AssetCreated, payload: { asset: made(9, 2) } });
		expect(ctx.assets).toHaveLength(1);
		expect(ctx.assets[0].owner_id).toBe(3);
	});

	it('gives the same board in either order', () => {
		const forward = makeCtx({ assets: [] });
		handleWSMessage(forward, { type: EventTypes.AssetCreated, payload: { asset: made(9, 2) } });
		handleWSMessage(forward, { type: EventTypes.AssetTaken, payload: { asset: row(9, 3) } });
		const backward = makeCtx({ assets: [] });
		handleWSMessage(backward, { type: EventTypes.AssetTaken, payload: { asset: row(9, 3) } });
		handleWSMessage(backward, { type: EventTypes.AssetCreated, payload: { asset: made(9, 2) } });
		expect(backward.assets).toEqual(forward.assets);
	});
});

describe('asset.updated', () => {
	const notes = [{ id: 5, text: 'a note', is_torn: false }];
	const held = { id: 1, name: 'Old name', is_leveraged: false, marginalia: notes, secret_count: 2 };

	it('replaces what it knows of an asset the server sent whole', () => {
		const ctx = makeCtx({ assets: [held] as never });
		const fresh = [{ id: 5, text: 'a note', is_torn: true }];
		handleWSMessage(ctx, {
			type: EventTypes.AssetUpdated,
			payload: { asset: { ...held, name: 'New name', marginalia: fresh, secret_count: 3 } },
		});
		expect(ctx.assets[0]).toMatchObject({ name: 'New name', marginalia: fresh, secret_count: 3 });
	});

	// After a change it had saved, the server could not read the asset's marginalia or secret
	// count, so it sent the bare row (handler/assets.go, loadAssetEnriched). Taking that as the
	// whole asset would blank its notes and its secrets on every screen with nothing said.
	it('keeps its own marginalia and secret count when the row came without them', () => {
		const ctx = makeCtx({ assets: [held] as never });
		handleWSMessage(ctx, {
			type: EventTypes.AssetUpdated,
			payload: { asset: { id: 1, name: 'New name', is_leveraged: true } },
		});
		expect(ctx.assets[0]).toMatchObject({ name: 'New name', is_leveraged: true, marginalia: notes, secret_count: 2 });
	});

	it('leaves the other assets alone', () => {
		const other = { ...held, id: 2, name: 'Other' };
		const ctx = makeCtx({ assets: [held, other] as never });
		handleWSMessage(ctx, { type: EventTypes.AssetUpdated, payload: { asset: { id: 1, name: 'New name' } } });
		expect(ctx.assets[1]).toBe(other);
	});
});

describe('active roll fetch ordering', () => {
	type RollDetail = Awaited<ReturnType<typeof getRoll>>;
	// Timers are faked for the whole describe: a roll fetch that fails asks again after a wait
	// (ROLL_RETRY_MS), and a real timer left from one test would fire in a later one and take
	// its mocked answers. Restoring real timers drops whatever a test left waiting.
	const flush = () => vi.advanceTimersByTimeAsync(0);
	// demand.leverage_set also announces itself on window; vitest runs in node.
	beforeEach(() => {
		vi.useFakeTimers();
		vi.stubGlobal('window', { dispatchEvent: vi.fn() });
	});
	afterEach(() => {
		vi.useRealTimers();
		vi.unstubAllGlobals();
	});

	const makeRoll = (over: Partial<DiceRoll> = {}): DiceRoll => ({
		id: 9,
		game_id: 1,
		plan_id: null,
		row_number: 3,
		is_shake_up: false,
		actor_id: 7,
		difficulty: 3,
		adjusted_difficulty: null,
		result: null,
		outcome: null,
		stage: 'leverage',
		created_at: '',
		resolved_at: null,
		shake_up_category: null,
		...over,
	});
	const makeDie = (id: number): DiceRollDie =>
		({
			id,
			roll_id: 9,
			player_id: 7,
			is_interference: false,
		}) as DiceRollDie;
	const detail = (roll: DiceRoll, over: Partial<RollDetail> = {}): RollDetail => ({
		roll,
		dice: [],
		votes: [],
		participants: [],
		...over,
	});
	const resolvedRoll = () => makeRoll({ outcome: 'make', result: 5, stage: 'resolved' });

	const created = (roll: DiceRoll) => ({ type: EventTypes.RollCreated, payload: { roll } });
	const resolved = (roll: DiceRoll, dice: DiceRollDie[]) => ({
		type: EventTypes.RollResolved,
		payload: { roll, dice },
	});

	// The first getRoll hangs until the test lands it by hand; later calls
	// answer straight away with `then`.
	function holdFirstFetch(then: RollDetail) {
		let land!: (d: RollDetail) => void;
		getRollMock.mockImplementationOnce(
			() =>
				new Promise((res) => {
					land = res;
				}),
		);
		getRollMock.mockResolvedValue(then);
		return (d: RollDetail) => land(d);
	}

	// What loadGameState does with the roll read: hand it to syncActiveRoll, in
	// the same tick. The read is held until the test lands (or fails) it, as a
	// slow response would be.
	function resync(ctx: WSContext, opts?: { votes?: boolean }) {
		let land!: (d: ActiveRollPayload) => void;
		let fail!: (e: Error) => void;
		getActiveRollMock.mockImplementationOnce(
			() =>
				new Promise((res, rej) => {
					land = res;
					fail = rej;
				}),
		);
		const done = syncActiveRoll(ctx, getActiveRollForGame(1), opts);
		return { land: (d: ActiveRollPayload) => land(d), fail: (e: Error) => fail(e), done };
	}

	it('normal order: the fetch installs the roll, roll.resolved updates it', async () => {
		const ctx = makeCtx();
		getRollMock.mockResolvedValueOnce(detail(makeRoll(), { dice: [makeDie(1)] }));

		handleWSMessage(ctx, created(makeRoll()));
		await flush();
		expect(ctx.activeRoll?.outcome).toBeNull();
		expect(ctx.activeRollDice.map((d) => d.id)).toEqual([1]);

		handleWSMessage(ctx, resolved(resolvedRoll(), [makeDie(1), makeDie(2)]));
		expect(ctx.activeRoll?.outcome).toBe('make');
		expect(ctx.activeRollDice.map((d) => d.id)).toEqual([1, 2]);
		await flush();
		// A roll whose fetch had landed costs no further requests.
		expect(getRollMock).toHaveBeenCalledTimes(1);
	});

	it('roll.resolved before the fetch lands leaves the page resolved', async () => {
		const ctx = makeCtx();
		const landStale = holdFirstFetch(
			detail(resolvedRoll(), {
				dice: [makeDie(1), makeDie(2)],
				participants: [{ roll_id: 9, player_id: 7, intent: null, is_ready: true }],
			}),
		);

		handleWSMessage(ctx, created(makeRoll()));
		handleWSMessage(ctx, resolved(resolvedRoll(), [makeDie(1), makeDie(2)]));

		// Resolved at once, from the event's own payload — before any fetch lands.
		expect(ctx.activeRoll?.outcome).toBe('make');
		expect(ctx.activeRollDice.map((d) => d.id)).toEqual([1, 2]);

		// The fetch read before the roll resolved lands late: it must not undo that.
		landStale(detail(makeRoll(), { dice: [makeDie(1)] }));
		await flush();

		expect(ctx.activeRoll?.outcome).toBe('make');
		expect(ctx.activeRollDice.map((d) => d.id)).toEqual([1, 2]);
		// A fetch started after the resolution fills in what the event doesn't carry.
		expect(ctx.activeRollParticipants.map((p) => p.player_id)).toEqual([7]);
	});

	it('a stale fetch cannot re-install the unresolved roll, even if the refetch fails', async () => {
		const ctx = makeCtx();
		let landStale!: (d: RollDetail) => void;
		getRollMock.mockImplementationOnce(
			() =>
				new Promise((res) => {
					landStale = res;
				}),
		);
		// Everything after the stale fetch is left rejecting (the default stub).

		handleWSMessage(ctx, created(makeRoll()));
		handleWSMessage(ctx, resolved(resolvedRoll(), [makeDie(1)]));
		landStale(detail(makeRoll()));
		await flush();

		expect(ctx.activeRoll?.outcome).toBe('make');
		expect(ctx.activeRollDice.map((d) => d.id)).toEqual([1]);
	});

	it('roll.resolved replaces an older roll still on screen while the new roll fetches', async () => {
		const older = makeRoll({ id: 4, outcome: 'mar', stage: 'resolved' });
		const ctx = makeCtx({
			activeRoll: older,
			activeRollDice: [makeDie(40)],
			activeRollVotes: [{ roll_id: 4, player_id: 7, voted: true }],
			activeRollParticipants: [{ roll_id: 4, player_id: 7, intent: null, is_ready: true }],
		} as unknown as Partial<WSContext>);
		const landStale = holdFirstFetch(detail(resolvedRoll(), { dice: [makeDie(1)] }));

		handleWSMessage(ctx, created(makeRoll()));
		handleWSMessage(ctx, resolved(resolvedRoll(), [makeDie(1)]));

		// Straight away, before any fetch lands: the new roll is on screen, and
		// the older roll's ballot and participants are not under it. (A later
		// fetch would also overwrite them, so this must be read before it lands.)
		expect(ctx.activeRoll?.id).toBe(9);
		expect(ctx.activeRoll?.outcome).toBe('make');
		expect(ctx.activeRollDice.map((d) => d.id)).toEqual([1]);
		expect(ctx.activeRollVotes).toEqual([]);
		expect(ctx.activeRollParticipants).toEqual([]);

		landStale(detail(makeRoll()));
		await flush();
		expect(ctx.activeRoll?.outcome).toBe('make');
	});

	it('roll.resolved for a roll nobody is loading is still ignored', () => {
		const shown = makeRoll({ id: 4 });
		const ctx = makeCtx({ activeRoll: shown } as unknown as Partial<WSContext>);

		handleWSMessage(ctx, resolved(resolvedRoll(), [makeDie(1)]));

		expect(ctx.activeRoll).toBe(shown);
		expect(getRollMock).not.toHaveBeenCalled();
	});

	it('the newest fetch wins when responses arrive out of order', async () => {
		const ctx = makeCtx();
		let landOlder!: (d: RollDetail) => void;
		getRollMock.mockImplementationOnce(
			() =>
				new Promise((res) => {
					landOlder = res;
				}),
		);
		getRollMock.mockResolvedValueOnce(detail(makeRoll(), { dice: [makeDie(1), makeDie(2)] }));

		handleWSMessage(ctx, created(makeRoll()));
		// A leverage die lands while the first fetch is out: the event can't be
		// patched in (no roll on screen yet), so it takes a fresh fetch instead.
		handleWSMessage(ctx, {
			type: EventTypes.RollLeverageAdded,
			payload: { roll_id: 9, die: makeDie(2) },
		});
		await flush();
		landOlder(detail(makeRoll(), { dice: [makeDie(1)] }));
		await flush();

		expect(ctx.activeRollDice.map((d) => d.id)).toEqual([1, 2]);
	});

	// The server answers a roll whole or not at all, so one failed ask leaves its dice, votes and
	// participants missing together, and nothing else brings them: ask again.
	it('a failed fetch is asked again, and leaves the screen as it was until an answer lands', async () => {
		const ctx = makeCtx();
		getRollMock.mockRejectedValueOnce(new Error('offline'));
		getRollMock.mockResolvedValueOnce(detail(makeRoll(), { dice: [makeDie(1), makeDie(2)] }));
		handleWSMessage(ctx, created(makeRoll()));
		await flush();
		expect(ctx.activeRoll?.id).toBeUndefined();

		await vi.advanceTimersByTimeAsync(ROLL_RETRY_MS);
		expect(getRollMock).toHaveBeenCalledTimes(2);
		expect(ctx.activeRoll?.id).toBe(9);
		expect(ctx.activeRollDice.map((d) => d.id)).toEqual([1, 2]);
	});

	it('gives up after ROLL_FETCH_TRIES asks and shows the roll as announced', async () => {
		const ctx = makeCtx();
		getRollMock.mockRejectedValue(new Error('offline'));
		handleWSMessage(ctx, created(makeRoll()));
		await vi.advanceTimersByTimeAsync(ROLL_RETRY_MS * ROLL_FETCH_TRIES);
		expect(getRollMock).toHaveBeenCalledTimes(ROLL_FETCH_TRIES);
		expect(ctx.activeRoll?.id).toBe(9);
		expect(ctx.activeRollDice).toEqual([]);

		await vi.advanceTimersByTimeAsync(ROLL_RETRY_MS * 5);
		expect(getRollMock).toHaveBeenCalledTimes(ROLL_FETCH_TRIES);
	});

	it('marks a roll it gave up on unread, and asks for the table', async () => {
		const loadGameState = vi.fn();
		const ctx = makeCtx({ loadGameState });
		getRollMock.mockRejectedValue(new Error('offline'));
		handleWSMessage(ctx, created(makeRoll()));
		await vi.advanceTimersByTimeAsync(ROLL_RETRY_MS * ROLL_FETCH_TRIES);
		expect(ctx.activeRoll?.unread).toBe(true);
		expect(loadGameState).toHaveBeenCalledTimes(1);
	});

	// A refetch for a roll already on screen that fails leaves the screen short of what it was for.
	it('asks for the table too when the roll it gave up on is already on screen', async () => {
		const loadGameState = vi.fn();
		const shown = makeRoll();
		const ctx = makeCtx({ loadGameState, activeRoll: shown, activeRollDice: [], activeRollParticipants: [] });
		getRollMock.mockRejectedValue(new Error('offline'));
		// The same event reads the plan, whose own failure would ask too.
		getPlanMock.mockResolvedValue({ plan: makePlan({ id: 42 }) } as Awaited<ReturnType<typeof getPlan>>);
		handleWSMessage(ctx, { type: EventTypes.DemandLeverageSet, payload: { plan_id: 42, roll_id: 9 } });
		await vi.advanceTimersByTimeAsync(ROLL_RETRY_MS * ROLL_FETCH_TRIES);
		expect(ctx.activeRoll).toBe(shown);
		expect(loadGameState).toHaveBeenCalledTimes(1);
	});

	it('an event for the roll while it waits takes over, and the wait asks nothing more', async () => {
		const ctx = makeCtx();
		getRollMock.mockRejectedValueOnce(new Error('offline'));
		getRollMock.mockResolvedValue(detail(makeRoll(), { dice: [makeDie(1), makeDie(2)] }));
		handleWSMessage(ctx, created(makeRoll()));
		await flush();
		handleWSMessage(ctx, { type: EventTypes.RollLeverageAdded, payload: { roll_id: 9, die: makeDie(2) } });
		await flush();
		expect(getRollMock).toHaveBeenCalledTimes(2);
		expect(ctx.activeRollDice.map((d) => d.id)).toEqual([1, 2]);

		await vi.advanceTimersByTimeAsync(ROLL_RETRY_MS * 5);
		expect(getRollMock).toHaveBeenCalledTimes(2);
	});

	it('a failed fetch falls back to the event payload only when nothing newer has landed', async () => {
		// Now the same failure racing a resolution: the fallback is the
		// unresolved roll, so it must not overwrite the resolved one.
		const raced = makeCtx();
		let failStale!: (e: Error) => void;
		getRollMock.mockImplementationOnce(
			() =>
				new Promise((_, rej) => {
					failStale = rej;
				}),
		);
		handleWSMessage(raced, created(makeRoll()));
		handleWSMessage(raced, resolved(resolvedRoll(), [makeDie(1)]));
		failStale(new Error('offline'));
		await vi.advanceTimersByTimeAsync(ROLL_RETRY_MS * ROLL_FETCH_TRIES);
		expect(raced.activeRoll?.outcome).toBe('make');
	});

	it("a plan-linked roll's fetch cannot bring the roll back after its plan resolved", async () => {
		const plan = makePlan({ id: 42, status: 'resolving' });
		const ctx = makeCtx({ plans: [plan] });
		const landStale = holdFirstFetch(detail(resolvedRoll()));
		getPlanMock.mockResolvedValue({ plan: makePlan({ id: 42, status: 'resolved', result: 'make' }) } as Awaited<
			ReturnType<typeof getPlan>
		>);
		const linked = makeRoll({ plan_id: 42 });

		handleWSMessage(ctx, created(linked));
		handleWSMessage(ctx, resolved({ ...resolvedRoll(), plan_id: 42 }, [makeDie(1)]));
		handleWSMessage(ctx, { type: EventTypes.PlanResolved, payload: { plan_id: 42, result: 'make' } });
		landStale(detail(linked));
		await flush();

		expect(ctx.activeRoll).toBeNull();
		expect(ctx.activeRollDice).toEqual([]);
	});

	it("a plan-linked roll's failed fetch cannot bring the roll back after its plan resolved", async () => {
		const ctx = makeCtx({ plans: [makePlan({ id: 42, status: 'resolving' })] });
		getPlanMock.mockResolvedValue({ plan: makePlan({ id: 42, status: 'resolved', result: 'make' }) } as Awaited<
			ReturnType<typeof getPlan>
		>);
		let landFirst!: (d: RollDetail) => void;
		getRollMock.mockImplementationOnce(
			() =>
				new Promise((res) => {
					landFirst = res;
				}),
		);
		// The fetch the resolution starts is left rejecting (the default stub): its
		// fallback is the announced roll, which must not outlive the plan either.
		const linked = makeRoll({ plan_id: 42 });

		handleWSMessage(ctx, created(linked));
		handleWSMessage(ctx, resolved({ ...resolvedRoll(), plan_id: 42 }, [makeDie(1)]));
		handleWSMessage(ctx, { type: EventTypes.PlanResolved, payload: { plan_id: 42, result: 'make' } });
		landFirst(detail(linked));
		await flush();

		expect(ctx.activeRoll).toBeNull();
		expect(ctx.activeRollDice).toEqual([]);
	});

	it('demand.leverage_set on the roll on screen cannot let a late answer undo roll.resolved', async () => {
		const ctx = makeCtx({
			activeRoll: makeRoll(),
			activeRollDice: [makeDie(1)],
		} as unknown as Partial<WSContext>);
		getPlanMock.mockResolvedValue({ plan: makePlan({ id: 42 }) } as Awaited<ReturnType<typeof getPlan>>);
		const landStale = holdFirstFetch(detail(resolvedRoll(), { dice: [makeDie(1), makeDie(2)] }));

		handleWSMessage(ctx, { type: EventTypes.DemandLeverageSet, payload: { plan_id: 42, roll_id: 9 } });
		handleWSMessage(ctx, resolved(resolvedRoll(), [makeDie(1), makeDie(2)]));
		// The leverage fetch was read before the roll resolved and lands last.
		landStale(detail(makeRoll(), { dice: [makeDie(1)] }));
		await flush();

		expect(ctx.activeRoll?.outcome).toBe('make');
		expect(ctx.activeRollDice.map((d) => d.id)).toEqual([1, 2]);
	});

	it("an event about another roll leaves the loading roll's fetch alone", async () => {
		const ctx = makeCtx();
		const landFirst = holdFirstFetch(detail(makeRoll(), { dice: [makeDie(99)] }));

		handleWSMessage(ctx, created(makeRoll()));
		handleWSMessage(ctx, {
			type: EventTypes.RollLeverageAdded,
			payload: { roll_id: 4, die: makeDie(2) },
		});
		landFirst(detail(makeRoll(), { dice: [makeDie(1)] }));
		await flush();

		expect(getRollMock).toHaveBeenCalledTimes(1);
		expect(ctx.activeRollDice.map((d) => d.id)).toEqual([1]);
	});

	// Every event about a roll that has nothing on screen to patch while the
	// roll's own fetch is out must supersede that fetch: its answer predates the
	// event. A new roll event that skips this goes unnoticed without this table.
	const rollEvents: [string, string, Record<string, unknown>][] = [
		['roll.leverage_added', EventTypes.RollLeverageAdded, { roll_id: 9, die: makeDie(2) }],
		['roll.stage_changed', EventTypes.RollStageChanged, { roll_id: 9, stage: 'resolved' }],
		['roll.intent_set', EventTypes.RollIntentSet, { roll_id: 9, player_id: 7, intent: 'aid' }],
		['roll.ready_changed', EventTypes.RollReadyChanged, { roll_id: 9, player_id: 7, is_ready: true }],
		['roll.vote_cast', EventTypes.RollVoteCast, { roll_id: 9, player_id: 7 }],
		['roll.vote_resolved', EventTypes.RollVoteResolved, { roll_id: 9, adjusted_difficulty: 4, ballot: [] }],
		['demand.leverage_set', EventTypes.DemandLeverageSet, { plan_id: 42, roll_id: 9 }],
	];
	it.each(rollEvents)('%s while the roll is still loading supersedes the stale fetch', async (_name, type, payload) => {
		const ctx = makeCtx();
		getPlanMock.mockResolvedValue({ plan: makePlan({ id: 42 }) } as Awaited<ReturnType<typeof getPlan>>);
		// The second fetch is the one that sees the event's effect (a die).
		const landStale = holdFirstFetch(detail(makeRoll(), { dice: [makeDie(99)] }));

		handleWSMessage(ctx, created(makeRoll()));
		handleWSMessage(ctx, { type, payload } as Parameters<typeof handleWSMessage>[1]);
		expect(getRollMock).toHaveBeenCalledTimes(2);
		landStale(detail(makeRoll(), { dice: [] }));
		await flush();

		expect(ctx.activeRoll?.id).toBe(9);
		expect(ctx.activeRollDice.map((d) => d.id)).toEqual([99]);
	});

	// The broadcast carries no value, the ballot being hidden, and can land after the answer
	// that told the page its own vote.
	it('roll.vote_cast keeps the vote the page already holds for that player', () => {
		const mine = { roll_id: 9, player_id: 7, voted: true as const, vote: 1 as const };
		const ctx = makeCtx({ activeRoll: makeRoll({ stage: 'voting' }), activeRollVotes: [mine] });

		handleWSMessage(ctx, { type: EventTypes.RollVoteCast, payload: { roll_id: 9, player_id: 7 } } as WSMessage);

		expect(ctx.activeRollVotes).toEqual([mine]);
	});

	// The page's resync (loadGameState) reads the active roll too, through
	// syncActiveRoll, which shares the roll events' sequence counter so neither
	// can undo the other.
	describe('page resync', () => {
		const noRoll: ActiveRollPayload = { roll: null, dice: [], votes: [], participants: [] };
		const leverage = (id: number) => ({
			type: EventTypes.RollLeverageAdded,
			payload: { roll_id: 9, die: makeDie(id) },
		});

		it('installs its snapshot when nothing newer has happened', async () => {
			const ctx = makeCtx({
				activeRollVotes: [{ roll_id: 4, player_id: 7, voted: true }],
			} as unknown as Partial<WSContext>);
			const read = resync(ctx);
			read.land(
				detail(makeRoll(), {
					dice: [makeDie(1)],
					votes: [{ roll_id: 9, player_id: 7, voted: true }],
					participants: [{ roll_id: 9, player_id: 7, intent: null, is_ready: false }],
				}),
			);
			await read.done;

			expect(ctx.activeRoll?.id).toBe(9);
			expect(ctx.activeRollDice.map((d) => d.id)).toEqual([1]);
			expect(ctx.activeRollVotes.map((v) => v.roll_id)).toEqual([9]);
			expect(ctx.activeRollParticipants.map((p) => p.player_id)).toEqual([7]);
		});

		// The waiting roll rides on the same answer (the roll's sheet), so it is judged with it: a
		// stale "nothing waits" must not drop a roll an event has just brought.
		it('passes on what is waiting with an answer that applies, and not with a stale one', async () => {
			const rollWaiting = vi.fn();
			const ctx = makeCtx({ rollWaiting } as unknown as Partial<WSContext>);
			const applied = resync(ctx);
			applied.land({ ...noRoll, waiting: null });
			await applied.done;
			expect(rollWaiting).toHaveBeenCalledExactlyOnceWith(null);

			rollWaiting.mockClear();
			const stale = resync(ctx);
			const newer = resync(ctx);
			stale.land({ ...noRoll, waiting: null });
			await stale.done;
			expect(rollWaiting).not.toHaveBeenCalled();
			newer.land(noRoll);
			await newer.done;
			expect(rollWaiting).toHaveBeenCalledExactlyOnceWith(undefined);
		});

		it('clears the roll when the snapshot has none', async () => {
			const ctx = makeCtx({ activeRoll: makeRoll(), activeRollDice: [makeDie(1)] } as unknown as Partial<WSContext>);
			const read = resync(ctx);
			read.land(noRoll);
			await read.done;

			expect(ctx.activeRoll).toBeNull();
			expect(ctx.activeRollDice).toEqual([]);
			expect(ctx.activeRollVotes).toEqual([]);
		});

		it('the endgame resync leaves the ballot alone (votes: false)', async () => {
			const ballot = [{ roll_id: 9, player_id: 7, voted: true }];
			const ctx = makeCtx({ activeRollVotes: ballot } as unknown as Partial<WSContext>);
			const shown = resync(ctx, { votes: false });
			shown.land(detail(makeRoll(), { votes: [] }));
			await shown.done;
			expect(ctx.activeRoll?.id).toBe(9);
			expect(ctx.activeRollVotes).toBe(ballot);

			const cleared = resync(ctx, { votes: false });
			cleared.land(noRoll);
			await cleared.done;
			expect(ctx.activeRoll).toBeNull();
			expect(ctx.activeRollVotes).toBe(ballot);
		});

		it('a read that throws rejects, changes nothing, and spares a fetch out', async () => {
			const ctx = makeCtx();
			const landFetch = holdFirstFetch(detail(makeRoll(), { dice: [makeDie(1)] }));
			handleWSMessage(ctx, created(makeRoll()));

			const read = resync(ctx);
			read.fail(new Error('offline'));
			await expect(read.done).rejects.toThrow('offline');
			landFetch(detail(makeRoll(), { dice: [makeDie(1)] }));
			await flush();

			expect(ctx.activeRoll?.id).toBe(9);
			expect(ctx.activeRollDice.map((d) => d.id)).toEqual([1]);
		});

		it('a resync that threw is not left pending: roll.resolved for a roll nobody is loading is ignored again', async () => {
			const ctx = makeCtx();
			const read = resync(ctx);
			read.fail(new Error('offline'));
			await expect(read.done).rejects.toThrow('offline');

			handleWSMessage(ctx, resolved(resolvedRoll(), [makeDie(1)]));

			expect(ctx.activeRoll).toBeFalsy();
			expect(getRollMock).not.toHaveBeenCalled();
		});

		// Race 1: the snapshot was read before the roll resolved and lands after.
		it('a snapshot read before the roll resolved cannot put the unresolved roll back', async () => {
			const ctx = makeCtx({ activeRoll: makeRoll(), activeRollDice: [makeDie(1)] } as unknown as Partial<WSContext>);
			const fill = detail(resolvedRoll(), {
				dice: [makeDie(1), makeDie(2)],
				participants: [{ roll_id: 9, player_id: 7, intent: null, is_ready: true }],
			});
			getRollMock.mockResolvedValue(fill);
			const read = resync(ctx);

			// The event arrives while the read is out, so it counts as newer than
			// it: this is also what pins the ticket being taken before the await.
			handleWSMessage(ctx, resolved(resolvedRoll(), [makeDie(1), makeDie(2)]));
			read.land(detail(makeRoll(), { dice: [makeDie(1)] }));
			await read.done;
			await flush();

			expect(ctx.activeRoll?.outcome).toBe('make');
			expect(ctx.activeRollDice.map((d) => d.id)).toEqual([1, 2]);
			// The event carries no participants, so the roll was refetched for them.
			expect(ctx.activeRollParticipants.map((p) => p.player_id)).toEqual([7]);
			expect(getRollMock).toHaveBeenCalledTimes(1);
		});

		it('the same, when the page has nothing on screen yet to patch', async () => {
			const ctx = makeCtx();
			getRollMock.mockResolvedValue(detail(resolvedRoll(), { dice: [makeDie(1)] }));
			const read = resync(ctx);

			// Installed from the event's own payload, not left for the resync.
			handleWSMessage(ctx, resolved(resolvedRoll(), [makeDie(1)]));
			expect(ctx.activeRoll?.outcome).toBe('make');

			read.land(detail(makeRoll(), { dice: [] }));
			await read.done;
			await flush();

			expect(ctx.activeRoll?.outcome).toBe('make');
			expect(ctx.activeRollDice.map((d) => d.id)).toEqual([1]);
		});

		// Race 2: the snapshot found no roll (its plan has finished) while a roll
		// fetch from before it was still out.
		it('a snapshot with no roll also drops a roll fetch still out', async () => {
			const ctx = makeCtx();
			const landFetch = holdFirstFetch(detail(makeRoll(), { dice: [makeDie(1)] }));
			handleWSMessage(ctx, created(makeRoll()));

			const read = resync(ctx);
			read.land(noRoll);
			await read.done;
			landFetch(detail(makeRoll(), { dice: [makeDie(1)] }));
			await flush();

			expect(ctx.activeRoll).toBeNull();
			expect(ctx.activeRollDice).toEqual([]);
		});

		it('a roll fetch that starts after the resync did wins over its snapshot', async () => {
			const ctx = makeCtx();
			getRollMock.mockResolvedValueOnce(detail(makeRoll(), { dice: [makeDie(1)] }));
			const read = resync(ctx);

			handleWSMessage(ctx, created(makeRoll()));
			await flush();
			read.land(noRoll);
			await read.done;

			expect(ctx.activeRoll?.id).toBe(9);
			expect(ctx.activeRollDice.map((d) => d.id)).toEqual([1]);
		});

		it('a roll event while the resync is out refetches the roll on screen, so the older snapshot is not the last word', async () => {
			const ctx = makeCtx({ activeRoll: makeRoll(), activeRollDice: [makeDie(1)] } as unknown as Partial<WSContext>);
			getRollMock.mockResolvedValueOnce(detail(makeRoll(), { dice: [makeDie(1), makeDie(2)] }));
			const read = resync(ctx);

			handleWSMessage(ctx, leverage(2));
			read.land(detail(makeRoll(), { dice: [makeDie(1)] }));
			await read.done;
			await flush();

			expect(ctx.activeRollDice.map((d) => d.id)).toEqual([1, 2]);
			expect(getRollMock).toHaveBeenCalledTimes(1);
		});

		it('an event about a roll that is not on screen leaves the snapshot to bring it', async () => {
			const ctx = makeCtx();
			const read = resync(ctx);

			handleWSMessage(ctx, leverage(2));
			expect(getRollMock).not.toHaveBeenCalled();
			read.land(detail(makeRoll(), { dice: [makeDie(1)] }));
			await read.done;

			expect(ctx.activeRoll?.id).toBe(9);
			expect(ctx.activeRollDice.map((d) => d.id)).toEqual([1]);
		});

		it("a snapshot read before the plan resolved cannot bring the plan's roll back", async () => {
			const linked = makeRoll({ plan_id: 42 });
			const ctx = makeCtx({
				plans: [makePlan({ id: 42, status: 'resolving' })],
				activeRoll: linked,
			} as unknown as Partial<WSContext>);
			getPlanMock.mockResolvedValue({ plan: makePlan({ id: 42, status: 'resolved', result: 'make' }) } as Awaited<
				ReturnType<typeof getPlan>
			>);
			const read = resync(ctx);

			handleWSMessage(ctx, { type: EventTypes.PlanResolved, payload: { plan_id: 42, result: 'make' } });
			read.land(detail(linked));
			await read.done;
			await flush();

			expect(ctx.activeRoll).toBeNull();
		});

		// Two resyncs overlap when the socket reconnects while the first is still
		// out. The newest read wins, whichever order they land in: the first to
		// land used to apply, and the newer answer was dropped as stale.
		describe('two resyncs overlapping', () => {
			// A read before the plan resolved still has the roll; B, started later,
			// read after it resolved and has none.
			const withRoll = () => detail(makeRoll(), { dice: [makeDie(1)] });

			it('the older lands first: only the newer answer applies', async () => {
				const ctx = makeCtx();
				const a = resync(ctx);
				const b = resync(ctx);

				a.land(withRoll());
				await a.done;
				expect(ctx.activeRoll).toBeFalsy();
				b.land(noRoll);
				await b.done;

				expect(ctx.activeRoll).toBeNull();
			});

			it('the newer lands first: the older answer cannot apply over it', async () => {
				const ctx = makeCtx();
				const a = resync(ctx);
				const b = resync(ctx);

				b.land(noRoll);
				await b.done;
				a.land(withRoll());
				await a.done;

				expect(ctx.activeRoll).toBeNull();
			});

			it('the older landing does not end the newer one: a roll.resolved meanwhile is still caught', async () => {
				const ctx = makeCtx();
				getRollMock.mockResolvedValue(detail(resolvedRoll(), { dice: [makeDie(1)] }));
				const a = resync(ctx);
				const b = resync(ctx);

				a.land(withRoll());
				await a.done;
				// B is still out, so the resolution is installed rather than dropped...
				handleWSMessage(ctx, resolved(resolvedRoll(), [makeDie(1)]));
				expect(ctx.activeRoll?.outcome).toBe('make');
				// ...and B's snapshot, read before it, does not put the roll back.
				b.land(withRoll());
				await b.done;
				await flush();

				expect(ctx.activeRoll?.outcome).toBe('make');
			});
		});

		// Two lines of the fix that no case above reaches on its own.
		it('after one roll event has superseded the resync, a second does not fetch again', async () => {
			const ctx = makeCtx({ activeRoll: makeRoll(), activeRollDice: [makeDie(1)] } as unknown as Partial<WSContext>);
			getRollMock.mockResolvedValueOnce(detail(makeRoll(), { dice: [makeDie(1), makeDie(2)] }));
			const read = resync(ctx);

			handleWSMessage(ctx, leverage(2));
			await flush(); // the fetch it started lands
			handleWSMessage(ctx, leverage(3));
			read.land(detail(makeRoll(), { dice: [makeDie(1)] }));
			await read.done;

			expect(getRollMock).toHaveBeenCalledTimes(1);
			expect(ctx.activeRollDice.map((d) => d.id)).toEqual([1, 2, 3]);
		});

		it('after a resync has applied, a roll event does not fetch again for a fetch it dropped', async () => {
			const ctx = makeCtx();
			const landFetch = holdFirstFetch(detail(makeRoll(), { dice: [makeDie(1)] }));
			handleWSMessage(ctx, created(makeRoll()));
			expect(getRollMock).toHaveBeenCalledTimes(1);

			const read = resync(ctx);
			read.land(detail(makeRoll(), { dice: [makeDie(1)] }));
			await read.done;
			// The fetch the resync dropped is not "still out" to this event.
			handleWSMessage(ctx, leverage(2));
			landFetch(detail(makeRoll(), { dice: [] }));
			await flush();

			expect(getRollMock).toHaveBeenCalledTimes(1);
			expect(ctx.activeRollDice.map((d) => d.id)).toEqual([1, 2]);
		});
	});

	describe('a cast that carries its dice and players', () => {
		const cast = () => makeRoll({ plan_id: 2, stage: 'decide_vote' });
		const player = { roll_id: 9, player_id: 7, intent: null, is_ready: false };
		const carried = () => ({
			type: EventTypes.RollCreated,
			payload: { roll: cast(), dice: [makeDie(1)], participants: [player] },
		});
		const leverage = (id: number) => ({
			type: EventTypes.RollLeverageAdded,
			payload: { roll_id: 9, die: makeDie(id) },
		});
		const ready = { type: EventTypes.RollReadyChanged, payload: { roll_id: 9, player_id: 7, is_ready: true } };
		const ids = (ctx: WSContext) => ctx.activeRollDice.map((d) => d.id);

		it('is on the page at once, and the fetch’s answer still overwrites it', async () => {
			const ctx = makeCtx();
			const land = holdFirstFetch(detail(cast()));

			handleWSMessage(ctx, carried());
			expect(ctx.activeRoll?.id).toBe(9);
			expect(ctx.activeRoll?.unread).toBeFalsy();
			expect(ids(ctx)).toEqual([1]);
			expect(ctx.activeRollParticipants).toEqual([player]);

			land(detail(cast(), { dice: [makeDie(1), makeDie(2)], participants: [player] }));
			await flush();
			expect(ids(ctx)).toEqual([1, 2]);
		});

		it('replaces a cast’s bare answer, never the same roll already read', () => {
			const ctx = makeCtx();
			holdFirstFetch(detail(cast()));
			castRollAnswer(ctx, cast()); // the tap answered first
			expect(ctx.activeRoll?.unread).toBe(true);
			handleWSMessage(ctx, carried());
			expect(ctx.activeRoll?.unread).toBeFalsy();
			expect(ids(ctx)).toEqual([1]);

			const read = makeCtx({ activeRoll: makeRoll({ plan_id: 2 }), activeRollDice: [makeDie(1), makeDie(2)] });
			handleWSMessage(read, carried());
			expect(read.activeRoll?.stage).toBe('leverage');
			expect(ids(read)).toEqual([1, 2]);
		});

		it('takes an older roll’s ballot off the screen with it', () => {
			const ctx = makeCtx({
				activeRoll: makeRoll({ id: 4, stage: 'resolved' }),
				activeRollVotes: [{ roll_id: 4, player_id: 7, voted: true }],
			} as unknown as Partial<WSContext>);
			holdFirstFetch(detail(cast()));
			handleWSMessage(ctx, carried());
			expect(ctx.activeRollVotes).toEqual([]);
		});

		it('is not cleared by a resync read before the cast', async () => {
			const ctx = makeCtx();
			const read = resync(ctx);
			holdFirstFetch(detail(cast()));
			handleWSMessage(ctx, carried());
			read.land({ roll: null, dice: [], votes: [], participants: [], waiting: null } as unknown as ActiveRollPayload);
			await read.done;
			expect(ctx.activeRoll?.id).toBe(9);
			expect(ids(ctx)).toEqual([1]);
		});

		it('takes a die and a ready before the fetch answers, each once', async () => {
			const ctx = makeCtx();
			const landStale = holdFirstFetch(
				detail(cast(), { dice: [makeDie(1), makeDie(2)], participants: [{ ...player, is_ready: true }] }),
			);
			handleWSMessage(ctx, carried());
			handleWSMessage(ctx, leverage(2));
			handleWSMessage(ctx, ready);
			expect(ids(ctx)).toEqual([1, 2]);
			expect(ctx.activeRollParticipants.map((p) => p.is_ready)).toEqual([true]);

			landStale(detail(cast(), { dice: [makeDie(1)] }));
			await flush();
			expect(ids(ctx)).toEqual([1, 2]);
			expect(ctx.activeRollParticipants.map((p) => p.is_ready)).toEqual([true]);
		});
	});
});

// ── The Rankings sheet's After board ─────────────────────────────────────────
// The server computes it from the plans already prepared, so the handlers ask
// again on every event that changes them, and a response only applies while it
// is the latest asked for.

describe('the projected rankings board', () => {
	const board = (afterRow: number, tag: number): ProjectedRankings => ({
		after_row: afterRow,
		rankings: [{ id: tag, game_id: 1, player_id: tag, category: 'power', rank: 1 }],
		moves: [],
	});
	const answer = (projected?: ProjectedRankings | null) =>
		({ rankings: [], projected_rankings: projected }) as Awaited<ReturnType<typeof getRankings>>;
	const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

	it('is refetched when a plan is prepared, so every seat sees the new board', async () => {
		const ctx = makeCtx();
		getRankingsMock.mockResolvedValue(answer(board(4, 1)));
		handleWSMessage(ctx, { type: EventTypes.PlanPrepared, payload: { plan: makePlan({ id: 42 }) } });
		await settle();
		expect(ctx.projectedRankings).toEqual(board(4, 1));
	});

	it('is refetched when an update lands and when the row advances', async () => {
		const ctx = makeCtx();
		getRankingsMock.mockResolvedValue(answer(board(8, 2)));
		handleWSMessage(ctx, { type: EventTypes.RankingsUpdated, payload: { rankings: [] } });
		await settle();
		expect(ctx.projectedRankings?.after_row).toBe(8);

		getRankingsMock.mockResolvedValue(answer(null));
		handleWSMessage(ctx, { type: EventTypes.RowAdvanced, payload: { row_number: 13 } });
		await settle();
		expect(ctx.projectedRankings, 'row 13: no update ahead, the chips go').toBeNull();
	});

	it('is refetched when a plan falls through, and for no other result', async () => {
		const ctx = makeCtx();
		getRankingsMock.mockResolvedValue(answer(board(4, 3)));
		getPlanMock.mockResolvedValue({ plan: makePlan() } as Awaited<ReturnType<typeof getPlan>>);
		handleWSMessage(ctx, { type: EventTypes.PlanResolved, payload: { plan_id: 1, result: 'make' } });
		await settle();
		expect(getRankingsMock).not.toHaveBeenCalled();
		handleWSMessage(ctx, { type: EventTypes.PlanResolved, payload: { plan_id: 1, result: 'cancelled' } });
		await settle();
		expect(ctx.projectedRankings).toEqual(board(4, 3));
	});

	it('a slow answer that lands after a newer one does not put the old board back', async () => {
		const ctx = makeCtx();
		let releaseOld!: (v: Awaited<ReturnType<typeof getRankings>>) => void;
		getRankingsMock.mockReturnValueOnce(
			new Promise((r) => {
				releaseOld = r;
			}),
		);
		getRankingsMock.mockResolvedValueOnce(answer(board(4, 20)));

		// Two players prepare in quick succession: the first request is slow.
		handleWSMessage(ctx, { type: EventTypes.PlanPrepared, payload: { plan: makePlan({ id: 1 }) } });
		handleWSMessage(ctx, { type: EventTypes.PlanPrepared, payload: { plan: makePlan({ id: 2 }) } });
		await settle();
		expect(ctx.projectedRankings).toEqual(board(4, 20));

		releaseOld(answer(board(4, 10)));
		await settle();
		expect(ctx.projectedRankings, 'the stale answer is dropped').toEqual(board(4, 20));
	});

	it('is not refetched for a Prologue step, the closing included: the podium first appears in the main event', async () => {
		const ctx = makeCtx({
			game: { phase: 'prologue', prologue_ranking_step: null },
		} as Partial<WSContext>);
		getRankingsMock.mockResolvedValue(answer(board(4, 7)));
		// The step events also announce themselves on window, which node lacks.
		vi.stubGlobal('window', { dispatchEvent: vi.fn() });

		for (const step of ['closing']) {
			handleWSMessage(ctx, { type: EventTypes.PrologueRankingStepChanged, payload: { step } });
			await settle();
			expect(ctx.game?.prologue_ranking_step).toBe(step); // the step still lands locally
		}
		expect(getRankingsMock, 'no podium in the Prologue, so nothing to fetch').not.toHaveBeenCalled();
		expect(ctx.projectedRankings).toBeNull();
		vi.unstubAllGlobals();
	});

	it('an answer without the field (an older server) or a failed fetch changes nothing', async () => {
		const ctx = makeCtx({ projectedRankings: board(4, 5) } as Partial<WSContext>);
		getRankingsMock.mockResolvedValueOnce(answer(undefined));
		handleWSMessage(ctx, { type: EventTypes.PlanPrepared, payload: { plan: makePlan({ id: 1 }) } });
		await settle();
		expect(ctx.projectedRankings).toEqual(board(4, 5));

		getRankingsMock.mockRejectedValueOnce(new Error('offline'));
		handleWSMessage(ctx, { type: EventTypes.PlanPrepared, payload: { plan: makePlan({ id: 2 }) } });
		await settle();
		expect(ctx.projectedRankings).toEqual(board(4, 5));
	});
});

describe('tone.updated', () => {
	const topic = (id: number, rev: number): ToneTopic => ({
		id,
		game_id: 1,
		topic: `t${id}`,
		status: 'default',
		rev,
	});
	const update = (id: number, status: string, rev: number) => ({
		type: EventTypes.ToneUpdated,
		payload: { topic_id: id, topic: `t${id}`, status, rev },
	});

	it("carries the topic's rev, so another player's change can light the Tones dot", () => {
		const ctx = makeCtx({ toneTopics: [topic(1, 0)] });
		handleWSMessage(ctx, update(1, 'never', 12));
		expect(ctx.toneTopics).toEqual([{ ...topic(1, 12), status: 'never' }]);
	});

	it('gives a freshly added topic its rev, and no floor to fetch', () => {
		const refreshTone = vi.fn();
		const ctx = makeCtx({ toneTopics: [], refreshTone });
		handleWSMessage(ctx, update(5, 'default', 13));
		expect(ctx.toneTopics.map((t) => t.rev)).toEqual([13]);
		expect(ctx.toneTopics[0]).toMatchObject({ own_status: 'default', floor_status: 'default' });
		expect(refreshTone).not.toHaveBeenCalled();
	});

	it('never lowers a rev: a slow echo of an older write cannot relight a cleared dot', () => {
		const ctx = makeCtx({ toneTopics: [topic(1, 20)] });
		handleWSMessage(ctx, update(1, 'include', 12));
		expect(ctx.toneTopics[0].rev).toBe(20);
		expect(ctx.toneTopics[0].status).toBe('default');
	});

	// Another player's write can move this player's floor without moving the
	// tile, so each one asks the page for this player's own view of the topic.
	it("fetches the player's own view after another player's write", () => {
		const refreshTone = vi.fn();
		const ctx = makeCtx({ toneTopics: [topic(1, 4)], refreshTone });
		handleWSMessage(ctx, update(1, 'avoid_detail', 5));
		expect(ctx.toneTopics[0]).toMatchObject({ status: 'avoid_detail', rev: 5 });
		expect(refreshTone).toHaveBeenCalledExactlyOnceWith(1);
	});

	it('fetches for a write hidden under a stricter one: the rev is the same, the floor may have moved', () => {
		const refreshTone = vi.fn();
		const ctx = makeCtx({ toneTopics: [{ ...topic(1, 7), status: 'never' }], refreshTone });
		handleWSMessage(ctx, update(1, 'never', 7));
		expect(ctx.toneTopics[0]).toMatchObject({ status: 'never', rev: 7 });
		expect(refreshTone).toHaveBeenCalledExactlyOnceWith(1);
	});

	it('ignores a late echo older than the rev held: no repaint, no fetch', () => {
		const refreshTone = vi.fn();
		const ctx = makeCtx({ toneTopics: [{ ...topic(1, 20), status: 'never' }], refreshTone });
		handleWSMessage(ctx, update(1, 'include', 12));
		expect(ctx.toneTopics[0]).toMatchObject({ status: 'never', rev: 20 });
		expect(refreshTone).not.toHaveBeenCalled();
	});

	it("drops this player's own echo while their write is in flight, and does not fetch for it", () => {
		const refreshTone = vi.fn();
		const toneWrites = new Map([[1, { sent: 'include' as const, seen: new Set(['include' as const]) }]]);
		const ctx = makeCtx({ toneTopics: [topic(1, 0)], toneWrites, refreshTone });
		handleWSMessage(ctx, update(1, 'include', 3));
		expect(ctx.toneTopics[0]).toMatchObject({ status: 'default', rev: 0 });
		expect(refreshTone).not.toHaveBeenCalled();
	});
});

describe('scene_post.edited', () => {
	const chatPost = (id: number, body: string, over: Record<string, unknown> = {}) => ({
		id,
		game_id: 1,
		row_number: null,
		plan_id: null,
		scene_id: null,
		author_id: 1,
		body,
		created_at: '2026-12-05T09:40:00Z',
		severity: 0,
		system_code: null,
		system_data: null,
		speaking_as_asset_id: null,
		voice: null,
		mentioned_player_ids: [],
		...over,
	});
	const feed = (posts: unknown[]) => ({ posts, mode: 'live' }) as unknown as WSContext['chatFeed'];
	const edited = (post: unknown) => ({ type: EventTypes.ScenePostEdited, payload: { post } }) as never;

	it('replaces the post by id: its words, its voice, who it pings and "(edited)"', () => {
		const ctx = makeCtx({
			chatFeed: feed([chatPost(1, 'a'), chatPost(2, 'old', { voice: 'says', speaking_as_asset_id: 9 })]),
		});
		handleWSMessage(
			ctx,
			edited(
				chatPost(2, 'new <@p:3>', {
					voice: 'does',
					speaking_as_asset_id: 9,
					mentioned_player_ids: [3],
					edited_at: '2026-12-05T10:00:00Z',
				}),
			),
		);
		const posts = ctx.chatFeed.posts;
		expect(posts.map((p) => p.id)).toEqual([1, 2]);
		expect(posts[1].body).toBe('new <@p:3>');
		expect(posts[1].voice).toBe('does');
		expect(posts[1].mentioned_player_ids).toEqual([3]);
		expect(posts[1].edited_at).toBe('2026-12-05T10:00:00Z');
		expect(posts[0].body).toBe('a');
	});

	it('does not append a post it does not hold', () => {
		const ctx = makeCtx({ chatFeed: feed([chatPost(1, 'a')]) });
		handleWSMessage(ctx, edited(chatPost(7, 'elsewhere')));
		expect(ctx.chatFeed.posts.map((p) => p.id)).toEqual([1]);
	});
});

describe('a phase change', () => {
	// The player watches it happen, so what its re-read brings may move (the chips' clock, the
	// heading, the title); every other loadGameState is a catch-up and arrives still (#lib/motion).
	it('re-reads the table as a live change, not a catch-up', () => {
		const loadGameState = vi.fn();
		handleWSMessage(makeCtx({ loadGameState }), { type: EventTypes.PhaseChanged, payload: { phase: 'main_event' } });
		expect(loadGameState).toHaveBeenCalledWith('live');
	});
});

describe('revisable secrets', () => {
	const secret = (text: string, revisable: boolean) => ({
		id: 4,
		asset_id: 7,
		author_id: 2,
		text,
		is_revealed: false,
		revealed_at: null,
		created_at: '',
		revisable,
	});
	const settle = () => new Promise((r) => setTimeout(r, 0));

	it('refetches the words when a secret is revised, and leaves the count alone', async () => {
		const ctx = makeCtx({ secrets: [secret('before', true)], assets: [] });
		getVisibleSecretsMock.mockResolvedValue({ secrets: [secret('after', true)] });
		handleWSMessage(ctx, { type: EventTypes.SecretRevised, payload: { asset_id: 7 } });
		await settle();
		expect(ctx.secrets).toEqual([secret('after', true)]);
		expect(ctx.assets).toEqual([]);
	});

	it('refetches when the row moves on, which locks what was written on the last one', async () => {
		const ctx = makeCtx({ secrets: [secret('words', true)], secretRevisableUntil: 'Row 3' });
		getVisibleSecretsMock.mockResolvedValue({ secrets: [secret('words', false)] });
		handleWSMessage(ctx, {
			type: EventTypes.RowAdvanced,
			payload: { row_number: 3, secret_revisable_until: 'Row 4' },
		});
		await settle();
		expect(ctx.secrets).toEqual([secret('words', false)]);
		expect(ctx.secretRevisableUntil, 'the write field names the next limit').toBe('Row 4');
	});
});
