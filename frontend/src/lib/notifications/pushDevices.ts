// pushDevices.ts — what the server says about the account's devices, held once for every screen,
// and the endpoints this browser remembers so a lost one can be reported (DECISIONS "Notification
// help").
//
// The rules:
// 1. The answer is the server's latest: a read is dropped if, after it was sent, a write settled,
//    someone signed in or out, or the account was asked for afresh (`readAccount`). Only then are two
//    reads ever out, as they otherwise share a request. A write whose answer isn't taken (it failed,
//    overlapped another, or belongs to someone who has gone) is followed by a read, and a save by
//    one at once while another write is still out.
// 2. An answer about another account is ignored.
// 3. A reading of this browser is acted on once, when the account is known, and never one taken
//    during a change to the device.
// 4. Endpoints are remembered per account, and forgotten once the server has deleted them (by a
//    DELETE, or a save that replaces them), or saved them for another account.
// 5. A save waits, briefly, for a delete of the same endpoint.
//
// Plain module so the orders are unit-tested: its inputs are the requests and the browser's answers.

import { deletePushSubscription, getMe, type Account, type DeviceAnswer } from '#lib/api/index.js';
import { forgetAccountRead, watchAccountReads } from '#lib/api/accounts.js';
import type { PushState } from './push';

/** How long the browser is given to say what its state is, and the server to say what it holds. */
export const READ_LIMIT_MS = 4000;
/** How long a save waits for a delete of the same endpoint that has not answered. */
export const SAVE_WAIT_MS = 10_000;

/** Where the endpoints are remembered: `{ "<account id>": ["<endpoint>", …] }`. */
export const ENDPOINTS_KEY = 'uneasy:push-endpoints';

/** The account's answer, as the two facts read it. */
export interface AccountDevices {
	/** Asked, not yet answered, and still within its limit. */
	pending: boolean;
	/** False for an account that switched notifications off and has saved no device since. */
	on: boolean;
	/** The hash of each saved endpoint. Null when unknown, which is not the same as empty: no answer,
	 *  one without the list (an older server), signed out, a server that can't push, or a browser
	 *  that can't hash (no `crypto.subtle` outside a secure context). */
	devices: string[] | null;
}

/** This browser, as read. */
export interface PushReading {
	/** What the browser alone says: `on` means it holds a subscription and permission is granted. */
	state: PushState;
	/** The hash of the held subscription's endpoint; null with none, or where it can't be made. */
	hash: string | null;
	/** The held subscription is one the server never took and the browser would not give up. */
	unsaved: boolean;
}

/** Whether a push can reach any device of this account. Null when unknown. */
export function reachable(account: AccountDevices): boolean | null {
	return account.devices === null ? null : account.on && account.devices.length > 0;
}

/** Whether this browser is on: what the Profile, the lobby's row and the "Ping me" row all draw.
 *  Null while it can't be said. With the list unknown it is judged by the browser, and by
 *  `fallbackOn` where the screen holds the account's switch some other way. */
export function browserState(
	reading: PushReading | null,
	account: AccountDevices,
	fallbackOn?: boolean | null,
): PushState | null {
	if (reading === null) return null;
	if (reading.state !== 'on') return reading.state;
	if (account.pending) return null;
	if (account.devices === null || reading.hash === null) {
		return reading.unsaved || fallbackOn === false ? 'off' : 'on';
	}
	return account.on && account.devices.includes(reading.hash) ? 'on' : 'off';
}

/** What the browser answered when read. */
export interface BrowserLook {
	endpoint: string | null;
	hash: string | null;
	permission: NotificationPermission;
}

type Remembered = Record<string, string[]>;
type Reading = BrowserLook & { remembered: Remembered; changes: number };

export interface PushDevicesDeps {
	/** Reads the account again. Its answer arrives through `accountRead`. Null is signed out. */
	ask: () => Promise<Account | null>;
	/** Makes the next read a request of its own, not one that joins a read already out. */
	forgetRead: () => void;
	/** DELETE /api/push-subscriptions. */
	remove: (endpoint: string) => Promise<DeviceAnswer | null>;
	storage: () => Pick<Storage, 'getItem' | 'setItem'> | null;
	canHash: () => boolean;
}

