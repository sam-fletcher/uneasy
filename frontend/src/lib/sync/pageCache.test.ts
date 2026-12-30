import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import {
	readTableSnapshot,
	writeTableSnapshot,
	readProfileSnapshot,
	writeProfileSnapshot,
	patchProfileSnapshot,
	type ProfileSnapshot,
	clearPageCache,
	type TableSnapshot,
} from './pageCache';
import type { MyTable, Account } from '#lib/api/index.js';

const acct = { id: 1, username: 'alice' } as Account;

// Minimal but *total* snapshot: the point of the type is that a snapshot is
// never partial, so the fixture fills every field.
function snap(overrides: Partial<TableSnapshot> = {}): TableSnapshot {
	return {
		game: null,
		players: [],
		toneTopics: [],
		rankings: [],
		projectedRankings: null,
		assets: [],
		laws: [],
		treaties: [],
		rumors: [],
		truths: [],
		recordEditable: { law_texts: [], law_addenda: [], rumors: [], truths: [] },
		members: [],
		playerActivity: [],
		secrets: [],
		secretRevisableUntil: null,
		currentPlayerID: null,
		prologueRound: null,
		recordRows: [],
		plans: [],
		planTokens: [],
		activeScene: null,
		activeScenePeers: [],
		rowState: null,
		bankedDice: [],
		activeRoll: null,
		activeRollDice: [],
		activeRollVotes: [],
		activeRollParticipants: [],
		heldRoll: null,
		chatPosts: [],
		chatHasMoreBefore: false,
		chatLastReadPostID: 0,
		chatInitialReadMarker: 0,
		chatSyncedAt: null,
		chatSyncedTo: null,
		rollsSeen: { seen: new Set(), unseen: new Set() },
		...overrides,
	};
}

beforeEach(() => clearPageCache());
afterEach(() => vi.useRealTimers());

describe('table snapshots', () => {
	it('round-trips a snapshot for its own game id', () => {
		writeTableSnapshot(7, snap({ currentPlayerID: 42 }));
		expect(readTableSnapshot(7)?.currentPlayerID).toBe(42);
	});

	it('keys games separately, so one table never paints another', () => {
		writeTableSnapshot(7, snap({ currentPlayerID: 42 }));
		expect(readTableSnapshot(8)).toBeNull();
	});

	it('treats numeric and string ids as the same table', () => {
		writeTableSnapshot(7, snap({ currentPlayerID: 42 }));
		expect(readTableSnapshot('7')?.currentPlayerID).toBe(42);
	});

	it('returns null once the entry is older than the max age', () => {
		vi.useFakeTimers();
		writeTableSnapshot(7, snap());
		vi.advanceTimersByTime(5 * 60_000 - 1);
		expect(readTableSnapshot(7)).not.toBeNull();
		vi.advanceTimersByTime(2);
		expect(readTableSnapshot(7)).toBeNull();
	});
});

describe('bounded retention', () => {
	// Without a cap the map grows with every distinct table visited in a
	// session, because an expired entry is only dropped when its own key is
	// read — and a table you never return to is never read.
	it('keeps at most six tables, evicting the least recently written', () => {
		for (let id = 1; id <= 8; id++) writeTableSnapshot(id, snap({ currentPlayerID: id }));
		// 1 and 2 were pushed out; 3..8 survive.
		expect(readTableSnapshot(1)).toBeNull();
		expect(readTableSnapshot(2)).toBeNull();
		for (let id = 3; id <= 8; id++) {
			expect(readTableSnapshot(id)?.currentPlayerID, `table ${id}`).toBe(id);
		}
	});

	it('re-writing a table refreshes its place, so it is not evicted next', () => {
		for (let id = 1; id <= 6; id++) writeTableSnapshot(id, snap({ currentPlayerID: id }));
		writeTableSnapshot(1, snap({ currentPlayerID: 1 })); // touched again
		writeTableSnapshot(7, snap({ currentPlayerID: 7 })); // forces one eviction
		expect(readTableSnapshot(1)?.currentPlayerID).toBe(1); // survived
		expect(readTableSnapshot(2)).toBeNull(); // evicted instead
	});

	it('drops expired entries before evicting live ones', () => {
		vi.useFakeTimers();
		writeTableSnapshot(1, snap({ currentPlayerID: 1 }));
		vi.advanceTimersByTime(5 * 60_000 + 1);
		for (let id = 2; id <= 6; id++) writeTableSnapshot(id, snap({ currentPlayerID: id }));
		// Table 1 aged out, so the five fresh ones all remain without eviction.
		expect(readTableSnapshot(1)).toBeNull();
		for (let id = 2; id <= 6; id++) expect(readTableSnapshot(id)).not.toBeNull();
	});
});

