import { describe, it, expect, vi, beforeEach } from 'vitest';
import { handleWSMessage, readEndgame, startListRead, tableReads, type WSContext } from './ws-handlers';
import { EventTypes } from '#lib/sync/ws.js';
import {
	getVisibleSecrets,
	listBankedDice,
	listPlans,
	listPlanTokens,
	type BankedDie,
	type DiceRoll,
	type DiceRollDie,
	type Plan,
	type PlanToken,
	type RecordRow,
	type Secret,
} from '#lib/api/index.js';

// The socket asks for a whole list again (a secret granted, a die spent, a ranking update), and the page
// patches or reads the same list in between. Each test holds one answer back by hand, so the older read
// lands after the newer one, or after a change, in the order the test pins.

vi.mock('#lib/api/index.js', async (importOriginal) => ({
	...(await importOriginal<typeof import('#lib/api/index.js')>()),
	getVisibleSecrets: vi.fn(),
	listBankedDice: vi.fn(),
	listPlans: vi.fn(),
	listPlanTokens: vi.fn(),
	getRankings: vi.fn().mockRejectedValue(new Error('unstubbed')),
}));
const secretsMock = vi.mocked(getVisibleSecrets);
const diceMock = vi.mocked(listBankedDice);
const tokensMock = vi.mocked(listPlanTokens);
const plansMock = vi.mocked(listPlans);
beforeEach(() => {
	// secret.visibility_grant also announces itself on window; vitest runs in node.
	vi.stubGlobal('window', { dispatchEvent: vi.fn() });
	for (const m of [secretsMock, diceMock, tokensMock, plansMock]) {
		m.mockReset();
		m.mockRejectedValue(new Error('unstubbed'));
	}
});

const flush = () => new Promise((r) => setTimeout(r, 0));
/** A read whose answers the test lands by hand, in the order it chooses. */
function held<T>(mock: { mockImplementationOnce: (f: () => Promise<T>) => unknown }) {
	let land!: (v: T) => void;
	mock.mockImplementationOnce(() => new Promise<T>((res) => (land = res)));
	return (v: T) => land(v);
}

const secret = (id: number, text = `s${id}`) =>
	({ id, asset_id: 1, author_id: 2, text, revisable: false }) as unknown as Secret;
const die = (id: number, used_at: string | null = null) => ({ id, used_at }) as BankedDie;
const token = (plan_type: string, player_id: number) => ({ plan_type, player_id }) as PlanToken;

function makeCtx(over: Partial<WSContext> = {}): WSContext {
	return {
		gameID: 1,
		assets: [],
		secrets: [],
		bankedDice: [],
		planTokens: [],
		rankings: [],
		projectedRankings: null,
		projectedGuard: { next: () => 1, adopt: () => true },
		activeRoll: { id: 9 } as DiceRoll,
		activeRollDice: [],
		...over,
	} as unknown as WSContext;
}
const secretRevised = { type: EventTypes.SecretRevised, payload: { asset_id: 1 } };

describe('visible secrets', () => {
	it('an older read landing after a newer one does not take back a secret the viewer just learned', async () => {
		const ctx = makeCtx();
		const landOlder = held<{ secrets: Secret[] }>(secretsMock); // sent first, answered before the grant
		secretsMock.mockResolvedValueOnce({ secrets: [secret(5, 'the vault is empty')] });
		handleWSMessage(ctx, secretRevised); // the older read
		handleWSMessage(ctx, { type: EventTypes.SecretVisibilityGrant, payload: { secret_id: 5, asset_id: 1 } });
		await flush();
		expect(ctx.secrets.map((s) => s.id)).toEqual([5]);
		landOlder({ secrets: [] });
		await flush();
		expect(ctx.secrets.map((s) => s.id)).toEqual([5]);
	});

	it('a secret the server stops listing goes, and an older answer that still lists it does not bring it back', async () => {
		const ctx = makeCtx({ secrets: [secret(1), secret(2)] });
		const landOlder = held<{ secrets: Secret[] }>(secretsMock);
		secretsMock.mockResolvedValueOnce({ secrets: [secret(2)] });
		handleWSMessage(ctx, secretRevised);
		handleWSMessage(ctx, secretRevised);
		await flush();
		expect(ctx.secrets.map((s) => s.id)).toEqual([2]);
		landOlder({ secrets: [secret(1), secret(2)] });
		await flush();
		expect(ctx.secrets.map((s) => s.id)).toEqual([2]);
	});
});

