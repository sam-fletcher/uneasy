import { describe, expect, it, vi } from 'vitest';
import * as api from '#lib/api/index.js';
import type { ChatFeedContext } from '#lib/chat/chatFeed.js';
import { createLatestWins } from '#lib/record/projectedRankings.js';
import { createTableData, createTableLive } from '#lib/table/tableData.svelte.js';
import { createTableLink } from './wsContext.svelte';
import { startListRead } from './ws-handlers';

vi.mock('#lib/api/index.js', async (original) => ({
	...(await original<typeof api>()),
	listAssets: vi.fn(),
	listPlans: vi.fn(),
	listPlanTokens: vi.fn(),
}));

function link() {
	const table = createTableData();
	const live = createTableLive();
	const rollSheet = { resolved: vi.fn(), dice: vi.fn(), linePosted: vi.fn(), waiting: vi.fn() };
	const made = createTableLink({
		gameID: () => '1',
		table,
		live,
		chatFeed: {} as ChatFeedContext,
		prologue: {} as never,
		projectedGuard: createLatestWins(),
		rollSheet,
		toneSheet: { writes: new Map(), refresh: vi.fn() },
		readAhead: { current: null },
		applied: vi.fn(),
	});
	return { ...made, table, live, rollSheet };
}

const roll = { id: 5 } as never;
const dice = [{ id: 1 }] as never;

describe('the socket’s view of the table', () => {
	it('reads and writes the data and what only the socket sets', () => {
		const { ctx, table, live } = link();
		ctx.players = [{ id: 1 }] as never;
		ctx.typingWho = [{ playerID: 1 }] as never;
		expect(table.players).toEqual([{ id: 1 }]);
		expect(live.typingWho).toEqual([{ playerID: 1 }]);
		table.secretRevisableUntil = 'Row 3';
		expect(ctx.secretRevisableUntil).toBe('Row 3');
	});

	it('a row state the socket writes outranks a resync sent before it; the load’s own write does not', () => {
		const { ctx, table, resyncOrder } = link();
		let ticket = resyncOrder.send();
		table.rowState = { kind: 'loaded' } as never;
		expect(resyncOrder.landRow(ticket)).toBe(true);

		ticket = resyncOrder.send();
		ctx.rowState = { kind: 'live' } as never;
		expect(resyncOrder.landRow(ticket)).toBe(false);
		expect(table.rowState).toEqual({ kind: 'live' });
	});

	it('hands each roll and its dice to the roll’s sheet first; a direct write does not', () => {
		const { ctx, table, rollSheet } = link();
		table.activeRoll = roll;
		table.activeRollDice = dice;
		expect(rollSheet.resolved).not.toHaveBeenCalled();
		expect(rollSheet.dice).not.toHaveBeenCalled();

		ctx.activeRoll = roll;
		ctx.activeRollDice = dice;
		expect(rollSheet.resolved).toHaveBeenCalledTimes(1);
		expect(rollSheet.dice).toHaveBeenCalledWith(5, dice);

		ctx.activeRoll = null;
		ctx.activeRollDice = [];
		expect(rollSheet.resolved).toHaveBeenCalledTimes(1);
		expect(rollSheet.dice).toHaveBeenCalledTimes(1);
	});

	it('tells a read of the assets what the socket changed since it went out', () => {
		const { ctx, table } = link();
		table.assets = [{ id: 1, name: 'old' }] as never;
		const land = startListRead(ctx, 'assets');
		ctx.assets = [{ id: 1, name: 'new' }] as never;
		land([{ id: 1, name: 'old' }] as never);
		expect(table.assets).toEqual([{ id: 1, name: 'new' }]);
	});
});

describe('a re-read of the plans', () => {
	it('loads the table once when more than one of its reads fails', async () => {
		const { connected, refreshPlans } = link();
		const load = vi.fn();
		connected(load);
		vi.mocked(api.listAssets).mockRejectedValue(new Error('down'));
		vi.mocked(api.listPlans).mockRejectedValue(new Error('down'));
		vi.mocked(api.listPlanTokens).mockRejectedValue(new Error('down'));
		await refreshPlans();
		await new Promise((resolve) => setTimeout(resolve));
		expect(load).toHaveBeenCalledTimes(1);
	});
});