describe('profile snapshot', () => {
	it('round-trips and expires on the same clock', () => {
		vi.useFakeTimers();
		writeProfileSnapshot({ account: acct, tables: [{ game_id: 1 } as MyTable], muted_until: null });
		expect(readProfileSnapshot()?.tables).toHaveLength(1);
		expect(readProfileSnapshot()?.account.username).toBe('alice');
		vi.advanceTimersByTime(5 * 60_000 + 1);
		expect(readProfileSnapshot()).toBeNull();
	});
});

describe('patchProfileSnapshot', () => {
	const stored = [
		{ game_id: 1, unread_count: 0 },
		{ game_id: 2, unread_count: 0 },
	] as MyTable[];
	const change = (copy: ProfileSnapshot) => ({
		...copy,
		tables: copy.tables.map((t) => (t.game_id === 1 ? { ...t, unread_count: 9 } : t)),
	});
	const counts = () => readProfileSnapshot()?.tables.map((t) => t.unread_count);

	it('patches the stored row, under the same account', () => {
		writeProfileSnapshot({ account: acct, tables: stored, muted_until: null });
		patchProfileSnapshot(acct.id, change);
		expect(counts()).toEqual([9, 0]);
		expect(readProfileSnapshot()?.account).toBe(acct);
	});

	it('carries the mute on every table, which the page paints from the copy', () => {
		writeProfileSnapshot({ account: acct, tables: stored, muted_until: null });
		patchProfileSnapshot(acct.id, (copy) => ({ ...copy, muted_until: '2099-01-01T00:00:00Z' }));
		expect(readProfileSnapshot()?.muted_until).toBe('2099-01-01T00:00:00Z');
	});

	it('does not renew the age: a patched copy still expires on time', () => {
		vi.useFakeTimers();
		writeProfileSnapshot({ account: acct, tables: stored, muted_until: null });
		vi.advanceTimersByTime(4 * 60_000);
		patchProfileSnapshot(acct.id, change);
		vi.advanceTimersByTime(60_000 + 1);
		expect(readProfileSnapshot()).toBeNull();
	});

	it('brings nothing back after a sign-out', () => {
		writeProfileSnapshot({ account: acct, tables: stored, muted_until: null });
		clearPageCache();
		patchProfileSnapshot(acct.id, change);
		expect(readProfileSnapshot()).toBeNull();
	});

	it("leaves another account's copy alone", () => {
		writeProfileSnapshot({ account: acct, tables: stored, muted_until: null });
		patchProfileSnapshot(acct.id + 1, change);
		expect(counts()).toEqual([0, 0]);
	});
});

describe('clearPageCache', () => {
	// The privacy-relevant one: these hold one account's roster and secrets,
	// and sign-out must leave nothing for the next person on this browser.
	it('drops both table snapshots and profile tables', () => {
		writeTableSnapshot(7, snap());
		writeProfileSnapshot({ account: acct, tables: [{ game_id: 1 } as MyTable], muted_until: null });
		clearPageCache();
		expect(readTableSnapshot(7)).toBeNull();
		expect(readProfileSnapshot()).toBeNull();
	});
});
