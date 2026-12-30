import { describe, expect, it } from 'vitest';
import type { ChatFeedContext } from '#lib/chat/chatFeed.js';
import type { TableSnapshot } from '#lib/sync/pageCache.js';
import {
	applySnapshot,
	captureSnapshot,
	createTableData,
	createTableLive,
	type SnapshotStores,
} from './tableData.svelte.js';

// The saved copy is painted over the table before the load answers, so a field that is captured and
// not restored (or the reverse) draws a half-filled table. The fixture names every field with a
// value unlike the starting one; its type makes a new field be added here too.
const marked = (name: string) => [{ name }] as never;
const saved: TableSnapshot = {
	game: { id: 1 } as never,
	players: marked('players'),
	toneTopics: marked('toneTopics'),
	rankings: marked('rankings'),
	projectedRankings: { name: 'projected' } as never,
	assets: marked('assets'),
	laws: marked('laws'),
	treaties: marked('treaties'),
	rumors: marked('rumors'),
	truths: marked('truths'),
	recordEditable: { name: 'editable' } as never,
	members: marked('members'),
	playerActivity: marked('playerActivity'),
	secrets: marked('secrets'),
	secretRevisableUntil: 'Row 3',
	currentPlayerID: 7,
	prologueRound: { name: 'round' } as never,
	recordRows: marked('recordRows'),
	plans: marked('plans'),
	planTokens: marked('planTokens'),
	activeScene: { id: 2 } as never,
	activeScenePeers: marked('peers'),
	rowState: { kind: 'x' } as never,
	bankedDice: marked('banked'),
	activeRoll: { id: 3 } as never,
	activeRollDice: marked('dice'),
	activeRollVotes: marked('votes'),
	activeRollParticipants: marked('participants'),
	heldRoll: { name: 'held' } as never,
	chatPosts: marked('posts'),
	chatHasMoreBefore: true,
	chatLastReadPostID: 11,
	chatInitialReadMarker: 9,
	chatSyncedAt: '2026-01-01T00:00:00Z',
	chatSyncedTo: 12,
	rollsSeen: { name: 'seen' } as never,
};

/** The fields other stores hold. */
const elsewhere = [
	'prologueRound',
	'heldRoll',
	'chatPosts',
	'chatHasMoreBefore',
	'chatLastReadPostID',
	'chatInitialReadMarker',
	'chatSyncedAt',
	'chatSyncedTo',
	'rollsSeen',
];

function stores(): SnapshotStores {
	let round: unknown = null;
	let held: unknown = null;
	let seen: unknown = null;
	return {
		prologue: { rounds: { snapshot: () => round, restore: (v: unknown) => (round = v) } } as never,
		chatFeed: { mode: 'live', posts: [] } as unknown as ChatFeedContext,
		rollSheet: { held: () => held as never, restore: (v) => (held = v) },
		rollsSeen: {
			get memory() {
				return seen as never;
			},
			restore: (v) => (seen = v),
		},
	};
}

describe('the table’s saved copy', () => {
	it('holds, in the data object, exactly the fields no other store holds', () => {
		const own = Object.keys(saved).filter((k) => !elsewhere.includes(k));
		expect(Object.keys(createTableData()).sort()).toEqual(own.sort());
	});

	it('gets none of what only the socket sets', () => {
		expect(Object.keys(createTableLive()).filter((k) => k in saved)).toEqual([]);
	});

	it('comes back whole from a restore', () => {
		const table = createTableData();
		const held = stores();
		applySnapshot(table, held, saved);
		const again = captureSnapshot(table, held);
		expect(again).toEqual(saved);
		expect(Object.keys(again).sort()).toEqual(Object.keys(saved).sort());
	});

	it('keeps no posts from a window looking at history', () => {
		const table = createTableData();
		const held = stores();
		applySnapshot(table, held, saved);
		held.chatFeed.mode = 'history';
		expect(captureSnapshot(table, held)).toMatchObject({
			chatPosts: [],
			chatHasMoreBefore: false,
			chatSyncedTo: null,
			chatSyncedAt: saved.chatSyncedAt,
		});
	});
});
