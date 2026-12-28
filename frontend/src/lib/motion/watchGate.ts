// watchGate.ts — whether a change on the table page happened while the player was watching it.
//
// The rule (owner, 2026-12-11, "Motion"): motion only for a change made while you're looking.
// Opening the table, a reconnect and coming back to the tab arrive still; every change a
// WebSocket event brings while the tab is open and visible moves, a phase change included.
//
// The page re-reads the whole table (loadGameState) for both kinds of reason, so the gate is
// told which one. A catch-up (the first load, a reconnect, the closing's resync after a refused
// action) closes it; a live change (a phase change) leaves it alone. Skipping "the first update
// after a resync" instead would freeze the phase change.
//
// The gate does not reopen when the page's read lands, because the views read more after it (the
// Prologue's claims and hands, the Shake-Up, the wars) and those answers are part of the same
// catch-up. It reopens once the API has gone quiet.
//
// A live re-read (a phase change) is watched, but the page is half-read while it is out: nobody
// waited on for a moment, a title with no row yet. So the chips and the lines hold what they show
// until that read, and the views' own after it, have landed, and then change once.
//
// Pure (no Svelte, no DOM) so the rule is unit-tested on its own.

/** Why the page is re-reading the table: to catch up on what it missed, or because a change the
 *  player is watching needs it (PhaseChanged). */
export type LoadReason = 'catch-up' | 'live';

/** How long after a clock moves the words turn over (the mark says who, then the words say what). */
export const WORDS_FOLLOW_MS = 300;

/** A tab that comes back may still have events queued from while it was away (a locked phone
 *  delivers them after `visibilitychange`), so it stays still at least this long. */
export const RETURN_GRACE_MS = 500;

/** The longest a catch-up or a phase change waits for the API to go quiet. A request that never
 *  answers must not stop motion until the next reconnect. */
export const QUIET_WAIT_MAX_MS = 10_000;

/** How often a waiting line looks again while a phase change is being read. */
export const HOLD_POLL_MS = 50;

export interface WatchGateDeps {
	/** True while any API request is in flight. */
	busy: () => boolean;
	/** Resolves when no API request is in flight. */
	idle: () => Promise<void>;
	/** True while the page is on screen (`document.visibilityState`). */
	visible: () => boolean;
	now: () => number;
	/** Resolves after `ms`, in a new task: everything queued before it has run. */
	wait: (ms: number) => Promise<void>;
}

export interface WatchGate {
	/** The page is re-reading the table. Call the returned function when the read has landed, or
	 *  failed. A `catch-up` closes the gate; a `live` read leaves it open and holds. */
	load(reason: LoadReason): () => void;
	/** True while a phase change is still being read, or something holds the gate (`hold`): show what
	 *  was there, change once after. */
	holding(): boolean;
	/** Holds until the returned function is called: a roll's dice falling, whose result the clocks
	 *  would tell first. Calling it again does nothing. */
	hold(): () => void;
	/** Resolves when nothing is held. */
	released(): Promise<void>;
	/** The tab was hidden: whatever changes from now on arrives still. */
	hidden(): void;
	/** The tab is back: still until what it missed has arrived. */
	shown(): void;
	/** Whether a change being made now should move. */
	watching(): boolean;
	/** A clock on a player chip started to move. */
	clockMoved(): void;
	/** How long the words should wait before turning: until WORDS_FOLLOW_MS after the last clock
	 *  moved, or a little longer while holding. 0 = turn now. */
	wordsDelay(): number;
}

export function createWatchGate(deps: WatchGateDeps): WatchGate {
	// Closed until the first load has settled.
	let open = false;
	// Every catch-up, hide and return takes a new number; only the newest may reopen the gate.
	let generation = 0;
	let lastClockMove = -Infinity;

	// The phase change being read, and who is waiting for it to finish.
	let liveRead = 0;
	let held = false;
	let holds = 0;
	let waiters: Array<() => void> = [];
	const holding = () => held || holds > 0;
	function letGo() {
		if (holding()) return;
		const waiting = waiters;
		waiters = [];
		for (const resolve of waiting) resolve();
	}

	/** The API quiet: then one more task for the answers to be applied and for any read they set
	 *  off. Gives up after QUIET_WAIT_MAX_MS. */
	async function quiet(atLeast: number) {
		const deadline = deps.now() + QUIET_WAIT_MAX_MS;
		await deps.wait(atLeast);
		while (deps.busy() && deps.now() < deadline) {
			await Promise.race([deps.idle(), deps.wait(deadline - deps.now())]);
			await deps.wait(0);
		}
	}

	async function reopen(mine: number, atLeast: number) {
		await quiet(atLeast);
		if (mine === generation) open = true;
	}

	async function release(mine: number) {
		await quiet(0);
		if (mine !== liveRead) return;
		held = false;
		letGo();
	}

	function close(): number {
		open = false;
		return ++generation;
	}

	return {
		load(reason) {
			if (reason === 'live') {
				held = true;
				const mine = ++liveRead;
				return () => void release(mine);
			}
			const mine = close();
			return () => void reopen(mine, 0);
		},
		hidden() {
			close();
		},
		shown() {
			void reopen(close(), RETURN_GRACE_MS);
		},
		watching: () => open && deps.visible(),
		clockMoved() {
			lastClockMove = deps.now();
		},
		holding,
		hold() {
			holds++;
			let done = false;
			return () => {
				if (done) return;
				done = true;
				holds--;
				letGo();
			};
		},
		released: () => (holding() ? new Promise((resolve) => waiters.push(resolve)) : Promise.resolve()),
		wordsDelay: () => (holding() ? HOLD_POLL_MS : Math.max(0, lastClockMove + WORDS_FOLLOW_MS - deps.now())),
	};
}
