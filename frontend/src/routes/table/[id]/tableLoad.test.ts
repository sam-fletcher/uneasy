import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as api from '#lib/api/index.js';
import * as ws from '#lib/sync/ws.js';
import * as pageCache from '#lib/sync/pageCache.js';
import { createChatFeed } from '#lib/chat/chatFeedState.svelte.js';
import { createLatestWins } from '#lib/record/projectedRankings.js';
import { createPrologueTable } from '#lib/prologue/table.svelte.js';
import { createTableData, createTableLive } from '#lib/table/tableData.svelte.js';
import { createTableLoad } from './tableLoad.svelte';
import { createTableLink } from './wsContext.svelte';

vi.mock('#lib/api/index.js', async (original) => ({
	...(await original<typeof api>()),
	getGameState: vi.fn(),
	getMe: vi.fn(),
	listAssets: vi.fn(),
	getVisibleSecrets: vi.fn(),
	touchActivity: vi.fn(),
	getFullRecord: vi.fn(),
	getActiveRollForGame: vi.fn(),
	listPlans: vi.fn(),
	listPlanTokens: vi.fn(),
	getActiveScene: vi.fn(),
	listBankedDice: vi.fn(),
}));
vi.mock('#lib/sync/ws.js', async (original) => ({
	...(await original<typeof ws>()),
	createConnection: vi.fn(),
}));
vi.mock('#lib/sync/pageCache.js', async (original) => ({
	...(await original<typeof pageCache>()),
	readTableSnapshot: vi.fn(),
	writeTableSnapshot: vi.fn(),
}));
vi.mock('#lib/table/tableUse.js', () => ({ trackTableUse: () => ({ connected: vi.fn(), stop: vi.fn() }) }));
vi.mock('#lib/chat/chatFeed.js', async (original) => ({
	...(await original<object>()),
	reconnectResync: vi.fn(() => Promise.resolve()),
}));

/** A Main Event row, whose load has a second round of reads; `kind` stands for its row state. */
const mainEvent = (kind: string) =>
	({
		game: { id: 1, phase: 'main_event', current_row: 1 },
		players: [{ id: 7, account_id: 3, display_name: 'A' }],
		row_state: { kind },
	}) as never;

/** Holds back each load's read of the plans, so a test chooses the order they finish in. */
function heldPlans() {
	const answers: (() => void)[] = [];
	vi.mocked(api.listPlans).mockImplementation(
		() => new Promise((resolve) => answers.push(() => resolve({ plans: [] } as never))),
	);
	return answers;
}

/** A connection that runs its first load at once, as createConnection does when the socket opens. */
function connection() {
	const conn = { disconnect: vi.fn(), resync: vi.fn(), retryNow: vi.fn(), ready: Promise.resolve() };
	vi.mocked(ws.createConnection).mockImplementation((_gameID, _onMessage, load) => {
		conn.ready = Promise.resolve()
			.then(() => load())
			.then(() => {});
		return conn as never;
	});
	return conn;
}

/** A lobby, so a load is its first round alone. */
const state = (title: string) =>
	({
		game: { id: 1, phase: 'lobby', current_row: 0, title },
		players: [{ id: 7, account_id: 3, display_name: 'A' }],
	}) as never;

function make() {
	const table = createTableData();
	const chatFeed = createChatFeed(() => '1');
	const prologue = createPrologueTable();
	const projectedGuard = createLatestWins();
	const rollSheet = {
		resolved: vi.fn(),
		dice: vi.fn(),
		linePosted: vi.fn(),
		waiting: vi.fn(),
		held: () => null,
		restore: vi.fn(),
	};
	const link = createTableLink({
		gameID: () => '1',
		table,
		live: createTableLive(),
		chatFeed,
		prologue,
		projectedGuard,
		rollSheet,
		toneSheet: { writes: new Map(), refresh: vi.fn() },
		readAhead: { current: null },
		applied: vi.fn(),
	});
	const noSeat = vi.fn();
	const load = createTableLoad({
		gameID: () => '1',
		table,
		link,
		chatFeed,
		prologue,
		projectedGuard,
		rollSheet,
		rollsSeen: {
			memory: {} as never,
			restore: vi.fn(),
			load: () => Promise.resolve(),
			reread: vi.fn(),
		},
		motion: { load: () => () => {}, holding: () => false } as never,
		assetNews: { refresh: () => Promise.resolve() },
		muteMarks: { loadSent: () => 0, settle: vi.fn(), waiting: vi.fn() } as never,
		dots: { landMarkers: vi.fn(), rereadSeenMarkers: vi.fn() },
		signIn: vi.fn(),
		noSeat,
	});
	return { table, load, link, noSeat };
}

beforeEach(() => {
	vi.stubGlobal('document', { visibilityState: 'visible' });
	vi.mocked(api.getMe).mockResolvedValue({ id: 3 } as never);
	vi.mocked(api.listAssets).mockResolvedValue({ assets: [] } as never);
	vi.mocked(api.getVisibleSecrets).mockResolvedValue({ secrets: [] } as never);
	vi.mocked(api.touchActivity).mockResolvedValue(undefined as never);
	vi.mocked(api.getFullRecord).mockResolvedValue({ rows: [] } as never);
	vi.mocked(api.getActiveRollForGame).mockResolvedValue({ roll: null } as never);
	vi.mocked(api.listPlanTokens).mockResolvedValue({ tokens: [] } as never);
	vi.mocked(api.getActiveScene).mockResolvedValue({ scene: null, peers: [] } as never);
	vi.mocked(api.listBankedDice).mockResolvedValue({ dice: [] } as never);
	vi.mocked(pageCache.readTableSnapshot).mockReturnValue(null);
});
afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	vi.clearAllMocks();
});

