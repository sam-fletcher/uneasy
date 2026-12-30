import { ApiError, apiFetch } from './client';
import type { Account, MyTable } from './types';
import type { MuteChange } from './tables';
// Value import, but pageCache imports only *types* back from #lib/api, and
// type imports are erased — so this does not create a runtime cycle.
import { clearPageCache } from '#lib/sync/pageCache.js';
import { clearAllSaved } from '#lib/savedText.svelte.js';
import { stopChatOutboxes } from '#lib/chat/chatOutbox.js';
import { noteSignedIn } from '#lib/boot/signedInMark.js';

/** Told of each read of the account as it is sent, and of a sign-in or -out (lib/notifications/pushDevices.ts). */
export interface AccountReads {
	send: () => { answered: (account: Account | null) => void; failed: () => void };
	signedInOrOut: () => void;
}
let reads: AccountReads | null = null;
export function watchAccountReads(watcher: AccountReads): void {
	reads = watcher;
}

/** Lets the next getMe send a request of its own, not join one already out, whose answer may be from
 *  before what has just happened. */
export function forgetAccountRead(): void {
	inFlightMe = null;
}

/** Whoever is signed in has just changed. */
export function accountChanged(): void {
	// A queue outlives the table page, and the server takes a post's author from the cookie.
	stopChatOutboxes();
	forgetAccountRead();
	reads?.signedInOrOut();
}

export async function createAccount(body: {
	username: string;
	password: string;
	email?: string | null;
}): Promise<Account> {
	const account = await apiFetch<Account>('/accounts', {
		method: 'POST',
		body: JSON.stringify(body),
	});
	accountChanged();
	return account;
}

export async function login(username: string, password: string): Promise<Account> {
	// Whoever was here before is not who is here now. Clearing on the way *in*
	// as well as out covers the case logout can't: a session that expired, or a
	// browser handed to someone else, where nobody ever pressed sign out.
	clearPageCache();
	const account = await apiFetch<Account>('/sessions', {
		method: 'POST',
		body: JSON.stringify({ username, password }),
	});
	accountChanged();
	return account;
}

// Returns 204 No Content. Used to be a raw fetch that never checked res.ok,
// which made a failed logout indistinguishable from a successful one — the
// caller navigated away and the session cookie stayed live. apiFetch handles
// the empty body now, so this can report failure like everything else.
export async function logout(): Promise<void> {
	await apiFetch<void>('/sessions', { method: 'DELETE' });
	// After the server call, not before: a failed logout leaves the session
	// live and the player on their table, and wiping their snapshots would
	// make the next navigation slow for no reason.
	clearPageCache();
	// Unsent words are this account's too, and they outlive the tab (lib/savedText).
	// Sign-out only: an expired session signing back in must find them.
	clearAllSaved();
	noteSignedIn(false);
	accountChanged();
}

/** Null means "not logged in" — a 401 here is the ordinary logged-out answer,
 *  not a failure, and every caller treats it as one. Anything else throws. */
// Concurrent callers share one request. The root layout and the table page
// both need the account on mount and neither knows about the other, so they
// each used to fire their own /accounts/me — two identical requests in
// parallel, each paying the server's session + account query floor.
//
// Deliberately in-flight only: the slot is cleared the moment the request
// settles, so this coalesces the simultaneous-mount case and nothing else.
// Caching a *resolved* account would make login, logout and profile edits
// serve a stale identity, which is a far worse bug than a duplicate GET.
let inFlightMe: Promise<Account | null> | null = null;

export function getMe(): Promise<Account | null> {
	if (inFlightMe) return inFlightMe;

	const pending = (async () => {
		// Here, where the request is really sent: its order with a write is counted from now.
		const read = reads?.send();
		try {
			const account = await apiFetch<Account>('/accounts/me');
			noteSignedIn(true);
			read?.answered(account);
			return account;
		} catch (e) {
			if (e instanceof ApiError && e.status === 401) {
				noteSignedIn(false);
				read?.answered(null);
				return null;
			}
			read?.failed();
			throw e;
		}
	})();
	inFlightMe = pending;

	// `finally`, not `then`: a rejected fetch has to free the slot too, or every
	// later caller would re-await the same stale failure forever. The identity
	// check keeps a slow failure from clearing a newer request's slot, and the
	// trailing catch is for this derived promise only — `pending` itself is
	// returned to the caller, who handles it.
	pending
		.finally(() => {
			if (inFlightMe === pending) inFlightMe = null;
		})
		.catch(() => {});

	return pending;
}

export function updateMe(patch: { username?: string; email?: string | null; password?: string }): Promise<Account> {
	return apiFetch<Account>('/accounts/me', {
		method: 'PATCH',
		body: JSON.stringify(patch),
	});
}

/** The account's tables, and the mute on every table while it runs. Each
 *  table's `reminder_muted_until` is its own mute, so the later of the two is
 *  what holds. */
export function listMyTables(): Promise<{ tables: MyTable[]; muted_until: string | null }> {
	return apiFetch('/accounts/me/tables');
}

/** Mutes reminders at every table, or ends that mute, leaving each table's own
 *  as it is. Returns when the mute on every table ends, null if there is none. */
export function changeEveryReminders(change: MuteChange): Promise<{ muted_until: string | null }> {
	return apiFetch('/accounts/me/reminder-mute', { method: 'POST', body: JSON.stringify(change) });
}
