// toneSheet.svelte.ts — the table page's Tones sheet: whether it is open, what it says went wrong,
// and the player's tone writes on their way to the server (./toneWrites has the rules).

import { addToneTopic, type ToneTopic } from '#lib/api/index.js';
import {
	applyToneView,
	cycleToneStatus,
	newToneCounters,
	paintOwn,
	refreshToneTopic,
	type ToneWrite,
	type ToneWriteContext,
} from './toneWrites.js';

export interface ToneSheetDeps {
	gameID: () => string;
	topics: () => ToneTopic[];
	setTopics: (topics: ToneTopic[]) => void;
	/** The player's own tone write came back with revision `rev` (the Tones row's dot). */
	noteWritten: (topicID: number, rev: number | undefined) => void;
}

export function createToneSheet(deps: ToneSheetDeps) {
	let open = $state(false);

	// Rendered inside the Tones sheet, not in the page banner. The sheet is a
	// scrim and a raised panel over its column, so a message in the page banner
	// is painted underneath the dialog the player is looking at — they'd see the
	// topic silently fail to change with the dialog still open. Cleared when the
	// sheet opens.
	let error = $state('');

	/** In-flight tone writes, keyed by topic — owned by ./toneWrites and
	 *  also read by the live handlers (routes/table/[id]/ws/table) to drop this client's own echoes. */
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- nothing draws from it: the socket's handler reads it
	const writes = new Map<number, ToneWrite>();

	/** The refetch rules' counters (./toneWrites): taps that began a write, and
	 *  fetches sent, per topic. */
	const counters = newToneCounters();

	/** The last tap that found nothing higher (the floor is Never). A new object
	 *  each time, so the sheet reacts to a second tap on the same tile. */
	let blocked = $state<{ topicID: number } | null>(null);

	const ctx: ToneWriteContext = {
		get gameID() {
			return deps.gameID();
		},
		// Paints the player's own setting and the tile at max(own, floor), and says
		// which tile it painted: the echo filter remembers it.
		paint: (topicID, own) => {
			let tile = own;
			deps.setTopics(
				deps.topics().map((t) => {
					if (t.id !== topicID) return t;
					const painted = paintOwn(t, own);
					tile = painted.status;
					return painted;
				}),
			);
			return tile;
		},
		applyView: (topicID, view, pendingOwn) => {
			deps.setTopics(deps.topics().map((t) => (t.id === topicID ? applyToneView(t, view, pendingOwn) : t)));
		},
		blocked: (topicID) => {
			blocked = { topicID };
		},
		noteWritten: (topicID, rev) => deps.noteWritten(topicID, rev),
		setError: (message) => {
			error = message;
		},
		inFlight: writes,
		counters,
	};

	return {
		get open() {
			return open;
		},
		get error() {
			return error;
		},
		get blocked() {
			return blocked;
		},
		writes,

		/** Both entry points to the Tones sheet (the chat header's chip and the
		 *  lobby's and prologue's own links) go through here so a message left over
		 *  from a previous visit never greets the player on open. */
		show() {
			error = '';
			open = true;
		},
		close() {
			open = false;
		},
		/** Another player's tone write landed: fetch this player's own view of the
		 *  topic (their floor may have moved), never over their own taps. */
		refresh(topicID: number) {
			void refreshToneTopic(ctx, topicID);
		},
		cycle(topic: ToneTopic) {
			// Read the tile and its floor off the live array rather than the `topic`
			// argument. The argument is a snapshot from render, and taps can outrun it.
			const live = deps.topics().find((t) => t.id === topic.id) ?? topic;
			void cycleToneStatus(ctx, topic.id, live);
		},
		/** Adds a custom topic. Resolves true if it was added, so the sheet can
		 *  clear its box. */
		async add(text: string): Promise<boolean> {
			error = '';
			try {
				const { topic } = await addToneTopic(deps.gameID(), text);
				deps.noteWritten(topic.id, topic.rev);
				return true;
			} catch (e) {
				error = e instanceof Error ? e.message : 'Could not add topic.';
				return false;
			}
		},
	};
}