describe('banked dice', () => {
	const leverageAdded = {
		type: EventTypes.RollLeverageAdded,
		payload: { roll_id: 9, die: { id: 1, roll_id: 9, player_id: 7, is_interference: false } as DiceRollDie },
	};

	it('a read sent before a spend does not bring the spent die back', async () => {
		const ctx = makeCtx({ bankedDice: [die(1), die(2)] });
		const landRead = held<{ dice: BankedDie[] }>(diceMock);
		handleWSMessage(ctx, leverageAdded); // asks for the list; the server answers before the spend
		// DiceRollPanel's own write after the spend
		// (the page's bind setter says so to the list's reads)
		const spent = ctx.bankedDice.map((d) => (d.id === 1 ? { ...d, used_at: 'now' } : d));
		tableReads(ctx).bankedDice.wrote(ctx.bankedDice, spent);
		ctx.bankedDice = spent;
		landRead({ dice: [die(1), die(2)] });
		await flush();
		expect(ctx.bankedDice.map((d) => `${d.id}:${d.used_at ?? 'unspent'}`)).toEqual(['1:now', '2:unspent']);
	});

	it('two reads answering in the wrong order: the older cannot take back a spent die', async () => {
		const ctx = makeCtx({ bankedDice: [die(1), die(2)] });
		const landOlder = held<{ dice: BankedDie[] }>(diceMock);
		diceMock.mockResolvedValueOnce({ dice: [die(2)] }); // after both spends but one
		handleWSMessage(ctx, leverageAdded);
		handleWSMessage(ctx, leverageAdded);
		await flush();
		expect(ctx.bankedDice.map((d) => d.id)).toEqual([2]);
		landOlder({ dice: [die(1), die(2)] });
		await flush();
		expect(ctx.bankedDice.map((d) => d.id)).toEqual([2]);
	});
});

describe('plan tokens', () => {
	const rankingsUpdated = { type: EventTypes.RankingsUpdated, payload: { rankings: [] } };

	it('an older read landing after a newer one does not bring a cleared token back', async () => {
		const ctx = makeCtx({ planTokens: [token('seek_answers', 1)] });
		const landOlder = held<{ tokens: PlanToken[] }>(tokensMock);
		tokensMock.mockResolvedValueOnce({ tokens: [] }); // the update cleared the category
		handleWSMessage(ctx, rankingsUpdated);
		handleWSMessage(ctx, rankingsUpdated);
		await flush();
		expect(ctx.planTokens).toEqual([]);
		landOlder({ tokens: [token('seek_answers', 1)] });
		await flush();
		expect(ctx.planTokens).toEqual([]);
	});
});

describe('startListRead: the ticket and the assignment, in the plain context', () => {
	it('a failed read assigns nothing: it does not wipe the list, and does not outrank an older good read', () => {
		const ctx = makeCtx({ planTokens: [token('seek_answers', 1)], bankedDice: [die(1)] });
		const older = startListRead(ctx, 'planTokens');
		const failed = startListRead(ctx, 'planTokens');
		failed(null); // the newer read failed
		expect(ctx.planTokens).toEqual([token('seek_answers', 1)]);
		older([token('seek_answers', 1), token('spread_rumors', 2)]); // the older, good one still lands
		expect(ctx.planTokens.map((t) => t.player_id)).toEqual([1, 2]);
		startListRead(ctx, 'bankedDice')(null);
		expect(ctx.bankedDice.map((d) => d.id)).toEqual([1]);
	});

	it('a first load whose read failed ends with the list it started with', () => {
		const ctx = makeCtx();
		startListRead(ctx, 'bankedDice')(null);
		startListRead(ctx, 'planTokens')(null);
		expect(ctx.bankedDice).toEqual([]);
		expect(ctx.planTokens).toEqual([]);
	});

	it('two overlapping reads landing in the normal order with a change between their answers: the newer wins', () => {
		const ctx = makeCtx({ bankedDice: [die(1), die(2)] });
		const reads = tableReads(ctx).bankedDice;
		const landA = startListRead(ctx, 'bankedDice');
		const landB = startListRead(ctx, 'bankedDice');
		landA([die(1), die(2)]); // answered before the spend
		const spent = ctx.bankedDice.map((d) => (d.id === 1 ? { ...d, used_at: 'now' } : d));
		reads.wrote(ctx.bankedDice, spent); // the spend, said by the page's binding
		ctx.bankedDice = spent;
		landB([die(2)]); // answered after it: the server no longer lists die 1
		expect(ctx.bankedDice.map((d) => `${d.id}:${d.used_at ?? 'unspent'}`)).toEqual(['2:unspent', '1:now']);
	});
});