export function createPushDevices(deps: PushDevicesDeps) {
	// The answer.
	let pending = true;
	let limit: ReturnType<typeof setTimeout> | null = null;
	/** The last read gave no list, so the next look at the browser asks again. */
	let missing = false;
	let accountID: number | null = null;
	let on = true;
	let list: string[] | null = null;
	let canPush = true;

	// Order: a stamp for each read sent, write settled and sign-in or -out, and the writes that are out.
	let stamps = 0;
	/** A read sent before this is out of date. */
	let staleBefore = 0;
	let signIn = 0;
	let writesOut = 0;
	let overlapped = false;
	let readDue = false;
	const removing = new Map<string, Promise<unknown>>();

	// This browser.
	let changes = 0;
	let changing = 0;
	let latest: Reading | null = null;
	let unjudged: Reading | null = null;
	let reporting = false;
	const asked = new Set<string>();
	let lineShown = false;

	const subscribers = new Set<(account: AccountDevices) => void>();
	const value = (): AccountDevices => ({ pending, on, devices: canPush && deps.canHash() ? list : null });
	function publish() {
		const now = value();
		for (const run of subscribers) run(now);
	}

	function stopWaiting() {
		if (limit !== null) clearTimeout(limit);
		limit = null;
		pending = false;
	}
	function startLimit() {
		if (limit !== null) return;
		limit = setTimeout(() => {
			stopWaiting();
			missing = true;
			publish();
			judge();
		}, READ_LIMIT_MS);
	}

	function setAccount(id: number | null) {
		if (id === accountID) return;
		accountID = id;
		lineShown = false;
	}

	function ask() {
		deps.ask().catch(() => {});
	}

	// ── The memo ──────────────────────────────────────────────────────────
	function remembered(): Remembered {
		try {
			const parsed: unknown = JSON.parse(deps.storage()?.getItem(ENDPOINTS_KEY) ?? '{}');
			return parsed !== null && typeof parsed === 'object' ? (parsed as Remembered) : {};
		} catch {
			return {};
		}
	}
	const endpointsOf = (memo: Remembered, id: number): string[] => (Array.isArray(memo[id]) ? memo[id] : []);
	function writeMemo(id: number, change: (endpoints: string[]) => string[]) {
		const memo = remembered();
		const before = endpointsOf(memo, id);
		const after = change(before);
		if (after === before) return;
		if (after.length > 0) memo[id] = after;
		else delete memo[id];
		try {
			deps.storage()?.setItem(ENDPOINTS_KEY, JSON.stringify(memo));
		} catch {
			// Storage refused: nothing is reported after a reload, which is where we were.
		}
	}
	function remember(endpoint: string, id: number | null = accountID) {
		if (id !== null) writeMemo(id, (held) => (held.includes(endpoint) ? held : [...held, endpoint]));
	}
	function drop(endpoint: string, id: number | null) {
		if (id !== null) writeMemo(id, (held) => (held.includes(endpoint) ? held.filter((e) => e !== endpoint) : held));
	}

	// ── Acting on a reading ───────────────────────────────────────────────
	function judge() {
		const account = value();
		// Someone who is on already is remembered too.
		if (latest?.endpoint && latest.hash && latest.permission === 'granted' && account.on) {
			if (account.devices?.includes(latest.hash)) remember(latest.endpoint);
		}
		const reading = unjudged;
		if (!reading || pending || accountID === null) return;
		unjudged = null;
		void report(accountID, reading);
		const { endpoint, hash, permission } = reading;
		if (endpoint && hash && permission === 'granted' && account.devices && !account.devices.includes(hash)) {
			// The list may be older than the subscription (turned on in the installed app). Once
			// each, so that a browser another account has taken over doesn't ask in a loop.
			const key = `${accountID} ${endpoint}`;
			if (asked.has(key)) return;
			asked.add(key);
			deps.ask().catch(() => asked.delete(key));
		}
	}

	/** The server keeps one row an endpoint and a save takes it over, so no other account has it now. */
	function forgetElsewhere(endpoint: string, keeper: number) {
		for (const id of Object.keys(remembered()).map(Number)) {
			if (id !== keeper) drop(endpoint, id);
		}
	}

	/** Sends a DELETE for each remembered endpoint that can no longer receive, one at a time. */
	async function report(id: number, reading: Reading) {
		if (reporting) return;
		const gone = endpointsOf(reading.remembered, id).filter(
			(e) => reading.permission !== 'granted' || e !== reading.endpoint,
		);
		if (gone.length === 0) return;
		reporting = true;
		try {
			for (const endpoint of gone) {
				if (changing > 0 || reading.changes !== changes) break;
				if (!endpointsOf(remembered(), id).includes(endpoint)) continue;
				// A failure keeps it remembered, for the next look at the browser.
				await write('remove', endpoint, () => deps.remove(endpoint)).catch(() => {});
			}
		} finally {
			reporting = false;
		}
	}

	// ── Writes ────────────────────────────────────────────────────────────
	/** Sends a write of one device: POST (`save`) or DELETE (`remove`). `replaces` is a device the
	 *  save deletes with it. */
	async function write(
		kind: 'save' | 'remove',
		endpoint: string,
		send: () => Promise<DeviceAnswer | null>,
		replaces?: string,
	): Promise<void> {
		const forAccount = accountID;
		const session = signIn;
		if (kind === 'save') {
			const removal = removing.get(endpoint);
			if (removal) await Promise.race([removal, new Promise((resolve) => setTimeout(resolve, SAVE_WAIT_MS))]);
			// Just before the POST: the server may keep a row whose answer never arrives.
			remember(endpoint);
		}
		if (writesOut > 0) overlapped = true;
		writesOut++;
		let answer: DeviceAnswer | null = null;
		let failed = true;
		try {
			const sending = send();
			if (kind === 'remove') {
				removing.set(
					endpoint,
					sending.catch(() => {}),
				);
			}
			answer = await sending;
			failed = false;
		} finally {
			writesOut--;
			if (kind === 'remove') removing.delete(endpoint);
			staleBefore = ++stamps;
			// A read already out is dropped now, so the next one must not join it.
			deps.forgetRead();
			const others = writesOut > 0;
			// The account may have changed under us: another tab signed in as someone else.
			const theirs = answer?.id !== undefined && forAccount !== null && answer.id !== forAccount;
			const ours = !failed && !theirs && session === signIn;
			if (ours && kind === 'remove') drop(endpoint, forAccount);
			if (ours && kind === 'save' && forAccount !== null) forgetElsewhere(endpoint, forAccount);
			if (ours && replaces !== undefined && replaces !== endpoint) drop(replaces, forAccount);
			if (ours && !overlapped) take(kind, answer);
			else readDue = true;
			if (!others) {
				overlapped = false;
				if (readDue) {
					readDue = false;
					ask();
				}
			} else if (kind === 'save') {
				// Now as well: a DELETE that hangs would leave the page saying Off after a save that worked.
				ask();
			}
		}
	}

	/** A write's own answer. Without a list it is unknown, and after a save the account is on. */
	function take(kind: 'save' | 'remove', answer: DeviceAnswer | null) {
		list = answer?.push_devices ?? null;
		missing = list === null;
		if (answer?.notifications_on !== undefined) on = answer.notifications_on;
		else if (kind === 'save') on = true;
		stopWaiting();
		publish();
		judge();
	}

	return {
		/** The account's answer, as a Svelte store. */
		subscribe(run: (account: AccountDevices) => void): () => void {
			subscribers.add(run);
			run(value());
			return () => subscribers.delete(run);
		},
		get account(): AccountDevices {
			return value();
		},
		/** A read of the account is being sent. Says where its answer goes. */
		accountRead() {
			const sent = ++stamps;
			if (pending) startLimit();
			const stale = () => sent < staleBefore;
			return {
				/** Null is signed out. */
				answered(account: Account | null) {
					if (stale()) return;
					stopWaiting();
					setAccount(account?.id ?? null);
					if (account) {
						on = account.notifications_on;
						canPush = account.vapid_public_key !== '';
					}
					list = account?.push_devices ?? null;
					missing = account !== null && list === null;
					publish();
					judge();
				},
				/** The last answer stands; with none, the list is unknown. */
				failed() {
					if (stale() || !pending) return;
					stopWaiting();
					missing = true;
					publish();
					judge();
				},
			};
		},

		/** A screen is opening: it waits for the server's own answer, not one from before. */
		screenOpened() {
			stopWaiting();
			list = null;
			missing = false;
			pending = true;
			startLimit();
			publish();
		},

		/** Signed in or out: nothing held is this person's. What is remembered stays. */
		signedInOrOut() {
			signIn++;
			staleBefore = ++stamps;
			stopWaiting();
			pending = true;
			setAccount(null);
			list = null;
			on = true;
			canPush = true;
			missing = false;
			latest = unjudged = null;
			publish();
		},

		/** Reads this browser through `look`, which answers null if the browser didn't say. What is
		 *  remembered is read first: a tab that saves an endpoint only does so once the browser holds
		 *  it, so a reader that saw it remembered sees it held, unless it has really gone. */
		async read(look: () => Promise<BrowserLook | null>): Promise<BrowserLook | null> {
			const started = changes;
			const memo = remembered();
			const seen = await look();
			if (seen && started === changes && changing === 0) {
				latest = unjudged = { ...seen, remembered: memo, changes: started };
				if (missing) ask();
				judge();
			}
			return seen;
		},

		/** Runs a change to the device: the permission prompt, subscribing or unsubscribing. */
		async change<T>(run: () => Promise<T>): Promise<T> {
			changes++;
			changing++;
			latest = unjudged = null;
			try {
				return await run();
			} finally {
				changing--;
			}
		},

		write,
		/** Whether the browser's subscription is one to give up rather than save: the list is known and
		 *  lacks it, so the server has dropped it or never had it, and the push service may no longer
		 *  know it. Never one another account saved in this browser: its row is that account's until a
		 *  save takes it over, and with a new subscription it would stay, counted as reachable. The
		 *  list is the one held, or `devices`. */
		spent(endpoint: string, hash: string | null, devices: string[] | null = value().devices): boolean {
			if (hash === null || devices === null || devices.includes(hash)) return false;
			const memo = remembered();
			return !Object.keys(memo)
				.map(Number)
				.some((id) => id !== accountID && endpointsOf(memo, id).includes(endpoint));
		},
		/** The account read now, for a caller about to act on it: a request of its own, since a read
		 *  already out may have been sent before what it has to see. Throws if it fails, or if the
		 *  account is no longer the one the page held. */
		async readAccount(): Promise<Account> {
			const id = accountID;
			staleBefore = ++stamps;
			deps.forgetRead();
			const account = await deps.ask();
			if (!account || account.id !== id) throw new Error('The account could not be read again.');
			return account;
		},
		/** Before unsubscribing, so that a DELETE that fails is sent again. */
		remember(endpoint: string) {
			remember(endpoint);
		},

		/** Whether the "Notifications are off" line was drawn last, to keep its place on a revisit. */
		noteLine(shown: boolean) {
			lineShown = shown;
		},
		lineShowedLast: (): boolean => lineShown,
	};
}

export const pushDevices = createPushDevices({
	ask: () => getMe(),
	forgetRead: forgetAccountRead,
	remove: (endpoint) => deletePushSubscription(endpoint),
	storage: () => (typeof window === 'undefined' ? null : window.localStorage),
	canHash: () => globalThis.crypto?.subtle !== undefined,
});

watchAccountReads({
	send: () => pushDevices.accountRead(),
	signedInOrOut: () => pushDevices.signedInOrOut(),
});
