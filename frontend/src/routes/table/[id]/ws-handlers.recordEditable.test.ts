import { describe, it, expect, vi, beforeEach } from 'vitest';
import { handleWSMessage, startEditableRead, type WSContext } from './ws-handlers';
import { EventTypes } from '#lib/sync/ws.js';
import { getRecordEditable, type Truth } from '#lib/api/index.js';
import { NOTHING_EDITABLE, type RecordEditable } from '#lib/record/recordEditable.js';

// What the viewer may edit on the record is theirs alone, so no broadcast can carry it: the page asks when
// an entry is added, and drops what it holds when the row ends.

vi.mock('#lib/api/index.js', async (importOriginal) => ({
	...(await importOriginal<typeof import('#lib/api/index.js')>()),
	getRecordEditable: vi.fn(),
	getVisibleSecrets: vi.fn().mockRejectedValue(new Error('unstubbed')),
	listPlanTokens: vi.fn().mockRejectedValue(new Error('unstubbed')),
	getRankings: vi.fn().mockRejectedValue(new Error('unstubbed')),
}));
const readMock = vi.mocked(getRecordEditable);
beforeEach(() => {
	readMock.mockReset();
	readMock.mockRejectedValue(new Error('unstubbed'));
});

const flush = () => new Promise((r) => setTimeout(r, 0));
const mine = (rumors: number[]): RecordEditable => ({ ...NOTHING_EDITABLE, rumors });
/** The next read's answer, landed by the test when it chooses. */
function held() {
	let land!: (v: { record_editable: RecordEditable }) => void;
	readMock.mockImplementationOnce(() => new Promise((res) => (land = res)));
	return (rumors: number[]) => land({ record_editable: mine(rumors) });
}

function makeCtx(over: Partial<WSContext> = {}): WSContext {
	return {
		gameID: 1,
		game: { phase: 'main_event', current_row: 3 },
		laws: [],
		rumors: [],
		truths: [],
		secrets: [],
		planTokens: [],
		rankings: [],
		projectedRankings: null,
		projectedGuard: { next: () => 1, adopt: () => true },
		recordEditable: NOTHING_EDITABLE,
		loadGameState: () => {},
		...over,
	} as unknown as WSContext;
}
const rumorCreated = (id: number) => ({ type: EventTypes.RumorCreated, payload: { rumor: { id } } });
const rowAdvanced = { type: EventTypes.RowAdvanced, payload: { row_number: 4 } };
const phase = (to: string) => ({ type: EventTypes.PhaseChanged, payload: { phase: to } });

describe('what the viewer may edit', () => {
	it.each([
		['law.enacted', { law: { id: 5 } }],
		['rumor.created', { rumor: { id: 5 } }],
		['truth.declared', { truth: { id: 5 } }],
	])('is asked again when an entry is added (%s)', async (type, payload) => {
		const ctx = makeCtx();
		readMock.mockResolvedValueOnce({ record_editable: mine([5]) });
		handleWSMessage(ctx, { type, payload });
		await flush();
		expect(ctx.recordEditable).toEqual(mine([5]));
	});

	it('is kept when the read fails', async () => {
		const ctx = makeCtx({ recordEditable: mine([1]) });
		handleWSMessage(ctx, rumorCreated(2));
		await flush();
		expect(ctx.recordEditable).toEqual(mine([1]));
	});

	it.each([
		['the row advances', rowAdvanced],
		['the Shake-Up starts', phase('shake_up')],
		['the game ends', phase('ended')],
	])('is nothing at once when %s, and a read sent before cannot bring it back', async (_, message) => {
		const ctx = makeCtx({ recordEditable: mine([1]) });
		const late = held();
		const lateLoad = startEditableRead(ctx); // a load of the table, still out
		handleWSMessage(ctx, rumorCreated(2));
		handleWSMessage(ctx, message);
		expect(ctx.recordEditable).toEqual(NOTHING_EDITABLE);
		late([1, 2]);
		lateLoad(mine([1]));
		await flush();
		expect(ctx.recordEditable).toEqual(NOTHING_EDITABLE);
	});

	it("outlasts the Prologue's close: its entries are Row 1's", () => {
		const ctx = makeCtx({ recordEditable: mine([1]) });
		handleWSMessage(ctx, phase('main_event'));
		expect(ctx.recordEditable).toEqual(mine([1]));
	});

	it("is not put back by an older read landing after a newer one's", async () => {
		const ctx = makeCtx();
		const olderLoad = startEditableRead(ctx);
		readMock.mockResolvedValueOnce({ record_editable: mine([2]) });
		handleWSMessage(ctx, rumorCreated(2));
		await flush();
		olderLoad(mine([]));
		expect(ctx.recordEditable).toEqual(mine([2]));
	});
});

describe('truth.updated', () => {
	it('rewrites the truth where it stands, and asks nothing: an edit changes nobody’s rights', () => {
		const truth = (id: number, text: string) => ({ id, text }) as Truth;
		const ctx = makeCtx({ truths: [truth(1, 'One.'), truth(2, 'Two.')] });
		handleWSMessage(ctx, { type: EventTypes.TruthUpdated, payload: { truth: truth(1, 'Won.') } });
		expect(ctx.truths.map((t) => t.text)).toEqual(['Won.', 'Two.']);
		expect(readMock).not.toHaveBeenCalled();
	});
});