describe('a load of the table', () => {
	it('raises the banner only until one has landed', async () => {
		const { table, load } = make();
		vi.mocked(api.getGameState).mockRejectedValueOnce(new Error('Failed to fetch'));
		expect(await load.load()).toBe(false);
		expect(load.loadError).toBe('Failed to fetch');
		expect(load.tableSettled).toBe(false);

		vi.mocked(api.getGameState).mockResolvedValueOnce(state('first'));
		expect(await load.load()).toBe(true);
		expect(load.loadError).toBe('');
		expect(load.tableSettled).toBe(true);
		expect(table.currentPlayerID).toBe(7);

		vi.mocked(api.getGameState).mockRejectedValueOnce(new Error('Failed to fetch'));
		expect(await load.load()).toBe(false);
		expect(load.loadError).toBe('');
		expect(table.game).toMatchObject({ title: 'first' });
	});

	it('stands down when a load started after it has landed', async () => {
		const { table, load } = make();
		let answer: (v: never) => void = () => {};
		vi.mocked(api.getGameState)
			.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
			.mockResolvedValueOnce(state('newer'));
		const older = load.load();
		expect(await load.load()).toBe(true);
		answer(state('older'));
		expect(await older).toBe(null);
		expect(table.game).toMatchObject({ title: 'newer' });
	});

	it('reports the table in use once, on the first load that lands with a seat', async () => {
		const { load } = make();
		const now = vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
		vi.mocked(api.getGameState).mockResolvedValue(state('x'));
		await load.load();
		// Past the gap that throttles reports, so only the first-load rule can hold the second back.
		now.mockReturnValue(1_000_000 + 60 * 60_000);
		await load.load();
		expect(api.touchActivity).toHaveBeenCalledTimes(1);
	});

	it('does not let an older load’s row state land over a newer one’s', async () => {
		const { table, load } = make();
		const plans = heldPlans();
		vi.mocked(api.getGameState).mockResolvedValueOnce(mainEvent('older')).mockResolvedValueOnce(mainEvent('newer'));
		const older = load.load();
		const newer = load.load();
		await vi.waitFor(() => expect(plans).toHaveLength(2));
		plans[1]();
		await newer;
		plans[0]();
		await older;
		expect(table.rowState).toMatchObject({ kind: 'newer' });
	});

	it('writes its row state without counting as the socket’s write, so a newer load still lands', async () => {
		const { table, load } = make();
		const plans = heldPlans();
		vi.mocked(api.getGameState).mockResolvedValueOnce(mainEvent('older')).mockResolvedValueOnce(mainEvent('newer'));
		const older = load.load();
		const newer = load.load();
		await vi.waitFor(() => expect(plans).toHaveLength(2));
		plans[0]();
		await older;
		plans[1]();
		await newer;
		expect(table.rowState).toMatchObject({ kind: 'newer' });
	});

	it('asks the account again after a check that failed', async () => {
		const { table, load } = make();
		vi.mocked(api.getGameState).mockResolvedValue(state('x'));
		vi.mocked(api.getMe).mockRejectedValueOnce(new Error('down'));
		expect(await load.load()).toBe(false);
		expect(await load.load()).toBe(true);
		expect(table.currentPlayerID).toBe(7);
		expect(api.getMe).toHaveBeenCalledTimes(2);
	});
});

// A resync that has something to read before it can draw its row state (a delay vote declared while the tab
// was away) waits for it, and the step can pass in that time.
describe('a load that reads ahead for its row state', () => {
	it('leaves the step the socket says has replaced it while the read was out (the vote closed)', async () => {
		const { table, load, link } = make();
		let answer: (write: () => void) => void = () => {};
		const wrote = vi.fn();
		// The resync's read alone is held: the socket's row state needs none.
		link.readAhead.current = vi
			.fn()
			.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
			.mockReturnValue(null);
		vi.mocked(api.listPlans).mockResolvedValue({ plans: [] } as never);
		vi.mocked(api.getGameState).mockResolvedValue(mainEvent('await_delay_reveal'));
		const loading = load.load();
		await vi.waitFor(() => expect(link.readAhead.current).toHaveBeenCalled());
		link.handOff.receive([{ type: 'row_state.changed', payload: { row_state: { kind: 'scene_setting' } } } as never]);
		answer(wrote);
		await loading;
		expect(table.rowState).toMatchObject({ kind: 'scene_setting' });
		// Inside the cap, so the load itself writes what it read.
		expect(wrote.mock.calls).toEqual([[]]);
	});
});

describe('the table page’s start', () => {
	it('keeps a player here when the first load fails', async () => {
		const { load, noSeat } = make();
		connection();
		vi.mocked(api.getGameState).mockRejectedValue(new Error('Failed to fetch'));
		await load.start();
		expect(load.loadError).toBe('Failed to fetch');
		expect(noSeat).not.toHaveBeenCalled();
	});

	it('shows a saved copy of the table before anything has answered', () => {
		const { load } = make();
		connection();
		vi.mocked(api.getMe).mockReturnValue(new Promise(() => {}));
		vi.mocked(api.getGameState).mockReturnValue(new Promise(() => {}));
		vi.mocked(pageCache.readTableSnapshot).mockReturnValue(createTableData() as never);
		void load.start();
		expect(load.loading).toBe(false);
	});

	it('hands later requests for a load to the connection', async () => {
		const { load, link } = make();
		const conn = connection();
		vi.mocked(api.getGameState).mockResolvedValue(state('x'));
		await load.start();
		link.resync();
		expect(conn.resync).toHaveBeenCalledTimes(1);
	});
});