describe('readEndgame: the endgame record takes a ticket like every other read', () => {
	const row = (n: number, status: string) =>
		({ row_number: n, entries: [], plans: [{ id: n, status }] }) as unknown as RecordRow;

	it('an older Main Event load landing after it does not put the rows back', async () => {
		const ctx = makeCtx({ recordRows: [row(13, 'pending')] });
		const olderLoad = startListRead(ctx, 'recordRows'); // a load sent before the phase changed, still out
		await readEndgame(
			ctx,
			async () => {},
			async () => ({ rows: [row(13, 'resolved')] }),
		);
		olderLoad([row(13, 'pending')]); // its answer arrives last
		expect(ctx.recordRows).toEqual([row(13, 'resolved')]);
	});

	it('takes its ticket as its reads go out: a read sent while they are out outranks it, however they land', async () => {
		const ctx = makeCtx({ recordRows: [row(13, 'pending')] });
		let answerRecord!: (v: { rows: RecordRow[] }) => void;
		const endgame = readEndgame(
			ctx,
			async () => {},
			() => new Promise((resolve) => (answerRecord = resolve)),
		);
		// Sent after the endgame's reads, answered before them.
		startListRead(ctx, 'recordRows')([row(13, 'resolved')]);
		answerRecord({ rows: [row(13, 'pending')] });
		await endgame;
		// A ticket taken only once the reads were back would be the newest, and the older answer would win.
		expect(ctx.recordRows).toEqual([row(13, 'resolved')]);
	});

	it('a failed record read leaves the rows on screen, and a failed roll read goes to the caller', async () => {
		const ctx = makeCtx({ recordRows: [row(13, 'pending')] });
		await readEndgame(
			ctx,
			async () => {},
			async () => {
				throw new Error('down');
			},
		);
		expect(ctx.recordRows).toEqual([row(13, 'pending')]);
		await expect(
			readEndgame(
				ctx,
				async () => {
					throw new Error('roll');
				},
				async () => ({ rows: [] }),
			),
		).rejects.toThrow('roll');
		expect(ctx.recordRows).toEqual([row(13, 'pending')]);
	});

	const kept = { id: 3, preparer_id: 1 } as Plan;
	const roll = { id: 10 } as DiceRoll;
	const readOn = (ctx: WSContext, rows: RecordRow[]) =>
		readEndgame(
			ctx,
			async () => {
				ctx.activeRoll = roll;
			},
			async () => ({ rows }),
		);

	it('a failed plans read leaves the roll and the record landed, and the plans on screen', async () => {
		const ctx = makeCtx({ recordRows: [], plans: [kept] });
		await expect(readOn(ctx, [row(13, 'resolved')])).resolves.toBeUndefined(); // the stub rejects
		await flush();
		expect(ctx.activeRoll).toEqual(roll);
		expect(ctx.recordRows).toEqual([row(13, 'resolved')]);
		expect(ctx.plans).toEqual([kept]);
	});

	it('nothing waits for the plans: they land when they answer', async () => {
		const ctx = makeCtx({ recordRows: [], plans: [], landRead: (read) => read.apply() });
		const landPlans = held<{ plans: Plan[] }>(plansMock);
		await readOn(ctx, [row(13, 'resolved')]);
		expect(ctx.recordRows).toEqual([row(13, 'resolved')]);
		expect(ctx.plans).toEqual([]);
		landPlans({ plans: [kept] });
		await flush();
		expect(ctx.plans).toEqual([kept]);
	});
});
